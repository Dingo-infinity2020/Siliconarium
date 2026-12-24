#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "quickjs.h"
#include "model_constants.h"
#include "world_primitives.h"

#define MAP_BRIDGE 0x40610000u
#define VDMA_BASE  0x40620000u
#define VDMA_BANK0 0x8F000000u
#define VDMA_BANK1 0x8F100000u
#define VDMA_W     640u
#define VDMA_H     360u
static inline uint16_t rgb565(unsigned r, unsigned g, unsigned b) {
    return (uint16_t)(((r & 0x1fu) << 11) | ((g & 0x3fu) << 5) | (b & 0x1fu));
}
static void vdma_flush_dcache(uint32_t addr, uint32_t bytes) {
    uint32_t end = addr + bytes;
    for (uint32_t p = addr; p < end; p += 16u) {
        __asm__ volatile("wdc.flush %0, r0" :: "r"(p) : "memory");
    }
}
static void vdma_fill_pattern(uint32_t base, int bank) {
    volatile uint32_t *fb32 = (volatile uint32_t *)base;
    for (unsigned y = 0; y < VDMA_H; y++) {
        for (unsigned x = 0; x < VDMA_W; x += 2) {
            uint16_t p[2];
            for (int k = 0; k < 2; k++) {
                unsigned px = x + (unsigned)k;
                int border = (px < 4 || px >= VDMA_W - 4 || y < 4 || y >= VDMA_H - 4);
                int grid = ((px % 40) == 0 || (y % 40) == 0);
                if (border) {
                    p[k] = bank ? rgb565(31, 63, 31) : rgb565(31, 50, 0);
                } else if (grid) {
                    p[k] = rgb565(8, 16, 10);
                } else if (bank == 0) {
                    p[k] = rgb565(px / 40, y / 6, 16 + (px / 42));
                } else {
                    p[k] = rgb565(12 + (y / 19), 20 + (px / 16), (px / 40));
                }
            }
            fb32[(y * VDMA_W + x) >> 1] = ((uint32_t)p[1] << 16) | (uint32_t)p[0];
        }
    }
    vdma_flush_dcache(base, VDMA_W * VDMA_H * 2u);
}
extern int vdma_atlas_init(void);
extern uint32_t vdma_atlas_size(void);
extern void vdma_invalidate_all(void);
extern void vdma_reset_sync(void);
extern uint32_t vdma_get_timeouts(void);
extern void vdma_get_stats(uint32_t *out_frames, uint32_t *out_full, uint32_t *out_dvsync, uint32_t *out_und);
extern void vdma_get_profile(uint32_t *out_rest, uint32_t *out_water, uint32_t *out_ent,
                             uint32_t *out_wx, uint32_t *out_hud, uint32_t *out_wait, uint32_t *out_tupd);
extern uint32_t vdma_get_rebuild_prof(void);
extern void vdma_take_pacing_window(uint32_t *out_min, uint32_t *out_max, uint32_t *out_spikes);
extern void vdma_render_world(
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
    int auto_cam, unsigned speed_idx, int repro_locked, unsigned view_mode);
static int g_m2_active = 0;
static int32_t g_tribe_stone[MAX_TRIBES + 1];
static uint8_t g_quarry_lvl[GRID_W * GRID_H];
#define MAX_CARTS 16
typedef struct {
    uint8_t alive, tribe, cargo_type, timer;
    int16_t x, y;
    int8_t vx, vy;
} CargoCart;
static CargoCart g_carts[MAX_CARTS];
static uint8_t g_cart_pkt[MAX_CARTS * 6];
static unsigned g_bridge_count = 0;
static unsigned g_shipyard_count = 0;

/* V9 EventBubbles + Compact NPC Memory / Utility AI + Dog Owner Binding */
typedef struct {
    uint8_t alive, kind, age, ttl, tribe;
    int16_t x, y; /* World pixels (8 px/tile, 0..1279 x 0..719) */
} EventBubble;
static EventBubble g_bubbles[MAX_BUBBLES];
static uint8_t     g_bub_pkt[MAX_BUBBLES * 6];
static unsigned    g_bub_cursor = 0;
static unsigned    g_bub_total[BUB_KIND_COUNT];

typedef struct {
    uint8_t curiosity;
    uint8_t flags; /* bit0=seen_sea, bit1=seen_peak, bits2..3=goal (0=none,1=sea,2=peak) */
    uint8_t gx;
    uint8_t gy;
} NpcMem;
static NpcMem  g_npc_mem[MAX_NPCS];
static int16_t g_dog_owner[MAX_ANIMALS];
static uint8_t g_dog_state[MAX_ANIMALS]; /* bit0=away, bits1..7=heart cooldown */
static int     g_v9_init = 0;
static int     g_prev_tree_stage = -1;
static unsigned g_seen_sea_count = 0;
static unsigned g_seen_peak_count = 0;
static unsigned g_dog_reunion_count = 0;

static uint16_t g_bub_alive_mask = 0;

/* V10 Fortress Moat Guard, Mountain Terraces & Daily Activities (O(1) / staggered) */
static uint8_t  g_moat_mask[GRID_W * GRID_H];
static unsigned g_moat_bridges = 0;
static unsigned g_castles_seen = 0;
static unsigned g_terrace_count = 0;
static unsigned g_ski_count = 0;
static unsigned g_kite_count = 0;
static unsigned g_astro_count = 0;
static uint8_t  g_kite_pkt[MAX_KITES * 6];

/* V11 Mass-Conserving Terraforming, Deforestation, Ecosystem & Tribe Conflicts */
static uint32_t g_mass_init = 0;
static uint32_t g_mass_dug = 0;
static uint32_t g_mass_recl = 0;
static uint32_t g_mass_pool = 0;
static unsigned g_trees_felled = 0;
/* V22 Biomass & Stump Conservation + Ecological Carrying Capacity */
#define STUMP_BIO_VAL 3u
static uint32_t g_bio_init = 0;
static uint32_t g_bio_pool = 0;
static uint32_t g_bio_harvest = 0;
static uint32_t g_bio_stumps_decayed = 0;
static unsigned g_pop_cap = 84u;
static unsigned g_pred_count = 0;
static unsigned g_meat_count = 0;
static unsigned g_war_count = 0;

static void spawn_event_bubble(uint8_t kind, uint8_t tribe, int wx_px, int wy_px) {
    if (kind == BUB_NONE || kind >= BUB_KIND_COUNT) return;
    if (wx_px < 4) wx_px = 4;
    if (wx_px > GRID_W * 8 - 4) wx_px = GRID_W * 8 - 4;
    if (wy_px < 8) wy_px = 8;
    if (wy_px > GRID_H * 8 - 4) wy_px = GRID_H * 8 - 4;
    unsigned idx = g_bub_cursor;
    EventBubble *b = &g_bubbles[idx];
    g_bub_cursor = (idx + 1u) % MAX_BUBBLES;
    b->alive = 1;
    b->kind  = kind;
    b->age   = 0;
    b->ttl   = 52;
    b->tribe = tribe;
    b->x     = (int16_t)wx_px;
    b->y     = (int16_t)wy_px;
    g_bub_alive_mask |= (uint16_t)(1u << idx);
    g_bub_total[kind]++;
}
static unsigned total_stone_stock(void) {
    int32_t sum = 0;
    for (int t = 1; t <= MAX_TRIBES; t++) sum += g_tribe_stone[t];
    return sum > 0 ? (unsigned)sum : 0u;
}
static unsigned total_carts_alive(void) {
    unsigned n = 0;
    for (int i = 0; i < MAX_CARTS; i++) if (g_carts[i].alive) n++;
    return n;
}
static unsigned g_last_ent_cnt = 0;
static unsigned g_last_part_cnt = 0;
static int g_last_cam_x = 0, g_last_cam_y = 0, g_last_eclipse = 0;

static void vdma_selftest(void) {
    volatile uint32_t *vdma = (volatile uint32_t *)VDMA_BASE;
    vdma[0] = 0x4u; // disable + clear underrun
    vdma[2] = VDMA_BANK0;
    vdma[3] = VDMA_BANK1;
    int atlas_ok = vdma_atlas_init();
    vdma_fill_pattern(VDMA_BANK0, 0);
    vdma_fill_pattern(VDMA_BANK1, 1);
    uint32_t st0 = vdma[1];
    unsigned b0 = st0 & 1u;
    unsigned v0 = (st0 >> 16) & 0xffffu;
    vdma[0] = 0x5u; // enable + clear underrun
    uint32_t st1 = vdma[1];
    while ((uint16_t)(((st1 >> 16) & 0xffffu) - v0) < 2u) {
        st1 = vdma[1];
    }
    vdma[0] = 0x3u; // enable + flip_req
    uint32_t st2 = vdma[1];
    while (st2 & 2u) {
        st2 = vdma[1];
    }
    unsigned v_flip = (st2 >> 16) & 0xffffu;
    while ((uint16_t)(((vdma[1] >> 16) & 0xffffu) - v_flip) < 2u) {}
    uint32_t st3 = vdma[1];
    unsigned b1 = st3 & 1u;
    unsigned v1 = (st3 >> 16) & 0xffffu;
    unsigned und = (st3 >> 8) & 0xffu;
    g_m2_active = atlas_ok;
    printf("M2 VDMA %s ATLAS=%s(%luB@8F200000) VSYNC=%u->%u BANK=%u->%u UND=%u\r\n",
        (und == 0 && b1 != b0 && atlas_ok) ? "OK" : "WARN",
        atlas_ok ? "OK" : "FAIL",
        (unsigned long)vdma_atlas_size(),
        v0, v1, b0, b1, und);
}
static inline void map_put(uint8_t b) {
    volatile uint32_t *m = (volatile uint32_t *)MAP_BRIDGE;
    while (m[1] & 1u) {}
    m[0] = b;
}
static inline uint32_t map_status_read(void) {
    return ((volatile uint32_t *)MAP_BRIDGE)[1];
}
static uint32_t g_speed_idx = 0;
static int g_repro_locked = 0;
static int g_auto_cam = 0;
#define MAX_EDITS 1024
#define MAX_VIS_ENTS 255
#define MAX_VIS_PARTS 64
#define NPC_CHILD_AGE_TICKS 110
#define CELESTIAL_ECLIPSE 1
#define SCREEN_W 640
#define SCREEN_H 360
#define VIS_ROWS_25D 63
#define VIS_H_25D 492

extern const uint8_t model_js[], model_js_end[], initial_state[], initial_state_end[];
extern void board_init(void);
extern void uart_put(uint32_t base, uint8_t data);
extern int uart_get(uint32_t base);
extern void uart_clear_rx(uint32_t base);

typedef struct { uint32_t low, high; } Cell;
static Cell previous[GRID_CELLS];
static uint16_t addresses[MAX_EDITS];
static uint8_t packet[18 + 9 * MAX_EDITS];
static uint8_t vis_packet[2 + 8 + MAX_VIS_ENTS * 6 + MAX_VIS_PARTS * 3 + 2];

static uint16_t read16(const uint8_t *p) { return (uint16_t)(p[0] | (p[1] << 8)); }
static uint32_t read32(const uint8_t *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}
static void write16(uint8_t *p, uint16_t v) { p[0] = (uint8_t)v; p[1] = (uint8_t)(v >> 8); }
static void write32(uint8_t *p, uint32_t v) { write16(p, (uint16_t)v); write16(p + 2, (uint16_t)(v >> 16)); }
static unsigned min_u(unsigned a, unsigned b) { return a < b ? a : b; }
static int32_t clamp_i32(int32_t v, int32_t lo, int32_t hi) { return v < lo ? lo : (v > hi ? hi : v); }

static JSValue initial_array(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self;
    if (argc != 1) return JS_ThrowTypeError(ctx, "Expected initial array name");
    size_t n;
    const char *name = JS_ToCStringLen(ctx, &n, argv[0]);
    if (!name) return JS_EXCEPTION;
    const uint8_t *p = initial_state + 4 + read32(initial_state);
    JSValue result = JS_UNDEFINED;
    while (p + 6 <= initial_state_end) {
        uint16_t name_len = read16(p);
        uint32_t data_len = read32(p + 2);
        p += 6;
        if ((size_t)(initial_state_end - p) < (size_t)name_len + data_len) break;
        if (n == name_len && !memcmp(p, name, n)) {
            result = JS_NewArrayBufferCopy(ctx, p + name_len, data_len);
            break;
        }
        p += name_len + data_len;
    }
    JS_FreeCString(ctx, name);
    if (JS_IsUndefined(result)) return JS_ThrowReferenceError(ctx, "Missing initial state buffer");
    return result;
}

static void fatal_js(JSContext *ctx, const char *label) {
    JSValue exception = JS_GetException(ctx);
    const char *message = JS_ToCString(ctx, exception);
    printf("FAULT %s: %s\r\n", label, message ? message : "unknown");
    JS_FreeCString(ctx, message);
    JS_FreeValue(ctx, exception);
    for (;;) { }
}

static uint32_t field_str(JSContext *ctx, JSValueConst obj, const char *name) {
    JSValue value = JS_GetPropertyStr(ctx, obj, name);
    uint32_t result;
    if (JS_ToUint32(ctx, &result, value) < 0) fatal_js(ctx, name);
    JS_FreeValue(ctx, value);
    return result;
}

static uint32_t field_atom(JSContext *ctx, JSValueConst obj, JSAtom atom) {
    JSValue value = JS_GetProperty(ctx, obj, atom);
    uint32_t result;
    if (JS_ToUint32(ctx, &result, value) < 0) fatal_js(ctx, "field_atom");
    JS_FreeValue(ctx, value);
    return result;
}

static int32_t i32_atom(JSContext *ctx, JSValueConst obj, JSAtom atom) {
    JSValue value = JS_GetProperty(ctx, obj, atom);
    int32_t result = 0;
    if (JS_ToInt32(ctx, &result, value) < 0) fatal_js(ctx, "i32_atom");
    JS_FreeValue(ctx, value);
    return result;
}

static int bool_atom(JSContext *ctx, JSValueConst obj, JSAtom atom) {
    JSValue value = JS_GetProperty(ctx, obj, atom);
    int result = JS_ToBool(ctx, value);
    JS_FreeValue(ctx, value);
    return result > 0 ? 1 : 0;
}

static void set_i32_atom(JSContext *ctx, JSValueConst obj, JSAtom atom, int32_t v) {
    if (JS_SetProperty(ctx, obj, atom, JS_NewInt32(ctx, v)) < 0) fatal_js(ctx, "set_i32_atom");
}

static uint8_t *array_pointer(JSContext *ctx, JSValueConst world, const char *name, size_t expected_size) {
    JSValue value = JS_GetPropertyStr(ctx, world, name);
    size_t offset, length, stride, buffer_size;
    JSValue buffer = JS_GetTypedArrayBuffer(ctx, value, &offset, &length, &stride);
    uint8_t *data = JS_GetArrayBuffer(ctx, &buffer_size, buffer);
    if (!data || length != expected_size || offset + length > buffer_size) {
        printf("FAULT array %s len=%lu expected=%lu\r\n", name, (unsigned long)length, (unsigned long)expected_size);
        fatal_js(ctx, name);
    }
    JS_FreeValue(ctx, buffer);
    JS_FreeValue(ctx, value);
    return data + offset;
}

typedef struct {
    // 160x90 grid arrays
    uint8_t *terrain, *elevation, *resource, *amount, *species, *building, *owner, *territory, *strength;
    uint8_t *fire, *farm, *decor, *road;
    uint16_t *tree_age;
    int16_t *tile_npc_head;
    // Regional weather (40 zones)
    uint8_t *weather, *weather_moisture, *weather_temp;
    // Pheromone grids (80x45)
    uint8_t *pher_food, *pher_food_tmp, *pher_danger, *pher_danger_tmp, *pher_home, *pher_home_tmp;
    // NPC SoA
    uint8_t *npc_alive, *npc_tribe, *npc_sick, *npc_state;
    uint8_t *npc_role, *npc_facing, *npc_anim, *npc_flash;
    uint8_t *npc_hp, *npc_hunger, *npc_wood, *npc_food, *npc_cooldown, *npc_step_timer, *npc_energy;
    int8_t *npc_vx, *npc_vy;
    int16_t *npc_x, *npc_y, *npc_next_in_tile;
    uint16_t *npc_genes, *npc_age;
    // Animals & boats
    uint8_t *building_hp;
    uint8_t *anim_alive, *anim_species, *anim_tribe;
    int16_t *anim_x, *anim_y;
    int8_t *anim_vx, *anim_vy;
    uint8_t *anim_facing, *anim_phase, *anim_flash, *anim_sick, *anim_hp, *anim_timer, *anim_hunger;
    uint16_t *anim_age;
    uint8_t *boat_alive, *boat_tribe;
    int16_t *boat_x, *boat_y;
    int8_t *boat_vx, *boat_vy;
    uint8_t *boat_facing, *boat_fish_cargo, *boat_timer;
    uint16_t *boat_voyage_ticks, *boat_crew_genes;
    // Particles
    int16_t *part_x, *part_y;
    int8_t *part_vx, *part_vy;
    uint8_t *part_life, *part_color;
    // Diplomacy & tribe counters
    uint8_t *diplomacy, *lang_affinity, *tribe_active, *tribe_trait, *tribe_cap_x, *tribe_cap_y;
    int8_t *tribe_tree_attitude;
    int16_t *tribe_king_id;
    int32_t *tribe_food_stock, *tribe_wood_stock, *tribe_births, *tribe_deaths, *tribe_skirmishes, *tribe_raids;
    int16_t *tribe_pop, *tribe_housing_cap, *tribe_boats, *tribe_dogs, *tribe_sick, *tribe_resting;
    int16_t *territory_counts;
    int16_t *tribe_counts[BUILDING_SHRINE + 1];
} WorldArrays;

typedef struct {
    JSAtom tick, totalPop, totalSickNpcs, totalRestingNpcs, totalWorshippers, totalExploiters;
    JSAtom deerCount, wolfCount, dogCount, fishCount, boatCount, activeFires;
    JSAtom ecologicalCapacity, totalCreatures, ecologicalLoadPct, worldAtPeace;
    JSAtom greatDroughtTimer, locustActive, locustX, locustY, locustVx, locustVy, locustTimer, activeTribeCount;
    JSAtom worldTreeStage, worldTreeVitality, worldTreeWrath, worldTreeAbsorbed;
    JSAtom worldTreeOfferings, worldTreeExploits, lastExploitTribe, lastExploitTick;
    JSAtom worldTreeX, worldTreeY, celestialEvent, celestialTimer, lightningFlash, lightningZone;
    JSAtom reproLock;
    JSAtom total_building[BUILDING_SHRINE + 1];
} WorldAtoms;

static WorldArrays live;

static void clear_trees_around(int cx, int cy, int r) {
    for (int dy = -r; dy <= r; dy++) {
        int yy = cy + dy; if (yy < 0 || yy >= GRID_H) continue;
        for (int dx = -r; dx <= r; dx++) {
            int xx = cx + dx; if (xx < 0 || xx >= GRID_W) continue;
            int idx = yy * GRID_W + xx;
            if (live.resource[idx] == RESOURCE_TREE && live.building[idx] == BUILDING_NONE) {
                g_bio_pool += live.amount[idx];
                live.resource[idx] = 0;
                live.amount[idx] = 0;
                live.tree_age[idx] = 0;
                g_trees_felled++;
            }
        }
    }
}

static uint32_t compute_world_bio(void) {
    uint32_t sum = 0u;
    for (int i = 0; i < GRID_CELLS; i++) {
        uint8_t rt = live.resource[i];
        if (rt == RESOURCE_TREE) sum += live.amount[i];
        else if (rt == 4u) sum += STUMP_BIO_VAL;
    }
    return sum;
}

static uint32_t compute_world_mass(void) {
    uint32_t sum = 0;
    for (int i = 0; i < GRID_W * GRID_H; i++) {
        uint8_t tv = live.terrain[i];
        if (tv >= 2u) sum += (uint32_t)(tv - 1u);
    }
    return sum;
}

/* V12 Unified Castle Moat Guard: returns 1 for ANY tile in ±2 around a BUILDING_CASTLE except south gate (cx, cy+2) */
static int is_castle_moat_tile(int x, int y) {
    if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) return 0;
    int idx = y * GRID_W + x;
    if (live.building[idx] == BUILDING_MOAT) return 1;
    if (g_moat_mask[idx]) return 1;
    for (int dy = -2; dy <= 2; dy++) {
        int cy = y + dy; if (cy < 0 || cy >= GRID_H) continue;
        for (int dx = -2; dx <= 2; dx++) {
            int cx = x + dx; if (cx < 0 || cx >= GRID_W) continue;
            if (live.building[cy * GRID_W + cx] == BUILDING_CASTLE) {
                /* Single allowed drawbridge strictly at south gate: (x == cx && y == cy + 2) */
                if (x == cx && y == cy + 2) return 0;
                if (x == cx && y == cy) return 0;
                return 1;
            }
        }
    }
    return 0;
}
static WorldAtoms atoms;
static uint32_t lfsr_state = 0x7A35B001u;
static uint32_t part_cursor = 0;

static void init_world_bindings(JSContext *ctx, JSValueConst world) {
    live.terrain = array_pointer(ctx, world, "terrain", GRID_CELLS);
    live.elevation = array_pointer(ctx, world, "elevation", GRID_CELLS);
    live.resource = array_pointer(ctx, world, "resourceType", GRID_CELLS);
    live.amount = array_pointer(ctx, world, "resourceAmt", GRID_CELLS);
    live.species = array_pointer(ctx, world, "treeSpecies", GRID_CELLS);
    live.building = array_pointer(ctx, world, "building", GRID_CELLS);
    live.owner = array_pointer(ctx, world, "owner", GRID_CELLS);
    live.territory = array_pointer(ctx, world, "territory", GRID_CELLS);
    live.strength = array_pointer(ctx, world, "territoryStr", GRID_CELLS);
    live.fire = array_pointer(ctx, world, "tileFire", GRID_CELLS);
    live.farm = array_pointer(ctx, world, "farmGrowth", GRID_CELLS);
    live.decor = array_pointer(ctx, world, "decorVariant", GRID_CELLS);
    live.road = array_pointer(ctx, world, "roadWear", GRID_CELLS);
    live.tree_age = (uint16_t *)array_pointer(ctx, world, "treeAge", GRID_CELLS * 2);
    live.tile_npc_head = (int16_t *)array_pointer(ctx, world, "tileNpcHead", GRID_CELLS * 2);

    live.weather = array_pointer(ctx, world, "weatherGrid", WEATHER_CELLS);
    live.weather_moisture = array_pointer(ctx, world, "weatherMoisture", WEATHER_CELLS);
    live.weather_temp = array_pointer(ctx, world, "weatherTemp", WEATHER_CELLS);

    live.pher_food = array_pointer(ctx, world, "pherFood", PHER_CELLS);
    live.pher_food_tmp = array_pointer(ctx, world, "pherFoodTmp", PHER_CELLS);
    live.pher_danger = array_pointer(ctx, world, "pherDanger", PHER_CELLS);
    live.pher_danger_tmp = array_pointer(ctx, world, "pherDangerTmp", PHER_CELLS);
    live.pher_home = array_pointer(ctx, world, "pherHome", PHER_CELLS * MAX_TRIBES);
    live.pher_home_tmp = array_pointer(ctx, world, "pherHomeTmp", PHER_CELLS * MAX_TRIBES);

    live.npc_alive = array_pointer(ctx, world, "npcAlive", MAX_NPCS);
    live.npc_tribe = array_pointer(ctx, world, "npcTribe", MAX_NPCS);
    live.npc_sick = array_pointer(ctx, world, "npcSick", MAX_NPCS);
    live.npc_state = array_pointer(ctx, world, "npcState", MAX_NPCS);
    live.npc_role = array_pointer(ctx, world, "npcRole", MAX_NPCS);
    live.npc_facing = array_pointer(ctx, world, "npcFacing", MAX_NPCS);
    live.npc_anim = array_pointer(ctx, world, "npcAnim", MAX_NPCS);
    live.npc_flash = array_pointer(ctx, world, "npcFlash", MAX_NPCS);
    live.npc_hp = array_pointer(ctx, world, "npcHp", MAX_NPCS);
    live.npc_hunger = array_pointer(ctx, world, "npcHunger", MAX_NPCS);
    live.npc_wood = array_pointer(ctx, world, "npcWood", MAX_NPCS);
    live.npc_food = array_pointer(ctx, world, "npcFood", MAX_NPCS);
    live.npc_cooldown = array_pointer(ctx, world, "npcCooldown", MAX_NPCS);
    live.npc_step_timer = array_pointer(ctx, world, "npcStepTimer", MAX_NPCS);
    live.npc_energy = array_pointer(ctx, world, "npcEnergy", MAX_NPCS);
    live.npc_vx = (int8_t *)array_pointer(ctx, world, "npcVx", MAX_NPCS);
    live.npc_vy = (int8_t *)array_pointer(ctx, world, "npcVy", MAX_NPCS);
    live.npc_x = (int16_t *)array_pointer(ctx, world, "npcX", MAX_NPCS * 2);
    live.npc_y = (int16_t *)array_pointer(ctx, world, "npcY", MAX_NPCS * 2);
    live.npc_next_in_tile = (int16_t *)array_pointer(ctx, world, "npcNextInTile", MAX_NPCS * 2);
    live.npc_genes = (uint16_t *)array_pointer(ctx, world, "npcGenes", MAX_NPCS * 2);
    live.npc_age = (uint16_t *)array_pointer(ctx, world, "npcAge", MAX_NPCS * 2);

    live.building_hp = array_pointer(ctx, world, "buildingHp", GRID_CELLS);
    live.anim_alive = array_pointer(ctx, world, "animAlive", MAX_ANIMALS);
    live.anim_species = array_pointer(ctx, world, "animSpecies", MAX_ANIMALS);
    live.anim_tribe = array_pointer(ctx, world, "animTribe", MAX_ANIMALS);
    live.anim_x = (int16_t *)array_pointer(ctx, world, "animX", MAX_ANIMALS * 2);
    live.anim_y = (int16_t *)array_pointer(ctx, world, "animY", MAX_ANIMALS * 2);
    live.anim_vx = (int8_t *)array_pointer(ctx, world, "animVx", MAX_ANIMALS);
    live.anim_vy = (int8_t *)array_pointer(ctx, world, "animVy", MAX_ANIMALS);
    live.anim_facing = array_pointer(ctx, world, "animFacing", MAX_ANIMALS);
    live.anim_phase = array_pointer(ctx, world, "animPhase", MAX_ANIMALS);
    live.anim_flash = array_pointer(ctx, world, "animFlash", MAX_ANIMALS);
    live.anim_sick = array_pointer(ctx, world, "animSick", MAX_ANIMALS);
    live.anim_hp = array_pointer(ctx, world, "animHp", MAX_ANIMALS);
    live.anim_timer = array_pointer(ctx, world, "animTimer", MAX_ANIMALS);
    live.anim_hunger = array_pointer(ctx, world, "animHunger", MAX_ANIMALS);
    live.anim_age = (uint16_t *)array_pointer(ctx, world, "animAge", MAX_ANIMALS * 2);

    live.boat_alive = array_pointer(ctx, world, "boatAlive", MAX_BOATS);
    live.boat_tribe = array_pointer(ctx, world, "boatTribe", MAX_BOATS);
    live.boat_x = (int16_t *)array_pointer(ctx, world, "boatX", MAX_BOATS * 2);
    live.boat_y = (int16_t *)array_pointer(ctx, world, "boatY", MAX_BOATS * 2);
    live.boat_vx = (int8_t *)array_pointer(ctx, world, "boatVx", MAX_BOATS);
    live.boat_vy = (int8_t *)array_pointer(ctx, world, "boatVy", MAX_BOATS);
    live.boat_facing = array_pointer(ctx, world, "boatFacing", MAX_BOATS);
    live.boat_fish_cargo = array_pointer(ctx, world, "boatFishCargo", MAX_BOATS);
    live.boat_timer = array_pointer(ctx, world, "boatTimer", MAX_BOATS);
    live.boat_voyage_ticks = (uint16_t *)array_pointer(ctx, world, "boatVoyageTicks", MAX_BOATS * 2);
    live.boat_crew_genes = (uint16_t *)array_pointer(ctx, world, "boatCrewGenes", MAX_BOATS * 2);

    live.part_x = (int16_t *)array_pointer(ctx, world, "partX", MAX_PARTICLES * 2);
    live.part_y = (int16_t *)array_pointer(ctx, world, "partY", MAX_PARTICLES * 2);
    live.part_vx = (int8_t *)array_pointer(ctx, world, "partVx", MAX_PARTICLES);
    live.part_vy = (int8_t *)array_pointer(ctx, world, "partVy", MAX_PARTICLES);
    live.part_life = array_pointer(ctx, world, "partLife", MAX_PARTICLES);
    live.part_color = array_pointer(ctx, world, "partColor", MAX_PARTICLES);

    live.diplomacy = array_pointer(ctx, world, "diplomacy", (MAX_TRIBES + 1) * (MAX_TRIBES + 1));
    live.lang_affinity = array_pointer(ctx, world, "langAffinity", (MAX_TRIBES + 1) * (MAX_TRIBES + 1));
    live.tribe_active = array_pointer(ctx, world, "tribeActive", MAX_TRIBES + 1);
    live.tribe_trait = array_pointer(ctx, world, "tribeTrait", MAX_TRIBES + 1);
    live.tribe_cap_x = array_pointer(ctx, world, "tribeCapitalX", MAX_TRIBES + 1);
    live.tribe_cap_y = array_pointer(ctx, world, "tribeCapitalY", MAX_TRIBES + 1);
    live.tribe_tree_attitude = (int8_t *)array_pointer(ctx, world, "tribeTreeAttitude", MAX_TRIBES + 1);
    live.tribe_king_id = (int16_t *)array_pointer(ctx, world, "tribeKingId", 2 * (MAX_TRIBES + 1));
    live.tribe_food_stock = (int32_t *)array_pointer(ctx, world, "tribeFoodStock", 4 * (MAX_TRIBES + 1));
    live.tribe_wood_stock = (int32_t *)array_pointer(ctx, world, "tribeWoodStock", 4 * (MAX_TRIBES + 1));
    live.tribe_births = (int32_t *)array_pointer(ctx, world, "tribeBirths", 4 * (MAX_TRIBES + 1));
    live.tribe_deaths = (int32_t *)array_pointer(ctx, world, "tribeDeaths", 4 * (MAX_TRIBES + 1));
    live.tribe_skirmishes = (int32_t *)array_pointer(ctx, world, "tribeSkirmishes", 4 * (MAX_TRIBES + 1));
    live.tribe_raids = (int32_t *)array_pointer(ctx, world, "tribeRaids", 4 * (MAX_TRIBES + 1));
    live.tribe_pop = (int16_t *)array_pointer(ctx, world, "tribePop", 2 * (MAX_TRIBES + 1));
    live.tribe_housing_cap = (int16_t *)array_pointer(ctx, world, "tribeHousingCap", 2 * (MAX_TRIBES + 1));
    live.tribe_boats = (int16_t *)array_pointer(ctx, world, "tribeBoats", 2 * (MAX_TRIBES + 1));
    live.tribe_dogs = (int16_t *)array_pointer(ctx, world, "tribeDogs", 2 * (MAX_TRIBES + 1));
    live.tribe_sick = (int16_t *)array_pointer(ctx, world, "tribeSick", 2 * (MAX_TRIBES + 1));
    live.tribe_resting = (int16_t *)array_pointer(ctx, world, "tribeResting", 2 * (MAX_TRIBES + 1));
    live.territory_counts = (int16_t *)array_pointer(ctx, world, "tribeTerritoryCount", 2 * (MAX_TRIBES + 1));

    const char *b_names[BUILDING_SHRINE + 1] = {
        [BUILDING_TOTEM] = "tribeTotems", [BUILDING_HOUSE] = "tribeHouses", [BUILDING_HALL] = "tribeHalls",
        [BUILDING_CASTLE] = "tribeCastles", [BUILDING_MOAT] = "tribeMoats", [BUILDING_ARENA] = "tribeArenas",
        [BUILDING_THEATER] = "tribeTheaters", [BUILDING_HOSPITAL] = "tribeHospitals", [BUILDING_LIBRARY] = "tribeLibraries",
        [BUILDING_COLOSSEUM] = "tribeColosseums", [BUILDING_SHRINE] = "tribeShrines", [BUILDING_FARM] = "tribeFarms",
        [BUILDING_DOCK] = "tribeDocks", [BUILDING_BRIDGE] = "tribeBridges", [BUILDING_PALISADE] = "tribeDefenses"
    };
    for (unsigned b = 0; b <= BUILDING_SHRINE; b++) {
        live.tribe_counts[b] = b_names[b] ? (int16_t *)array_pointer(ctx, world, b_names[b], 2 * (MAX_TRIBES + 1)) : NULL;
    }
    live.tribe_counts[BUILDING_TOWER] = live.tribe_counts[BUILDING_PALISADE];

    atoms.tick = JS_NewAtom(ctx, "tick");
    atoms.totalPop = JS_NewAtom(ctx, "totalPop");
    atoms.totalSickNpcs = JS_NewAtom(ctx, "totalSickNpcs");
    atoms.totalRestingNpcs = JS_NewAtom(ctx, "totalRestingNpcs");
    atoms.totalWorshippers = JS_NewAtom(ctx, "totalWorshippers");
    atoms.totalExploiters = JS_NewAtom(ctx, "totalExploiters");
    atoms.deerCount = JS_NewAtom(ctx, "deerCount");
    atoms.wolfCount = JS_NewAtom(ctx, "wolfCount");
    atoms.dogCount = JS_NewAtom(ctx, "dogCount");
    atoms.fishCount = JS_NewAtom(ctx, "fishCount");
    atoms.boatCount = JS_NewAtom(ctx, "boatCount");
    atoms.activeFires = JS_NewAtom(ctx, "activeFires");
    atoms.ecologicalCapacity = JS_NewAtom(ctx, "ecologicalCapacity");
    atoms.totalCreatures = JS_NewAtom(ctx, "totalCreatures");
    atoms.ecologicalLoadPct = JS_NewAtom(ctx, "ecologicalLoadPct");
    atoms.worldAtPeace = JS_NewAtom(ctx, "worldAtPeace");
    atoms.greatDroughtTimer = JS_NewAtom(ctx, "greatDroughtTimer");
    atoms.locustActive = JS_NewAtom(ctx, "locustActive");
    atoms.locustX = JS_NewAtom(ctx, "locustX");
    atoms.locustY = JS_NewAtom(ctx, "locustY");
    atoms.locustVx = JS_NewAtom(ctx, "locustVx");
    atoms.locustVy = JS_NewAtom(ctx, "locustVy");
    atoms.locustTimer = JS_NewAtom(ctx, "locustTimer");
    atoms.activeTribeCount = JS_NewAtom(ctx, "activeTribeCount");
    atoms.worldTreeStage = JS_NewAtom(ctx, "worldTreeStage");
    atoms.worldTreeVitality = JS_NewAtom(ctx, "worldTreeVitality");
    atoms.worldTreeWrath = JS_NewAtom(ctx, "worldTreeWrath");
    atoms.worldTreeAbsorbed = JS_NewAtom(ctx, "worldTreeAbsorbed");
    atoms.worldTreeOfferings = JS_NewAtom(ctx, "worldTreeOfferings");
    atoms.worldTreeExploits = JS_NewAtom(ctx, "worldTreeExploits");
    atoms.lastExploitTribe = JS_NewAtom(ctx, "lastExploitTribe");
    atoms.lastExploitTick = JS_NewAtom(ctx, "lastExploitTick");
    atoms.worldTreeX = JS_NewAtom(ctx, "worldTreeX");
    atoms.worldTreeY = JS_NewAtom(ctx, "worldTreeY");
    atoms.celestialEvent = JS_NewAtom(ctx, "celestialEvent");
    atoms.celestialTimer = JS_NewAtom(ctx, "celestialTimer");
    atoms.lightningFlash = JS_NewAtom(ctx, "lightningFlash");
    atoms.lightningZone = JS_NewAtom(ctx, "lightningZone");
    atoms.reproLock = JS_NewAtom(ctx, "reproLock");

    const char *total_names[BUILDING_SHRINE + 1] = {
        [BUILDING_CASTLE] = "totalCastles", [BUILDING_MOAT] = "totalMoats", [BUILDING_ARENA] = "totalArenas",
        [BUILDING_THEATER] = "totalTheaters", [BUILDING_HOSPITAL] = "totalHospitals", [BUILDING_LIBRARY] = "totalLibraries",
        [BUILDING_COLOSSEUM] = "totalColosseums", [BUILDING_SHRINE] = "totalShrines", [BUILDING_BRIDGE] = "totalBridges"
    };
    for (unsigned b = 0; b <= BUILDING_SHRINE; b++) {
        atoms.total_building[b] = total_names[b] ? JS_NewAtom(ctx, total_names[b]) : JS_ATOM_NULL;
    }

    part_cursor = field_str(ctx, world, "partCursor");
}

