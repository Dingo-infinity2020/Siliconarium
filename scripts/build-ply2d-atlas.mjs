// Builds the shared DDR3 atlas.bin (palette + 6-tribe dye LUT + 20 8x8 tiles + 66 sprites)
// Usage: node scripts/build-ply2d-atlas.mjs [out_dir]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const romDir = join(root, 'fpga', 'rom');
const outDir = resolve(process.argv[2] ?? join(root, 'build', 'phase2b', 'firmware'));
mkdirSync(outDir, { recursive: true });

// Canonical 6-tribe + Neutral dye token mapping matching src/render/palette.ts TRIBE_COLORS
// [DYE_PRIMARY(0xF0), DYE_SHADOW(0xF1), DYE_HIGHLIGHT(0xF2), DYE_TOOL(0xF3)]
const TRIBE_DYE_INDICES = [
  [20, 17, 31, 20], // 0: Neutral
  [24, 25, 26, 20], // 1: Crimson
  [27, 28, 29, 20], // 2: Ultramarine
  [22, 23, 20, 20], // 3: Amber
  [14, 12, 31, 20], // 4: Jade
  [30, 25, 20, 20], // 5: Orchid
  [4, 3, 31, 20],   // 6: Frost Cyan
];

function readHexMem(file) {
  return readFileSync(join(romDir, file), 'utf8')
    .trim()
    .split(/\s+/)
    .map(v => parseInt(v, 16));
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const palette565 = readHexMem('palette32_rgb565.mem');
const tilePixels = readHexMem('tiles8x8.mem');
const spritePixels = readHexMem('sprites25d.mem');

// M3 ply2d-style warm sunlit tabletop terrarium palette refinement (RGB565)
// Keeps all 32 CLUT indices 1:1 with src/render/palette.ts while enriching
// ocean depth, sunlit meadow warmth, cliff contrast, and timber saturation.
function rgbTo565(r, g, b) {
  return ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
}
const PLY2D_PALETTE_OVERRIDE = {
  0:  rgbTo565(18, 16, 26),   // ink_shadow: rich deep plum-slate ink
  1:  rgbTo565(20, 50, 92),   // deep_water: richer twilight abyssal blue
  2:  rgbTo565(34, 88, 138),  // mid_water: luminous sapphire swell
  3:  rgbTo565(52, 142, 178), // shallow_water: vibrant turquoise coastal shelf
  4:  rgbTo565(156, 232, 240),// water_foam: crisp warm seafoam sparkle
  5:  rgbTo565(244, 218, 156),// sand_light: sunlit biscuit-gold beach
  6:  rgbTo565(214, 170, 104),// sand_mid: warm ochre dune shadow
  7:  rgbTo565(142, 104, 62), // dirt_warm: rich tilled soil midtone
  8:  rgbTo565(104, 72, 42),  // dirt_dark: shaded earth furrow
  10: rgbTo565(84, 156, 66),  // grass_base: lush sunlit emerald meadow
  11: rgbTo565(140, 202, 88), // grass_light: golden-hour sunlit tuft
  12: rgbTo565(48, 118, 52),  // grass_deep: velvety forest midtone
  13: rgbTo565(26, 74, 44),   // forest_dark: cool shaded undergrowth
  14: rgbTo565(178, 230, 102),// canopy_sun: radiant sunlit crown highlight
  17: rgbTo565(108, 120, 134),// rock_base: crisp alpine slate
  18: rgbTo565(182, 196, 212),// rock_light: bright sunlit limestone ridge
  19: rgbTo565(64, 74, 88),   // rock_dark: cool cliff crevice shadow
  20: rgbTo565(234, 224, 204),// warm_ivory: crisp cream plaster / UI text
  22: rgbTo565(232, 168, 56), // amber_gold: warm harvest / brass glow
  24: rgbTo565(216, 76, 64),  // crimson_ply: terracotta-red roof & dye
  25: rgbTo565(148, 42, 44),  // crimson_dark: deep tile shadow
  26: rgbTo565(244, 124, 96), // coral_hi: warm terracotta highlight
};
for (const [idx, val] of Object.entries(PLY2D_PALETTE_OVERRIDE)) {
  palette565[Number(idx)] = val;
}

// Enhance water, meadow, sand, cliff & farm tiles with cohesive ply2d micro-texture
function setTilePx(tidx, x, y, c) { tilePixels[tidx * 64 + y * 8 + x] = c; }
// Water tiles (0..3) and moat tiles (18..19)
setTilePx(0, 2, 2, 2); setTilePx(0, 3, 2, 2); setTilePx(0, 5, 6, 2);
setTilePx(1, 5, 2, 2); setTilePx(1, 6, 2, 2); setTilePx(1, 2, 5, 2); setTilePx(1, 3, 5, 4);
setTilePx(2, 1, 2, 4); setTilePx(2, 2, 2, 4); setTilePx(2, 5, 6, 4);
setTilePx(3, 4, 2, 4); setTilePx(3, 5, 2, 4); setTilePx(3, 2, 5, 4); setTilePx(3, 6, 6, 2);
setTilePx(18, 2, 3, 4); setTilePx(19, 5, 4, 4);
// Warm sunlit sand ripple accents (4..5)
setTilePx(4, 1, 2, 6); setTilePx(4, 2, 2, 6); setTilePx(4, 5, 5, 6); setTilePx(4, 6, 5, 6);
setTilePx(5, 2, 3, 6); setTilePx(5, 3, 3, 6); setTilePx(5, 4, 6, 6);
// Painterly grass tufts & tiny sunlit wildflowers (6..9)
setTilePx(6, 1, 5, 11); setTilePx(6, 6, 2, 12); setTilePx(6, 5, 6, 12);
setTilePx(7, 3, 2, 14); setTilePx(7, 2, 3, 11); setTilePx(7, 6, 5, 12);
setTilePx(8, 2, 2, 31); setTilePx(8, 3, 2, 14); setTilePx(8, 5, 6, 11);
setTilePx(9, 5, 3, 22); setTilePx(9, 4, 3, 14); setTilePx(9, 1, 6, 12);
// Alpine rock striations & sunlit edges (10..11)
setTilePx(10, 1, 1, 18); setTilePx(10, 2, 1, 18); setTilePx(10, 5, 6, 19); setTilePx(10, 6, 6, 19);
setTilePx(11, 2, 2, 18); setTilePx(11, 3, 1, 18); setTilePx(11, 4, 5, 19); setTilePx(11, 5, 5, 19);
const tileMeta = JSON.parse(readFileSync(join(romDir, 'tiles8x8_meta.json'), 'utf8'));
const spriteMeta = JSON.parse(readFileSync(join(romDir, 'sprites25d_meta.json'), 'utf8'))
  .sort((a, b) => a.index - b.index);

if (palette565.length !== 32) throw new Error(`Expected 32 palette colors, got ${palette565.length}`);
if (tileMeta.length !== 20 || tilePixels.length !== 20 * 64) {
  throw new Error(`Expected 20 tiles (1280 bytes), got ${tileMeta.length} (${tilePixels.length} bytes)`);
}
if (spriteMeta.length !== 66) throw new Error(`Expected 66 sprites, got ${spriteMeta.length}`);

// Header layout (32 bytes, little-endian):
//   0x00 magic 'SLTA' (0x41544C53)
//   0x04 version (uint16=1), flags (uint16=0)
//   0x08 palette_count (uint16=32), tribe_count (uint16=7)
//   0x0C tile_count (uint16=20), sprite_count (uint16=66)
//   0x10 tile_data_offset (uint32)
//   0x14 sprite_desc_offset (uint32)
//   0x18 sprite_data_offset (uint32)
//   0x1C total_bytes (uint32)
const headerBytes = 32;
const palOffset = headerBytes;
const palBytes = 32 * 2;
const dyeOffset = palOffset + palBytes;
const dyeBytes = TRIBE_DYE_INDICES.length * 4 * 2;
const tileOffset = dyeOffset + dyeBytes;
const tileBytes = tilePixels.length;
const spriteDescOffset = tileOffset + tileBytes;
const spriteDescBytes = spriteMeta.length * 8;
const spriteDataOffset = spriteDescOffset + spriteDescBytes;
const spriteDataBytes = spritePixels.length;
const totalBytes = spriteDataOffset + spriteDataBytes;

const buf = Buffer.alloc(totalBytes);
buf.writeUInt32LE(0x41544c53, 0x00); // 'SLTA'
buf.writeUInt16LE(1, 0x04);          // version 1
buf.writeUInt16LE(0, 0x06);          // flags: 0 = indexed RGB565 LUT + alpha(0xFF) + dye(0xF0..0xF3)
buf.writeUInt16LE(32, 0x08);
buf.writeUInt16LE(TRIBE_DYE_INDICES.length, 0x0a);
buf.writeUInt16LE(tileMeta.length, 0x0c);
buf.writeUInt16LE(spriteMeta.length, 0x0e);
buf.writeUInt32LE(tileOffset, 0x10);
buf.writeUInt32LE(spriteDescOffset, 0x14);
buf.writeUInt32LE(spriteDataOffset, 0x18);
buf.writeUInt32LE(totalBytes, 0x1c);

// Palette RGB565
for (let i = 0; i < 32; i++) {
  buf.writeUInt16LE(palette565[i] & 0xffff, palOffset + i * 2);
}

// 7x4 Tribe Dye LUT RGB565
for (let t = 0; t < TRIBE_DYE_INDICES.length; t++) {
  for (let d = 0; d < 4; d++) {
    const idx = TRIBE_DYE_INDICES[t][d];
    buf.writeUInt16LE(palette565[idx] & 0xffff, dyeOffset + (t * 4 + d) * 2);
  }
}

// Tile pixels (8-bit indexed)
for (let i = 0; i < tilePixels.length; i++) {
  buf[tileOffset + i] = tilePixels[i] & 0xff;
}

// Sprite descriptors (8 bytes each)
for (let i = 0; i < spriteMeta.length; i++) {
  const s = spriteMeta[i];
  const off = spriteDescOffset + i * 8;
  buf.writeUInt16LE(s.byteOffset, off + 0);
  buf.writeUInt8(s.w, off + 2);
  buf.writeUInt8(s.h, off + 3);
  buf.writeInt8(s.anchorX, off + 4);
  buf.writeInt8(s.anchorY, off + 5);
  // Count whether sprite uses dye tokens
  let hasDye = 0;
  for (let p = s.byteOffset; p < s.byteOffset + s.byteLength; p++) {
    const c = spritePixels[p];
    if (c >= 0xf0 && c <= 0xf3) { hasDye = 1; break; }
  }
  buf.writeUInt16LE(hasDye, off + 6);
}

// Sprite pixels (8-bit indexed with 0xFF transparent & 0xF0..0xF3 dye mask)
let dyePixelCount = 0;
let alphaPixelCount = 0;
for (let i = 0; i < spritePixels.length; i++) {
  const c = spritePixels[i] & 0xff;
  if (c === 0xff) alphaPixelCount++;
  else if (c >= 0xf0 && c <= 0xf3) dyePixelCount++;
  buf[spriteDataOffset + i] = c;
}

const checksum = crc32(buf);
const atlasPath = join(outDir, 'atlas.bin');
writeFileSync(atlasPath, buf);

const manifest = {
  format: 'SLTA-v1',
  crc32: '0x' + checksum.toString(16).toUpperCase().padStart(8, '0'),
  totalBytes,
  paletteOffset: palOffset,
  paletteCount: 32,
  dyeOffset,
  tribeCount: TRIBE_DYE_INDICES.length,
  tileOffset,
  tileCount: tileMeta.length,
  tileBytes,
  spriteDescOffset,
  spriteCount: spriteMeta.length,
  spriteDataOffset,
  spriteDataBytes,
  dyePixelCount,
  alphaPixelCount,
};
writeFileSync(join(outDir, 'atlas_manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Built ${atlasPath}: ${totalBytes} bytes, CRC32=${manifest.crc32}, tiles=${tileMeta.length}, sprites=${spriteMeta.length}, dyePx=${dyePixelCount}, alphaPx=${alphaPixelCount}`);
