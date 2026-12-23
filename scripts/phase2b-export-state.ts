import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { SimWorld } from '../src/sim/world';
import { DEFAULT_SEED, GRID_W, GRID_H, GRID_CELLS, WEATHER_W, PHER_W, PHER_H, PHER_CELLS,
  MAX_NPCS, MAX_TRIBES, TICKS_PER_YEAR, SIM_RULES, BuildingType, ResourceType, TreeSpecies, WeatherType, Terrain } from '../src/sim/constants';

// Export only the canonical starting state. All subsequent ticks execute on
// the board using the original simulation methods.
const out = resolve(process.argv[2] ?? 'build/phase2b/firmware');
mkdirSync(out, { recursive: true });
const world = new SimWorld(DEFAULT_SEED);
const fields: Record<string, unknown> = {};
const arrays: Record<string, string> = {};
const chunks: Buffer[] = [];
for (const [name, value] of Object.entries(world)) {
  if (ArrayBuffer.isView(value)) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    const header = Buffer.alloc(6);
    header.writeUInt16LE(nameBytes.length, 0);
    header.writeUInt32LE(data.length, 2);
    arrays[name] = value.constructor.name;
    chunks.push(header, nameBytes, data);
  } else fields[name] = value;
}
const meta = Buffer.from(JSON.stringify({ fields, arrays }));
const length = Buffer.alloc(4);
length.writeUInt32LE(meta.length);
writeFileSync(join(out, 'initial_state.bin'), Buffer.concat([length, meta, ...chunks]));
const constants = { GRID_W, GRID_H, GRID_CELLS, WEATHER_W, PHER_W, PHER_H, PHER_CELLS, MAX_NPCS, MAX_TRIBES, TICKS_PER_YEAR,
  RESOURCE_TREE: ResourceType.TREE, RESOURCE_WORLD_TREE: ResourceType.WORLD_TREE,
  RESOURCE_BERRY: ResourceType.BERRY, TERRAIN_FERTILE: Terrain.FERTILE, TERRAIN_GRASS: Terrain.GRASS,
  TERRAIN_SAND: Terrain.SAND, TERRAIN_SHALLOW_WATER: Terrain.SHALLOW_WATER, SPECIES_PINE: TreeSpecies.PINE, WEATHER_DROUGHT: WeatherType.DROUGHT,
  PHER_FOOD_DEPOSIT: SIM_RULES.pheromoneFoodDeposit, PHER_HOME_DEPOSIT: SIM_RULES.pheromoneHomeDeposit,
  ...Object.fromEntries(Object.entries(BuildingType).filter(([,v])=>typeof v==='number').map(([k,v])=>[`BUILDING_${k}`,v])) };
writeFileSync(join(out, 'model_constants.h'), Object.entries(constants).map(([k, v])=>`#define ${k} ${v}`).join('\n')+'\n');
console.log(`Tick-zero checkpoint ${world.computeChecksum().toString(16)}, ${Object.keys(arrays).length} typed arrays, ${meta.length} metadata bytes`);
