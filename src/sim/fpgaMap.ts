import { BuildingType, ResourceType } from './constants';
import type { SimWorld } from './world';

/** Pack the shared 40-bit FPGA terrain word. A world-tree cell uses its growth
 * nibble for its stage; this is zero in the original tick-zero ROM. */
export function packFpgaCell(world: SimWorld, i: number): bigint {
  const stageOrGrowth = world.building[i] === BuildingType.FARM
    ? Math.min(15, world.farmGrowth[i]) & 0xf
    : world.resourceType[i] === ResourceType.TREE
      ? world.getTreeStageAt(i) & 0x3
      : world.resourceType[i] === ResourceType.WORLD_TREE
        ? world.worldTreeStage & 0xf
        : 0;
  return BigInt(world.terrain[i] & 0x7)
    | (BigInt(world.elevation[i] & 0x7) << 3n)
    | (BigInt(world.resourceType[i] & 0x7) << 6n)
    | (BigInt(Math.min(15, world.resourceAmt[i]) & 0xf) << 9n)
    | (BigInt(world.treeSpecies[i] & 0x3) << 13n)
    | (BigInt(world.building[i] & 0x1f) << 15n)
    | (BigInt(world.owner[i] & 0x7) << 20n)
    | (BigInt(world.territory[i] & 0x7) << 23n)
    | (BigInt((world.territoryStr[i] >> 4) & 0xf) << 26n)
    | (BigInt(Math.min(7, world.tileFire[i]) & 0x7) << 30n)
    | (BigInt(stageOrGrowth) << 33n)
    | (BigInt(world.decorVariant[i] & 0x3) << 37n)
    | (BigInt(world.roadWear[i] >= 10 ? 1 : 0) << 39n);
}
