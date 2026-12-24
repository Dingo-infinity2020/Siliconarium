#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include "font5x7_rom.h"
#include "world_primitives.h"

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
#define SQUASH_NUM  174          /* 174 / 256 = 0.6797 ≈ 0.68 (matches ply2d 0° oblique) */
#define VIS_ROWS    63           /* ceil(342 / (8 * 0.6797)) = 63 visible 2.5D rows */
#define TILE_WORDS  158          /* ceil(80 * 63 / 32) = 158 words per bank */
#define MAX_RECTS   768
#define MAX_SPAN_RUNS 4096
#define MAX_SPAN_PX   16384

static inline int proj_y(int rel_wpy) { return (rel_wpy * SQUASH_NUM) >> 8; }
static inline int row_sy(int ty) { return (ty * 8 * SQUASH_NUM) >> 8; }
static inline int elev_to_lift(int h) {
    if (h <= 56) return 0;
    int dz = (h - 56) >> 4;
    return dz > 12 ? 12 : dz;
}
static inline void world_to_screen(int cam_x, int cam_y, int wpx, int wpy, int wz, int *sx, int *sy) {
    *sx = wpx - cam_x * 8;
    *sy = proj_y(wpy - cam_y * 8) - wz;
}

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

typedef struct {
    uint8_t  dy;
    uint8_t  dx;
    uint8_t  len;
    uint8_t  flags; /* bit0: contains tribe dye 0xf0..0xf3 */
    uint16_t px_off;
} SpanRun;

typedef struct {
    uint16_t run_start;
    uint16_t run_count;
    uint8_t  w, h;
    int8_t   anchor_x, anchor_y;
} SpanSprite;

static const uint16_t *g_pal565 = 0;
static const uint16_t *g_dye565 = 0;
static const uint8_t  *g_tiles  = 0;
static const SpriteDesc *g_sdesc = 0;
static const uint8_t  *g_spix   = 0;
static uint32_t g_atlas_bytes   = 0;
static int g_atlas_ok           = 0;
static uint16_t g_pal_eclipse[256];
static uint16_t g_pal_tod[4][256];         // 0=DAY, 1=DUSK, 2=NIGHT, 3=DAWN
static uint16_t g_cel_lut[4][256];         // Phase 2: exact 2 KB 4-band RGB565 Cel-Shading LUT
static uint16_t g_wx_water_lut[4][5][7];   // [tod/eclipse][weather 0..4][deep..foam]
static SpanSprite g_span_sprites[66];
static SpanRun    g_span_runs[MAX_SPAN_RUNS];
static uint8_t    g_span_px[MAX_SPAN_PX];
static uint16_t   g_span_run_used = 0;
static uint16_t   g_span_px_used  = 0;
static unsigned g_cur_tod = 0u;
static unsigned g_base_tod = 99u;

// Dirty-rect & static base-layer cache state
static int g_base_valid = 0;
static int g_base_cam_x = -1, g_base_cam_y = -1;
static int g_base_eclipse = -1;
static unsigned g_base_tree_stage = 99u;
static unsigned g_base_frame = 99u;
static unsigned g_base_wstep = 99999u;
static unsigned g_base_view = 99u;
static int g_bank_dirty_full[2] = { 1, 1 };
static uint8_t g_water_band_dirty[2] = { 0, 0 }; // 8 row-bands bitmask (synced to both banks)
static uint32_t g_tile_dirty_bits[2][TILE_WORDS]; // 80*63 = 5040 tiles -> 158 words per bank
static unsigned g_base_weather_hash = 0;
static unsigned g_last_full_tick = 0;
static DirtyRect g_prev_rects[2][MAX_RECTS];
static unsigned  g_prev_rect_cnt[2] = { 0, 0 };
static uint16_t  g_tile_sig[80 * VIS_ROWS];
static uint8_t   g_ruin_sig[80 * VIS_ROWS];
static const uint8_t *g_bldg_ruin = 0;

void vdma_set_ruin_ptr(const uint8_t *ruin_stage) {
    g_bldg_ruin = ruin_stage;
}
static char      g_hud_cache1[2][97];
static char      g_hud_cache2[2][97];
static uint16_t  g_hud_fg2_bank[2] = { 0, 0 };
static int       g_hud_dirty[2] = { 1, 1 };
static uint32_t  g_vdma_timeouts = 0;

// Performance counters
static uint32_t g_vdma_frames = 0;
static uint32_t g_vdma_full_frames = 0;
static uint32_t g_vdma_vsync_start = 0;
static uint32_t g_vdma_vsync_last = 0;
static uint32_t g_prof_restore = 0;
static uint32_t g_prof_water = 0;
static uint32_t g_prof_ent = 0;
static uint32_t g_prof_wx = 0;
static uint32_t g_prof_hud = 0;
static uint32_t g_prof_wait = 0;
static uint32_t g_prof_rebuild = 0;
static uint32_t g_prof_tile_upd = 0;
static uint32_t g_dv_min_win = 0xffffffffu;
static uint32_t g_dv_max_win = 0;
static uint32_t g_dv_spikes_win = 0; /* frames with dv > 6 vsyncs (>100ms) */

/* V27: true non-wrapping 60Hz vsync counter (wraps every ~18.2 min, zero 15-bit wrap distortion) */
static inline uint32_t prof_ticks_now(void) {
    return (*(volatile uint32_t *)0x40620004u) >> 16;
}
static inline uint32_t prof_delta(uint32_t t0, uint32_t t1) {
    return (t1 - t0) & 0xffffu;
}
static inline void tile_dirty_set(unsigned bank, unsigned idx) {
    g_tile_dirty_bits[bank][idx >> 5] |= (1u << (idx & 31u));
}
static inline int tile_dirty_take(unsigned bank, unsigned idx) {
    uint32_t w = g_tile_dirty_bits[bank][idx >> 5];
    uint32_t m = (1u << (idx & 31u));
    if (w & m) {
        g_tile_dirty_bits[bank][idx >> 5] = w & ~m;
        return 1;
    }
    return 0;
}
static inline void tile_dirty_clear_bank(unsigned bank) {
    memset(g_tile_dirty_bits[bank], 0, sizeof(g_tile_dirty_bits[bank]));
}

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

static inline void dcache_flush_range_nombar(uint32_t addr, uint32_t bytes) {
    if (bytes == 0u) return;
    uint32_t start = addr & ~31u;
    uint32_t end = (addr + bytes + 31u) & ~31u;
    for (uint32_t p = start; p < end; p += 16u) {
        __asm__ volatile("wdc.flush %0, r0" :: "r"(p) : "memory");
    }
}

static inline void dcache_flush_range(uint32_t addr, uint32_t bytes) {
    dcache_flush_range_nombar(addr, bytes);
    __asm__ volatile("mbar 0" ::: "memory");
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
        dcache_flush_range_nombar(row_addr, row_bytes);
    }
    __asm__ volatile("mbar 0" ::: "memory");
}

static void copy_rect_from_base(uint16_t *dst_fb, const uint16_t *src_fb,
                                int x0, int y0, int x1, int y1) {
    if (x0 < 0) x0 = 0;
    if (y0 < 0) y0 = 0;
    if (x1 > (int)VDMA_W) x1 = (int)VDMA_W;
    if (y1 > HUD_Y) y1 = HUD_Y;
    if (x0 >= x1 || y0 >= y1) return;
    int w = x1 - x0;
    if (w >= 4 && ((x0 & 1) == 0) && ((w & 1) == 0)) {
        int w32 = w >> 1;
        for (int y = y0; y < y1; y++) {
            uint32_t *d = (uint32_t *)(dst_fb + y * (int)VDMA_W + x0);
            const uint32_t *s = (const uint32_t *)(src_fb + y * (int)VDMA_W + x0);
            for (int i = 0; i < w32; i++) d[i] = s[i];
        }
    } else {
        for (int y = y0; y < y1; y++) {
            uint16_t *d = dst_fb + y * (int)VDMA_W + x0;
            const uint16_t *s = src_fb + y * (int)VDMA_W + x0;
            for (int i = 0; i < w; i++) d[i] = s[i];
        }
    }
}

static inline uint16_t pack565(unsigned r, unsigned g, unsigned b);
static inline uint16_t blend565_50(uint16_t a, uint16_t b);

static inline uint16_t tint_tod_565(uint16_t c, unsigned idx, unsigned tod) {
    if (tod == 0u) return c;
    // Keep warm emissive lights (amber windows, torches, hearth glow) warmly lit at night!
    int is_emissive = (idx == 22u || idx == 23u || idx == 26u || idx == 30u || (idx >= 144u && idx <= 151u));
    unsigned r = (c >> 11) & 0x1fu, g = (c >> 5) & 0x3fu, b = c & 0x1fu;
    if (tod == 1u) { // DUSK: gentle golden-amber hour
        r = (r * 9u + 4u) >> 3; if (r > 31u) r = 31u;
        g = (g * 8u) >> 3;
        b = (b * 7u) >> 3;
    } else if (tod == 2u) { // NIGHT: cool indigo twilight (readable, emissive glows warm)
        if (is_emissive) return c;
        r = (r * 5u + 1u) >> 3;
        g = (g * 6u + 1u) >> 3;
        b = (b * 8u + 4u) >> 3; if (b > 31u) b = 31u;
    } else { // DAWN: soft morning peach warmth
        r = (r * 9u + 2u) >> 3; if (r > 31u) r = 31u;
        g = (g * 8u + 2u) >> 3; if (g > 63u) g = 63u;
        b = (b * 8u) >> 3;
    }
    return pack565(r, g, b);
}

static void build_water_luts(void) {
    for (int tod = 0; tod < 4; tod++) {
        uint16_t base_deep = g_pal_tod[tod][1];
        uint16_t base_mid  = g_pal_tod[tod][2];
        uint16_t base_shal = g_pal_tod[tod][3];
        uint16_t base_foam = g_pal_tod[tod][4];
        for (int lw = 0; lw < 5; lw++) {
            uint16_t c_deep = base_deep, c_mid = base_mid, c_shal = base_shal, c_foam = base_foam;
            if (lw == 3) {
                c_deep = blend565_50(base_deep, pack565(2, 10, 14));
                c_mid  = blend565_50(base_mid,  pack565(4, 17, 21));
                c_shal = blend565_50(base_shal, pack565(5, 25, 23));
            } else if (lw == 2) {
                c_deep = blend565_50(c_deep, pack565(3, 12, 14));
                c_mid  = blend565_50(c_mid,  pack565(6, 20, 21));
            } else if (lw == 4) {
                c_shal = blend565_50(c_shal, pack565(10, 36, 20));
            }
            g_wx_water_lut[tod][lw][0] = c_deep;
            g_wx_water_lut[tod][lw][1] = blend565_50(c_deep, c_mid);
            g_wx_water_lut[tod][lw][2] = c_mid;
            g_wx_water_lut[tod][lw][3] = c_shal;
            g_wx_water_lut[tod][lw][4] = blend565_50(c_mid, c_shal);
            g_wx_water_lut[tod][lw][5] = blend565_50(c_shal, c_foam);
            g_wx_water_lut[tod][lw][6] = c_foam;
        }
    }
}

static void build_cel_lut(void) {
    /* Exact 2 KB (4 * 256 * 2 B) RGB565 4-band Cel-Shading LUT matching ply2d defaults:
     * band 0: 0.73x shadow (187/256), band 1: 0.87x (223/256),
     * band 2: 1.01x lit (258/256),    band 3: 1.14x key highlight (292/256) */
    static const unsigned mult[4] = { 187u, 223u, 258u, 292u };
    for (int b = 0; b < 4; b++) {
        unsigned m = mult[b];
        for (unsigned i = 0; i < 256u; i++) {
            uint16_t c = g_pal565[i];
            unsigned r = (((c >> 11) & 0x1fu) * m) >> 8;
            unsigned g = (((c >> 5) & 0x3fu) * m) >> 8;
            unsigned bl = ((c & 0x1fu) * m) >> 8;
            if (b == 0 && bl < 30u) bl += 1u; /* subtle cool ambient shadow */
            if (r > 31u) r = 31u;
            if (g > 63u) g = 63u;
            if (bl > 31u) bl = 31u;
            g_cel_lut[b][i] = pack565(r, g, bl);
        }
    }
}

static void build_span_sprites(void) {
    /* Phase 2: Pack atlas.bin sprites into ply2d/cache SpanSprite horizontal RLE format */
    g_span_run_used = 0;
    g_span_px_used = 0;
    for (unsigned sid = 0; sid < 66u; sid++) {
        const SpriteDesc *s = &g_sdesc[sid];
        SpanSprite *ss = &g_span_sprites[sid];
        ss->w = s->w;
        ss->h = s->h;
        ss->anchor_x = s->anchor_x;
        ss->anchor_y = s->anchor_y;
        ss->run_start = g_span_run_used;
        ss->run_count = 0;
        const uint8_t *src = g_spix + s->offset;
        for (int dy = 0; dy < s->h; dy++) {
            const uint8_t *row = src + dy * s->w;
            int dx = 0;
            while (dx < s->w) {
                while (dx < s->w && row[dx] == 0xffu) dx++;
                if (dx >= s->w) break;
                int start = dx;
                uint8_t flags = 0;
                while (dx < s->w && row[dx] != 0xffu) {
                    uint8_t c = row[dx];
                    if (c >= 0xf0u && c <= 0xf3u) flags |= 1u;
                    dx++;
                }
                int len = dx - start;
                if (g_span_run_used < MAX_SPAN_RUNS && (uint32_t)g_span_px_used + (uint32_t)len <= MAX_SPAN_PX) {
                    SpanRun *sr = &g_span_runs[g_span_run_used++];
                    sr->dy = (uint8_t)dy;
                    sr->dx = (uint8_t)start;
                    sr->len = (uint8_t)len;
                    sr->flags = flags;
                    sr->px_off = g_span_px_used;
                    memcpy(g_span_px + g_span_px_used, row + start, (size_t)len);
                    g_span_px_used = (uint16_t)(g_span_px_used + len);
                    ss->run_count++;
                }
            }
        }
    }
}

int vdma_atlas_init(void) {
    uint32_t len = (uint32_t)(atlas_bin_end - atlas_bin);
    if (len < sizeof(AtlasHeader)) return 0;
    memcpy((void *)ATLAS_ADDR, atlas_bin, len);
    dcache_flush_range(ATLAS_ADDR, len);

    const AtlasHeader *hdr = (const AtlasHeader *)ATLAS_ADDR;
    if (hdr->magic != 0x41544c53u || hdr->version != 2u ||
        hdr->palette_count != 256u || hdr->tribe_count != 7u ||
        hdr->tile_count != 20u || hdr->sprite_count != 66u ||
        hdr->total_bytes != len) {
        return 0;
    }
    const uint8_t *base = (const uint8_t *)ATLAS_ADDR;
    g_pal565 = (const uint16_t *)(base + 32u);
    g_dye565 = (const uint16_t *)(base + 32u + 512u);
    g_tiles  = base + hdr->tile_data_offset;
    g_sdesc  = (const SpriteDesc *)(base + hdr->sprite_desc_offset);
    g_spix   = base + hdr->sprite_data_offset;
    g_atlas_bytes = len;
    for (unsigned i = 0; i < 256u; i++) {
        uint16_t base_c = g_pal565[i];
        g_pal_eclipse[i] = (i < 32u) ? eclipse_remap_565((uint8_t)i, base_c) : tint_tod_565(base_c, i, 2u);
        for (unsigned t = 0; t < 4u; t++) {
            g_pal_tod[t][i] = tint_tod_565(base_c, i, t);
        }
    }
    g_cur_tod = 0u;
    g_base_tod = 99u;
    build_water_luts();
    build_cel_lut();
    build_span_sprites();
    g_base_valid = 0;
    g_bank_dirty_full[0] = 1;
    g_bank_dirty_full[1] = 1;
    g_water_band_dirty[0] = 0;
    g_water_band_dirty[1] = 0;
    tile_dirty_clear_bank(0);
    tile_dirty_clear_bank(1);
    g_prev_rect_cnt[0] = 0;
    g_prev_rect_cnt[1] = 0;
    g_hud_cache1[0][0] = 0; g_hud_cache1[1][0] = 0;
    g_hud_cache2[0][0] = 0; g_hud_cache2[1][0] = 0;
    g_hud_fg2_bank[0] = 0;  g_hud_fg2_bank[1] = 0;
    g_hud_dirty[0] = 1;
    g_hud_dirty[1] = 1;
    g_vdma_timeouts = 0;
    g_vdma_frames = 0;
    g_vdma_full_frames = 0;
    g_prof_restore = g_prof_water = g_prof_ent = g_prof_wx = g_prof_hud = g_prof_wait = g_prof_rebuild = g_prof_tile_upd = 0;
    g_dv_min_win = 0xffffffffu;
    g_dv_max_win = 0;
    g_dv_spikes_win = 0;
    g_atlas_ok = 1;
    return 1;
}

