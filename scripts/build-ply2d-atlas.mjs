// Builds the shared DDR3 atlas.bin (palette + 6-tribe dye LUT + 20 8x8 tiles + 66 sprites)
// Usage: node scripts/build-ply2d-atlas.mjs [out_dir]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildIsoCottage, buildIsoVilla, buildIsoLighthouse, buildIsoTownHall,
  buildIsoCastle, buildIsoShip, buildIsoOak, buildIsoPine, buildIsoRock,
  buildBerryBush, buildTreeStump,
  buildIsoTotem, buildIsoTemple, buildIsoHospital, buildIsoLibrary,
  buildIsoDock, buildIsoWorldTree,
} from './voxel-baker.mjs';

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
// Warm sunlit sand ripple accents & shells (4..5) using 104..111 ramp
setTilePx(4, 1, 2, 108); setTilePx(4, 2, 2, 109); setTilePx(4, 5, 5, 107); setTilePx(4, 6, 5, 108);
setTilePx(4, 6, 1, 110); setTilePx(4, 2, 6, 106);
setTilePx(5, 2, 3, 108); setTilePx(5, 3, 3, 110); setTilePx(5, 4, 6, 107);
setTilePx(5, 6, 2, 111); setTilePx(5, 1, 5, 106);
// Painterly grass tufts, clover & soft wildflowers (6..9) using 96..103 ramp
setTilePx(6, 1, 5, 101); setTilePx(6, 6, 2, 98);  setTilePx(6, 5, 6, 97);  setTilePx(6, 2, 2, 100);
setTilePx(7, 3, 2, 102); setTilePx(7, 2, 3, 100); setTilePx(7, 6, 5, 98);  setTilePx(7, 1, 6, 99);
setTilePx(8, 2, 2, 148); setTilePx(8, 3, 2, 103); setTilePx(8, 5, 6, 100); setTilePx(8, 6, 4, 147);
setTilePx(9, 5, 3, 147); setTilePx(9, 4, 3, 102); setTilePx(9, 1, 6, 98);  setTilePx(9, 2, 1, 134);
// Alpine rock striations, facets & sunlit limestone ridges (10..12) using 112..119 ramp
setTilePx(10, 1, 1, 118); setTilePx(10, 2, 1, 117); setTilePx(10, 1, 2, 116); setTilePx(10, 5, 6, 113); setTilePx(10, 6, 6, 112); setTilePx(10, 6, 5, 113);
setTilePx(11, 2, 2, 118); setTilePx(11, 3, 1, 119); setTilePx(11, 4, 2, 116); setTilePx(11, 4, 5, 113); setTilePx(11, 5, 5, 112); setTilePx(11, 1, 6, 114);
setTilePx(12, 2, 1, 119); setTilePx(12, 3, 1, 119); setTilePx(12, 4, 2, 118); setTilePx(12, 5, 5, 114); setTilePx(12, 6, 6, 112); setTilePx(12, 1, 4, 117);
// Subtle furrow gradients on farm tiles (14..16)
setTilePx(14, 1, 2, 121); setTilePx(14, 2, 2, 122); setTilePx(14, 5, 5, 121);
setTilePx(15, 3, 2, 101); setTilePx(15, 4, 5, 100);
setTilePx(16, 2, 2, 146); setTilePx(16, 5, 4, 147);

const tileMeta = JSON.parse(readFileSync(join(romDir, 'tiles8x8_meta.json'), 'utf8'));
const spriteMeta = JSON.parse(readFileSync(join(romDir, 'sprites25d_meta.json'), 'utf8'))
  .sort((a, b) => a.index - b.index);

// V4 Visual Hierarchy Remodel:
// 1. Shrink & soften ordinary/ancient trees so settlements & NPCs become the clear focal point.
// 2. Upgrade NPCs (0..7) to crisp 8x10 chibi (Q版大头) sprites with 1px ink outline, role hats,
//    bright tribe dye tunics (0xF0..0xF2) & held tools/weapons; children (31..32) to 6x8 chibi.
// 3. Boost building windows/lanterns (emissive 148..150) & crisp outlines on animals/boats.
function parseSpriteAscii(rows, legend) {
  const h = rows.length;
  const w = rows[0].length;
  const out = new Array(w * h).fill(0xff);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = rows[y][x];
      if (ch === '.' || ch === ' ') continue;
      if (!(ch in legend)) throw new Error(`Unknown sprite legend char '${ch}'`);
      out[y * w + x] = legend[ch];
    }
  }
  return { w, h, pixels: out };
}

