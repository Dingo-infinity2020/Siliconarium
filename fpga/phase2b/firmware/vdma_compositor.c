#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "font5x7_rom.h"

#define VDMA_BASE   0x40620000u
#define VDMA_BANK0  0x8F000000u
#define VDMA_BANK1  0x8F100000u
#define ATLAS_ADDR  0x8F200000u
#define BASE_FB     0x8F220000u
#define VDMA_W      640u
#define VDMA_H      360u
#define HUD_Y       342
#define GRID_W      160
#define GRID_H      90
#define MAX_RECTS   384

extern const uint8_t atlas_bin[], atlas_bin_end[];

typedef struct {
    uint32_t magic;
    uint16_t version;
    uint16_t flags;
    uint16_t palette_count;
    uint16_t tribe_count;
    uint16_t tile_count;
    uint16_t sprite_count;
    uint32_t tile_data_offset;
    uint32_t sprite_desc_offset;
    uint32_t sprite_data_offset;
    uint32_t total_bytes;
} AtlasHeader;

typedef struct {
    uint16_t offset;
    uint8_t  w;
    uint8_t  h;
    int8_t   anchor_x;
    int8_t   anchor_y;
    uint16_t flags;
} SpriteDesc;

typedef struct {
    int16_t x0, y0, x1, y1;
} DirtyRect;

static const uint16_t *g_pal565 = 0;
static const uint16_t *g_dye565 = 0;
static const uint8_t  *g_tiles  = 0;
static const SpriteDesc *g_sdesc = 0;
static const uint8_t  *g_spix   = 0;
static uint32_t g_atlas_bytes   = 0;
static int g_atlas_ok           = 0;
static uint16_t g_pal_eclipse[32];

// Dirty-rect & static base-layer cache state
static int g_base_valid = 0;
static int g_base_cam_x = -1, g_base_cam_y = -1;
static int g_base_eclipse = -1;
static unsigned g_base_tree_stage = 99u;
static unsigned g_base_frame = 99u;
static int g_bank_dirty_full[2] = { 1, 1 };
static DirtyRect g_prev_rects[2][MAX_RECTS];
static unsigned  g_prev_rect_cnt[2] = { 0, 0 };
static uint16_t  g_tile_sig[80 * 45];
static char      g_last_hud1[97];
static char      g_last_hud2[97];

// Performance counters
static uint32_t g_vdma_frames = 0;
static uint32_t g_vdma_full_frames = 0;
static uint32_t g_vdma_vsync_start = 0;
static uint32_t g_vdma_vsync_last = 0;

static inline uint16_t eclipse_remap_565(uint8_t idx, uint16_t c) {
    switch (idx) {
        case 11: return g_pal565[10];
        case 10: return g_pal565[12];
        case 5:  return g_pal565[6];
        case 4:  return g_pal565[3];
        case 3:  return g_pal565[2];
        case 2:  return g_pal565[1];
        default: return c;
    }
}

static inline void dcache_flush_range(uint32_t addr, uint32_t bytes) {
    uint32_t start = addr & ~15u;
    uint32_t end = (addr + bytes + 15u) & ~15u;
    for (uint32_t p = start; p < end; p += 16u) {
        __asm__ volatile("wdc.flush %0, r0" :: "r"(p) : "memory");
    }
}

static void dcache_flush_rect(uint32_t fb_base, int x0, int y0, int x1, int y1) {
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > (int)VDMA_W) x1 = (int)VDMA_W;
    if (y1 > (int)VDMA_H) y1 = (int)VDMA_H;
    if (x0 >= x1 || y0 >= y1) return;
    uint32_t row_bytes = (uint32_t)(x1 - x0) * 2u;
    for (int y = y0; y < y1; y++) {
        uint32_t row_addr = fb_base + (uint32_t)(y * (int)VDMA_W + x0) * 2u;
        dcache_flush_range(row_addr, row_bytes);
    }
}

static void copy_rect_from_base(uint16_t *dst_fb, const uint16_t *src_fb,
                                int x0, int y0, int x1, int y1) {
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > (int)VDMA_W) x1 = (int)VDMA_W;
    if (y1 > HUD_Y) y1 = HUD_Y;
    if (x0 >= x1 || y0 >= y1) return;
    size_t bytes = (size_t)(x1 - x0) * 2u;
    for (int y = y0; y < y1; y++) {
        memcpy(dst_fb + y * (int)VDMA_W + x0, src_fb + y * (int)VDMA_W + x0, bytes);
    }
}

