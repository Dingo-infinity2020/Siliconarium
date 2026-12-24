// Phase 1 Bridge: directly invokes official third_party/ply2d core engine
// (createVolume -> drawVolumeInverse -> applyOutlines) with exact ply2d defaults:
//   0-deg axis-aligned 3/4 oblique, squash=0.68, lift=1.0,
//   keyDir=[-0.52, -0.40, 0.75], 4-band cel-shading, creaseDepth=3.5, shadow shift=(0.40, 0.22).
import {
  createVolume,
  createStage,
  makeLight,
  drawVolumeInverse,
  drawProjectedShadow,
  applyOutlines,
  rotZXY,
  MAT_GLASS,
  MAT_SATIN,
} from '../build/phase2b/ply2d_cache/ply2d_core.mjs';

export const PLY2D_SQUASH = 0.68;
export const PLY2D_LIFT = 1.0;
export const PLY2D_KEY_DIR = [-0.52, -0.40, 0.75];
export const PLY2D_SHADOW_SHIFT = [0.40, 0.22];
export const PLY2D_CREASE_DEPTH = 3.5;

// Unique magenta-keyed sentinel RGBs so tribe dye tokens survive cel-shading & quantize cleanly
const DYE_PRI_RGB = [254, 0, 222]; // -> 0xF0
const DYE_HI_RGB  = [254, 80, 240]; // -> 0xF2

const C = {
  STONE_BASE: [80, 90, 106],
  STONE:      [132, 146, 162],
  STONE_HI:   [182, 196, 212],
  PLASTER:    [234, 224, 204],
  WOOD:       [142, 104, 62],
  WOOD_DARK:  [92, 62, 36],
  ROOF:       [216, 76, 64],
  ROOF_DARK:  [152, 46, 44],
  PATINA:     [68, 138, 152],
  GLOW:       [252, 206, 92],
  GLASS:      [132, 198, 228],
  SAIL:       [242, 236, 224],
  LEAF_DARK:  [38, 96, 52],
  LEAF_MID:   [68, 146, 62],
  LEAF_SUN:   [152, 214, 92],
  RED_CROSS:  [222, 54, 48],
  MARBLE:     [222, 218, 212],
  DYE_PRI:    DYE_PRI_RGB,
  DYE_HI:     DYE_HI_RGB,
};

function unpack565Rgb(val) {
  return [
    Math.round(((val >> 11) & 31) * 255 / 31),
    Math.round(((val >> 5) & 63) * 255 / 63),
    Math.round((val & 31) * 255 / 31),
  ];
}