// --- Native 32-bit Galois LFSR (bit-exact with src/sim/lfsr.ts) ---
static inline uint32_t lfsr_next_u32_raw(void) {
    uint32_t s = lfsr_state;
    uint32_t lsb = s & 1u;
    s >>= 1;
    if (lsb) s ^= 0xD0000001u;
    lfsr_state = s;
    return s;
}

static inline uint32_t lfsr_next_mixed_raw(void) {
    uint32_t acc = lfsr_next_u32_raw() & 0xffu;
    acc = (acc << 8) | (lfsr_next_u32_raw() & 0xffu);
    acc = (acc << 8) | (lfsr_next_u32_raw() & 0xffu);
    acc = (acc << 8) | (lfsr_next_u32_raw() & 0xffu);
    return acc;
}

static JSValue lfsr_reset(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self;
    uint32_t seed = 0;
    if (argc >= 1) JS_ToUint32(ctx, &seed, argv[0]);
    lfsr_state = seed ? seed : 0x7A35B001u;
    return JS_UNDEFINED;
}

static JSValue lfsr_next_u32(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc; (void)argv;
    return JS_NewUint32(ctx, lfsr_next_u32_raw());
}

static JSValue lfsr_next_mixed(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self; (void)argc; (void)argv;
    return JS_NewUint32(ctx, lfsr_next_mixed_raw());
}

static JSValue lfsr_next_bits(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self;
    int32_t bits = 0;
    if (argc >= 1) JS_ToInt32(ctx, &bits, argv[0]);
    uint32_t mask = bits >= 32 ? 0xffffffffu : (bits <= 0 ? 0u : ((1u << bits) - 1u));
    return JS_NewUint32(ctx, lfsr_next_mixed_raw() & mask);
}

static JSValue lfsr_next_range(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self;
    int32_t max_excl = 0;
    if (argc >= 1) JS_ToInt32(ctx, &max_excl, argv[0]);
    if (max_excl <= 1) return JS_NewInt32(ctx, 0);
    return JS_NewUint32(ctx, lfsr_next_mixed_raw() % (uint32_t)max_excl);
}

// --- Native SimWorld hot loops (bit-exact with src/sim/world.ts) ---
static uint32_t compute_checksum_native(JSContext *ctx, JSValueConst world) {
    uint32_t h = 2166136261u;
    const uint8_t *terrain = live.terrain, *elev = live.elevation, *bldg = live.building;
    const uint8_t *amt = live.amount, *sp = live.species, *fire = live.fire;
    for (unsigned i = 0; i < GRID_CELLS; i++) {
        uint32_t v = (uint32_t)terrain[i] |
            ((uint32_t)elev[i] << 3) |
            ((uint32_t)bldg[i] << 6) |
            ((uint32_t)amt[i] << 11) |
            ((uint32_t)sp[i] << 15) |
            ((uint32_t)fire[i] << 17);
        h = (h ^ v) * 16777619u;
    }
    const uint8_t *alive = live.npc_alive;
    const int16_t *nx = live.npc_x, *ny = live.npc_y;
    const uint16_t *genes = live.npc_genes;
    for (unsigned id = 0; id < MAX_NPCS; id++) {
        if (alive[id] == 1) {
            uint32_t v = ((uint32_t)(uint16_t)nx[id] & 0xfffu) ^
                (((uint32_t)(uint16_t)ny[id] & 0xfffu) << 12) ^
                ((uint32_t)genes[id] << 4);
            h = (h ^ v) * 16777619u;
        }
    }
    const uint8_t *wg = live.weather, *wm = live.weather_moisture;
    for (unsigned w = 0; w < WEATHER_CELLS; w++) {
        h = (h ^ (uint32_t)wg[w] ^ ((uint32_t)wm[w] << 3)) * 16777619u;
    }
    uint32_t wt_v = field_atom(ctx, world, atoms.worldTreeVitality);
    uint32_t wt_s = field_atom(ctx, world, atoms.worldTreeStage);
    uint32_t wt_w = field_atom(ctx, world, atoms.worldTreeWrath);
    h = (h ^ (wt_v | (wt_s << 11) | (wt_w << 15))) * 16777619u;
    return h;
}

static JSValue js_compute_checksum(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)argc; (void)argv;
    return JS_NewUint32(ctx, compute_checksum_native(ctx, world));
}

static JSValue rebuild_tile_npc_index(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)ctx; (void)world; (void)argc; (void)argv;
    memset(live.tile_npc_head, 0xff, GRID_CELLS * sizeof(int16_t));
    const uint8_t *alive = live.npc_alive;
    const int16_t *nx = live.npc_x, *ny = live.npc_y;
    int16_t *head = live.tile_npc_head, *next = live.npc_next_in_tile;
    for (int id = 0; id < MAX_NPCS; id++) {
        if (alive[id] == 0) continue;
        int tx = nx[id] >> FP_SHIFT;
        int ty = ny[id] >> FP_SHIFT;
        int cell = ty * GRID_W + tx;
        next[id] = head[cell];
        head[cell] = (int16_t)id;
    }
    return JS_UNDEFINED;
}

static JSValue spawn_particle(JSContext *ctx, JSValueConst self, int argc, JSValueConst *argv) {
    (void)self;
    if (argc < 6) return JS_UNDEFINED;
    int32_t px, py, vx, vy, life, col;
    JS_ToInt32(ctx, &px, argv[0]);
    JS_ToInt32(ctx, &py, argv[1]);
    JS_ToInt32(ctx, &vx, argv[2]);
    JS_ToInt32(ctx, &vy, argv[3]);
    JS_ToInt32(ctx, &life, argv[4]);
    JS_ToInt32(ctx, &col, argv[5]);
    uint32_t i = part_cursor;
    part_cursor = (i + 1u) % MAX_PARTICLES;
    live.part_x[i] = (int16_t)px;
    live.part_y[i] = (int16_t)py;
    live.part_vx[i] = (int8_t)vx;
    live.part_vy[i] = (int8_t)vy;
    live.part_life[i] = (uint8_t)life;
    live.part_color[i] = (uint8_t)(col & 31);
    return JS_UNDEFINED;
}

static JSValue update_particles(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)argc; (void)argv;
    const int32_t max_x = GRID_W * 8 - 1;
    const int32_t max_y = GRID_H * 8 - 1;
    uint32_t tick = field_atom(ctx, world, atoms.tick);
    int move = (tick & 1u) == 0;
    uint8_t *life = live.part_life;
    int16_t *px = live.part_x, *py = live.part_y;
    const int8_t *vx = live.part_vx, *vy = live.part_vy;
    for (unsigned i = 0; i < MAX_PARTICLES; i++) {
        if (life[i] == 0) continue;
        life[i]--;
        if (move) {
            px[i] = (int16_t)clamp_i32((int32_t)px[i] + (int32_t)vx[i], 0, max_x);
            py[i] = (int16_t)clamp_i32((int32_t)py[i] + (int32_t)vy[i], 0, max_y);
        }
    }
    return JS_UNDEFINED;
}

static JSValue next_fire_cell(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)world;
    int32_t start = GRID_W + 1;
    if (argc >= 1) JS_ToInt32(ctx, &start, argv[0]);
    if (start < GRID_W + 1) start = GRID_W + 1;
    const int32_t limit = (GRID_H - 1) * GRID_W;
    if (start >= limit) return JS_NewInt32(ctx, -1);
    const uint8_t *fire = live.fire;
    int32_t y = start / GRID_W;
    int32_t x = start - y * GRID_W;
    if (x == 0) { x = 1; start++; }
    else if (x == GRID_W - 1) { x = 1; start += 2; }
    for (int32_t i = start; i < limit; ) {
        if (fire[i] != 0) return JS_NewInt32(ctx, i);
        x++; i++;
        if (x == GRID_W - 1) { x = 1; i += 2; }
    }
    return JS_NewInt32(ctx, -1);
}

static JSValue next_active_building_cell(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)world;
    int32_t start = GRID_W + 1;
    if (argc >= 1) JS_ToInt32(ctx, &start, argv[0]);
    if (start < GRID_W + 1) start = GRID_W + 1;
    const int32_t limit = (GRID_H - 1) * GRID_W;
    if (start >= limit) return JS_NewInt32(ctx, -1);
    const uint8_t *bldg = live.building;
    int32_t y = start / GRID_W;
    int32_t x = start - y * GRID_W;
    if (x == 0) { x = 1; start++; }
    else if (x == GRID_W - 1) { x = 1; start += 2; }
    for (int32_t i = start; i < limit; ) {
        uint8_t b = bldg[i];
        if (b != BUILDING_NONE && b != BUILDING_ROAD && b != BUILDING_BRIDGE) return JS_NewInt32(ctx, i);
        x++; i++;
        if (x == GRID_W - 1) { x = 1; i += 2; }
    }
    return JS_NewInt32(ctx, -1);
}

static JSValue next_alive_npc(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)world;
    int32_t start = 0;
    if (argc >= 1) JS_ToInt32(ctx, &start, argv[0]);
    if (start < 0) start = 0;
    const uint8_t *alive = live.npc_alive;
    for (int32_t id = start; id < MAX_NPCS; id++) {
        if (alive[id] != 0) return JS_NewInt32(ctx, id);
    }
    return JS_NewInt32(ctx, -1);
}

static JSValue next_alive_animal(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)world;
    int32_t start = 0;
    if (argc >= 1) JS_ToInt32(ctx, &start, argv[0]);
    if (start < 0) start = 0;
    const uint8_t *alive = live.anim_alive;
    for (int32_t id = start; id < MAX_ANIMALS; id++) {
        if (alive[id] != 0) return JS_NewInt32(ctx, id);
    }
    return JS_NewInt32(ctx, -1);
}

static JSValue next_alive_boat(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)world;
    int32_t start = 0;
    if (argc >= 1) JS_ToInt32(ctx, &start, argv[0]);
    if (start < 0) start = 0;
    const uint8_t *alive = live.boat_alive;
    for (int32_t id = start; id < MAX_BOATS; id++) {
        if (alive[id] != 0) return JS_NewInt32(ctx, id);
    }
    return JS_NewInt32(ctx, -1);
}

static JSValue find_nearby_other_tribe_npc(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)world;
    if (argc < 3) return JS_NewInt32(ctx, -1);
    int32_t tx, ty, tribe;
    JS_ToInt32(ctx, &tx, argv[0]);
    JS_ToInt32(ctx, &ty, argv[1]);
    JS_ToInt32(ctx, &tribe, argv[2]);
    int32_t y0 = ty > 0 ? ty - 1 : 0;
    int32_t y1 = ty + 1 < GRID_H ? ty + 1 : GRID_H - 1;
    int32_t x0 = tx > 0 ? tx - 1 : 0;
    int32_t x1 = tx + 1 < GRID_W ? tx + 1 : GRID_W - 1;
    const int16_t *head = live.tile_npc_head;
    const int16_t *next = live.npc_next_in_tile;
    const uint8_t *alive = live.npc_alive;
    const uint8_t *ntribe = live.npc_tribe;
    for (int32_t ny = y0; ny <= y1; ny++) {
        int32_t row = ny * GRID_W;
        for (int32_t nx = x0; nx <= x1; nx++) {
            int32_t nid = head[row + nx];
            while (nid != -1) {
                if (alive[nid] == 1 && ntribe[nid] != tribe) {
                    return JS_NewInt32(ctx, nid);
                }
                nid = next[nid];
            }
        }
    }
    return JS_NewInt32(ctx, -1);
}

static JSValue get_diplomacy(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)world;
    if (argc < 2) return JS_NewInt32(ctx, 0);
    int32_t a, b;
    JS_ToInt32(ctx, &a, argv[0]);
    JS_ToInt32(ctx, &b, argv[1]);
    if (a == 0 || b == 0 || a == b) return JS_NewInt32(ctx, 0);
    return JS_NewInt32(ctx, live.diplomacy[a * (MAX_TRIBES + 1) + b]);
}

static JSValue has_any_rival(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    if (argc < 1) return JS_NewBool(ctx, 0);
    int32_t tribe;
    JS_ToInt32(ctx, &tribe, argv[0]);
    uint32_t active = field_atom(ctx, world, atoms.activeTribeCount);
    const uint8_t *dip = live.diplomacy;
    int32_t base = tribe * (MAX_TRIBES + 1);
    for (int32_t o = 1; o <= (int32_t)active; o++) {
        if (o != tribe && dip[base + o] == DIPLOMACY_RIVAL) {
            return JS_NewBool(ctx, 1);
        }
    }
    return JS_NewBool(ctx, 0);
}

static inline uint32_t lfsr_next_bits_raw(int bits) {
    uint32_t mask = bits >= 32 ? 0xffffffffu : (bits <= 0 ? 0u : ((1u << bits) - 1u));
    return lfsr_next_mixed_raw() & mask;
}
static inline uint32_t lfsr_next_range_raw(int max_excl) {
    if (max_excl <= 1) return 0u;
    return lfsr_next_mixed_raw() % (uint32_t)max_excl;
}
static inline void spawn_particle_raw(int32_t px, int32_t py, int32_t vx, int32_t vy, int32_t life, int32_t col) {
    uint32_t i = part_cursor;
    part_cursor = (i + 1u) % MAX_PARTICLES;
    live.part_x[i] = (int16_t)px;
    live.part_y[i] = (int16_t)py;
    live.part_vx[i] = (int8_t)vx;
    live.part_vy[i] = (int8_t)vy;
    live.part_life[i] = (uint8_t)life;
    live.part_color[i] = (uint8_t)(col & 31);
}
static const int8_t DX4[4] = {1, -1, 0, 0};
static const int8_t DY4[4] = {0, 0, 1, -1};
static const int WT_AURA[5] = {12, 20, 30, 44, 62};
static inline unsigned wt_stage_for(int32_t vit) {
    if (vit >= 880) return 4;
    if (vit >= 640) return 3;
    if (vit >= 380) return 2;
    if (vit >= 180) return 1;
    return 0;
}
static inline unsigned local_weather_c(int tx, int ty) {
    int wx = tx / 20; if (wx >= WEATHER_W) wx = WEATHER_W - 1;
    int wy = ty / 18; if (wy >= 4) wy = 4;
    return live.weather[wy * WEATHER_W + wx];
}
static inline int is_walkable_c(unsigned cell) {
    unsigned b = live.building[cell];
    if (b == BUILDING_BRIDGE || b == BUILDING_DOCK) return 1;
    unsigned t = live.terrain[cell];
    return t == 2 || t == 3 || t == 4;
}
static inline int is_water_c(unsigned t) { return t == 0 || t == 1; }
static inline int is_flammable_c(unsigned cell) {
    unsigned b = live.building[cell];
    if (b == BUILDING_HOUSE || b == BUILDING_FARM || b == BUILDING_PALISADE ||
        b == BUILDING_TOWER || b == BUILDING_DOCK || b == BUILDING_HALL) return 1;
    if (b == BUILDING_CASTLE || b == BUILDING_MOAT || b == BUILDING_ARENA ||
        b == BUILDING_THEATER || b == BUILDING_HOSPITAL || b == BUILDING_LIBRARY ||
        b == BUILDING_COLOSSEUM || b == BUILDING_TOTEM || b == BUILDING_ROAD || b == BUILDING_BRIDGE) return 0;
    return live.resource[cell] == RESOURCE_TREE && live.amount[cell] > 0;
}
static void announce_wt_stage_change_c(int32_t wtx, int32_t wty, int prev_stage, int next_stage) {
    if (next_stage > prev_stage) {
        for (int k = 0; k < 6; k++) {
            int32_t px = wtx * 8 + (int32_t)lfsr_next_range_raw(17) - 4;
            int32_t py = wty * 8 - 6 + (int32_t)lfsr_next_range_raw(10);
            int32_t vx = lfsr_next_bits_raw(1) ? 1 : -1;
            int32_t col = (k & 1) == 0 ? 22 : 14;
            spawn_particle_raw(px, py, vx, -1, 14, col);
        }
    }
}
static void absorb_life_c(JSContext *ctx, JSValueConst world, int tx, int ty, int amount, int is_human) {
    int32_t wtx = i32_atom(ctx, world, atoms.worldTreeX);
    int32_t wty = i32_atom(ctx, world, atoms.worldTreeY);
    if (wtx <= 0 || wty <= 0 || amount <= 0) return;
    unsigned st = field_atom(ctx, world, atoms.worldTreeStage);
    int aura = WT_AURA[st < 5 ? st : 4] + 10;
    int dx = wtx - tx, dy = wty - ty;
    if ((dx < 0 ? -dx : dx) > aura || (dy < 0 ? -dy : dy) > aura) return;
    int32_t vit = clamp_i32(i32_atom(ctx, world, atoms.worldTreeVitality) + amount, 0, 1000);
    int next_st = (int)wt_stage_for(vit);
    set_i32_atom(ctx, world, atoms.worldTreeVitality, vit);
    set_i32_atom(ctx, world, atoms.worldTreeAbsorbed, i32_atom(ctx, world, atoms.worldTreeAbsorbed) + amount);
    set_i32_atom(ctx, world, atoms.worldTreeStage, (int32_t)next_st);
    int vx = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    int vy = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
    spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, vx, vy, 12, is_human ? 22 : 14);
    spawn_particle_raw(wtx * 8 + 4, wty * 8 - 4, 0, -1, 8, 29);
    if (next_st > (int)st) {
        announce_wt_stage_change_c(wtx, wty, (int)st, next_st);
    }
}
static int spawn_animal_c(unsigned species, unsigned tribe, int32_t fx, int32_t fy, int is_newborn) {
    for (int id = 0; id < MAX_ANIMALS; id++) {
        if (live.anim_alive[id] == 0) {
            live.anim_alive[id] = 1;
            live.anim_species[id] = (uint8_t)species;
            live.anim_tribe[id] = (uint8_t)tribe;
            live.anim_x[id] = (int16_t)clamp_i32(fx, 16, 2559 - 16);
            live.anim_y[id] = (int16_t)clamp_i32(fy, 16, 1439 - 16);
            live.anim_vx[id] = 0;
            live.anim_vy[id] = 0;
            live.anim_facing[id] = (uint8_t)lfsr_next_bits_raw(1);
            live.anim_phase[id] = (uint8_t)lfsr_next_bits_raw(4);
            live.anim_hp[id] = (uint8_t)(species == ANIMAL_WOLF ? 65 : (species == ANIMAL_DOG ? 80 : 40));
            live.anim_timer[id] = (uint8_t)lfsr_next_bits_raw(4);
            live.anim_flash[id] = 0;
            live.anim_age[id] = (uint16_t)(is_newborn ? 0 : 120 + lfsr_next_range_raw(320));
            live.anim_hunger[id] = (uint8_t)(30 + lfsr_next_bits_raw(5));
            live.anim_sick[id] = 0;
            return id;
        }
    }
    return -1;
}

static JSValue update_tile_fires_c(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)ctx; (void)world; (void)argc; (void)argv;
    const int limit = (GRID_H - 1) * GRID_W;
    for (int i = GRID_W + 1; i < limit; ) {
        int y = i / GRID_W, x = i - y * GRID_W;
        if (x == 0) { x = 1; i++; }
        else if (x == GRID_W - 1) { x = 1; i += 2; continue; }
        unsigned f = live.fire[i];
        if (f != 0) {
            unsigned lw = local_weather_c(x, y);
            if (lfsr_next_bits_raw(1) == 0) {
                int32_t px = x * 8 + 2 + (int32_t)lfsr_next_bits_raw(2);
                int32_t vx = lfsr_next_bits_raw(1) ? 1 : -1;
                int32_t life = 6 + (int32_t)lfsr_next_bits_raw(2);
                int32_t col = lfsr_next_bits_raw(1) ? 26 : 19;
                spawn_particle_raw(px, y * 8 + 2, vx, -1, life, col);
            }
            if (lw == 2 || lw == 3) {
                live.fire[i] = (uint8_t)(f > 3 ? f - 3 : 0);
            } else {
                unsigned smask = (lw == WEATHER_DROUGHT) ? 3u : 7u;
                if (f >= 3 && (lfsr_next_bits_raw(3) & smask) == 0) {
                    unsigned d = lfsr_next_bits_raw(2);
                    int ni = (y + DY4[d]) * GRID_W + (x + DX4[d]);
                    if (live.fire[ni] == 0 && is_flammable_c((unsigned)ni)) live.fire[ni] = 4;
                }
                unsigned b = live.building[i];
                if (b != BUILDING_NONE && b != BUILDING_CASTLE && b != BUILDING_TOTEM) {
                    unsigned dmg = (b == BUILDING_HALL) ? 18u : 30u;
                    if (live.building_hp[i] <= dmg) {
                        live.building[i] = BUILDING_NONE;
                        live.owner[i] = 0;
                        live.farm[i] = 0;
                        live.building_hp[i] = 0;
                        live.fire[i] = 1;
                    } else live.building_hp[i] = (uint8_t)(live.building_hp[i] - dmg);
                } else if (live.resource[i] == RESOURCE_TREE) {
                    if (live.amount[i] <= 3) {
                        uint32_t old_a = live.amount[i];
                        live.resource[i] = 4;
                        live.amount[i] = 0;
                        live.tree_age[i] = 0;
                        if (old_a < STUMP_BIO_VAL) {
                            uint32_t need = STUMP_BIO_VAL - old_a;
                            if (g_bio_pool >= need) g_bio_pool -= need;
                            else g_bio_init += (need - g_bio_pool), g_bio_pool = 0;
                        } else if (old_a > STUMP_BIO_VAL) {
                            g_bio_pool += (old_a - STUMP_BIO_VAL);
                        }
                        if (live.terrain[i] == TERRAIN_GRASS && lfsr_next_bits_raw(1) == 0)
                            live.terrain[i] = TERRAIN_FERTILE;
                        live.fire[i] = 1;
                    } else { live.amount[i] -= 3; g_bio_pool += 3u; }
                }
                if (lfsr_next_bits_raw(1) == 0) live.fire[i] = (uint8_t)(f > 0 ? f - 1 : 0);
            }
        }
        i++;
    }
    return JS_UNDEFINED;
}

static JSValue update_resource_regrowth_c(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)argc; (void)argv;
    int32_t eco_load = i32_atom(ctx, world, atoms.ecologicalLoadPct);
    int samples = eco_load > 110 ? 45 : (eco_load > 95 ? 58 : 70);
    for (int s = 0; s < samples; s++) {
        int x = 1 + (int)lfsr_next_range_raw(GRID_W - 2);
        int y = 1 + (int)lfsr_next_range_raw(GRID_H - 2);
        unsigned i = (unsigned)(y * GRID_W + x);
        unsigned lw = local_weather_c(x, y);
        if (lw == WEATHER_DROUGHT && lfsr_next_bits_raw(1) == 0) continue;
        unsigned t = live.terrain[i], rt = live.resource[i], b = live.building[i];
        if (rt == RESOURCE_WORLD_TREE) {
            if (lfsr_next_bits_raw(1) == 0) {
                int32_t px = x * 8 + (int32_t)lfsr_next_range_raw(13) - 2;
                int32_t py = y * 8 - 8 + (int32_t)lfsr_next_range_raw(8);
                int32_t vx = lfsr_next_bits_raw(1) ? 1 : -1;
                int32_t col = lfsr_next_bits_raw(1) == 0 ? 22 : 14;
                spawn_particle_raw(px, py, vx, 1, 10, col);
            }
        } else if (rt == 4) {
            /* V22: Stumps decay deterministically via tree_age timer and return organic matter to g_bio_pool */
            unsigned da = (unsigned)live.tree_age[i] + 180u;
            live.tree_age[i] = (uint16_t)(da > 60000u ? 60000u : da);
            if (live.tree_age[i] >= 540u) {
                /* Stump naturally decomposes back into soil nutrient pool */
                live.resource[i] = 0;
                live.amount[i] = 0;
                live.tree_age[i] = 0;
                g_bio_pool += STUMP_BIO_VAL;
                g_bio_stumps_decayed++;
            } else if (b == BUILDING_NONE && lfsr_next_bits_raw(4) == 0 && g_bio_pool >= STUMP_BIO_VAL) {
                /* Rare stump sprout using conserved biomass */
                live.resource[i] = RESOURCE_TREE;
                live.amount[i] = 2;
                live.tree_age[i] = 0;
                g_bio_pool += (STUMP_BIO_VAL - 2u);
                if (lfsr_next_bits_raw(3) == 0) live.species[i] = (uint8_t)lfsr_next_bits_raw(2);
            }
        } else if (rt == RESOURCE_BERRY) {
            unsigned boost = (lw == 2 || lw == 3) ? 3u : 2u;
            if (live.amount[i] < 15) live.amount[i] = (uint8_t)min_u(15, live.amount[i] + boost);
        } else if (rt == RESOURCE_TREE) {
            unsigned na = live.tree_age[i] + 45u;
            live.tree_age[i] = (uint16_t)(na > 60000u ? 60000u : na);
            if (live.tree_age[i] >= 1750 && lfsr_next_bits_raw(2) == 0) {
                unsigned sp = live.species[i];
                int32_t lc = sp == 3 ? 30 : (sp == 2 ? 26 : 22);
                spawn_particle_raw(x * 8 + 4, y * 8 - 2, 1, 1, 7, lc);
            }
            if (live.tree_age[i] >= 2200 && lfsr_next_bits_raw(2) == 0) {
                uint32_t old_a = live.amount[i];
                live.resource[i] = 4; live.amount[i] = 0; live.tree_age[i] = 0;
                if (old_a >= STUMP_BIO_VAL) g_bio_pool += (old_a - STUMP_BIO_VAL);
                else {
                    uint32_t need = STUMP_BIO_VAL - old_a;
                    if (g_bio_pool >= need) g_bio_pool -= need;
                    else g_bio_init += (need - g_bio_pool), g_bio_pool = 0;
                }
                absorb_life_c(ctx, world, x, y, 6, 0);
                if (t == TERRAIN_GRASS && lfsr_next_bits_raw(2) == 0) live.terrain[i] = TERRAIN_FERTILE;
            } else if (live.amount[i] < 14 && g_bio_pool > 0u) {
                live.amount[i]++;
                g_bio_pool--;
            }
        } else if (rt == 0 && b == BUILDING_NONE && (t == TERRAIN_GRASS || t == TERRAIN_FERTILE)) {
            unsigned dir = lfsr_next_bits_raw(2);
            unsigned ni = (unsigned)((y + DY4[dir]) * GRID_W + (x + DX4[dir]));
            unsigned nrt = live.resource[ni];
            int tc = (lw == 1 || lw == 2) ? 2 : 3;
            if ((nrt == RESOURCE_TREE || nrt == RESOURCE_WORLD_TREE) && lfsr_next_bits_raw(tc) == 0 && g_bio_pool >= 3u) {
                /* V14: Suppress tree regrowth within 3 tiles of non-road buildings & 1 tile of roads */
                int near_b = 0;
                for (int bdy = -3; bdy <= 3 && !near_b; bdy++) {
                    int yy = y + bdy; if (yy < 0 || yy >= GRID_H) continue;
                    for (int bdx = -3; bdx <= 3; bdx++) {
                        int xx = x + bdx; if (xx < 0 || xx >= GRID_W) continue;
                        uint8_t nb = live.building[yy * GRID_W + xx];
                        if (nb != BUILDING_NONE && nb != BUILDING_ROAD) { near_b = 1; break; }
                        if (nb == BUILDING_ROAD && bdx >= -1 && bdx <= 1 && bdy >= -1 && bdy <= 1) { near_b = 1; break; }
                    }
                }
                if (!near_b) {
                    live.resource[i] = RESOURCE_TREE; live.amount[i] = 3; live.tree_age[i] = 0;
                    g_bio_pool -= 3u;
                }
                if (nrt == RESOURCE_WORLD_TREE) live.species[i] = (uint8_t)(lfsr_next_bits_raw(1) == 0 ? 3 : 0);
                else live.species[i] = (uint8_t)(lfsr_next_bits_raw(4) == 0 ? lfsr_next_bits_raw(2) : live.species[ni]);
            } else if (nrt == RESOURCE_BERRY && lfsr_next_bits_raw(4) == 0) {
                live.resource[i] = RESOURCE_BERRY; live.amount[i] = 5;
            }
        }
    }
    int32_t eco_cap = i32_atom(ctx, world, atoms.ecologicalCapacity);
    int32_t total_c = i32_atom(ctx, world, atoms.totalCreatures);
    int32_t deer = i32_atom(ctx, world, atoms.deerCount);
    int32_t wolves = i32_atom(ctx, world, atoms.wolfCount);
    int32_t fish = i32_atom(ctx, world, atoms.fishCount);
    int eco_room = total_c < eco_cap;
    int32_t nat_deer = (eco_cap >> 4) > 20 ? (eco_cap >> 4) : 20;
    int32_t nat_fish = (eco_cap >> 4) > 18 ? (eco_cap >> 4) : 18;
    if (eco_room && deer < nat_deer && lfsr_next_bits_raw(1) == 0) {
        int rx = 4 + (int)lfsr_next_range_raw(GRID_W - 8);
        int ry = 4 + (int)lfsr_next_range_raw(GRID_H - 8);
        unsigned ci = (unsigned)(ry * GRID_W + rx);
        if (live.terrain[ci] == TERRAIN_GRASS || live.terrain[ci] == TERRAIN_FERTILE)
            spawn_animal_c(ANIMAL_DEER, 0, rx * 16 + 8, ry * 16 + 8, 0);
    }
    if (eco_room && wolves * 3 < deer && deer >= 14 && lfsr_next_bits_raw(2) == 0) {
        int rx = 4 + (int)lfsr_next_range_raw(GRID_W - 8);
        int ry = 4 + (int)lfsr_next_range_raw(GRID_H - 8);
        unsigned ci = (unsigned)(ry * GRID_W + rx);
        if (live.resource[ci] == RESOURCE_TREE && live.territory[ci] == 0)
            spawn_animal_c(ANIMAL_WOLF, 0, rx * 16 + 8, ry * 16 + 8, 0);
    }
    if (eco_room && fish < nat_fish && lfsr_next_bits_raw(1) == 0) {
        int rx = 2 + (int)lfsr_next_range_raw(GRID_W - 4);
        int ry = 2 + (int)lfsr_next_range_raw(GRID_H - 4);
        if (live.terrain[ry * GRID_W + rx] == TERRAIN_SHALLOW_WATER)
            spawn_animal_c(ANIMAL_FISH, 0, rx * 16 + 8, ry * 16 + 8, 0);
    }
    return JS_UNDEFINED;
}

static JSValue update_animals_c(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)argc; (void)argv;
    uint32_t tick = field_atom(ctx, world, atoms.tick);
    int do_bio = (tick & 7u) == 0u;
    int32_t eco_load = do_bio ? i32_atom(ctx, world, atoms.ecologicalLoadPct) : 0;
    int32_t eco_cap = do_bio ? i32_atom(ctx, world, atoms.ecologicalCapacity) : 0;
    int32_t total_c = do_bio ? i32_atom(ctx, world, atoms.totalCreatures) : 0;
    int32_t deer = do_bio ? i32_atom(ctx, world, atoms.deerCount) : 0;
    int32_t wolves = do_bio ? i32_atom(ctx, world, atoms.wolfCount) : 0;
    for (int aid = 0; aid < MAX_ANIMALS; aid++) {
        if (live.anim_alive[aid] == 0) continue;
        if (live.anim_flash[aid] > 0) live.anim_flash[aid]--;
        unsigned sp = live.anim_species[aid];
        unsigned tribe = live.anim_tribe[aid];
        int tx = live.anim_x[aid] >> FP_SHIFT;
        int ty = live.anim_y[aid] >> FP_SHIFT;
        unsigned cell = (unsigned)(ty * GRID_W + tx);
        if (do_bio) {
            live.anim_age[aid]++;
            if (live.anim_age[aid] >= 1250 && lfsr_next_bits_raw(4) == 0) {
                live.anim_alive[aid] = 0;
                absorb_life_c(ctx, world, tx, ty, 7, 0);
                continue;
            }
            if (live.anim_hunger[aid] < 255) live.anim_hunger[aid]++;
            if (sp == ANIMAL_DEER) {
                unsigned t = live.terrain[cell];
                if (t == TERRAIN_GRASS || t == TERRAIN_FERTILE)
                    live.anim_hunger[aid] = (uint8_t)(live.anim_hunger[aid] > 6 ? live.anim_hunger[aid] - 6 : 0);
            } else if (sp == ANIMAL_DOG && tribe >= 1 && live.territory[cell] == tribe) {
                live.anim_hunger[aid] = (uint8_t)(live.anim_hunger[aid] > 8 ? live.anim_hunger[aid] - 8 : 0);
            } else if (sp == ANIMAL_FISH) live.anim_hunger[aid] = 20;
            if (live.anim_hunger[aid] >= 245) {
                if (live.anim_hp[aid] <= 3) {
                    live.anim_alive[aid] = 0;
                    absorb_life_c(ctx, world, tx, ty, 6, 0);
                    continue;
                }
                live.anim_hp[aid] -= 3;
            }
            if (live.anim_sick[aid] > 0) {
                if (lfsr_next_bits_raw(3) == 0) {
                    if (live.anim_hp[aid] <= 2) {
                        live.anim_alive[aid] = 0;
                        absorb_life_c(ctx, world, tx, ty, 6, 0);
                        continue;
                    }
                    live.anim_hp[aid] -= 2;
                }
                live.anim_sick[aid]--;
            } else if (sp != ANIMAL_FISH && lfsr_next_range_raw(1800) == 0) {
                live.anim_sick[aid] = (uint8_t)(45 + lfsr_next_bits_raw(5));
            }
            if (live.anim_age[aid] >= 120 && live.anim_hunger[aid] < 95 && live.anim_sick[aid] == 0 &&
                eco_load < 115 && lfsr_next_range_raw(eco_load > 90 ? 420 : 250) == 0) {
                if (sp == ANIMAL_DEER && total_c < eco_cap)
                    spawn_animal_c(ANIMAL_DEER, 0, live.anim_x[aid], live.anim_y[aid], 1);
                else if (sp == ANIMAL_WOLF && wolves * 3 < deer)
                    spawn_animal_c(ANIMAL_WOLF, 0, live.anim_x[aid], live.anim_y[aid], 1);
                else if (sp == ANIMAL_DOG && tribe >= 1 && tribe <= MAX_TRIBES && live.tribe_dogs[tribe] < 5)
                    spawn_animal_c(ANIMAL_DOG, tribe, live.anim_x[aid], live.anim_y[aid], 1);
            }
        }
        if (live.anim_timer[aid] > 0) {
            live.anim_timer[aid]--;
        } else {
            live.anim_timer[aid] = (uint8_t)(sp == ANIMAL_FISH ? 12 + lfsr_next_bits_raw(4) : 8 + lfsr_next_bits_raw(3));
            int best_dir = (int)lfsr_next_bits_raw(2);
            int best_score = -9999;
            for (int d = 0; d < 4; d++) {
                int nx = tx + DX4[d], ny = ty + DY4[d];
                if (nx <= 1 || nx >= GRID_W - 2 || ny <= 1 || ny >= GRID_H - 2) continue;
                unsigned ni = (unsigned)(ny * GRID_W + nx);
                unsigned nt = live.terrain[ni];
                if (sp == ANIMAL_FISH) {
                    if (!is_water_c(nt)) continue;
                    int score = (int)lfsr_next_bits_raw(4);
                    if (nt == TERRAIN_SHALLOW_WATER) score += 20;
                    if (score > best_score) { best_score = score; best_dir = d; }
                } else {
                    if (!is_walkable_c(ni)) continue;
                    int score = (int)lfsr_next_bits_raw(4);
                    unsigned pi = (unsigned)((ny >> 1) * PHER_W + (nx >> 1));
                    if (live.fire[ni] > 0) score -= 80;
                    if (sp == ANIMAL_DEER) {
                        if (nt == TERRAIN_GRASS || nt == TERRAIN_FERTILE) score += 12;
                        if (live.territory[ni] != 0) score -= 18;
                        if (live.pher_danger[pi] > 10) score -= 40;
                    } else if (sp == ANIMAL_WOLF) {
                        if (live.resource[ni] == RESOURCE_TREE) score += 10;
                        if (live.territory[ni] == 0) score += 6;
                    } else if (sp == ANIMAL_DOG && tribe >= 1 && tribe <= MAX_TRIBES) {
                        int hs = live.pher_home[(tribe - 1) * PHER_CELLS + pi];
                        score += (hs >> 1) + live.pher_danger[pi] * 3;
                    }
                    if (score > best_score) { best_score = score; best_dir = d; }
                }
            }
            int spd = (sp == ANIMAL_DOG) ? 2 : 1;
            live.anim_vx[aid] = (int8_t)(DX4[best_dir] * spd);
            live.anim_vy[aid] = (int8_t)(DY4[best_dir] * spd);
            if (DX4[best_dir] != 0) live.anim_facing[aid] = DX4[best_dir] < 0 ? 1 : 0;
        }
        int32_t nx = clamp_i32((int32_t)live.anim_x[aid] + (int32_t)live.anim_vx[aid], 16, 2559 - 16);
        int32_t ny = clamp_i32((int32_t)live.anim_y[aid] + (int32_t)live.anim_vy[aid], 16, 1439 - 16);
        unsigned ncell = (unsigned)((ny >> FP_SHIFT) * GRID_W + (nx >> FP_SHIFT));
        int valid = (sp == ANIMAL_FISH) ? is_water_c(live.terrain[ncell]) : is_walkable_c(ncell);
        if (valid) {
            live.anim_x[aid] = (int16_t)nx;
            live.anim_y[aid] = (int16_t)ny;
            live.anim_phase[aid] = (uint8_t)((live.anim_phase[aid] + 1) & 0xff);
        } else live.anim_timer[aid] = 0;
        if ((tick & 15u) == (unsigned)(aid & 15)) {
            if (sp == ANIMAL_DOG && tribe >= 1 && tribe <= MAX_TRIBES) {
                for (int oid = 0; oid < MAX_ANIMALS; oid++) {
                    if (live.anim_alive[oid] == 0 || live.anim_species[oid] != ANIMAL_WOLF) continue;
                    int dx = live.anim_x[oid] - live.anim_x[aid];
                    int dy = live.anim_y[oid] - live.anim_y[aid];
                    if (dx > -24 && dx < 24 && dy > -24 && dy < 24) {
                        live.anim_flash[oid] = 4;
                        if (live.anim_hp[oid] <= 25) {
                            live.anim_alive[oid] = 0;
                            absorb_life_c(ctx, world, live.anim_x[oid] >> FP_SHIFT, live.anim_y[oid] >> FP_SHIFT, 8, 0);
                            spawn_particle_raw(live.anim_x[oid] >> 1, live.anim_y[oid] >> 1, 0, -1, 6, 31);
                        } else live.anim_hp[oid] -= 25;
                        break;
                    }
                }
            } else if (sp == ANIMAL_WOLF) {
                for (int oid = 0; oid < MAX_ANIMALS; oid++) {
                    if (live.anim_alive[oid] == 0 || live.anim_species[oid] != ANIMAL_DEER) continue;
                    int dx = live.anim_x[oid] - live.anim_x[aid];
                    int dy = live.anim_y[oid] - live.anim_y[aid];
                    if (dx > -18 && dx < 18 && dy > -18 && dy < 18) {
                        live.anim_alive[oid] = 0;
                        absorb_life_c(ctx, world, live.anim_x[oid] >> FP_SHIFT, live.anim_y[oid] >> FP_SHIFT, 7, 0);
                        live.anim_hunger[aid] = (uint8_t)(live.anim_hunger[aid] > 110 ? live.anim_hunger[aid] - 110 : 0);
                        if (live.anim_hp[aid] < 65) live.anim_hp[aid] = (uint8_t)(live.anim_hp[aid] + 10 > 65 ? 65 : live.anim_hp[aid] + 10);
                        g_pred_count++;
                        spawn_particle_raw(live.anim_x[oid] >> 1, live.anim_y[oid] >> 1, 0, -1, 5, 24);
                        break;
                    }
                }
            }
        }
    }
    return JS_UNDEFINED;
}