static uint8_t g_elev_valid = 0;
void vdma_invalidate_all(void) {
    g_base_valid = 0;
    g_elev_valid = 0; /* V23: MUST rebuild g_elev[] on world RESET / reseed! */
    g_bank_dirty_full[0] = 1;
    g_bank_dirty_full[1] = 1;
    g_water_band_dirty[0] = 0;
    g_water_band_dirty[1] = 0;
    tile_dirty_clear_bank(0);
    tile_dirty_clear_bank(1);
    g_prev_rect_cnt[0] = 0;
    g_prev_rect_cnt[1] = 0;
    g_hud_cache1[0][0] = 0; g_hud_cache1[1][0] = 0;
    g_hud_cache2[0][0] = 0; g_hud_cache2[1][0] = 0;
    g_hud_fg2_bank[0] = 0;  g_hud_fg2_bank[1] = 0;
    g_hud_dirty[0] = 1;
    g_hud_dirty[1] = 1;
}

void vdma_get_profile(uint32_t *out_rest, uint32_t *out_water, uint32_t *out_ent,
                      uint32_t *out_wx, uint32_t *out_hud, uint32_t *out_wait, uint32_t *out_tupd) {
    *out_rest = g_prof_restore;
    *out_water = g_prof_water;
    *out_ent = g_prof_ent;
    *out_wx = g_prof_wx;
    *out_hud = g_prof_hud;
    *out_wait = g_prof_wait;
    *out_tupd = g_prof_tile_upd;
}

uint32_t vdma_get_rebuild_prof(void) {
    return g_prof_rebuild;
}

void vdma_take_pacing_window(uint32_t *out_min, uint32_t *out_max, uint32_t *out_spikes) {
    *out_min = (g_dv_min_win == 0xffffffffu) ? 0u : g_dv_min_win;
    *out_max = g_dv_max_win;
    *out_spikes = g_dv_spikes_win;
    g_dv_min_win = 0xffffffffu;
    g_dv_max_win = 0;
    g_dv_spikes_win = 0;
}

void vdma_reset_sync(void) {
    vdma_invalidate_all();
    volatile uint32_t *vdma = (volatile uint32_t *)VDMA_BASE;
    // Wait briefly for pixel_clk/vsync to resume after physical RESET relock (bounded).
    unsigned v0 = (vdma[1] >> 16) & 0xffffu;
    for (unsigned t = 0; t < 250000u; t++) {
        uint32_t st = vdma[1];
        if (((st >> 16) & 0xffffu) != v0 && (st & 2u) == 0u) {
            break;
        }
    }
}

uint32_t vdma_get_timeouts(void) { return g_vdma_timeouts; }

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
    return eclipse ? g_pal_eclipse[code] : g_pal_tod[g_cur_tod & 3u][code];
}

static void blit_sprite_clip(uint16_t *fb, unsigned sprite_id, int ox, int oy,
                             unsigned tribe, int flip, int flash, int eclipse,
                             int max_y, DirtyRect *out_rect) {
    if (sprite_id >= 66u) return;
    const SpanSprite *ss = &g_span_sprites[sprite_id];
    int sw = ss->w, sh = ss->h;
    int x0 = ox - ss->anchor_x;
    int y0 = oy - ss->anchor_y;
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

    /* Phase 2: pure C ply2d SpanSprite horizontal RLE blit (ignoreZ: true opaque-run fast path) */
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal_tod[g_cur_tod & 3u];
    const uint16_t *dye = &g_dye565[((tribe < 7u) ? tribe : 0u) * 4u];
    uint16_t white = g_pal565[31];
    const SpanRun *runs = &g_span_runs[ss->run_start];
    unsigned rcnt = ss->run_count;

    for (unsigned i = 0; i < rcnt; i++) {
        const SpanRun *sr = &runs[i];
        int py = y0 + sr->dy;
        if (py < ry0) continue;
        if (py >= ry1) break; /* runs are sorted by dy ascending */
        uint16_t *row_dst = fb + py * (int)VDMA_W;
        const uint8_t *px_src = g_span_px + sr->px_off;
        int len = sr->len;
        if (!flip) {
            int px = x0 + sr->dx;
            int k0 = (px < rx0) ? (rx0 - px) : 0;
            int k1 = (px + len > rx1) ? (rx1 - px) : len;
            if (flash) {
                for (int k = k0; k < k1; k++) row_dst[px + k] = white;
            } else if (!(sr->flags & 1u)) {
                for (int k = k0; k < k1; k++) row_dst[px + k] = pal[px_src[k]];
            } else {
                for (int k = k0; k < k1; k++) {
                    uint8_t c = px_src[k];
                    row_dst[px + k] = (c >= 0xf0u && c <= 0xf3u) ? dye[c - 0xf0u] : pal[c];
                }
            }
        } else {
            int px_end = x0 + (sw - 1 - sr->dx);
            for (int k = 0; k < len; k++) {
                int px = px_end - k;
                if (px < rx0) break;
                if (px >= rx1) continue;
                if (flash) {
                    row_dst[px] = white;
                } else {
                    uint8_t c = px_src[k];
                    row_dst[px] = (c >= 0xf0u && c <= 0xf3u) ? dye[c - 0xf0u] : pal[c];
                }
            }
        }
    }
}

static void blit_sprite_clip_sway(uint16_t *fb, unsigned sprite_id, int ox, int oy,
                                  unsigned tribe, int flip, int eclipse, int max_y, int sway_px) {
    if (sprite_id >= 66u) return;
    if (sway_px == 0) {
        blit_sprite_clip(fb, sprite_id, ox, oy, tribe, flip, 0, eclipse, max_y, 0);
        return;
    }
    const SpriteDesc *s = &g_sdesc[sprite_id];
    int sw = s->w, sh = s->h;
    int x0 = ox - s->anchor_x;
    int y0 = oy - s->anchor_y;
    int half = sh / 2;
    const uint8_t *src_base = g_spix + s->offset;
    for (int sy = 0; sy < sh; sy++) {
        int py = y0 + sy;
        if (py < 0 || py >= max_y) continue;
        /* Pin roots/trunk steady; shear upper canopy gently by wind */
        int shift = (sy < half) ? ((sy < (half >> 1)) ? sway_px : (sway_px > 0 ? 1 : -1)) : 0;
        const uint8_t *row_src = src_base + sy * sw;
        uint16_t *row_dst = fb + py * (int)VDMA_W;
        for (int sx_i = 0; sx_i < sw; sx_i++) {
            int px = x0 + sx_i + shift;
            if (px < 0 || px >= (int)VDMA_W) continue;
            int sx = flip ? (sw - 1 - sx_i) : sx_i;
            uint8_t c = row_src[sx];
            if (c == 0xffu) continue;
            row_dst[px] = resolve_px(c, tribe, eclipse);
        }
    }
}

static inline unsigned hash2d(int x, int y) {
    uint32_t h = (uint32_t)(x * 374761393u + y * 668265263u);
    h = (h ^ (h >> 13)) * 1274126177u;
    return (unsigned)(h ^ (h >> 16));
}

