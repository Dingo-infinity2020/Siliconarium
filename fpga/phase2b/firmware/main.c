#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "quickjs.h"
#include "model_constants.h"

#define MAP_UART 0x40610000u
#define MAX_EDITS 1024

extern const uint8_t model_js[], model_js_end[], initial_state[], initial_state_end[];
extern void board_init(void);
extern void uart_put(uint32_t base, uint8_t data);
extern int uart_get(uint32_t base);
extern void uart_clear_rx(uint32_t base);

typedef struct { uint32_t low, high; } Cell;
static Cell previous[GRID_CELLS];
static uint16_t addresses[MAX_EDITS];
static uint8_t packet[18 + 9 * MAX_EDITS];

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
    uint8_t *weather, *weather_moisture;
    // Pheromone grids (80x45)
    uint8_t *pher_food, *pher_food_tmp, *pher_danger, *pher_danger_tmp, *pher_home, *pher_home_tmp;
    // NPC SoA
    uint8_t *npc_alive, *npc_tribe, *npc_sick, *npc_state;
    int16_t *npc_x, *npc_y, *npc_next_in_tile;
    uint16_t *npc_genes;
    // Animals & boats
    uint8_t *anim_alive, *anim_species, *anim_tribe;
    uint8_t *boat_alive, *boat_tribe;
    // Particles
    int16_t *part_x, *part_y;
    int8_t *part_vx, *part_vy;
    uint8_t *part_life, *part_color;
    // Diplomacy & tribe counters
    uint8_t *diplomacy;
    int16_t *tribe_pop, *tribe_housing_cap, *tribe_boats, *tribe_dogs, *tribe_sick, *tribe_resting;
    int16_t *territory_counts;
    int16_t *tribe_counts[BUILDING_SHRINE + 1];
} WorldArrays;

typedef struct {
    JSAtom tick, totalPop, totalSickNpcs, totalRestingNpcs, totalWorshippers, totalExploiters;
    JSAtom deerCount, wolfCount, dogCount, fishCount, boatCount, activeFires;
    JSAtom ecologicalCapacity, totalCreatures, ecologicalLoadPct, worldAtPeace;
    JSAtom greatDroughtTimer, locustActive, activeTribeCount;
    JSAtom worldTreeStage, worldTreeVitality, worldTreeWrath;
    JSAtom total_building[BUILDING_SHRINE + 1];
} WorldAtoms;

static WorldArrays live;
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
    live.npc_x = (int16_t *)array_pointer(ctx, world, "npcX", MAX_NPCS * 2);
    live.npc_y = (int16_t *)array_pointer(ctx, world, "npcY", MAX_NPCS * 2);
    live.npc_next_in_tile = (int16_t *)array_pointer(ctx, world, "npcNextInTile", MAX_NPCS * 2);
    live.npc_genes = (uint16_t *)array_pointer(ctx, world, "npcGenes", MAX_NPCS * 2);

    live.anim_alive = array_pointer(ctx, world, "animAlive", MAX_ANIMALS);
    live.anim_species = array_pointer(ctx, world, "animSpecies", MAX_ANIMALS);
    live.anim_tribe = array_pointer(ctx, world, "animTribe", MAX_ANIMALS);

    live.boat_alive = array_pointer(ctx, world, "boatAlive", MAX_BOATS);
    live.boat_tribe = array_pointer(ctx, world, "boatTribe", MAX_BOATS);

    live.part_x = (int16_t *)array_pointer(ctx, world, "partX", MAX_PARTICLES * 2);
    live.part_y = (int16_t *)array_pointer(ctx, world, "partY", MAX_PARTICLES * 2);
    live.part_vx = (int8_t *)array_pointer(ctx, world, "partVx", MAX_PARTICLES);
    live.part_vy = (int8_t *)array_pointer(ctx, world, "partVy", MAX_PARTICLES);
    live.part_life = array_pointer(ctx, world, "partLife", MAX_PARTICLES);
    live.part_color = array_pointer(ctx, world, "partColor", MAX_PARTICLES);

    live.diplomacy = array_pointer(ctx, world, "diplomacy", (MAX_TRIBES + 1) * (MAX_TRIBES + 1));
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
    atoms.activeTribeCount = JS_NewAtom(ctx, "activeTribeCount");
    atoms.worldTreeStage = JS_NewAtom(ctx, "worldTreeStage");
    atoms.worldTreeVitality = JS_NewAtom(ctx, "worldTreeVitality");
    atoms.worldTreeWrath = JS_NewAtom(ctx, "worldTreeWrath");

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