int vdma_atlas_init(void) {
    uint32_t len = (uint32_t)(atlas_bin_end - atlas_bin);
    if (len < sizeof(AtlasHeader)) return 0;
    memcpy((void *)ATLAS_ADDR, atlas_bin, len);
    dcache_flush_range(ATLAS_ADDR, len);

    const AtlasHeader *hdr = (const AtlasHeader *)ATLAS_ADDR;
    if (hdr->magic != 0x41544c53u || hdr->version != 1u ||
        hdr->palette_count != 32u || hdr->tribe_count != 7u ||
        hdr->tile_count != 20u || hdr->sprite_count != 66u ||
        hdr->total_bytes != len) {
        return 0;
    }
    const uint8_t *base = (const uint8_t *)ATLAS_ADDR;
    g_pal565 = (const uint16_t *)(base + 32u);
    g_dye565 = (const uint16_t *)(base + 32u + 64u);
    g_tiles  = base + hdr->tile_data_offset;
    g_sdesc  = (const SpriteDesc *)(base + hdr->sprite_desc_offset);
    g_spix   = base + hdr->sprite_data_offset;
    g_atlas_bytes = len;
    for (unsigned i = 0; i < 32u; i++) {
        g_pal_eclipse[i] = eclipse_remap_565((uint8_t)i, g_pal565[i]);
    }
    g_base_valid = 0;
    g_bank_dirty_full[0] = 1;
    g_bank_dirty_full[1] = 1;
    g_prev_rect_cnt[0] = 0;
    g_prev_rect_cnt[1] = 0;
    g_last_hud1[0] = 0;
    g_last_hud2[0] = 0;
    g_vdma_frames = 0;
    g_vdma_full_frames = 0;
    g_atlas_ok = 1;
    return 1;
}

void vdma_invalidate_all(void) {
    g_base_valid = 0;
    g_bank_dirty_full[0] = 1;
    g_bank_dirty_full[1] = 1;
    g_prev_rect_cnt[0] = 0;
    g_prev_rect_cnt[1] = 0;
    g_last_hud1[0] = 0;
    g_last_hud2[0] = 0;
}

uint32_t vdma_atlas_size(void) { return g_atlas_bytes; }

void vdma_get_stats(uint32_t *out_frames, uint32_t *out_full, uint32_t *out_dvsync, uint32_t *out_und) {
    volatile uint32_t *vdma = (volatile uint32_t *)VDMA_BASE;
    uint32_t st = vdma[1];
    *out_frames = g_vdma_frames;
    *out_full = g_vdma_full_frames;
    *out_dvsync = (uint16_t)(g_vdma_vsync_last - g_vdma_vsync_start);
    *out_und = (st >> 8) & 0xffu;
}

static inline uint16_t resolve_px(uint8_t code, unsigned tribe, int eclipse) {
    if (code >= 0xf0u && code <= 0xf3u) {
        unsigned t = (tribe < 7u) ? tribe : 0u;
        return g_dye565[t * 4u + (code - 0xf0u)];
    }
    if (code < 32u) return eclipse ? g_pal_eclipse[code] : g_pal565[code];
    return 0u;
}

static void blit_sprite_clip(uint16_t *fb, unsigned sprite_id, int ox, int oy,
                             unsigned tribe, int flip, int flash, int eclipse,
                             int max_y, DirtyRect *out_rect) {
    if (sprite_id >= 66u) return;
    const SpriteDesc *s = &g_sdesc[sprite_id];
    int sw = s->w, sh = s->h;
    int x0 = ox - s->anchor_x;
    int y0 = oy - s->anchor_y;
    int rx0 = x0 < 0 ? 0 : x0;
    int ry0 = y0 < 0 ? 0 : y0;
    int rx1 = x0 + sw; if (rx1 > (int)VDMA_W) rx1 = (int)VDMA_W;
    int ry1 = y0 + sh; if (ry1 > max_y) ry1 = max_y;
    if (rx0 >= rx1 || ry0 >= ry1) return;

    if (out_rect) {
        out_rect->x0 = (int16_t)rx0;
        out_rect->y0 = (int16_t)ry0;
        out_rect->x1 = (int16_t)rx1;
        out_rect->y1 = (int16_t)ry1;
    }

    const uint8_t *src_base = g_spix + s->offset;
    uint16_t white = g_pal565[31];
    for (int py = ry0; py < ry1; py++) {
        int sy = py - y0;
        const uint8_t *row_src = src_base + sy * sw;
        uint16_t *row_dst = fb + py * (int)VDMA_W;
        for (int px = rx0; px < rx1; px++) {
            int sx = flip ? (sw - 1 - (px - x0)) : (px - x0);
            uint8_t c = row_src[sx];
            if (c == 0xffu) continue;
            row_dst[px] = flash ? white : resolve_px(c, tribe, eclipse);
        }
    }
}