function downsampleSprite(src, sw, sh, dw, dh, softenTree) {
  const out = new Array(dw * dh).fill(0xff);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y + 0.5) * sh / dh));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x + 0.5) * sw / dw));
      let c = src[sy * sw + sx];
      if (c === 0xff) continue;
      // Soften bright green canopy pixels toward calm muted moss so trees sit gently in the background.
      if (softenTree && (c === 14 || c === 46 || c === 11 || c === 43)) c = 98;
      else if (softenTree && (c === 10 || c === 42)) c = 97;
      out[y * dw + x] = c;
    }
  }
  return out;
}

const CHIBI_LEGEND = {
  'K': 0,    // 1px dark ink outline / eyes
  'S': 140,  // warm ivory-peach skin tone
  'H': 123,  // warm chestnut hair
  'G': 146,  // warm gold / straw / helmet accent
  'M': 117,  // bright steel / spear tip
  'W': 124,  // timber handle / staff
  'L': 101,  // leaf/hood accent
  'D': 0xf0, // tribe primary dye
  'd': 0xf1, // tribe shadow dye
  'b': 0xf2, // tribe highlight dye
  'T': 0xf3, // tribe tool dye
  'E': 149,  // lantern warm amber glow
};

// 8x10 Chibi NPC templates (2 walking frames each: legs & tool shift gently)
const CHIBI_SPRITES = {
  0: parseSpriteAscii([ // Gatherer 0 (straw hat + basket)
    '..GGGG..',
    '.GbbbGG.',
    '.KSSSSK.',
    '.KSKKSK.',
    '.KbbbbK.',
    'KDDFDDWK',
    'KDDDDDK.',
    '.Kd..dK.',
    '.KK..KK.',
    '........',
  ].map(r => r.replace(/F/g, 'E')), CHIBI_LEGEND),
  1: parseSpriteAscii([ // Gatherer 1
    '..GGGG..',
    '.GbbbGG.',
    '.KSSSSK.',
    '.KSKKSK.',
    '.KbbbbK.',
    '.KDDEDWK',
    'KDDDDDK.',
    '..KddK..',
    '..KKKK..',
    '........',
  ], CHIBI_LEGEND),
  2: parseSpriteAscii([ // Builder 0 (hard amber cap + hammer)
    '.GGGGGG.',
    'KGbbbbGK',
    '.KSSSSK.',
    '.KSKKSK.',
    '.KbbbbK.',
    'KDDFDDMK',
    'KDDDDDWK',
    '.Kd..dK.',
    '.KK..KK.',
    '........',
  ].map(r => r.replace(/F/g, 'd')), CHIBI_LEGEND),
  3: parseSpriteAscii([ // Builder 1
    '.GGGGGG.',
    'KGbbbbGK',
    '.KSSSSK.',
    '.KSKKSK.',
    '.KbbbbK.',
    '.KDDdDMK',
    'KDDDDDWK',
    '..KddK..',
    '..KKKK..',
    '........',
  ], CHIBI_LEGEND),
  4: parseSpriteAscii([ // Explorer 0 (leaf cloak hood + glowing lantern staff)
    '..LLLL..',
    '.LDDDDL.',
    '.KSSSSK.',
    '.KSKKSK.',
    '.KbbbbK.',
    'KDDDDDWK',
    'KDDDDDEK',
    '.Kd..dK.',
    '.KK..KK.',
    '........',
  ], CHIBI_LEGEND),
  5: parseSpriteAscii([ // Explorer 1
    '..LLLL..',
    '.LDDDDL.',
    '.KSSSSK.',
    '.KSKKSK.',
    '.KbbbbK.',
    '.KDDDDWK',
    'KDDDDDEK',
    '..KddK..',
    '..KKKK..',
    '........',
  ], CHIBI_LEGEND),
  6: parseSpriteAscii([ // Guard 0 (steel helm + bright crest + spear & shield)
    '...bb...',
    '.KMMMMK.',
    '.KSSSSK.',
    '.KSKKSK.',
    'MKbbbbKM',
    'WKDDDDKM',
    'WKDDDDK.',
    '.Kd..dK.',
    '.KK..KK.',
    '........',
  ], CHIBI_LEGEND),
  7: parseSpriteAscii([ // Guard 1
    '...bb...',
    '.KMMMMK.',
    '.KSSSSK.',
    '.KSKKSK.',
    'MKbbbbKM',
    'WKDDDDKM',
    '.KDDDDK.',
    '..KddK..',
    '..KKKK..',
    '........',
  ], CHIBI_LEGEND),
  31: parseSpriteAscii([ // Child 0 (6x8 cute chibi)
    '.HHHH.',
    'KSSSSK',
    'KSKKSK',
    'KbbbbK',
    'KDDDDK',
    '.KddK.',
    '.K..K.',
    '......',
  ], CHIBI_LEGEND),
  32: parseSpriteAscii([ // Child 1 (6x8 cute chibi)
    '.HHHH.',
    'KSSSSK',
    'KSKKSK',
    'KbbbbK',
    'KDDDDK',
    '.KddK.',
    '..KK..',
    '......',
  ], CHIBI_LEGEND),
};

