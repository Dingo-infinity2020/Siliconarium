import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BuildingType,
  DEFAULT_SEED,
  GRID_CELLS,
  GRID_H,
  GRID_W,
  LFSR_POLY_MASK,
  ResourceType,
  WORLD_STYLE_NAMES,
} from '../src/sim/constants';
import { Lfsr32, formatSeedHex, parseSeedHex } from '../src/sim/lfsr';
import { SimWorld } from '../src/sim/world';
import { PALETTE_32 } from '../src/render/palette';
import { SPRITES_25D, Sprite25DKey, TILES_8X8, TileKey } from '../src/render/tiles';
import { getGlyph5x7 } from '../src/render/font5x7';
import { buildFpgaExportSpec } from '../src/render/exportSpec';

/**
 * Generates Vivado-ready $readmemh (.mem) ROM images, 40-bit bit-packed initial world BRAM,
 * and deterministic golden verification vectors for ALINX AX7035B (XC7A35T-2FGG484I).
 *
 * Usage:
 *   npm run export:fpga
 *   npx tsx scripts/export-fpga-rom.ts [0x7A35B001]
 */

const seedArg = process.argv[2];
const seed = seedArg ? (parseSeedHex(seedArg) ?? DEFAULT_SEED) : DEFAULT_SEED;
const seedHex = formatSeedHex(seed);
const outDir = join(process.cwd(), 'fpga', 'rom');
mkdirSync(outDir, { recursive: true });

// 1. 32-Color Palette CLUT (.mem for $readmemh)
const pal888Lines = PALETTE_32.map((c) => {
  const [r, g, b] = c.rgb;
  return (
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    b.toString(16).padStart(2, '0')
  ).toUpperCase();
});
writeFileSync(join(outDir, 'palette32_rgb888.mem'), pal888Lines.join('\n') + '\n', 'utf8');

const pal565Lines = PALETTE_32.map((c) => c.rgb565.replace(/^0x/i, '').toUpperCase().padStart(4, '0'));
writeFileSync(join(outDir, 'palette32_rgb565.mem'), pal565Lines.join('\n') + '\n', 'utf8');

// 2. 8x8 Background Tiles ROM (.mem + offset metadata)
const tileKeys = Object.keys(TILES_8X8) as TileKey[];
const tileBytes: string[] = [];
const tileMeta: Array<{ index: number; key: TileKey; byteOffset: number; w: number; h: number }> = [];
for (let i = 0; i < tileKeys.length; i++) {
  const key = tileKeys[i];
  const raw = TILES_8X8[key];
  tileMeta.push({ index: i, key, byteOffset: tileBytes.length, w: 8, h: 8 });
  for (let p = 0; p < raw.length; p++) {
    tileBytes.push(raw[p].toString(16).toUpperCase().padStart(2, '0'));
  }
}
writeFileSync(join(outDir, 'tiles8x8.mem'), tileBytes.join('\n') + '\n', 'utf8');
writeFileSync(join(outDir, 'tiles8x8_meta.json'), JSON.stringify(tileMeta, null, 2) + '\n', 'utf8');

// 3. 2.5D OAM Sprites ROM (.mem + descriptor metadata)
const spriteKeys = Object.keys(SPRITES_25D) as Sprite25DKey[];
const spriteBytes: string[] = [];
const spriteMeta: Array<{
  index: number;
  key: Sprite25DKey;
  byteOffset: number;
  byteLength: number;
  w: number;
  h: number;
  anchorX: number;
  anchorY: number;
}> = [];
for (let i = 0; i < spriteKeys.length; i++) {
  const key = spriteKeys[i];
  const sp = SPRITES_25D[key];
  spriteMeta.push({
    index: i,
    key,
    byteOffset: spriteBytes.length,
    byteLength: sp.pixels.length,
    w: sp.w,
    h: sp.h,
    anchorX: sp.anchorX,
    anchorY: sp.anchorY,
  });
  for (let p = 0; p < sp.pixels.length; p++) {
    spriteBytes.push(sp.pixels[p].toString(16).toUpperCase().padStart(2, '0'));
  }
}
writeFileSync(join(outDir, 'sprites25d.mem'), spriteBytes.join('\n') + '\n', 'utf8');
writeFileSync(join(outDir, 'sprites25d_meta.json'), JSON.stringify(spriteMeta, null, 2) + '\n', 'utf8');