static unsigned terrain_tile_index(uint8_t t, uint8_t b, uint8_t farm_growth,
                                   int x, int y, unsigned frame) {
    unsigned h = (unsigned)((x * 73 + y * 137) & 3);
    if (b == 11u) return 17u;
    if (b == 8u)  return frame ? 19u : 18u;
    if (b == 4u) {
        if (farm_growth >= 10u) return 16u;
        if (farm_growth >= 4u) return 15u;
        return 14u;
    }
    if (b == 1u) return 13u;
    switch (t) {
        case 0: return frame ? 1u : 0u;
        case 1: return frame ? 3u : 2u;
        case 2: return (h & 1u) ? 5u : 4u;
        case 3: return (h == 0u) ? 6u : (h == 1u ? 7u : (h == 2u ? 8u : 9u));
        case 4: return (h & 1u) ? 11u : 10u;
        case 5: return 12u;
        default: return 6u;
    }
}

static int building_sprite_id(uint8_t b, unsigned frame) {
    switch (b) {
        case 2:  return frame ? 27 : 26;
        case 3:  return 28;
        case 5:  return 24;
        case 6:  return 30;
        case 7:  return 25;
        case 9:  return 29;
        case 10: return 33;
        case 12: return frame ? 35 : 34;
        case 13: return frame ? 37 : 36;
        case 14: return 55;
        case 15: return 56;
        case 16: return frame ? 58 : 57;
        case 17: return 59;
        default: return -1;
    }
}

static int tree_sprite_id(uint8_t species, uint8_t amount) {
    int stage = (amount >= 10u) ? 2 : ((amount >= 4u) ? 1 : 0);
    static const uint8_t lut[4][3] = {
        { 19, 20, 48 },
        { 44, 21, 49 },
        { 42, 45, 50 },
        { 43, 46, 51 },
    };
    return lut[species & 3u][stage];
}

static inline uint16_t cell_sig(uint8_t t, uint8_t r, uint8_t amt, uint8_t b, uint8_t own, uint8_t fg) {
    return (uint16_t)((t & 7u) | ((r & 7u) << 3) | ((amt >= 10u ? 2u : (amt >= 4u ? 1u : 0u)) << 6) |
                      ((b & 0x1fu) << 8) | ((own & 3u) << 13) | ((fg >= 10u ? 1u : 0u) << 15));
}

static void draw_tile_to_fb(uint32_t *fb32, const uint16_t *pal,
                            int tx, int ty, unsigned tidx) {
    const uint8_t *tp = g_tiles + tidx * 64u;
    int base_row = ty * 8;
    int max_r = (base_row + 8 > HUD_Y) ? (HUD_Y - base_row) : 8;
    int bx_word = tx * 4;
    for (int r = 0; r < max_r; r++) {
        uint32_t *dst = fb32 + (base_row + r) * 320 + bx_word;
        const uint8_t *sr = tp + r * 8;
        dst[0] = ((uint32_t)pal[sr[1] & 31u] << 16) | pal[sr[0] & 31u];
        dst[1] = ((uint32_t)pal[sr[3] & 31u] << 16) | pal[sr[2] & 31u];
        dst[2] = ((uint32_t)pal[sr[5] & 31u] << 16) | pal[sr[4] & 31u];
        dst[3] = ((uint32_t)pal[sr[7] & 31u] << 16) | pal[sr[6] & 31u];
    }
}