static unsigned terrain_tile_index(uint8_t t, uint8_t b, uint8_t farm_growth,
                                   int x, int y, unsigned frame) {
    unsigned h = hash2d(x, y);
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
        case 3: return 6u + (h & 3u);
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

static inline uint16_t pack565(unsigned r, unsigned g, unsigned b) {
    return (uint16_t)(((r & 0x1fu) << 11) | ((g & 0x3fu) << 5) | (b & 0x1fu));
}

static inline uint16_t blend565_50(uint16_t a, uint16_t b) {
    unsigned ar = (a >> 11) & 0x1fu, ag = (a >> 5) & 0x3fu, ab = a & 0x1fu;
    unsigned br = (b >> 11) & 0x1fu, bg = (b >> 5) & 0x3fu, bb = b & 0x1fu;
    return pack565((ar + br) >> 1, (ag + bg) >> 1, (ab + bb) >> 1);
}

static inline uint8_t zone_weather_at(const uint8_t *weather, int wx, int wy) {
    if (!weather) return 0u;
    int zx = wx / 20; if (zx < 0) zx = 0; else if (zx > 7) zx = 7;
    int zy = wy / 18; if (zy < 0) zy = 0; else if (zy > 4) zy = 4;
    return weather[zy * 8 + zx];
}

static inline uint16_t darken565_12pct(uint16_t c) {
    unsigned r = (c >> 11) & 0x1fu, g = (c >> 5) & 0x3fu, b = c & 0x1fu;
    r = (r * 7u) >> 3;
    g = (g * 7u) >> 3;
    b = (b * 7u + 1u) >> 3;
    return pack565(r, g, b);
}

static inline uint16_t shadow565_soft(uint16_t c) {
    // Cool ambient-occlusion contact shadow (~62.5% brightness, subtle twilight blue shift)
    unsigned r = (c >> 11) & 0x1fu, g = (c >> 5) & 0x3fu, b = c & 0x1fu;
    r = (r * 5u) >> 3;
    g = (g * 5u) >> 3;
    b = (b * 6u + 1u) >> 3;
    return pack565(r, g, b);
}

static inline uint16_t lift565_sun(uint16_t c) {
    // Subtle golden-hour NW bevel highlight (+~12% warm lift)
    unsigned r = (c >> 11) & 0x1fu, g = (c >> 5) & 0x3fu, b = c & 0x1fu;
    r = r + 3u; if (r > 31u) r = 31u;
    g = g + 5u; if (g > 63u) g = 63u;
    b = b + 1u; if (b > 31u) b = 31u;
    return pack565(r, g, b);
}

static void blit_sprite_clip_subrect(uint16_t *fb, unsigned sprite_id, int ox, int oy,
                                     unsigned tribe, int flip, int eclipse,
                                     int clip_x0, int clip_y0, int clip_x1, int clip_y1) {
    if (sprite_id >= 66u) return;
    const SpanSprite *ss = &g_span_sprites[sprite_id];
    int sw = ss->w, sh = ss->h;
    int x0 = ox - ss->anchor_x;
    int y0 = oy - ss->anchor_y;
    int rx0 = x0 < clip_x0 ? clip_x0 : x0;
    int ry0 = y0 < clip_y0 ? clip_y0 : y0;
    int rx1 = x0 + sw; if (rx1 > clip_x1) rx1 = clip_x1;
    int ry1 = y0 + sh; if (ry1 > clip_y1) ry1 = clip_y1;
    if (rx0 >= rx1 || ry0 >= ry1) return;

    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal_tod[g_cur_tod & 3u];
    const uint16_t *dye = &g_dye565[((tribe < 7u) ? tribe : 0u) * 4u];
    const SpanRun *runs = &g_span_runs[ss->run_start];
    unsigned rcnt = ss->run_count;
    for (unsigned i = 0; i < rcnt; i++) {
        const SpanRun *sr = &runs[i];
        int py = y0 + sr->dy;
        if (py < ry0) continue;
        if (py >= ry1) break;
        uint16_t *row_dst = fb + py * (int)VDMA_W;
        const uint8_t *px_src = g_span_px + sr->px_off;
        int len = sr->len;
        if (!flip) {
            int px = x0 + sr->dx;
            int k0 = (px < rx0) ? (rx0 - px) : 0;
            int k1 = (px + len > rx1) ? (rx1 - px) : len;
            if (!(sr->flags & 1u)) {
                for (int k = k0; k < k1; k++) row_dst[px + k] = pal[px_src[k]];
            } else {
                for (int k = k0; k < k1; k++) {
                    uint8_t c = px_src[k];
                    row_dst[px + k] = (c >= 0xf0u && c <= 0xf3u) ? dye[c - 0xf0u] : pal[c];
                }
            }
        } else {
            int px_end = x0 + (sw - 1 - sr->dx);
            for (int k = 0; k < len; k++) {
                int px = px_end - k;
                if (px < rx0) break;
                if (px >= rx1) continue;
                uint8_t c = px_src[k];
                row_dst[px] = (c >= 0xf0u && c <= 0xf3u) ? dye[c - 0xf0u] : pal[c];
            }
        }
    }
}

static void draw_contact_shadow(uint16_t *fb, int ox, int oy, int half_w, int max_y, DirtyRect *expand) {
    // Soft elliptical SE-shifted ground contact shadow (tabletop diorama depth)
    int sx0 = ox - half_w + 1;
    int sx1 = ox + half_w + 1;
    int sy0 = oy - 1;
    int sy1 = oy + 1;
    if (sx0 < 0) sx0 = 0;
    if (sx1 > (int)VDMA_W) sx1 = (int)VDMA_W;
    if (sy0 < 0) sy0 = 0;
    if (sy1 > max_y) sy1 = max_y;
    if (sx0 >= sx1 || sy0 >= sy1) return;
    for (int y = sy0; y < sy1; y++) {
        uint16_t *row = fb + y * (int)VDMA_W;
        int x_pad = (y == sy0) ? 0 : 1;
        int ax0 = sx0 + x_pad;
        int ax1 = sx1 - x_pad;
        for (int x = ax0; x < ax1; x++) {
            row[x] = shadow565_soft(row[x]);
        }
    }
    if (expand) {
        if (expand->x1 > expand->x0) {
            if (sx0 < expand->x0) expand->x0 = (int16_t)sx0;
            if (sy0 < expand->y0) expand->y0 = (int16_t)sy0;
            if (sx1 > expand->x1) expand->x1 = (int16_t)sx1;
            if (sy1 > expand->y1) expand->y1 = (int16_t)sy1;
        } else {
            expand->x0 = (int16_t)sx0; expand->y0 = (int16_t)sy0;
            expand->x1 = (int16_t)sx1; expand->y1 = (int16_t)sy1;
        }
    }
}

static inline uint16_t brighten565_soft(uint16_t c) {
    unsigned r = (c >> 11) & 0x1fu, g = (c >> 5) & 0x3fu, b = c & 0x1fu;
    r = r + 5u; if (r > 31u) r = 31u;
    g = g + 10u; if (g > 63u) g = 63u;
    b = b + 7u; if (b > 31u) b = 31u;
    return pack565(r, g, b);
}

static inline uint32_t weather_sig(const uint8_t *weather) {
    if (!weather) return 0u;
    uint32_t h = 2166136261u;
    for (int i = 0; i < 40; i++) h = (h ^ weather[i]) * 16777619u;
    return h;
}

static inline uint32_t darken565_12pct_32(uint32_t p2) {
    // 7/8 brightness on 2 packed RGB565 pixels simultaneously (exact 87.5%, zero unpack/repack)
    return ((p2 >> 1) & 0x7BEF7BEFu) + ((p2 >> 2) & 0x39E739E7u) + ((p2 >> 3) & 0x18E318E3u);
}

static void draw_water_tile_fx(uint16_t *fb, const uint8_t *terrain, const uint8_t *weather,
                               uint8_t tv, uint8_t bv,
                               int tx, int ty, int wx, int wy, unsigned wphase, int eclipse) {
    uint8_t lw = zone_weather_at(weather, wx, wy);
    if (lw > 4u) lw = 0u;
    const uint16_t *wlut = g_wx_water_lut[eclipse ? 2u : (g_cur_tod & 3u)][lw];
    uint16_t c_deep      = wlut[0];
    uint16_t c_deep_hi   = wlut[1];
    uint16_t c_mid       = wlut[2];
    uint16_t c_shallow   = wlut[3];
    uint16_t c_shal_hi   = wlut[4];
    uint16_t c_foam_soft = wlut[5];
    uint16_t c_foam      = wlut[6];

    int land_n = (wy > 0) && (terrain[(wy - 1) * GRID_W + wx] >= 2u);
    int land_s = (wy + 1 < GRID_H) && (terrain[(wy + 1) * GRID_W + wx] >= 2u);
    int land_w = (wx > 0) && (terrain[wy * GRID_W + (wx - 1)] >= 2u);
    int land_e = (wx + 1 < GRID_W) && (terrain[wy * GRID_W + (wx + 1)] >= 2u);
    int near_shallow = 0;
    if (tv == 0u && bv != 8u) {
        if ((wy > 0 && terrain[(wy - 1) * GRID_W + wx] == 1u) ||
            (wy + 1 < GRID_H && terrain[(wy + 1) * GRID_W + wx] == 1u) ||
            (wx > 0 && terrain[wy * GRID_W + (wx - 1)] == 1u) ||
            (wx + 1 < GRID_W && terrain[wy * GRID_W + (wx + 1)] == 1u)) {
            near_shallow = 1;
        }
    }

    int base_row = row_sy(ty);
    int tile_h = row_sy(ty + 1) - base_row;
    int max_r = (base_row + tile_h > HUD_Y) ? (HUD_Y - base_row) : tile_h;
    int bx = tx * 8;
    int is_shallow = (tv == 1u || bv == 8u);
    // Storm & breeze move slightly faster; clear/drought stay calm & glassy.
    unsigned spd_shift = (lw == 3u) ? (wphase * 2u) : ((lw == 1u || lw == 2u) ? (wphase + (wphase >> 1)) : wphase);
    int p1 = (int)(spd_shift & 31u);
    int p2 = (int)((spd_shift >> 1) & 63u);

    for (int r = 0; r < max_r; r++) {
        uint16_t *dst = fb + (base_row + r) * (int)VDMA_W + bx;
        int gy = wy * 8 + r;
        for (int c = 0; c < 8; c++) {
            int gx = wx * 8 + c;
            int u = (gx + (gy >> 1) + p1) & 31;
            int v = (gx - gy + p2) & 63;
            uint16_t col;

            if (is_shallow) {
                col = c_shallow;
                if (lw == 3u) {
                    if ((u & 15) < 5) col = c_shal_hi;
                    if ((u & 15) == 2 && (v & 15) < 6) col = c_foam_soft;
                } else if (lw == 1u || lw == 2u) {
                    if (u >= 2 && u < 10) col = c_shal_hi;
                    else if (u == 18 && (v & 31) < 12) col = c_foam_soft;
                } else {
                    if (u >= 4 && u < 9) col = c_shal_hi;
                }
            } else {
                col = near_shallow ? c_deep_hi : c_deep;
                if (lw == 3u) { // Stormy ocean: denser rolling swells + soft whitecaps
                    if ((u & 15) < 6) col = c_mid;
                    if ((u & 15) == 3 && (v & 31) < 10) col = c_foam_soft;
                } else if (lw == 1u) { // Breeze: lively continuous swells
                    if (u >= 2 && u < 10) col = c_mid;
                    if (u == 6 && (v & 31) < 10) col = c_shallow;
                } else if (lw == 2u) { // Rain: muted swell + occasional tiny ripple ring
                    if (u >= 3 && u < 9) col = c_deep_hi;
                    if (((gx * 7 + gy * 13 + (int)wphase) & 63) == 0) col = c_shal_hi;
                } else { // Clear / Drought: calm, glassy low-contrast swell
                    if (u >= 5 && u < 10) col = near_shallow ? c_mid : c_deep_hi;
                }
            }

            // V29: Soft organic shoreline transition (no harsh bright cyan rectangular tile border!)
            if (land_n || land_s || land_w || land_e) {
                int hit_outer = (land_n && r == 0) || (land_s && r == max_r - 1) || (land_w && c == 0) || (land_e && c == 7);
                if (hit_outer && ((r + c + wx + wy) & 1) == 0) {
                    col = blend565_50(col, c_shallow);
                }
            }

            dst[c] = col;
        }
    }
}

static inline uint16_t territory_tint_565(uint16_t base, unsigned terr, int is_border) {
    if (terr == 0u || terr >= 7u) return base;
    uint16_t dye = g_dye565[terr * 4u];
    return is_border ? dye : blend565_50(base, dye);
}

static void apply_territory_overlay_tile(uint16_t *fb, const uint8_t *territory,
                                         int tx, int ty, int wx, int wy) {
    unsigned ci = (unsigned)(wy * GRID_W + wx);
    unsigned tr = territory[ci];
    if (tr == 0u || tr >= 7u) return;
    int bn = (wy == 0) || (territory[ci - GRID_W] != tr);
    int bs = (wy + 1 >= GRID_H) || (territory[ci + GRID_W] != tr);
    int bw = (wx == 0) || (territory[ci - 1] != tr);
    int be = (wx + 1 >= GRID_W) || (territory[ci + 1] != tr);
    int base_row = row_sy(ty);
    int tile_h = row_sy(ty + 1) - base_row;
    int max_r = (base_row + tile_h > HUD_Y) ? (HUD_Y - base_row) : tile_h;
    int bx = tx * 8;
    for (int r = 0; r < max_r; r++) {
        uint16_t *dst = fb + (base_row + r) * (int)VDMA_W + bx;
        for (int c = 0; c < 8; c++) {
            int is_b = (bn && r == 0) || (bs && r == max_r - 1) || (bw && c == 0) || (be && c == 7);
            if (is_b || (((r ^ c) & 1) == 0)) {
                dst[c] = territory_tint_565(dst[c], tr, is_b);
            }
        }
    }
}

static uint16_t global_cell_color(const uint8_t *terrain, const uint8_t *res, const uint8_t *amt,
                                  const uint8_t *bldg, const uint8_t *owner, const uint8_t *territory,
                                  int wx, int wy, unsigned wphase, int eclipse, int show_terr) {
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal_tod[g_cur_tod & 3u];
    unsigned ci = (unsigned)(wy * GRID_W + wx);
    uint8_t tv = terrain[ci], rv = res[ci], bv = bldg[ci];
    uint16_t col;
    if (bv != 0u && bv != 8u && bv != 11u) {
        unsigned own = owner[ci];
        col = (own > 0u && own < 7u) ? g_dye565[own * 4u] : pal[20];
    } else if (rv == 5u) {
        col = pal[22];
    } else if (rv == 1u && amt[ci] > 0u) {
        col = pal[12];
    } else if (tv == 0u || tv == 1u || bv == 8u) {
        int u = ((wx * 2 + wy) + (int)(wphase >> 1)) & 15;
        if (tv == 1u || bv == 8u) col = (u < 3) ? blend565_50(pal[2], pal[3]) : pal[3];
        else col = (u < 3) ? blend565_50(pal[1], pal[2]) : pal[1];
    } else if (tv == 2u) {
        col = pal[5];
    } else if (tv == 3u) {
        col = pal[10];
    } else if (tv == 4u) {
        col = pal[11];
    } else if (tv == 5u) {
        col = pal[17];
    } else {
        col = pal[10];
    }
    if (show_terr && territory[ci] > 0u && territory[ci] < 7u) {
        unsigned tr = territory[ci];
        int is_b = (wy > 0 && territory[ci - GRID_W] != tr) ||
                   (wy + 1 < GRID_H && territory[ci + GRID_W] != tr) ||
                   (wx > 0 && territory[ci - 1] != tr) ||
                   (wx + 1 < GRID_W && territory[ci + 1] != tr);
        col = territory_tint_565(col, tr, is_b);
    }
    return col;
}

static void rebuild_global_layer(
    const uint8_t *terrain, const uint8_t *res, const uint8_t *amt,
    const uint8_t *bldg, const uint8_t *owner, const uint8_t *territory,
    unsigned wphase, int eclipse, unsigned view_mode) {
    uint16_t *fb = (uint16_t *)BASE_FB;
    int show_terr = (view_mode == 3u);
    uint16_t bg = g_pal565[0];
    for (int y = 0; y < HUD_Y; y++) {
        uint16_t *row = fb + y * (int)VDMA_W;
        for (int x = 0; x < (int)VDMA_W; x++) row[x] = bg;
    }
    // 160x85 cells at 4x4 px = 640x340 (fits cleanly above 18px HUD)
    int rows = HUD_Y / 4;
    if (rows > GRID_H) rows = GRID_H;
    for (int wy = 0; wy < rows; wy++) {
        for (int wx = 0; wx < GRID_W; wx++) {
            uint16_t col = global_cell_color(terrain, res, amt, bldg, owner, territory,
                                             wx, wy, wphase, eclipse, show_terr);
            int y0 = wy * 4, x0 = wx * 4;
            for (int r = 0; r < 4; r++) {
                uint16_t *dst = fb + (y0 + r) * (int)VDMA_W + x0;
                dst[0] = col; dst[1] = col; dst[2] = col; dst[3] = col;
            }
        }
    }
    g_base_valid = 1;
    g_base_view = view_mode;
    g_base_eclipse = eclipse;
    g_base_wstep = 99999u;
    g_bank_dirty_full[0] = 1;
    g_bank_dirty_full[1] = 1;
    g_vdma_full_frames++;
}

static void draw_tile_to_fb_y(uint32_t *fb32, const uint16_t *pal,
                              int tx, int base_row, int tile_h, unsigned tidx) {
    const uint8_t *tp = g_tiles + tidx * 64u;
    int bx_word = tx * 4;
    for (int r = 0; r < tile_h; r++) {
        int py = base_row + r;
        if (py < 0 || py >= HUD_Y) continue;
        int sr_i = (r * 8) / (tile_h > 0 ? tile_h : 1);
        if (sr_i > 7) sr_i = 7;
        uint32_t *dst = fb32 + py * 320 + bx_word;
        const uint8_t *sr = tp + sr_i * 8;
        dst[0] = ((uint32_t)pal[sr[1]] << 16) | pal[sr[0]];
        dst[1] = ((uint32_t)pal[sr[3]] << 16) | pal[sr[2]];
        dst[2] = ((uint32_t)pal[sr[5]] << 16) | pal[sr[4]];
        dst[3] = ((uint32_t)pal[sr[7]] << 16) | pal[sr[6]];
    }
}

static void draw_tile_overlay_transparent_y(uint16_t *fb, const uint16_t *pal,
                                            int tx, int base_row, int tile_h, unsigned tidx) {
    const uint8_t *tp = g_tiles + tidx * 64u;
    int bx = tx * 8;
    for (int r = 0; r < tile_h; r++) {
        int py = base_row + r;
        if (py < 0 || py >= HUD_Y) continue;
        int sr_i = (r * 8) / (tile_h > 0 ? tile_h : 1);
        if (sr_i > 7) sr_i = 7;
        uint16_t *dst = fb + py * (int)VDMA_W + bx;
        const uint8_t *sr = tp + sr_i * 8;
        for (int c = 0; c < 8; c++) {
            uint8_t idx = sr[c];
            if (idx == 0xffu) continue;
            dst[c] = pal[idx];
        }
    }
}

static uint8_t g_elev[GRID_W * GRID_H];
/* g_elev_valid declared above */
static unsigned g_vdma_eco = 80u;
static unsigned g_vdma_era = 0u; /* 0=GROWTH, 1=CRISIS, 2=AWAKENING, 3=RENEWAL, 4=COLLAPSE */

void vdma_set_eco_state(unsigned eco, unsigned era) {
    g_vdma_eco = eco;
    g_vdma_era = era;
}

static inline int hill_wave(int v) {
    /* Smooth deterministic triangle wave in [-12, +12], zero trig/div */
    int m = v & 31;
    return (m < 16) ? (m - 8) : (24 - m);
}

static void build_elevation_field(const uint8_t *terrain) {
    for (int wy = 0; wy < GRID_H; wy++) {
        for (int wx = 0; wx < GRID_W; wx++) {
            int ci = wy * GRID_W + wx;
            uint8_t tv = terrain[ci];
            unsigned n = (hash2d(wx + 41, wy + 29) & 15u);
            unsigned e;
            if (tv == 0u) e = 12u + (n & 7u);
            else if (tv == 1u) e = 44u + (n & 11u);
            else if (tv == 2u) e = 68u + (n & 11u);
            else if (tv == 3u) {
                /* V18: Rich multi-octave valleys, rolling hills & inland plateaus! */
                int near_w = (wx > 0 && terrain[ci - 1] <= 1u) || (wx + 1 < GRID_W && terrain[ci + 1] <= 1u) ||
                             (wy > 0 && terrain[ci - GRID_W] <= 1u) || (wy + 1 < GRID_H && terrain[ci + GRID_W] <= 1u);
                int w1 = hill_wave(wx + (wy >> 1)) + hill_wave(wy - (wx >> 2));      /* broad ridge [-16..+16] */
                int w2 = hill_wave((wx << 1) - wy) + hill_wave((wy << 1) + wx);      /* rolling hill [-16..+16] */
                int raw = 112 + w1 * 3 + w2 + (int)(n & 7u);
                /* Carve stepped flat plateau mesas where broad ridge is high */
                if (raw > 148 && raw < 170) raw = 166;
                if (near_w && raw > 106) raw = 96 + (int)(n & 7u);
                if (raw < 72) raw = 72;
                if (raw > 192) raw = 192;
                e = (unsigned)raw;
            } else if (tv == 4u) {
                int interior = (wx > 0 && terrain[ci - 1] >= 4u) && (wx + 1 < GRID_W && terrain[ci + 1] >= 4u) &&
                               (wy > 0 && terrain[ci - GRID_W] >= 4u) && (wy + 1 < GRID_H && terrain[ci + GRID_W] >= 4u);
                int w1 = hill_wave(wx + wy);
                e = (unsigned)(interior ? (196 + w1) : (164 + w1));
            } else {
                int interior = (wx > 0 && terrain[ci - 1] >= 5u) && (wx + 1 < GRID_W && terrain[ci + 1] >= 5u) &&
                               (wy > 0 && terrain[ci - GRID_W] >= 5u) && (wy + 1 < GRID_H && terrain[ci + GRID_W] >= 5u);
                e = interior ? (234u + (n & 15u)) : (208u + (n & 15u));
            }
            g_elev[ci] = (uint8_t)(e > 255u ? 255u : e);
        }
    }
    g_elev_valid = 1;
}

static inline uint8_t elev_band(uint8_t e) {
    return (uint8_t)(e >> 5);
}

/* V21 Continuous Seamless Per-Pixel Terrain Helpers (eliminates 8x8 tile seams!) */
static inline uint16_t lerp565(uint16_t c0, uint16_t c1, int t16) {
    if (t16 <= 0) return c0;
    if (t16 >= 16) return c1;
    int r0 = (c0 >> 11) & 31, g0 = (c0 >> 5) & 63, b0 = c0 & 31;
    int r1 = (c1 >> 11) & 31, g1 = (c1 >> 5) & 63, b1 = c1 & 31;
    int r = r0 + (((r1 - r0) * t16) >> 4);
    int g = g0 + (((g1 - g0) * t16) >> 4);
    int b = b0 + (((b1 - b0) * t16) >> 4);
    return (uint16_t)((r << 11) | (g << 5) | b);
}

static inline int vnoise_px(int px, int py) {
    /* Smooth 2D value noise on 16-pixel lattice, returns [-8..+8] */
    int gx = px >> 4, gy = py >> 4;
    int fx = px & 15, fy = py & 15;
    int n00 = (int)(hash2d(gx, gy) & 15u);
    int n10 = (int)(hash2d(gx + 1, gy) & 15u);
    int n01 = (int)(hash2d(gx, gy + 1) & 15u);
    int n11 = (int)(hash2d(gx + 1, gy + 1) & 15u);
    int top = n00 + (((n10 - n00) * fx) >> 4);
    int bot = n01 + (((n11 - n01) * fx) >> 4);
    return (top + (((bot - top) * fy) >> 4)) - 8;
}

static inline int elev_sample_px(int wpx, int wpy) {
    /* Continuous bilinear interpolation over g_elev centered at cell (wx*8+4, wy*8+4) */
    int sx = wpx - 4, sy = wpy - 4;
    if (sx < 0) sx = 0;
    if (sy < 0) sy = 0;
    int gx = sx >> 3, gy = sy >> 3;
    int fx = sx & 7, fy = sy & 7;
    if (gx >= GRID_W - 1) { gx = GRID_W - 2; fx = 7; }
    if (gy >= GRID_H - 1) { gy = GRID_H - 2; fy = 7; }
    int e00 = (int)g_elev[gy * GRID_W + gx];
    int e10 = (int)g_elev[gy * GRID_W + gx + 1];
    int e01 = (int)g_elev[(gy + 1) * GRID_W + gx];
    int e11 = (int)g_elev[(gy + 1) * GRID_W + gx + 1];
    int top = e00 + (((e10 - e00) * fx) >> 3);
    int bot = e01 + (((e11 - e01) * fx) >> 3);
    return top + (((bot - top) * fy) >> 3);
}

static uint16_t biome_color_continuous(int h, int slope, const uint16_t *pal, int collapse) {
    uint16_t c;
    if (h < 28) {
        c = lerp565(pal[1], pal[2], (h * 16) / 28); /* deep ocean -> mid blue */
    } else if (h < 48) {
        c = lerp565(pal[2], pal[3], ((h - 28) * 16) / 20); /* mid blue -> coastal blue */
    } else if (h < 57) {
        uint16_t shallow_aq = pack565(6, 30, 22);
        c = lerp565(pal[3], shallow_aq, ((h - 48) * 16) / 9); /* calm shallow turquoise */
    } else if (h < 62) {
        /* V29: eliminate harsh bright cyan square ring along sharp riverbanks */
        uint16_t shallow_aq = pack565(6, 30, 22);
        c = lerp565(shallow_aq, pal[106], ((h - 57) * 10) / 5); /* smooth shallow -> wet sand */
    } else if (h < 78) {
        c = lerp565(pal[106], pal[5], ((h - 62) * 16) / 16); /* wet ochre shore -> warm sand */
    } else if (h < 120) {
        uint16_t lo = collapse ? pack565(20, 32, 10) : pal[12];
        uint16_t hi = collapse ? pack565(24, 38, 12) : pal[10];
        c = lerp565(lo, hi, ((h - 78) * 16) / 42); /* lush emerald valley -> meadow */
    } else if (h < 162) {
        uint16_t lo = collapse ? pack565(24, 38, 12) : pal[10];
        uint16_t hi = collapse ? pack565(26, 40, 14) : pal[11];
        c = lerp565(lo, hi, ((h - 120) * 16) / 42); /* rolling sunlit hills */
    } else if (h < 194) {
        c = lerp565(pack565(18, 40, 14), pal[115], ((h - 162) * 16) / 32); /* highland sage -> terrace rock */
    } else if (h < 224) {
        c = lerp565(pal[113], pal[117], ((h - 194) * 16) / 30); /* alpine slate ridge */
    } else {
        c = lerp565(pal[117], pal[119], ((h - 224) * 16) / 31); /* bright snow-dusted peak */
    }
    /* V22: Softened directional hillshading (NW sun -> SE shade) to avoid dead near-black blocks */
    if (h >= 62) {
        if (slope > 5) c = lerp565(c, pack565(31, 62, 27), (slope > 16) ? 4 : 2);
        else if (slope < -6) c = lerp565(c, pack565(7, 15, 13), (slope < -18) ? 4 : 2);
    }
    return c;
}

static void draw_diorama_cliff_skirt(uint16_t *fb, const uint8_t *terrain,
                                     int tx, int ty, int wx, int wy,
                                     int z_here, int z_south, uint8_t tv_here, int eclipse) {
    int y_bot_base = row_sy(ty + 1);
    if (y_bot_base > HUD_Y) y_bot_base = HUD_Y;
    int y_top = y_bot_base - z_here;
    int y_bot = (ty == VIS_ROWS - 1) ? HUD_Y : (y_bot_base - z_south);
    if (y_top < 0) y_top = 0;
    if (y_bot > HUD_Y) y_bot = HUD_Y;
    if (y_top >= y_bot) return;

    int bx = tx * 8;
    int south_sea = (wy + 1 < GRID_H) && (terrain[(wy + 1) * GRID_W + wx] <= 1u);
    const uint16_t (*cel)[256] = g_cel_lut;
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal_tod[g_cur_tod & 3u];
    uint16_t lip_c = (tv_here == 5u) ? pal[119] :
                     (tv_here == 4u) ? pal[115] :
                     (tv_here == 2u) ? pal[5] : cel[2][10];
    uint16_t soil_c = (tv_here == 2u) ? cel[1][106] : cel[1][124];
    uint16_t rock_lo = cel[0][113];
    uint16_t rock_hi = cel[1][114];
    uint16_t ao_seam = cel[0][112];
    uint16_t foam_seam = pal[4];

    for (int py = y_top; py < y_bot; py++) {
        int dy = py - y_top;
        int is_last = (py == y_bot - 1);
        uint16_t *dst = fb + py * (int)VDMA_W + bx;
        for (int c = 0; c < 8; c++) {
            if (is_last && south_sea) {
                dst[c] = (((wx * 8 + c + ty) & 3) == 0) ? foam_seam : pack565(7, 36, 23);
            } else if (dy == 0) {
                dst[c] = lip_c;
            } else if (dy == 1 && tv_here != 5u) {
                dst[c] = soil_c;
            } else if (is_last) {
                dst[c] = ao_seam;
            } else {
                dst[c] = (((wx * 8 + c + (dy >> 1)) & 1) == 0) ? rock_lo : rock_hi;
            }
        }
    }
}

static void render_seamless_terrain_cell(uint16_t *fb, const uint16_t *pal,
                                         int tx, int base_row, int tile_h, int wx, int wy) {
    int bx = tx * 8;
    int wpx0 = wx * 8;
    int wpy0 = wy * 8;
    int collapse = (g_vdma_era == 4u);
    int div_h = tile_h > 0 ? tile_h : 1;
    for (int r = 0; r < tile_h; r++) {
        int py = base_row + r;
        if (py < 0 || py >= HUD_Y) continue;
        int wpy = wpy0 + ((r * 8) / div_h);
        uint16_t *dst = fb + py * (int)VDMA_W + bx;
        for (int c = 0; c < 8; c++) {
            int wpx = wpx0 + c;
            int h = elev_sample_px(wpx, wpy) + vnoise_px(wpx, wpy);
            int hx = elev_sample_px(wpx + 2, wpy);
            int hy = elev_sample_px(wpx, wpy + 2);
            /* Align hillshading light vector to ply2d keyDir=[-0.52, -0.40, 0.75] */
            int slope = ((h - hx) * 52 + (h - hy) * 40) >> 5;
            int grain = (int)(hash2d(wpx, wpy) & 3u) - 1;
            int hf = h + grain;
            if (hf < 0) hf = 0;
            if (hf > 255) hf = 255;
            dst[c] = biome_color_continuous(hf, slope, pal, collapse);
        }
    }
}

static void draw_terrain_cell_to_base(uint16_t *fb, uint32_t *fb32, const uint16_t *pal,
                                      const uint8_t *terrain, const uint8_t *weather,
                                      const uint8_t *quarry,
                                      uint8_t tv, uint8_t bv, uint8_t fg,
                                      int tx, int ty, int wx, int wy,
                                      unsigned frame, unsigned wphase, int eclipse) {
    int y0 = row_sy(ty);
    int y1 = row_sy(ty + 1);
    if (y1 > HUD_Y) y1 = HUD_Y;
    int tile_h = y1 - y0;
    if (tile_h <= 0) return;

    unsigned ci = (unsigned)(wy * GRID_W + wx);
    int z_here = (g_elev_valid && tv >= 2u && bv != 8u && bv != 11u) ? elev_to_lift(g_elev[ci]) : 0;
    int base_row = y0 - z_here;
    int bx = tx * 8;

    if (bv == 11u) {
        draw_water_tile_fx(fb, terrain, weather, tv, 0u, tx, ty, wx, wy, wphase, eclipse);
        uint16_t deck = pal[116];
        uint16_t curb = pal[119];
        uint16_t rail = pal[113];
        uint16_t shd  = pal[112];
        for (int c = 0; c < 8; c++) {
            if (tile_h > 0) fb[y0 * (int)VDMA_W + bx + c] = curb;
            if (tile_h > 1) fb[(y0 + 1) * (int)VDMA_W + bx + c] = ((c & 3) == 0) ? curb : deck;
            if (tile_h > 2) fb[(y0 + 2) * (int)VDMA_W + bx + c] = deck;
            if (tile_h > 3) fb[(y0 + 3) * (int)VDMA_W + bx + c] = rail;
            if (tile_h > 4) fb[(y0 + 4) * (int)VDMA_W + bx + c] = (c == 0 || c == 7) ? rail : shd;
        }
        if (tile_h > 4) {
            fb[(y0 + 4) * (int)VDMA_W + bx + 3] = pal[0];
            fb[(y0 + 4) * (int)VDMA_W + bx + 4] = pal[0];
        }
    } else if (bv == 1u) {
        /* V29: replace polka-dot biscuit tile 13 ("大饼") with soft, continuous dirt path on land */
        if (g_elev_valid) render_seamless_terrain_cell(fb, pal, tx, base_row, tile_h, wx, wy);
        else {
            unsigned bg_tidx = terrain_tile_index(tv, 0u, fg, wx, wy, frame);
            draw_tile_to_fb_y(fb32, pal, tx, base_row, tile_h, bg_tidx);
        }
        if (tv >= 2u) {
            uint16_t path_mid = pal[7];
            for (int r = 0; r < tile_h; r++) {
                int py = base_row + r;
                if (py < 0 || py >= HUD_Y) continue;
                uint16_t *prow = fb + py * (int)VDMA_W + bx;
                int center_r = (r > 0 && r < tile_h - 1);
                for (int c = 1; c < 7; c++) {
                    int center_c = (c >= 2 && c <= 5);
                    if (center_r && center_c) {
                        prow[c] = lerp565(prow[c], path_mid, 6);
                    } else if (((c + r + wx + wy) & 1) == 0 && (center_r || center_c)) {
                        prow[c] = lerp565(prow[c], path_mid, 3);
                    }
                }
            }
        }
    } else if (bv == 8u) {
        draw_water_tile_fx(fb, terrain, weather, tv, bv, tx, ty, wx, wy, wphase, eclipse);
    } else if (tv == 0u || tv == 1u) {
        if (g_elev_valid) render_seamless_terrain_cell(fb, pal, tx, y0, tile_h, wx, wy);
        else draw_water_tile_fx(fb, terrain, weather, tv, bv, tx, ty, wx, wy, wphase, eclipse);
    } else {
        if (g_elev_valid && bv == 0u) {
            render_seamless_terrain_cell(fb, pal, tx, base_row, tile_h, wx, wy);
        } else {
            unsigned tidx = terrain_tile_index(tv, bv, fg, wx, wy, frame);
            draw_tile_to_fb_y(fb32, pal, tx, base_row, tile_h, tidx);
        }
        if (tv >= 4u && bv == 0u && tile_h >= 4 && base_row >= 0 && base_row + 3 < HUD_Y) {
            uint8_t ql = quarry ? quarry[ci] : 0u;
            if (ql & 0x80u) {
                uint16_t t_crop = pal[41], t_gold = pal[148], t_lip = pal[113];
                for (int r = 0; r < tile_h; r += 2) {
                    int py = base_row + r;
                    if (py >= HUD_Y) break;
                    uint16_t *r0 = fb + py * (int)VDMA_W + bx;
                    uint16_t band = ((r == 2) ? t_gold : t_crop);
                    for (int c = 0; c < 8; c++) r0[c] = (c == 0 || c == 7) ? t_lip : band;
                }
            } else if (ql > 0u) {
                uint16_t q_cut = pal[125], q_step = pal[113];
                int lim = (ql >= 3u) ? 7 : ((ql == 2u) ? 6 : 5);
                for (int r = 1; r < tile_h; r += 2) {
                    int py = base_row + r;
                    if (py <= 0 || py >= HUD_Y) continue;
                    uint16_t *qrow = fb + py * (int)VDMA_W + bx;
                    uint16_t *srow = fb + (py - 1) * (int)VDMA_W + bx;
                    for (int c = 1; c < lim; c++) { srow[c] = q_cut; qrow[c] = q_step; }
                }
            }
        }
        if (tv == 3u && bv == 0u && tile_h >= 4 && g_vdma_era != 4u) {
            unsigned vh = hash2d(wx + 19, wy - 7);
            if ((vh & 15u) == 1u || (vh & 15u) == 2u) {
                int rx = 1 + (int)((vh >> 5) & 5u);
                int ry = 1 + (int)((vh >> 8) % (unsigned)(tile_h - 1));
                int py = base_row + ry;
                if (py >= 0 && py < HUD_Y) {
                    fb[py * (int)VDMA_W + bx + rx] = ((vh & 1u) ? pal[148] : pal[134]);
                }
            }
        }
    }

    /* Draw crisp 2.5D south-facing vertical rock/soil cliff skirt whenever elevated above southern neighbor */
    if (g_elev_valid && z_here > 0) {
        int z_south = 0;
        if (wy + 1 < GRID_H) {
            unsigned sci = (unsigned)((wy + 1) * GRID_W + wx);
            uint8_t stv = terrain[sci], sbv = 0u;
            (void)sbv;
            z_south = (stv >= 2u) ? elev_to_lift(g_elev[sci]) : 0;
        }
        if (z_here > z_south || ty == VIS_ROWS - 1) {
            draw_diorama_cliff_skirt(fb, terrain, tx, ty, wx, wy, z_here, z_south, tv, eclipse);
        }
    }

    uint8_t lw = zone_weather_at(weather, wx, wy);
    if ((lw == 2u || lw == 3u) && !(tv == 0u || tv == 1u || bv == 8u)) {
        int bx_word = tx * 4;
        if (lw == 3u) {
            for (int r = 0; r < tile_h; r++) {
                int py = base_row + r;
                if (py < 0 || py >= HUD_Y) continue;
                uint32_t *dst32 = fb32 + py * 320 + bx_word;
                dst32[0] = darken565_12pct_32(dst32[0]);
                dst32[1] = darken565_12pct_32(dst32[1]);
                dst32[2] = darken565_12pct_32(dst32[2]);
                dst32[3] = darken565_12pct_32(dst32[3]);
            }
        } else {
            for (int r = 0; r < tile_h; r++) {
                int py = base_row + r;
                if (py < 0 || py >= HUD_Y) continue;
                uint16_t *dst = fb + py * (int)VDMA_W + bx;
                for (int c = (r & 1); c < 8; c += 2) dst[c] = darken565_12pct(dst[c]);
            }
        }
    }
}

static void draw_ruin_or_rubble(uint16_t *fb, int ox, int oy, uint8_t stage, int eclipse) {
    const uint16_t (*cel)[256] = g_cel_lut;
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal_tod[g_cur_tod & 3u];
    uint16_t stone_dk = cel[0][112];
    uint16_t stone_md = cel[0][113];
    uint16_t stone_lt = cel[1][114];
    uint16_t moss     = pal[12];
    if (stage == 1u) {
        /* 破壁残垣: notched crumbling lower wall, open sky top, moss fleck */
        draw_contact_shadow(fb, ox, oy, 5, HUD_Y, 0);
        int x0 = ox - 3;
        for (int dy = -4; dy <= 0; dy++) {
            int py = oy + dy;
            if (py < 0 || py >= HUD_Y) continue;
            uint16_t *row = fb + py * (int)VDMA_W;
            for (int dx = 0; dx < 6; dx++) {
                int px = x0 + dx;
                if (px < 0 || px >= (int)VDMA_W) continue;
                /* Jagged collapsed roofline */
                if (dy == -4 && (dx == 1 || dx == 2 || dx == 4)) continue;
                if (dy == -3 && dx == 2) continue;
                if (dy == -1 && dx == 3) { row[px] = stone_dk; continue; } /* dark doorway crack */
                if (dy == -2 && (dx == 0 || dx == 5)) row[px] = moss;
                else if (dx == 0 || dy == -4) row[px] = stone_lt;
                else if (dy == 0) row[px] = stone_dk;
                else row[px] = stone_md;
            }
        }
    } else {
        /* 碎石瓦砾: low weathered rubble mound fading back into nature */
        int x0 = ox - 2;
        if (oy >= 0 && oy < HUD_Y) {
            if (x0 >= 0 && x0 + 3 < (int)VDMA_W) {
                fb[oy * (int)VDMA_W + x0 + 0] = stone_dk;
                fb[oy * (int)VDMA_W + x0 + 1] = stone_md;
                fb[oy * (int)VDMA_W + x0 + 2] = stone_lt;
                fb[oy * (int)VDMA_W + x0 + 3] = stone_dk;
            }
        }
        if (oy - 1 >= 0 && oy - 1 < HUD_Y) {
            if (x0 + 1 >= 0 && x0 + 2 < (int)VDMA_W) {
                fb[(oy - 1) * (int)VDMA_W + x0 + 1] = stone_lt;
                fb[(oy - 1) * (int)VDMA_W + x0 + 2] = stone_md;
            }
        }
    }
}

static void draw_hero_halo(uint16_t *fb, int ox, int oy, int radius, int eclipse) {
    if (eclipse) return;
    uint16_t warm = pack565(31, 60, 20);
    for (int dy = -radius; dy <= radius; dy++) {
        int py = oy + dy;
        if (py < 0 || py >= HUD_Y) continue;
        for (int dx = -radius; dx <= radius; dx++) {
            int d2 = dx * dx + dy * dy * 2;
            if (d2 > radius * radius || d2 < (radius - 2) * (radius - 2)) continue;
            if (((dx + dy) & 1) != 0) continue;
            int px = ox + dx;
            if (px >= 0 && px < (int)VDMA_W) {
                fb[py * (int)VDMA_W + px] = lerp565(fb[py * (int)VDMA_W + px], warm, 3);
            }
        }
    }
}

static void rebuild_base_layer(
    const uint8_t *terrain, const uint8_t *res, const uint8_t *amt,
    const uint8_t *species, const uint8_t *bldg, const uint8_t *owner,
    const uint8_t *farm_growth, const uint8_t *territory, const uint8_t *weather,
    const uint8_t *quarry,
    int cam_x, int cam_y, unsigned tree_stage, unsigned frame, unsigned wphase, int eclipse,
    unsigned view_mode) {
    uint16_t *fb = (uint16_t *)BASE_FB;
    uint32_t *fb32 = (uint32_t *)BASE_FB;
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal_tod[g_cur_tod & 3u];
    int show_terr = (view_mode == 2u);
    if (!g_elev_valid) build_elevation_field(terrain);

    for (int ty = 0; ty < VIS_ROWS; ty++) {
        int wy = cam_y + ty;
        if (wy >= GRID_H) break;
        for (int tx = 0; tx < 80; tx++) {
            int wx = cam_x + tx;
            unsigned ci = (unsigned)(wy * GRID_W + wx);
            uint8_t tv = terrain[ci], bv = bldg[ci];
            draw_terrain_cell_to_base(fb, fb32, pal, terrain, weather, quarry, tv, bv, farm_growth[ci],
                                      tx, ty, wx, wy, frame, wphase, eclipse);
            if (show_terr) {
                apply_territory_overlay_tile(fb, territory, tx, ty, wx, wy);
            }
            g_tile_sig[ty * 80 + tx] = cell_sig(tv, res[ci], amt[ci], bv, owner[ci], farm_growth[ci]);
            g_ruin_sig[ty * 80 + tx] = g_bldg_ruin ? g_bldg_ruin[ci] : 0u;
        }
    }

    for (int ty = 0; ty < VIS_ROWS; ty++) {
        int wy = cam_y + ty;
        if (wy >= GRID_H) break;
        int y_bot = row_sy(ty + 1);
        if (y_bot > HUD_Y) y_bot = HUD_Y;
        for (int tx = 0; tx < 80; tx++) {
            int wx = cam_x + tx;
            unsigned ci = (unsigned)(wy * GRID_W + wx);
            uint8_t b = bldg[ci];
            uint8_t r = res[ci];
            int sid = -1, flip = 0;
            unsigned tribe = owner[ci];
            int jx = 0, jy = 0;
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
                int near_castle = 0;
                for (int cdy = -2; cdy <= 0 && !near_castle; cdy++) {
                    int cy2 = wy + cdy; if (cy2 < 0 || cy2 >= GRID_H) continue;
                    for (int cdx = -2; cdx <= 2; cdx++) {
                        int cx2 = wx + cdx; if (cx2 < 0 || cx2 >= GRID_W) continue;
                        if (bldg[cy2 * GRID_W + cx2] == 10u) { near_castle = 1; break; }
                    }
                }
                if (!near_castle) {
                    sid = tree_sprite_id(species[ci], amt[ci]);
                    tribe = 0u; /* V29: never dye natural trees with tribe neon colors */
                    unsigned th = hash2d(wx + 3, wy + 13);
                    flip = (int)(th & 1u);
                    jx = (int)((th >> 1) % 3u) - 1;
                    jy = (int)((th >> 4) % 3u) - 1;
                }
            } else if (r == 2u) {
                sid = (amt[ci] > 0u) ? 16 : 17;
            } else if (r == 3u && amt[ci] > 0u) {
                /* V25: Remove unexplained stray small stones along stone-mountain edges & lowlands */
                int on_mtn_edge = (terrain[ci] >= 4u) &&
                    ((wx > 0 && terrain[ci - 1] < 4u) || (wx + 1 < GRID_W && terrain[ci + 1] < 4u) ||
                     (wy > 0 && terrain[ci - GRID_W] < 4u) || (wy + 1 < GRID_H && terrain[ci + GRID_W] < 4u));
                if (!on_mtn_edge && terrain[ci] >= 4u) {
                    sid = (terrain[ci] == 5u) ? 22 : 23;
                }
            } else if (r == 4u) {
                sid = 18;
            }
            uint8_t ruin = (b != 0u && g_bldg_ruin) ? g_bldg_ruin[ci] : 0u;
            if (ruin > 0u) {
                int z_lift = (g_elev_valid && terrain[ci] >= 2u && b != 8u && b != 11u) ? elev_to_lift(g_elev[ci]) : 0;
                draw_ruin_or_rubble(fb, tx * 8 + 4, y_bot - 1 - z_lift, ruin, eclipse);
            } else if (sid >= 0) {
                int z_lift = (g_elev_valid && terrain[ci] >= 2u && b != 8u && b != 11u) ? elev_to_lift(g_elev[ci]) : 0;
                int oy = y_bot - 1 - z_lift + jy;
                if (sid == 33 || r == 5u) {
                    draw_hero_halo(fb, tx * 8 + 4, oy, (sid == 33) ? 14 : 12, eclipse);
                }
                if (b != 1u && b != 4u && b != 8u && b != 11u) {
                    int sw = (sid == 33) ? 14 : ((r == 5u) ? 12 : ((b == 6u || b == 12u || b == 13u || b == 16u) ? 10 : ((b != 0u) ? 7 : ((r == 1u && amt[ci] >= 10u) ? 7 : 5))));
                    draw_contact_shadow(fb, tx * 8 + 4 + jx, oy, sw, HUD_Y, 0);
                }
                blit_sprite_clip(fb, (unsigned)sid, tx * 8 + 4 + jx, oy, tribe, flip, 0, eclipse, HUD_Y, 0);
            }
        }
    }

    /* V25 Visual Hierarchy: subtle outer-edge diorama vignette so eye locks onto central landmarks */
    if (!eclipse) {
        for (int y = 0; y < HUD_Y; y++) {
            int dy = (y < HUD_Y / 2) ? (HUD_Y / 2 - y) : (y - HUD_Y / 2);
            if (dy < 120) continue;
            uint16_t *row = fb + y * (int)VDMA_W;
            int edge_x = (dy > 148) ? 200 : 120;
            for (int x = 0; x < edge_x; x++) row[x] = darken565_12pct(row[x]);
            for (int x = (int)VDMA_W - edge_x; x < (int)VDMA_W; x++) row[x] = darken565_12pct(row[x]);
        }
    }

    g_base_valid = 1;
    g_base_cam_x = cam_x;
    g_base_cam_y = cam_y;
    g_base_eclipse = eclipse;
    g_base_tree_stage = tree_stage;
    g_base_frame = frame;
    g_base_wstep = 99999u;
    g_base_view = view_mode;
    g_bank_dirty_full[0] = 1;
    g_bank_dirty_full[1] = 1;
    g_vdma_full_frames++;
}

