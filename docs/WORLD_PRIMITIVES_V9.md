# Siliconarium World Primitives & Extensibility Design (V9)

This document reserves clean, low-overhead data structures in `fpga/phase2b/firmware/world_primitives.h` so future expansions (terrain engineering, submarines, aircraft, richer behaviors) slot into the existing AX7035B MicroBlaze + VDMA architecture without breaking tick-0 determinism (`0xB28B3F82`) or ~18–20+ FPS stability.

## 1. Terrain Rewrite Primitives (`TerrainEditOp`)

Instead of scattering ad-hoc tile writes across gameplay code, future terrain modifications express intent through `TerrainEditCmd`:

- `TERRAIN_OP_ELEV`: Raise or lower discrete elevation at `(x, y)` (plateaus, levees, artificial harbors).
- `TERRAIN_OP_DIG_PASS`: Carve a passable corridor through highland/mountain tiles (tunnels, canals, mountain passes).
- `TERRAIN_OP_RECLAIM`: Convert shallow water (`terrain <= 1`) into reclaimed land (`terrain >= 2`) for seawalls, piers, and island expansion.

Each command carries `(op, x, y, radius, delta, tribe, reason)` and can be queued into a small ring buffer, audited by resource cost, and flushed cleanly through the existing `g_tile_sig` dirty-tile invalidation path in `vdma_compositor.c`.

## 2. Unified Traversal Domains (`TraversalDomain` bitmask)

All moving entities and future vehicles share a single bitmask enum:

- `DOM_LAND` (`1 << 0`): Walkable ground, roads, bridges (NPCs, animals, cargo carts, land vehicles).
- `DOM_SEA` (`1 << 1`): Shallow and deep water surface (fishing boats, twin-sail galleons, future ships).
- `DOM_SUB` (`1 << 2`): Submerged deep-water layer (reserved for future submarines & benthic probes).
- `DOM_AIR` (`1 << 3`): Altitude-independent flight layer (reserved for future gliders, airships, aircraft).

A hybrid unit (e.g., amphibious craft or seaplane) simply sets multiple domain bits (`DOM_SEA | DOM_AIR`).

## 3. Data-Driven Capability Table (`UnitCapabilityDesc`)

`g_unit_caps[]` describes unit limits and movement profiles in a compact read-only table:

| Kind | Domains | Speed | Sight | Energy Cost | Elev Range | Status |
| --- | --- | --- | --- | --- | --- | --- |
| `UNIT_CAP_NPC` | `DOM_LAND` | 1 | 6 | 1 | 2..6 | Active |
| `UNIT_CAP_DOG` | `DOM_LAND` | 2 | 8 | 1 | 2..6 | Active |
| `UNIT_CAP_CART` | `DOM_LAND` | 1 | 4 | 0 | 2..5 | Active |
| `UNIT_CAP_GALLEON` | `DOM_SEA` | 1 | 10 | 0 | 0..1 | Active |
| `UNIT_CAP_SUB` | `DOM_SUB` | 1 | 5 | 2 | 0..0 | Reserved |
| `UNIT_CAP_AIR` | `DOM_AIR` | 3 | 14 | 3 | 0..7 | Reserved |

## 4. V9 Live Features Built on Top

1. **Event Bubbles (`EventBubbleKind`)**: Up to 12 lightweight pixel-art bubbles floating ~48–56 ticks via the existing `DirtyRect` compositor pass (`BUB_SCHISM`, `BUB_BRIDGE`, `BUB_DOCK`, `BUB_SHIP`, `BUB_TREE`, `BUB_SEA`, `BUB_HEART`, `BUB_PEAK`).
2. **Compact Individual Memory + Staggered Utility AI**: Per-NPC `curiosity`, `seen_sea`, `seen_peak`, `last_goal`, goal tile, and `15–25` tick staggered think timer (re-scores only a small slice of NPCs each tick).
3. **Companion Dog Binding**: Each dog binds to an `owner_id`, tracks its owner across tiles when separated, and pops a heart bubble upon reunion.