// --- Native updateNpcs() + helpers (bit-exact with src/sim/world.ts) ---
static inline int is_flat_buildable_c(unsigned t) { return t == 2 || t == 3 || t == 4; }
static inline int abs_i32(int32_t v) { return v < 0 ? -v : v; }
static inline int clamp_nibble(int v) { return v < 0 ? 0 : (v > 15 ? 15 : v); }
static inline int get_dip_c(int a, int b) {
    if (a <= 0 || b <= 0 || a == b) return 0;
    return live.diplomacy[a * (MAX_TRIBES + 1) + b];
}
static inline void set_dip_c(int a, int b, int st) {
    if (a <= 0 || b <= 0 || a == b) return;
    live.diplomacy[a * (MAX_TRIBES + 1) + b] = (uint8_t)st;
    live.diplomacy[b * (MAX_TRIBES + 1) + a] = (uint8_t)st;
}
static inline int has_any_rival_c(int tribe, int active_tribes) {
    for (int o = 1; o <= active_tribes; o++) {
        if (o != tribe && get_dip_c(tribe, o) == DIPLOMACY_RIVAL) return 1;
    }
    return 0;
}
static int has_nearby_building_c(int tx, int ty, unsigned type, int radius) {
    int y0 = ty - radius; if (y0 < 0) y0 = 0;
    int y1 = ty + radius; if (y1 >= GRID_H) y1 = GRID_H - 1;
    int x0 = tx - radius; if (x0 < 0) x0 = 0;
    int x1 = tx + radius; if (x1 >= GRID_W) x1 = GRID_W - 1;
    for (int ny = y0; ny <= y1; ny++) {
        int row = ny * GRID_W;
        for (int nx = x0; nx <= x1; nx++) {
            if (live.building[row + nx] == type) return 1;
        }
    }
    return 0;
}
static inline int find_adjacent_water_c(int tx, int ty, int *wx, int *wy) {
    for (int d = 0; d < 4; d++) {
        int nx = tx + DX4[d], ny = ty + DY4[d];
        if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
        if (is_water_c(live.terrain[ny * GRID_W + nx])) {
            *wx = nx; *wy = ny; return 1;
        }
    }
    return 0;
}
static inline int is_land_or_bridge_c(int x, int y) {
    if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) return 0;
    int idx = y * GRID_W + x;
    return is_flat_buildable_c(live.terrain[idx]) || live.building[idx] == BUILDING_BRIDGE;
}
static inline int is_shallow_c(int x, int y) {
    return x >= 0 && x < GRID_W && y >= 0 && y < GRID_H && live.terrain[y * GRID_W + x] == TERRAIN_SHALLOW_WATER;
}
static int is_narrow_channel_c(int tx, int ty) {
    int n_ok = 0, s_ok = 0, w_ok = 0, e_ok = 0;
    for (int s = 1; s <= 3; s++) { if (is_land_or_bridge_c(tx, ty - s)) { n_ok = 1; break; } if (!is_shallow_c(tx, ty - s)) break; }
    for (int s = 1; s <= 3; s++) { if (is_land_or_bridge_c(tx, ty + s)) { s_ok = 1; break; } if (!is_shallow_c(tx, ty + s)) break; }
    if (n_ok && s_ok) return 1;
    for (int s = 1; s <= 3; s++) { if (is_land_or_bridge_c(tx - s, ty)) { w_ok = 1; break; } if (!is_shallow_c(tx - s, ty)) break; }
    for (int s = 1; s <= 3; s++) { if (is_land_or_bridge_c(tx + s, ty)) { e_ok = 1; break; } if (!is_shallow_c(tx + s, ty)) break; }
    return w_ok && e_ok;
}
static int find_nearby_mate_c(int self_id, int tx, int ty, unsigned tribe) {
    int y0 = ty > 0 ? ty - 1 : 0, y1 = ty + 1 < GRID_H ? ty + 1 : GRID_H - 1;
    int x0 = tx > 0 ? tx - 1 : 0, x1 = tx + 1 < GRID_W ? tx + 1 : GRID_W - 1;
    for (int ny = y0; ny <= y1; ny++) {
        int row = ny * GRID_W;
        for (int nx = x0; nx <= x1; nx++) {
            int nid = live.tile_npc_head[row + nx];
            while (nid != -1) {
                if (nid != self_id && live.npc_alive[nid] == 1 && live.npc_tribe[nid] == tribe &&
                    live.npc_hunger[nid] < 96 && live.npc_cooldown[nid] == 0) return nid;
                nid = live.npc_next_in_tile[nid];
            }
        }
    }
    return -1;
}
static int find_nearby_other_c(int tx, int ty, unsigned tribe) {
    int y0 = ty > 0 ? ty - 1 : 0, y1 = ty + 1 < GRID_H ? ty + 1 : GRID_H - 1;
    int x0 = tx > 0 ? tx - 1 : 0, x1 = tx + 1 < GRID_W ? tx + 1 : GRID_W - 1;
    for (int ny = y0; ny <= y1; ny++) {
        int row = ny * GRID_W;
        for (int nx = x0; nx <= x1; nx++) {
            int nid = live.tile_npc_head[row + nx];
            while (nid != -1) {
                if (live.npc_alive[nid] == 1 && live.npc_tribe[nid] != tribe) return nid;
                nid = live.npc_next_in_tile[nid];
            }
        }
    }
    return -1;
}
static uint16_t mutate_genes_c(uint16_t g1, uint16_t g2) {
    int e = lfsr_next_bits_raw(1) ? (g1 & 0xf) : (g2 & 0xf);
    int d = lfsr_next_bits_raw(1) ? ((g1 >> 4) & 0xf) : ((g2 >> 4) & 0xf);
    int b = lfsr_next_bits_raw(1) ? ((g1 >> 8) & 0xf) : ((g2 >> 8) & 0xf);
    int a = lfsr_next_bits_raw(1) ? ((g1 >> 12) & 0xf) : ((g2 >> 12) & 0xf);
    unsigned which = lfsr_next_bits_raw(2);
    int delta = lfsr_next_bits_raw(1) == 0 ? 1 : -1;
    if (which == 0) e = clamp_nibble(e + delta);
    else if (which == 1) d = clamp_nibble(d + delta);
    else if (which == 2) b = clamp_nibble(b + delta);
    else a = clamp_nibble(a + delta);
    return (uint16_t)((e & 0xf) | ((d & 0xf) << 4) | ((b & 0xf) << 8) | ((a & 0xf) << 12));
}
static unsigned pick_role_from_genes_c(uint16_t genes, unsigned trait) {
    int e = genes & 0xf, d = (genes >> 4) & 0xf, a = (genes >> 12) & 0xf;
    unsigned roll = lfsr_next_bits_raw(4);
    if ((a >= 11 || trait == 5) && roll < 9) return 3;
    if ((e >= 11 || trait == 4 || trait == 0) && roll < 8) return 2;
    if ((d >= 10 || trait == 3) && roll < 8) return 1;
    unsigned r = lfsr_next_range_raw(10);
    if (r < 4) return 0;
    if (r < 7) return 1;
    if (r < 9) return 2;
    return 3;
}
static int spawn_npc_c(unsigned tribe, unsigned role, int32_t fx, int32_t fy, uint16_t genes, int is_newborn) {
    for (int id = 0; id < MAX_NPCS; id++) {
        if (live.npc_alive[id] == 0) {
            live.npc_alive[id] = 1;
            live.npc_x[id] = (int16_t)clamp_i32(fx, 16, 2559 - 16);
            live.npc_y[id] = (int16_t)clamp_i32(fy, 16, 1439 - 16);
            live.npc_vx[id] = 0;
            live.npc_vy[id] = 0;
            live.npc_facing[id] = (uint8_t)lfsr_next_bits_raw(1);
            live.npc_anim[id] = (uint8_t)lfsr_next_bits_raw(4);
            live.npc_hp[id] = 100;
            live.npc_hunger[id] = (uint8_t)(28 + lfsr_next_bits_raw(5));
            live.npc_wood[id] = 0;
            live.npc_food[id] = 0;
            live.npc_tribe[id] = (uint8_t)tribe;
            live.npc_role[id] = (uint8_t)role;
            live.npc_genes[id] = genes;
            live.npc_state[id] = 0;
            live.npc_cooldown[id] = (uint8_t)(30 + lfsr_next_bits_raw(6));
            live.npc_flash[id] = 0;
            live.npc_step_timer[id] = (uint8_t)lfsr_next_bits_raw(3);
            live.npc_age[id] = (uint16_t)(is_newborn ? 0 : 140 + lfsr_next_range_raw(260));
            live.npc_energy[id] = (uint8_t)(200 + lfsr_next_bits_raw(5));
            live.npc_sick[id] = 0;
            return id;
        }
    }
    return -1;
}
static int spawn_boat_c(unsigned tribe, int32_t fx, int32_t fy, uint16_t crew_genes) {
    int max_boats = (live.tribe_trait[tribe] == 0) ? 7 : 5;
    if (live.tribe_boats[tribe] >= max_boats) return -1;
    for (int id = 0; id < MAX_BOATS; id++) {
        if (live.boat_alive[id] == 0) {
            live.boat_alive[id] = 1;
            live.boat_tribe[id] = (uint8_t)tribe;
            live.boat_x[id] = (int16_t)clamp_i32(fx, 16, 2559 - 16);
            live.boat_y[id] = (int16_t)clamp_i32(fy, 16, 1439 - 16);
            live.boat_vx[id] = 0;
            live.boat_vy[id] = 0;
            live.boat_facing[id] = (uint8_t)lfsr_next_bits_raw(1);
            live.boat_voyage_ticks[id] = 0;
            live.boat_fish_cargo[id] = 0;
            live.boat_crew_genes[id] = crew_genes;
            live.boat_timer[id] = 0;
            live.tribe_boats[tribe]++;
            return id;
        }
    }
    return -1;
}
static int is_adj_rival_c(int tx, int ty, unsigned tribe) {
    int y0 = ty - 2; if (y0 < 0) y0 = 0;
    int y1 = ty + 2; if (y1 >= GRID_H) y1 = GRID_H - 1;
    int x0 = tx - 2; if (x0 < 0) x0 = 0;
    int x1 = tx + 2; if (x1 >= GRID_W) x1 = GRID_W - 1;
    for (int ny = y0; ny <= y1; ny++) {
        int row = ny * GRID_W;
        for (int nx = x0; nx <= x1; nx++) {
            unsigned t = live.territory[row + nx];
            if (t != 0 && t != tribe && get_dip_c((int)tribe, (int)t) != 1) return 1;
        }
    }
    return 0;
}
static int is_far_from_totems_c(int tx, int ty, int min_dist) {
    int min_sq = min_dist * min_dist;
    for (int y = 0; y < GRID_H; y++) {
        int row = y * GRID_W, dy = y - ty;
        for (int x = 0; x < GRID_W; x++) {
            if (live.building[row + x] == BUILDING_TOTEM) {
                int dx = x - tx;
                if (dx * dx + dy * dy < min_sq) return 0;
            }
        }
    }
    return 1;
}
static int has_clear_spacing_c(int tx, int ty) {
    int solid = 0;
    for (int d = 0; d < 4; d++) {
        unsigned b = live.building[(ty + DY4[d]) * GRID_W + (tx + DX4[d])];
        if (b == BUILDING_HOUSE || b == BUILDING_HALL || b == BUILDING_TOTEM) solid++;
    }
    return solid <= 1;
}
static int dig_castle_moat_c(int cx, int cy, unsigned tribe) {
    int dug = 0;
    for (int dy = -2; dy <= 2; dy++) {
        for (int dx = -2; dx <= 2; dx++) {
            int adx = abs_i32(dx), ady = abs_i32(dy);
            if ((adx > ady ? adx : ady) != 2) continue;
            int mx = cx + dx, my = cy + dy;
            if (mx < 2 || mx >= GRID_W - 2 || my < 2 || my >= GRID_H - 2) continue;
            int mi = my * GRID_W + mx;
            if (!is_flat_buildable_c(live.terrain[mi])) continue;
            unsigned mb = live.building[mi];
            if (live.resource[mi] == RESOURCE_WORLD_TREE ||
                mb == BUILDING_TOTEM || mb == BUILDING_HOUSE || mb == BUILDING_HALL ||
                mb == BUILDING_CASTLE || mb == BUILDING_ARENA || mb == BUILDING_THEATER ||
                mb == BUILDING_HOSPITAL || mb == BUILDING_LIBRARY || mb == BUILDING_COLOSSEUM ||
                mb == BUILDING_DOCK) continue;
            if (dx == 0 && dy == 2) {
                live.building[mi] = BUILDING_BRIDGE;
                live.owner[mi] = (uint8_t)tribe;
                live.building_hp[mi] = 220;
                continue;
            }
            live.resource[mi] = 0;
            live.amount[mi] = 0;
            live.fire[mi] = 0;
            live.building[mi] = BUILDING_MOAT;
            live.owner[mi] = (uint8_t)tribe;
            live.territory[mi] = (uint8_t)tribe;
            live.strength[mi] = 240;
            live.building_hp[mi] = 255;
            dug++;
        }
    }
    return dug;
}
static void kill_npc_c(JSContext *ctx, JSValueConst world, int id) {
    if (live.npc_alive[id] == 0) return;
    unsigned tribe = live.npc_tribe[id];
    int tx = live.npc_x[id] >> FP_SHIFT, ty = live.npc_y[id] >> FP_SHIFT;
    live.npc_alive[id] = 0;
    live.tribe_deaths[tribe]++;
    absorb_life_c(ctx, world, tx, ty, 14, 1);
    spawn_particle_raw(live.npc_x[id] >> 1, live.npc_y[id] >> 1, 0, -1, 8, 20);
    if (live.tribe_king_id[tribe] == id) live.tribe_king_id[tribe] = -1;
}
static void apply_npc_move_c(int id) {
    int vx = live.npc_vx[id], vy = live.npc_vy[id];
    if (vx == 0 && vy == 0) return;
    int32_t nx = clamp_i32((int32_t)live.npc_x[id] + vx, 16, 2559 - 16);
    int32_t ny = clamp_i32((int32_t)live.npc_y[id] + vy, 16, 1439 - 16);
    int ntx = nx >> FP_SHIFT, nty = ny >> FP_SHIFT;
    unsigned ncell = (unsigned)(nty * GRID_W + ntx);
    if (!is_walkable_c(ncell)) {
        live.npc_vx[id] = 0; live.npc_vy[id] = 0; live.npc_step_timer[id] = 0; return;
    }
    int otx = live.npc_x[id] >> FP_SHIFT, oty = live.npc_y[id] >> FP_SHIFT;
    live.npc_x[id] = (int16_t)nx;
    live.npc_y[id] = (int16_t)ny;
    live.npc_anim[id] = (uint8_t)((live.npc_anim[id] + 1) & 0xff);
    if (ntx != otx || nty != oty) {
        unsigned tribe = live.npc_tribe[id];
        if (live.building[ncell] == BUILDING_NONE && live.resource[ncell] == 0 && is_flat_buildable_c(live.terrain[ncell])) {
            if (live.road[ncell] < 255) live.road[ncell]++;
            if (live.road[ncell] >= 14) { live.building[ncell] = BUILDING_ROAD; live.owner[ncell] = (uint8_t)tribe; }
        }
        if (live.npc_food[id] > 0) {
            unsigned pi = (unsigned)((nty >> 1) * PHER_W + (ntx >> 1));
            if (live.pher_food[pi] < 120) live.pher_food[pi] = 120;
        }
    }
}
static void steer_and_move_c(int id, int tx, int ty, unsigned cell, unsigned tribe, unsigned role, unsigned trait, int g_explore, int32_t wtx, int32_t wty, int32_t wt_wrath) {
    if (live.npc_step_timer[id] > 0) {
        live.npc_step_timer[id]--;
        apply_npc_move_c(id);
        return;
    }
    live.npc_step_timer[id] = (uint8_t)(6 + lfsr_next_bits_raw(3));
    unsigned state = live.npc_state[id];
    unsigned home_base = (tribe - 1) * PHER_CELLS;
    int best_dir = -1, best_score = -99999;
    int awx, awy;
    for (int d = 0; d < 4; d++) {
        int nx = tx + DX4[d], ny = ty + DY4[d];
        if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
        unsigned ni = (unsigned)(ny * GRID_W + nx);
        if (!is_walkable_c(ni)) continue;
        unsigned nb = live.building[ni];
        if ((nb == BUILDING_PALISADE || nb == BUILDING_TOWER) && live.owner[ni] != tribe && get_dip_c((int)tribe, (int)live.owner[ni]) != 1) continue;
        unsigned npi = (unsigned)((ny >> 1) * PHER_W + (nx >> 1));
        int score = (int)lfsr_next_bits_raw(4);
        if (nb == BUILDING_ROAD || nb == BUILDING_BRIDGE) score += 7;
        if (nb == BUILDING_MOAT) score -= (live.owner[ni] == tribe) ? 180 : 420;
        if (state == NPC_STATE_REST) {
            score += live.pher_home[home_base + npi] * 3;
            if (live.owner[ni] == tribe && (nb == BUILDING_HOUSE || nb == BUILDING_HALL || nb == BUILDING_CASTLE || nb == BUILDING_TOTEM)) score += 500;
        } else if (state == 9) {
            score += live.pher_home[home_base + npi] * 2;
            if (live.owner[ni] == tribe && (nb == BUILDING_ARENA || nb == BUILDING_THEATER)) score += 620;
        } else if (state == 8) {
            unsigned nt = live.territory[ni], nown = live.owner[ni];
            if (nt >= 1 && nt != tribe && get_dip_c((int)tribe, (int)nt) == DIPLOMACY_RIVAL) score += 180;
            if (nown >= 1 && nown != tribe && get_dip_c((int)tribe, (int)nown) == DIPLOMACY_RIVAL && nb != BUILDING_NONE && nb != BUILDING_MOAT) score += 420;
            score += live.pher_danger[npi] * 3 + (255 - live.pher_home[home_base + npi]);
        } else if (state == 1) {
            score += live.pher_food[npi] * 3;
            if (live.resource[ni] == RESOURCE_BERRY && live.amount[ni] > 0) score += 400;
            if (nb == BUILDING_FARM && live.farm[ni] >= 8) score += 350;
            if (live.tribe_food_stock[tribe] > 0) score += live.pher_home[home_base + npi];
        } else if (state == 2) {
            if (live.resource[ni] == RESOURCE_TREE && live.amount[ni] > 0) score += 320;
            int nx2 = clamp_i32(tx + DX4[d] * 2, 1, GRID_W - 2);
            int ny2 = clamp_i32(ty + DY4[d] * 2, 1, GRID_H - 2);
            if (live.resource[ny2 * GRID_W + nx2] == RESOURCE_TREE) score += 160;
            score += live.pher_home[home_base + npi] >> 2;
        } else if (state == 6 || state == 3) {
            score += live.pher_home[home_base + npi] * 2;
            if ((live.tribe_counts[BUILDING_DOCK][tribe] == 0 || trait == 0) && find_adjacent_water_c(nx, ny, &awx, &awy))
                score += (trait == 0) ? 90 : 55;
            if (state == 3 && nb == BUILDING_NONE && live.resource[ni] == 0) score += 24;
        } else if (state == 4) {
            score += (255 - live.pher_home[home_base + npi]) * 2;
            if (live.territory[ni] == 0) score += 45 + g_explore * 3;
            if (live.terrain[ni] == TERRAIN_FERTILE) score += 20;
        } else if (state == NPC_STATE_WORSHIP || state == NPC_STATE_EXPLOIT) {
            int cd = abs_i32(tx - wtx) + abs_i32(ty - wty);
            int nd = abs_i32(nx - wtx) + abs_i32(ny - wty);
            score += (cd - nd) * 200;
            if (nb == BUILDING_SHRINE && state == NPC_STATE_WORSHIP) score += 40;
        } else if (state == 5) {
            score += live.pher_danger[npi] * 4;
            if (is_adj_rival_c(nx, ny, tribe)) score += 60;
            if (live.tribe_tree_attitude[tribe] >= 16 && wt_wrath >= 30) {
                int cd = abs_i32(tx - wtx) + abs_i32(ty - wty);
                int nd = abs_i32(nx - wtx) + abs_i32(ny - wty);
                score += (cd - nd) * 140;
            }
        } else {
            if (role == 3) {
                score += live.pher_danger[npi] * 3;
                int h = live.pher_home[home_base + npi];
                score += 120 - abs_i32(h - 85);
            } else {
                score += live.pher_home[home_base + npi];
            }
        }
        if (score > best_score) { best_score = score; best_dir = d; }
    }
    if (best_dir != -1) {
        int elder_sick = (live.npc_age[id] >= 1100 || live.npc_sick[id] > 0 || live.building[cell] == BUILDING_MOAT);
        int fast = (live.building[cell] == BUILDING_ROAD || live.building[cell] == BUILDING_BRIDGE || trait == 4);
        int spd = elder_sick ? 1 : (fast ? 2 : 1 + (int)lfsr_next_bits_raw(1));
        live.npc_vx[id] = (int8_t)(DX4[best_dir] * spd);
        live.npc_vy[id] = (int8_t)(DY4[best_dir] * spd);
        if (DX4[best_dir] != 0) live.npc_facing[id] = DX4[best_dir] < 0 ? 1 : 0;
    } else {
        live.npc_vx[id] = 0; live.npc_vy[id] = 0;
    }
    apply_npc_move_c(id);
}