static int hud_append_str(char *dst, int pos, const char *s, int width) {
    int n = 0;
    while (s[n] && (width <= 0 || n < width)) {
        dst[pos++] = s[n++];
    }
    while (width > 0 && n < width) {
        dst[pos++] = ' ';
        n++;
    }
    return pos;
}

static int hud_append_u32(char *dst, int pos, uint32_t v, int width) {
    char tmp[10];
    int len = 0;
    do {
        tmp[len++] = (char)('0' + (v % 10u));
        v /= 10u;
    } while (v != 0u && len < 10);
    while (len < width) tmp[len++] = '0';
    for (int i = len - 1; i >= 0; i--) dst[pos++] = tmp[i];
    return pos;
}

static void draw_hud_char_cell(uint16_t *fb, int y0, int x0, char ch, uint16_t fg, uint16_t bg) {
    unsigned u = (unsigned char)ch;
    const uint8_t *cols = (u >= 32u && u <= 126u) ? (FONT5X7 + (u - 32u) * 5u) : 0;
    for (int r = 0; r < 8; r++) {
        uint16_t *dst = fb + (y0 + r) * (int)VDMA_W + x0;
        if (!cols || r == 7) {
            dst[0] = bg; dst[1] = bg; dst[2] = bg; dst[3] = bg; dst[4] = bg; dst[5] = bg;
        } else {
            uint8_t m = (uint8_t)(1u << r);
            dst[0] = (cols[0] & m) ? fg : bg;
            dst[1] = (cols[1] & m) ? fg : bg;
            dst[2] = (cols[2] & m) ? fg : bg;
            dst[3] = (cols[3] & m) ? fg : bg;
            dst[4] = (cols[4] & m) ? fg : bg;
            dst[5] = bg;
        }
    }
}