// V5 Refined Animals (larger silhouettes, 1px ink outline, clear species features & shading)
const ANIMAL_LEGEND = {
  'K': 0,   // 1px dark ink outline / eye / nose
  'W': 142, // warm cream belly / tail tip / cheek
  'F': 125, // warm russet / golden-brown fur
  'f': 122, // shaded warm fur
  'B': 120, // deep chestnut ear / hoof / tail
  'A': 139, // pale antler / horn
  'R': 24,  // bright crimson collar
  'G': 117, // light alpine wolf silver-grey fur
  'g': 114, // mid slate-grey wolf fur
  's': 112, // dark wolf dorsal stripe
  'E': 149, // warm amber eye highlight
  'C': 171, // bright turquoise fish dorsal
  'c': 168, // ocean-blue fish body
  'Y': 148, // golden reef fin / shimmer
};

const ANIMAL_SPRITES = {
  8: parseSpriteAscii([ // dog0 (8x7 cheerful hound)
    '.K...KK.',
    'KBK.KFFK',
    'KFFKWFKK',
    '.KRRRRK.',
    '.KFFFFK.',
    '.Kf..fK.',
    '.KK..KK.',
  ], ANIMAL_LEGEND),
  9: parseSpriteAscii([ // dog1 (8x7 wagging tail step)
    'K....KK.',
    'KBK.KFFK',
    'KFFKWFKK',
    '.KRRRRK.',
    '.KFFFFK.',
    '..KffK..',
    '..KKKK..',
  ], ANIMAL_LEGEND),
  10: parseSpriteAscii([ // deer0 (9x9 graceful stag w/ antlers)
    'A.K...K.A',
    '.AK...KA.',
    '..KFFFK..',
    '..KFKWK..',
    'KFFFFFFWK',
    'KFFFFFFfK',
    '.KB..BK..',
    '.KB..BK..',
    '.KK..KK..',
  ], ANIMAL_LEGEND),
  11: parseSpriteAscii([ // deer1 (9x9 striding stag)
    'A.K...K.A',
    '.AK...KA.',
    '..KFFFK..',
    '..KFKWK..',
    'KFFFFFFWK',
    'KFFFFFFfK',
    '..KB.BK..',
    '.KB...BK.',
    '.KK...KK.',
  ], ANIMAL_LEGEND),
  12: parseSpriteAscii([ // wolf0 (9x7 alpine wolf w/ amber eye)
    '.K...K.K.',
    'KssKKGGK.',
    'KggKGEWK.',
    '.KggggggK',
    '.KggGGggK',
    '.Ks...sK.',
    '.KK...KK.',
  ], ANIMAL_LEGEND),
  13: parseSpriteAscii([ // wolf1 (9x7 stalking stride)
    'K....K.K.',
    'KssKKGGK.',
    'KggKGEWK.',
    '.KggggggK',
    '.KggGGggK',
    '..KssK...',
    '..KKKK...',
  ], ANIMAL_LEGEND),
  14: parseSpriteAscii([ // fish0 (8x6 bright reef fish)
    '..KYYK..',
    '.KCCCCK.',
    'KYCCKCYK',
    'KYccWWcK',
    '.KccccK.',
    '..KKKK..',
  ], ANIMAL_LEGEND),
  15: parseSpriteAscii([ // fish1 (8x6 tail swish)
    '..KYYK..',
    '.KCCCCK.',
    '.KCCKCYK',
    'KYccWWcK',
    'KYccccK.',
    '..KKKK..',
  ], ANIMAL_LEGEND),
};