static JSValue update_npcs_c(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)argc; (void)argv;
    uint32_t tick = field_atom(ctx, world, atoms.tick);
    int do_hunger = (tick % 4u) == 0u;
    uint32_t day_m = tick % 360u;
    int day_phase = day_m < 80u ? 0 : (day_m < 260u ? 1 : 2);
    int32_t eco_load = i32_atom(ctx, world, atoms.ecologicalLoadPct);
    int32_t active_tribes = i32_atom(ctx, world, atoms.activeTribeCount);
    int32_t total_pop = i32_atom(ctx, world, atoms.totalPop);
    int32_t wtx = i32_atom(ctx, world, atoms.worldTreeX);
    int32_t wty = i32_atom(ctx, world, atoms.worldTreeY);
    int32_t wt_stage = i32_atom(ctx, world, atoms.worldTreeStage);
    int32_t wt_vit = i32_atom(ctx, world, atoms.worldTreeVitality);
    int32_t wt_wrath = i32_atom(ctx, world, atoms.worldTreeWrath);
    int32_t celestial = i32_atom(ctx, world, atoms.celestialEvent);
    int world_peace = bool_atom(ctx, world, atoms.worldAtPeace);
    int repro_lock = bool_atom(ctx, world, atoms.reproLock);

    for (int id = 0; id < MAX_NPCS; id++) {
        if (live.npc_alive[id] == 0) continue;
        if (live.npc_cooldown[id] > 0) live.npc_cooldown[id]--;
        if (live.npc_flash[id] > 0) live.npc_flash[id]--;

        unsigned tribe = live.npc_tribe[id];
        unsigned role = live.npc_role[id];
        unsigned trait = live.tribe_trait[tribe];
        uint16_t genes = live.npc_genes[id];
        int g_exp = genes & 0xf, g_dil = (genes >> 4) & 0xf, g_brd = (genes >> 8) & 0xf, g_agg = (genes >> 12) & 0xf;
        int tx = live.npc_x[id] >> FP_SHIFT, ty = live.npc_y[id] >> FP_SHIFT;
        unsigned cell = (unsigned)(ty * GRID_W + tx);
        unsigned p_idx = (unsigned)((ty >> 1) * PHER_W + (tx >> 1));
        unsigned cur_b = live.building[cell];
        int at_home = (live.owner[cell] == tribe) &&
            (cur_b == BUILDING_HOUSE || cur_b == BUILDING_HALL || cur_b == BUILDING_CASTLE || cur_b == BUILDING_HOSPITAL || cur_b == BUILDING_TOTEM);
        int at_civic = (live.owner[cell] == tribe) &&
            (cur_b == BUILDING_ARENA || cur_b == BUILDING_THEATER || cur_b == BUILDING_COLOSSEUM || cur_b == BUILDING_LIBRARY);

        // Enemy moat defense hazard
        if (cur_b == BUILDING_MOAT && live.owner[cell] != tribe && live.owner[cell] != 0 &&
            get_dip_c((int)tribe, (int)live.owner[cell]) != 1 && (tick & 7u) == (unsigned)(id & 7)) {
            if (live.npc_hp[id] <= 5) { kill_npc_c(ctx, world, id); continue; }
            live.npc_hp[id] -= 5;
            live.npc_flash[id] = 3;
            spawn_particle_raw(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 4);
        }

        if (do_hunger) {
            live.npc_age[id]++;
            if (live.npc_age[id] >= 1600 + g_dil * 20 && lfsr_next_bits_raw(4) == 0) {
                kill_npc_c(ctx, world, id);
                if (lfsr_next_bits_raw(3) == 0) {}
                continue;
            }
            int hs = (eco_load >= 100 && lfsr_next_bits_raw(1) == 0) ? 2 : 1;
            if (live.npc_hunger[id] < 255) {
                int nh = live.npc_hunger[id] + hs;
                live.npc_hunger[id] = (uint8_t)(nh > 255 ? 255 : nh);
            }
            if (live.npc_hunger[id] >= 245) {
                if (live.npc_hp[id] <= 2) { kill_npc_c(ctx, world, id); continue; }
                live.npc_hp[id] -= 2;
            } else if (live.npc_hunger[id] < 80 && live.npc_sick[id] == 0 && live.npc_hp[id] < 100) {
                live.npc_hp[id]++;
            }
            if (live.npc_state[id] == NPC_STATE_REST && at_home) {
                int rb = (cur_b == BUILDING_CASTLE || cur_b == BUILDING_HALL) ? 14 : 10;
                int ne = live.npc_energy[id] + rb;
                live.npc_energy[id] = (uint8_t)(ne > 255 ? 255 : ne);
                if (live.npc_hp[id] < 100) live.npc_hp[id] = (uint8_t)min_u(100, live.npc_hp[id] + 2);
                if (live.npc_sick[id] > 0) live.npc_sick[id] = (uint8_t)(live.npc_sick[id] > 6 ? live.npc_sick[id] - 6 : 0);
                if (lfsr_next_bits_raw(3) == 0) spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 6, 20);
            } else if (live.npc_state[id] == 9 && at_civic) {
                int ne = live.npc_energy[id] + 12;
                live.npc_energy[id] = (uint8_t)(ne > 255 ? 255 : ne);
                if (live.npc_hp[id] < 100) live.npc_hp[id] = (uint8_t)min_u(100, live.npc_hp[id] + 3);
                if (live.npc_sick[id] > 0) live.npc_sick[id] = (uint8_t)(live.npc_sick[id] > 4 ? live.npc_sick[id] - 4 : 0);
                if (lfsr_next_bits_raw(2) == 0) spawn_particle_raw(tx * 8 + 4, ty * 8, lfsr_next_bits_raw(1) ? 1 : -1, -1, 6, 22);
            } else {
                int drain = day_phase == 2 ? 2 : 1;
                live.npc_energy[id] = (uint8_t)(live.npc_energy[id] > drain ? live.npc_energy[id] - drain : 0);
            }
            int overcrowded = (eco_load >= 92 || live.tribe_pop[tribe] > live.tribe_housing_cap[tribe] + 8);
            int near_hosp = (live.tribe_counts[BUILDING_HOSPITAL][tribe] > 0) && (cur_b == BUILDING_HOSPITAL || has_nearby_building_c(tx, ty, BUILDING_HOSPITAL, 6));
            int near_wt = (abs_i32(tx - wtx) <= 5 && abs_i32(ty - wty) <= 5);
            if (live.npc_sick[id] > 0) {
                int sbits = (overcrowded ? 5 : 7) + (near_hosp ? 2 : 0);
                int nid = live.tile_npc_head[cell];
                while (nid != -1) {
                    if (nid != id && live.npc_alive[nid] == 1 && live.npc_sick[nid] == 0 && lfsr_next_bits_raw(sbits) == 0) {
                        live.npc_sick[nid] = (uint8_t)(65 + lfsr_next_bits_raw(5));
                    }
                    nid = live.npc_next_in_tile[nid];
                }
                if (near_hosp || near_wt) {
                    int hstep = cur_b == BUILDING_HOSPITAL ? 22 : 12;
                    live.npc_sick[id] = (uint8_t)(live.npc_sick[id] > hstep ? live.npc_sick[id] - hstep : 0);
                    if (live.npc_hp[id] < 100) live.npc_hp[id] = (uint8_t)min_u(100, live.npc_hp[id] + 4);
                } else {
                    if (!at_home && lfsr_next_bits_raw(overcrowded ? 1 : 2) == 0) {
                        if (live.npc_hp[id] <= 2) {
                            kill_npc_c(ctx, world, id);
                            if (lfsr_next_bits_raw(3) == 0) {}
                            continue;
                        }
                        live.npc_hp[id] -= 2;
                    }
                    live.npc_sick[id] = (uint8_t)(live.npc_sick[id] > 2 ? live.npc_sick[id] - 2 : 0);
                }
            } else {
                unsigned lw = local_weather_c(tx, ty);
                int vuln = (live.npc_hunger[id] > 175 || live.npc_energy[id] < 40 || lw == 3 || overcrowded);
                int odds = eco_load >= 105 ? 360 : (overcrowded ? 580 : 760);
                if (vuln && lfsr_next_range_raw(odds) == 0) {
                    live.npc_sick[id] = (uint8_t)(70 + lfsr_next_bits_raw(5));
                }
            }
        }

        if (live.npc_hunger[id] >= 145 && live.npc_food[id] > 0) {
            live.npc_food[id]--;
            live.npc_hunger[id] = (uint8_t)(live.npc_hunger[id] > 125 ? live.npc_hunger[id] - 125 : 0);
        }

        // Fire safety
        if (live.fire[cell] > 0) {
            if (live.owner[cell] == tribe || live.territory[cell] == tribe) {
                if (lfsr_next_bits_raw(2) == 0) {
                    live.fire[cell] = (uint8_t)(live.fire[cell] > 2 ? live.fire[cell] - 2 : 0);
                    spawn_particle_raw(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 4);
                }
            } else if ((tick & 7u) == (unsigned)(id & 7)) {
                if (live.npc_hp[id] <= 4) { kill_npc_c(ctx, world, id); continue; }
                live.npc_hp[id] -= 4; live.npc_flash[id] = 3;
            }
        }

        int is_child = live.npc_age[id] < NPC_CHILD_AGE_TICKS;

        // 0. V8 Personal space & soft crowd repulsion (prevents stacking/clumping on one tile)
        if (!is_child && ((tick + (uint32_t)id) & 3u) == 0u) {
            int crowd = 0;
            int nid = live.tile_npc_head[cell];
            while (nid != -1 && crowd < 4) {
                if (live.npc_alive[nid]) crowd++;
                nid = live.npc_next_in_tile[nid];
            }
            if (crowd >= 2) {
                int sdx = ((id & 1) ? 2 : -2);
                int sdy = ((id & 2) ? 2 : -2);
                int nx = tx + (sdx > 0 ? 1 : -1);
                int ny = ty + (sdy > 0 ? 1 : -1);
                if (nx >= 1 && nx < GRID_W - 1 && ny >= 1 && ny < GRID_H - 1 &&
                    live.terrain[ny * GRID_W + nx] >= 2u) {
                    live.npc_vx[id] = (int8_t)sdx;
                    live.npc_vy[id] = (int8_t)sdy;
                    apply_npc_move_c(id);
                }
            }
        }

        // 1. Inter-civilization encounters
        int other_id = find_nearby_other_c(tx, ty, tribe);
        if (other_id != -1 && !is_child) {
            unsigned ot = live.npc_tribe[other_id];
            int dip = get_dip_c((int)tribe, (int)ot);
            if (dip == 1) {
                if ((tick & 31u) == (unsigned)(id & 31)) {
                    live.tribe_food_stock[tribe]++;
                    live.tribe_wood_stock[ot]++;
                    spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 6, 22);
                }
            } else {
                int peaceful = (dip == 0 && eco_load < 82 && role != 3 && trait != 5 && g_agg < 9);
                if (peaceful) {
                    int pi = (int)tribe * (MAX_TRIBES + 1) + (int)ot;
                    int ri = (int)ot * (MAX_TRIBES + 1) + (int)tribe;
                    if (live.lang_affinity[pi] < 255) {
                        live.lang_affinity[pi] = (uint8_t)(live.lang_affinity[pi] + 4);
                        live.lang_affinity[ri] = live.lang_affinity[pi];
                    }
                    if (live.lang_affinity[pi] >= 28) set_dip_c((int)tribe, (int)ot, 1);
                } else {
                    live.pher_danger[p_idx] = 240;
                    if (dip == DIPLOMACY_RIVAL || role == 3 || trait == 5 || g_agg >= 8 || live.territory[cell] == tribe) {
                        if (dip == 0) set_dip_c((int)tribe, (int)ot, DIPLOMACY_RIVAL);
                        live.npc_state[id] = 5;
                        int dx = live.npc_x[other_id] - live.npc_x[id];
                        int dy = live.npc_y[other_id] - live.npc_y[id];
                        if (dx != 0) live.npc_facing[id] = dx < 0 ? 1 : 0;
                        if (dx > 8 || dx < -8 || dy > 8 || dy < -8) {
                            live.npc_vx[id] = (int8_t)(dx > 0 ? 2 : (dx < 0 ? -2 : 0));
                            live.npc_vy[id] = (int8_t)(dy > 0 ? 2 : (dy < 0 ? -2 : 0));
                            apply_npc_move_c(id);
                        } else if ((tick & 7u) == (unsigned)(id & 7)) {
                            int dmg = (role == 3 ? 14 : 6) + (trait == 5 ? 5 : 0) + (g_agg >> 2);
                            live.npc_flash[other_id] = 5;
                            live.tribe_skirmishes[tribe]++;
                            int32_t pv = lfsr_next_bits_raw(1) == 0 ? -1 : 1;
                            spawn_particle_raw((live.npc_x[id] + live.npc_x[other_id]) >> 2, (live.npc_y[id] + live.npc_y[other_id]) >> 2, pv, -1, 6, 31);
                            if (live.npc_hp[other_id] <= dmg) {
                                int nw = live.npc_wood[id] + live.npc_wood[other_id];
                                int nf = live.npc_food[id] + live.npc_food[other_id];
                                live.npc_wood[id] = (uint8_t)(nw > 15 ? 15 : nw);
                                live.npc_food[id] = (uint8_t)(nf > 15 ? 15 : nf);
                                kill_npc_c(ctx, world, other_id);
                            } else {
                                live.npc_hp[other_id] -= (uint8_t)dmg;
                            }
                        }
                        continue;
                    }
                }
            }
        }

        // 1b. Rival Raiding, Looting & Arson
        if (!is_child && cur_b != BUILDING_NONE && live.owner[cell] >= 1 && live.owner[cell] != tribe &&
            get_dip_c((int)tribe, (int)live.owner[cell]) == DIPLOMACY_RIVAL) {
            unsigned victim = live.owner[cell];
            if (role == 3 || g_agg >= 8 || trait == 5 || live.npc_state[id] == 8) {
                live.pher_danger[p_idx] = 240;
                if ((tick & 7u) == (unsigned)(id & 7)) {
                    int looted = 0;
                    if (live.tribe_food_stock[victim] >= 3) {
                        int sf = live.tribe_food_stock[victim] < 4 ? live.tribe_food_stock[victim] : 4;
                        live.tribe_food_stock[victim] -= sf;
                        int nf = live.npc_food[id] + sf;
                        live.npc_food[id] = (uint8_t)(nf > 10 ? 10 : nf);
                        looted = 1;
                    }
                    if (live.tribe_wood_stock[victim] >= 3) {
                        int sw = live.tribe_wood_stock[victim] < 4 ? live.tribe_wood_stock[victim] : 4;
                        live.tribe_wood_stock[victim] -= sw;
                        int nw = live.npc_wood[id] + sw;
                        live.npc_wood[id] = (uint8_t)(nw > 12 ? 12 : nw);
                        looted = 1;
                    }
                    if (is_flammable_c(cell) && live.fire[cell] == 0 && lfsr_next_bits_raw(1) == 0) {
                        live.fire[cell] = 6;
                        live.tribe_raids[tribe]++;
                        spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 8, 26);
                    } else if (looted) {
                        live.tribe_raids[tribe]++;
                        spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 7, 22);
                    }
                }
            }
        }

        // 2. Wildlife interactions
        if (!is_child && (tick & 7u) == (unsigned)(id & 7)) {
            int nx = live.npc_x[id], ny = live.npc_y[id];
            for (int aid = 0; aid < MAX_ANIMALS; aid++) {
                if (live.anim_alive[aid] == 0) continue;
                if (abs_i32(live.anim_x[aid] - nx) > 22 || abs_i32(live.anim_y[aid] - ny) > 22) continue;
                unsigned sp = live.anim_species[aid];
                if (sp == ANIMAL_DEER) {
                    if (live.npc_hunger[id] >= 110 || role == 0 || trait == 2) {
                        live.anim_flash[aid] = 4;
                        int dmg = (trait == 2) ? 26 : 18;
                        if (live.anim_hp[aid] <= dmg) {
                            live.anim_alive[aid] = 0;
                            absorb_life_c(ctx, world, tx, ty, 8, 0);
                            wt_vit = i32_atom(ctx, world, atoms.worldTreeVitality);
                            wt_stage = i32_atom(ctx, world, atoms.worldTreeStage);
                            int nf = live.npc_food[id] + 4;
                            live.npc_food[id] = (uint8_t)(nf > 12 ? 12 : nf);
                            live.npc_hunger[id] = (uint8_t)(live.npc_hunger[id] > 90 ? live.npc_hunger[id] - 90 : 0);
                            g_meat_count += 4;
                            spawn_particle_raw(tx * 8 + 4, ty * 8 + 4, 0, -1, 7, 24);
                        } else live.anim_hp[aid] -= (uint8_t)dmg;
                        break;
                    }
                } else if (sp == ANIMAL_WOLF) {
                    int max_dogs = (trait == 2) ? 7 : 5;
                    int tc = (trait == 2) ? 2 : 3;
                    if (live.npc_hunger[id] < 105 && live.npc_food[id] > 0 && live.tribe_dogs[tribe] < max_dogs && lfsr_next_bits_raw(tc) == 0) {
                        live.npc_food[id]--;
                        live.anim_species[aid] = ANIMAL_DOG;
                        live.anim_tribe[aid] = (uint8_t)tribe;
                        live.anim_hp[aid] = 85;
                        spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 10, 31);
                        break;
                    }
                    live.pher_danger[p_idx] = 240;
                    live.anim_flash[aid] = 4;
                    int dmg = (role == 3 || trait == 5) ? 24 : (11 + (g_agg >> 2));
                    if (live.anim_hp[aid] <= dmg) {
                        live.anim_alive[aid] = 0;
                        absorb_life_c(ctx, world, tx, ty, 9, 0);
                        wt_vit = i32_atom(ctx, world, atoms.worldTreeVitality);
                        wt_stage = i32_atom(ctx, world, atoms.worldTreeStage);
                        int nf = live.npc_food[id] + 2;
                        live.npc_food[id] = (uint8_t)(nf > 12 ? 12 : nf);
                        g_meat_count += 2;
                        spawn_particle_raw(tx * 8 + 4, ty * 8 + 4, 1, -1, 6, 31);
                    } else live.anim_hp[aid] -= (uint8_t)dmg;
                    break;
                }
            }
            if (live.npc_alive[id] == 0) continue;
        }

        // 3. Tile interactions
        unsigned b = live.building[cell], rt = live.resource[cell];
        // 3.0 World Tree worship / exploit
        if (wtx > 0 && abs_i32(tx - wtx) <= 2 && abs_i32(ty - wty) <= 2) {
            unsigned cs = live.npc_state[id];
            if (cs == NPC_STATE_WORSHIP) {
                int bonus = 12;
                if (live.npc_food[id] > 0) { live.npc_food[id]--; bonus += 4; }
                else if (live.npc_wood[id] > 0) { live.npc_wood[id]--; bonus += 4; }
                int prev_s = (int)wt_stage;
                wt_vit = clamp_i32(wt_vit + bonus, 0, 1000);
                wt_wrath = wt_wrath > 10 ? wt_wrath - 10 : 0;
                set_i32_atom(ctx, world, atoms.worldTreeVitality, wt_vit);
                set_i32_atom(ctx, world, atoms.worldTreeWrath, wt_wrath);
                set_i32_atom(ctx, world, atoms.worldTreeOfferings, i32_atom(ctx, world, atoms.worldTreeOfferings) + 1);
                live.tribe_tree_attitude[tribe] = (int8_t)clamp_i32((int)live.tribe_tree_attitude[tribe] + 2, -100, 100);
                live.npc_hp[id] = 100;
                live.npc_sick[id] = 0;
                int ne = live.npc_energy[id] + 75;
                live.npc_energy[id] = (uint8_t)(ne > 255 ? 255 : ne);
                live.npc_state[id] = 6;
                spawn_particle_raw(wtx * 8 + 4, wty * 8 - 4, 0, -1, 10, 22);
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 1, 0, -1, 8, 14);
                wt_stage = (int32_t)wt_stage_for(wt_vit);
                set_i32_atom(ctx, world, atoms.worldTreeStage, wt_stage);
                if (wt_stage > prev_s) announce_wt_stage_change_c(wtx, wty, prev_s, (int)wt_stage);
            } else if (cs == NPC_STATE_EXPLOIT && wt_vit >= 20) {
                int prev_s = (int)wt_stage; (void)prev_s;
                int nw = live.npc_wood[id] + 6; live.npc_wood[id] = (uint8_t)(nw > 12 ? 12 : nw);
                int nf = live.npc_food[id] + 4; live.npc_food[id] = (uint8_t)(nf > 12 ? 12 : nf);
                wt_vit = clamp_i32(wt_vit - 14, 0, 1000);
                wt_wrath = clamp_i32(wt_wrath + 22, 0, 100);
                set_i32_atom(ctx, world, atoms.worldTreeVitality, wt_vit);
                set_i32_atom(ctx, world, atoms.worldTreeWrath, wt_wrath);
                set_i32_atom(ctx, world, atoms.worldTreeExploits, i32_atom(ctx, world, atoms.worldTreeExploits) + 1);
                set_i32_atom(ctx, world, atoms.lastExploitTribe, (int32_t)tribe);
                set_i32_atom(ctx, world, atoms.lastExploitTick, (int32_t)tick);
                live.tribe_tree_attitude[tribe] = (int8_t)clamp_i32((int)live.tribe_tree_attitude[tribe] - 3, -100, 100);
                live.pher_danger[p_idx] = 240;
                live.npc_state[id] = 6;
                spawn_particle_raw(wtx * 8 + 4, wty * 8, 1, -1, 9, 24);
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, -1, -1, 8, 22);
                for (int o = 1; o <= active_tribes; o++) {
                    if (o == (int)tribe || live.tribe_active[o] == 0) continue;
                    if (live.tribe_tree_attitude[o] >= 18 && get_dip_c(o, (int)tribe) != DIPLOMACY_RIVAL) {
                        set_dip_c(o, (int)tribe, DIPLOMACY_RIVAL);
                        break;
                    }
                }
                wt_stage = (int32_t)wt_stage_for(wt_vit);
                set_i32_atom(ctx, world, atoms.worldTreeStage, wt_stage);
            }
        }
        // 3.A Eat/harvest berries & farms
        if (rt == RESOURCE_BERRY && live.amount[cell] > 0) {
            if (live.npc_hunger[id] >= 90) {
                live.amount[cell]--;
                live.npc_hunger[id] = (uint8_t)(live.npc_hunger[id] > 125 ? live.npc_hunger[id] - 125 : 0);
                live.pher_food[p_idx] = PHER_FOOD_DEPOSIT;
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 24);
            } else if (live.npc_food[id] < 6 && (tick & 7u) == (unsigned)(id & 7)) {
                live.amount[cell]--; live.npc_food[id]++; live.pher_food[p_idx] = PHER_FOOD_DEPOSIT;
            }
        } else if (b == BUILDING_FARM && live.farm[cell] >= 10) {
            if (live.owner[cell] == tribe || live.npc_hunger[id] >= 145) {
                live.farm[cell] = 2;
                if (live.npc_hunger[id] >= 80) live.npc_hunger[id] = (uint8_t)(live.npc_hunger[id] > 125 ? live.npc_hunger[id] - 125 : 0);
                else { int nf = live.npc_food[id] + 2; live.npc_food[id] = (uint8_t)(nf > 10 ? 10 : nf); }
                live.pher_food[p_idx] = PHER_FOOD_DEPOSIT;
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 22);
            }
        }
        // 3.B Deposit/withdraw at settlement & adopt dogs
        if ((b == BUILDING_TOTEM || b == BUILDING_HOUSE || b == BUILDING_HALL || b == BUILDING_CASTLE) && live.owner[cell] == tribe) {
            if (live.npc_food[id] > 0) { live.tribe_food_stock[tribe] += live.npc_food[id]; live.npc_food[id] = 0; }
            if (live.npc_wood[id] > 0 && role == 0) { live.tribe_wood_stock[tribe] += live.npc_wood[id]; live.npc_wood[id] = 0; }
            if (live.npc_hunger[id] >= 145 && live.tribe_food_stock[tribe] > 0) {
                live.tribe_food_stock[tribe]--;
                live.npc_hunger[id] = (uint8_t)(live.npc_hunger[id] > 125 ? live.npc_hunger[id] - 125 : 0);
            }
            if (role == 1 && live.npc_wood[id] < 7 && live.tribe_wood_stock[tribe] >= 3) {
                int take = 7 - live.npc_wood[id];
                if (take > live.tribe_wood_stock[tribe]) take = live.tribe_wood_stock[tribe];
                live.tribe_wood_stock[tribe] -= take;
                live.npc_wood[id] += (uint8_t)take;
            }
            int max_dogs = (trait == 2) ? 7 : 5;
            if (b == BUILDING_TOTEM && live.tribe_food_stock[tribe] >= 28 && live.tribe_dogs[tribe] < max_dogs && lfsr_next_range_raw(280) == 0) {
                live.tribe_food_stock[tribe] -= 6;
                if (spawn_animal_c(ANIMAL_DOG, tribe, live.npc_x[id], live.npc_y[id], 0) != -1) {
                    spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 9, 22);
                }
            }
        }
        // 3.C Chop nearby tree
        if (live.npc_wood[id] < 9 && (tick & 7u) == (unsigned)(id & 7)) {
            int tree_cell = -1;
            if (rt == RESOURCE_TREE && live.amount[cell] > 0) tree_cell = (int)cell;
            else {
                for (int d = 0; d < 4; d++) {
                    int nx = tx + DX4[d], ny = ty + DY4[d];
                    if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
                    int ni = ny * GRID_W + nx;
                    if (live.resource[ni] == RESOURCE_TREE && live.amount[ni] > 0) { tree_cell = ni; break; }
                }
            }
            if (tree_cell != -1) {
                live.amount[tree_cell]--;
                g_bio_harvest++;
                int nw = live.npc_wood[id] + (trait == 2 ? 2 : 1);
                live.npc_wood[id] = (uint8_t)(nw > 12 ? 12 : nw);
                int tcx = tree_cell % GRID_W, tcy = tree_cell / GRID_W;
                spawn_particle_raw(tcx * 8 + 4, tcy * 8 + 4, lfsr_next_bits_raw(1) ? 1 : -1, -1, 5, 7);
                spawn_particle_raw(tcx * 8 + 3, tcy * 8 + 2, 0, -1, 5, 14);
                if (live.amount[tree_cell] == 0) {
                    live.resource[tree_cell] = 4;
                    live.tree_age[tree_cell] = 0;
                    /* Stump retains STUMP_BIO_VAL root biomass borrowed from soil pool */
                    if (g_bio_pool >= STUMP_BIO_VAL) g_bio_pool -= STUMP_BIO_VAL;
                    else { g_bio_init += (STUMP_BIO_VAL - g_bio_pool); g_bio_pool = 0u; }
                }
            }
        }
        // 3.D Auto-Building
        if (live.npc_hunger[id] < 140 && live.npc_wood[id] >= 2 && is_flat_buildable_c(live.terrain[cell]) &&
            (live.resource[cell] == 0 || live.resource[cell] == 4)) {
            int home_scent = live.pher_home[(tribe - 1) * PHER_CELLS + p_idx];
            int near_enemy = is_adj_rival_c(tx, ty, tribe) || live.pher_danger[p_idx] > 20;
            int wx, wy, has_w = find_adjacent_water_c(tx, ty, &wx, &wy);
            int arch_d = (trait == 3) ? 1 : 0;
            int dock_c = (trait == 0) ? 3 : 4;
            int house_c = 5 - arch_d, bridge_c = 3 - arch_d, hall_c = 7 - arch_d;
            int totem_c = (trait == 4) ? 5 : 7;
            if (b == BUILDING_NONE && has_w && live.npc_wood[id] >= dock_c && live.tribe_counts[BUILDING_DOCK][tribe] < 3 &&
                home_scent >= 16 && !has_nearby_building_c(tx, ty, BUILDING_DOCK, 7)) {
                live.npc_wood[id] -= (uint8_t)dock_c;
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_DOCK; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 220; live.building_hp[cell] = 200;
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 3, 0, -1, 8, 4);
                spawn_boat_c(tribe, wx * 16 + 8, wy * 16 + 8, live.npc_genes[id]);
            } else if (has_w && live.npc_wood[id] >= bridge_c) {
                int bc = wy * GRID_W + wx;
                if (live.terrain[bc] == TERRAIN_SHALLOW_WATER && live.building[bc] == BUILDING_NONE &&
                    is_narrow_channel_c(wx, wy) && !is_castle_moat_tile(wx, wy)) {
                    live.npc_wood[id] -= (uint8_t)bridge_c;
                    live.building[bc] = BUILDING_BRIDGE; live.owner[bc] = (uint8_t)tribe; live.building_hp[bc] = 160;
                    g_bridge_count++;
                    spawn_particle_raw(wx * 8 + 4, wy * 8 + 4, 0, -1, 6, 7);
                    spawn_event_bubble(BUB_BRIDGE, (uint8_t)tribe, wx * 8 + 4, wy * 8);
                }
            } else if (b == BUILDING_NONE && live.npc_wood[id] >= totem_c && live.tribe_counts[BUILDING_TOTEM][tribe] < 6 &&
                       live.territory[cell] == 0 && home_scent < 16 && is_far_from_totems_c(tx, ty, 16) &&
                       (role == 2 || g_exp >= 10 || trait == 4)) {
                live.npc_wood[id] -= (uint8_t)totem_c;
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_TOTEM; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 240; live.building_hp[cell] = 255;
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 10, 22);
            } else if (near_enemy && b == BUILDING_NONE && live.npc_wood[id] >= 3) {
                if (role == 3 || role == 1 || g_agg >= 8 || trait == 5) {
                    live.npc_wood[id] -= 3;
                    if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_PALISADE; live.owner[cell] = (uint8_t)tribe;
                    live.building_hp[cell] = (uint8_t)(trait == 3 ? 220 : 180);
                    spawn_particle_raw(tx * 8 + 4, ty * 8 + 4, 0, -1, 6, 7);
                }
            } else if (near_enemy && b == BUILDING_PALISADE && live.owner[cell] == tribe && live.npc_wood[id] >= 6 - arch_d) {
                live.npc_wood[id] -= (uint8_t)(6 - arch_d);
                live.building[cell] = BUILDING_TOWER; live.building_hp[cell] = 250;
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 8, 20);
            } else if (b == BUILDING_HALL && live.owner[cell] == tribe && live.tribe_counts[BUILDING_HOUSE][tribe] >= 2 &&
                       live.tribe_counts[BUILDING_CASTLE][tribe] < 2 &&
                       (live.npc_wood[id] >= 6 || live.tribe_wood_stock[tribe] >= 4)) {
                int cost = 6;
                if (live.npc_wood[id] >= cost) live.npc_wood[id] -= (uint8_t)cost;
                else { int fs = cost - live.npc_wood[id]; live.npc_wood[id] = 0; live.tribe_wood_stock[tribe] -= fs; if (live.tribe_wood_stock[tribe] < 0) live.tribe_wood_stock[tribe] = 0; }
                live.building[cell] = BUILDING_CASTLE; live.building_hp[cell] = 255; live.strength[cell] = 255;
                live.tribe_cap_x[tribe] = (uint8_t)tx; live.tribe_cap_y[tribe] = (uint8_t)ty;
                dig_castle_moat_c(tx, ty, tribe);
                spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 12, 22);
                spawn_particle_raw(tx * 8 + 2, ty * 8 - 2, -1, -1, 10, 31);
            } else if (b == BUILDING_NONE && home_scent >= 30 && live.tribe_pop[tribe] >= 14 &&
                       live.tribe_counts[BUILDING_HOUSE][tribe] + live.tribe_counts[BUILDING_HALL][tribe] + live.tribe_counts[BUILDING_CASTLE][tribe] >= 3 &&
                       (!has_any_rival_c((int)tribe, active_tribes) || live.tribe_counts[BUILDING_CASTLE][tribe] > 0) &&
                       live.tribe_counts[BUILDING_ARENA][tribe] < 1 && has_clear_spacing_c(tx, ty) &&
                       (live.npc_wood[id] >= 8 - arch_d || (live.npc_wood[id] >= 4 && live.tribe_wood_stock[tribe] >= 4))) {
                int cost = 8 - arch_d;
                if (live.npc_wood[id] >= cost) live.npc_wood[id] -= (uint8_t)cost;
                else { live.tribe_wood_stock[tribe] -= (cost - live.npc_wood[id]); if (live.tribe_wood_stock[tribe] < 0) live.tribe_wood_stock[tribe] = 0; live.npc_wood[id] = 0; }
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_ARENA; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 240; live.building_hp[cell] = 230;
                spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 10, 22);
            } else if (b == BUILDING_NONE && home_scent >= 30 && live.tribe_pop[tribe] >= 16 &&
                       live.tribe_counts[BUILDING_HOUSE][tribe] + live.tribe_counts[BUILDING_HALL][tribe] + live.tribe_counts[BUILDING_CASTLE][tribe] >= 4 &&
                       (!has_any_rival_c((int)tribe, active_tribes) || live.tribe_counts[BUILDING_ARENA][tribe] > 0) &&
                       live.tribe_counts[BUILDING_THEATER][tribe] < 1 && has_clear_spacing_c(tx, ty) &&
                       (live.npc_wood[id] >= 8 - arch_d || (live.npc_wood[id] >= 4 && live.tribe_wood_stock[tribe] >= 4))) {
                int cost = 8 - arch_d;
                if (live.npc_wood[id] >= cost) live.npc_wood[id] -= (uint8_t)cost;
                else { live.tribe_wood_stock[tribe] -= (cost - live.npc_wood[id]); if (live.tribe_wood_stock[tribe] < 0) live.tribe_wood_stock[tribe] = 0; live.npc_wood[id] = 0; }
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_THEATER; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 240; live.building_hp[cell] = 220;
                spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 10, 30);
            } else if (b == BUILDING_NONE && home_scent >= 28 && (live.tribe_pop[tribe] >= 12 || live.tribe_sick[tribe] >= 2) &&
                       live.tribe_counts[BUILDING_HOSPITAL][tribe] < 2 && has_clear_spacing_c(tx, ty) &&
                       !has_nearby_building_c(tx, ty, BUILDING_HOSPITAL, 10) &&
                       (live.npc_wood[id] >= 7 - arch_d || (live.npc_wood[id] >= 3 && live.tribe_wood_stock[tribe] >= 4))) {
                int cost = 7 - arch_d;
                if (live.npc_wood[id] >= cost) live.npc_wood[id] -= (uint8_t)cost;
                else { live.tribe_wood_stock[tribe] -= (cost - live.npc_wood[id]); if (live.tribe_wood_stock[tribe] < 0) live.tribe_wood_stock[tribe] = 0; live.npc_wood[id] = 0; }
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_HOSPITAL; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 230; live.building_hp[cell] = 220;
                spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 10, 4);
            } else if (b == BUILDING_NONE && home_scent >= 28 && live.tribe_pop[tribe] >= 13 &&
                       live.tribe_counts[BUILDING_HOUSE][tribe] + live.tribe_counts[BUILDING_HALL][tribe] >= 2 &&
                       live.tribe_counts[BUILDING_LIBRARY][tribe] < 2 && has_clear_spacing_c(tx, ty) &&
                       !has_nearby_building_c(tx, ty, BUILDING_LIBRARY, 10) &&
                       (live.npc_wood[id] >= 8 - arch_d || (live.npc_wood[id] >= 4 && live.tribe_wood_stock[tribe] >= 4))) {
                int cost = 8 - arch_d;
                if (live.npc_wood[id] >= cost) live.npc_wood[id] -= (uint8_t)cost;
                else { live.tribe_wood_stock[tribe] -= (cost - live.npc_wood[id]); if (live.tribe_wood_stock[tribe] < 0) live.tribe_wood_stock[tribe] = 0; live.npc_wood[id] = 0; }
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_LIBRARY; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 235; live.building_hp[cell] = 225;
                spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 10, 29);
            } else if (b == BUILDING_NONE && home_scent >= 26 && live.tribe_pop[tribe] >= 18 &&
                       (live.tribe_counts[BUILDING_CASTLE][tribe] > 0 || live.tribe_counts[BUILDING_HALL][tribe] > 0) &&
                       live.tribe_counts[BUILDING_COLOSSEUM][tribe] < 1 && has_clear_spacing_c(tx, ty) &&
                       (live.npc_wood[id] >= 10 - arch_d || (live.npc_wood[id] >= 5 && live.tribe_wood_stock[tribe] >= 5))) {
                int cost = 10 - arch_d;
                if (live.npc_wood[id] >= cost) live.npc_wood[id] -= (uint8_t)cost;
                else { live.tribe_wood_stock[tribe] -= (cost - live.npc_wood[id]); if (live.tribe_wood_stock[tribe] < 0) live.tribe_wood_stock[tribe] = 0; live.npc_wood[id] = 0; }
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_COLOSSEUM; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 245; live.building_hp[cell] = 245;
                spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 12, 22);
            } else if (b == BUILDING_NONE && live.tribe_tree_attitude[tribe] >= 10 && live.tribe_counts[BUILDING_SHRINE][tribe] < 2 &&
                       (home_scent >= 24 || abs_i32(tx - wtx) + abs_i32(ty - wty) <= 14) &&
                       (abs_i32(tx - wtx) + abs_i32(ty - wty) >= 3) && has_clear_spacing_c(tx, ty) &&
                       !has_nearby_building_c(tx, ty, BUILDING_SHRINE, 6) && live.npc_wood[id] >= 6 - arch_d) {
                live.npc_wood[id] -= (uint8_t)(6 - arch_d);
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_SHRINE; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 235; live.building_hp[cell] = 235;
                live.tribe_tree_attitude[tribe] = (int8_t)clamp_i32((int)live.tribe_tree_attitude[tribe] + 8, -100, 100);
                wt_vit = clamp_i32(wt_vit + 18, 0, 1000);
                set_i32_atom(ctx, world, atoms.worldTreeVitality, wt_vit);
                spawn_particle_raw(tx * 8 + 4, ty * 8, 0, -1, 10, 22);
            } else if (b == BUILDING_HOUSE && live.owner[cell] == tribe && live.npc_wood[id] >= hall_c &&
                       live.tribe_counts[BUILDING_HOUSE][tribe] >= 3 && live.tribe_counts[BUILDING_HALL][tribe] < 4 &&
                       live.tribe_pop[tribe] + 2 >= live.tribe_housing_cap[tribe]) {
                live.npc_wood[id] -= (uint8_t)hall_c;
                live.building[cell] = BUILDING_HALL; live.building_hp[cell] = 250;
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 2, 0, -1, 9, 31);
            } else if (b == BUILDING_NONE && home_scent >= 36 && live.npc_wood[id] >= house_c &&
                       live.tribe_counts[BUILDING_HOUSE][tribe] < (live.tribe_pop[tribe] / 3) + 2 &&
                       live.tribe_pop[tribe] + 3 >= live.tribe_housing_cap[tribe] && has_clear_spacing_c(tx, ty) &&
                       !has_nearby_building_c(tx, ty, BUILDING_HOUSE, 1)) {
                live.npc_wood[id] -= (uint8_t)house_c;
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_HOUSE; live.owner[cell] = (uint8_t)tribe;
                live.territory[cell] = (uint8_t)tribe; live.strength[cell] = 210; live.building_hp[cell] = 200;
                clear_trees_around(tx, ty, 2);
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 3, 0, -1, 7, 20);
            } else if (b == BUILDING_NONE && home_scent >= 32 && live.npc_wood[id] >= 3 &&
                       (live.terrain[cell] == TERRAIN_FERTILE || live.tribe_counts[BUILDING_FARM][tribe] * 3 < live.tribe_pop[tribe]) &&
                       g_dil >= 4) {
                live.npc_wood[id] -= 3;
                if (live.resource[cell] == RESOURCE_TREE) g_bio_pool += live.amount[cell]; else if (live.resource[cell] == 4u) g_bio_pool += STUMP_BIO_VAL; live.resource[cell] = 0; live.building[cell] = BUILDING_FARM; live.owner[cell] = (uint8_t)tribe;
                live.farm[cell] = 3; live.building_hp[cell] = 120;
                spawn_particle_raw(tx * 8 + 4, ty * 8 + 4, 0, -1, 6, 14);
            }
        }
        // 3.D2 Quarrying stone at mountain/rock foothills (terraces terrain & builds tribe stone stock)
        if ((role == 1u || role == 0u) && live.npc_sick[id] == 0 && ((tick + (uint32_t)id) & 7u) == 0u) {
            int q_found = -1;
            int dirs[4][2] = {{0,0},{1,0},{-1,0},{0,1}};
            for (int k = 0; k < 4; k++) {
                int qx = tx + dirs[k][0], qy = ty + dirs[k][1];
                if (qx < 0 || qx >= GRID_W || qy < 0 || qy >= GRID_H) continue;
                int qi = qy * GRID_W + qx;
                if (live.building[qi] == 0 && (live.terrain[qi] >= 4u || live.resource[qi] == 3u)) {
                    q_found = qi;
                    break;
                }
            }
            if (q_found >= 0) {
                uint8_t ql = g_quarry_lvl[q_found];
                if (!(ql & 0x80u)) {
                    if (ql < 4u) {
                        g_quarry_lvl[q_found] = (uint8_t)(ql + 1u);
                    }
                    if (g_quarry_lvl[q_found] >= 4u) {
                        /* V11: Mass-conserving Move Mountains — lower terrain elevation by 1 into g_mass_pool! */
                        uint8_t old_tv = live.terrain[q_found];
                        if (old_tv > 3u) {
                            live.terrain[q_found] = (uint8_t)(old_tv - 1u);
                            g_mass_dug++;
                            g_mass_pool++;
                            g_quarry_lvl[q_found] = 0u;
                        } else {
                            g_quarry_lvl[q_found] = 0x84u;
                            live.building[q_found] = BUILDING_FARM;
                            live.owner[q_found] = (uint8_t)tribe;
                            live.farm[q_found] = 3;
                            live.building_hp[q_found] = 120;
                            g_terrace_count++;
                        }
                    }
                }
                g_tribe_stone[tribe]++;
                spawn_particle_raw((q_found % GRID_W) * 8 + 4, (q_found / GRID_W) * 8 + 4, 0, -1, 6, 18);
            }
        }
        // 3.E Reproduction (Dynamic carrying-capacity curve: prevents extinction at low pop, slows near cap)
        int breed_cut = 96 - (g_brd - 7) * 3;
        int eco_ok = eco_load < 75 ? 1 : (eco_load < 95 ? (lfsr_next_bits_raw(1) == 0) : (eco_load < 112 ? (lfsr_next_bits_raw(3) == 0) : 0));
        int shelter_ok = (live.tribe_pop[tribe] <= live.tribe_housing_cap[tribe] + 6) || (lfsr_next_bits_raw(1) == 0);
        if (!repro_lock && eco_ok && shelter_ok && live.npc_age[id] >= NPC_CHILD_AGE_TICKS && live.npc_sick[id] == 0 &&
            live.npc_cooldown[id] == 0 && live.npc_hunger[id] < breed_cut && total_pop < MAX_NPCS) {
            int mate = find_nearby_mate_c(id, tx, ty, tribe);
            if (mate != -1 && live.npc_age[mate] >= NPC_CHILD_AGE_TICKS) {
                int cap = live.tribe_housing_cap[tribe] * 2 + 24;
                if (cap < 36) cap = 36;
                if (cap > (int)g_pop_cap) cap = (int)g_pop_cap; /* V23: strictly enforce global pop cap */
                int low_pop = (total_pop < 20) || (total_pop * 100 < cap * 40);
                int conceive = 0;
                uint8_t cd_ok = 130, cd_fail = 45;
                if (low_pop && total_pop < (int32_t)g_pop_cap) {
                    conceive = 1;
                    cd_ok = 85;
                } else if (total_pop < (int32_t)g_pop_cap && total_pop * 100 < cap * 80) {
                    conceive = (lfsr_next_range_raw(3) != 0); // ~2/3 steady growth
                    cd_ok = 130;
                    cd_fail = 45;
                } else if (total_pop < (int32_t)g_pop_cap && live.tribe_pop[tribe] < (int16_t)(g_pop_cap / 4u + 8u)) {
                    conceive = (lfsr_next_range_raw(3) == 0); // ~1/3 tapering near cap
                    cd_ok = 175;
                    cd_fail = 90;
                } else {
                    conceive = 0; // V22: strict ecological population cap!
                    cd_ok = 180;
                    cd_fail = 140;
                }
                if (!conceive) {
                    live.npc_cooldown[id] = cd_fail;
                    live.npc_cooldown[mate] = cd_fail;
                } else {
                    uint16_t cg = mutate_genes_c(live.npc_genes[id], live.npc_genes[mate]);
                    unsigned cr = pick_role_from_genes_c(cg, trait);
                    int cid = spawn_npc_c(tribe, cr, live.npc_x[id], live.npc_y[id], cg, 1);
                    if (cid != -1) {
                        int nh = live.npc_hunger[id] + 45;
                        live.npc_hunger[id] = (uint8_t)(nh > 255 ? 255 : nh);
                        live.npc_cooldown[id] = cd_ok;
                        live.npc_cooldown[mate] = cd_ok;
                        live.tribe_pop[tribe]++;
                        total_pop++;
                        live.tribe_births[tribe]++;
                        spawn_particle_raw(tx * 8 + 4, ty * 8 + 1, 0, -1, 9, 31);
                    }
                }
            }
        }
        if (live.npc_alive[id] == 0) continue;

        // 4. Emergent FSM intent
        int famine = live.tribe_food_stock[tribe] < live.tribe_pop[tribe];
        int has_civic = live.tribe_counts[BUILDING_ARENA][tribe] > 0 || live.tribe_counts[BUILDING_THEATER][tribe] > 0;
        int wt_dist = abs_i32(tx - wtx) + abs_i32(ty - wty);
        int wt_pull = WT_AURA[wt_stage < 5 ? wt_stage : 4] + 22;
        int att = live.tribe_tree_attitude[tribe];
        int wants_rest = live.npc_sick[id] > 0 || live.npc_hp[id] < 58 || live.npc_energy[id] < 65 ||
            (celestial == CELESTIAL_ECLIPSE && role != 3) || (day_phase == 2 && live.npc_energy[id] < 120 && role != 3);
        int still_rest = (live.npc_state[id] == NPC_STATE_REST) && (live.npc_energy[id] < 220 || live.npc_sick[id] > 0 || live.npc_hp[id] < 85);
        int wants_celeb = has_civic && !famine && live.npc_hunger[id] < 105 && live.npc_sick[id] == 0 &&
            (day_phase == 2 || celestial == 2 || (world_peace && (((unsigned)id + (tick >> 6)) & 7u) == 0u));
        int keep_w = (live.npc_state[id] == NPC_STATE_WORSHIP) && live.npc_energy[id] > 70 && live.npc_hunger[id] < 135;
        int start_w = !is_child && wtx > 0 && live.npc_hunger[id] < 115 && live.npc_energy[id] > 110 &&
            (att >= 6 || (att >= -4 && g_agg <= 5)) && (wt_dist <= wt_pull || role == 2) && (((unsigned)id + (tick >> 7)) & 7u) == 0u;
        int keep_ex = (live.npc_state[id] == NPC_STATE_EXPLOIT) && live.npc_wood[id] < 8 && live.npc_energy[id] > 70 && wt_vit >= 20;
        int start_ex = !is_child && wtx > 0 && wt_vit >= 28 && live.npc_wood[id] < 6 && live.npc_hunger[id] < 135 &&
            (att <= -6 || (g_agg >= 10 && live.tribe_wood_stock[tribe] < 18)) && (wt_dist <= wt_pull || role == 0 || role == 2) && (((unsigned)id + (tick >> 7)) & 7u) == 1u;

        if (live.npc_hunger[id] >= 145) live.npc_state[id] = 1;
        else if (keep_w && wt_dist <= 4) live.npc_state[id] = NPC_STATE_WORSHIP;
        else if (wants_rest || still_rest) live.npc_state[id] = NPC_STATE_REST;
        else if (wants_celeb) live.npc_state[id] = 9;
        else if (is_child) live.npc_state[id] = 6;
        else if (role == 3 && (live.pher_danger[p_idx] > 10 || (att >= 16 && wt_wrath >= 30))) live.npc_state[id] = 5;
        else if ((role == 3 || (g_agg >= 11 && trait == 5)) && has_any_rival_c((int)tribe, active_tribes) &&
                 live.npc_hunger[id] < 110 && live.npc_energy[id] > 130 && live.npc_food[id] < 3) live.npc_state[id] = 8;
        else if (keep_w || start_w) live.npc_state[id] = NPC_STATE_WORSHIP;
        else if (keep_ex || start_ex) live.npc_state[id] = NPC_STATE_EXPLOIT;
        else if (live.npc_wood[id] >= 5 || live.npc_food[id] >= 4) {
            if (role == 2 && g_exp >= 9 && live.npc_wood[id] >= 7) live.npc_state[id] = 4;
            else live.npc_state[id] = (role == 1 || live.npc_wood[id] >= 3) ? 3 : 6;
        } else if (famine && role != 3 && live.npc_food[id] < 3) live.npc_state[id] = 1;
        else if (role == 2 || (g_exp >= 11 && live.npc_hunger[id] < 110)) live.npc_state[id] = 4;
        else if (role == 1 && live.npc_wood[id] < 6) live.npc_state[id] = 2;
        else if (role == 0) live.npc_state[id] = (live.tribe_food_stock[tribe] < live.tribe_pop[tribe] * 2) ? 1 : 2;
        else live.npc_state[id] = 0;

        // 5. Steer & move
        if ((live.npc_state[id] == NPC_STATE_REST && at_home) || (live.npc_state[id] == 9 && at_civic && (tick & 3u) != 0u)) {
            live.npc_vx[id] = 0; live.npc_vy[id] = 0; continue;
        }
        steer_and_move_c(id, tx, ty, cell, tribe, role, trait, g_exp, wtx, wty, wt_wrath);
    }
    set_i32_atom(ctx, world, atoms.totalPop, total_pop);
    return JS_UNDEFINED;
}

