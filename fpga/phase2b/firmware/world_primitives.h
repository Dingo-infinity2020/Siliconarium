#ifndef SILICONARIUM_WORLD_PRIMITIVES_H
#define SILICONARIUM_WORLD_PRIMITIVES_H

#include <stdint.h>

/* 1. Extensible terrain rewrite primitives (reserved for future engineering commands). */
typedef enum {
    TERRAIN_OP_NONE     = 0,
    TERRAIN_OP_ELEV     = 1, /* Raise/lower tile elevation */
    TERRAIN_OP_DIG_PASS = 2, /* Carve mountain pass / tunnel / canal */
    TERRAIN_OP_RECLAIM  = 3  /* Reclaim coastal water into land */
} TerrainEditOp;

typedef struct {
    uint8_t op;      /* TerrainEditOp */
    uint8_t x;
    uint8_t y;
    uint8_t radius;
    int8_t  delta;
    uint8_t tribe;
    uint8_t flags;
    uint8_t reserved;
} TerrainEditCmd;

/* 2. Unified traversal domain bitmask (ready for land/sea/sub/air vehicles). */
typedef enum {
    DOM_LAND = (1u << 0),
    DOM_SEA  = (1u << 1),
    DOM_SUB  = (1u << 2),
    DOM_AIR  = (1u << 3)
} TraversalDomain;

/* 3. Data-driven unit/vehicle capability descriptor table. */
typedef enum {
    UNIT_CAP_NPC     = 0,
    UNIT_CAP_DOG     = 1,
    UNIT_CAP_CART    = 2,
    UNIT_CAP_GALLEON = 3,
    UNIT_CAP_SUB     = 4, /* Reserved */
    UNIT_CAP_AIR     = 5  /* Reserved */
} UnitCapKind;

#define CAP_ACT_MOVE     (1u << 0)
#define CAP_ACT_EXPLORE  (1u << 1)
#define CAP_ACT_HAUL     (1u << 2)
#define CAP_ACT_ESCORT   (1u << 3)
#define CAP_ACT_TERRA    (1u << 4) /* Reserved: terrain rewrite capability */

typedef struct {
    uint8_t kind;
    uint8_t domains;      /* TraversalDomain bitmask */
    uint8_t speed;
    uint8_t sight;
    uint8_t energy_cost;
    uint8_t action_flags;
    int8_t  min_elev;
    int8_t  max_elev;
} UnitCapabilityDesc;

static const UnitCapabilityDesc g_unit_caps[] = {
    { UNIT_CAP_NPC,     DOM_LAND, 1,  6, 1, CAP_ACT_MOVE | CAP_ACT_EXPLORE | CAP_ACT_TERRA, 2, 6 },
    { UNIT_CAP_DOG,     DOM_LAND, 2,  8, 1, CAP_ACT_MOVE | CAP_ACT_ESCORT,                  2, 6 },
    { UNIT_CAP_CART,    DOM_LAND, 1,  4, 0, CAP_ACT_MOVE | CAP_ACT_HAUL,                    2, 5 },
    { UNIT_CAP_GALLEON, DOM_SEA,  1, 10, 0, CAP_ACT_MOVE | CAP_ACT_HAUL | CAP_ACT_EXPLORE,  0, 1 },
    { UNIT_CAP_SUB,     DOM_SUB,  1,  5, 2, CAP_ACT_MOVE | CAP_ACT_EXPLORE,                 0, 0 },
    { UNIT_CAP_AIR,     DOM_AIR,  3, 14, 3, CAP_ACT_MOVE | CAP_ACT_EXPLORE,                 0, 7 },
};

/* 4. V9 lightweight EventBubble kinds (drawn via DirtyRect pixel icons). */
typedef enum {
    BUB_NONE   = 0,
    BUB_SCHISM = 1, /* Tribe schism / rebirth flag */
    BUB_BRIDGE = 2, /* Stone arch bridge completed */
    BUB_DOCK   = 3, /* Shipyard completed */
    BUB_SHIP   = 4, /* New ship launched */
    BUB_TREE   = 5, /* World Tree upgraded */
    BUB_SEA    = 6, /* Curious NPC discovered the sea */
    BUB_HEART  = 7, /* Dog reunited with its owner */
    BUB_PEAK   = 8, /* Curious NPC reached a mountain peak */
    BUB_STAR   = 9, /* V10 stargazing / astronomy milestone */
    BUB_WAR    = 10 /* V11 border skirmish / tribe conflict */
} EventBubbleKind;

#define BUB_KIND_COUNT 11
#define MAX_BUBBLES    12
#define MAX_KITES      6

#endif