// V16 High-readability ply2d 14x11 Twin-Sail Galleons (clean white hull, blue portholes, warm oak deck)
const SHIP_LEGEND = {
  'K': 0,    // 1px dark ink outline
  'H': 143,  // clean sunlit white hull
  'h': 138,  // cool shaded lower hull
  'B': 166,  // blue porthole window
  'W': 125,  // warm oak wood deck rail
  'w': 121,  // shaded deck timber
  'S': 143,  // bright ivory billowing sail
  's': 139,  // warm sail fold shadow
  'D': 0xf2, // tribe primary dye pennant
  'b': 0xf3, // tribe highlight pennant
  'C': 174,  // bow seafoam splash
  'M': 120,  // dark mast
};

const SHIP_SPRITES = {
  40: parseSpriteAscii([ // galleon0 (14x11 twin-sail ocean ship)
    '....KbbK......',
    '....KDDM..K...',
    '...KSSSMKSSK..',
    '..KSSssMKsSK..',
    '..KSSSSMKSSK..',
    '..KssSSMKSSK..',
    '.KKKWWWWWWKKK.',
    'KHHHHHHHHHHHHK',
    'KHhBHHBHHBHHhK',
    '.KKhhhhhhhhKK.',
    '..C..CCC..CC..',
  ], SHIP_LEGEND),
  41: parseSpriteAscii([ // galleon1 (14x11 gentle sail swell)
    '.....KbbK.....',
    '....KDDM..K...',
    '...KSSSMKSSK..',
    '..KSSSSMKsSK..',
    '..KssSSMKSSK..',
    '..KSSSSMKSSK..',
    '.KKKWWWWWWKKK.',
    'KHHHHHHHHHHHHK',
    'KHhBHHBHHBHHhK',
    '.KKhhhhhhhhKK.',
    '.C..CC..CC..C.',
  ], SHIP_LEGEND),
};

// V8 Grand Multi-Tile Scale: keep NPCs (8x10), children (6x8), animals (8x6..9x9) & ships (12x10) crisp,
// while scaling trees & buildings to majestic multi-tile proportions.
const TREE_RESIZE = {
  19: [9, 12],   // treeSapling
  42: [9, 12],   // treeSaplingMaple
  43: [9, 12],   // treeSaplingBlossom
  44: [9, 12],   // treeSaplingPine
  20: [14, 19],  // treeOak
  21: [13, 20],  // treePine
  45: [15, 20],  // treeMaple
  46: [14, 19],  // treeBlossom
  47: [14, 18],  // treeShedding
  48: [18, 24],  // treeOakAncient
  49: [17, 25],  // treePineAncient
  50: [18, 24],  // treeMapleAncient
  51: [18, 24],  // treeBlossomAncient
};

const BUILDING_RESIZE = {
  24: [14, 14],  // hut / totem
  25: [15, 14],  // small house
  26: [15, 16],  // house frame 0
  27: [15, 16],  // house frame 1
  28: [16, 16],  // workshop / tower
  29: [20, 20],  // grand hall
  30: [16, 18],  // temple / shrine
  33: [26, 24],  // grand castle
  34: [22, 20],  // arena 0
  35: [22, 20],  // arena 1
  36: [22, 20],  // theater 0
  37: [22, 20],  // theater 1
  52: [28, 28],  // world tree stage 2a
  53: [28, 28],  // world tree stage 2b
  55: [16, 16],  // hospital
  56: [16, 16],  // library
  57: [24, 20],  // colosseum 0
  58: [24, 20],  // colosseum 1
  59: [16, 16],  // dock / shipyard
  62: [32, 32],  // world tree stage 3a
  63: [32, 32],  // world tree stage 3b
  64: [38, 36],  // world tree stage 4a
  65: [38, 36],  // world tree stage 4b
};

const BUILDING_IDS = new Set([24, 25, 26, 27, 28, 29, 30, 33, 34, 35, 36, 37, 55, 56, 57, 58, 59]);
const SHADED_SPRITE_IDS = new Set([
  16, 17, 18, 22, 23, 24, 25, 26, 27, 28, 29, 30,
  33, 34, 35, 36, 37, 52, 53, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65,
]);

/* V10 Hand-crafted 26x24 Grand Castle Fortress (4 corner towers, crenellations,
 * torch-lit arched gate & waving tribe dye banners). */
