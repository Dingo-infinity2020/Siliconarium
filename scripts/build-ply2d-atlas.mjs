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

// Expand to SLTA-v2 256-color RGB565 palette while keeping 0..31 core indices,
// 0xF0..0xF3 tribe dye masks, and 0xFF transparent alpha mask strictly collision-free!
function unpack565(c) {
  const r = ((c >> 11) & 31) << 3;
  const g = ((c >> 5) & 63) << 2;
  const b = (c & 31) << 3;
  return [r, g, b];
}
function mixRgb565(r0, g0, b0, r1, g1, b1, t) {
  const r = Math.max(0, Math.min(255, Math.round(r0 + (r1 - r0) * t)));
  const g = Math.max(0, Math.min(255, Math.round(g0 + (g1 - g0) * t)));
  const b = Math.max(0, Math.min(255, Math.round(b0 + (b1 - b0) * t)));
  return rgbTo565(r, g, b);
}

const palette256 = new Array(256).fill(0);
for (let i = 0; i < 32; i++) palette256[i] = palette565[i];
// 32..63: Derived bright highlight variants of core 0..31 (sunlit NW faces)
for (let i = 0; i < 32; i++) {
  const [r, g, b] = unpack565(palette565[i]);
  palette256[32 + i] = mixRgb565(r, g, b, 255, 246, 214, 0.24);
}
// 64..95: Derived cool shadow variants of core 0..31 (shaded SE faces & AO)
for (let i = 0; i < 32; i++) {
  const [r, g, b] = unpack565(palette565[i]);
  palette256[64 + i] = mixRgb565(r, g, b, 20, 26, 48, 0.28);
}
// 96..127: Smooth meadow, moss, sand & wet-sand micro-ramps
const rampSpecs = [
  // [startIdx, count, rgbA, rgbB]
  [96,  8, [34, 82, 46],   [178, 228, 102]], // Lush grass/canopy ramp
  [104, 8, [132, 98, 60],  [248, 224, 164]], // Wet-sand -> dry sunlit beach ramp
  [112, 8, [56, 66, 82],   [198, 210, 224]], // Alpine cliff -> limestone ridge ramp
  [120, 8, [76, 52, 34],   [182, 136, 84]],  // Rich tilled soil & timber ramp
  [128, 8, [120, 38, 38],  [244, 140, 104]], // Terracotta roof shading ramp
  [136, 8, [196, 176, 144],[252, 246, 226]], // Warm plaster ivory ramp
  [144, 8, [224, 136, 40], [255, 232, 128]], // Emissive window / lantern / torch glow
  [152, 8, [44, 148, 96],  [196, 246, 164]], // World Tree aura & leaf glow
  [160, 16,[14, 36, 72],   [176, 240, 248]], // Deep ocean -> turquoise -> foam ramp
];
for (const [start, count, a, b] of rampSpecs) {
  for (let k = 0; k < count; k++) {
    palette256[start + k] = mixRgb565(a[0], a[1], a[2], b[0], b[1], b[2], count > 1 ? k / (count - 1) : 0);
  }
}
// 176..239: Deepened ambient dusk/night fill tones (reserved for future LUT layers)
for (let i = 0; i < 32; i++) {
  const [r, g, b] = unpack565(palette565[i]);
  palette256[176 + i] = mixRgb565(r, g, b, 245, 168, 98, 0.22); // Golden hour
  palette256[208 + i] = mixRgb565(r, g, b, 28, 42, 92, 0.42);   // Cool twilight
}

// Enhance water, meadow, sand, cliff & farm tiles with cohesive SLTA-v2 256-color micro-texture
function setTilePx(tidx, x, y, c) { tilePixels[tidx * 64 + y * 8 + x] = c; }
// Water tiles (0..3) and moat tiles (18..19) using smooth 160..175 ocean ramp
setTilePx(0, 2, 2, 164); setTilePx(0, 3, 2, 164); setTilePx(0, 5, 6, 163);
setTilePx(1, 5, 2, 165); setTilePx(1, 6, 2, 164); setTilePx(1, 2, 5, 165); setTilePx(1, 3, 5, 173);
setTilePx(2, 1, 2, 173); setTilePx(2, 2, 2, 174); setTilePx(2, 5, 6, 172);
setTilePx(3, 4, 2, 174); setTilePx(3, 5, 2, 172); setTilePx(3, 2, 5, 173); setTilePx(3, 6, 6, 167);
setTilePx(18, 2, 3, 173); setTilePx(19, 5, 4, 174);
// Warm sunlit sand ripple accents (4..5) using 104..111 ramp
setTilePx(4, 1, 2, 108); setTilePx(4, 2, 2, 109); setTilePx(4, 5, 5, 107); setTilePx(4, 6, 5, 108);
setTilePx(5, 2, 3, 108); setTilePx(5, 3, 3, 110); setTilePx(5, 4, 6, 107);
// Painterly grass tufts & soft sunlit highlights (6..9) using 96..103 ramp
setTilePx(6, 1, 5, 101); setTilePx(6, 6, 2, 98);  setTilePx(6, 5, 6, 97);
setTilePx(7, 3, 2, 102); setTilePx(7, 2, 3, 100); setTilePx(7, 6, 5, 98);
setTilePx(8, 2, 2, 148); setTilePx(8, 3, 2, 103); setTilePx(8, 5, 6, 100);
setTilePx(9, 5, 3, 147); setTilePx(9, 4, 3, 102); setTilePx(9, 1, 6, 98);
// Alpine rock striations & sunlit edges (10..11) using 112..119 ramp
setTilePx(10, 1, 1, 118); setTilePx(10, 2, 1, 117); setTilePx(10, 5, 6, 113); setTilePx(10, 6, 6, 112);
setTilePx(11, 2, 2, 118); setTilePx(11, 3, 1, 119); setTilePx(11, 4, 5, 113); setTilePx(11, 5, 5, 112);
// Subtle furrow gradients on farm tiles (14..16)
setTilePx(14, 1, 2, 121); setTilePx(14, 2, 2, 122); setTilePx(14, 5, 5, 121);
setTilePx(15, 3, 2, 101); setTilePx(15, 4, 5, 100);
setTilePx(16, 2, 2, 146); setTilePx(16, 5, 4, 147);