static void draw_hud_line_diff(uint16_t *fb, int y0, const char *str, char *cache,
                               int full, uint16_t fg, uint16_t bg) {
    if (full) {
        uint32_t bg2 = ((uint32_t)bg << 16) | bg;
        for (int r = 0; r < 8; r++) {
            uint32_t *row = (uint32_t *)(fb + (y0 + r) * (int)VDMA_W);
            for (unsigned x = 0; x < VDMA_W / 2u; x++) row[x] = bg2;
        }
        for (int i = 0; i < 96; i++) cache[i] = ' ';
        cache[96] = 0;
    }
    int dirty_x0 = (int)VDMA_W, dirty_x1 = 0;
    int i = 0;
    for (; str[i] && i < 96; i++) {
        if (full || str[i] != cache[i]) {
            int x0 = 4 + i * 6;
            if (x0 + 6 <= (int)VDMA_W) {
                draw_hud_char_cell(fb, y0, x0, str[i], fg, bg);
                if (x0 < dirty_x0) dirty_x0 = x0;
                if (x0 + 6 > dirty_x1) dirty_x1 = x0 + 6;
            }
            cache[i] = str[i];
        }
    }
    for (; i < 96; i++) {
        if (cache[i] != ' ') {
            int x0 = 4 + i * 6;
            if (x0 + 6 <= (int)VDMA_W) {
                draw_hud_char_cell(fb, y0, x0, ' ', fg, bg);
                if (x0 < dirty_x0) dirty_x0 = x0;
                if (x0 + 6 > dirty_x1) dirty_x1 = x0 + 6;
            }
            cache[i] = ' ';
        }
    }
    if (!full && dirty_x1 > dirty_x0) {
        dcache_flush_rect((uint32_t)fb, dirty_x0, y0, dirty_x1, y0 + 8);
    }
}

/* V9 compact 7x7 pixel EventBubble renderer (zero giant text boxes, dark outline + icon). */
static void draw_event_bubble_oam(uint16_t *fb, int sx, int sy, unsigned kind,
                                  unsigned tribe, unsigned age, int max_y, DirtyRect *dr) {
    if (kind == BUB_NONE || kind >= BUB_KIND_COUNT) return;
    int bx = sx - 3;
    int by = sy - 7 - (int)(age >> 2); /* Float gently upward 1 px every 4 ticks */
    if (bx < 0 || by < 0 || bx + 7 > (int)VDMA_W || by + 7 > max_y) return;

    uint16_t outline = pack565(4, 7, 6);
    uint16_t bg      = pack565(29, 57, 27); /* Soft warm parchment (never harsh pure white) */
    uint16_t fg      = pack565(28, 12, 12);
    if (kind == BUB_SCHISM) {
        fg = (tribe > 0u && tribe < 7u) ? g_dye565[tribe * 4u + 2u] : pack565(28, 18, 6);
    } else if (kind == BUB_BRIDGE) {
        fg = pack565(18, 36, 18); /* Carved stone */
    } else if (kind == BUB_DOCK) {
        fg = pack565(20, 26, 8);  /* Timber/anchor */
    } else if (kind == BUB_SHIP) {
        fg = pack565(12, 34, 28); /* Ocean sail */
    } else if (kind == BUB_TREE) {
        fg = pack565(10, 50, 12); /* World Tree emerald */
    } else if (kind == BUB_SEA) {
        fg = pack565(6, 40, 29);  /* Sea wave cyan-blue */
    } else if (kind == BUB_HEART) {
        fg = pack565(30, 16, 18); /* Warm rose heart */
    } else if (kind == BUB_PEAK) {
        fg = pack565(16, 30, 20); /* Slate mountain peak */
    } else if (kind == BUB_STAR) {
        fg = pack565(31, 56, 8);  /* Golden sparkle star */
    } else if (kind == BUB_WAR) {
        fg = pack565(31, 8, 6);   /* Crimson conflict / crossed swords */
    }

    for (int py = 0; py < 7; py++) {
        uint16_t *row = fb + (by + py) * (int)VDMA_W + bx;
        for (int px = 0; px < 7; px++) {
            int corner = ((px == 0 || px == 6) && (py == 0 || py == 6));
            if (corner) continue;
            int edge = (px == 0 || px == 6 || py == 0 || py == 6);
            row[px] = edge ? outline : bg;
        }
    }
    /* Tiny tail dot directly below bubble */
    if (by + 7 < max_y) {
        fb[(by + 7) * (int)VDMA_W + bx + 3] = outline;
    }

    /* 5x5 pixel icons inside (offset +1,+1) */
    static const uint8_t ICONS[BUB_KIND_COUNT][5] = {
        { 0x00, 0x00, 0x00, 0x00, 0x00 }, /* BUB_NONE */
        { 0x08, 0x0E, 0x0E, 0x08, 0x08 }, /* BUB_SCHISM: flag */
        { 0x00, 0x1F, 0x11, 0x11, 0x00 }, /* BUB_BRIDGE: arch */
        { 0x04, 0x0E, 0x04, 0x15, 0x0E }, /* BUB_DOCK: anchor */
        { 0x04, 0x06, 0x07, 0x1F, 0x0E }, /* BUB_SHIP: sail */
        { 0x04, 0x0E, 0x1F, 0x04, 0x04 }, /* BUB_TREE: tree */
        { 0x00, 0x0A, 0x15, 0x00, 0x0A }, /* BUB_SEA: waves */
        { 0x0A, 0x1F, 0x1F, 0x0E, 0x04 }, /* BUB_HEART: heart */
        { 0x04, 0x0E, 0x0E, 0x1F, 0x1F }, /* BUB_PEAK: peak */
        { 0x04, 0x15, 0x0E, 0x15, 0x04 }, /* BUB_STAR: sparkle */
        { 0x11, 0x0A, 0x04, 0x0A, 0x11 }, /* BUB_WAR: crossed blades */
    };
    for (int iy = 0; iy < 5; iy++) {
        uint8_t bits = ICONS[kind][iy];
        uint16_t *row = fb + (by + 1 + iy) * (int)VDMA_W + (bx + 1);
        for (int ix = 0; ix < 5; ix++) {
            if (bits & (1u << (4 - ix))) row[ix] = fg;
        }
    }

    if (dr) {
        dr->x0 = (int16_t)bx;
        dr->y0 = (int16_t)by;
        dr->x1 = (int16_t)(bx + 7);
        dr->y1 = (int16_t)(by + 8 < max_y ? by + 8 : max_y);
    }
}

static void draw_cargo_cart_oam(uint16_t *fb, int sx, int sy, unsigned cargo_type,
                                unsigned tribe, int max_y, DirtyRect *dr) {
    // Crisp 7x5 wooden cargo cart with ink wheels, timber bed & visible stone/grain load
    int x0 = sx - 3, y0 = sy - 4;
    if (x0 < 0 || x0 + 7 > (int)VDMA_W || y0 < 0 || y0 + 5 > max_y) return;
    uint16_t ink   = g_pal565[0];
    uint16_t wood  = g_pal565[124];
    uint16_t cargo = (cargo_type == 1u) ? g_pal565[118] : g_pal565[148]; // stone or grain
    uint16_t flag  = (tribe > 0u && tribe < 7u) ? g_dye565[tribe * 4u + 0u] : g_pal565[20];
    /* V28: no oval contact shadow under moving cargo carts */
    (void)dr;
    // Row 0: cargo mound + small tribe flag
    fb[(y0 + 0) * (int)VDMA_W + x0 + 1] = cargo;
    fb[(y0 + 0) * (int)VDMA_W + x0 + 2] = cargo;
    fb[(y0 + 0) * (int)VDMA_W + x0 + 3] = cargo;
    fb[(y0 + 0) * (int)VDMA_W + x0 + 4] = flag;
    // Row 1: upper cargo / bed edge
    for (int c = 0; c < 6; c++) fb[(y0 + 1) * (int)VDMA_W + x0 + c] = (c == 0 || c == 5) ? ink : cargo;
    // Row 2: timber wagon bed
    for (int c = 0; c < 7; c++) fb[(y0 + 2) * (int)VDMA_W + x0 + c] = (c == 0 || c == 6) ? ink : wood;
    // Row 3-4: dark spoked wheels
    fb[(y0 + 3) * (int)VDMA_W + x0 + 1] = ink;
    fb[(y0 + 3) * (int)VDMA_W + x0 + 2] = wood;
    fb[(y0 + 3) * (int)VDMA_W + x0 + 4] = wood;
    fb[(y0 + 3) * (int)VDMA_W + x0 + 5] = ink;
    fb[(y0 + 4) * (int)VDMA_W + x0 + 1] = ink;
    fb[(y0 + 4) * (int)VDMA_W + x0 + 5] = ink;
    if (dr) {
        if (dr->x1 <= dr->x0) {
            dr->x0 = (int16_t)x0; dr->y0 = (int16_t)y0;
            dr->x1 = (int16_t)(x0 + 7); dr->y1 = (int16_t)(y0 + 5);
        } else {
            if (x0 < dr->x0) dr->x0 = (int16_t)x0;
            if (y0 < dr->y0) dr->y0 = (int16_t)y0;
            if (x0 + 7 > dr->x1) dr->x1 = (int16_t)(x0 + 7);
            if (y0 + 5 > dr->y1) dr->y1 = (int16_t)(y0 + 5);
        }
    }
}