const CASTLE_LEGEND = {
  '.': 0xff, // transparent
  'k': 0,    // crisp 1px dark ink outline (ply2d charcoal)
  'W': 32 + 17, // sunlit limestone (NW/top plane)
  'S': 17,      // mid stone wall (front plane)
  'D': 64 + 17, // cool shadowed stone (E/right plane)
  'A': 16,      // base ambient occlusion stone
  'G': 18,      // dark stone trim / gate arch
  'g': 19,      // deep gate interior
  'R': 149,     // warm amber window / torch glow
  'r': 23,      // ember flame tip
  'F': 0xf2,    // tribe dye primary banner
  'f': 0xf1,    // tribe dye shaded banner
  'B': 0xf3,    // tribe dye highlight
  'P': 15,      // timber pole / roof beam
  'T': 14,      // warm terracotta accent cap
};
const CASTLE_ART_33 = [
  "..............PkBFFF............",
  "..............PkBFF.............",
  "..............PkBf..............",
  "..............Pkk...............",
  "...........kTTTTTTTDk...........",
  "...........kWWSWWDWDk...........",
  ".PkBFF.....k.k.k.k.k.k.....PkBFF",
  ".PkBf......kWSSWSSWSDk.....PkBf.",
  ".Pkk.......kWSSWRWSSDk......Pkk.",
  "kWWSWDk....kWSSSSSSSDk...kWWSWDk",
  "k.k.k.k..kWWSWSSWSSWDWDk.k.k.k.k",
  "kWSSSDk..k.k.k.k.k.k.k.k.kWSSSDk",
  "kWSRSDkkkkWSSSWSSWSSWSSkkkWSRSDk",
  "kWSSSDkWWSSWSSWRRWSSWSSWDkWSSSDk",
  "kWSSSDkWSSSSSSSWWSSSSSSSDkWSSSDk",
  "kWSSSDkWSSWSSWSSWSSWSSSSDkWSSSDk",
  "kWSSSDkWSSWSkGGGGDkWSSSSDkWSSSDk",
  "kWSSSDkWSSWkGggggGgkkSSSDkWSSSDk",
  "kWSSSDkWSSkGgggggggGkSSSDkWSSSDk",
  "kWSSSDkWSRkGgggggggGkRSSDkWSSSDk",
  "kWSSSDkWSrkGgggggggGkrSSDkWSSSDk",
  "kWSSSDkWSSkGgggggggGkSSSDkWSSSDk",
  "kWSSSDkWSSkGgggggggGkSSSDkWSSSDk",
  "kWSSSDkWSSkGgggggggGkSSSDkWSSSDk",
  "kDSSDDkDSSkGgggggggGkSSDDkDSSDDk",
  "kDSSDDkDDDkGgggggggGkDDDDkDSSDDk",
  "kAAAAAkAAAkGGGGGGGGDkAAAAkAAAAAk",
  "kAAAAAkAAAkAAAAAAAAAkAAAAkAAAAAk",
  ".kkkkkkkkkkkkkkkkkkkkkkkkkkkkkk.",
  "................................",
];
function buildCastleSprite33() {
  const w = 32, h = 30;
  const pixels = new Array(w * h).fill(0xff);
  for (let y = 0; y < h; y++) {
    const row = CASTLE_ART_33[y] || "";
    for (let x = 0; x < w; x++) {
      const ch = row[x] || ".";
      pixels[y * w + x] = (ch in CASTLE_LEGEND) ? CASTLE_LEGEND[ch] : 0xff;
    }
  }
  return { w, h, pixels };
}
const CASTLE_SPRITE_33 = buildCastleSprite33();

/* V16 Hand-crafted ply2d Architecture (1px ink outline, 3-plane lit terracotta roofs,
 * warm plaster walls, glowing amber windows, stone AO & tribe dye pennants). */
const PLY_ARCH_LEGEND = {
  '.': 0xff,
  'k': 0,    // crisp 1px charcoal ink outline
  'R': 135,  // sunlit terracotta roof (NW)
  'r': 132,  // mid terracotta tile
  't': 129,  // cool shadowed terracotta (SE)
  'I': 142,  // sunlit warm plaster ivory wall
  'i': 138,  // shaded plaster wall
  'S': 117,  // sunlit stone foundation / tower
  's': 114,  // shaded stone / AO
  'W': 125,  // warm oak beam / door
  'w': 121,  // dark timber
  'G': 150,  // glowing warm amber window
  'g': 146,  // dimmer warm lantern edge
  'F': 0xf2, // tribe primary dye
  'f': 0xf1, // tribe shaded dye
  'B': 0xf3, // tribe highlight dye
  'C': 174,  // beacon glass gleam
};

