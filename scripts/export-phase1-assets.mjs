import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { field, neighborFlags, projectionHash, ramWords } from './fpga-map-utils.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const romDir = join(root, 'fpga', 'rom');
const out = resolve(process.argv[2] ?? join(root, 'build', 'phase1', 'assets'));
mkdirSync(out, { recursive: true });

const W = 160, H = 90, SCREEN_W = 640, SCREEN_H = 360;
const golden = JSON.parse(readFileSync(join(romDir, 'golden_vectors_7A35B001.json'), 'utf8'));
const spriteMeta = Object.fromEntries(JSON.parse(readFileSync(join(romDir, 'sprites25d_meta.json'), 'utf8')).map(s => [s.key, s]));
const map = readFileSync(join(romDir, 'initial_world_7A35B001.mem'), 'utf8').trim().split(/\s+/).map(v => BigInt(`0x${v}`));
if (map.length !== W * H || map.some(v => v < 0n || v >= (1n << 40n))) throw new Error('Invalid 40-bit world ROM');
const terrain = word => field(word, 0, 7);

function writeRom(name, words, hexWidth) {
  writeFileSync(join(out, name), words.map(v => v.toString(16).toUpperCase().padStart(hexWidth, '0')).join('\n') + '\n');
}

// For static Phase 1, derive neighbor flags from the same map ROM. These are a
// cache of tile attributes, not pre-rendered pixels. A mutable world can update
// the flags when adjacent terrain or territory changes.
const neighbors = neighborFlags(map);
writeRom('world_neighbors.mem', neighbors, 4);
const initialHash=projectionHash(ramWords(map,neighbors));

// Use the canonical initial-world tree position to center the local 80x45 view.
const treeX = golden.worldTreeCoord.x, treeY = golden.worldTreeCoord.y;
const cameraX = Math.max(0, Math.min(W - 80, treeX - 40));
const cameraY = Math.max(0, Math.min(H - 45, treeY - 22));
const lines = Array.from({ length: SCREEN_H }, () => []);
const buildingSprites = { 2: 'totem0', 3: 'house', 5: 'palisade', 6: 'tower', 7: 'dock', 9: 'hall', 10: 'castle', 12: 'arena0', 13: 'theater0', 14: 'hospital', 15: 'library', 16: 'colosseum0', 17: 'shrine' };
const trees = [
  ['treeSapling', 'treeOak', 'treeOakAncient', 'treeShedding'],
  ['treeSaplingPine', 'treePine', 'treePineAncient', 'treeShedding'],
  ['treeSaplingMaple', 'treeMaple', 'treeMapleAncient', 'treeShedding'],
  ['treeSaplingBlossom', 'treeBlossom', 'treeBlossomAncient', 'treeShedding'],
];

// Row-major painter order. Each sprite's per-line record contains a clipped X,
// sprite ROM address, run length, owner palette, and horizontal mirror bit.
// The FPGA fetches the original sprite pixels and composites them into a line
// buffer, retaining transparent pixels and the palette dye tokens.
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const word = map[y * W + x];
    const b = field(word, 15, 31), owner = field(word, 20, 7);
    const resource = field(word, 6, 7), amount = field(word, 9, 15);
    const species = field(word, 13, 3), stage = field(word, 33, 3);
    const mirror = resource === 1 && b === 0 && (field(word, 37, 3) & 2) !== 0;
    let spriteKey = buildingSprites[b];
    if (!spriteKey && b === 0) {
      if (resource === 5) spriteKey = 'worldTreeStage0';
      else if (resource === 1 && amount > 0) spriteKey = trees[species][stage];
      else if (resource === 2) spriteKey = amount > 0 ? 'berryBushRipe' : 'berryBushEmpty';
      else if (resource === 3 && amount > 0 && terrain(word) !== 5) spriteKey = 'oreDeposit';
      else if (resource === 4) spriteKey = 'treeStump';
    }
    if (!spriteKey) continue;
    const s = spriteMeta[spriteKey];
    if (!s) throw new Error(`Missing sprite metadata: ${spriteKey}`);
    const originX = (x - cameraX) * 8 + 4 - s.anchorX;
    const originY = (y - cameraY) * 8 + 7 - s.anchorY;
    const firstX = Math.max(0, originX), endX = Math.min(SCREEN_W, originX + s.w);
    const firstY = Math.max(0, originY), endY = Math.min(SCREEN_H, originY + s.h);
    const len = endX - firstX;
    if (len <= 0 || endY <= firstY) continue;
    const sx = mirror ? s.w - 1 - (firstX - originX) : firstX - originX;
    for (let py = firstY; py < endY; py++) {
      const address = s.byteOffset + (py - originY) * s.w + sx;
      const record = BigInt(firstX) | (BigInt(address) << 10n) | (BigInt(len) << 24n) |
        (BigInt(owner) << 30n) | (BigInt(mirror) << 33n);
      lines[py].push({ record, len });
    }
  }
}