static inline int bldg_ptr_safe_check(const uint8_t *terrain, int y, int x, uint8_t bv) {
    (void)terrain; (void)y; (void)x; (void)bv;
    return 0;
}

static void draw_hud_bar(uint16_t *fb, unsigned back_bank, int force_redraw,
                         uint32_t tick, unsigned pop, unsigned year,
                         unsigned tribes, unsigned stage, unsigned vitality,
                         unsigned stone_total,
                         unsigned bridges, unsigned ships, unsigned carts,
                         int auto_cam, unsigned speed_idx, int repro_locked,
                         unsigned view_mode, unsigned cam_wx) {
    static const char *const spd_names[5] = { "1X", "2X", "4X", "8X", "PAUSE" };
    static const char *const view_names[4] = { "LOC", "GLB", "L-TER", "G-TER" };
    static const char *const wx_names[5] = { "CLR", "BRZ", "RAIN", "STRM", "DRT" };
    char line1[97];
    char line2[97];
    int p1 = 0;
    p1 = hud_append_str(line1, p1, "SILICONARIUM | VIEW:", 0);
    p1 = hud_append_str(line1, p1, view_names[view_mode & 3u], 5);
    p1 = hud_append_str(line1, p1, " WX:", 0);
    p1 = hud_append_str(line1, p1, wx_names[cam_wx < 5u ? cam_wx : 0u], 4);
    p1 = hud_append_str(line1, p1, " CAM:", 0);
    p1 = hud_append_str(line1, p1, auto_cam ? "AUTO" : "FIXD", 4);
    p1 = hud_append_str(line1, p1, " SPD:", 0);
    p1 = hud_append_str(line1, p1, spd_names[speed_idx < 5u ? speed_idx : 0u], 5);
    p1 = hud_append_str(line1, p1, "  B:", 0);
    p1 = hud_append_u32(line1, p1, bridges, 2);
    p1 = hud_append_str(line1, p1, " S:", 0);
    p1 = hud_append_u32(line1, p1, ships, 2);
    p1 = hud_append_str(line1, p1, " C:", 0);
    p1 = hud_append_u32(line1, p1, carts, 2);
    if (repro_locked) p1 = hud_append_str(line1, p1, " [LCK]", 0);
    line1[p1] = 0;

    int p2 = 0;
    p2 = hud_append_str(line2, p2, "T=", 0);
    p2 = hud_append_u32(line2, p2, tick, 6);
    p2 = hud_append_str(line2, p2, " P=", 0);
    p2 = hud_append_u32(line2, p2, pop, 3);
    p2 = hud_append_str(line2, p2, " Y=", 0);
    p2 = hud_append_u32(line2, p2, year, 3);
    p2 = hud_append_str(line2, p2, " A=", 0);
    p2 = hud_append_u32(line2, p2, tribes, 1);
    p2 = hud_append_str(line2, p2, " S=", 0);
    p2 = hud_append_u32(line2, p2, stage, 1);
    p2 = hud_append_str(line2, p2, " V=", 0);
    p2 = hud_append_u32(line2, p2, vitality, 3);
    p2 = hud_append_str(line2, p2, " STN=", 0);
    p2 = hud_append_u32(line2, p2, stone_total, 4);
    p2 = hud_append_str(line2, p2, "  K1:CAM K2:SPD K3:LCK K4:VW", 0);
    line2[p2] = 0;

    uint16_t sep = g_pal565[19];
    uint16_t bg  = g_pal565[0];
    uint16_t fg1 = g_pal565[20];
    uint16_t fg2 = (speed_idx == 4u) ? g_pal565[22] : (repro_locked ? g_pal565[26] : g_pal565[31]);

    int full = force_redraw || g_hud_dirty[back_bank];
    int full2 = full || (fg2 != g_hud_fg2_bank[back_bank]);
    if (full) {
        uint32_t sep2 = ((uint32_t)sep << 16) | sep;
        uint32_t *srow = (uint32_t *)(fb + HUD_Y * (int)VDMA_W);
        for (unsigned x = 0; x < VDMA_W / 2u; x++) srow[x] = sep2;
        uint32_t bg2 = ((uint32_t)bg << 16) | bg;
        uint32_t *last_row = (uint32_t *)(fb + (HUD_Y + 17) * (int)VDMA_W);
        for (unsigned x = 0; x < VDMA_W / 2u; x++) last_row[x] = bg2;
    }
    draw_hud_line_diff(fb, HUD_Y + 1, line1, g_hud_cache1[back_bank], full, fg1, bg);
    draw_hud_line_diff(fb, HUD_Y + 9, line2, g_hud_cache2[back_bank], full2, fg2, bg);
    if (full) {
        dcache_flush_range((uint32_t)(fb + HUD_Y * (int)VDMA_W), VDMA_W * 18u * 2u);
    } else if (full2) {
        dcache_flush_range((uint32_t)(fb + (HUD_Y + 9) * (int)VDMA_W), VDMA_W * 8u * 2u);
    }
    g_hud_fg2_bank[back_bank] = fg2;
    g_hud_dirty[back_bank] = 0;
}