static JSValue recompute_counts(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)argc; (void)argv;
    const size_t t_bytes = 2 * (MAX_TRIBES + 1);
    memset(live.tribe_pop, 0, t_bytes);
    memset(live.tribe_boats, 0, t_bytes);
    memset(live.tribe_dogs, 0, t_bytes);
    memset(live.tribe_sick, 0, t_bytes);
    memset(live.tribe_resting, 0, t_bytes);
    memset(live.territory_counts, 0, t_bytes);
    for (unsigned b = 0; b <= BUILDING_SHRINE; b++) {
        if (live.tribe_counts[b] && b != BUILDING_TOWER) memset(live.tribe_counts[b], 0, t_bytes);
    }

    int32_t pop = 0, sick = 0, resting = 0, worshippers = 0, exploiters = 0;
    const uint8_t *nalive = live.npc_alive, *ntribe = live.npc_tribe, *nsick = live.npc_sick, *nstate = live.npc_state;
    for (unsigned id = 0; id < MAX_NPCS; id++) {
        if (nalive[id] == 1) {
            pop++;
            unsigned tr = ntribe[id];
            live.tribe_pop[tr]++;
            if (nsick[id] > 0) { sick++; live.tribe_sick[tr]++; }
            unsigned st = nstate[id];
            if (st == NPC_STATE_REST) { resting++; live.tribe_resting[tr]++; }
            else if (st == NPC_STATE_WORSHIP) worshippers++;
            else if (st == NPC_STATE_EXPLOIT) exploiters++;
        }
    }

    int32_t deer = 0, wolves = 0, dogs = 0, fish = 0;
    const uint8_t *aalive = live.anim_alive, *asp = live.anim_species, *atribe = live.anim_tribe;
    for (unsigned aid = 0; aid < MAX_ANIMALS; aid++) {
        if (aalive[aid] == 0) continue;
        unsigned sp = asp[aid];
        if (sp == ANIMAL_DEER) deer++;
        else if (sp == ANIMAL_WOLF) wolves++;
        else if (sp == ANIMAL_DOG) {
            dogs++;
            unsigned tr = atribe[aid];
            if (tr >= 1 && tr <= MAX_TRIBES) live.tribe_dogs[tr]++;
        } else if (sp == ANIMAL_FISH) fish++;
    }

    int32_t boats = 0;
    const uint8_t *balive = live.boat_alive, *btribe = live.boat_tribe;
    for (unsigned bid = 0; bid < MAX_BOATS; bid++) {
        if (balive[bid] == 1) {
            boats++;
            unsigned tr = btribe[bid];
            if (tr >= 1 && tr <= MAX_TRIBES) live.tribe_boats[tr]++;
        }
    }

    unsigned totals[BUILDING_SHRINE + 1] = {0}, fires = 0, eco = 0;
    unsigned stage = field_atom(ctx, world, atoms.worldTreeStage);
    const uint8_t *terrain = live.terrain, *res = live.resource, *amt = live.amount;
    const uint8_t *bldg = live.building, *own = live.owner, *terr = live.territory, *fire = live.fire;
    for (unsigned i = 0; i < GRID_CELLS; i++) {
        unsigned kind = terrain[i], resource = res[i], b = bldg[i], o = own[i], t = terr[i];
        fires += fire[i] > 0;
        if (kind == TERRAIN_FERTILE) eco += 3;
        else if (kind == TERRAIN_GRASS || kind == TERRAIN_SHALLOW_WATER) eco++;
        if (resource == RESOURCE_TREE && amt[i] > 0) eco += 2;
        else if (resource == RESOURCE_BERRY && amt[i] > 0) eco += 6;
        else if (resource == RESOURCE_WORLD_TREE) eco += 40 + stage * 65;
        if (t >= 1 && t <= MAX_TRIBES) live.territory_counts[t]++;
        if (b != BUILDING_NONE) {
            switch (b) {
                case BUILDING_FARM: eco += 8; break;
                case BUILDING_DOCK: eco += 5; break;
                case BUILDING_LIBRARY: eco += 6; break;
                case BUILDING_HOSPITAL: eco += 4; break;
                case BUILDING_SHRINE: eco += 10; break;
            }
            if (b == BUILDING_BRIDGE) totals[b]++;
            if (o >= 1 && o <= MAX_TRIBES && b <= BUILDING_SHRINE && live.tribe_counts[b]) {
                live.tribe_counts[b][o]++;
                if (b != BUILDING_BRIDGE) totals[b]++;
            }
        }
    }

    int32_t eco_cap = (int32_t)(eco >> 5);
    if (field_atom(ctx, world, atoms.greatDroughtTimer) > 0) eco_cap -= eco_cap >> 2;
    if (bool_atom(ctx, world, atoms.locustActive)) eco_cap -= eco_cap >> 3;
    eco_cap -= (int32_t)fires * 2;
    eco_cap = clamp_i32(eco_cap, 80, MAX_NPCS + MAX_ANIMALS);
    int32_t total_creatures = pop + deer + wolves + dogs + fish;
    int32_t eco_load = (total_creatures * 100) / (eco_cap > 1 ? eco_cap : 1);
    if (eco_load > 250) eco_load = 250;

    unsigned active_tribes = field_atom(ctx, world, atoms.activeTribeCount);
    int any_rival = 0;
    const uint8_t *dip = live.diplomacy;
    const int16_t *totems = live.tribe_counts[BUILDING_TOTEM];
    const int16_t *houses = live.tribe_counts[BUILDING_HOUSE];
    const int16_t *halls = live.tribe_counts[BUILDING_HALL];
    const int16_t *castles = live.tribe_counts[BUILDING_CASTLE];
    for (unsigned t = 1; t <= active_tribes; t++) {
        int32_t tot = totems[t] > 1 ? totems[t] : 1;
        live.tribe_housing_cap[t] = (int16_t)(tot * BASE_HOUSING_PER_TOTEM +
            houses[t] * HOUSING_PER_HOUSE +
            halls[t] * HOUSING_PER_HALL +
            castles[t] * HOUSING_PER_CASTLE);
        for (unsigned o = t + 1; o <= active_tribes; o++) {
            if (dip[t * (MAX_TRIBES + 1) + o] == DIPLOMACY_RIVAL) any_rival = 1;
        }
    }

    set_i32_atom(ctx, world, atoms.totalPop, pop);
    set_i32_atom(ctx, world, atoms.totalSickNpcs, sick);
    set_i32_atom(ctx, world, atoms.totalRestingNpcs, resting);
    set_i32_atom(ctx, world, atoms.totalWorshippers, worshippers);
    set_i32_atom(ctx, world, atoms.totalExploiters, exploiters);
    set_i32_atom(ctx, world, atoms.deerCount, deer);
    set_i32_atom(ctx, world, atoms.wolfCount, wolves);
    set_i32_atom(ctx, world, atoms.dogCount, dogs);
    set_i32_atom(ctx, world, atoms.fishCount, fish);
    set_i32_atom(ctx, world, atoms.boatCount, boats);
    set_i32_atom(ctx, world, atoms.activeFires, (int32_t)fires);
    for (unsigned b = 0; b <= BUILDING_SHRINE; b++) {
        if (atoms.total_building[b] != JS_ATOM_NULL) set_i32_atom(ctx, world, atoms.total_building[b], (int32_t)totals[b]);
    }
    set_i32_atom(ctx, world, atoms.ecologicalCapacity, eco_cap);
    set_i32_atom(ctx, world, atoms.totalCreatures, total_creatures);
    set_i32_atom(ctx, world, atoms.ecologicalLoadPct, eco_load);
    JS_SetProperty(ctx, world, atoms.worldAtPeace, JS_NewBool(ctx, !any_rival));
    return JS_UNDEFINED;
}

static void diffuse(uint8_t *in, uint8_t *out, unsigned decay) {
    for (unsigned y = 1; y < PHER_H - 1; y++) for (unsigned x = 1; x < PHER_W - 1; x++) {
        unsigned i = y * PHER_W + x;
        unsigned v = (in[i] * 4 + in[i - 1] + in[i + 1] + in[i - PHER_W] + in[i + PHER_W]) >> 3;
        out[i] = (uint8_t)(v > decay ? v - decay : 0);
    }
}

static JSValue update_pheromones(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)argc; (void)argv;
    uint8_t *food = live.pher_food, *food_tmp = live.pher_food_tmp;
    uint8_t *danger = live.pher_danger, *danger_tmp = live.pher_danger_tmp;
    uint8_t *home = live.pher_home, *home_tmp = live.pher_home_tmp;
    unsigned tribes = field_atom(ctx, world, atoms.activeTribeCount);
    for (unsigned y = 0; y < GRID_H; y++) {
        unsigned row = y * GRID_W, py_row = (y >> 1) * PHER_W;
        for (unsigned x = 0; x < GRID_W; x++) {
            unsigned i = row + x, pi = py_row + (x >> 1), b = live.building[i], o = live.owner[i];
            if ((live.resource[i] == RESOURCE_BERRY && live.amount[i] > 0) || (b == BUILDING_FARM && live.farm[i] >= 8)) {
                if (food[pi] < PHER_FOOD_DEPOSIT) food[pi] = PHER_FOOD_DEPOSIT;
            }
            if ((b == BUILDING_TOTEM || b == BUILDING_HOUSE || b == BUILDING_HALL || b == BUILDING_CASTLE) && o >= 1 && o <= MAX_TRIBES) {
                unsigned home_i = (o - 1) * PHER_CELLS + pi;
                unsigned v = (b == BUILDING_CASTLE || b == BUILDING_TOTEM) ? PHER_HOME_DEPOSIT : 175u;
                if (home[home_i] < v) home[home_i] = (uint8_t)v;
            }
        }
    }
    diffuse(food, food_tmp, 3);
    diffuse(danger, danger_tmp, 7);
    memcpy(food, food_tmp, PHER_CELLS);
    memcpy(danger, danger_tmp, PHER_CELLS);
    for (unsigned t = 0; t < tribes; t++) diffuse(home + t * PHER_CELLS, home_tmp + t * PHER_CELLS, 2);
    memcpy(home, home_tmp, PHER_CELLS * MAX_TRIBES);
    return JS_UNDEFINED;
}

static JSValue update_territory(JSContext *ctx, JSValueConst world, int argc, JSValueConst *argv) {
    (void)ctx; (void)world; (void)argc; (void)argv;
    for (unsigned y = 1; y < GRID_H - 1; y++) for (unsigned x = 1; x < GRID_W - 1; x++) {
        unsigned i = y * GRID_W + x, b = live.building[i], own = live.owner[i];
        if (b != BUILDING_NONE && own >= 1 && own <= MAX_TRIBES) {
            live.territory[i] = (uint8_t)own;
            unsigned anchor = (b == BUILDING_TOTEM || b == BUILDING_HALL) ? 250u :
                (b == BUILDING_TOWER || b == BUILDING_HOUSE || b == BUILDING_DOCK) ? 215u : (b == BUILDING_PALISADE ? 190u : 160u);
            if (live.strength[i] < anchor) live.strength[i] = (uint8_t)anchor;
        }
        unsigned str = live.strength[i], terr = live.territory[i];
        if (str > 38 && terr >= 1 && terr <= MAX_TRIBES) {
            unsigned spread = str - 24, neighbors[4] = { i + 1, i - 1, i + GRID_W, i - GRID_W };
            for (unsigned d = 0; d < 4; d++) {
                unsigned n = neighbors[d], kind = live.terrain[n], building = live.building[n];
                if (building != BUILDING_BRIDGE && building != BUILDING_DOCK &&
                    kind != TERRAIN_SAND && kind != TERRAIN_GRASS && kind != TERRAIN_FERTILE) continue;
                if (live.territory[n] == terr) { if (live.strength[n] < spread) live.strength[n] = (uint8_t)spread; }
                else if ((unsigned)live.strength[n] + 16 < spread) { live.territory[n] = (uint8_t)terr; live.strength[n] = (uint8_t)(spread - 10); }
            }
        } else if (str > 0 && b == BUILDING_NONE) {
            live.strength[i] = (uint8_t)(str > 1 ? str - 1 : 0);
            if (live.strength[i] == 0) live.territory[i] = 0;
        }
    }
    return JS_UNDEFINED;
}

static int classify_local_weather_c(int moist, int temp) {
    if (moist >= 198 && temp >= 120) return 3; // STORM
    if (moist >= 162) return 2;                // RAIN
    if (moist <= 78 && temp >= 150) return 4;  // DROUGHT
    if (moist >= 118 && moist < 162 && temp < 160) return 1; // BREEZE
    return 0; // CLEAR
}

static void update_regional_weather_c(void) {
    uint8_t next_moist[WEATHER_CELLS];
    uint8_t next_temp[WEATHER_CELLS];
    for (int wy = 0; wy < 5; wy++) {
        for (int wx = 0; wx < WEATHER_W; wx++) {
            int i = wy * WEATHER_W + wx;
            int west = wy * WEATHER_W + ((wx + WEATHER_W - 1) % WEATHER_W);
            int north = ((wy + 4) % 5) * WEATHER_W + wx;
            int adv_m = (live.weather_moisture[i] * 4 + live.weather_moisture[west] * 3 + live.weather_moisture[north]) >> 3;
            int dm = (int)lfsr_next_range_raw(49) - 24;
            next_moist[i] = (uint8_t)clamp_i32(adv_m + dm, 30, 240);
            int adv_t = (live.weather_temp[i] * 5 + live.weather_temp[west] * 2 + live.weather_temp[north]) >> 3;
            int dt = (int)lfsr_next_range_raw(25) - 12;
            next_temp[i] = (uint8_t)clamp_i32(adv_t + dt, 45, 235);
        }
    }
    memcpy(live.weather_moisture, next_moist, WEATHER_CELLS);
    memcpy(live.weather_temp, next_temp, WEATHER_CELLS);
    for (int i = 0; i < WEATHER_CELLS; i++) {
        live.weather[i] = (uint8_t)classify_local_weather_c(live.weather_moisture[i], live.weather_temp[i]);
    }
}

static void fire_watchtower_c(JSContext *ctx, JSValueConst world, int tx, int ty, unsigned own, int range, int base_dmg) {
    int y0 = ty - range; if (y0 < 0) y0 = 0;
    int y1 = ty + range; if (y1 >= GRID_H) y1 = GRID_H - 1;
    int x0 = tx - range; if (x0 < 0) x0 = 0;
    int x1 = tx + range; if (x1 >= GRID_W) x1 = GRID_W - 1;
    for (int ny = y0; ny <= y1; ny++) {
        int row = ny * GRID_W;
        for (int nx = x0; nx <= x1; nx++) {
            int nid = live.tile_npc_head[row + nx];
            while (nid != -1) {
                unsigned other = live.npc_tribe[nid];
                if (live.npc_alive[nid] == 1 && other != own && get_dip_c((int)own, (int)other) != 1) {
                    int dmg = (live.tribe_trait[own] == 5) ? base_dmg + 4 : base_dmg;
                    if (live.npc_hp[nid] <= dmg) {
                        kill_npc_c(ctx, world, nid);
                    } else {
                        live.npc_hp[nid] = (uint8_t)(live.npc_hp[nid] - dmg);
                        live.npc_flash[nid] = 5;
                    }
                    live.tribe_skirmishes[own]++;
                    live.pher_danger[(ny >> 1) * PHER_W + (nx >> 1)] = 240;
                    spawn_particle_raw(live.npc_x[nid] >> 1, live.npc_y[nid] >> 1, 0, -1, 6, 31);
                    return;
                }
                nid = live.npc_next_in_tile[nid];
            }
        }
    }
}

static int is_far_from_all_totems_c(int tx, int ty, int min_dist) {
    int min_sq = min_dist * min_dist;
    for (int y = 0; y < GRID_H; y++) {
        int row = y * GRID_W;
        for (int x = 0; x < GRID_W; x++) {
            if (live.building[row + x] == BUILDING_TOTEM) {
                int dx = x - tx, dy = y - ty;
                if (dx * dx + dy * dy < min_sq) return 0;
            }
        }
    }
    return 1;
}

static void synthesize_tribe_identity_c(unsigned slot) {
    (void)lfsr_next_range_raw(18); // pIdx
    (void)lfsr_next_range_raw(6);  // sIdx
    (void)lfsr_next_range_raw(12); // lIdx
    unsigned trait = (slot - 1u + lfsr_next_range_raw(6)) % 6u;
    live.tribe_trait[slot] = (uint8_t)trait;
    int trait_base = (trait == 1 || trait == 4) ? 18 : ((trait == 3 || trait == 5 || trait == 2) ? -16 : 4);
    live.tribe_tree_attitude[slot] = (int8_t)clamp_i32(trait_base + (int)lfsr_next_range_raw(25) - 12, -80, 80);
    live.tribe_active[slot] = 1;
}

static void update_farms_and_buildings_c(JSContext *ctx, JSValueConst world, uint32_t tick) {
    int half_tick = (tick % 14u) == 0u;
    int active_tribes = i32_atom(ctx, world, atoms.activeTribeCount);
    uint32_t cel_ev = field_atom(ctx, world, atoms.celestialEvent);
    int32_t wt_vit = i32_atom(ctx, world, atoms.worldTreeVitality);
    int32_t wt_wrath = i32_atom(ctx, world, atoms.worldTreeWrath);
    int wt_changed = 0;
    const int limit = (GRID_H - 1) * GRID_W;
    for (int i = GRID_W + 1; i < limit; ) {
        int y = i / GRID_W, x = i - y * GRID_W;
        if (x == 0) { x = 1; i++; }
        else if (x == GRID_W - 1) { x = 1; i += 2; continue; }
        unsigned b = live.building[i];
        if (b != BUILDING_NONE && b != BUILDING_ROAD && b != BUILDING_BRIDGE) {
            unsigned own = live.owner[i];
            unsigned lw = local_weather_c(x, y);
            if (b == BUILDING_FARM) {
                int is_wet = (lw == 2 || lw == 3 || cel_ev == 2);
                int is_agrarian = (own >= 1 && live.tribe_trait[own] == 1);
                int has_lib = (own >= 1 && live.tribe_counts[BUILDING_LIBRARY][own] > 0);
                int should_grow = is_wet ? 1 : (lw == WEATHER_DROUGHT ? (half_tick && lfsr_next_bits_raw(1) == 0) : half_tick);
                if (should_grow && live.farm[i] < 15) {
                    int step = (live.terrain[i] == TERRAIN_FERTILE ? 2 : 1) +
                        (is_agrarian ? 1 : 0) +
                        (has_lib && lfsr_next_bits_raw(1) == 0 ? 1 : 0);
                    live.farm[i] = (uint8_t)min_u(15, live.farm[i] + (unsigned)step);
                }
            } else if (half_tick && b == BUILDING_HOSPITAL && own >= 1 && own <= MAX_TRIBES) {
                if (lfsr_next_bits_raw(2) == 0) spawn_particle_raw(x * 8 + 4, y * 8 - 1, 0, -1, 7, 4);
            } else if (half_tick && b == BUILDING_LIBRARY && own >= 1 && own <= MAX_TRIBES) {
                if (lfsr_next_bits_raw(3) == 0) spawn_particle_raw(x * 8 + 4, y * 8 - 2, 0, -1, 7, 29);
                if (lfsr_next_range_raw(520) == 0) {
                    for (int o = 1; o <= active_tribes; o++) {
                        if (o == (int)own) continue;
                        if (get_dip_c((int)own, o) == 0) { set_dip_c((int)own, o, 1); break; }
                    }
                }
            } else if (half_tick && b == BUILDING_COLOSSEUM && own >= 1 && own <= MAX_TRIBES) {
                if (lfsr_next_bits_raw(2) == 0) {
                    int32_t px = x * 8 + 3 + (int32_t)lfsr_next_bits_raw(2);
                    int32_t vx = lfsr_next_bits_raw(1) ? 1 : -1;
                    int32_t col = lfsr_next_bits_raw(1) == 0 ? 22 : 24;
                    spawn_particle_raw(px, y * 8, vx, -1, 7, col);
                }
                if (lfsr_next_range_raw(480) == 0) {
                    for (int o = 1; o <= active_tribes; o++) {
                        if (o != (int)own && get_dip_c((int)own, o) == DIPLOMACY_RIVAL) { set_dip_c((int)own, o, 0); break; }
                    }
                }
            } else if (half_tick && (b == BUILDING_ARENA || b == BUILDING_THEATER) && own >= 1 && own <= MAX_TRIBES) {
                if (lfsr_next_bits_raw(2) == 0) {
                    int32_t px = x * 8 + 2 + (int32_t)lfsr_next_bits_raw(2);
                    int32_t vx = lfsr_next_bits_raw(1) ? 1 : -1;
                    spawn_particle_raw(px, y * 8, vx, -1, 7, b == BUILDING_ARENA ? 22 : 30);
                }
                if (lfsr_next_range_raw(420) == 0) {
                    for (int o = 1; o <= active_tribes; o++) {
                        if (o == (int)own) continue;
                        int d = get_dip_c((int)own, o);
                        if (d == DIPLOMACY_RIVAL) { set_dip_c((int)own, o, 0); break; }
                        else if (d == 0) { set_dip_c((int)own, o, 1); break; }
                    }
                }
            } else if (half_tick && b == BUILDING_TOTEM) {
                if (lw != 2 && lfsr_next_bits_raw(3) == 0) {
                    int32_t px = x * 8 + 3 + (int32_t)lfsr_next_bits_raw(1);
                    int32_t vx = (lfsr_next_bits_raw(1) == 0) ? 0 : ((lfsr_next_bits_raw(1) == 0) ? -1 : 1);
                    int32_t life = 5 + (int32_t)lfsr_next_bits_raw(2);
                    int32_t col = lfsr_next_bits_raw(1) == 0 ? 22 : 26;
                    spawn_particle_raw(px, y * 8 + 2, vx, -1, life, col);
                }
            } else if (half_tick && b == BUILDING_DOCK && own >= 1 && own <= MAX_TRIBES) {
                if (lfsr_next_bits_raw(3) == 0) {
                    live.tribe_food_stock[own] += 2;
                    spawn_particle_raw(x * 8 + 4, y * 8 + 4, 0, -1, 5, 4);
                }
                int boat_cost = (live.tribe_trait[own] == 0) ? 4 : 6;
                if (live.tribe_wood_stock[own] >= boat_cost && lfsr_next_bits_raw(4) == 0) {
                    int wx, wy;
                    if (find_adjacent_water_c(x, y, &wx, &wy)) {
                        uint16_t genes = (uint16_t)((11 & 0xf) | ((8 & 0xf) << 4) | ((7 & 0xf) << 8) | ((7 & 0xf) << 12));
                        if (spawn_boat_c(own, wx * 16 + 8, wy * 16 + 8, genes) != -1) {
                            live.tribe_wood_stock[own] -= boat_cost;
                        }
                    }
                }
            } else if (half_tick && b == BUILDING_TOWER && own >= 1 && own <= MAX_TRIBES) {
                fire_watchtower_c(ctx, world, x, y, own, 3, 12);
            } else if (half_tick && b == BUILDING_SHRINE && own >= 1 && own <= MAX_TRIBES) {
                if (lfsr_next_bits_raw(3) == 0) {
                    spawn_particle_raw(x * 8 + 4, y * 8 - 1, 0, -1, 8, lfsr_next_bits_raw(1) ? 22 : 14);
                }
                if (lfsr_next_bits_raw(4) == 0 && wt_vit < 1000) {
                    wt_vit = wt_vit + 2 > 1000 ? 1000 : wt_vit + 2;
                    if (wt_wrath > 0) wt_wrath--;
                    wt_changed = 1;
                }
            } else if (half_tick && b == BUILDING_CASTLE && own >= 1 && own <= MAX_TRIBES) {
                fire_watchtower_c(ctx, world, x, y, own, 5, 18);
                if (lfsr_next_bits_raw(3) == 0) spawn_particle_raw(x * 8 + 4, y * 8 - 4, 0, -1, 7, 20);
            }
        }
        i++;
    }
    if (wt_changed) {
        set_i32_atom(ctx, world, atoms.worldTreeVitality, wt_vit);
        set_i32_atom(ctx, world, atoms.worldTreeWrath, wt_wrath);
    }
}

static void update_world_tree_c(JSContext *ctx, JSValueConst world, uint32_t tick) {
    int32_t wx = i32_atom(ctx, world, atoms.worldTreeX);
    int32_t wy = i32_atom(ctx, world, atoms.worldTreeY);
    if (wx <= 0 || wy <= 0) return;
    int prev_stage = i32_atom(ctx, world, atoms.worldTreeStage);
    int aura = WT_AURA[prev_stage < 5 ? prev_stage : 4];
    int32_t wt_wrath = i32_atom(ctx, world, atoms.worldTreeWrath);
    int32_t last_exp_tick = i32_atom(ctx, world, atoms.lastExploitTick);
    int32_t wt_vit = i32_atom(ctx, world, atoms.worldTreeVitality);
    int32_t wt_abs = i32_atom(ctx, world, atoms.worldTreeAbsorbed);
    int32_t total_shrines = i32_atom(ctx, world, atoms.total_building[BUILDING_SHRINE]);
    if (wt_wrath > 0 && (int32_t)tick - last_exp_tick > 48) {
        wt_wrath = wt_wrath > 2 ? wt_wrath - 2 : 0;
    }
    int passive_gain = 1 + (total_shrines > 0 ? (total_shrines < 3 ? total_shrines : 3) : 0);
    wt_vit = clamp_i32(wt_vit + passive_gain, 0, 1000);
    set_i32_atom(ctx, world, atoms.worldTreeVitality, wt_vit);
    set_i32_atom(ctx, world, atoms.worldTreeWrath, wt_wrath);
    set_i32_atom(ctx, world, atoms.worldTreeAbsorbed, wt_abs);

    int siphoned = 0;
    for (int aid = 0; aid < MAX_ANIMALS && siphoned < 2; aid++) {
        if (live.anim_alive[aid] == 0 || live.anim_species[aid] == ANIMAL_FISH) continue;
        int ax = live.anim_x[aid] >> FP_SHIFT;
        int ay = live.anim_y[aid] >> FP_SHIFT;
        if (abs_i32(ax - wx) <= 8 && abs_i32(ay - wy) <= 8 && lfsr_next_bits_raw(2) == 0) {
            if (live.anim_hp[aid] <= 4) {
                live.anim_alive[aid] = 0;
                absorb_life_c(ctx, world, ax, ay, 8, 0);
                wt_vit = i32_atom(ctx, world, atoms.worldTreeVitality);
                wt_abs = i32_atom(ctx, world, atoms.worldTreeAbsorbed);
            } else {
                live.anim_hp[aid] -= 3;
                wt_vit = clamp_i32(wt_vit + 4, 0, 1000);
                wt_abs += 4;
                set_i32_atom(ctx, world, atoms.worldTreeVitality, wt_vit);
                set_i32_atom(ctx, world, atoms.worldTreeAbsorbed, wt_abs);
                spawn_particle_raw(ax * 8 + 4, ay * 8 + 2, wx > ax ? 1 : (wx < ax ? -1 : 0), wy > ay ? 1 : (wy < ay ? -1 : 0), 10, 14);
            }
            siphoned++;
        }
    }

    int samples = 2 + prev_stage * 2;
    for (int s = 0; s < samples; s++) {
        int rx = clamp_i32(wx + (int32_t)lfsr_next_range_raw((uint32_t)(aura * 2 + 1)) - aura, 2, GRID_W - 3);
        int ry = clamp_i32(wy + (int32_t)lfsr_next_range_raw((uint32_t)(aura * 2 + 1)) - aura, 2, GRID_H - 3);
        unsigned cell = (unsigned)(ry * GRID_W + rx);
        unsigned t = live.terrain[cell], b = live.building[cell];
        if (b == BUILDING_FARM && live.farm[cell] < 14) {
            live.farm[cell] = (uint8_t)min_u(14, live.farm[cell] + 2u);
        } else if (t == TERRAIN_GRASS && b == BUILDING_NONE && lfsr_next_bits_raw(2) == 0) {
            live.terrain[cell] = TERRAIN_FERTILE;
        } else if ((t == TERRAIN_GRASS || t == TERRAIN_FERTILE) && b == BUILDING_NONE &&
            live.resource[cell] == 0 && lfsr_next_bits_raw(3) == 0) {
            if (lfsr_next_bits_raw(2) == 0) {
                live.resource[cell] = RESOURCE_BERRY; live.amount[cell] = 8;
            } else {
                live.resource[cell] = RESOURCE_TREE; live.amount[cell] = 4; live.tree_age[cell] = 10;
                live.species[cell] = (uint8_t)(lfsr_next_bits_raw(1) == 0 ? 3 : 0);
            }
        }
    }

    if (prev_stage >= 3) {
        int wz = (wy / 18) * WEATHER_W + (wx / 20);
        if (live.weather[wz] == WEATHER_DROUGHT) { live.weather_moisture[wz] = 175; live.weather[wz] = 2; }
    }

    int pollen = 1 + (prev_stage >> 1);
    for (int p = 0; p < pollen; p++) {
        int col = wt_wrath >= 45 ? ((p & 1) == 0 ? 24 : 26) : ((p & 1) == 0 ? 22 : 14);
        int32_t px = wx * 8 + (int32_t)lfsr_next_range_raw(15) - 3;
        int32_t py = wy * 8 - 4 - prev_stage * 3 + (int32_t)lfsr_next_range_raw(8);
        int32_t vx = lfsr_next_bits_raw(1) ? 1 : -1;
        spawn_particle_raw(px, py, vx, 1, 10, col);
    }

    if (wt_wrath >= 55) {
        int32_t last_exp_tribe = i32_atom(ctx, world, atoms.lastExploitTribe);
        int32_t wolf_count = i32_atom(ctx, world, atoms.wolfCount);
        int punished = 0;
        for (int id = 0; id < MAX_NPCS && punished < 4; id++) {
            if (live.npc_alive[id] == 0) continue;
            int ntx = live.npc_x[id] >> FP_SHIFT, nty = live.npc_y[id] >> FP_SHIFT;
            if (abs_i32(ntx - wx) > 12 || abs_i32(nty - wy) > 12) continue;
            unsigned nt = live.npc_tribe[id];
            if (live.npc_state[id] != NPC_STATE_EXPLOIT && (int32_t)nt != last_exp_tribe && live.tribe_tree_attitude[nt] > -20) continue;
            int dmg = 14 + prev_stage * 3;
            live.npc_flash[id] = 6;
            spawn_particle_raw(ntx * 8 + 4, nty * 8 + 2, wx > ntx ? 1 : (wx < ntx ? -1 : 0), wy > nty ? 1 : (wy < nty ? -1 : 0), 10, 24);
            if (live.npc_hp[id] <= dmg) {
                kill_npc_c(ctx, world, id);
                wt_vit = i32_atom(ctx, world, atoms.worldTreeVitality);
                wt_abs = i32_atom(ctx, world, atoms.worldTreeAbsorbed);
            } else {
                live.npc_hp[id] = (uint8_t)(live.npc_hp[id] - dmg);
                wt_vit = clamp_i32(wt_vit + 6, 0, 1000);
                wt_abs += 6;
                set_i32_atom(ctx, world, atoms.worldTreeVitality, wt_vit);
                set_i32_atom(ctx, world, atoms.worldTreeAbsorbed, wt_abs);
            }
            punished++;
        }
        if (wt_wrath >= 72 && wolf_count < 32 && lfsr_next_bits_raw(2) == 0) {
            int sx = clamp_i32(wx + (int32_t)lfsr_next_range_raw(5) - 2, 2, GRID_W - 3);
            int sy = clamp_i32(wy + (int32_t)lfsr_next_range_raw(5) - 2, 2, GRID_H - 3);
            if (is_walkable_c((unsigned)(sy * GRID_W + sx))) {
                spawn_animal_c(ANIMAL_WOLF, 0, sx * 16 + 8, sy * 16 + 8, 0);
            }
        }
        wt_wrath = wt_wrath > 6 ? wt_wrath - 6 : 0;
        set_i32_atom(ctx, world, atoms.worldTreeWrath, wt_wrath);
    }

    int next_stage = (int)wt_stage_for(wt_vit);
    set_i32_atom(ctx, world, atoms.worldTreeStage, next_stage);
    if (next_stage != prev_stage) {
        announce_wt_stage_change_c(wx, wy, prev_stage, next_stage);
    }
}