const rows = [];
const lineTable = [];
let maxCycles = 0;
for (const list of lines) {
  if (rows.length >= 65536 || list.length >= 65536) throw new Error('OAM index overflow');
  lineTable.push(BigInt(rows.length) | (BigInt(list.length) << 16n));
  for (const item of list) rows.push(item.record);
  // 640 background samples + pipeline startup/flush + descriptor and row fetch.
  maxCycles = Math.max(maxCycles, 656 + list.reduce((n, item) => n + item.len + 5, 0));
}
if (maxCycles >= 3290) throw new Error(`Scanline budget exceeded: ${maxCycles}`);
writeRom('local_oam_rows.mem', rows, 9);
writeRom('local_oam_lines.mem', lineTable, 8);
// The dynamic line builder uses the same metadata to locate sprite rows.
writeRom('sprite_descriptors.mem', Object.values(spriteMeta).sort((a,b)=>a.index-b.index).map(s =>
  BigInt(s.byteOffset) | (BigInt(s.w)<<14n) | (BigInt(s.h)<<20n) |
  (BigInt(s.anchorX)<<26n) | (BigInt(s.anchorY)<<32n)), 10);
writeRom('lfsr_expected.mem', golden.lfsrFirst16.map(v=>BigInt(v)), 8);

const names = ['GLOBAL 4X4', 'LOCAL 8X8', 'GLOBAL TERRITORY', 'LOCAL TERRITORY'];
const text = names.flatMap(name => [
  `SILICONARIUM | CRESCENT BAY | SEED ${golden.seedHex.slice(2)} | ${name}`,
  'YEAR 000   POP 050   WORLD TREE: SPROUT   KEY4: CHANGE VIEW   STATIC WORLD',
]);
const chars = text.flatMap(line => {
  if (line.length > 96) throw new Error('OSD line exceeds 96 characters');
  return Array.from(line.padEnd(96), ch => ch.charCodeAt(0));
});
writeRom('osd_text.mem', chars, 2);
const dynamicText = names.flatMap(name=>[
  `SILICONARIUM | CRESCENT BAY | HOST SIM | ${name}`,
  'TICK 0x00000000   POP 000   YEAR 000   KEY4: CHANGE VIEW',
]);
writeRom('osd_text_dynamic.mem',dynamicText.flatMap(line=>Array.from(line.padEnd(96),ch=>ch.charCodeAt(0))),2);
writeRom('osd_text_autonomous.mem',dynamicText.flatMap(line=>Array.from(line.replace('HOST SIM','FPGA SIM').padEnd(96),ch=>ch.charCodeAt(0))),2);

writeFileSync(join(out, 'phase1_scene.svh'),
  `// Generated from initial_world_7A35B001.mem and sprites25d_meta.json\n` +
  `localparam integer SCENE_CAMERA_X = ${cameraX};\n` +
  `localparam integer SCENE_CAMERA_Y = ${cameraY};\n` +
  `localparam integer SCENE_TREE_X = ${treeX};\n` +
  `localparam integer SCENE_TREE_Y = ${treeY};\n` +
  `localparam integer SCENE_OAM_ROWS = ${rows.length};\n` +
  `localparam logic [31:0] SCENE_INITIAL_HASH = 32'h${initialHash.toString(16).padStart(8,'0')};\n`);

for (const file of ['initial_world_7A35B001.mem', 'tiles8x8.mem', 'sprites25d.mem', 'palette32_rgb888.mem', 'font5x7_ascii.mem']) {
  writeFileSync(join(out, file), readFileSync(join(romDir, file), 'utf8').replace(/\r\n/g, '\n'));
}
console.log(`Phase 1: camera (${cameraX},${cameraY}), ${rows.length} clipped sprite spans, max line budget ${maxCycles}/3300 clocks`);