static int await_map(uint32_t tick, uint32_t hash) {
    char line[96];
    unsigned n = 0;
    for (unsigned idle = 0; idle < 30000000u; idle++) {
        int ch = uart_get(MAP_UART);
        if (ch < 0) continue;
        if (ch == '\n') {
            line[n] = 0; n = 0;
            unsigned t, h, e, m, u, l, b;
            if (sscanf(line, "SILICONARIUM P2 T=%x H=%x E=%u M=%u U=%u L=%u B=%u", &t, &h, &e, &m, &u, &l, &b) == 7 &&
                t == tick && h == hash && e == 0 && u == 0 && l == 1 && b == 0) return 1;
        } else if (ch != '\r') { if (n < sizeof(line) - 1) line[n++] = (char)ch; else n = 0; }
    }
    return 0;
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
        uart_clear_rx(MAP_UART);
        for (unsigned i = 0; i < size; i++) uart_put(MAP_UART, packet[i]);
        uart_clear_rx(MAP_UART);
        if (await_map(tick, hash)) return;
        printf("RETRY MAP T=%lu H=%08lX\r\n", (unsigned long)tick, (unsigned long)hash);
    }
}

static void project_and_publish(
    JSContext *ctx, JSValueConst world,
    uint32_t tick, unsigned population, unsigned year,
    unsigned tree_stage, unsigned vitality,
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
        unsigned wy_off = (y / 18) * WEATHER_W;
        unsigned wx = 0, wx_cnt = 0;
        int inner_y = (y > 0 && y < GRID_H - 1);
        for (unsigned x = 0; x < GRID_W; x++) {
            unsigned i = y * GRID_W + x;
            unsigned ti = terrain[i], ei = elev[i], bi = bldg[i], ai = amt[i], spi = sp[i], fi = fire_arr[i];
            uint32_t cv = ti | (ei << 3) | (bi << 6) | (ai << 11) | (spi << 15) | (fi << 17);
            chk_h = (chk_h ^ cv) * 16777619u;

            unsigned dry = weather[wy_off + wx] == WEATHER_DROUGHT;
            Cell c = (inner_y && x > 0 && x < GRID_W - 1)
                ? pack_cell_interior(i, ti, ei, terr[i], res[i], ai, spi, bi,
                    own[i], str[i], fi, farm[i], decor[i], road[i], tree_age[i],
                    dry, tree_stage, terrain, elev, terr)
                : pack_cell_border(x, y, i, ti, ei, terr[i], res[i], ai, spi, bi,
                    own[i], str[i], fi, farm[i], decor[i], road[i], tree_age[i],
                    dry, tree_stage, terrain, elev, terr);

            if (c.low != previous[i].low || c.high != previous[i].high) {
                previous[i] = c;
                addresses[count++] = (uint16_t)i;
                if (count == MAX_EDITS) {
                    send_delta(count, tick, population, year, hash_map(previous));
                    count = 0;
                }
            }
            map_h = (map_h ^ c.low) * 0x01000193u;
            map_h = (map_h ^ c.high) * 0x01000193u;
            if (++wx_cnt == 20) { wx_cnt = 0; wx++; }
        }
    }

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

    send_delta(count, tick, population, year, map_h);
    *out_full_hash = chk_h;
    *out_map_hash = map_h;
}

int main(void) {
    board_init(); setvbuf(stdout, NULL, _IONBF, 0);
    printf("SILICONARIUM FPGA CPU BOOT FW=P2B_OPT2\r\n");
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
    JSValue step = JS_GetPropertyStr(ctx, global, "stepWorld");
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
    for (;;) {
        uint32_t tick = field_atom(ctx, world, atoms.tick);
        if (tick <= 1 || tick % 5 == 0) {
            unsigned pop = field_atom(ctx, world, atoms.totalPop);
            unsigned year = tick / TICKS_PER_YEAR;
            unsigned stage = field_atom(ctx, world, atoms.worldTreeStage);
            unsigned vitality = field_atom(ctx, world, atoms.worldTreeVitality);
            unsigned tribes = field_atom(ctx, world, atoms.activeTribeCount);
            uint32_t full_hash = 0, map_hash = 0;
            project_and_publish(ctx, world, tick, pop, year, stage, vitality, &full_hash, &map_hash);
            printf("SILICONARIUM FPGA T=%lu C=%08lX H=%08lX P=%u Y=%u A=%u S=%u V=%u\r\n",
                (unsigned long)tick, (unsigned long)full_hash, (unsigned long)map_hash, pop, year, tribes, stage, vitality);
        }
        JSValue result = JS_Call(ctx, step, JS_UNDEFINED, 0, NULL);
        if (JS_IsException(result)) fatal_js(ctx, "stepTick");
        JS_FreeValue(ctx, result);
        printf("TICK %lu\r\n", (unsigned long)(tick + 1));
    }
}