// 4. 5x7 Printable ASCII Font ROM (0x20..0x7E = 95 glyphs x 5 column bytes = 475 bytes)
const fontBytes: string[] = [];
for (let code = 0x20; code <= 0x7e; code++) {
  const cols = getGlyph5x7(String.fromCharCode(code));
  for (let c = 0; c < 5; c++) {
    fontBytes.push((cols[c] & 0x7f).toString(16).toUpperCase().padStart(2, '0'));
  }
}
writeFileSync(join(outDir, 'font5x7_ascii.mem'), fontBytes.join('\n') + '\n', 'utf8');

// 5. Bit-Packed 40-bit Initial World BRAM (14,400 words x 40-bit = 72,000 bytes)
// Matches Section 4.1 of docs/FPGA_BRINGUP_HANDOFF.md:
//   [2:0]   terrain (3b)
//   [5:3]   elevation (3b)
//   [8:6]   resourceType (3b)
//   [12:9]  resourceAmt (4b)
//   [14:13] treeSpecies (2b)
//   [19:15] building (5b)
//   [22:20] owner (3b)
//   [25:23] territory (3b)
//   [29:26] territoryStr >> 4 (4b)
//   [32:30] fire clamped 0..7 (3b)
//   [36:33] stageOrGrowth (4b)
//   [38:37] decorVariant (2b)
//   [39]    roadWearFlag (1b)
const world = new SimWorld(seed);
const worldLines: string[] = new Array(GRID_CELLS);
for (let i = 0; i < GRID_CELLS; i++) {
  const terrain = BigInt(world.terrain[i] & 0x7);
  const elev = BigInt(world.elevation[i] & 0x7);
  const resType = BigInt(world.resourceType[i] & 0x7);
  const resAmt = BigInt(Math.min(15, world.resourceAmt[i]) & 0xf);
  const treeSp = BigInt(world.treeSpecies[i] & 0x3);
  const bldg = BigInt(world.building[i] & 0x1f);
  const own = BigInt(world.owner[i] & 0x7);
  const terr = BigInt(world.territory[i] & 0x7);
  const terrStr = BigInt((world.territoryStr[i] >> 4) & 0xf);
  const fire = BigInt(Math.min(7, world.tileFire[i]) & 0x7);
  const stageOrGrowth = BigInt(
    world.building[i] === BuildingType.FARM
      ? Math.min(15, world.farmGrowth[i]) & 0xf
      : world.resourceType[i] === ResourceType.TREE
        ? world.getTreeStageAt(i) & 0x3
        : 0
  );
  const decor = BigInt(world.decorVariant[i] & 0x3);
  const roadFlag = BigInt(world.roadWear[i] >= 10 ? 1 : 0);

  const word40 =
    terrain |
    (elev << 3n) |
    (resType << 6n) |
    (resAmt << 9n) |
    (treeSp << 13n) |
    (bldg << 15n) |
    (own << 20n) |
    (terr << 23n) |
    (terrStr << 26n) |
    (fire << 30n) |
    (stageOrGrowth << 33n) |
    (decor << 37n) |
    (roadFlag << 39n);

  worldLines[i] = word40.toString(16).toUpperCase().padStart(10, '0');
}
writeFileSync(join(outDir, `initial_world_${seedHex}.mem`), worldLines.join('\n') + '\n', 'utf8');