function buildAsciiSprite(rows, legend) {
  const h = rows.length;
  const w = rows[0].length;
  const pixels = new Array(w * h).fill(0xff);
  for (let y = 0; y < h; y++) {
    const row = rows[y] || "";
    for (let x = 0; x < w; x++) {
      const ch = row[x] || ".";
      pixels[y * w + x] = (ch in legend) ? legend[ch] : 0xff;
    }
  }
  return { w, h, pixels };
}

const PLY2D_BUILDINGS = {
  25: buildAsciiSprite([ // Small cottage (14x14)
    '......kk......',
    '....kkRRkk....',
    '...kRRRRrrk...',
    '..kRRRRrrttk..',
    '.kRRRRrrttttk.',
    'kRRrrttttttttk',
    '.kIIIIIIIIiik.',
    '.kIIGgIIkWwik.',
    '.kIIGgIIkWwik.',
    '.kIIIIIIkWwik.',
    '.kIIIIIIkWwik.',
    '.kssssSSssssk.',
    '..kkkkkkkkkk..',
    '..............',
  ], PLY_ARCH_LEGEND),
  26: buildAsciiSprite([ // Wooden Villa frame 0 (16x16)
    '.........kWk....',
    '......kkkRRtk...',
    '....kkRRRRrrtk..',
    '..kkRRRRRRrrttk.',
    '.kRRRRRRRRrrtttk',
    'kRRRRrrttttttttk',
    '.kIIIIIIIIIIiik.',
    '.kIIGgIIIGgIiik.',
    '.kIIGgIIIGgIiik.',
    '.kIwwwwwwwwwiik.',
    '.kIIkWWkIIGgiik.',
    '.kIIkWwkIIGgiik.',
    '.kIIkWwkIIIIiik.',
    '.kssssssssssssk.',
    '..kkkkkkkkkkkk..',
    '................',
  ], PLY_ARCH_LEGEND),
  27: buildAsciiSprite([ // Wooden Villa frame 1 (16x16, gentle chimney puff)
    '.........kCk....',
    '......kkkRRtk...',
    '....kkRRRRrrtk..',
    '..kkRRRRRRrrttk.',
    '.kRRRRRRRRrrtttk',
    'kRRRRrrttttttttk',
    '.kIIIIIIIIIIiik.',
    '.kIIGgIIIGgIiik.',
    '.kIIgGIIIGgIiik.',
    '.kIwwwwwwwwwiik.',
    '.kIIkWWkIIGgiik.',
    '.kIIkWwkIIGgiik.',
    '.kIIkWwkIIIIiik.',
    '.kssssssssssssk.',
    '..kkkkkkkkkkkk..',
    '................',
  ], PLY_ARCH_LEGEND),
  28: buildAsciiSprite([ // Lighthouse / Watchtower (14x18)
    '......kk......',
    '.....kRRk.....',
    '....kRRrrk....',
    '...kRRrrttk...',
    '...kCCCCCCk...',
    '...kCGGGgCk...',
    '...kCGGGgCk...',
    '...kssssssk...',
    '....kIIIIk....',
    '....kRRrrk....',
    '....kIIIIk....',
    '....kIIGik....',
    '....kRRrrk....',
    '....kIIIIk....',
    '...kSSkWSSk...',
    '...kSSkWSSk...',
    '...kssssssk...',
    '....kkkkkk....',
  ], PLY_ARCH_LEGEND),
  29: buildAsciiSprite([ // Grand Town Hall (20x20)
    '.........PkBFF......',
    '.........PkBf.......',
    '........kRRRRk......',
    '......kkRRRRrrkk....',
    '....kkRRRRRRRRrrkk..',
    '..kkRRRRRRRRRRrrttkk',
    '.kRRRRRRRRrrrrtttttk',
    'kRRRRrrttttttttttttk',
    '.kIIIIIIIIIIIIIIiik.',
    '.kIIGgIIGgIIGgIIiik.',
    '.kIIGgIIGgIIGgIIiik.',
    '.kIwwwwwwwwwwwwwiik.',
    '.kIIIkSSSSSSkIIIiik.',
    '.kIGIkSwwwwSkIGIiik.',
    '.kIGIkSwkkwSkIGIiik.',
    '.kIIIkSwkkwSkIIIiik.',
    '.kSSSkSwkkwSkSSsssk.',
    '.kssssssssssssssssk.',
    '..kkkkkkkkkkkkkkkk..',
    '....................',
  ], PLY_ARCH_LEGEND),
};