static void rebuild_base_layer(
    const uint8_t *terrain, const uint8_t *res, const uint8_t *amt,
    const uint8_t *species, const uint8_t *bldg, const uint8_t *owner,
    const uint8_t *farm_growth,
    int cam_x, int cam_y, unsigned tree_stage, unsigned frame, int eclipse) {
    uint16_t *fb = (uint16_t *)BASE_FB;
    uint32_t *fb32 = (uint32_t *)BASE_FB;
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal565;

    for (int ty = 0; ty < 43; ty++) {
        int wy = cam_y + ty;
        for (int tx = 0; tx < 80; tx++) {
            int wx = cam_x + tx;
            unsigned ci = (unsigned)(wy * GRID_W + wx);
            unsigned tidx = terrain_tile_index(terrain[ci], bldg[ci], farm_growth[ci], wx, wy, frame);
            draw_tile_to_fb(fb32, pal, tx, ty, tidx);
            if (ty < 45) {
                g_tile_sig[ty * 80 + tx] = cell_sig(terrain[ci], res[ci], amt[ci], bldg[ci], owner[ci], farm_growth[ci]);
            }
        }
    }

    for (int ty = 0; ty < 43; ty++) {
        int wy = cam_y + ty;
        int oy = ty * 8 + 7;
        for (int tx = 0; tx < 80; tx++) {
            int wx = cam_x + tx;
            unsigned ci = (unsigned)(wy * GRID_W + wx);
            uint8_t b = bldg[ci];
            uint8_t r = res[ci];
            int sid = -1, flip = 0;
            unsigned tribe = owner[ci];
            if (b != 0u) {
                sid = building_sprite_id(b, frame);
            } else if (r == 5u) {
                if (tree_stage == 0u) sid = 60;
                else if (tree_stage == 1u) sid = 61;
                else if (tree_stage == 2u) sid = frame ? 53 : 52;
                else if (tree_stage == 3u) sid = frame ? 63 : 62;
                else sid = frame ? 65 : 64;
                tribe = 0u;
            } else if (r == 1u && amt[ci] > 0u) {
                sid = tree_sprite_id(species[ci], amt[ci]);
                flip = ((wx + wy) & 1);
            } else if (r == 2u) {
                sid = (amt[ci] > 0u) ? 16 : 17;
            } else if (r == 3u && amt[ci] > 0u) {
                sid = (terrain[ci] == 5u) ? 22 : 23;
            } else if (r == 4u) {
                sid = 18;
            }
            if (sid >= 0) {
                blit_sprite_clip(fb, (unsigned)sid, tx * 8 + 4, oy, tribe, flip, 0, eclipse, HUD_Y, 0);
            }
        }
    }

    g_base_valid = 1;
    g_base_cam_x = cam_x;
    g_base_cam_y = cam_y;
    g_base_eclipse = eclipse;
    g_base_tree_stage = tree_stage;
    g_base_frame = frame;
    g_bank_dirty_full[0] = 1;
    g_bank_dirty_full[1] = 1;
    g_vdma_full_frames++;
}

static void draw_hud_line(uint16_t *fb, int y0, const char *str, uint16_t fg, uint16_t bg) {
    for (int r = 0; r < 8; r++) {
        uint16_t *row = fb + (y0 + r) * (int)VDMA_W;
        for (unsigned x = 0; x < VDMA_W; x++) row[x] = bg;
    }
    int x = 4;
    for (int i = 0; str[i] && x + 5 < (int)VDMA_W; i++, x += 6) {
        unsigned ch = (unsigned char)str[i];
        if (ch < 32u || ch > 126u) continue;
        const uint8_t *cols = FONT5X7 + (ch - 32u) * 5u;
        for (int c = 0; c < 5; c++) {
            uint8_t bits = cols[c];
            for (int r = 0; r < 7; r++) {
                if (bits & (1u << r)) {
                    fb[(y0 + r) * (int)VDMA_W + x + c] = fg;
                }
            }
        }
    }
}