static void update_boats_c(JSContext *ctx, JSValueConst world, uint32_t tick) {
    int active_tribes = i32_atom(ctx, world, atoms.activeTribeCount);
    int repro_lock = bool_atom(ctx, world, atoms.reproLock);
    int total_pop = i32_atom(ctx, world, atoms.totalPop);
    for (int bid = 0; bid < MAX_BOATS; bid++) {
        if (live.boat_alive[bid] == 0) continue;
        unsigned tribe = live.boat_tribe[bid];
        live.boat_voyage_ticks[bid]++;
        int tx = live.boat_x[bid] >> FP_SHIFT, ty = live.boat_y[bid] >> FP_SHIFT;
        unsigned lw = local_weather_c(tx, ty);
        int is_sea = (live.tribe_trait[tribe] == 0);
        int speed = (lw == 1 || is_sea) ? 2 : 1;
        if ((tick & 7u) == (unsigned)(bid & 7)) {
            spawn_particle_raw(live.boat_x[bid] >> 1, (live.boat_y[bid] >> 1) + 2, 0, 0, 5, 4);
        }
        if (live.boat_timer[bid] > 0) {
            live.boat_timer[bid]--;
        } else {
            live.boat_timer[bid] = (uint8_t)(10 + lfsr_next_bits_raw(3));
            int best_dir = -1, best_score = -9999;
            for (int d = 0; d < 4; d++) {
                int nx = tx + DX4[d], ny = ty + DY4[d];
                if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
                unsigned nt = live.terrain[ny * GRID_W + nx];
                if (!is_water_c(nt)) continue;
                int score = (int)lfsr_next_bits_raw(4);
                if (DX4[d] * live.boat_vx[bid] > 0 || DY4[d] * live.boat_vy[bid] > 0) score += 24;
                if (nt == TERRAIN_SHALLOW_WATER) score += 8;
                if (score > best_score) { best_score = score; best_dir = d; }
            }
            if (best_dir != -1) {
                live.boat_vx[bid] = (int8_t)(DX4[best_dir] * speed);
                live.boat_vy[bid] = (int8_t)(DY4[best_dir] * speed);
                if (DX4[best_dir] != 0) live.boat_facing[bid] = DX4[best_dir] < 0 ? 1 : 0;
            }
        }
        int32_t nx = clamp_i32((int32_t)live.boat_x[bid] + (int32_t)live.boat_vx[bid], 16, 2559 - 16);
        int32_t ny = clamp_i32((int32_t)live.boat_y[bid] + (int32_t)live.boat_vy[bid], 16, 1439 - 16);
        unsigned ncell = (unsigned)((ny >> FP_SHIFT) * GRID_W + (nx >> FP_SHIFT));
        if (is_water_c(live.terrain[ncell])) {
            live.boat_x[bid] = (int16_t)nx;
            live.boat_y[bid] = (int16_t)ny;
        } else live.boat_timer[bid] = 0;
        if ((tick & 31u) == (unsigned)(bid & 31) && live.terrain[ty * GRID_W + tx] == TERRAIN_SHALLOW_WATER) {
            live.tribe_food_stock[tribe] += is_sea ? 3 : 2;
            live.boat_fish_cargo[bid] = (uint8_t)min_u(15, live.boat_fish_cargo[bid] + 1u);
        }
        if (live.boat_voyage_ticks[bid] >= 110 && (tick & 15u) == (unsigned)(bid & 15)) {
            for (int d = 0; d < 4; d++) {
                int lx = tx + DX4[d], ly = ty + DY4[d];
                if (lx <= 2 || lx >= GRID_W - 3 || ly <= 2 || ly >= GRID_H - 3) continue;
                unsigned lc = (unsigned)(ly * GRID_W + lx);
                unsigned shore_terr = live.territory[lc];
                if (shore_terr != 0 && shore_terr != tribe && get_dip_c((int)tribe, (int)shore_terr) == 0) {
                    set_dip_c((int)tribe, (int)shore_terr, 1);
                    live.tribe_food_stock[tribe] += 8;
                    live.tribe_food_stock[shore_terr] += 8;
                    live.boat_voyage_ticks[bid] = 0;
                    break;
                }
                if (live.tribe_counts[BUILDING_TOTEM][tribe] < 6 &&
                    is_flat_buildable_c(live.terrain[lc]) && shore_terr == 0 &&
                    live.building[lc] == BUILDING_NONE && is_far_from_all_totems_c(lx, ly, 16)) {
                    unsigned target = tribe;
                    if (active_tribes < MAX_TRIBES && live.tribe_counts[BUILDING_TOTEM][tribe] >= 2 && lfsr_next_bits_raw(2) == 0) {
                        unsigned new_slot = (unsigned)(active_tribes + 1);
                        synthesize_tribe_identity_c(new_slot);
                        active_tribes = (int)new_slot;
                        set_i32_atom(ctx, world, atoms.activeTribeCount, active_tribes);
                        live.tribe_cap_x[new_slot] = (uint8_t)lx;
                        live.tribe_cap_y[new_slot] = (uint8_t)ly;
                        set_dip_c((int)tribe, (int)new_slot, 1);
                        target = new_slot;
                    }
                    live.resource[lc] = 0;
                    live.building[lc] = BUILDING_TOTEM;
                    live.owner[lc] = (uint8_t)target;
                    live.territory[lc] = (uint8_t)target;
                    live.strength[lc] = 240;
                    live.building_hp[lc] = 255;
                    if (!repro_lock && total_pop + 2 <= MAX_NPCS) {
                        if (spawn_npc_c(target, 2, lx * 16 + 8, ly * 16 + 8, live.boat_crew_genes[bid], 0) != -1) total_pop++;
                        if (spawn_npc_c(target, 1, lx * 16 + 8, ly * 16 + 8, live.boat_crew_genes[bid], 0) != -1) total_pop++;
                    }
                    live.boat_voyage_ticks[bid] = 0;
                    spawn_particle_raw(lx * 8 + 4, ly * 8 + 2, 0, -1, 10, 22);
                    break;
                }
            }
        }
    }
}

static void update_world_events_c(JSContext *ctx, JSValueConst world, uint32_t tick) {
    int32_t cel_timer = i32_atom(ctx, world, atoms.celestialTimer);
    int32_t cel_event = i32_atom(ctx, world, atoms.celestialEvent);
    if (cel_timer > 0) {
        cel_timer--;
        if (cel_event == 2 && (tick & 3u) == 0u) {
            int32_t mx = (int32_t)lfsr_next_range_raw(GRID_W) * 8;
            int32_t my = (int32_t)lfsr_next_range_raw(GRID_H >> 1) * 8;
            spawn_particle_raw(mx, my, 2, 2, 8, lfsr_next_bits_raw(1) ? 22 : 31);
        } else if (cel_event == 3 && (tick & 7u) == 0u) {
            int32_t ax = (int32_t)lfsr_next_range_raw(GRID_W) * 8;
            int32_t ay = (4 + (int32_t)lfsr_next_range_raw(18)) * 8;
            spawn_particle_raw(ax, ay, 1, 0, 10, lfsr_next_bits_raw(1) ? 14 : 29);
        }
        if (cel_timer == 0) { cel_event = 0; set_i32_atom(ctx, world, atoms.celestialEvent, 0); }
        set_i32_atom(ctx, world, atoms.celestialTimer, cel_timer);
    }

    int32_t drought = i32_atom(ctx, world, atoms.greatDroughtTimer);
    if (drought > 0) {
        drought--;
        if ((tick & 31u) == 0u) {
            unsigned z = lfsr_next_range_raw(WEATHER_CELLS);
            live.weather[z] = WEATHER_DROUGHT;
            live.weather_moisture[z] = 10;
        }
        set_i32_atom(ctx, world, atoms.greatDroughtTimer, drought);
    }

    int locust = bool_atom(ctx, world, atoms.locustActive);
    if (locust) {
        int32_t ltimer = i32_atom(ctx, world, atoms.locustTimer) - 1;
        int32_t lx = i32_atom(ctx, world, atoms.locustX);
        int32_t ly = i32_atom(ctx, world, atoms.locustY);
        int32_t lvx = i32_atom(ctx, world, atoms.locustVx);
        int32_t lvy = i32_atom(ctx, world, atoms.locustVy);
        lx = clamp_i32(lx + lvx, 4 * 16, (GRID_W - 5) * 16);
        ly = clamp_i32(ly + lvy, 4 * 16, (GRID_H - 5) * 16);
        if ((tick & 31u) == 0u) {
            lvx = clamp_i32(lvx + (int32_t)lfsr_next_range_raw(3) - 1, -4, 4);
            lvy = clamp_i32(lvy + (int32_t)lfsr_next_range_raw(3) - 1, -3, 3);
            if (lvx == 0 && lvy == 0) lvx = 2;
        }
        int ltx = lx >> FP_SHIFT, lty = ly >> FP_SHIFT;
        unsigned lw = local_weather_c(ltx, lty);
        if (lw == 3 || lw == 2) ltimer = ltimer > 8 ? ltimer - 8 : 0;
        if ((tick & 3u) == 0u) {
            for (int oy = -3; oy <= 3; oy++) {
                int ny = lty + oy; if (ny < 1 || ny >= GRID_H - 1) continue;
                for (int ox = -4; ox <= 4; ox++) {
                    int nx = ltx + ox; if (nx < 1 || nx >= GRID_W - 1) continue;
                    unsigned c = (unsigned)(ny * GRID_W + nx);
                    if (live.building[c] == BUILDING_FARM && live.farm[c] > 1) {
                        live.farm[c] = 1;
                        if (lfsr_next_bits_raw(2) == 0) spawn_particle_raw(nx * 8 + 4, ny * 8 + 4, 1, -1, 6, 23);
                    } else if (live.resource[c] == RESOURCE_BERRY && live.amount[c] > 0) {
                        live.amount[c] = (uint8_t)(live.amount[c] > 2 ? live.amount[c] - 2 : 0);
                    }
                }
            }
        }
        set_i32_atom(ctx, world, atoms.locustX, lx);
        set_i32_atom(ctx, world, atoms.locustY, ly);
        set_i32_atom(ctx, world, atoms.locustVx, lvx);
        set_i32_atom(ctx, world, atoms.locustVy, lvy);
        set_i32_atom(ctx, world, atoms.locustTimer, ltimer);
        if (ltimer <= 0) {
            locust = 0;
            JS_SetProperty(ctx, world, atoms.locustActive, JS_NewBool(ctx, 0));
        }
    }

    int active_tribes = i32_atom(ctx, world, atoms.activeTribeCount);
    if (tick >= 260u && (tick % 320u) == 0u) {
        unsigned roll = lfsr_next_range_raw(10);
        if (roll <= 3 && cel_event == 0) {
            int pick = 1 + (int)lfsr_next_range_raw(3);
            set_i32_atom(ctx, world, atoms.celestialEvent, pick);
            set_i32_atom(ctx, world, atoms.celestialTimer, 190);
            if (pick == 3) {
                for (int id = 0; id < MAX_NPCS; id++) {
                    if (live.npc_alive[id] == 1 && live.npc_sick[id] > 0) live.npc_sick[id] >>= 1;
                }
                for (int a = 1; a <= active_tribes; a++) {
                    for (int b = a + 1; b <= active_tribes; b++) {
                        if (get_dip_c(a, b) == DIPLOMACY_RIVAL && lfsr_next_bits_raw(1) == 0) set_dip_c(a, b, 0);
                    }
                }
            }
        } else if (roll == 4 || roll == 5) {
            if (!locust) {
                int sx = 12 + (int)lfsr_next_range_raw(GRID_W - 24);
                int sy = 12 + (int)lfsr_next_range_raw(GRID_H - 24);
                JS_SetProperty(ctx, world, atoms.locustActive, JS_NewBool(ctx, 1));
                set_i32_atom(ctx, world, atoms.locustX, sx * 16 + 8);
                set_i32_atom(ctx, world, atoms.locustY, sy * 16 + 8);
                set_i32_atom(ctx, world, atoms.locustVx, lfsr_next_bits_raw(1) == 0 ? 3 : -3);
                set_i32_atom(ctx, world, atoms.locustVy, (int32_t)lfsr_next_range_raw(3) - 1);
                set_i32_atom(ctx, world, atoms.locustTimer, 210);
            }
        } else if (roll == 6 && drought == 0) {
            set_i32_atom(ctx, world, atoms.greatDroughtTimer, 240);
            for (int z = 0; z < WEATHER_CELLS; z++) {
                if (lfsr_next_range_raw(10) < 7) { live.weather[z] = WEATHER_DROUGHT; live.weather_moisture[z] = 8; }
            }
        }
    }

    if ((tick % 90u) == 45u) {
        for (int t = 1; t <= active_tribes; t++) {
            int cur_king = live.tribe_king_id[t];
            if (cur_king >= 0 && cur_king < MAX_NPCS && live.npc_alive[cur_king] == 1 && live.npc_tribe[cur_king] == (unsigned)t) continue;
            live.tribe_king_id[t] = -1;
            if (live.tribe_pop[t] >= 14) {
                int best_npc = -1, best_score = -1;
                for (int id = 0; id < MAX_NPCS; id++) {
                    if (live.npc_alive[id] == 0 || live.npc_tribe[id] != (unsigned)t) continue;
                    if (live.npc_age[id] < NPC_CHILD_AGE_TICKS) continue;
                    uint16_t g = live.npc_genes[id];
                    int score = (live.npc_hp[id] >> 1) + ((g >> 4) & 0xf) * 4 + (g & 0xf) * 2 + (live.npc_age[id] >> 3);
                    if (score > best_score) { best_score = score; best_npc = id; }
                }
                if (best_npc != -1) {
                    live.tribe_king_id[t] = (int16_t)best_npc;
                    (void)lfsr_next_range_raw(12); // nIdx
                    int kx = live.npc_x[best_npc] >> FP_SHIFT, ky = live.npc_y[best_npc] >> FP_SHIFT;
                    spawn_particle_raw(kx * 8 + 4, ky * 8 - 2, 0, -1, 14, 22);
                    spawn_particle_raw(kx * 8 + 2, ky * 8 - 1, -1, -1, 12, 31);
                    spawn_particle_raw(kx * 8 + 6, ky * 8 - 1, 1, -1, 12, 31);
                }
            }
        }
    }
}

static void step_tick_c(JSContext *ctx, JSValueConst world) {
    uint32_t tick = field_atom(ctx, world, atoms.tick) + 1u;
    set_i32_atom(ctx, world, atoms.tick, (int32_t)tick);

    uint32_t l_flash = field_atom(ctx, world, atoms.lightningFlash);
    if (l_flash > 0) set_i32_atom(ctx, world, atoms.lightningFlash, (int32_t)(l_flash - 1u));
    if ((tick % 90u) == 0u) update_regional_weather_c();
    if ((tick & 31u) == 0u) {
        unsigned z = lfsr_next_range_raw(WEATHER_CELLS);
        if (live.weather[z] == 3 && lfsr_next_bits_raw(2) == 0) {
            set_i32_atom(ctx, world, atoms.lightningZone, (int32_t)z);
            set_i32_atom(ctx, world, atoms.lightningFlash, 3);
            int wx = (int)(z % WEATHER_W), wy = (int)(z / WEATHER_W);
            int sx = wx * 20 + 2 + (int)lfsr_next_range_raw(16);
            int sy = wy * 18 + 2 + (int)lfsr_next_range_raw(14);
            spawn_particle_raw(sx * 8 + 4, sy * 8 + 2, 0, 1, 8, 31);
            spawn_particle_raw(sx * 8 + 3, sy * 8 + 4, 1, 0, 6, 22);
            unsigned strike = (unsigned)(sy * GRID_W + sx);
            if (is_flammable_c(strike) && lfsr_next_bits_raw(2) == 0) live.fire[strike] = 5;
        }
    }

    rebuild_tile_npc_index(ctx, world, 0, NULL);
    if ((tick % 6u) == 0u) update_pheromones(ctx, world, 0, NULL);
    if ((tick % 7u) == 0u) update_farms_and_buildings_c(ctx, world, tick);
    if ((tick % 10u) == 0u) update_tile_fires_c(ctx, world, 0, NULL);
    if ((tick % 20u) == 0u) update_resource_regrowth_c(ctx, world, 0, NULL);
    if ((tick % 8u) == 0u) update_territory(ctx, world, 0, NULL);
    if ((tick % 24u) == 0u) update_world_tree_c(ctx, world, tick);

    update_npcs_c(ctx, world, 0, NULL);
    update_animals_c(ctx, world, 0, NULL);
    update_boats_c(ctx, world, tick);
    update_particles(ctx, world, 0, NULL);
    update_world_events_c(ctx, world, tick);
    recompute_counts(ctx, world, 0, NULL);
}

// Same packed cell format as src/sim/fpgaMap.ts, followed by the neighbor cache.
static inline Cell pack_cell_interior(
    unsigned i, unsigned ti, unsigned ei, unsigned tri,
    unsigned resource, unsigned amt_i, unsigned sp_i, unsigned b_i,
    unsigned o_i, unsigned str_i, unsigned fire_i, unsigned farm_i,
    unsigned decor_i, unsigned road_i, unsigned tree_age_i,
    unsigned dry, unsigned tree_stage,
    const uint8_t *terrain, const uint8_t *elev, const uint8_t *terr) {
    unsigned stage = 0;
    if (b_i == BUILDING_FARM) stage = min_u(15, farm_i);
    else if (resource == RESOURCE_TREE && amt_i >= 5) {
        stage = (tree_age_i >= 1750 || (dry && sp_i != SPECIES_PINE && tree_age_i >= 950)) ? 3 : (tree_age_i >= 1050 ? 2 : 1);
    } else if (resource == RESOURCE_WORLD_TREE) stage = tree_stage;
    unsigned fire = min_u(7, fire_i), flags = 0;
    unsigned is_shallow = (ti == 1);

    unsigned n = i - GRID_W;
    unsigned nt = terrain[n];
    if (nt == 5) flags |= 1u;
    if (elev[n] < ei) flags |= 16u;
    if (is_shallow ? nt >= 2 : nt <= 1) flags |= 256u;
    if (terr[n] != tri) flags |= 4096u;

    n = i + 1;
    nt = terrain[n];
    if (nt == 5) flags |= 2u;
    if (elev[n] < ei) flags |= 32u;
    if (is_shallow ? nt >= 2 : nt <= 1) flags |= 512u;
    if (terr[n] != tri) flags |= 8192u;

    n = i + GRID_W;
    nt = terrain[n];
    if (nt == 5) flags |= 4u;
    if (elev[n] < ei) flags |= 64u;
    if (is_shallow ? nt >= 2 : nt <= 1) flags |= 1024u;
    if (terr[n] != tri) flags |= 16384u;

    n = i - 1;
    nt = terrain[n];
    if (nt == 5) flags |= 8u;
    if (elev[n] < ei) flags |= 128u;
    if (is_shallow ? nt >= 2 : nt <= 1) flags |= 2048u;
    if (terr[n] != tri) flags |= 32768u;

    Cell c;
    c.low = ti | (ei << 3) | (resource << 6) |
        (min_u(15, amt_i) << 9) | (sp_i << 13) | (b_i << 15) |
        (o_i << 20) | (tri << 23) | ((str_i >> 4) << 26) | (fire << 30);
    c.high = (fire >> 2) | (stage << 1) | (decor_i << 5) | ((road_i >= 10 ? 1u : 0u) << 7) | (flags << 8);
    return c;
}

static inline Cell pack_cell_border(
    unsigned x, unsigned y, unsigned i, unsigned ti, unsigned ei, unsigned tri,
    unsigned resource, unsigned amt_i, unsigned sp_i, unsigned b_i,
    unsigned o_i, unsigned str_i, unsigned fire_i, unsigned farm_i,
    unsigned decor_i, unsigned road_i, unsigned tree_age_i,
    unsigned dry, unsigned tree_stage,
    const uint8_t *terrain, const uint8_t *elev, const uint8_t *terr) {
    unsigned stage = 0;
    if (b_i == BUILDING_FARM) stage = min_u(15, farm_i);
    else if (resource == RESOURCE_TREE && amt_i >= 5) {
        stage = (tree_age_i >= 1750 || (dry && sp_i != SPECIES_PINE && tree_age_i >= 950)) ? 3 : (tree_age_i >= 1050 ? 2 : 1);
    } else if (resource == RESOURCE_WORLD_TREE) stage = tree_stage;
    unsigned fire = min_u(7, fire_i), flags = 0;
    unsigned is_shallow = (ti == 1);
    int neighbors[4] = { y ? (int)i - GRID_W : -1, x + 1 < GRID_W ? (int)i + 1 : -1,
        y + 1 < GRID_H ? (int)i + GRID_W : -1, x ? (int)i - 1 : -1 };
    for (unsigned dir = 0; dir < 4; dir++) {
        int n = neighbors[dir];
        if (n < 0) { flags |= 1u << (12 + dir); continue; }
        unsigned nt = terrain[n];
        if (nt == 5) flags |= 1u << dir;
        if (elev[n] < ei) flags |= 1u << (4 + dir);
        if (is_shallow ? nt >= 2 : nt <= 1) flags |= 1u << (8 + dir);
        if (terr[n] != tri) flags |= 1u << (12 + dir);
    }
    Cell c;
    c.low = ti | (ei << 3) | (resource << 6) |
        (min_u(15, amt_i) << 9) | (sp_i << 13) | (b_i << 15) |
        (o_i << 20) | (tri << 23) | ((str_i >> 4) << 26) | (fire << 30);
    c.high = (fire >> 2) | (stage << 1) | (decor_i << 5) | ((road_i >= 10 ? 1u : 0u) << 7) | (flags << 8);
    return c;
}

static uint32_t project_init(unsigned tree_stage) {
    const uint8_t *terrain = live.terrain, *elev = live.elevation, *res = live.resource, *amt = live.amount;
    const uint8_t *sp = live.species, *bldg = live.building, *own = live.owner, *terr = live.territory;
    const uint8_t *str = live.strength, *fire_arr = live.fire, *farm = live.farm, *decor = live.decor;
    const uint8_t *road = live.road, *weather = live.weather;
    const uint16_t *tree_age = live.tree_age;
    uint32_t h = 0x811c9dc5u;
    for (unsigned y = 0; y < GRID_H; y++) {
        unsigned wy_off = (y / 18) * WEATHER_W;
        unsigned wx = 0, wx_cnt = 0;
        int inner_y = (y > 0 && y < GRID_H - 1);
        for (unsigned x = 0; x < GRID_W; x++) {
            unsigned i = y * GRID_W + x;
            unsigned dry = weather[wy_off + wx] == WEATHER_DROUGHT;
            Cell c = (inner_y && x > 0 && x < GRID_W - 1)
                ? pack_cell_interior(i, terrain[i], elev[i], terr[i], res[i], amt[i], sp[i], bldg[i],
                    own[i], str[i], fire_arr[i], farm[i], decor[i], road[i], tree_age[i],
                    dry, tree_stage, terrain, elev, terr)
                : pack_cell_border(x, y, i, terrain[i], elev[i], terr[i], res[i], amt[i], sp[i], bldg[i],
                    own[i], str[i], fire_arr[i], farm[i], decor[i], road[i], tree_age[i],
                    dry, tree_stage, terrain, elev, terr);
            previous[i] = c;
            h = (h ^ c.low) * 0x01000193u;
            h = (h ^ c.high) * 0x01000193u;
            if (++wx_cnt == 20) { wx_cnt = 0; wx++; }
        }
    }
    return h;
}

static uint32_t hash_map(const Cell *cells) {
    uint32_t h = 0x811c9dc5u;
    for (unsigned i = 0; i < GRID_CELLS; i++) {
        h = (h ^ cells[i].low) * 0x01000193u;
        h = (h ^ cells[i].high) * 0x01000193u;
    }
    return h;
}

static uint16_t bcd(unsigned n) { n = min_u(999, n); return (uint16_t)(((n / 100) << 8) | ((n / 10 % 10) << 4) | (n % 10)); }

static uint16_t crc16(const uint8_t *data, unsigned size) {
    uint16_t crc = 0xffff;
    for (unsigned i = 0; i < size; i++) {
        crc ^= (uint16_t)data[i] << 8;
        for (unsigned bit = 0; bit < 8; bit++) crc = (uint16_t)((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0));
    }
    return crc;
}

static uint32_t latest_key_byte = 0;
static int key_byte_seen = 0;

static int await_map(uint32_t tick, uint32_t hash) {
    volatile uint32_t *m = (volatile uint32_t *)MAP_BRIDGE;
    for (unsigned idle = 0; idle < 20000000u; idle++) {
        uint32_t st = m[1];
        uint32_t t = m[2];
        uint32_t h = m[3];
        latest_key_byte = (st >> 10) & 0x3fu;
        key_byte_seen = 1;
        if (t == tick && h == hash) {
            unsigned err = (st >> 1) & 1u;
            unsigned und = (st >> 4) & 1u;
            unsigned lfsr_ok = (st >> 5) & 1u;
            unsigned bcut = (st >> 6) & 1u;
            if (!err && !und && lfsr_ok && !bcut) return 1;
        }
    }
    return 0;
}

static void wait_map_idle(void) {
    volatile uint32_t *m = (volatile uint32_t *)MAP_BRIDGE;
    for (unsigned i = 0; i < 100000u; i++) {
        if ((m[1] & (1u | 128u | 256u)) == 0u) return;
    }
}

static void send_delta(unsigned count, uint32_t tick, unsigned population, unsigned year, uint32_t hash) {
    packet[0] = 0xa5; packet[1] = 0x5a;
    write32(packet + 2, tick); write16(packet + 6, (uint16_t)count); write32(packet + 8, hash);
    write16(packet + 12, bcd(population)); write16(packet + 14, bcd(year));
    for (unsigned j = 0; j < count; j++) {
        unsigned i = addresses[j]; uint8_t *p = packet + 16 + j * 9;
        write16(p, (uint16_t)i); write32(p + 2, previous[i].low); write16(p + 6, (uint16_t)previous[i].high); p[8] = (uint8_t)(previous[i].high >> 16);
    }
    unsigned size = 18 + 9 * count;
    write16(packet + size - 2, crc16(packet + 2, size - 4));
    for (;;) {
        wait_map_idle();
        for (unsigned i = 0; i < size; i++) map_put(packet[i]);
        if (await_map(tick, hash)) return;
        printf("RETRY MAP T=%lu H=%08lX\r\n", (unsigned long)tick, (unsigned long)hash);
    }
}

static inline void pack_vis_ent(
    uint8_t *p, int32_t sx, int32_t sy,
    unsigned sprite_id, unsigned tribe, unsigned flip,
    unsigned flash, unsigned kind, unsigned sick) {
    uint32_t ux = (uint32_t)(sx + 16) & 0x3ffu;
    uint32_t uy = (uint32_t)(sy + 16) & 0x1ffu;
    uint32_t lo = ux | (uy << 10) | ((sprite_id & 0x7fu) << 19) |
        ((tribe & 0x7u) << 26) | ((flip & 1u) << 29) |
        ((flash & 1u) << 30) | ((kind & 1u) << 31);
    uint16_t hi = (uint16_t)(((kind >> 1) & 1u) | ((sick & 1u) << 1));
    write32(p, lo);
    write16(p + 4, hi);
}

static void send_visual_frame(JSContext *ctx, JSValueConst world, uint32_t tick, int publish_uart) {
    /* V25 Fast Path: cache slow QuickJS atom reads (refresh every 8 ticks instead of every frame!) */
    static int32_t c_wt_x = 80, c_wt_y = 45, c_active = 0, c_l_zone = 0;
    static uint32_t c_cel = 0, c_wt_w = 0, c_l_flash = 0;
    static int c_locust = 0;
    if (tick == 0u || (tick & 7u) == 0u) {
        c_wt_x = i32_atom(ctx, world, atoms.worldTreeX);
        c_wt_y = i32_atom(ctx, world, atoms.worldTreeY);
        c_active = i32_atom(ctx, world, atoms.activeTribeCount);
        c_cel = field_atom(ctx, world, atoms.celestialEvent);
        c_wt_w = field_atom(ctx, world, atoms.worldTreeWrath);
        c_l_flash = field_atom(ctx, world, atoms.lightningFlash);
        c_l_zone = i32_atom(ctx, world, atoms.lightningZone);
        c_locust = bool_atom(ctx, world, atoms.locustActive);
    }
    int32_t wt_x = c_wt_x;
    int32_t wt_y = c_wt_y;
    int32_t focus_x = wt_x;
    int32_t focus_y = wt_y;
    if (g_auto_cam && c_active > 0) {
        /* V25 Visual Hierarchy: anchor AUTO cam on World Tree or most populous tribe capital */
        int best_slot = 0, best_pop = -1;
        for (int s = 1; s < 7; s++) {
            if (live.tribe_active[s] && live.tribe_pop[s] > best_pop) {
                best_pop = live.tribe_pop[s];
                best_slot = s;
            }
        }
        if (best_slot >= 1 && (((tick / 240u) & 1u) != 0u)) {
            focus_x = live.tribe_cap_x[best_slot];
            focus_y = live.tribe_cap_y[best_slot];
        }
    }
    int32_t cam_x = clamp_i32(focus_x - 40, 0, GRID_W - 80);
    int32_t cam_y = clamp_i32(focus_y - 31, 0, GRID_H - VIS_ROWS_25D);
    /* V17 FIX: 4-tile deadzone hysteresis in AUTO cam mode to eliminate jittery 8px centroid hopping */
    if (g_auto_cam && tick > 0u) {
        int32_t dx = cam_x - g_last_cam_x;
        int32_t dy = cam_y - g_last_cam_y;
        if (dx > -4 && dx < 4 && dy > -4 && dy < 4) {
            cam_x = g_last_cam_x;
            cam_y = g_last_cam_y;
        }
    }
    int32_t cam_px_x = cam_x * 8;
    int32_t cam_px_y = cam_y * 8;

    uint32_t cel = c_cel;
    uint32_t wt_w = c_wt_w;
    uint32_t l_flash = c_l_flash;
    int32_t l_zone = c_l_zone;
    int locust = c_locust;
    uint8_t flags = (uint8_t)(
        ((cel == CELESTIAL_ECLIPSE) ? 1u : 0u) |
        ((wt_w >= 35u) ? 2u : 0u) |
        ((l_flash > 3u ? 3u : l_flash) << 2) |
        (locust ? 16u : 0u) |
        (g_repro_locked ? 32u : 0u) |
        ((g_speed_idx == 4u) ? 64u : 0u) |
        ((g_speed_idx >= 1u && g_speed_idx <= 3u) ? 128u : 0u));
    uint8_t zone_byte = (l_zone >= 0 && l_zone < WEATHER_CELLS) ? (uint8_t)l_zone : 0u;

    unsigned ent_cnt = 0;
    uint8_t *ent_out = vis_packet + 10;
    unsigned f_frame = (tick >> 4) & 1u;

    // 1. Boats (kind=2, sprite 40/41)
    for (unsigned bid = 0; bid < MAX_BOATS && ent_cnt < MAX_VIS_ENTS; bid++) {
        if (!live.boat_alive[bid]) continue;
        int32_t sx = (live.boat_x[bid] >> 1) - cam_px_x;
        int32_t sy = (live.boat_y[bid] >> 1) - cam_px_y + 2;
        if (sx < -12 || sx >= SCREEN_W + 12 || sy < -12 || sy >= VIS_H_25D) continue;
        unsigned sp = ((f_frame + (bid & 1u)) & 1u) ? 41u : 40u;
        pack_vis_ent(ent_out + ent_cnt * 6, sx, sy, sp, live.boat_tribe[bid], live.boat_facing[bid] == 1, 0, 2, 0);
        ent_cnt++;
    }

    // 2. NPCs (kind=0, sprite 0..7 or 31/32 for child)
    for (unsigned id = 0; id < MAX_NPCS && ent_cnt < MAX_VIS_ENTS; id++) {
        if (!live.npc_alive[id]) continue;
        int32_t sx = (live.npc_x[id] >> 1) - cam_px_x;
        int32_t sy = (live.npc_y[id] >> 1) - cam_px_y + 2;
        if (sx < -10 || sx >= SCREEN_W + 10 || sy < -10 || sy >= VIS_H_25D) continue;
        unsigned wf = (live.npc_anim[id] >> 3) & 1u;
        unsigned sp;
        if (live.npc_age[id] < NPC_CHILD_AGE_TICKS) sp = wf ? 32u : 31u;
        else {
            unsigned role = live.npc_role[id];
            if (role == 1u) sp = wf ? 3u : 2u;      // Builder
            else if (role == 2u) sp = wf ? 5u : 4u; // Explorer
            else if (role == 3u) sp = wf ? 7u : 6u; // Guard
            else sp = wf ? 1u : 0u;                 // Gatherer
        }
        pack_vis_ent(ent_out + ent_cnt * 6, sx, sy, sp, live.npc_tribe[id],
            live.npc_facing[id] == 1, live.npc_flash[id] > 0, 0, live.npc_sick[id] > 0);
        ent_cnt++;
    }

    // 3. Land animals (kind=1, sprite 8..13)
    for (unsigned aid = 0; aid < MAX_ANIMALS && ent_cnt < MAX_VIS_ENTS; aid++) {
        if (!live.anim_alive[aid]) continue;
        unsigned asp = live.anim_species[aid];
        if (asp == ANIMAL_FISH) continue;
        int32_t sx = (live.anim_x[aid] >> 1) - cam_px_x;
        int32_t sy = (live.anim_y[aid] >> 1) - cam_px_y + 2;
        if (sx < -10 || sx >= SCREEN_W + 10 || sy < -10 || sy >= VIS_H_25D) continue;
        unsigned af = (live.anim_phase[aid] >> 3) & 1u;
        unsigned sp = (asp == ANIMAL_DEER) ? (af ? 11u : 10u) :
                      (asp == ANIMAL_WOLF) ? (af ? 13u : 12u) : (af ? 9u : 8u);
        pack_vis_ent(ent_out + ent_cnt * 6, sx, sy, sp, live.anim_tribe[aid],
            live.anim_facing[aid] == 1, live.anim_flash[aid] > 0, 1, live.anim_sick[aid] > 0);
        ent_cnt++;
    }

    // 4. Coastal fish (kind=3, sprite 14/15)
    for (unsigned aid = 0; aid < MAX_ANIMALS && ent_cnt < MAX_VIS_ENTS; aid++) {
        if (!live.anim_alive[aid] || live.anim_species[aid] != ANIMAL_FISH) continue;
        int32_t sx = (live.anim_x[aid] >> 1) - cam_px_x;
        int32_t sy = (live.anim_y[aid] >> 1) - cam_px_y;
        if (sx < -6 || sx >= SCREEN_W + 6 || sy < -6 || sy >= VIS_H_25D) continue;
        unsigned sp = f_frame ? 15u : 14u;
        pack_vis_ent(ent_out + ent_cnt * 6, sx, sy, sp, 0, live.anim_facing[aid] == 1, 0, 3, 0);
        ent_cnt++;
    }

    // 5. Particles (24b each, up to 64 visible)
    unsigned part_cnt = 0;
    uint8_t *part_out = ent_out + ent_cnt * 6;
    for (unsigned i = 0; i < MAX_PARTICLES && part_cnt < MAX_VIS_PARTS; i++) {
        if (!live.part_life[i]) continue;
        int32_t px = live.part_x[i] - cam_px_x;
        int32_t py = live.part_y[i] - cam_px_y;
        if (px < 0 || px >= SCREEN_W || py < 0 || py >= VIS_H_25D) continue;
        uint32_t pw = ((uint32_t)px & 0x3ffu) | (((uint32_t)py & 0x1ffu) << 10) |
            (((uint32_t)live.part_color[i] & 0x1fu) << 19);
        uint8_t *po = part_out + part_cnt * 3;
        po[0] = (uint8_t)pw;
        po[1] = (uint8_t)(pw >> 8);
        po[2] = (uint8_t)(pw >> 16);
        part_cnt++;
    }

    vis_packet[0] = 0xa5u;
    vis_packet[1] = 0x5bu;
    vis_packet[2] = (uint8_t)cam_x;
    vis_packet[3] = (uint8_t)cam_y;
    vis_packet[4] = (uint8_t)ent_cnt;
    vis_packet[5] = (uint8_t)part_cnt;
    vis_packet[6] = flags;
    vis_packet[7] = zone_byte;
    write16(vis_packet + 8, (uint16_t)(tick & 0xffffu));
    g_last_cam_x = cam_x;
    g_last_cam_y = cam_y;
    g_last_eclipse = (cel == CELESTIAL_ECLIPSE) ? 1 : 0;
    g_last_ent_cnt = ent_cnt;
    g_last_part_cnt = part_cnt;

    unsigned payload_len = 8u + ent_cnt * 6u + part_cnt * 3u;
    if (publish_uart) {
        write16(vis_packet + 2u + payload_len, crc16(vis_packet + 2u, payload_len));
        unsigned total_len = 2u + payload_len + 2u;
        wait_map_idle();
        for (unsigned i = 0; i < total_len; i++) map_put(vis_packet[i]);
    }
}