/* V16 Hand-crafted crisp ply2d Oak (20) & Pine (21) with 1px ink outline & layered canopies */
const PLY_TREE_LEGEND = {
  '.': 0xff,
  'k': 0,    // 1px charcoal outline
  'L': 103,  // sunlit emerald crown highlight (NW)
  'l': 101,  // bright mid green
  'G': 99,   // core forest green
  'g': 97,   // shaded lower canopy
  'D': 96,   // deep cool foliage shadow (SE)
  'W': 124,  // warm trunk highlight
  'w': 121,  // shaded trunk
};
const PLY2D_TREES = {
  20: buildAsciiSprite([ // Crisp ply2d Oak (14x18)
    '.....kkkk.....',
    '...kkLLLLkk...',
    '..kLLLLlllGk..',
    '.kLLLLllGGGGk.',
    '.kLLlllGGGGgk.',
    'kLLllGGGGggDDk',
    'kLllGGGGgggDDk',
    'kllGGGGgggDDDk',
    'klGGGGgggDDDDk',
    '.kGGGGgggDDDk.',
    '.kgggDDDDDDDk.',
    '..kkkDDDDkkk..',
    '.....kWwk.....',
    '.....kWwk.....',
    '.....kWwk.....',
    '....kWWwwk....',
    '....kkkkkk....',
    '..............',
  ], PLY_TREE_LEGEND),
  21: buildAsciiSprite([ // Crisp ply2d Layered Pine (13x20)
    '......k......',
    '.....kLk.....',
    '....kLLGk....',
    '....kLlGk....',
    '...kLLgGDk...',
    '..kLLLLggDk..',
    '..kklGGgDkk..',
    '...kLLGGDk...',
    '..kLLllgGDk..',
    '.kLLLggGGDDk.',
    '.kklGGGGDDkk.',
    '..kLLlGGDDk..',
    '.kLLlGGGgDDk.',
    'kLLlGGggDDDDk',
    '.kkGGGGDDDkk.',
    '.....kWwk....',
    '.....kWwk....',
    '.....kWwk....',
    '....kWWwwk...',
    '....kkkkkk...',
  ], PLY_TREE_LEGEND),
};

// V21 True 0-deg Axis-Aligned 3/4 Oblique Voxel Sprites (fixed berry bush 16/17 & stump 18!)
const VOXEL_ISO_SPRITES = {
  16: buildBerryBush(true),   // berryBushRipe
  17: buildBerryBush(false),  // berryBushEmpty
  18: buildTreeStump(),       // treeStump
  20: buildIsoOak(),
  21: buildIsoPine(),
  22: buildIsoRock(0),        // rockMountain
  23: buildIsoRock(1),        // oreDeposit
  24: buildIsoTotem(),        // totem / shrine pedestal
  25: buildIsoCottage(),
  26: buildIsoVilla(false),
  27: buildIsoVilla(true),
  28: buildIsoLighthouse(),
  29: buildIsoTownHall(),
  30: buildIsoTemple(),       // temple / sanctuary
  33: buildIsoCastle(),
  40: buildIsoShip(0),
  41: buildIsoShip(1),
  52: buildIsoWorldTree(0),   // world tree stage 2a
  53: buildIsoWorldTree(1),   // world tree stage 2b
  55: buildIsoHospital(),     // hospital / infirmary
  56: buildIsoLibrary(),      // library / scholar hall
  59: buildIsoDock(),         // dock / shipyard
};