static void draw_hud_bar(uint16_t *fb, uint32_t tick, unsigned pop, unsigned year,
                         unsigned tribes, unsigned stage, unsigned vitality,
                         int auto_cam, unsigned speed_idx, int repro_locked) {
    static const char *const spd_names[5] = { "1X", "2X", "4X", "8X", "PAUSE" };
    char line1[97];
    char line2[97];
    snprintf(line1, sizeof(line1),
        "SILICONARIUM | CRESCENT BAY | M3 PLY2D | CAM:%-5s | SPD:%-5s %s",
        auto_cam ? "AUTO" : "FIXED",
        spd_names[speed_idx < 5u ? speed_idx : 0u],
        repro_locked ? "[LOCK]" : "");
    snprintf(line2, sizeof(line2),
        "T=%06lu  P=%03u  Y=%03u  A=%u  S=%u  V=%03u   KEY1:CAM KEY2:SPD KEY3:LOCK KEY4:VIEW",
        (unsigned long)tick, pop, year, tribes, stage, vitality);

    uint16_t sep = g_pal565[19];
    uint16_t bg  = g_pal565[0];
    uint16_t fg1 = g_pal565[20];
    uint16_t fg2 = (speed_idx == 4u) ? g_pal565[22] : (repro_locked ? g_pal565[26] : g_pal565[31]);

    uint16_t *srow = fb + HUD_Y * (int)VDMA_W;
    for (unsigned x = 0; x < VDMA_W; x++) srow[x] = sep;
    draw_hud_line(fb, HUD_Y + 1, line1, fg1, bg);
    draw_hud_line(fb, HUD_Y + 9, line2, fg2, bg);
    dcache_flush_range((uint32_t)(fb + HUD_Y * (int)VDMA_W), VDMA_W * 18u * 2u);
}