function quantizeToPalette(r, g, b, palRgb) {
  // Detect tribe dye sentinel first (high R, very low G, high B)
  if (r > 165 && g < 110 && b > 140) {
    return (g > 42) ? 0xf2 : 0xf0;
  }
  let best = 0;
  let bestD = 1e9;
  // Search core 0..175 (skip reserved 0xF0..0xFF & dusk/night slots)
  for (let i = 0; i < 176; i++) {
    const pr = palRgb[i * 3];
    const pg = palRgb[i * 3 + 1];
    const pb = palRgb[i * 3 + 2];
    const dr = r - pr, dg = g - pg, db = b - pb;
    const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function renderVolumeToSprite(volBuilder, w, h, palRgb, { yaw = 0, shadow = false, oyOffset = 0 } = {}) {
  const vol = volBuilder.build({ normals: true });
  const stage = createStage(w, h);
  stage.clearFull(0);
  const M = rotZXY(yaw, 0, 0);
  const bx = -vol.pivot[0];
  const by = -vol.pivot[1];
  const bz = -vol.pivot[2];
  const ox = w * 0.5;
  const oy = h - 3 + oyOffset;
  const light = makeLight(PLY2D_KEY_DIR, PLY2D_SQUASH, { ambient: 1.0, emissiveBoost: 1.12 });
  const inst = { vol, M, bx, by, bz, partId: 1 };
  if (shadow) {
    drawProjectedShadow(stage, [inst], {
      originX: ox,
      originY: oy,
      squash: PLY2D_SQUASH,
      shiftX: PLY2D_SHADOW_SHIFT[0],
      shiftY: PLY2D_SHADOW_SHIFT[1],
      nearCol: (255 << 24) | (32 << 16) | (24 << 8) | 18,
      farCol:  (255 << 24) | (46 << 16) | (36 << 8) | 28,
    });
  }
  drawVolumeInverse(stage, vol, inst, {
    originX: ox,
    originY: oy,
    squash: PLY2D_SQUASH,
    lift: PLY2D_LIFT,
    light,
  });
  applyOutlines(stage, {
    outlineCol: (255 << 24) | (26 << 16) | (16 << 8) | 18,
    creaseCol:  (255 << 24) | (44 << 16) | (32 << 8) | 30,
    creaseDepth: PLY2D_CREASE_DEPTH,
  });
  // Crop tight non-empty bbox while keeping max dimensions bounded
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if ((stage.buf32[y * w + x] >>> 24) !== 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return { w: 1, h: 1, pixels: [0xff] };
  const cw = maxX - minX + 1;
  const ch = maxY - minY + 1;
  const pixels = new Array(cw * ch).fill(0xff);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const col = stage.buf32[(minY + y) * w + (minX + x)];
      if ((col >>> 24) === 0) continue;
      const r = col & 255;
      const g = (col >>> 8) & 255;
      const b = (col >>> 16) & 255;
      pixels[y * cw + x] = quantizeToPalette(r, g, b, palRgb);
    }
  }
  return { w: cw, h: ch, pixels };
}

function makeTotem() {
  const v = createVolume(9, 9, 13);
  v.fillBox(2, 2, 0, 6, 6, 1, C.STONE_BASE);
  v.fillBox(3, 3, 2, 5, 5, 2, C.STONE);
  v.fillBox(4, 4, 3, 4, 4, 10, C.WOOD_DARK);
  v.fillBox(2, 4, 7, 6, 4, 7, C.WOOD);
  v.fillBox(4, 5, 5, 4, 5, 5, C.GLOW, 0, 1);
  v.fillBox(3, 4, 10, 5, 4, 11, C.DYE_PRI);
  v.fillBox(4, 4, 12, 4, 4, 12, C.DYE_HI);
  return v;
}

function makeCottage() {
  const v = createVolume(11, 10, 12);
  v.fillBox(1, 1, 0, 9, 8, 1, C.STONE_BASE);
  v.fillBox(1, 1, 2, 9, 8, 5, C.PLASTER);
  v.fillBox(4, 8, 2, 5, 8, 4, C.WOOD_DARK);
  v.fillBox(2, 8, 3, 2, 8, 4, C.GLOW, 0, 1);
  v.fillBox(7, 8, 3, 7, 8, 4, C.GLOW, 0, 1);
  // Gable terracotta roof
  for (let i = 0; i < 4; i++) {
    v.fillBox(0 + i, 0, 6 + i, 10 - i, 9, 6 + i, i === 0 ? C.ROOF_DARK : C.ROOF);
  }
  v.fillBox(8, 2, 7, 8, 3, 11, C.STONE); // chimney
  return v;
}

function makeVilla(puff = false) {
  const v = createVolume(14, 12, 14);
  v.fillBox(1, 1, 0, 12, 10, 1, C.STONE_BASE);
  v.fillBox(1, 1, 2, 12, 10, 7, C.PLASTER);
  v.fillBox(1, 1, 4, 12, 10, 4, C.WOOD);
  v.fillBox(6, 10, 2, 7, 10, 4, C.WOOD_DARK);
  for (const x of [3, 9, 10]) {
    v.fillBox(x, 10, 3, x, 10, 4, C.GLOW, 0, 1);
    v.fillBox(x, 10, 6, x, 10, 6, C.GLOW, 0, 1);
  }
  for (let i = 0; i < 4; i++) {
    v.fillBox(0, 0 + i, 8 + i, 13, 11 - i, 8 + i, i === 0 ? C.ROOF_DARK : C.ROOF);
  }
  v.fillBox(10, 3, 9, 11, 4, 12, C.STONE);
  if (puff) v.fillBox(10, 3, 13, 11, 3, 13, C.SAIL);
  return v;
}

function makeLighthouse() {
  const v = createVolume(11, 11, 20);
  v.fillBox(2, 2, 0, 8, 8, 2, C.STONE_BASE);
  v.fillBox(3, 3, 3, 7, 7, 6, C.PLASTER);
  v.fillBox(3, 3, 7, 7, 7, 9, C.ROOF);
  v.fillBox(3, 3, 10, 7, 7, 12, C.PLASTER);
  v.fillBox(2, 2, 13, 8, 8, 13, C.STONE_HI);
  v.fillBox(4, 4, 14, 6, 6, 16, C.GLOW, MAT_GLASS, 1);
  v.fillBox(3, 3, 17, 7, 7, 18, C.PATINA, MAT_SATIN);
  v.fillBox(5, 5, 19, 5, 5, 19, C.ROOF);
  return v;
}

function makeTownHall() {
  const v = createVolume(16, 12, 16);
  v.fillBox(0, 1, 0, 15, 10, 1, C.STONE_BASE);
  v.fillBox(1, 2, 2, 14, 9, 7, C.PLASTER);
  v.fillBox(1, 2, 4, 14, 9, 4, C.WOOD);
  for (const x of [3, 6, 9, 12]) {
    v.fillBox(x, 9, 3, x, 9, 3, C.GLOW, 0, 1);
    v.fillBox(x, 9, 6, x, 9, 6, C.GLOW, 0, 1);
  }
  v.fillBox(7, 9, 2, 8, 10, 4, C.WOOD_DARK);
  for (let i = 0; i < 4; i++) {
    v.fillBox(0 + i, 1 + i, 8 + i, 15 - i, 10 - i, 8 + i, i === 0 ? C.ROOF_DARK : C.ROOF);
  }
  v.fillBox(7, 5, 12, 7, 5, 15, C.WOOD_DARK);
  v.fillBox(8, 5, 14, 10, 5, 15, C.DYE_PRI);
  v.fillBox(9, 5, 15, 10, 5, 15, C.DYE_HI);
  return v;
}

function makeTemple() {
  const v = createVolume(13, 13, 16);
  v.fillBox(1, 1, 0, 11, 11, 1, C.STONE_BASE);
  v.fillBox(2, 2, 2, 10, 10, 3, C.MARBLE);
  v.fillBox(3, 3, 4, 9, 9, 9, C.PLASTER);
  v.fillBox(5, 9, 4, 7, 9, 7, C.GLOW, 0, 1);
  v.fillBox(3, 6, 6, 3, 6, 7, C.GLOW, 0, 1);
  v.fillBox(9, 6, 6, 9, 6, 7, C.GLOW, 0, 1);
  v.fillBox(3, 3, 10, 9, 9, 11, C.PATINA, MAT_SATIN);
  v.fillBox(4, 4, 12, 8, 8, 13, C.PATINA, MAT_SATIN);
  v.fillBox(5, 5, 14, 7, 7, 14, C.STONE_HI);
  v.fillBox(6, 6, 15, 6, 6, 15, C.GLOW, 0, 1);
  return v;
}

function makeCastle() {
  const v = createVolume(20, 18, 22);
  // Base plinth + curtain walls
  v.fillBox(1, 1, 0, 18, 16, 1, C.STONE_BASE);
  v.fillBox(2, 2, 2, 17, 15, 8, C.STONE);
  v.fillBox(4, 4, 5, 15, 13, 8, C.STONE_BASE); // courtyard recess
  // Arched gate
  v.fillBox(8, 15, 2, 11, 15, 6, C.WOOD_DARK);
  v.fillBox(7, 15, 5, 7, 15, 5, C.GLOW, 0, 1);
  v.fillBox(12, 15, 5, 12, 15, 5, C.GLOW, 0, 1);
  // 4 corner towers + crenellations + terracotta caps
  for (const [tx, ty] of [[1, 1], [15, 1], [1, 13], [15, 13]]) {
    v.fillBox(tx, ty, 2, tx + 3, ty + 3, 12, C.STONE);
    v.fillBox(tx, ty, 13, tx + 3, ty + 3, 13, C.STONE_HI);
    v.fillBox(tx + 1, ty + 1, 14, tx + 2, ty + 2, 15, C.ROOF);
  }
  // Central keep + waving tribe banner
  v.fillBox(7, 6, 2, 12, 11, 15, C.STONE);
  v.fillBox(7, 6, 16, 12, 11, 17, C.ROOF_DARK);
  v.fillBox(9, 11, 11, 10, 11, 12, C.GLOW, 0, 1);
  v.fillBox(9, 8, 18, 9, 8, 21, C.WOOD_DARK);
  v.fillBox(10, 8, 19, 12, 8, 21, C.DYE_PRI);
  v.fillBox(11, 8, 20, 12, 8, 21, C.DYE_HI);
  return v;
}

function makeArena(frame = 0) {
  const v = createVolume(18, 14, 10);
  v.fillBox(1, 1, 0, 16, 12, 1, C.STONE_BASE);
  v.fillBox(1, 1, 2, 16, 12, 6, C.MARBLE);
  v.fillBox(4, 3, 3, 13, 10, 6, C.WOOD); // recessed sand pit
  v.fillBox(2, 1, 7, 15, 12, 7, C.STONE_HI);
  v.fillBox(2, 1, 8, 3, 1, 9, frame ? C.DYE_HI : C.DYE_PRI);
  v.fillBox(14, 1, 8, 15, 1, 9, frame ? C.DYE_PRI : C.DYE_HI);
  return v;
}

function makeTheater(frame = 0) {
  const v = createVolume(16, 13, 12);
  v.fillBox(1, 1, 0, 14, 11, 1, C.STONE_BASE);
  v.fillBox(1, 1, 2, 14, 11, 6, C.PLASTER);
  v.fillBox(5, 11, 2, 10, 11, 5, frame ? C.GLOW : C.ROOF, 0, frame ? 1 : 0);
  v.fillBox(2, 1, 7, 13, 11, 9, C.ROOF_DARK);
  v.fillBox(4, 2, 10, 11, 10, 11, C.ROOF);
  return v;
}

function makeHospital() {
  const v = createVolume(13, 11, 12);
  v.fillBox(1, 1, 0, 11, 9, 1, C.STONE_BASE);
  v.fillBox(1, 1, 2, 11, 9, 6, C.PLASTER);
  v.fillBox(5, 9, 2, 7, 9, 4, C.WOOD_DARK);
  v.fillBox(3, 9, 3, 3, 9, 4, C.GLOW, 0, 1);
  v.fillBox(9, 9, 3, 9, 9, 4, C.GLOW, 0, 1);
  v.fillBox(0, 1, 7, 12, 9, 8, C.ROOF_DARK);
  v.fillBox(2, 2, 9, 10, 8, 9, C.ROOF);
  // Crisp red-cross roof emblem
  v.fillBox(4, 5, 10, 8, 5, 10, C.RED_CROSS);
  v.fillBox(6, 3, 10, 6, 7, 10, C.RED_CROSS);
  return v;
}

function makeLibrary() {
  const v = createVolume(14, 11, 14);
  v.fillBox(1, 1, 0, 12, 9, 1, C.STONE_BASE);
  v.fillBox(1, 1, 2, 12, 9, 7, C.PLASTER);
  v.fillBox(1, 1, 4, 12, 9, 4, C.WOOD);
  for (const x of [3, 6, 10]) {
    v.fillBox(x, 9, 3, x, 9, 3, C.GLOW, 0, 1);
    v.fillBox(x, 9, 5, x, 9, 6, C.GLOW, 0, 1);
  }
  v.fillBox(0, 1, 8, 13, 9, 9, C.PATINA, MAT_SATIN);
  v.fillBox(2, 2, 10, 11, 8, 11, C.PATINA, MAT_SATIN);
  v.fillBox(4, 4, 12, 9, 6, 12, C.STONE_HI);
  v.fillBox(6, 5, 13, 7, 5, 13, C.DYE_HI);
  return v;
}

function makeDock() {
  const v = createVolume(14, 10, 7);
  for (const x of [1, 6, 12]) {
    for (const y of [1, 8]) v.fillBox(x, y, 0, x, y, 2, C.WOOD_DARK);
  }
  v.fillBox(0, 1, 3, 13, 8, 3, C.WOOD);
  v.fillBox(2, 2, 4, 4, 4, 5, C.PLASTER); // cargo crate
  v.fillBox(10, 6, 4, 10, 6, 6, C.DYE_PRI);
  v.fillBox(10, 6, 6, 11, 6, 6, C.DYE_HI);
  v.fillBox(6, 1, 4, 6, 1, 4, C.GLOW, 0, 1); // pier lantern
  return v;
}

function makeShip(frame = 0) {
  const v = createVolume(14, 8, 12);
  v.fillBox(1, 2, 0, 12, 5, 1, C.WOOD_DARK);
  v.fillBox(0, 1, 2, 13, 6, 3, C.SAIL);
  v.fillBox(1, 1, 3, 12, 6, 3, C.WOOD);
  v.fillBox(6, 3, 4, 6, 4, 10, C.WOOD_DARK); // main mast
  v.fillBox(4, 1, 5, 8, 2 + frame, 9, C.SAIL); // billowing sail
  v.fillBox(7, 3, 10, 9, 3, 11, C.DYE_PRI);
  v.fillBox(8, 3, 11, 9, 3, 11, C.DYE_HI);
  return v;
}

function makeWorldTree(frame = 0) {
  const v = createVolume(22, 20, 24);
  v.fillBox(7, 7, 0, 14, 12, 2, C.WOOD_DARK);
  v.fillBox(8, 8, 3, 13, 11, 9, C.WOOD);
  v.fillBox(4, 4, 10, 17, 15, 14, C.LEAF_DARK);
  v.fillBox(3, 5, 13, 18, 14, 17, C.LEAF_MID);
  v.fillBox(6, 4, 17, 15, 13, 21, C.LEAF_SUN);
  v.fillBox(frame ? 5 : 6, 14, 14, frame ? 6 : 7, 14, 14, C.GLOW, 0, 1);
  v.fillBox(frame ? 14 : 15, 13, 15, frame ? 14 : 15, 13, 15, C.GLOW, 0, 1);
  v.fillBox(10, 6, 22, 11, 7, 22, C.GLOW, 0, 1);
  return v;
}

export function buildPly2dSprites(palette256) {
  const palRgb = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const [r, g, b] = unpack565Rgb(palette256[i] || 0);
    palRgb[i * 3] = r;
    palRgb[i * 3 + 1] = g;
    palRgb[i * 3 + 2] = b;
  }
  return {
    24: renderVolumeToSprite(makeTotem(),        18, 22, palRgb, { shadow: false }),
    25: renderVolumeToSprite(makeCottage(),      20, 20, palRgb, { shadow: false }),
    26: renderVolumeToSprite(makeVilla(false),   22, 22, palRgb, { shadow: false }),
    27: renderVolumeToSprite(makeVilla(true),    22, 22, palRgb, { shadow: false }),
    28: renderVolumeToSprite(makeLighthouse(),   20, 26, palRgb, { shadow: false }),
    29: renderVolumeToSprite(makeTownHall(),     24, 24, palRgb, { shadow: false }),
    30: renderVolumeToSprite(makeTemple(),       22, 24, palRgb, { shadow: false }),
    33: renderVolumeToSprite(makeCastle(),       32, 32, palRgb, { shadow: false }),
    34: renderVolumeToSprite(makeArena(0),       26, 22, palRgb, { shadow: false }),
    35: renderVolumeToSprite(makeArena(1),       26, 22, palRgb, { shadow: false }),
    36: renderVolumeToSprite(makeTheater(0),     24, 22, palRgb, { shadow: false }),
    37: renderVolumeToSprite(makeTheater(1),     24, 22, palRgb, { shadow: false }),
    40: renderVolumeToSprite(makeShip(0),        20, 18, palRgb, { shadow: false }),
    41: renderVolumeToSprite(makeShip(1),        20, 18, palRgb, { shadow: false }),
    52: renderVolumeToSprite(makeWorldTree(0),   30, 32, palRgb, { shadow: false }),
    53: renderVolumeToSprite(makeWorldTree(1),   30, 32, palRgb, { shadow: false }),
    55: renderVolumeToSprite(makeHospital(),     22, 22, palRgb, { shadow: false }),
    56: renderVolumeToSprite(makeLibrary(),      22, 24, palRgb, { shadow: false }),
    59: renderVolumeToSprite(makeDock(),         22, 18, palRgb, { shadow: false }),
  };
}
