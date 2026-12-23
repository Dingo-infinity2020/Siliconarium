import { SimWorld } from '../../src/sim/world';
import { Lfsr32 } from '../../src/sim/lfsr';

declare const __initialMeta: string;
declare function __initialArray(name: string): ArrayBuffer;

const meta = JSON.parse(__initialMeta) as { fields: Record<string, unknown>; arrays: Record<string, string> };
const world = Object.assign(Object.create(SimWorld.prototype), meta.fields) as SimWorld;
world.lfsr = Object.assign(Object.create(Lfsr32.prototype), world.lfsr);
const constructors = { Uint8Array, Uint16Array, Uint32Array, Int8Array, Int16Array, Int32Array, Float32Array, Float64Array };
for (const [name, type] of Object.entries(meta.arrays)) {
  const constructor = constructors[type as keyof typeof constructors];
  if (!constructor) throw new Error(`Unsupported state type ${type}`);
  (world as unknown as Record<string, unknown>)[name] = new constructor(__initialArray(name));
}
Object.assign(globalThis, {
  world,
  stepWorld: () => world.stepTick(),
  resetWorld: (seed: number) => world.reset(seed >>> 0),
  checksumWorld: () => world.computeChecksum(),
});