// Repack all sprites with V4 hierarchy updates + V20 3D voxel oblique isometric assets
const finalSpritePixels = [];
for (const s of spriteMeta) {
  let w = s.w, h = s.h, ax = s.anchorX, ay = s.anchorY;
  let pix = spritePixels.slice(s.byteOffset, s.byteOffset + s.byteLength);

  if (s.index in VOXEL_ISO_SPRITES) {
    const vx = VOXEL_ISO_SPRITES[s.index];
    w = vx.w; h = vx.h; ax = Math.floor(w / 2); ay = h - 2;
    pix = vx.pixels.slice();
  } else if (s.index in CHIBI_SPRITES) {
    const ch = CHIBI_SPRITES[s.index];
    w = ch.w; h = ch.h; ax = Math.floor(w / 2); ay = h - 1;
    pix = ch.pixels.slice();
  } else if (s.index in ANIMAL_SPRITES) {
    const an = ANIMAL_SPRITES[s.index];
    w = an.w; h = an.h; ax = Math.floor(w / 2); ay = h - 1;
    pix = an.pixels.slice();
  } else if (s.index in SHIP_SPRITES) {
    const sh = SHIP_SPRITES[s.index];
    w = sh.w; h = sh.h; ax = Math.floor(w / 2); ay = h - 2;
    pix = sh.pixels.slice();
  } else if (s.index === 33) {
    w = CASTLE_SPRITE_33.w; h = CASTLE_SPRITE_33.h; ax = Math.floor(w / 2); ay = h - 2;
    pix = CASTLE_SPRITE_33.pixels.slice();
  } else if (s.index in PLY2D_BUILDINGS) {
    const pb = PLY2D_BUILDINGS[s.index];
    w = pb.w; h = pb.h; ax = Math.floor(w / 2); ay = h - 2;
    pix = pb.pixels.slice();
  } else if (s.index in PLY2D_TREES) {
    const pt = PLY2D_TREES[s.index];
    w = pt.w; h = pt.h; ax = Math.floor(w / 2); ay = h - 1;
    pix = pt.pixels.slice();
  } else if (s.index in TREE_RESIZE) {
    const [dw, dh] = TREE_RESIZE[s.index];
    pix = downsampleSprite(pix, w, h, dw, dh, true);
    w = dw; h = dh; ax = Math.floor(w / 2); ay = h - 1;
  } else if (s.index in BUILDING_RESIZE) {
    const [dw, dh] = BUILDING_RESIZE[s.index];
    pix = downsampleSprite(pix, w, h, dw, dh, false);
    w = dw; h = dh; ax = Math.floor(w / 2); ay = h - 1;
    // Apply directional NW-sun / SE-shadow shading & emissive warm windows
    if (SHADED_SPRITE_IDS.has(s.index)) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          const c = pix[p];
          if (c === 0xff || c >= 0xf0 || c >= 32) continue;
          if (c === 0 || c === 22 || c === 23 || c === 31) continue;
          const nwScore = (1 - x / Math.max(1, w - 1)) * 0.5 + (1 - y / Math.max(1, h - 1)) * 0.5;
          if (nwScore >= 0.68) pix[p] = 32 + c;
          else if (nwScore <= 0.30) pix[p] = 64 + c;
        }
      }
    }
    if (BUILDING_IDS.has(s.index)) {
      for (let i = 0; i < pix.length; i++) {
        if (pix[i] === 22 || pix[i] === 23) pix[i] = 149;
      }
    }
  } else {
    // Preserve directional NW-sun / SE-shadow shading on buildings, World Tree & rocks
    if (SHADED_SPRITE_IDS.has(s.index)) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const p = y * w + x;
          const c = pix[p];
          if (c === 0xff || c >= 0xf0 || c >= 32) continue;
          if (c === 0 || c === 22 || c === 23 || c === 31) continue;
          const nwScore = (1 - x / Math.max(1, w - 1)) * 0.5 + (1 - y / Math.max(1, h - 1)) * 0.5;
          if (nwScore >= 0.68) pix[p] = 32 + c;
          else if (nwScore <= 0.30) pix[p] = 64 + c;
        }
      }
    }
    // Make building warm windows/torches glow brightly at Dusk & Night (emissive 149)
    if (BUILDING_IDS.has(s.index)) {
      for (let i = 0; i < pix.length; i++) {
        if (pix[i] === 22 || pix[i] === 23) pix[i] = 149;
      }
    }
    // Boost white/ivory sails on boats for high readability over deep indigo water
    if (s.index === 40 || s.index === 41) {
      for (let i = 0; i < pix.length; i++) {
        if (pix[i] === 20 || pix[i] === 31) pix[i] = 142;
      }
    }
  }

  s.byteOffset = finalSpritePixels.length;
  s.byteLength = pix.length;
  s.w = w; s.h = h; s.anchorX = ax; s.anchorY = ay;
  for (let i = 0; i < pix.length; i++) finalSpritePixels.push(pix[i] & 0xff);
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
const spriteDataBytes = finalSpritePixels.length;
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
    const c = finalSpritePixels[p];
    if (c >= 0xf0 && c <= 0xf3) { hasDye = 1; break; }
  }
  buf.writeUInt16LE(hasDye, off + 6);
}

// Sprite pixels (8-bit indexed with 0xFF transparent & 0xF0..0xF3 dye mask)
let dyePixelCount = 0;
let alphaPixelCount = 0;
for (let i = 0; i < finalSpritePixels.length; i++) {
  const c = finalSpritePixels[i] & 0xff;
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