static void project_and_publish(
    JSContext *ctx, JSValueConst world,
    uint32_t tick, unsigned population, unsigned year,
    unsigned tree_stage, unsigned vitality, int need_checksum,
    uint32_t *out_full_hash, uint32_t *out_map_hash) {
    const uint8_t *terrain = live.terrain, *elev = live.elevation, *res = live.resource, *amt = live.amount;
    const uint8_t *sp = live.species, *bldg = live.building, *own = live.owner, *terr = live.territory;
    const uint8_t *str = live.strength, *fire_arr = live.fire, *farm = live.farm, *decor = live.decor;
    const uint8_t *road = live.road, *weather = live.weather;
    const uint16_t *tree_age = live.tree_age;

    uint32_t chk_h = 2166136261u;
    uint32_t map_h = 0x811c9dc5u;
    unsigned count = 0;

    for (unsigned y = 0; y < GRID_H; y++) {
        const uint8_t *wy_ptr = weather + (y / 18) * WEATHER_W;
        unsigned wx = 0, wx_cnt = 0;
        unsigned dry = (wy_ptr[0] == WEATHER_DROUGHT);
        int inner_y = (y > 0 && y < GRID_H - 1);
        unsigned row = y * GRID_W;
        for (unsigned x = 0; x < GRID_W; x++) {
            unsigned i = row + x;
            unsigned ti = terrain[i], ei = elev[i], bi = bldg[i], ai = amt[i], spi = sp[i], fi = fire_arr[i];
            if (need_checksum) {
                uint32_t cv = ti | (ei << 3) | (bi << 6) | (ai << 11) | (spi << 15) | (fi << 17);
                chk_h = (chk_h ^ cv) * 16777619u;
            }

            Cell c = (inner_y && x > 0 && x < GRID_W - 1)
                ? pack_cell_interior(i, ti, ei, terr[i], res[i], ai, spi, bi,
                    own[i], str[i], fi, farm[i], decor[i], road[i], tree_age[i],
                    dry, tree_stage, terrain, elev, terr)
                : pack_cell_border(x, y, i, ti, ei, terr[i], res[i], ai, spi, bi,
                    own[i], str[i], fi, farm[i], decor[i], road[i], tree_age[i],
                    dry, tree_stage, terrain, elev, terr);

            if (c.low != previous[i].low || c.high != previous[i].high) {
                previous[i] = c;
                // VDMA_ONLY mode: do NOT call send_delta() (legacy RTL BRAM map is stripped).
                count++;
            }
            map_h = (map_h ^ c.low) * 0x01000193u;
            map_h = (map_h ^ c.high) * 0x01000193u;
            if (++wx_cnt == 20) {
                wx_cnt = 0;
                wx++;
                if (wx < WEATHER_W) dry = (wy_ptr[wx] == WEATHER_DROUGHT);
            }
        }
    }

    if (need_checksum) {
        const uint8_t *alive = live.npc_alive;
        const int16_t *nx = live.npc_x, *ny = live.npc_y;
        const uint16_t *genes = live.npc_genes;
        for (unsigned id = 0; id < MAX_NPCS; id++) {
            if (alive[id] == 1) {
                uint32_t v = ((uint32_t)(uint16_t)nx[id] & 0xfffu) ^
                    (((uint32_t)(uint16_t)ny[id] & 0xfffu) << 12) ^
                    ((uint32_t)genes[id] << 4);
                chk_h = (chk_h ^ v) * 16777619u;
            }
        }
        const uint8_t *wg = live.weather, *wm = live.weather_moisture;
        for (unsigned w = 0; w < WEATHER_CELLS; w++) {
            chk_h = (chk_h ^ (uint32_t)wg[w] ^ ((uint32_t)wm[w] << 3)) * 16777619u;
        }
        uint32_t wt_w = field_atom(ctx, world, atoms.worldTreeWrath);
        chk_h = (chk_h ^ (vitality | (tree_stage << 11) | (wt_w << 15))) * 16777619u;
    }

    // VDMA_ONLY mode: skip legacy RTL BRAM delta upload (keeping exact checksum & map hash).
    (void)count;
    *out_full_hash = chk_h;
    *out_map_hash = map_h;
}

static unsigned total_ships_alive(void) {
    unsigned n = 0;
    for (int id = 0; id < MAX_BOATS; id++) if (live.boat_alive[id]) n++;
    return n;
}

static void update_engineering_v7(uint32_t tick, int cam_x, int cam_y, unsigned *out_cart_cnt) {
    // V14: Direct Royal Castle capital upgrade once tribe matures (pop >= 11, stone >= 16 or wood >= 4)
    if ((tick % 20u) == 2u) {
        for (int t = 1; t <= MAX_TRIBES; t++) {
            if (!live.tribe_active[t]) continue;
            if (live.tribe_counts[BUILDING_CASTLE][t] > 0) continue;
            if (live.tribe_pop[t] < 11) continue;
            if (g_tribe_stone[t] < 16 && live.tribe_wood_stock[t] < 4) continue;
            int cx = live.tribe_cap_x[t], cy = live.tribe_cap_y[t];
            if (cx < 3 || cx >= GRID_W - 3 || cy < 3 || cy >= GRID_H - 3) continue;
            int ci = cy * GRID_W + cx;
            if (live.terrain[ci] < 2u) continue;
            if (live.building[ci] == BUILDING_CASTLE) continue;
            if (live.resource[ci] == RESOURCE_WORLD_TREE) continue;
            live.building[ci] = BUILDING_CASTLE;
            live.owner[ci] = (uint8_t)t;
            live.territory[ci] = (uint8_t)t;
            live.building_hp[ci] = 255;
            live.strength[ci] = 255;
            clear_trees_around(cx, cy, 3);
            dig_castle_moat_c(cx, cy, (unsigned)t);
            spawn_event_bubble(BUB_SCHISM, (uint8_t)t, cx * 8 + 4, cy * 8 - 8);
            spawn_particle_raw(cx * 8 + 4, cy * 8 - 2, 0, -1, 12, 22);
            break;
        }
    }

    // 0. V12 Strict Fortress Moat Guard: mark ALL moat tiles around castles & purge rogue bridges
    if ((tick % 20u) == 4u) {
        unsigned moat_b = 0, castles = 0;
        for (int i = 0; i < GRID_W * GRID_H; i++) g_moat_mask[i] = 0;
        for (int cy = 2; cy < GRID_H - 2; cy++) {
            for (int cx = 2; cx < GRID_W - 2; cx++) {
                int ci = cy * GRID_W + cx;
                if (live.building[ci] != BUILDING_CASTLE) continue;
                castles++;
                int has_south_br = 0;
                for (int dy = -2; dy <= 2; dy++) {
                    for (int dx = -2; dx <= 2; dx++) {
                        if (dx == 0 && dy == 0) continue;
                        int mi = (cy + dy) * GRID_W + (cx + dx);
                        int is_water_or_moat = (live.terrain[mi] <= 1u || live.building[mi] == BUILDING_MOAT);
                        if (is_water_or_moat || live.building[mi] == BUILDING_BRIDGE) {
                            if (dx == 0 && dy == 2 && !has_south_br) {
                                has_south_br = 1;
                                if (live.building[mi] == BUILDING_BRIDGE) moat_b++;
                            } else {
                                g_moat_mask[mi] = 1u;
                                if (live.building[mi] == BUILDING_BRIDGE) {
                                    /* Purge unauthorized circular/side moat bridge back to moat/water */
                                    live.building[mi] = (live.terrain[mi] <= 1u) ? BUILDING_NONE : BUILDING_MOAT;
                                }
                            }
                        }
                    }
                }
                if (!has_south_br) {
                    int sgate = (cy + 2) * GRID_W + cx;
                    if (live.terrain[sgate] <= 1u || live.building[sgate] == BUILDING_MOAT) {
                        live.building[sgate] = BUILDING_BRIDGE;
                        live.owner[sgate] = live.owner[ci];
                        moat_b++;
                    }
                }
            }
        }
        g_moat_bridges = moat_b;
        g_castles_seen = castles;
    }

    // 0b. V12/V13: NO ghost reclaim and NO instant bridge dump! Both are executed by real NPCs below.
    // V13 subtle ship V-wake & chimney smoke particles (lightweight O(1) periodic)
    if ((tick & 3u) == 1u) {
        for (int bid = 0; bid < MAX_BOATS; bid++) {
            if (!live.boat_alive[bid]) continue;
            if ((live.boat_vx[bid] != 0 || live.boat_vy[bid] != 0) && ((tick + (unsigned)bid) & 7u) == 0u) {
                int bx = (live.boat_x[bid] >> 1) - live.boat_vx[bid] * 2;
                int by = (live.boat_y[bid] >> 1) - live.boat_vy[bid] * 2;
                spawn_particle_raw(bx, by, 0, 0, 5, 31);
            }
        }
    }
    if ((tick & 15u) == 3u) {
        for (int t = 1; t <= MAX_TRIBES; t++) {
            if (!live.tribe_active[t]) continue;
            int cx = live.tribe_cap_x[t], cy = live.tribe_cap_y[t];
            if (cx > 1 && cy > 1) {
                spawn_particle_raw(cx * 8 + 4, cy * 8 - 6, ((tick >> 4) & 1u) ? 1 : 0, -1, 7, 19);
            }
        }
    }

    // 2. Shipyards & Twin-Sail Galleons (SHP): max 3 docks/tribe, min spacing >= 6 tiles
    if ((tick % 30u) == 10u) {
        for (int t = 1; t <= MAX_TRIBES; t++) {
            if (!live.tribe_active[t]) continue;
            int cx = live.tribe_cap_x[t], cy = live.tribe_cap_y[t];
            int t_docks = 0;
            for (int dy = -20; dy <= 20; dy++) {
                int yy = cy + dy; if (yy < 0 || yy >= GRID_H) continue;
                for (int dx = -20; dx <= 20; dx++) {
                    int xx = cx + dx; if (xx < 0 || xx >= GRID_W) continue;
                    int idx = yy * GRID_W + xx;
                    if (live.building[idx] == BUILDING_DOCK && live.owner[idx] == (uint8_t)t) t_docks++;
                }
            }
            if (t_docks < 3 && g_tribe_stone[t] >= 12) {
                int found_dock = 0;
                for (int dy = -16; dy <= 16 && !found_dock; dy++) {
                    int y = cy + dy;
                    if (y < 2 || y >= GRID_H - 2) continue;
                    for (int dx = -16; dx <= 16 && !found_dock; dx++) {
                        int x = cx + dx;
                        if (x < 2 || x >= GRID_W - 2) continue;
                        int ci = y * GRID_W + x;
                        if (live.terrain[ci] < 2u || live.building[ci] != 0) continue;
                        // Enforce minimum Chebyshev spacing >= 6 from any existing dock
                        int too_close = 0;
                        for (int sy = y - 5; sy <= y + 5 && !too_close; sy++) {
                            if (sy < 0 || sy >= GRID_H) continue;
                            for (int sx = x - 5; sx <= x + 5; sx++) {
                                if (sx < 0 || sx >= GRID_W) continue;
                                if (live.building[sy * GRID_W + sx] == BUILDING_DOCK) { too_close = 1; break; }
                            }
                        }
                        if (too_close) continue;
                        int wx = -1, wy = -1;
                        if (live.terrain[ci - 1] <= 1u) { wx = x - 1; wy = y; }
                        else if (live.terrain[ci + 1] <= 1u) { wx = x + 1; wy = y; }
                        else if (live.terrain[ci - GRID_W] <= 1u) { wx = x; wy = y - 1; }
                        else if (live.terrain[ci + GRID_W] <= 1u) { wx = x; wy = y + 1; }
                        if (wx >= 0) {
                            live.building[ci] = BUILDING_DOCK;
                            live.owner[ci] = (uint8_t)t;
                            g_tribe_stone[t] -= 12;
                            g_shipyard_count++;
                            clear_trees_around(x, y, 2);
                            spawn_event_bubble(BUB_DOCK, (uint8_t)t, x * 8 + 4, y * 8);
                            if (live.tribe_boats[t] < 3 && total_ships_alive() < 15u) {
                                for (int bid = 0; bid < MAX_BOATS; bid++) {
                                    if (!live.boat_alive[bid]) {
                                        live.boat_alive[bid] = 1;
                                        live.boat_tribe[bid] = (uint8_t)t;
                                        live.boat_x[bid] = (int16_t)((wx << 4) + 8);
                                        live.boat_y[bid] = (int16_t)((wy << 4) + 8);
                                        live.boat_vx[bid] = 1;
                                        live.boat_vy[bid] = 0;
                                        live.boat_facing[bid] = 1;
                                        live.boat_timer[bid] = 60;
                                        live.tribe_boats[t]++;
                                        spawn_event_bubble(BUB_SHIP, (uint8_t)t, wx * 8 + 4, wy * 8);
                                        break;
                                    }
                                }
                            }
                            found_dock = 1;
                        }
                    }
                }
            }
        }
    }

    // 3. Road Cargo Carts (CRT): wooden wagons carrying stone/grain near tribe capitals
    if ((tick % 16u) == 0u) {
        for (int t = 1; t <= MAX_TRIBES; t++) {
            if (!live.tribe_active[t]) continue;
            int has_cart = 0;
            for (int i = 0; i < MAX_CARTS; i++) {
                if (g_carts[i].alive && g_carts[i].tribe == t) { has_cart++; }
            }
            if (has_cart < 2) {
                for (int i = 0; i < MAX_CARTS; i++) {
                    if (!g_carts[i].alive) {
                        int cx = live.tribe_cap_x[t], cy = live.tribe_cap_y[t];
                        g_carts[i].alive = 1;
                        g_carts[i].tribe = (uint8_t)t;
                        g_carts[i].cargo_type = (g_tribe_stone[t] > 0 && (i & 1) == 0) ? 1u : 2u;
                        g_carts[i].x = (int16_t)(cx * 8 + ((i & 1) ? -12 : 12));
                        g_carts[i].y = (int16_t)(cy * 8 + ((i & 1) ? 4 : -4));
                        g_carts[i].vx = (i & 1) ? 1 : -1;
                        g_carts[i].vy = 0;
                        g_carts[i].timer = 64;
                        break;
                    }
                }
            }
        }
    }

    // 4. V8 Multi-Tribe Balance: Pioneer Dispersal & Tribe Schism / Rebirth (eliminates red-only monopoly)
    if ((tick % 40u) == 15u) {
        int dom_t = -1, dom_pop = 0;
        for (int t = 1; t <= MAX_TRIBES; t++) {
            if (live.tribe_active[t] && live.tribe_pop[t] > dom_pop) {
                dom_pop = live.tribe_pop[t];
                dom_t = t;
            }
        }
        // Check if any tribe slot is extinct or very weak while a dominant tribe is thriving
        if (dom_t >= 1 && dom_pop >= 18) {
            for (int nt = 1; nt <= MAX_TRIBES; nt++) {
                if (nt == dom_t) continue;
                if (live.tribe_active[nt] && live.tribe_pop[nt] >= 10) continue;
                // Find fertile land away from dominant capital to found a new/sister settlement
                int dcx = live.tribe_cap_x[dom_t], dcy = live.tribe_cap_y[dom_t];
                int fx = -1, fy = -1;
                for (int tries = 0; tries < 40; tries++) {
                    int rx = 12 + (int)((tick * 37u + (unsigned)nt * 53u + (unsigned)tries * 29u) % (unsigned)(GRID_W - 24));
                    int ry = 10 + (int)((tick * 23u + (unsigned)nt * 41u + (unsigned)tries * 19u) % (unsigned)(GRID_H - 20));
                    int dx = rx - dcx, dy = ry - dcy;
                    if (dx * dx + dy * dy < 16 * 16) continue;
                    int ci = ry * GRID_W + rx;
                    if (live.terrain[ci] == 3u && live.building[ci] == 0u) {
                        fx = rx; fy = ry; break;
                    }
                }
                if (fx >= 0) {
                    live.tribe_active[nt] = 1;
                    live.tribe_cap_x[nt] = (uint8_t)fx;
                    live.tribe_cap_y[nt] = (uint8_t)fy;
                    if (g_tribe_stone[nt] < 16) g_tribe_stone[nt] = 16;
                    spawn_event_bubble(BUB_SCHISM, (uint8_t)nt, fx * 8 + 4, fy * 8 - 4);
                    int moved = 0;
                    for (int id = 0; id < MAX_NPCS && moved < 6; id++) {
                        if (live.npc_alive[id] && live.npc_tribe[id] == (uint8_t)dom_t &&
                            live.npc_age[id] >= NPC_CHILD_AGE_TICKS && live.tribe_pop[dom_t] > 12) {
                            live.npc_tribe[id] = (uint8_t)nt;
                            live.npc_x[id] = (int16_t)(fx * 16 + (moved - 2) * 14);
                            live.npc_y[id] = (int16_t)(fy * 16 + ((moved & 1) ? 10 : -10));
                            live.territory[fy * GRID_W + fx] = (uint8_t)nt;
                            live.tribe_pop[dom_t]--;
                            live.tribe_pop[nt]++;
                            moved++;
                        }
                    }
                    break;
                }
            }
        }
        // Pioneer push: nudge excess idle workers outward from crowded capitals
        for (int t = 1; t <= MAX_TRIBES; t++) {
            if (!live.tribe_active[t] || live.tribe_pop[t] < 14) continue;
            int cx = live.tribe_cap_x[t], cy = live.tribe_cap_y[t];
            int pushed = 0;
            for (int id = 0; id < MAX_NPCS && pushed < 4; id++) {
                if (!live.npc_alive[id] || live.npc_tribe[id] != (uint8_t)t) continue;
                int tx = live.npc_x[id] >> 4, ty = live.npc_y[id] >> 4;
                if (abs(tx - cx) <= 4 && abs(ty - cy) <= 4) {
                    int px = (id & 1) ? 3 : -3;
                    int py = (id & 2) ? 3 : -3;
                    live.npc_vx[id] = (int8_t)px;
                    live.npc_vy[id] = (int8_t)py;
                    pushed++;
                }
            }
        }
    }

    unsigned vis_c = 0;
    int cam_px_x = cam_x * 8, cam_px_y = cam_y * 8;
    for (int i = 0; i < MAX_CARTS; i++) {
        if (!g_carts[i].alive) continue;
        if ((tick & 1u) == 0u) {
            int nx = g_carts[i].x + g_carts[i].vx;
            int ny = g_carts[i].y + g_carts[i].vy;
            int tx = nx / 8, ty = ny / 8;
            if (tx >= 1 && tx < GRID_W - 1 && ty >= 1 && ty < GRID_H - 1 &&
                live.terrain[ty * GRID_W + tx] >= 2u) {
                g_carts[i].x = (int16_t)nx;
                g_carts[i].y = (int16_t)ny;
            } else {
                g_carts[i].vx = (int8_t)(-g_carts[i].vx);
                g_carts[i].vy = (int8_t)(-g_carts[i].vy);
            }
            if (--g_carts[i].timer == 0) {
                g_carts[i].vx = (int8_t)(-g_carts[i].vx);
                g_carts[i].timer = 64;
                g_carts[i].cargo_type = (g_carts[i].cargo_type == 1u) ? 2u : 1u;
            }
        }
        int sx = g_carts[i].x - cam_px_x + 16;
        int sy = g_carts[i].y - cam_px_y + 16;
        if (sx >= 16 && sx < SCREEN_W + 16 && sy >= 16 && sy < VIS_H_25D + 16) {
            uint8_t *cp = g_cart_pkt + vis_c * 6u;
            cp[0] = (uint8_t)(sx & 0xff); cp[1] = (uint8_t)((sx >> 8) & 0xff);
            cp[2] = (uint8_t)(sy & 0xff); cp[3] = (uint8_t)((sy >> 8) & 0xff);
            cp[4] = g_carts[i].tribe;
            cp[5] = g_carts[i].cargo_type;
            vis_c++;
        }
    }
    *out_cart_cnt = vis_c;
}

static void update_v9_ai_and_bubbles(uint32_t tick, int cam_x, int cam_y, unsigned tree_stage,
                                     unsigned *out_bub_cnt, unsigned *out_kite_cnt) {
    if (!g_v9_init) {
        g_v9_init = 1;
        for (int i = 0; i < MAX_NPCS; i++) {
            uint32_t h = (uint32_t)(i * 2654435761u) ^ 0x9e3779b9u;
            g_npc_mem[i].curiosity = (uint8_t)(60u + (h % 196u)); /* 60..255 */
            g_npc_mem[i].flags = 0;
            g_npc_mem[i].gx = 0;
            g_npc_mem[i].gy = 0;
        }
        for (int a = 0; a < MAX_ANIMALS; a++) {
            g_dog_owner[a] = -1;
            g_dog_state[a] = 0;
        }
        g_prev_tree_stage = (int)tree_stage;
    }

    /* 1. World Tree upgrade bubble */
    if ((int)tree_stage > g_prev_tree_stage) {
        g_prev_tree_stage = (int)tree_stage;
        for (int i = 0; i < GRID_W * GRID_H; i++) {
            if (live.resource[i] == RESOURCE_WORLD_TREE) {
                spawn_event_bubble(BUB_TREE, 0, (i % GRID_W) * 8 + 4, (i / GRID_W) * 8 - 8);
                break;
            }
        }
    }

    /* 2. Cache-friendly contiguous Utility AI + Individual Memory (16 NPCs/tick, 1 packed struct) */
    static uint32_t g_last_bub_tick[BUB_KIND_COUNT];
    if ((tick & 3u) == 0u) {
        int base = (int)(((tick >> 2) & 15u) * 16u);
        for (int id = base; id < base + 16 && id < MAX_NPCS; id++) {
            if (!live.npc_alive[id]) continue;
            int tx = live.npc_x[id] >> FP_SHIFT;
            int ty = live.npc_y[id] >> FP_SHIFT;
            if (tx < 1 || tx >= GRID_W - 1 || ty < 1 || ty >= GRID_H - 1) continue;
            int ci = ty * GRID_W + tx;
            uint8_t tr = live.npc_tribe[id];
            NpcMem *m = &g_npc_mem[id];

            if (!(m->flags & 1u)) {
                if (live.terrain[ci - 1] <= 1u || live.terrain[ci + 1] <= 1u ||
                    live.terrain[ci - GRID_W] <= 1u || live.terrain[ci + GRID_W] <= 1u) {
                    m->flags = (uint8_t)((m->flags | 1u) & 0xf3u);
                    g_seen_sea_count++;
                    if (tick >= g_last_bub_tick[BUB_SEA] + 10u) {
                        g_last_bub_tick[BUB_SEA] = tick;
                        spawn_event_bubble(BUB_SEA, tr, live.npc_x[id] >> 1, (live.npc_y[id] >> 1) - 4);
                    }
                }
            }
            if (!(m->flags & 2u) && live.terrain[ci] >= 4u) {
                m->flags |= 2u;
                if (((m->flags >> 2) & 3u) == 2u) m->flags &= 0xf3u;
                g_seen_peak_count++;
                if (tick >= g_last_bub_tick[BUB_PEAK] + 12u) {
                    g_last_bub_tick[BUB_PEAK] = tick;
                    spawn_event_bubble(BUB_PEAK, tr, live.npc_x[id] >> 1, (live.npc_y[id] >> 1) - 4);
                }
            }

            if (live.npc_hunger[id] < 115 && m->curiosity >= 165 && live.npc_age[id] >= NPC_CHILD_AGE_TICKS) {
                uint8_t seen_sea = (m->flags & 1u);
                uint8_t seen_pk  = (m->flags & 2u);
                uint8_t want_sea = (!seen_sea && ((id & 1) == 0 || seen_pk));
                uint8_t want_pk  = (!seen_pk && !want_sea);
                if (want_sea || want_pk) {
                    int sx = 16 + (int)((tick * 19u + (unsigned)id * 31u) & 127u);
                    int sy = 13 + (int)((tick * 13u + (unsigned)id * 29u) & 63u);
                    uint8_t st = live.terrain[sy * GRID_W + sx];
                    if ((want_sea && st <= 1u) || (want_pk && st >= 4u)) {
                        m->flags = (uint8_t)((m->flags & 0xf3u) | (want_sea ? 4u : 8u));
                        m->gx = (uint8_t)sx;
                        m->gy = (uint8_t)sy;
                    }
                }
            } else {
                m->flags &= 0xf3u;
            }

            if ((m->flags >> 2) & 3u) {
                int dx = (int)m->gx - tx;
                int dy = (int)m->gy - ty;
                if (dx != 0) live.npc_vx[id] = (dx > 0) ? 1 : -1;
                if (dy != 0) live.npc_vy[id] = (dy > 0) ? 1 : -1;
            }
            /* V10 Daily Activities (lightweight O(1) inside existing 16-NPC slice): SKI & ASTRO */
            if (live.terrain[ci] >= 4u && m->curiosity >= 140u && ((tick + (unsigned)id) & 15u) == 0u) {
                live.npc_vy[id] = 1;
                live.npc_vx[id] = (int8_t)((id & 1) ? 1 : -1);
                spawn_particle_raw(live.npc_x[id] >> 1, live.npc_y[id] >> 1, 0, -1, 5, 31);
                g_ski_count++;
            }
            unsigned tod_now = g_last_eclipse ? 2u : ((tick / 160u) & 3u);
            if ((tod_now == 1u || tod_now == 2u || g_last_eclipse) && m->curiosity >= 150u &&
                tick >= g_last_bub_tick[BUB_STAR] + 14u) {
                g_last_bub_tick[BUB_STAR] = tick;
                g_astro_count++;
                spawn_event_bubble(BUB_STAR, tr, live.npc_x[id] >> 1, (live.npc_y[id] >> 1) - 4);
            }
            /* V12 Real-NPC Shoreline Reclamation (only when this real NPC stands within dist <= 2 of shallow sea) */
            if (g_mass_pool > 0u && tr >= 1u && tr <= MAX_TRIBES) {
                static const int RD[4][2] = {{1,0},{-1,0},{0,1},{0,-1}};
                for (int d = 0; d < 4; d++) {
                    int rx = tx + RD[d][0], ry = ty + RD[d][1];
                    if (rx < 2 || rx >= GRID_W - 2 || ry < 2 || ry >= GRID_H - 2) continue;
                    int ri = ry * GRID_W + rx;
                    if (live.terrain[ri] <= 1u && live.building[ri] == BUILDING_NONE && !is_castle_moat_tile(rx, ry)) {
                        live.terrain[ri] = 2u;
                        live.owner[ri] = tr;
                        live.territory[ri] = tr;
                        g_mass_pool--;
                        g_mass_recl++;
                        spawn_particle_raw(rx * 8 + 4, ry * 8 + 4, 0, -1, 9, 22);
                        spawn_particle_raw(rx * 8 + 2, ry * 8 + 2, 1, -1, 7, 31);
                        break;
                    }
                }
            }
            /* V12 Real-NPC Strategic Strait Bridge Construction (tile-by-tile, strictly non-moat) */
            if (tr >= 1u && tr <= MAX_TRIBES && g_tribe_stone[tr] >= 4 && ((tick + (unsigned)id) & 7u) == 0u) {
                static const int BD[4][2] = {{1,0},{-1,0},{0,1},{0,-1}};
                for (int d = 0; d < 4; d++) {
                    int bx = tx + BD[d][0], by = ty + BD[d][1];
                    if (bx < 2 || bx >= GRID_W - 2 || by < 2 || by >= GRID_H - 2) continue;
                    int bi = by * GRID_W + bx;
                    if (live.terrain[bi] <= 1u && live.building[bi] == BUILDING_NONE && !is_castle_moat_tile(bx, by)) {
                        int opp_x = tx + BD[d][0] * 2, opp_y = ty + BD[d][1] * 2;
                        if (opp_x >= 1 && opp_x < GRID_W - 1 && opp_y >= 1 && opp_y < GRID_H - 1 &&
                            (live.terrain[opp_y * GRID_W + opp_x] >= 2u || live.building[opp_y * GRID_W + opp_x] == BUILDING_BRIDGE)) {
                            live.building[bi] = BUILDING_BRIDGE;
                            live.owner[bi] = tr;
                            g_tribe_stone[tr] -= 4;
                            g_bridge_count++;
                            spawn_particle_raw(bx * 8 + 4, by * 8 + 4, 0, -1, 10, 18);
                            spawn_event_bubble(BUB_BRIDGE, tr, bx * 8 + 4, by * 8);
                            break;
                        }
                    }
                }
            }
            /* V14 Border Patrols & Resource-driven Skirmishes (low-pop protected > 4) */
            if (tr >= 1u && tr <= MAX_TRIBES && live.tribe_pop[tr] > 4 && (id & 7) == 0 && live.npc_hunger[id] < 130) {
                int rival = (tr % 5) + 1;
                if (rival != tr && live.tribe_active[rival] && live.tribe_pop[rival] > 4) {
                    int mx = (live.tribe_cap_x[tr] + live.tribe_cap_x[rival]) >> 1;
                    int my = (live.tribe_cap_y[tr] + live.tribe_cap_y[rival]) >> 1;
                    int dx = mx - tx, dy = my - ty;
                    if (dx != 0) live.npc_vx[id] = (dx > 0) ? 1 : -1;
                    if (dy != 0) live.npc_vy[id] = (dy > 0) ? 1 : -1;
                }
            }
            /* V14 Conflict check: nearby rival territory OR rival NPC */
            if (tr >= 1u && tr <= MAX_TRIBES && live.tribe_pop[tr] > 4) {
                uint8_t nt = live.territory[ci];
                if (nt == 0 || nt == tr) {
                    static const int WD[8][2] = {{-1,0},{1,0},{0,-1},{0,1},{-2,0},{2,0},{0,-2},{0,2}};
                    for (int k = 0; k < 8; k++) {
                        int wx = tx + WD[k][0], wy = ty + WD[k][1];
                        if (wx < 0 || wx >= GRID_W || wy < 0 || wy >= GRID_H) continue;
                        uint8_t cand = live.territory[wy * GRID_W + wx];
                        if (cand >= 1u && cand != tr) { nt = cand; break; }
                    }
                }
                if (nt == 0 || nt == tr) {
                    int r_cand = (int)((tick + (unsigned)id * 7u) & 63u);
                    if (r_cand != id && live.npc_alive[r_cand] && live.npc_tribe[r_cand] != tr && live.npc_tribe[r_cand] >= 1u) {
                        int ddx = live.npc_x[r_cand] - live.npc_x[id];
                        int ddy = live.npc_y[r_cand] - live.npc_y[id];
                        if (ddx > -56 && ddx < 56 && ddy > -56 && ddy < 56) nt = live.npc_tribe[r_cand];
                    }
                }
                if (nt >= 1u && nt <= MAX_TRIBES && nt != tr && live.tribe_pop[nt] > 4) {
                    if (tick >= g_last_bub_tick[BUB_WAR] + 6u) {
                        g_last_bub_tick[BUB_WAR] = tick;
                        g_war_count++;
                        live.territory[ci] = tr;
                        live.npc_flash[id] = 6;
                        live.npc_vx[id] = (int8_t)((id & 1) ? -2 : 2);
                        live.npc_vy[id] = (int8_t)((tick & 1) ? -1 : 1);
                        if (live.npc_hp[id] > 10) live.npc_hp[id] -= 8;
                        spawn_particle_raw(live.npc_x[id] >> 1, live.npc_y[id] >> 1, -1, -1, 9, 23);
                        spawn_particle_raw((live.npc_x[id] >> 1) + 2, (live.npc_y[id] >> 1) - 1, 1, -1, 8, 20);
                        spawn_event_bubble(BUB_WAR, tr, live.npc_x[id] >> 1, (live.npc_y[id] >> 1) - 4);
                    }
                }
            }
        }
    }

    /* 3. Lightweight Companion Dog owner binding & heart reunion (O(1) per dog, zero full-scan) */
    if ((tick & 3u) == 2u) {
        int dbase = (int)(((tick >> 2) & 7u) * 16u);
        for (int aid = dbase; aid < dbase + 16 && aid < MAX_ANIMALS; aid++) {
            if (!live.anim_alive[aid] || live.anim_species[aid] != ANIMAL_DOG) continue;
            uint8_t ds = g_dog_state[aid];
            uint8_t cd = ds >> 1;
            if (cd > 8) cd -= 8; else cd = 0;
            uint8_t away = ds & 1u;
            int oid = g_dog_owner[aid];
            if (oid < 0 || oid >= MAX_NPCS || !live.npc_alive[oid]) {
                /* O(1) deterministic candidate probe instead of scanning 128-1024 NPCs */
                int cand = (int)((tick + (unsigned)aid * 13u) & 63u);
                if (live.npc_alive[cand]) {
                    g_dog_owner[aid] = (int16_t)cand;
                    oid = cand;
                    away = 0;
                }
            }
            if (oid >= 0 && oid < MAX_NPCS && live.npc_alive[oid]) {
                int dx = (int)live.npc_x[oid] - (int)live.anim_x[aid];
                int dy = (int)live.npc_y[oid] - (int)live.anim_y[aid];
                int adx = dx < 0 ? -dx : dx;
                int ady = dy < 0 ? -dy : dy;
                if (adx > 40 || ady > 40) {
                    away = 1;
                    live.anim_vx[aid] = (int8_t)(dx > 6 ? 2 : (dx < -6 ? -2 : 0));
                    live.anim_vy[aid] = (int8_t)(dy > 6 ? 2 : (dy < -6 ? -2 : 0));
                } else if (away && adx <= 24 && ady <= 24 && cd == 0) {
                    away = 0;
                    cd = 60;
                    g_dog_reunion_count++;
                    spawn_event_bubble(BUB_HEART, live.anim_tribe[aid], live.anim_x[aid] >> 1, (live.anim_y[aid] >> 1) - 4);
                }
            }
            g_dog_state[aid] = (uint8_t)((cd << 1) | away);
        }
    }

    /* 4. Age bubbles & pack visible ones (fast bitmask skip when empty) */
    unsigned bvis = 0;
    uint16_t mask = g_bub_alive_mask;
    if (mask) {
        int cam_px_x = cam_x * 8, cam_px_y = cam_y * 8;
        for (int i = 0; i < MAX_BUBBLES; i++) {
            uint16_t bit = (uint16_t)(1u << i);
            if (!(mask & bit)) continue;
            EventBubble *b = &g_bubbles[i];
            if (++b->age >= b->ttl) {
                b->alive = 0;
                g_bub_alive_mask &= (uint16_t)~bit;
                continue;
            }
            int sx = (int)b->x - cam_px_x + 16;
            int sy = (int)b->y - cam_px_y + 16;
            if (sx >= 16 && sx < SCREEN_W + 16 && sy >= 16 && sy < VIS_H_25D + 16) {
                uint8_t *bp = g_bub_pkt + bvis * 6u;
                bp[0] = (uint8_t)(sx & 0xff);
                bp[1] = (uint8_t)((sx >> 8) & 0xff);
                bp[2] = (uint8_t)(sy & 0xff);
                bp[3] = (uint8_t)((sy >> 8) & 0xff);
                bp[4] = (uint8_t)((b->kind & 0x0fu) | ((b->tribe & 0x07u) << 4));
                bp[5] = b->age;
                bvis++;
            }
        }
    }
    if (out_bub_cnt) *out_bub_cnt = bvis;

    /* 5. V10 Kite Flying (CLEAR/BREEZE): up to MAX_KITES visible curious NPCs/children */
    unsigned kvis = 0;
    int wx_tx = cam_x + 40;
    int wx_ty = cam_y + 22;
    if (wx_tx < 0) wx_tx = 0; if (wx_tx >= GRID_W) wx_tx = GRID_W - 1;
    if (wx_ty < 0) wx_ty = 0; if (wx_ty >= GRID_H) wx_ty = GRID_H - 1;
    int zx = wx_tx / 20; if (zx > 7) zx = 7;
    int zy = wx_ty / 18; if (zy > 4) zy = 4;
    uint8_t cam_wx = live.weather[zy * 8 + zx];
    /* V13 Kite Flying REQUIRES WIND: ONLY in BREEZE (1) or light RAIN (2); zero kites in calm CLEAR (0) or STORM (3)! */
    if ((cam_wx == 1u || cam_wx == 2u) && !g_last_eclipse) {
        int cam_px_x = cam_x * 8, cam_px_y = cam_y * 8;
        int start = (int)((tick >> 4) & 31u);
        for (int s = 0; s < 64 && kvis < MAX_KITES; s++) {
            int id = (start + s) & 63;
            if (!live.npc_alive[id]) continue;
            if (g_npc_mem[id].curiosity < 165u && live.npc_age[id] >= NPC_CHILD_AGE_TICKS) continue;
            int sx = (int)(live.npc_x[id] >> 1) - cam_px_x + 16;
            int sy = (int)(live.npc_y[id] >> 1) - cam_px_y + 16;
            if (sx >= 24 && sx < SCREEN_W + 8 && sy >= 32 && sy < VIS_H_25D + 8) {
                uint8_t *kp = g_kite_pkt + kvis * 6u;
                kp[0] = (uint8_t)(sx & 0xff);
                kp[1] = (uint8_t)((sx >> 8) & 0xff);
                kp[2] = (uint8_t)(sy & 0xff);
                kp[3] = (uint8_t)((sy >> 8) & 0xff);
                kp[4] = live.npc_tribe[id] & 7u;
                kp[5] = (uint8_t)((id * 11) & 255);
                kvis++;
            }
        }
        if (kvis > 0u && (tick & 15u) == 0u) g_kite_count += kvis;
    }
    if (out_kite_cnt) *out_kite_cnt = kvis;
}