// 6. Deterministic Golden Verification Vectors (LFSR32 + SimWorld @ ticks 0, 60, 240, 600)
const lfsrProbe = new Lfsr32(seed);
const lfsrFirst16: string[] = [];
for (let i = 0; i < 16; i++) {
  lfsrFirst16.push(`0x${lfsrProbe.nextU32().toString(16).toUpperCase().padStart(8, '0')}`);
}

const checkpoints = [0, 60, 240, 600];
const tickVectors: Array<{
  tick: number;
  year: number;
  checksumHex: string;
  activeTribeCount: number;
  totalPop: number;
  totalCreatures: number;
  ecologicalCapacity: number;
  worldTreeStage: number;
  worldTreeVitality: number;
  worldTreeWrath: number;
  worldTreeOfferings: number;
  worldTreeExploits: number;
  liveSubtitleEn: string;
}> = [];

let curTick = 0;
for (const target of checkpoints) {
  while (curTick < target) {
    world.stepTick();
    curTick++;
  }
  const s = world.getSummary();
  tickVectors.push({
    tick: s.tick,
    year: s.year,
    checksumHex: `0x${world.computeChecksum().toString(16).toUpperCase().padStart(8, '0')}`,
    activeTribeCount: s.activeTribeCount,
    totalPop: s.totalPop,
    totalCreatures: s.totalCreatures,
    ecologicalCapacity: s.ecologicalCapacity,
    worldTreeStage: s.worldTreeStage,
    worldTreeVitality: s.worldTreeVitality,
    worldTreeWrath: s.worldTreeWrath,
    worldTreeOfferings: s.worldTreeOfferings,
    worldTreeExploits: s.worldTreeExploits,
    liveSubtitleEn: s.liveSubtitleEn,
  });
}

const goldenVectors = {
  targetDevice: 'XC7A35T-2FGG484I (ALINX AX7035B)',
  seedHex: `0x${seedHex}`,
  lfsrPolynomialHex: `0x${(LFSR_POLY_MASK >>> 0).toString(16).toUpperCase().padStart(8, '0')}`,
  gridDimensions: `${GRID_W}x${GRID_H}`,
  worldStyle: {
    id: world.worldStyle,
    zh: WORLD_STYLE_NAMES[world.worldStyle].zh,
    en: WORLD_STYLE_NAMES[world.worldStyle].en,
  },
  worldTreeCoord: { x: world.worldTreeX, y: world.worldTreeY },
  lfsrFirst16,
  checkpoints: tickVectors,
};
writeFileSync(
  join(outDir, `golden_vectors_${seedHex}.json`),
  JSON.stringify(goldenVectors, null, 2) + '\n',
  'utf8'
);

// 7. Full Hardware Export Spec JSON
const spec = buildFpgaExportSpec(seed);
writeFileSync(
  join(outDir, `fpga_spec_${seedHex}.json`),
  JSON.stringify(spec, null, 2) + '\n',
  'utf8'
);

console.log(
  `[export:fpga] Exported AX7035B ROMs & golden vectors for seed 0x${seedHex} to fpga/rom/\n` +
    `  - palette32_rgb888.mem (${pal888Lines.length} entries)\n` +
    `  - tiles8x8.mem (${tileMeta.length} tiles, ${tileBytes.length} bytes)\n` +
    `  - sprites25d.mem (${spriteMeta.length} sprites, ${spriteBytes.length} bytes)\n` +
    `  - font5x7_ascii.mem (95 ASCII glyphs, ${fontBytes.length} bytes)\n` +
    `  - initial_world_${seedHex}.mem (${worldLines.length} x 40-bit words = 72,000 bytes)\n` +
    `  - golden_vectors_${seedHex}.json (${tickVectors.length} tick checkpoints)\n` +
    `  - Estimated total XC7A35T BRAM: ${(spec.bramBudgetBytes.totalEstimatedBytes / 1024).toFixed(1)} KB / 225.0 KB`
);