void vdma_render_world(
    const uint8_t *terrain, const uint8_t *res, const uint8_t *amt,
    const uint8_t *species, const uint8_t *bldg, const uint8_t *owner,
    const uint8_t *farm_growth,
    int cam_x, int cam_y, unsigned tree_stage, unsigned tick, int eclipse,
    const uint8_t *ent_buf, unsigned ent_count,
    const uint8_t *part_buf, unsigned part_count,
    unsigned pop, unsigned year, unsigned tribes, unsigned vitality,
    int auto_cam, unsigned speed_idx, int repro_locked) {
    if (!g_atlas_ok) return;
    volatile uint32_t *vdma = (volatile uint32_t *)VDMA_BASE;

    // Wait only if a previous vblank flip is still pending so we never draw into the scanout bank.
    while (vdma[1] & 2u) {}

    uint32_t st = vdma[1];
    unsigned active_bank = st & 1u;
    unsigned back_bank = active_bank ^ 1u;
    uint32_t back_addr = back_bank ? VDMA_BANK1 : VDMA_BANK0;
    uint16_t *fb = (uint16_t *)back_addr;
    const uint16_t *base_fb = (const uint16_t *)BASE_FB;
    unsigned frame = (tick >> 4) & 1u;
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal565;

    if (g_vdma_frames == 0u) g_vdma_vsync_start = (st >> 16) & 0xffffu;

    int need_rebuild = !g_base_valid || (cam_x != g_base_cam_x) || (cam_y != g_base_cam_y) ||
                       (eclipse != g_base_eclipse) || (tree_stage != g_base_tree_stage);
    int water_flipped = (g_base_valid && frame != g_base_frame);
    if (need_rebuild) {
        rebuild_base_layer(terrain, res, amt, species, bldg, owner, farm_growth,
                           cam_x, cam_y, tree_stage, frame, eclipse);
    } else if (water_flipped) {
        g_base_frame = frame;
    }

    int did_full = g_bank_dirty_full[back_bank];
    if (did_full) {
        memcpy(fb, base_fb, (size_t)VDMA_W * (size_t)HUD_Y * 2u);
        g_bank_dirty_full[back_bank] = 0;
        g_prev_rect_cnt[back_bank] = 0;
    } else {
        // 1. Restore only previous frame's dynamic sprite/particle rects from clean base_fb.
        unsigned pcnt = g_prev_rect_cnt[back_bank];
        for (unsigned i = 0; i < pcnt; i++) {
            DirtyRect *r = &g_prev_rects[back_bank][i];
            copy_rect_from_base(fb, base_fb, r->x0, r->y0, r->x1, r->y1);
            dcache_flush_rect(back_addr, r->x0, r->y0, r->x1, r->y1);
        }
        // 2. Patch any changed static tile OR animated water/moat tile (when water_flipped)
        for (int ty = 0; ty < 43; ty++) {
            int wy = cam_y + ty;
            for (int tx = 0; tx < 80; tx++) {
                int wx = cam_x + tx;
                unsigned ci = (unsigned)(wy * GRID_W + wx);
                uint8_t tv = terrain[ci], bv = bldg[ci];
                uint16_t sig = cell_sig(tv, res[ci], amt[ci], bv, owner[ci], farm_growth[ci]);
                int sig_changed = (sig != g_tile_sig[ty * 80 + tx]);
                int is_water = (tv == 0u || tv == 1u || bv == 8u);
                if (sig_changed || (water_flipped && is_water)) {
                    g_tile_sig[ty * 80 + tx] = sig;
                    unsigned tidx = terrain_tile_index(tv, bv, farm_growth[ci], wx, wy, frame);
                    draw_tile_to_fb((uint32_t *)BASE_FB, pal, tx, ty, tidx);
                    int rv = res[ci], sid = -1, flip = 0;
                    unsigned tr = owner[ci];
                    if (bv != 0u) sid = building_sprite_id(bv, frame);
                    else if (rv == 1 && amt[ci] > 0) { sid = tree_sprite_id(species[ci], amt[ci]); flip = ((wx + wy) & 1); }
                    else if (rv == 2) sid = amt[ci] > 0 ? 16 : 17;
                    else if (rv == 3 && amt[ci] > 0) sid = tv == 5 ? 22 : 23;
                    else if (rv == 4) sid = 18;
                    if (sid >= 0) {
                        blit_sprite_clip((uint16_t *)BASE_FB, (unsigned)sid, tx * 8 + 4, ty * 8 + 7, tr, flip, 0, eclipse, HUD_Y, 0);
                    }
                    int rx0 = tx * 8, ry0 = ty * 8;
                    copy_rect_from_base(fb, base_fb, rx0, ry0, rx0 + 8, ry0 + 8);
                    dcache_flush_rect(back_addr, rx0, ry0, rx0 + 8, ry0 + 8);
                    if (sig_changed) g_bank_dirty_full[active_bank] = 1;
                }
            }
        }
    }

    // 3. Draw dynamic OAM entities & record dirty rects for next time this bank is written.
    unsigned new_cnt = 0;
    for (unsigned i = 0; i < ent_count; i++) {
        const uint8_t *p = ent_buf + i * 6u;
        uint32_t lo = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
        int sx = (int)(lo & 0x3ffu) - 16;
        int sy = (int)((lo >> 10) & 0x1ffu) - 16;
        unsigned sp = (lo >> 19) & 0x7fu;
        unsigned tribe = (lo >> 26) & 0x7u;
        int flip = (int)((lo >> 29) & 1u);
        int flash = (int)((lo >> 30) & 1u);
        DirtyRect dr = { 0, 0, 0, 0 };
        blit_sprite_clip(fb, sp, sx, sy, tribe, flip, flash, eclipse, HUD_Y, &dr);
        if (dr.x1 > dr.x0 && dr.y1 > dr.y0) {
            if (!did_full) dcache_flush_rect(back_addr, dr.x0, dr.y0, dr.x1, dr.y1);
            if (new_cnt < MAX_RECTS) g_prev_rects[back_bank][new_cnt++] = dr;
        }
    }

    // 4. Draw particles (2x1 dots)
    for (unsigned i = 0; i < part_count; i++) {
        const uint8_t *p = part_buf + i * 3u;
        uint32_t pw = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16);
        int px = (int)(pw & 0x3ffu);
        int py = (int)((pw >> 10) & 0x1ffu);
        unsigned col = (pw >> 19) & 0x1fu;
        uint16_t rgb = pal[col];
        if (px >= 0 && px < (int)VDMA_W && py >= 0 && py < HUD_Y) {
            fb[py * (int)VDMA_W + px] = rgb;
            if (px + 1 < (int)VDMA_W) fb[py * (int)VDMA_W + px + 1] = rgb;
            if (!did_full) dcache_flush_rect(back_addr, px, py, px + 2, py + 1);
            if (new_cnt < MAX_RECTS) {
                DirtyRect dr = { (int16_t)px, (int16_t)py, (int16_t)(px + 2), (int16_t)(py + 1) };
                g_prev_rects[back_bank][new_cnt++] = dr;
            }
        }
    }
    g_prev_rect_cnt[back_bank] = new_cnt;

    if (did_full) {
        dcache_flush_range(back_addr, (uint32_t)VDMA_W * (uint32_t)HUD_Y * 2u);
    }

    // 5. Crisp 18px bottom HUD bar (always synced with live simulation & KEY1-KEY4 states).
    draw_hud_bar(fb, tick, pop, year, tribes, tree_stage, vitality, auto_cam, speed_idx, repro_locked);

    vdma[0] = 0x3u; // enable + tear-free vblank page flip
    g_vdma_frames++;
    g_vdma_vsync_last = (vdma[1] >> 16) & 0xffffu;
}