const tileMeta = JSON.parse(readFileSync(join(romDir, 'tiles8x8_meta.json'), 'utf8'));
const spriteMeta = JSON.parse(readFileSync(join(romDir, 'sprites25d_meta.json'), 'utf8'))
  .sort((a, b) => a.index - b.index);

// Procedural directional shading on static trees, buildings & World Tree sprites
// Top-left (NW) pixels lift to 32+c (warm sunlit highlight), bottom-right (SE) sink to 64+c (cool shadow).
// Preserves 0xFF transparency and 0xF0..0xF3 tribe dye tokens strictly untouched!
const SHADED_SPRITE_IDS = new Set([
  16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
  33, 34, 35, 36, 37, 42, 43, 44, 45, 46, 48, 49, 50, 51, 52, 53,
  55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65,
]);
for (const s of spriteMeta) {
  if (!SHADED_SPRITE_IDS.has(s.index)) continue;
  const w = s.w, h = s.h;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = s.byteOffset + y * w + x;
      const c = spritePixels[p];
      if (c === 0xff || c >= 0xf0 || c >= 32) continue;
      // Preserve crisp ink outline (0) and pure emissive/highlight colors (22, 23, 31)
      if (c === 0 || c === 22 || c === 23 || c === 31) continue;
      const nwScore = (1 - x / Math.max(1, w - 1)) * 0.5 + (1 - y / Math.max(1, h - 1)) * 0.5;
      if (nwScore >= 0.68) spritePixels[p] = 32 + c;      // warm sunlit NW face
      else if (nwScore <= 0.30) spritePixels[p] = 64 + c; // cool shaded SE face
    }
  }
}

if (palette565.length !== 32) throw new Error(`Expected 32 base palette colors, got ${palette565.length}`);
if (tileMeta.length !== 20 || tilePixels.length !== 20 * 64) {
  throw new Error(`Expected 20 tiles (1280 bytes), got ${tileMeta.length} (${tilePixels.length} bytes)`);
}
if (spriteMeta.length !== 66) throw new Error(`Expected 66 sprites, got ${spriteMeta.length}`);

// SLTA-v2 Header layout (32 bytes, little-endian):
//   0x00 magic 'SLTA' (0x41544C53)
//   0x04 version (uint16=2), flags (uint16=0)
//   0x08 palette_count (uint16=256), tribe_count (uint16=7)
//   0x0C tile_count (uint16=20), sprite_count (uint16=66)
//   0x10 tile_data_offset (uint32)
//   0x14 sprite_desc_offset (uint32)
//   0x18 sprite_data_offset (uint32)
//   0x1C total_bytes (uint32)
const headerBytes = 32;
const palOffset = headerBytes;
const palBytes = 256 * 2;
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
buf.writeUInt16LE(2, 0x04);          // version 2 (256-color RGB565 LUT)
buf.writeUInt16LE(0, 0x06);          // flags: 0 = indexed 256-color LUT + alpha(0xFF) + dye(0xF0..0xF3)
buf.writeUInt16LE(256, 0x08);
buf.writeUInt16LE(TRIBE_DYE_INDICES.length, 0x0a);
buf.writeUInt16LE(tileMeta.length, 0x0c);
buf.writeUInt16LE(spriteMeta.length, 0x0e);
buf.writeUInt32LE(tileOffset, 0x10);
buf.writeUInt32LE(spriteDescOffset, 0x14);
buf.writeUInt32LE(spriteDataOffset, 0x18);
buf.writeUInt32LE(totalBytes, 0x1c);

// Palette RGB565 (256 entries)
for (let i = 0; i < 256; i++) {
  buf.writeUInt16LE(palette256[i] & 0xffff, palOffset + i * 2);
}

// 7x4 Tribe Dye LUT RGB565
for (let t = 0; t < TRIBE_DYE_INDICES.length; t++) {
  for (let d = 0; d < 4; d++) {
    const idx = TRIBE_DYE_INDICES[t][d];
    buf.writeUInt16LE(palette256[idx] & 0xffff, dyeOffset + (t * 4 + d) * 2);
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
  format: 'SLTA-v2',
  crc32: '0x' + checksum.toString(16).toUpperCase().padStart(8, '0'),
  totalBytes,
  paletteOffset: palOffset,
  paletteCount: 256,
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