extern void vdma_set_eco_state(unsigned eco, unsigned era);
extern void vdma_set_ruin_ptr(const uint8_t *ruin_stage);

/* V25/V26 Building Decay / Ruins / Rubble / Strict Zero-Error Locked Wood & Stone */
static uint16_t g_bldg_last_visit[GRID_W * GRID_H];
static uint8_t  g_bldg_ruin_stage[GRID_W * GRID_H];
static uint8_t  g_bldg_bio_locked[GRID_W * GRID_H];
static uint8_t  g_bldg_mass_locked[GRID_W * GRID_H];
static unsigned g_bldg_ruins_cnt = 0u;
static unsigned g_bldg_decayed_cnt = 0u;
static uint32_t g_bldg_mass_total = 0u;

/* V18 Ecological Health, 12 Awakening Roles & Dual Ending System */
#define AWAK_COUNT 12
enum {
    ERA_GROWTH = 0,
    ERA_CRISIS = 1,
    ERA_AWAKENING = 2,
    ERA_RENEWAL = 3,
    ERA_COLLAPSE = 4
};
static const char *const g_era_names[5] = { "GROWTH", "CRISIS", "AWAKENING", "RENEWAL", "COLLAPSE" };
static unsigned g_eco_score = 82u;
static unsigned g_era = ERA_GROWTH;
static unsigned g_eco_collapse_ticks = 0u;
static unsigned g_eco_crisis_ticks = 0u;
static unsigned g_eco_renew_ticks = 0u;
static unsigned g_replant_cnt = 0u;
static uint8_t  g_awak_role[MAX_NPCS];
static unsigned g_awak_cnt[AWAK_COUNT];

static void update_eco_and_awakening_v18(uint32_t tick, unsigned pop) {
    if (tick == 0u) {
        g_eco_score = 82u;
        g_era = ERA_GROWTH;
        g_eco_collapse_ticks = 0u;
        g_eco_crisis_ticks = 0u;
        g_eco_renew_ticks = 0u;
        g_replant_cnt = 0u;
        g_bldg_ruins_cnt = 0u;
        g_bldg_decayed_cnt = 0u;
        g_bldg_mass_total = 0u;
        memset(g_bldg_last_visit, 0, sizeof(g_bldg_last_visit));
        memset(g_bldg_ruin_stage, 0, sizeof(g_bldg_ruin_stage));
        memset(g_bldg_bio_locked, 0, sizeof(g_bldg_bio_locked));
        memset(g_bldg_mass_locked, 0, sizeof(g_bldg_mass_locked));
        memset(g_awak_role, 0, sizeof(g_awak_role));
        memset(g_awak_cnt, 0, sizeof(g_awak_cnt));
        vdma_set_eco_state(g_eco_score, g_era);
        vdma_set_ruin_ptr(g_bldg_ruin_stage);
        return;
    }
    if ((tick & 15u) != 0u) return;

    /* V25: Refresh last-visited tick around every living NPC (Manhattan ±2) */
    uint16_t t4 = (uint16_t)(tick >> 2);
    for (unsigned id = 0u; id < MAX_NPCS; id++) {
        if (!live.npc_alive[id]) continue;
        int nx = (live.npc_x[id] >> 4);
        int ny = (live.npc_y[id] >> 4);
        for (int dy = -2; dy <= 2; dy++) {
            int y = ny + dy;
            if (y < 0 || y >= GRID_H) continue;
            for (int dx = -2; dx <= 2; dx++) {
                int x = nx + dx;
                if (x < 0 || x >= GRID_W) continue;
                int ni = y * GRID_W + x;
                if (live.building[ni] != 0u) {
                    g_bldg_last_visit[ni] = t4;
                    if (g_bldg_ruin_stage[ni] != 0u) g_bldg_ruin_stage[ni] = 0u;
                }
            }
        }
    }

    /* V23/V25: Single-pass tree count, stump decay & neglected building decay -> ruins -> rubble -> gone! */
    unsigned trees = 0u, houses = 0u, ruins_now = 0u;
    for (int gi = 0; gi < GRID_W * GRID_H; gi++) {
        uint8_t rt = live.resource[gi];
        if (rt == RESOURCE_TREE && live.amount[gi] > 0) trees++;
        else if (rt == 4u) {
            unsigned da = (unsigned)live.tree_age[gi] + 180u;
            if (da >= 360u) {
                live.resource[gi] = 0u;
                live.amount[gi] = 0u;
                live.tree_age[gi] = 0u;
                g_bio_pool += STUMP_BIO_VAL;
                g_bio_stumps_decayed++;
            } else {
                live.tree_age[gi] = (uint16_t)da;
            }
        }
        uint8_t bt = live.building[gi];
        if (bt != 0u) {
            if (bt == BUILDING_HOUSE) houses++;
            if (bt != BUILDING_ROAD && bt != BUILDING_FARM && bt != BUILDING_MOAT && bt != BUILDING_BRIDGE) {
                uint32_t last_t = ((uint32_t)g_bldg_last_visit[gi]) << 2;
                uint32_t idle = (tick > last_t) ? (tick - last_t) : 0u;
                uint32_t t_ruin   = (bt == BUILDING_CASTLE) ? 1200u : 160u;
                uint32_t t_rubble = (bt == BUILDING_CASTLE) ? 1800u : 320u;
                uint32_t t_gone   = (bt == BUILDING_CASTLE) ? 2400u : 480u;
                if (idle >= t_gone) {
                    live.building[gi] = 0u;
                    live.owner[gi] = 0u;
                    g_bldg_ruin_stage[gi] = 0u;
                    g_bldg_last_visit[gi] = 0u;
                    g_bldg_decayed_cnt++;
                    /* V26 Strict zero-error conservation: refund ONLY actually locked wood/stone */
                    if (g_bldg_bio_locked[gi] > 0u) {
                        g_bio_pool += g_bldg_bio_locked[gi];
                        g_bldg_bio_locked[gi] = 0u;
                    }
                    if (g_bldg_mass_locked[gi] > 0u) {
                        uint8_t ml = g_bldg_mass_locked[gi];
                        g_mass_pool += ml;
                        g_bldg_mass_total = (g_bldg_mass_total >= ml) ? (g_bldg_mass_total - ml) : 0u;
                        g_bldg_mass_locked[gi] = 0u;
                    }
                } else if (idle >= t_rubble) {
                    g_bldg_ruin_stage[gi] = 2u;
                    ruins_now++;
                } else if (idle >= t_ruin) {
                    g_bldg_ruin_stage[gi] = 1u;
                    ruins_now++;
                } else {
                    g_bldg_ruin_stage[gi] = 0u;
                }
            }
        }
    }
    g_bldg_ruins_cnt = ruins_now;
    int eco = (int)(trees / 13u) - (int)(houses * 3u) - (int)(pop / 8u) + (int)(g_replant_cnt / 2u);
    if (eco < 0) eco = 0;
    if (eco > 100) eco = 100;
    g_eco_score = (unsigned)eco;
    /* V22: Gentle ecological carrying capacity cap (converges ~72..96) */
    int cap_v22 = 64 + (int)(g_eco_score / 4u) + (int)(houses * 2u);
    if (cap_v22 < 72) cap_v22 = 72;
    if (cap_v22 > 96) cap_v22 = 96;
    g_pop_cap = (unsigned)cap_v22;

    /* V19 Long-arc state machine: GROWTH -> CRISIS -> AWAKENING -> (RENEWAL | COLLAPSE) */
    if (g_era == ERA_GROWTH) {
        if (tick >= 300u && (g_eco_score < 66u || trees < 1015u || houses >= 5u)) {
            g_era = ERA_CRISIS;
            g_eco_crisis_ticks = 0u;
        } else if (tick >= 540u && g_eco_score < 74u) {
            g_era = ERA_CRISIS;
            g_eco_crisis_ticks = 0u;
        }
    } else if (g_era == ERA_CRISIS) {
        g_eco_crisis_ticks += 16u;
        if ((g_eco_crisis_ticks >= 160u && (g_eco_score < 68u || trees < 1010u || tick >= 480u)) ||
            (g_eco_score < 48u && g_eco_crisis_ticks >= 64u)) {
            g_era = ERA_AWAKENING;
            g_eco_renew_ticks = 0u;
            g_eco_collapse_ticks = 0u;
        }
    } else if (g_era == ERA_AWAKENING) {
        /* Appoint living NPCs across all 12 distinct thinker/conservationist roles */
        for (unsigned id = 0u; id < MAX_NPCS; id++) {
            if (!live.npc_alive[id]) continue;
            if (g_awak_role[id] == 0u) {
                unsigned role_idx = (id + tick) % AWAK_COUNT;
                if (g_awak_cnt[role_idx] < 2u || (id & 3u) == 0u) {
                    g_awak_role[id] = (uint8_t)(role_idx + 1u);
                    g_awak_cnt[role_idx]++;
                }
            }
            unsigned ar = g_awak_role[id];
            /* Foresters (5), Agronomists (8), Eco-Architects (9), Naturalists (11) replant trees! */
            if (ar == 5u || ar == 8u || ar == 9u || ar == 11u) {
                if (((id + (tick >> 4)) & 3u) == 0u) {
                    int nx = (live.npc_x[id] >> 4);
                    int ny = (live.npc_y[id] >> 4);
                    if (nx > 1 && nx + 1 < GRID_W && ny > 1 && ny + 1 < GRID_H) {
                        int ci = ny * GRID_W + nx;
                        if (live.terrain[ci] == 3u && live.building[ci] == 0u && live.resource[ci] == 0u && g_bio_pool >= 6u) {
                            live.resource[ci] = RESOURCE_TREE;
                            live.amount[ci] = 6u;
                            live.tree_age[ci] = 0u;
                            g_bio_pool -= 6u;
                            g_replant_cnt++;
                        }
                    }
                }
            }
        }
        if (g_replant_cnt >= 32u && g_eco_score >= 64u) {
            g_eco_renew_ticks += 16u;
            g_eco_collapse_ticks = 0u;
            if (g_eco_renew_ticks >= 120u) g_era = ERA_RENEWAL;
        } else if (g_eco_score <= 22u) {
            g_eco_collapse_ticks += 16u;
            g_eco_renew_ticks = 0u;
            if (g_eco_collapse_ticks >= 160u) g_era = ERA_COLLAPSE;
        } else {
            g_eco_renew_ticks = 0u;
            g_eco_collapse_ticks = 0u;
        }
    }
    vdma_set_eco_state(g_eco_score, g_era);
}

int main(void) {
    board_init(); setvbuf(stdout, NULL, _IONBF, 0);
    printf("SILICONARIUM FPGA CPU BOOT FW=P2B_M3_PLY2D_V29\r\n");
    JSRuntime *runtime = JS_NewRuntime();
    if (!runtime) { printf("FAULT runtime allocation\r\n"); return 1; }
    JS_SetMemoryLimit(runtime, 96 * 1024 * 1024); JS_SetMaxStackSize(runtime, 512 * 1024);
    JSContext *ctx = JS_NewContext(runtime);
    if (!ctx) { printf("FAULT context allocation\r\n"); return 1; }
    JSValue global = JS_GetGlobalObject(ctx);
    JS_SetPropertyStr(ctx, global, "__initialMeta", JS_NewStringLen(ctx, (const char *)initial_state + 4, read32(initial_state)));
    JS_SetPropertyStr(ctx, global, "__initialArray", JS_NewCFunction(ctx, initial_array, "initialArray", 1));
    printf("SILICONARIUM FPGA MODEL LOAD\r\n");
    JSValue evaluated = JS_Eval(ctx, (const char *)model_js, model_js_end - model_js, "siliconarium.js", JS_EVAL_TYPE_GLOBAL);
    if (JS_IsException(evaluated)) fatal_js(ctx, "model load");
    JS_FreeValue(ctx, evaluated);

    JSValue world = JS_GetPropertyStr(ctx, global, "world");
    JSValue reset_world = JS_GetPropertyStr(ctx, global, "resetWorld");
    init_world_bindings(ctx, world);

    // Bind native LFSR preserving the exact tick-0 post-reset state.
    JSValue lfsr_obj = JS_GetPropertyStr(ctx, world, "lfsr");
    lfsr_state = field_str(ctx, lfsr_obj, "state");
    JS_SetPropertyStr(ctx, lfsr_obj, "reset", JS_NewCFunction(ctx, lfsr_reset, "reset", 1));
    JS_SetPropertyStr(ctx, lfsr_obj, "nextU32", JS_NewCFunction(ctx, lfsr_next_u32, "nextU32", 0));
    JS_SetPropertyStr(ctx, lfsr_obj, "nextMixed", JS_NewCFunction(ctx, lfsr_next_mixed, "nextMixed", 0));
    JS_SetPropertyStr(ctx, lfsr_obj, "nextBits", JS_NewCFunction(ctx, lfsr_next_bits, "nextBits", 1));
    JS_SetPropertyStr(ctx, lfsr_obj, "nextRange", JS_NewCFunction(ctx, lfsr_next_range, "nextRange", 1));
    JS_FreeValue(ctx, lfsr_obj);

    // Bind native C hot-loop accelerators over the shared TypedArray buffers.
    JS_SetPropertyStr(ctx, world, "computeChecksum", JS_NewCFunction(ctx, js_compute_checksum, "computeChecksum", 0));
    JS_SetPropertyStr(ctx, world, "rebuildTileNpcIndex", JS_NewCFunction(ctx, rebuild_tile_npc_index, "rebuildTileNpcIndex", 0));
    JS_SetPropertyStr(ctx, world, "spawnParticle", JS_NewCFunction(ctx, spawn_particle, "spawnParticle", 6));
    JS_SetPropertyStr(ctx, world, "updateParticles", JS_NewCFunction(ctx, update_particles, "updateParticles", 0));
    JS_SetPropertyStr(ctx, world, "recomputeCounts", JS_NewCFunction(ctx, recompute_counts, "recomputeCounts", 0));
    JS_SetPropertyStr(ctx, world, "updatePheromones", JS_NewCFunction(ctx, update_pheromones, "updatePheromones", 0));
    JS_SetPropertyStr(ctx, world, "updateTerritory", JS_NewCFunction(ctx, update_territory, "updateTerritory", 0));
    JS_SetPropertyStr(ctx, world, "nextFireCell", JS_NewCFunction(ctx, next_fire_cell, "nextFireCell", 1));
    JS_SetPropertyStr(ctx, world, "nextActiveBuildingCell", JS_NewCFunction(ctx, next_active_building_cell, "nextActiveBuildingCell", 1));
    JS_SetPropertyStr(ctx, world, "nextAliveNpc", JS_NewCFunction(ctx, next_alive_npc, "nextAliveNpc", 1));
    JS_SetPropertyStr(ctx, world, "nextAliveAnimal", JS_NewCFunction(ctx, next_alive_animal, "nextAliveAnimal", 1));
    JS_SetPropertyStr(ctx, world, "nextAliveBoat", JS_NewCFunction(ctx, next_alive_boat, "nextAliveBoat", 1));
    JS_SetPropertyStr(ctx, world, "findNearbyOtherTribeNpc", JS_NewCFunction(ctx, find_nearby_other_tribe_npc, "findNearbyOtherTribeNpc", 3));
    JS_SetPropertyStr(ctx, world, "getDiplomacy", JS_NewCFunction(ctx, get_diplomacy, "getDiplomacy", 2));
    JS_SetPropertyStr(ctx, world, "hasAnyRival", JS_NewCFunction(ctx, has_any_rival, "hasAnyRival", 1));
    JS_SetPropertyStr(ctx, world, "updateTileFires", JS_NewCFunction(ctx, update_tile_fires_c, "updateTileFires", 0));
    JS_SetPropertyStr(ctx, world, "updateResourceRegrowth", JS_NewCFunction(ctx, update_resource_regrowth_c, "updateResourceRegrowth", 0));
    JS_SetPropertyStr(ctx, world, "updateAnimals", JS_NewCFunction(ctx, update_animals_c, "updateAnimals", 0));
    JS_SetPropertyStr(ctx, world, "updateNpcs", JS_NewCFunction(ctx, update_npcs_c, "updateNpcs", 0));

    uint32_t boot_c = compute_checksum_native(ctx, world);
    if (boot_c != 0xb28b3f82u) {
        printf("FAULT initial checksum %08lX\r\n", (unsigned long)boot_c);
        return 1;
    }
    uint32_t boot_h = project_init(field_atom(ctx, world, atoms.worldTreeStage));
    if (boot_h != 0xcf282c2du) {
        printf("FAULT initial map %08lX\r\n", (unsigned long)boot_h);
        return 1;
    }
    vdma_selftest();
    g_mass_init = compute_world_mass();
    g_bio_init = compute_world_bio();
    g_bio_pool = 0u;
    g_bio_harvest = 0u;
    g_bio_stumps_decayed = 0u;
    g_pop_cap = 84u;
    unsigned last_rst_tog = (map_status_read() >> 31) & 1u;
    unsigned view_mode = (map_status_read() >> 2) & 3u;
    unsigned last_view_mode = view_mode;
    int key_init = 0;
    unsigned last_k1 = 0, last_k2 = 0, last_k3 = 0;
    static const unsigned speed_steps[5] = { 1, 2, 4, 8, 0 };
    unsigned speed_idx = 0;
    int repro_locked = 0;
    int pause_dirty = 1;
    static uint32_t p_vis = 0, p_eng = 0, p_v9 = 0, p_vdma = 0, p_step = 0, p_uart = 0;
    static unsigned s_cart_vis = 0, s_bub_vis = 0, s_kite_vis = 0;
    for (;;) {
        uint32_t tick = field_atom(ctx, world, atoms.tick);
        unsigned pop = field_atom(ctx, world, atoms.totalPop);
        unsigned year = tick / TICKS_PER_YEAR;
        unsigned stage = field_atom(ctx, world, atoms.worldTreeStage);
        unsigned vitality = field_atom(ctx, world, atoms.worldTreeVitality);
        unsigned tribes = field_atom(ctx, world, atoms.activeTribeCount);
        int is_paused = (speed_steps[speed_idx] == 0);
        int do_render = (!is_paused || pause_dirty);
        /* V27: relax COM3 UART logging to every 30 ticks (keep boot & key changes) */
        int need_log = do_render && (tick <= 1 || tick % 30 == 0);
        uint32_t full_hash = 0, map_hash = 0;
        if (need_log) {
            uint32_t ut0 = (*(volatile uint32_t *)0x40620004u) >> 16;
            project_and_publish(ctx, world, tick, pop, year, stage, vitality, 1, &full_hash, &map_hash);
            uint32_t ut1 = (*(volatile uint32_t *)0x40620004u) >> 16;
            p_uart += (ut1 - ut0) & 0xffffu;
        }
        if (do_render) {
            /* V27: true non-wrapping 60Hz vsync_cnt profiler (0x40620004 >> 16) */
            uint32_t mt0 = (*(volatile uint32_t *)0x40620004u) >> 16;
            if (tick <= 1u || (tick & 1u) == 0u || pause_dirty) {
                send_visual_frame(ctx, world, tick, 0);
            }
            uint32_t mt1 = (*(volatile uint32_t *)0x40620004u) >> 16;
            p_vis += (mt1 - mt0) & 0xffffu;
            if (g_m2_active) {
                unsigned l_flash = 0, l_zone = 0;
                if (tick == 0u || (tick & 7u) == 0u) {
                    l_flash = field_atom(ctx, world, atoms.lightningFlash);
                    l_zone = (unsigned)i32_atom(ctx, world, atoms.lightningZone);
                }
                uint32_t mt2 = (*(volatile uint32_t *)0x40620004u) >> 16;
                if (tick == 0u || (tick & 3u) == 0u) {
                    update_engineering_v7(tick, g_last_cam_x, g_last_cam_y, &s_cart_vis);
                }
                uint32_t mt3 = (*(volatile uint32_t *)0x40620004u) >> 16;
                if (tick == 0u || (tick & 1u) == 0u) {
                    update_v9_ai_and_bubbles(tick, g_last_cam_x, g_last_cam_y, stage, &s_bub_vis, &s_kite_vis);
                }
                update_eco_and_awakening_v18(tick, pop);
                uint32_t mt4 = (*(volatile uint32_t *)0x40620004u) >> 16;
                unsigned ships_now = total_ships_alive();
                unsigned carts_now = total_carts_alive();
                vdma_render_world(
                    live.terrain, live.resource, live.amount, live.species,
                    live.building, live.owner, live.farm, live.territory, live.weather,
                    g_quarry_lvl,
                    g_last_cam_x, g_last_cam_y, stage, tick, g_last_eclipse,
                    l_flash, l_zone,
                    vis_packet + 10, g_last_ent_cnt,
                    vis_packet + 10 + g_last_ent_cnt * 6u, g_last_part_cnt,
                    g_cart_pkt, s_cart_vis,
                    g_bub_pkt, s_bub_vis,
                    g_kite_pkt, s_kite_vis,
                    pop, year, tribes, vitality, total_stone_stock(),
                    g_bridge_count, ships_now, carts_now,
                    g_auto_cam, speed_idx, repro_locked, view_mode);
                uint32_t mt5 = (*(volatile uint32_t *)0x40620004u) >> 16;
                p_eng  += (mt3 - mt2) & 0xffffu;
                p_v9   += (mt4 - mt3) & 0xffffu;
                p_vdma += (mt5 - mt4) & 0xffffu;
                if (!is_paused && (tick == 60u || tick == 240u || tick == 600u || tick == 900u || tick == 1200u)) {
                    uint32_t vf = 0, vfull = 0, vdv = 0, vund = 0;
                    uint32_t pr = 0, pw = 0, pe = 0, px = 0, ph = 0, pwt = 0, pt = 0;
                    vdma_get_stats(&vf, &vfull, &vdv, &vund);
                    vdma_get_profile(&pr, &pw, &pe, &px, &ph, &pwt, &pt);
                    uint32_t fps_x10 = vdv ? (vf * 600u) / vdv : 0u;
                    uint32_t dn = vf ? vf : 1u;
                    uint32_t ms_vis  = (p_vis  * 500u) / (3u * dn);
                    uint32_t ms_eng  = (p_eng  * 500u) / (3u * dn);
                    uint32_t ms_v9   = (p_v9   * 500u) / (3u * dn);
                    uint32_t ms_vdma = (p_vdma * 500u) / (3u * dn);
                    uint32_t ms_step = (p_step * 500u) / (3u * dn);
                    uint32_t ms_uart = (p_uart * 500u) / (3u * dn);
                    uint32_t msw_wt  = (pwt    * 500u) / (3u * dn);
                    uint32_t msw_rs  = (pr     * 500u) / (3u * dn);
                    uint32_t msw_wa  = (pw     * 500u) / (3u * dn);
                    uint32_t msw_en  = (pe     * 500u) / (3u * dn);
                    uint32_t msw_wx  = (px     * 500u) / (3u * dn);
                    uint32_t msw_hd  = (ph     * 500u) / (3u * dn);
                    uint32_t prb     = vdma_get_rebuild_prof();
                    uint32_t msw_rb  = (prb    * 500u) / (3u * dn);
                    uint32_t dv_min = 0, dv_max = 0, dv_spk = 0;
                    vdma_take_pacing_window(&dv_min, &dv_max, &dv_spk);
                    printf("M2 HUD STATS T=%lu VFRAMES=%lu FULL=%lu DVSYNC=%lu VDMA_FPS=%lu.%lu DV_MIN=%lu DV_MAX=%lu SPK6=%lu UND=%lu TO=%lu VDMA_SR=%08lX TUPD=%lu STN=%u BRG=%u SHP=%u DOCK=%u CRT=%u TP=%d/%d/%d/%d/%d/%d\r\n",
                        (unsigned long)tick, (unsigned long)vf, (unsigned long)vfull,
                        (unsigned long)vdv, (unsigned long)(fps_x10 / 10u), (unsigned long)(fps_x10 % 10u),
                        (unsigned long)dv_min, (unsigned long)dv_max, (unsigned long)dv_spk,
                        (unsigned long)vund, (unsigned long)vdma_get_timeouts(),
                        (unsigned long)(*(volatile uint32_t *)0x40620004u), (unsigned long)pt,
                        total_stone_stock(), g_bridge_count, ships_now, g_shipyard_count, carts_now,
                        (int)live.tribe_pop[1], (int)live.tribe_pop[2], (int)live.tribe_pop[3],
                        (int)live.tribe_pop[4], (int)live.tribe_pop[5], (int)live.tribe_pop[6]);
                    printf("VDMA PROF_VS T=%lu REBLD=%lu(%lu.%lums) WAIT=%lu(%lu.%lums) REST=%lu(%lu.%lums) WATER=%lu(%lu.%lums) ENT=%lu(%lu.%lums) WX=%lu(%lu.%lums) HUD=%lu(%lu.%lums)\r\n",
                        (unsigned long)tick,
                        (unsigned long)prb, (unsigned long)(msw_rb/10u), (unsigned long)(msw_rb%10u),
                        (unsigned long)pwt, (unsigned long)(msw_wt/10u), (unsigned long)(msw_wt%10u),
                        (unsigned long)pr,  (unsigned long)(msw_rs/10u), (unsigned long)(msw_rs%10u),
                        (unsigned long)pw,  (unsigned long)(msw_wa/10u), (unsigned long)(msw_wa%10u),
                        (unsigned long)pe,  (unsigned long)(msw_en/10u), (unsigned long)(msw_en%10u),
                        (unsigned long)px,  (unsigned long)(msw_wx/10u), (unsigned long)(msw_wx%10u),
                        (unsigned long)ph,  (unsigned long)(msw_hd/10u), (unsigned long)(msw_hd%10u));
                    printf("MAIN PROF_VS T=%lu VIS=%lu(%lu.%lums) ENG=%lu(%lu.%lums) V9=%lu(%lu.%lums) VDMA=%lu(%lu.%lums) STEP=%lu(%lu.%lums) UART=%lu(%lu.%lums)\r\n",
                        (unsigned long)tick,
                        (unsigned long)p_vis,  (unsigned long)(ms_vis/10u),  (unsigned long)(ms_vis%10u),
                        (unsigned long)p_eng,  (unsigned long)(ms_eng/10u),  (unsigned long)(ms_eng%10u),
                        (unsigned long)p_v9,   (unsigned long)(ms_v9/10u),   (unsigned long)(ms_v9%10u),
                        (unsigned long)p_vdma, (unsigned long)(ms_vdma/10u), (unsigned long)(ms_vdma%10u),
                        (unsigned long)p_step, (unsigned long)(ms_step/10u), (unsigned long)(ms_step%10u),
                        (unsigned long)p_uart, (unsigned long)(ms_uart/10u), (unsigned long)(ms_uart%10u));
                    printf("V9 STATS T=%lu SEA=%u PEAK=%u REUNION=%u BUB=%u/%u/%u/%u/%u/%u/%u/%u/%u/%u\r\n",
                        (unsigned long)tick, g_seen_sea_count, g_seen_peak_count, g_dog_reunion_count,
                        g_bub_total[BUB_SCHISM], g_bub_total[BUB_BRIDGE], g_bub_total[BUB_DOCK],
                        g_bub_total[BUB_SHIP], g_bub_total[BUB_TREE], g_bub_total[BUB_SEA],
                        g_bub_total[BUB_HEART], g_bub_total[BUB_PEAK], g_bub_total[BUB_STAR], g_bub_total[BUB_WAR]);
                    printf("V10 STATS T=%lu BRG=%u MOAT_B=%u CAST=%u TERR=%u SKI=%u KITE=%u ASTRO=%u\r\n",
                        (unsigned long)tick, g_bridge_count, g_moat_bridges, g_castles_seen,
                        g_terrace_count, g_ski_count, g_kite_count, g_astro_count);
                    unsigned total_trees = 0, total_houses = 0, total_stumps = 0;
                    for (int gi = 0; gi < GRID_W * GRID_H; gi++) {
                        if (live.resource[gi] == RESOURCE_TREE && live.amount[gi] > 0) total_trees++;
                        else if (live.resource[gi] == 4u) total_stumps++;
                        if (live.building[gi] == BUILDING_HOUSE) total_houses++;
                    }
                    printf("V11 STATS T=%lu MASS_INIT=%lu DUG=%lu RECL=%lu POOL=%lu BLDG_MASS=%lu TOTAL=%lu FELL=%u PRED=%u MEAT=%u WAR=%u TREES=%u HOUSES=%u\r\n",
                        (unsigned long)tick, (unsigned long)g_mass_init, (unsigned long)g_mass_dug,
                        (unsigned long)g_mass_recl, (unsigned long)g_mass_pool, (unsigned long)g_bldg_mass_total,
                        (unsigned long)(compute_world_mass() + g_mass_pool + g_bldg_mass_total),
                        g_trees_felled, g_pred_count, g_meat_count, g_war_count, total_trees, total_houses);
                    uint32_t bio_now = compute_world_bio();
                    printf("V22 BIO T=%lu POP=%u/%u STUMPS=%u DECAYED=%lu BIO_INIT=%lu BIO_NOW=%lu BIO_POOL=%lu BIO_HARV=%lu BIO_TOT=%lu RUINS=%u BLDG_DECAY=%u\r\n",
                        (unsigned long)tick, pop, g_pop_cap, total_stumps, (unsigned long)g_bio_stumps_decayed,
                        (unsigned long)g_bio_init, (unsigned long)bio_now, (unsigned long)g_bio_pool,
                        (unsigned long)g_bio_harvest, (unsigned long)(bio_now + g_bio_pool + g_bio_harvest),
                        g_bldg_ruins_cnt, g_bldg_decayed_cnt);
                    printf("V19 ECO T=%lu ECO=%u ERA=%s REPLANT=%u AWAK=%u/%u/%u/%u/%u/%u/%u/%u/%u/%u/%u/%u\r\n",
                        (unsigned long)tick, g_eco_score, g_era_names[g_era], g_replant_cnt,
                        g_awak_cnt[0], g_awak_cnt[1], g_awak_cnt[2], g_awak_cnt[3],
                        g_awak_cnt[4], g_awak_cnt[5], g_awak_cnt[6], g_awak_cnt[7],
                        g_awak_cnt[8], g_awak_cnt[9], g_awak_cnt[10], g_awak_cnt[11]);
                }
            }
            if (is_paused) pause_dirty = 0;
        }
        if (need_log) {
            uint32_t ut2 = (*(volatile uint32_t *)0x40620004u) >> 16;
            printf("SILICONARIUM FPGA T=%lu C=%08lX H=%08lX P=%u Y=%u A=%u S=%u V=%u\r\n",
                (unsigned long)tick, (unsigned long)full_hash, (unsigned long)map_hash, pop, year, tribes, stage, vitality);
            uint32_t ut3 = (*(volatile uint32_t *)0x40620004u) >> 16;
            p_uart += (ut3 - ut2) & 0xffffu;
        }

        uint32_t st_now = map_status_read();
        view_mode = (st_now >> 2) & 3u;
        if (view_mode != last_view_mode) {
            static const char *const vnames[4] = { "LOC", "GLB", "L-TER", "G-TER" };
            last_view_mode = view_mode;
            vdma_invalidate_all();
            pause_dirty = 1;
            printf("KEY4 VIEW=%s(%u)\r\n", vnames[view_mode], view_mode);
        }
        unsigned rst_tog = (st_now >> 31) & 1u;
        if (rst_tog != last_rst_tog) {
            last_rst_tog = rst_tog;
            uint32_t hw_ent = (st_now >> 16) & 0x7fffu;
            uint32_t new_seed = lfsr_state ^ (tick * 0x9E3779B9u) ^ (hw_ent * 0x85EBCA6Bu) ^ 0xA5A55A5Au;
            if (!new_seed) new_seed = 0x7A35B001u;
            JSValue sarg = JS_NewUint32(ctx, new_seed);
            JSValue rr = JS_Call(ctx, reset_world, JS_UNDEFINED, 1, &sarg);
            JS_FreeValue(ctx, sarg);
            if (JS_IsException(rr)) fatal_js(ctx, "resetWorld");
            JS_FreeValue(ctx, rr);
            // phase2_world_uart keeps its BRAM map across sys_rst_n, so previous[]
            // already matches the FPGA map byte-for-byte. Do NOT overwrite previous[].
            wait_map_idle();
            vdma_reset_sync();
            g_mass_init = compute_world_mass();
            g_bio_init = compute_world_bio();
            g_bio_pool = 0u;
            g_bio_harvest = 0u;
            g_bio_stumps_decayed = 0u;
            g_pop_cap = 84u;
            repro_locked = 0;
            g_repro_locked = 0;
            pause_dirty = 1;
            JS_SetProperty(ctx, world, atoms.reproLock, JS_NewBool(ctx, 0));
            printf("RESET RESEED SEED=%08lX\r\n", (unsigned long)new_seed);
            continue;
        }
        latest_key_byte = (st_now >> 10) & 0x3fu;
        key_byte_seen = 1;
        g_speed_idx = speed_idx;
        g_repro_locked = repro_locked;
        if (key_byte_seen) {
            unsigned k1 = latest_key_byte & 3u;
            unsigned k2 = (latest_key_byte >> 2) & 3u;
            unsigned k3 = (latest_key_byte >> 4) & 3u;
            if (!key_init) {
                last_k1 = k1; last_k2 = k2; last_k3 = k3; key_init = 1;
            } else {
                if (k1 != last_k1) {
                    last_k1 = k1;
                    g_auto_cam = !g_auto_cam;
                    vdma_invalidate_all();
                    pause_dirty = 1;
                    printf("KEY1 CAM=%s\r\n", g_auto_cam ? "AUTO" : "FIXED");
                }
                if (k2 != last_k2) {
                    last_k2 = k2;
                    speed_idx = (speed_idx + 1u) % 5u;
                    g_speed_idx = speed_idx;
                    pause_dirty = 1;
                    if (speed_steps[speed_idx] == 0) printf("KEY2 SPEED=PAUSE\r\n");
                    else printf("KEY2 SPEED=%ux\r\n", speed_steps[speed_idx]);
                }
                if (k3 != last_k3) {
                    last_k3 = k3;
                    repro_locked = !repro_locked;
                    g_repro_locked = repro_locked;
                    pause_dirty = 1;
                    JS_SetProperty(ctx, world, atoms.reproLock, JS_NewBool(ctx, repro_locked));
                    printf("KEY3 REPRO_LOCK=%s\r\n", repro_locked ? "ON" : "OFF");
                }
            }
        }

        unsigned steps = speed_steps[speed_idx];
        if (steps == 0) {
            // Light idle sleep while paused to cut CPU & DDR3 I/O heat.
            for (volatile unsigned d = 0; d < 50000u; d++) {}
            continue;
        }
        for (unsigned s = 0; s < steps; s++) {
            uint32_t st0 = (*(volatile uint32_t *)0x40620004u) >> 16;
            step_tick_c(ctx, world);
            uint32_t st1 = (*(volatile uint32_t *)0x40620004u) >> 16;
            p_step += (st1 - st0) & 0xffffu;
            uint32_t next_tick = tick + s + 1u;
            if (next_tick <= 2u || (next_tick % 30u) == 0u) {
                uint32_t ut4 = (*(volatile uint32_t *)0x40620004u) >> 16;
                printf("TICK %lu\r\n", (unsigned long)next_tick);
                uint32_t ut5 = (*(volatile uint32_t *)0x40620004u) >> 16;
                p_uart += (ut5 - ut4) & 0xffffu;
            }
            if ((next_tick % 30u) == 0u) break;
        }
    }
}