void vdma_render_world(
    const uint8_t *terrain, const uint8_t *res, const uint8_t *amt,
    const uint8_t *species, const uint8_t *bldg, const uint8_t *owner,
    const uint8_t *farm_growth, const uint8_t *territory, const uint8_t *weather,
    const uint8_t *quarry,
    int cam_x, int cam_y, unsigned tree_stage, unsigned tick, int eclipse,
    unsigned l_flash, unsigned l_zone,
    const uint8_t *ent_buf, unsigned ent_count,
    const uint8_t *part_buf, unsigned part_count,
    const uint8_t *cart_buf, unsigned cart_count,
    const uint8_t *bub_buf, unsigned bub_count,
    const uint8_t *kite_buf, unsigned kite_count,
    unsigned pop, unsigned year, unsigned tribes, unsigned vitality,
    unsigned stone_total,
    unsigned bridges, unsigned ships, unsigned carts_total,
    int auto_cam, unsigned speed_idx, int repro_locked, unsigned view_mode) {
    if (!g_atlas_ok) return;
    volatile uint32_t *vdma = (volatile uint32_t *)VDMA_BASE;
    view_mode &= 3u;
    int is_global = (view_mode == 1u || view_mode == 3u);
    int show_terr = (view_mode == 2u || view_mode == 3u);
    unsigned cam_wx = zone_weather_at(weather, cam_x + 40, cam_y + 22);

    // Wait only if a previous vblank flip is still pending so we never draw into the scanout bank.
    // Bounded timeout prevents stalling MicroBlaze if physical RESET temporarily halts pixel_clk.
    uint32_t tp0 = prof_ticks_now();
    unsigned wait_cnt = 0;
    while (vdma[1] & 2u) {
        if (++wait_cnt >= 250000u) {
            g_vdma_timeouts++;
            return;
        }
    }
    uint32_t tp1 = prof_ticks_now();
    g_prof_wait += prof_delta(tp0, tp1);

    uint32_t st = vdma[1];
    unsigned active_bank = st & 1u;
    unsigned back_bank = active_bank ^ 1u;
    uint32_t back_addr = back_bank ? VDMA_BANK1 : VDMA_BANK0;
    uint16_t *fb = (uint16_t *)back_addr;
    const uint16_t *base_fb = (const uint16_t *)BASE_FB;
    unsigned frame = (tick >> 4) & 1u;
    unsigned wphase = tick >> 3;   // Calm, slow ocean glide: 1 px every 8 ticks
    unsigned wstep  = tick >> 1;   // Smooth 8-row-band sweep synced to BOTH banks (half the work)
    unsigned whash = weather_sig(weather);
    unsigned tod = eclipse ? 2u : 0u; /* V17: lock crisp sunlit DAY palette (no jarring 8s full-screen flash) */
    g_cur_tod = tod;
    const uint16_t *pal = eclipse ? g_pal_eclipse : g_pal_tod[tod];

    if (g_vdma_frames == 0u) g_vdma_vsync_start = (st >> 16) & 0xffffu;

    /* V28: ZERO steady-state ~1s FULL rebuilds for minor weather churn or single World Tree stage change */
    int need_rebuild = !g_base_valid || (view_mode != g_base_view) || (eclipse != g_base_eclipse) ||
                       (tod != g_base_tod) ||
                       (!is_global && ((cam_x != g_base_cam_x) || (cam_y != g_base_cam_y)));
    int tree_stage_dirty = (!is_global && g_base_valid && (tree_stage != g_base_tree_stage));
    /* V18 FIX: Disable 10 Hz 1/8-band horizontal water sweep that caused flickering horizontal stripes!
     * Ocean stays calm & razor-stable while ships, wakes, fish, NPCs, carts, bubbles & kites animate crisply. */
    int water_step = 0;
    if (need_rebuild) {
        uint32_t tpr0 = prof_ticks_now();
        if (is_global) {
            rebuild_global_layer(terrain, res, amt, bldg, owner, territory, wphase, eclipse, view_mode);
        } else {
            rebuild_base_layer(terrain, res, amt, species, bldg, owner, farm_growth, territory, weather,
                               quarry, cam_x, cam_y, tree_stage, frame, wphase, eclipse, view_mode);
        }
        g_prof_rebuild += prof_delta(tpr0, prof_ticks_now());
        g_base_tod = tod;
        g_base_weather_hash = whash;
        g_base_wstep = wstep;
        g_last_full_tick = tick;
        g_water_band_dirty[0] = 0;
        g_water_band_dirty[1] = 0;
        tile_dirty_clear_bank(0);
        tile_dirty_clear_bank(1);
    } else {
        g_base_frame = frame;
        if (water_step) {
            uint8_t bbit = (uint8_t)(1u << (wstep & 7u));
            g_water_band_dirty[0] |= bbit;
            g_water_band_dirty[1] |= bbit;
            g_base_wstep = wstep;
        }
    }

    int did_full = g_bank_dirty_full[back_bank];
    if (did_full) {
        uint32_t tpm0 = prof_ticks_now();
        memcpy(fb, base_fb, (size_t)VDMA_W * (size_t)HUD_Y * 2u);
        g_prof_rebuild += prof_delta(tpm0, prof_ticks_now());
        g_bank_dirty_full[back_bank] = 0;
        g_water_band_dirty[back_bank] = 0;
        tile_dirty_clear_bank(back_bank);
        g_prev_rect_cnt[back_bank] = 0;
    } else {
        // 1. Restore only previous frame's dynamic sprite/particle rects from clean base_fb.
        unsigned pcnt = g_prev_rect_cnt[back_bank];
        for (unsigned i = 0; i < pcnt; i++) {
            DirtyRect *r = &g_prev_rects[back_bank][i];
            copy_rect_from_base(fb, base_fb, r->x0, r->y0, r->x1, r->y1);
            dcache_flush_rect(back_addr, r->x0, r->y0, r->x1, r->y1);
        }
        uint32_t tp2 = prof_ticks_now();
        g_prof_restore += prof_delta(tp1, tp2);

        if (is_global) {
            // Smooth, low-overhead global view refresh (territory & slow water sweep).
            int rows = HUD_Y / 4;
            if (rows > GRID_H) rows = GRID_H;
            uint8_t sync_mask = g_water_band_dirty[back_bank];
            g_water_band_dirty[back_bank] = 0;
            for (int b = 0; b < 8; b++) {
                if (!(sync_mask & (1u << b))) continue;
                for (int wy = b; wy < rows; wy += 8) {
                    for (int wx = 0; wx < GRID_W; wx++) {
                        uint16_t col = global_cell_color(terrain, res, amt, bldg, owner, territory,
                                                         wx, wy, wphase, eclipse, show_terr);
                        int y0 = wy * 4, x0 = wx * 4;
                        for (int r = 0; r < 4; r++) {
                            uint16_t *dst = ((uint16_t *)BASE_FB) + (y0 + r) * (int)VDMA_W + x0;
                            dst[0] = col; dst[1] = col; dst[2] = col; dst[3] = col;
                        }
                    }
                    copy_rect_from_base(fb, base_fb, 0, wy * 4, (int)VDMA_W, wy * 4 + 4);
                    dcache_flush_rect(back_addr, 0, wy * 4, (int)VDMA_W, wy * 4 + 4);
                }
            }
        } else {
            // 2. V27 fast dirty-tile sync: quarter-frame row interleave + word-skip dirty bits!
            g_water_band_dirty[back_bank] = 0;
            int row_parity = (int)(g_vdma_frames & 3u);
            for (int ty = row_parity; ty < VIS_ROWS; ty += 4) {
                int wy = cam_y + ty;
                if (wy >= GRID_H) break;
                int y0 = row_sy(ty);
                int y1 = row_sy(ty + 1);
                if (y1 > HUD_Y) y1 = HUD_Y;
                for (int tx = 0; tx < 80; tx++) {
                    int wx = cam_x + tx;
                    unsigned ci = (unsigned)(wy * GRID_W + wx);
                    unsigned ti = (unsigned)(ty * 80 + tx);
                    uint8_t tv = terrain[ci], bv = bldg[ci];
                    uint16_t sig = cell_sig(tv, res[ci], amt[ci], bv, owner[ci], farm_growth[ci]);
                    uint8_t ruin_now = (bv != 0u && g_bldg_ruin) ? g_bldg_ruin[ci] : 0u;
                    int wt_changed = (tree_stage_dirty && res[ci] == 5u);
                    if (sig != g_tile_sig[ti] || ruin_now != g_ruin_sig[ti] || wt_changed) {
                        g_tile_sig[ti] = sig;
                        g_ruin_sig[ti] = ruin_now;
                        int rv = res[ci];
                        if (wt_changed) g_base_tree_stage = tree_stage;
                        int z_lift = (g_elev_valid && tv >= 2u && bv != 8u && bv != 11u) ? elev_to_lift(g_elev[ci]) : 0;
                        draw_terrain_cell_to_base((uint16_t *)BASE_FB, (uint32_t *)BASE_FB, pal,
                                                  terrain, weather, quarry, tv, bv, farm_growth[ci],
                                                  tx, ty, wx, wy, frame, wphase, eclipse);
                        if (show_terr) {
                            apply_territory_overlay_tile((uint16_t *)BASE_FB, territory, tx, ty, wx, wy);
                        }
                        int sid = -1, flip = 0, jx = 0, jy = 0;
                        unsigned tr = owner[ci];
                        if (bv != 0u) sid = building_sprite_id(bv, frame);
                        else if (rv == 1 && amt[ci] > 0) {
                            int near_c = 0;
                            for (int cdy = -2; cdy <= 0 && !near_c; cdy++) {
                                int cy2 = wy + cdy; if (cy2 < 0 || cy2 >= GRID_H) continue;
                                for (int cdx = -2; cdx <= 2; cdx++) {
                                    int cx2 = wx + cdx; if (cx2 < 0 || cx2 >= GRID_W) continue;
                                    if (bldg[cy2 * GRID_W + cx2] == 10u) { near_c = 1; break; }
                                }
                            }
                            if (!near_c) {
                                sid = tree_sprite_id(species[ci], amt[ci]);
                                unsigned th = hash2d(wx + 3, wy + 13);
                                flip = (int)(th & 1u);
                                jx = (int)((th >> 1) % 3u) - 1;
                                jy = (int)((th >> 4) % 3u) - 1;
                            }
                        }
                        else if (rv == 2) sid = amt[ci] > 0 ? 16 : 17;
                        else if (rv == 3 && amt[ci] > 0) {
                            int on_mtn_edge = (tv >= 4u) &&
                                ((wx > 0 && terrain[ci - 1] < 4u) || (wx + 1 < GRID_W && terrain[ci + 1] < 4u) ||
                                 (wy > 0 && terrain[ci - GRID_W] < 4u) || (wy + 1 < GRID_H && terrain[ci + GRID_W] < 4u));
                            if (!on_mtn_edge && tv >= 4u) sid = (tv == 5u) ? 22 : 23;
                        }
                        else if (rv == 4) sid = 18;
                        else if (rv == 5) {
                            if (tree_stage == 0u) sid = 60;
                            else if (tree_stage == 1u) sid = 61;
                            else if (tree_stage == 2u) sid = frame ? 53 : 52;
                            else if (tree_stage == 3u) sid = frame ? 63 : 62;
                            else sid = frame ? 65 : 64;
                            tr = 0u;
                        }
                        if (ruin_now > 0u) {
                            draw_ruin_or_rubble((uint16_t *)BASE_FB, tx * 8 + 4, y1 - 1 - z_lift, ruin_now, eclipse);
                        } else if (sid >= 0) {
                            int oy = y1 - 1 - z_lift + jy;
                            if (bv != 1u && bv != 4u && bv != 8u && bv != 11u) {
                                int sw = (sid == 33) ? 14 : ((rv == 5) ? 12 : ((bv != 0u) ? 7 : ((rv == 1 && amt[ci] >= 10u) ? 7 : 5)));
                                draw_contact_shadow((uint16_t *)BASE_FB, tx * 8 + 4 + jx, oy, sw, HUD_Y, 0);
                            }
                            blit_sprite_clip((uint16_t *)BASE_FB, (unsigned)sid, tx * 8 + 4 + jx, oy, tr, flip, 0, eclipse, HUD_Y, 0);
                        }
                        if (sid == 33 || rv == 5) {
                            /* V27: flush only local Castle / World Tree bounding box instead of nuking BOTH 437KB banks */
                            int bx0 = (tx > 3 ? tx - 3 : 0) * 8;
                            int by0 = row_sy(ty > 4 ? ty - 4 : 0) - 16; if (by0 < 0) by0 = 0;
                            int bx1 = (tx + 4 < 80 ? tx + 4 : 80) * 8;
                            int by1 = row_sy(ty + 1 < VIS_ROWS ? ty + 1 : VIS_ROWS); if (by1 > HUD_Y) by1 = HUD_Y;
                            copy_rect_from_base(fb, base_fb, bx0, by0, bx1, by1);
                            dcache_flush_rect(back_addr, bx0, by0, bx1, by1);
                            for (int dty = -4; dty <= 0; dty++) {
                                int ny = ty + dty; if (ny < 0 || ny >= VIS_ROWS) continue;
                                for (int dtx = -3; dtx <= 3; dtx++) {
                                    int nx = tx + dtx; if (nx < 0 || nx >= 80) continue;
                                    tile_dirty_set(active_bank, (unsigned)(ny * 80 + nx));
                                }
                            }
                        } else if (bv != 0u && bv != 1u && bv != 4u && bv != 8u && bv != 11u) {
                            int bx0 = (tx > 0 ? tx - 1 : 0) * 8;
                            int by0 = row_sy(ty > 2 ? ty - 2 : 0) - 12; if (by0 < 0) by0 = 0;
                            int bx1 = (tx + 2 < 80 ? tx + 2 : 80) * 8;
                            int by1 = row_sy(ty + 1 < VIS_ROWS ? ty + 1 : VIS_ROWS); if (by1 > HUD_Y) by1 = HUD_Y;
                            copy_rect_from_base(fb, base_fb, bx0, by0, bx1, by1);
                            dcache_flush_rect(back_addr, bx0, by0, bx1, by1);
                            for (int dty = -2; dty <= 0; dty++) {
                                int ny = ty + dty; if (ny < 0 || ny >= VIS_ROWS) continue;
                                for (int dtx = -1; dtx <= 1; dtx++) {
                                    int nx = tx + dtx; if (nx < 0 || nx >= 80) continue;
                                    tile_dirty_set(active_bank, (unsigned)(ny * 80 + nx));
                                }
                            }
                        } else {
                            int rx0 = tx * 8;
                            int ry0 = y0 - z_lift; if (ry0 < 0) ry0 = 0;
                            int ry1 = y1;
                            copy_rect_from_base(fb, base_fb, rx0, ry0, rx0 + 8, ry1);
                            dcache_flush_rect(back_addr, rx0, ry0, rx0 + 8, ry1);
                            tile_dirty_set(active_bank, ti);
                        }
                        g_prof_tile_upd++;
                    }
                }
            }
            /* Word-skip flush of any pending dirty tiles on back_bank */
            for (unsigned w = 0; w < TILE_WORDS; w++) {
                uint32_t bits = g_tile_dirty_bits[back_bank][w];
                if (!bits) continue;
                g_tile_dirty_bits[back_bank][w] = 0;
                for (unsigned b = 0; b < 32u; b++) {
                    if (!(bits & (1u << b))) continue;
                    unsigned ti = (w << 5) + b;
                    if (ti >= 80u * VIS_ROWS) break;
                    int ty = (int)(ti / 80u);
                    int tx = (int)(ti % 80u);
                    int rx0 = tx * 8;
                    int ry0 = row_sy(ty) - 12; if (ry0 < 0) ry0 = 0;
                    int ry1 = row_sy(ty + 1); if (ry1 > HUD_Y) ry1 = HUD_Y;
                    copy_rect_from_base(fb, base_fb, rx0, ry0, rx0 + 8, ry1);
                    dcache_flush_rect(back_addr, rx0, ry0, rx0 + 8, ry1);
                }
            }
        }
        uint32_t tp3 = prof_ticks_now();
        g_prof_water += prof_delta(tp2, tp3);
    }

    uint32_t tp_ent0 = prof_ticks_now();

    // 3. Draw dynamic OAM entities (in global views draw crisp 2x2 live blips).
    unsigned new_cnt = 0;
    if (!is_global) {
        for (unsigned i = 0; i < ent_count; i++) {
            const uint8_t *p = ent_buf + i * 6u;
            uint32_t lo = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
            int sx = (int)(lo & 0x3ffu) - 16;
            int sy_w = (int)((lo >> 10) & 0x1ffu) - 16;
            int sy = proj_y(sy_w);
            unsigned sp = (lo >> 19) & 0x7fu;
            unsigned tribe = (lo >> 26) & 0x7u;
            int flip = (int)((lo >> 29) & 1u);
            int flash = (int)((lo >> 30) & 1u);
            DirtyRect dr = { 0, 0, 0, 0 };
            int is_actor = (sp <= 15u || sp == 31u || sp == 32u);
            int is_water_actor = (sp == 14u || sp == 15u || sp == 40u || sp == 41u);
            /* V24: Unified 2.5D projection (squash=0.68 + lift=elev_to_lift(eh)) */
            int elev_off = 0;
            int eh = 56;
            if (!is_water_actor && g_elev_valid) {
                int wpx = cam_x * 8 + sx;
                int wpy = cam_y * 8 + sy_w;
                eh = elev_sample_px(wpx, wpy);
                elev_off = elev_to_lift(eh);
            }
            int gy_scr = sy - elev_off;
            if (gy_scr < -12 || gy_scr >= HUD_Y + 8) continue;
            /* V28: Remove NPC/animal elliptical ground shadow & footprint marks ("大饼") for clean crisp visuals */
            int bob = (is_actor || is_water_actor) ? (int)(((tick >> ((sp >= 8u && sp <= 15u) ? 3 : 2)) + i) & 1u) : 0;
            blit_sprite_clip(fb, sp, sx, gy_scr - bob, tribe, flip, flash, eclipse, HUD_Y, &dr);
            // V24 Fast 2.5D Y-sort occlusion: re-blit overlapping tall trees/buildings south of entity
            if (dr.x1 > dr.x0 && dr.y1 > dr.y0) {
                int ety = sy_w >> 3;
                int etx = sx >> 3;
                for (int oty = ety + 1; oty <= ety + 4 && oty < VIS_ROWS; oty++) {
                    int owy = cam_y + oty;
                    if (owy < 0 || owy >= GRID_H) continue;
                    int y_bot_o = row_sy(oty + 1);
                    if (y_bot_o > HUD_Y) y_bot_o = HUD_Y;
                    for (int otx = etx - 1; otx <= etx + 1; otx++) {
                        if (otx < 0 || otx >= 80) continue;
                        int owx = cam_x + otx;
                        if (owx < 0 || owx >= GRID_W) continue;
                        unsigned oci = (unsigned)(owy * GRID_W + owx);
                        uint8_t ob = bldg[oci], orv = res[oci];
                        int osid = -1, oflip = 0, ojx = 0, ojy = 0;
                        unsigned otr = owner[oci];
                        if (ob != 0u && ob != 1u && ob != 4u && ob != 8u && ob != 11u) {
                            osid = building_sprite_id(ob, frame);
                        } else if (orv == 5u) {
                            if (tree_stage == 0u) osid = 60;
                            else if (tree_stage == 1u) osid = 61;
                            else if (tree_stage == 2u) osid = frame ? 53 : 52;
                            else if (tree_stage == 3u) osid = frame ? 63 : 62;
                            else osid = frame ? 65 : 64;
                            otr = 0u;
                        } else if (orv == 1u && amt[oci] > 0u) {
                            int near_c = 0;
                            for (int cdy = -2; cdy <= 0 && !near_c; cdy++) {
                                int cy2 = owy + cdy; if (cy2 < 0 || cy2 >= GRID_H) continue;
                                for (int cdx = -2; cdx <= 2; cdx++) {
                                    int cx2 = owx + cdx; if (cx2 < 0 || cx2 >= GRID_W) continue;
                                    if (bldg[cy2 * GRID_W + cx2] == 10u) { near_c = 1; break; }
                                }
                            }
                            if (!near_c) {
                                osid = tree_sprite_id(species[oci], amt[oci]);
                                unsigned th = hash2d(owx + 3, owy + 13);
                                oflip = (int)(th & 1u);
                                ojx = (int)((th >> 1) % 3u) - 1;
                                ojy = (int)((th >> 4) % 3u) - 1;
                            }
                        }
                        if (osid >= 0) {
                            int oz = (g_elev_valid && terrain[oci] >= 2u && ob != 8u && ob != 11u) ? elev_to_lift(g_elev[oci]) : 0;
                            int ooy = y_bot_o - 1 - oz + ojy;
                            if (y_bot_o - 1 + ojy > sy) {
                                blit_sprite_clip_subrect(fb, (unsigned)osid, otx * 8 + 4 + ojx, ooy,
                                                         otr, oflip, eclipse, dr.x0, dr.y0, dr.x1, dr.y1);
                            }
                        }
                    }
                }
                if (!did_full) dcache_flush_rect(back_addr, dr.x0, dr.y0, dr.x1, dr.y1);
                if (new_cnt < MAX_RECTS) g_prev_rects[back_bank][new_cnt++] = dr;
            }
        }
    } else {
        for (unsigned i = 0; i < ent_count; i++) {
            const uint8_t *p = ent_buf + i * 6u;
            uint32_t lo = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
            int sx = ((int)(lo & 0x3ffu) - 16) / 2 + cam_x * 4;
            int sy = ((int)((lo >> 10) & 0x1ffu) - 16) / 2 + cam_y * 4;
            unsigned tribe = (lo >> 26) & 0x7u;
            if (sx >= 0 && sx + 1 < (int)VDMA_W && sy >= 0 && sy + 1 < HUD_Y) {
                uint16_t col = (tribe > 0u && tribe < 7u) ? g_dye565[tribe * 4u + 2u] : g_pal565[31];
                fb[sy * (int)VDMA_W + sx] = col;
                fb[sy * (int)VDMA_W + sx + 1] = col;
                fb[(sy + 1) * (int)VDMA_W + sx] = col;
                fb[(sy + 1) * (int)VDMA_W + sx + 1] = col;
                if (!did_full) dcache_flush_rect(back_addr, sx, sy, sx + 2, sy + 2);
                if (new_cnt < MAX_RECTS) {
                    DirtyRect dr = { (int16_t)sx, (int16_t)sy, (int16_t)(sx + 2), (int16_t)(sy + 2) };
                    g_prev_rects[back_bank][new_cnt++] = dr;
                }
            }
        }
    }

    // 3b. Draw road cargo carts (V7 lightweight OAM wooden wagons carrying stone/grain)
    if (!is_global && cart_buf) {
        for (unsigned i = 0; i < cart_count; i++) {
            const uint8_t *cp = cart_buf + i * 6u;
            int sx = (int)(cp[0] | ((unsigned)cp[1] << 8)) - 16;
            int sy_w = (int)(cp[2] | ((unsigned)cp[3] << 8)) - 16;
            int dz = g_elev_valid ? elev_to_lift(elev_sample_px(cam_x * 8 + sx, cam_y * 8 + sy_w)) : 0;
            int sy = proj_y(sy_w) - dz;
            unsigned tribe = cp[4] & 7u;
            unsigned ctype = cp[5] & 3u;
            DirtyRect dr = { 0, 0, 0, 0 };
            draw_cargo_cart_oam(fb, sx, sy, ctype, tribe, HUD_Y, &dr);
            if (dr.x1 > dr.x0 && dr.y1 > dr.y0) {
                if (!did_full) dcache_flush_rect(back_addr, dr.x0, dr.y0, dr.x1, dr.y1);
                if (new_cnt < MAX_RECTS) g_prev_rects[back_bank][new_cnt++] = dr;
            }
        }
    }

    // 3c. Draw V9 floating EventBubbles (crisp 7x7 icons, zero giant text boxes)
    if (bub_buf && bub_count > 0u) {
        for (unsigned i = 0; i < bub_count; i++) {
            const uint8_t *bp = bub_buf + i * 6u;
            int sx = (int)(bp[0] | ((unsigned)bp[1] << 8)) - 16;
            int sy_w = (int)(bp[2] | ((unsigned)bp[3] << 8)) - 16;
            int sy = sy_w;
            unsigned kind = bp[4] & 0x0fu;
            unsigned tribe = (bp[4] >> 4) & 0x07u;
            unsigned age = bp[5];
            if (!is_global) {
                int dz = g_elev_valid ? elev_to_lift(elev_sample_px(cam_x * 8 + sx, cam_y * 8 + sy_w)) : 0;
                sy = proj_y(sy_w) - dz;
                DirtyRect dr = { 0, 0, 0, 0 };
                draw_event_bubble_oam(fb, sx, sy, kind, tribe, age, HUD_Y, &dr);
                if (dr.x1 > dr.x0 && dr.y1 > dr.y0) {
                    if (!did_full) dcache_flush_rect(back_addr, dr.x0, dr.y0, dr.x1, dr.y1);
                    if (new_cnt < MAX_RECTS) g_prev_rects[back_bank][new_cnt++] = dr;
                }
            } else {
                int gx = sx / 2 + cam_x * 4;
                int gy = sy / 2 + cam_y * 4;
                if (gx >= 0 && gx + 2 <= (int)VDMA_W && gy >= 0 && gy + 2 <= HUD_Y) {
                    uint16_t col = (kind == BUB_HEART) ? pack565(30, 16, 18) :
                                   (kind == BUB_SEA) ? pack565(6, 40, 29) : pack565(30, 56, 14);
                    fb[gy * (int)VDMA_W + gx] = col;
                    fb[gy * (int)VDMA_W + gx + 1] = col;
                    fb[(gy + 1) * (int)VDMA_W + gx] = col;
                    fb[(gy + 1) * (int)VDMA_W + gx + 1] = col;
                    if (!did_full) dcache_flush_rect(back_addr, gx, gy, gx + 2, gy + 2);
                    if (new_cnt < MAX_RECTS) {
                        DirtyRect dr = { (int16_t)gx, (int16_t)gy, (int16_t)(gx + 2), (int16_t)(gy + 2) };
                        g_prev_rects[back_bank][new_cnt++] = dr;
                    }
                }
            }
        }
    }

    // 3d. Draw V10 swaying colorful diamond kites (tether + 4x4 kite + tail dots inside DirtyRect)
    if (!is_global && kite_buf && kite_count > 0u) {
        uint16_t ink = pack565(4, 7, 6);
        uint16_t str_col = pack565(24, 48, 22);
        for (unsigned i = 0; i < kite_count && new_cnt < MAX_RECTS; i++) {
            const uint8_t *kp = kite_buf + i * 6u;
            int sx = (int)(kp[0] | ((unsigned)kp[1] << 8)) - 16;
            int sy_w = (int)(kp[2] | ((unsigned)kp[3] << 8)) - 16;
            int dz = g_elev_valid ? elev_to_lift(elev_sample_px(cam_x * 8 + sx, cam_y * 8 + sy_w)) : 0;
            int sy = proj_y(sy_w) - dz;
            unsigned tribe = kp[4] & 7u;
            unsigned phase = kp[5];
            int sway = (int)(((phase + tick) >> 2) & 3u) - 1;
            int kx = sx + 5 + sway;
            int ky = sy - 11;
            if (kx < 2 || kx + 4 >= (int)VDMA_W || ky < 2 || ky + 14 >= HUD_Y || sx < 0 || sy < 0 || sy >= HUD_Y) continue;
            uint16_t dye = (tribe > 0u && tribe < 7u) ? g_dye565[tribe * 4u + 2u] : pack565(30, 28, 10);
            uint16_t accent = pack565(31, 56, 12);
            /* 1px diagonal tether from NPC hand (sx, sy-2) to kite (kx, ky+2) */
            for (int s = 0; s <= 8; s++) {
                int tx = sx + ((kx - sx) * s) / 8;
                int ty = (sy - 2) + ((ky + 2 - (sy - 2)) * s) / 8;
                if (tx >= 0 && tx < (int)VDMA_W && ty >= 0 && ty < HUD_Y) fb[ty * (int)VDMA_W + tx] = str_col;
            }
            /* 4x4 diamond kite with dark outline & bright tribe dye */
            fb[(ky + 0) * (int)VDMA_W + kx + 1] = ink;
            fb[(ky + 1) * (int)VDMA_W + kx + 0] = ink;
            fb[(ky + 1) * (int)VDMA_W + kx + 1] = dye;
            fb[(ky + 1) * (int)VDMA_W + kx + 2] = accent;
            fb[(ky + 1) * (int)VDMA_W + kx + 3] = ink;
            fb[(ky + 2) * (int)VDMA_W + kx + 0] = ink;
            fb[(ky + 2) * (int)VDMA_W + kx + 1] = accent;
            fb[(ky + 2) * (int)VDMA_W + kx + 2] = dye;
            fb[(ky + 2) * (int)VDMA_W + kx + 3] = ink;
            fb[(ky + 3) * (int)VDMA_W + kx + 1] = ink;
            /* 2 tiny swaying tail dots */
            fb[(ky + 4) * (int)VDMA_W + kx + 1 + ((tick >> 2) & 1u)] = dye;
            fb[(ky + 6) * (int)VDMA_W + kx + 1 - ((tick >> 2) & 1u)] = accent;
            int x0 = (sx < kx ? sx : kx) - 1; if (x0 < 0) x0 = 0;
            int x1 = ((sx > kx + 4) ? sx : kx + 4) + 1; if (x1 > (int)VDMA_W) x1 = (int)VDMA_W;
            int y0 = ky; if (y0 < 0) y0 = 0;
            int y1 = (sy > ky + 7 ? sy : ky + 7); if (y1 > HUD_Y) y1 = HUD_Y;
            if (!did_full) dcache_flush_rect(back_addr, x0, y0, x1, y1);
            DirtyRect dr = { (int16_t)x0, (int16_t)y0, (int16_t)x1, (int16_t)y1 };
            g_prev_rects[back_bank][new_cnt++] = dr;
        }
    }

    // 3e. V24 Lightweight traveling wind-wave grass blades (2.5D projected, lean rect budget for 20+ FPS)
    if (!is_global && g_vdma_era != 4u) {
        uint16_t tip_sun = pal[14];
        uint16_t tip_mid = pal[11];
        uint16_t blade_root = pal[12];
        for (int ty = 1; ty < VIS_ROWS - 1 && new_cnt < MAX_RECTS - 96; ty += 6) {
            int wy = cam_y + ty;
            if (wy <= 0 || wy >= GRID_H - 1) continue;
            int base_y = row_sy(ty);
            for (int tx = (ty & 1) ? 2 : 1; tx < 79 && new_cnt < MAX_RECTS - 96; tx += 6) {
                int wx = cam_x + tx;
                if (wx <= 0 || wx >= GRID_W - 1) continue;
                unsigned ci = (unsigned)(wy * GRID_W + wx);
                if (terrain[ci] != 3u || bldg[ci] != 0u || res[ci] != 0u) continue;
                unsigned gh = hash2d(wx * 3 + 7, wy * 5 + 11);
                if ((gh & 1u) != 0u) continue;
                int dz = g_elev_valid ? elev_to_lift(g_elev[ci]) : 0;
                int px = tx * 8 + 2 + (int)((gh >> 2) & 3u);
                int py = base_y + 3 + (int)((gh >> 5) & 1u) - dz;
                if (px < 2 || px + 3 >= (int)VDMA_W || py < 3 || py + 1 >= HUD_Y) continue;
                int wph = (wx * 3 + wy * 2 - (int)(tick >> 1)) & 15;
                int lean = (wph < 4) ? 1 : ((wph >= 8 && wph < 12) ? -1 : 0);
                uint16_t tip = (lean != 0) ? tip_sun : tip_mid;
                fb[py * (int)VDMA_W + px] = blade_root;
                fb[(py - 1) * (int)VDMA_W + px + lean] = tip;
                fb[(py - 2) * (int)VDMA_W + px + lean] = tip;
                int rx0 = px - 2; if (rx0 < 0) rx0 = 0;
                int rx1 = px + 3; if (rx1 > (int)VDMA_W) rx1 = (int)VDMA_W;
                int ry0 = py - 2; if (ry0 < 0) ry0 = 0;
                int ry1 = py + 1; if (ry1 > HUD_Y) ry1 = HUD_Y;
                if (!did_full) dcache_flush_rect(back_addr, rx0, ry0, rx1, ry1);
                DirtyRect dr = { (int16_t)rx0, (int16_t)ry0, (int16_t)rx1, (int16_t)ry1 };
                g_prev_rects[back_bank][new_cnt++] = dr;
            }
        }
    }

    // 3f. V24 Dynamic Living Ocean & Coastline Foam (2.5D projected, lean rect budget)
    if (!is_global) {
        uint16_t crest_hi = lerp565(pal[3], pal[4], 6);
        uint16_t crest_mid = lerp565(pal[3], pal[4], 3);
        uint16_t shal_glint = pack565(13, 48, 28);
        int wave_shift = (int)((tick >> 1) & 7u);
        for (int ty = 1; ty < VIS_ROWS - 1 && new_cnt < MAX_RECTS - 24; ty += 4) {
            int wy = cam_y + ty;
            if (wy <= 0 || wy >= GRID_H - 1) continue;
            int base_y = row_sy(ty);
            for (int tx = ((ty >> 2) & 1) ? 2 : 1; tx < 79 && new_cnt < MAX_RECTS - 24; tx += 5) {
                int wx = cam_x + tx;
                if (wx <= 0 || wx >= GRID_W - 1) continue;
                unsigned ci = (unsigned)(wy * GRID_W + wx);
                uint8_t tv = terrain[ci];
                if (tv > 1u || bldg[ci] != 0u) continue;
                /* Strictly skip BUILDING_CASTLE ±2 moat zone */
                int near_castle = 0;
                for (int dy = -2; dy <= 2 && !near_castle; dy++) {
                    int ny = wy + dy; if (ny < 0 || ny >= GRID_H) continue;
                    for (int dx = -2; dx <= 2; dx++) {
                        int nx = wx + dx; if (nx < 0 || nx >= GRID_W) continue;
                        if (bldg[ny * GRID_W + nx] == 10u) { near_castle = 1; break; }
                    }
                }
                if (near_castle) continue;
                int adj_land = (terrain[ci - 1] >= 2u) || (terrain[ci + 1] >= 2u) ||
                               (terrain[ci - GRID_W] >= 2u) || (terrain[ci + GRID_W] >= 2u);
                unsigned wh = hash2d(wx * 5 + 13, wy * 3 + 7);
                if (!adj_land && (wh & 3u) != 0u) continue;
                int px = tx * 8 + ((int)(wh & 3u)) + (adj_land ? 1 : wave_shift - 2);
                int py = base_y + 1 + (int)((wh >> 3) & 1u);
                if (px < 1 || px + 5 >= (int)VDMA_W || py < 1 || py + 2 >= HUD_Y) continue;
                if (adj_land) {
                    /* Soft breathing shoreline lapping foam arc */
                    int pulse = ((int)(tick >> 2) + (int)(wh >> 5)) & 3;
                    int len = (pulse < 2) ? 4 : 3;
                    uint16_t fc = (pulse == 0) ? crest_hi : crest_mid;
                    for (int k = 0; k < len; k++) fb[py * (int)VDMA_W + px + k] = fc;
                    int ry1 = py + 1;
                    if (!did_full) dcache_flush_rect(back_addr, px, py, px + len, ry1);
                    DirtyRect dr = { (int16_t)px, (int16_t)py, (int16_t)(px + len), (int16_t)ry1 };
                    g_prev_rects[back_bank][new_cnt++] = dr;
                } else {
                    /* Traveling open-ocean wave crest & sunlight sparkle */
                    int len = (tv == 0u) ? 4 : 3;
                    uint16_t wc = (tv == 1u) ? shal_glint : (((wh + tick) & 7u) == 0u ? crest_hi : crest_mid);
                    for (int k = 0; k < len; k++) fb[py * (int)VDMA_W + px + k] = wc;
                    int ry1 = py + 1;
                    if (!did_full) dcache_flush_rect(back_addr, px, py, px + len, ry1);
                    DirtyRect dr = { (int16_t)px, (int16_t)py, (int16_t)(px + len), (int16_t)ry1 };
                    g_prev_rects[back_bank][new_cnt++] = dr;
                }
            }
        }
    }

    // 4. Draw particles (2x1 dots)
    for (unsigned i = 0; i < part_count; i++) {
        const uint8_t *p = part_buf + i * 3u;
        uint32_t pw = (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16);
        int px = (int)(pw & 0x3ffu);
        int py_w = (int)((pw >> 10) & 0x1ffu);
        int dz = (!is_global && g_elev_valid) ? elev_to_lift(elev_sample_px(cam_x * 8 + px, cam_y * 8 + py_w)) : 0;
        int py = is_global ? py_w : (proj_y(py_w) - dz);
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
    uint32_t tp_wx0 = prof_ticks_now();
    g_prof_ent += prof_delta(tp_ent0, tp_wx0);

    // 4b. Dynamic weather rain streaks in active RAIN/STORM zones (sparse, never touches BASE_FB).
    if (!is_global && weather) {
        uint16_t rain_col = pack565(18, 42, 27);
        uint16_t storm_col = pack565(22, 48, 30);
        for (unsigned k = 0; k < 20u && new_cnt < MAX_RECTS; k++) {
            int rx = (int)((k * 137u + tick * 7u) % VDMA_W);
            int ry = (int)((k * 89u + tick * 11u) % (HUD_Y - 4));
            uint8_t lw = zone_weather_at(weather, cam_x + (rx >> 3), cam_y + (ry >> 3));
            if (lw != 2u && lw != 3u) continue;
            if (lw == 2u && (k & 1u)) continue;
            uint16_t rc = (lw == 3u) ? storm_col : rain_col;
            int len = (lw == 3u) ? 4 : 3;
            for (int s = 0; s < len; s++) {
                int px = rx - s;
                int py = ry + s;
                if (px >= 0 && px < (int)VDMA_W && py >= 0 && py < HUD_Y) {
                    fb[py * (int)VDMA_W + px] = rc;
                }
            }
            int x0 = rx - len + 1; if (x0 < 0) x0 = 0;
            if (!did_full) dcache_flush_rect(back_addr, x0, ry, rx + 1, ry + len);
            DirtyRect dr = { (int16_t)x0, (int16_t)ry, (int16_t)(rx + 1), (int16_t)(ry + len) };
            g_prev_rects[back_bank][new_cnt++] = dr;
        }
        // V10 sparse soft falling snowflakes on high-altitude mountain tiles or RAIN/STORM zones.
        uint16_t snow_col = pack565(28, 59, 31);
        for (unsigned k = 0; k < 14u && new_cnt < MAX_RECTS; k++) {
            int sx = (int)((k * 173u + tick * 3u + ((tick >> 3) & 3u)) % VDMA_W);
            int sy = (int)((k * 97u + tick * 2u) % (HUD_Y - 2));
            int wx = cam_x + (sx >> 3);
            int wy = cam_y + (sy >> 3);
            if (wx < 0 || wx >= GRID_W || wy < 0 || wy >= GRID_H) continue;
            uint8_t tv = terrain[wy * GRID_W + wx];
            uint8_t lw = zone_weather_at(weather, wx, wy);
            if (tv < 4u && lw < 2u) continue;
            fb[sy * (int)VDMA_W + sx] = snow_col;
            if ((k & 3u) == 0u && sx + 1 < (int)VDMA_W && sy + 1 < HUD_Y) {
                fb[(sy + 1) * (int)VDMA_W + sx + 1] = snow_col;
            }
            if (!did_full) dcache_flush_rect(back_addr, sx, sy, sx + 2, sy + 2);
            DirtyRect dr = { (int16_t)sx, (int16_t)sy, (int16_t)(sx + 2), (int16_t)(sy + 2) };
            g_prev_rects[back_bank][new_cnt++] = dr;
        }
        // Subtle lightning highlight bar in active lightningZone (never harsh full-screen white).
        if (l_flash > 0u && l_zone < 40u) {
            int lzx = (int)(l_zone % 8u) * 20;
            int lzy = (int)(l_zone / 8u) * 18;
            int bx = (lzx + 10 - cam_x) * 8;
            int by = proj_y((lzy + 2 - cam_y) * 8);
            if (bx >= 2 && bx < (int)VDMA_W - 2 && by >= 0 && by < HUD_Y - 24) {
                uint16_t bolt = brighten565_soft(g_pal565[4]);
                for (int s = 0; s < 22; s += 2) {
                    int px = bx + ((s & 4) ? 1 : -1);
                    int py = by + s;
                    if (py < HUD_Y) {
                        fb[py * (int)VDMA_W + px] = bolt;
                        if (py + 1 < HUD_Y) fb[(py + 1) * (int)VDMA_W + px] = bolt;
                    }
                }
                if (!did_full) dcache_flush_rect(back_addr, bx - 2, by, bx + 3, by + 24);
                DirtyRect dr = { (int16_t)(bx - 2), (int16_t)by, (int16_t)(bx + 3), (int16_t)(by + 24) };
                if (new_cnt < MAX_RECTS) g_prev_rects[back_bank][new_cnt++] = dr;
            }
        }
    }
    g_prev_rect_cnt[back_bank] = new_cnt;

    if (did_full) {
        dcache_flush_range(back_addr, (uint32_t)VDMA_W * (uint32_t)HUD_Y * 2u);
    }

    uint32_t tp_hud0 = prof_ticks_now();
    g_prof_wx += prof_delta(tp_wx0, tp_hud0);

    // 5. Crisp 18px bottom HUD bar (cached per bank; only flushes DDR3 when text/color changes).
    draw_hud_bar(fb, back_bank, did_full, tick, pop, year, tribes, tree_stage, vitality, stone_total, bridges, ships, carts_total, auto_cam, speed_idx, repro_locked, view_mode, cam_wx);
    g_prof_hud += prof_delta(tp_hud0, prof_ticks_now());

    /* V17 FIX: Drain DCache & AXI write buffer before signaling VBlank bank flip */
    __asm__ volatile("mbar 0" ::: "memory");
    (void)(*(volatile uint32_t *)back_addr);
    vdma[0] = 0x3u; // enable + tear-free vblank page flip
    uint32_t vs_now = (vdma[1] >> 16) & 0xffffu;
    if (g_vdma_frames > 0u) {
        uint32_t dv = (vs_now - g_vdma_vsync_last) & 0xffffu;
        if (dv < g_dv_min_win) g_dv_min_win = dv;
        if (dv > g_dv_max_win) g_dv_max_win = dv;
        if (dv > 6u) g_dv_spikes_win++;
    }
    g_vdma_frames++;
    g_vdma_vsync_last = vs_now;
}
