/**
 * Hand-crafted multi-size 2.5D pixel-art ROM for Xilinx Artix-7 XC7A35T OAM PPU.
 * - Base ground terrain remains 8x8 tiles (compact 160x90 tilemap BRAM).
 * - Foreground props, trees, buildings, ships, humans & wildlife use proportionally scaled
 *   2.5D OAM sprites (5x5 dogs, 6x8 villagers, 7x7 deer, 10x14–15 trees/towers, 12x12 houses/boats,
 *   14x15 stone halls) anchored at foot-center and rendered with true Y-depth painter sorting.
 * - Strictly 32-color indexed palette (CLUT 0..31) — zero blur, zero alpha blending.
 */

export const TRANSPARENT = 255;
export const DYE_PRIMARY = 240;
export const DYE_SHADOW = 241;
export const DYE_HIGHLIGHT = 242;
export const DYE_TOOL = 243;

export interface Sprite25D {
  readonly w: number;
  readonly h: number;
  readonly anchorX: number; // local X pixel aligned with entity/tile center
  readonly anchorY: number; // local Y pixel aligned with entity/tile ground foot
  readonly pixels: Uint8Array;
}

const CHAR_MAP: Record<string, number> = {
  '.': TRANSPARENT,
  '0': 0,  // ink_shadow
  '1': 1,  // deep_water
  '2': 2,  // mid_water
  '3': 3,  // shallow_water
  '4': 4,  // water_foam
  '5': 5,  // sand_light
  '6': 6,  // sand_mid
  '7': 7,  // dirt_road / warm timber
  '8': 8,  // wood_mid
  '9': 9,  // wood_dark
  'a': 10, // grass_base
  'b': 11, // grass_light
  'c': 12, // grass_deep
  'd': 13, // forest_dark
  'e': 14, // canopy_sun
  'f': 15, // fertile_soil
  'g': 16, // farm_furrow
  'h': 17, // rock_base
  'i': 18, // rock_light
  'j': 19, // rock_dark
  'k': 20, // cream_light
  'l': 21, // skin_wheat
  'm': 22, // amber_main
  'n': 23, // amber_dark
  'o': 24, // crimson_main
  'p': 25, // crimson_dark
  'q': 26, // flame_orange
  'r': 27, // blue_main
  's': 28, // blue_dark
  't': 29, // blue_light
  'u': 30, // magenta_berry
  'w': 31, // pure_white
  'P': DYE_PRIMARY,
  'S': DYE_SHADOW,
  'H': DYE_HIGHLIGHT,
  'T': DYE_TOOL,
};

function parseTile8x8(rows: readonly string[]): Uint8Array {
  const out = new Uint8Array(64);
  if (rows.length !== 8) {
    throw new Error(`Tile8x8 must have 8 rows, got ${rows.length}`);
  }
  for (let y = 0; y < 8; y++) {
    const row = rows[y];
    if (row.length !== 8) {
      throw new Error(`Tile8x8 row ${y} must have 8 cols, got ${row.length}`);
    }
    for (let x = 0; x < 8; x++) {
      const val = CHAR_MAP[row[x]];
      if (val === undefined) {
        throw new Error(`Unknown pixel token '${row[x]}'`);
      }
      out[y * 8 + x] = val;
    }
  }
  return out;
}

function parseSprite(
  w: number,
  h: number,
  anchorX: number,
  anchorY: number,
  rows: readonly string[]
): Sprite25D {
  if (rows.length !== h) {
    throw new Error(`Sprite expected ${h} rows, got ${rows.length}`);
  }
  const pixels = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = rows[y];
    if (row.length !== w) {
      throw new Error(`Sprite row ${y} expected ${w} cols, got ${row.length}`);
    }
    for (let x = 0; x < w; x++) {
      const val = CHAR_MAP[row[x]];
      if (val === undefined) {
        throw new Error(`Unknown sprite pixel token '${row[x]}'`);
      }
      pixels[y * w + x] = val;
    }
  }
  return { w, h, anchorX, anchorY, pixels };
}

// ===========================================================================
// 1. Ground Terrain & Flat Overlay 8x8 Tiles (Background Layer)
// ===========================================================================
export const TILES_8X8 = {
  deepWater0: parseTile8x8([
    '11111111',
    '12211111',
    '11111111',
    '11111111',
    '11112211',
    '11111111',
    '11211111',
    '11111111',
  ]),
  deepWater1: parseTile8x8([
    '11111111',
    '11122111',
    '11111111',
    '11111111',
    '11111122',
    '11111111',
    '11112111',
    '11111111',
  ]),
  shallowWater0: parseTile8x8([
    '33333333',
    '34433333',
    '33333333',
    '33333333',
    '33334433',
    '33333333',
    '33233333',
    '33333333',
  ]),
  shallowWater1: parseTile8x8([
    '33333333',
    '33344333',
    '33333333',
    '33333333',
    '33333344',
    '33333333',
    '33332333',
    '33333333',
  ]),
  sand0: parseTile8x8([
    '55555555',
    '55655555',
    '55555555',
    '55555655',
    '55555555',
    '56555555',
    '55555565',
    '55555555',
  ]),
  sand1: parseTile8x8([
    '55555555',
    '55556555',
    '55555555',
    '55k55555',
    '55555555',
    '55555655',
    '55655555',
    '55555555',
  ]),
  grassPlain: parseTile8x8([
    'aaaaaaaa',
    'aabaaaaa',
    'aaaaaaaa',
    'aaaaacaa',
    'aaaaaaaa',
    'aacaaaaa',
    'aaaaabaa',
    'aaaaaaaa',
  ]),
  grassTuft: parseTile8x8([
    'aaaaaaaa',
    'aababaaa',
    'aaacaaaa',
    'aaaaaaaa',
    'aaaaabaa',
    'aaaaabca',
    'aaaaaaaa',
    'aaacaaaa',
  ]),
  grassFlowerCream: parseTile8x8([
    'aaaaaaaa',
    'aabaaaaa',
    'aakaaaaa',
    'aaacaaaa',
    'aaaaaaaa',
    'aaaaakaa',
    'aaaaabaa',
    'aaaaaaaa',
  ]),
  grassFlowerWild: parseTile8x8([
    'aaaaaaaa',
    'aaaaaaaa',
    'aaamkaaa',
    'aaacaaaa',
    'aaaaaaaa',
    'aaaaauaa',
    'aaaaacaa',
    'aaaaaaaa',
  ]),
  fertile0: parseTile8x8([
    'ffffffff',
    'ffgfffff',
    'ffffffff',
    'fffffgff',
    'ffffffff',
    'fffgffff',
    'ffffffgf',
    'ffffffff',
  ]),
  fertile1: parseTile8x8([
    'ffffffff',
    'ffffgfff',
    'ffffffff',
    'ff7fffff',
    'ffffffff',
    'fffffgff',
    'ffgfffff',
    'ffffffff',
  ]),
  rockGround: parseTile8x8([
    'hhhhhhhh',
    'hihhhhjh',
    'hhhhhhhh',
    'hhjhhhih',
    'hhhhhhhh',
    'hihhhjhh',
    'jjjjjjjj',
    '00000000',
  ]),
  roadCenter: parseTile8x8([
    '........',
    '..6776..',
    '.677676.',
    '.776777.',
    '.767767.',
    '.677676.',
    '..6778..',
    '........',
  ]),
  farmStage0: parseTile8x8([
    '87777778',
    'gggggggg',
    'ffffffff',
    'gggggggg',
    'ffffffff',
    'gggggggg',
    'ffffffff',
    '99999999',
  ]),
  farmStage1: parseTile8x8([
    '87777778',
    'gbggbggb',
    'gfeffefg',
    'gbggbggb',
    'gfeffefg',
    'gbggbggb',
    'ffffffff',
    '99999999',
  ]),
  farmStage2: parseTile8x8([
    '87777778',
    'gmmgmmgm',
    'glnglngl',
    'gmmgmmgm',
    'glnglngl',
    'gmmgmmgm',
    'fnnfnnfn',
    '99999999',
  ]),
  bridge: parseTile8x8([
    '98888889',
    '76777767',
    '88888888',
    '76777767',
    '88888888',
    '76777767',
    '98888889',
    '0......0',
  ]),
  moat0: parseTile8x8([
    'jjhhhhjj',
    'h223322h',
    'h244322h',
    'h222232h',
    'h223442h',
    'h222222h',
    'h122221h',
    'jjjjjjjj',
  ]),
  moat1: parseTile8x8([
    'jjhhhhjj',
    'h222332h',
    'h223442h',
    'h222222h',
    'h244322h',
    'h223222h',
    'h122221h',
    'jjjjjjjj',
  ]),
} as const;

export type TileKey = keyof typeof TILES_8X8;

// ===========================================================================
// 2. Proportionally Scaled Multi-Size 2.5D OAM Sprites (Y-Sorted Foreground)
// ===========================================================================
export const SPRITES_25D = {
  // ---- HUMANS (6x8 px: agile, crisp silhouettes, ~1/2 height of trees & houses!) ----
  // Gatherer (woodcutter / forager with satchel & hand-axe)
  npcGatherer0: parseSprite(6, 8, 3, 7, [
    '..00..',
    '.0ll0.',
    '.0PP0.',
    'T0PS0.',
    '.0PP0.',
    '.00.0.',
    '.0..0.',
    '.0000.',
  ]),
  npcGatherer1: parseSprite(6, 8, 3, 7, [
    '..00..',
    '.0ll0.',
    '.0PP0.',
    '.0PS0T',
    '.0PP0.',
    '..00..',
    '.0..0.',
    '.0000.',
  ]),

  // Builder (artisan with headband & iron mallet)
  npcBuilder0: parseSprite(6, 8, 3, 7, [
    '.0HH0.',
    '.0ll0.',
    '.0PP0T',
    '.0PS0.',
    '.0PP0.',
    '.00.0.',
    '.0..0.',
    '.0000.',
  ]),
  npcBuilder1: parseSprite(6, 8, 3, 7, [
    '.0HH0.',
    '.0ll0.',
    '.0PP0.',
    '.0PS0T',
    '.0PP0.',
    '..00..',
    '.0..0.',
    '.0000.',
  ]),

  // Explorer (scout with brimmed cap, cloak & trail staff)
  npcExplorer0: parseSprite(6, 8, 3, 7, [
    '.0HH0.',
    '.0ll0.',
    '70PP0.',
    '70HS0.',
    '70PP0.',
    '.00.0.',
    '.0..0.',
    '.0000.',
  ]),
  npcExplorer1: parseSprite(6, 8, 3, 7, [
    '.0HH0.',
    '.0ll0.',
    '70PP0.',
    '70HS0.',
    '.0PP0.',
    '..00..',
    '.0..0.',
    '.0000.',
  ]),

  // Guard (soldier with crested helm, buckler & spear)
  npcGuard0: parseSprite(6, 8, 3, 7, [
    '..H0.w',
    '.0il0i',
    '0HPS07',
    '0PPS07',
    '.0PP07',
    '.00.0.',
    '.0..0.',
    '.0000.',
  ]),
  npcGuard1: parseSprite(6, 8, 3, 7, [
    '..H0.w',
    '.0il0i',
    '0HPS07',
    '0PPS07',
    '.0PP0.',
    '..00.7',
    '.0..0.',
    '.0000.',
  ]),

  // ---- COMPANION DOGS (5x5 px: ~55% of human height, compact loyal hound!) ----
  dog0: parseSprite(5, 5, 2, 4, [
    '..07.',
    '70P70',
    '.777.',
    '.7.7.',
    '.000.',
  ]),
  dog1: parseSprite(5, 5, 2, 4, [
    '.707.',
    '.0P70',
    '7777.',
    '.0.0.',
    '.000.',
  ]),

  // ---- WILD DEER (7x7 px: graceful fawn with antlers, slightly taller than dogs) ----
  deer0: parseSprite(7, 7, 3, 6, [
    '...8.8.',
    '....7..',
    '.77776.',
    '77kkk7.',
    '.7..7..',
    '.8..8..',
    '.00000.',
  ]),
  deer1: parseSprite(7, 7, 3, 6, [
    '...8.8.',
    '....7..',
    '.77776.',
    '77kkk7.',
    '..77...',
    '.8...8.',
    '.00000.',
  ]),

  // ---- WILD WOLF (7x6 px: sleek prowling grey predator with amber eye) ----
  wolf0: parseSprite(7, 6, 3, 5, [
    '....j0.',
    'i.hjjm0',
    '.ihhhh.',
    '.jhjjh.',
    '.j...j.',
    '.00000.',
  ]),
  wolf1: parseSprite(7, 6, 3, 5, [
    '....j0.',
    '.ihjjm0',
    'iihhhh.',
    '.jhjjh.',
    '..j.j..',
    '.00000.',
  ]),

  // ---- COASTAL FISH SHOAL (5x4 px: delicate shimmering school) ----
  fish0: parseSprite(5, 4, 2, 2, [
    '..4..',
    '4w44.',
    '..4..',
    '.....',
  ]),
  fish1: parseSprite(5, 4, 2, 2, [
    '.....',
    '.4w4.',
    '...44',
    '.....',
  ]),

  // ---- LOW NATURE: BERRY BUSH (8x8 px), STUMP (8x7 px), SAPLING (8x10 px) ----
  berryBushRipe: parseSprite(8, 8, 4, 7, [
    '........',
    '..dced..',
    '.dcoocd.',
    'dccoducd',
    'ddocddod',
    '.dddddd.',
    '..0000..',
    '........',
  ]),
  berryBushEmpty: parseSprite(8, 8, 4, 7, [
    '........',
    '..dccd..',
    '.dcbbcd.',
    'dcccdccd',
    'dddddddd',
    '.dddddd.',
    '..0000..',
    '........',
  ]),
  treeStump: parseSprite(8, 7, 4, 6, [
    '........',
    '........',
    '..6776..',
    '.876678.',
    '.988889.',
    '.099990.',
    '..0000..',
  ]),
  treeSapling: parseSprite(8, 10, 4, 9, [
    '...ee...',
    '..ebbe..',
    '.ebaabe.',
    '..accb..',
    '...cc...',
    '...89...',
    '...89...',
    '...89...',
    '..0000..',
    '........',
  ]),

  // ---- TOWERING TREES (Oak 10x14 px, Pine 10x15 px: ~2x human height!) ----
  treeOak: parseSprite(10, 14, 5, 13, [
    '...eeee...',
    '..ebbbbe..',
    '.ebaaaabe.',
    'ebaabaaacd',
    'eaabaaaccd',
    'caaaaacccd',
    'ccaaacccdd',
    '.ccccccdd.',
    '..dddddd..',
    '...9889...',
    '....89....',
    '....89....',
    '...0890...',
    '..000000..',
  ]),
  treePine: parseSprite(10, 15, 5, 14, [
    '....ee....',
    '...ebbe...',
    '...baac...',
    '..ebaacc..',
    '..baaccd..',
    '.ebaaccdd.',
    '.baacccdd.',
    'ebaaccccdd',
    'ccaccccddd',
    '.ccccccdd.',
    '..dddddd..',
    '....89....',
    '....89....',
    '...0890...',
    '..000000..',
  ]),

  // ---- 2.5D ROCK MOUNTAIN (10x12 px) & ORE VEIN (9x10 px) ----
  rockMountain: parseSprite(10, 12, 5, 11, [
    '....wi....',
    '...wiih...',
    '...iihh...',
    '..iihhhj..',
    '..ihhhjj..',
    '.ihhhhhjj.',
    '.ihhhhjjj.',
    'ihhhhhhjjj',
    'hhhhhhjjjj',
    'hhjjjjjjjj',
    '0jjjjjjjj0',
    '.00000000.',
  ]),
  oreDeposit: parseSprite(9, 10, 4, 9, [
    '....i....',
    '...iih...',
    '..ihmnh..',
    '.ihmmnhj.',
    '.ihhnhjj.',
    'ihmnhhjjj',
    'hhnnjjjjj',
    'hjjjjjjjj',
    '0jjjjjjj0',
    '.0000000.',
  ]),

  // ---- FORTIFICATIONS & WATERFRONT: PALISADE (8x10 px), DOCK (10x9 px) ----
  palisade: parseSprite(8, 10, 4, 9, [
    '.7.7.7.7',
    '.8.8.8.8',
    '07878780',
    '0PPPPPP0',
    '08787870',
    '07878780',
    '09898980',
    '08989890',
    '09999990',
    '00000000',
  ]),
  dock: parseSprite(10, 9, 5, 8, [
    '.H........',
    '.PP.......',
    '.8........',
    '9877777789',
    '8767777678',
    '9888888889',
    '8767777678',
    '9989999899',
    '0.0....0.0',
  ]),

  // ---- SETTLEMENT CENTERPIECE: TOTEM & HEARTH FIRE (10x14 px) ----
  totem0: parseSprite(10, 14, 5, 13, [
    '....0.....',
    '....0HH...',
    '....0PPPH.',
    '....0PPP..',
    '....0SS...',
    '....8.....',
    '....8.....',
    '...787....',
    '....m.....',
    '...qmq....',
    '..omwmo...',
    '.h0oqo0h..',
    '..hh0hh...',
    '..000000..',
  ]),
  totem1: parseSprite(10, 14, 5, 13, [
    '....0.....',
    '....0HHH..',
    '....0PPPP.',
    '....0PSS..',
    '....0.....',
    '....8.....',
    '....8.....',
    '...787....',
    '...q.m....',
    '...mwm....',
    '..oqmqo...',
    '.h0oqm0h..',
    '..hh0hh...',
    '..000000..',
  ]),

  // ---- HOUSES (12x12 px: ~1.6x taller & 2x wider than villagers!) ----
  house: parseSprite(12, 12, 6, 11, [
    '.....00.....',
    '....0HH0....',
    '...0HPPH0...',
    '..0HPPPP0...',
    '.0HPPPPPP0..',
    '0HPPPPSPPP0.',
    '0SSSSSSSSSS0',
    '.0777777770.',
    '.07m7007870.',
    '.0777007870.',
    '.0888008980.',
    '.0000000000.',
  ]),

  // ---- STONE CITADEL HALL (14x15 px: grand capital landmark!) ----
  hall: parseSprite(14, 15, 7, 14, [
    '......H.......',
    '......P.......',
    '.....0H0......',
    '....0HHH0.....',
    '...0HPPPH0....',
    '..0HPPPPPH0...',
    '.0HPPPPPPPP0..',
    '0HPPPPSSPPPP0.',
    '0SSSSSSSSSSSS0',
    '.0iihh00hhii0.',
    '.0ihm0000mhi0.',
    '.0ihh0000hhi0.',
    '.0jhh0000hhj0.',
    '.0jjjj00jjjj0.',
    '.000000000000.',
  ]),

  // ---- BORDER WATCHTOWER (10x15 px: towering lookout!) ----
  tower: parseSprite(10, 15, 5, 14, [
    '....0HH...',
    '....0PPP..',
    '....0.....',
    '.0.000.0..',
    '.0PPPPP0..',
    '.0SSSSS0..',
    '..07870...',
    '..07070...',
    '..08780...',
    '..0ihh0...',
    '..0h0h0...',
    '..0hhj0...',
    '.0ihhhj0..',
    '.0jjjjj0..',
    '.0000000..',
  ]),

  // ---- CHILD VILLAGER (5x6 px: visibly smaller youth growing up in village) ----
  npcChild0: parseSprite(5, 6, 2, 5, [
    '.000.',
    '.0l0.',
    '.0P0.',
    '.0S0.',
    '.0.0.',
    '.000.',
  ]),
  npcChild1: parseSprite(5, 6, 2, 5, [
    '.000.',
    '.0l0.',
    '.0P0.',
    '.0S0.',
    '..0..',
    '.000.',
  ]),

  // ---- GRAND STONE CITADEL CASTLE (22x20 px: 3-tower royal fortress with battlements & banners!) ----
  castle: parseSprite(22, 20, 11, 19, [
    '..........0H..........',
    '..........0PP.........',
    '..0H......0P......0H..',
    '..0PP....0.0.0....0PP.',
    '..0......0HHH0....0...',
    '.0.0.0..0HPPPP0..0.0.0',
    '.0PPP0..0SSSSS0..0PPP0',
    '.0SSS0..0iihhi0..0SSS0',
    '.0iih0.00ihmhi00.0iih0',
    '.0ihj00h0ihhhi0h00ihj0',
    '.0ihihhiihhhhhiiihihj0',
    '.0ihhihhiihmhiihhihhj0',
    '.0ihhihhihhhhhihhihhj0',
    '.0jhhjhh000000hhjhhjj0',
    '.0jhhjhh0987890hjhhjj0',
    '.0jhjjhh087m780hjjhjj0',
    '.0jjjjhh0870780hjjjjj0',
    '.0jjjjjj0800080jjjjjj0',
    '.0jjjjjj0000000jjjjjj0',
    '.000000000000000000000',
  ]),

  // ---- PEACEFUL SPORTS ARENA / ATHLETIC FIELD (16x14 px: turf oval, chalk lines, bleachers & match!) ----
  arena0: parseSprite(16, 14, 8, 13, [
    '.H............H.',
    '.PP..........PP.',
    '.00777777777700.',
    '078k878k878k8780',
    '080wwwwwwwwww080',
    '08wbaabwwbaabw80',
    '08wabawmwwabaw80',
    '08wbaabwwbaabw80',
    '08wabaawwaabaw80',
    '080wwwwwwwwww080',
    '078k878k878k8780',
    '.09999999999990.',
    '..000000000000..',
    '................',
  ]),
  arena1: parseSprite(16, 14, 8, 13, [
    '..H..........H..',
    '.PP..........PP.',
    '.00777777777700.',
    '078k878k878k8780',
    '080wwwwwwwwww080',
    '08wbaabwwbaabw80',
    '08wabaawwaabaw80',
    '08wbaabwwbmabw80',
    '08wabaawwaabaw80',
    '080wwwwwwwwww080',
    '078k878k878k8780',
    '.09999999999990.',
    '..000000000000..',
    '................',
  ]),

  // ---- ENTERTAINMENT PAVILION / AMPHITHEATER (14x14 px: festive awning, glowing lanterns & stage!) ----
  theater0: parseSprite(14, 14, 7, 13, [
    '......m.......',
    '.....0H0......',
    '....0HHH0.....',
    '...0HPwPH0....',
    '..0HPPwPPH0...',
    '.0HPPwPwPPH0..',
    '0SSSSSSSSSSSS0',
    '0m0777777770m0',
    '.070m0kk0m070.',
    '.070kmmmmk070.',
    '.080777777080.',
    '.088888888880.',
    '.099999999990.',
    '.000000000000.',
  ]),
  theater1: parseSprite(14, 14, 7, 13, [
    '.....q.m......',
    '.....0H0......',
    '....0HHH0.....',
    '...0HPwPH0....',
    '..0HPPwPPH0...',
    '.0HPPwPwPPH0..',
    '0SSSSSSSSSSSS0',
    '0w0777777770w0',
    '.070q0ww0q070.',
    '.070kmmmmk070.',
    '.080777777080.',
    '.088888888880.',
    '.099999999990.',
    '.000000000000.',
  ]),

  // ---- ACTIVE TILE FIRE (8x10 px: animated leaping arson / wildfire flames) ----
  fire0: parseSprite(8, 10, 4, 9, [
    '...q....',
    '..qmq...',
    '.oqmqo..',
    '.omwmq..',
    'oomwmqo.',
    'oqmwwqo.',
    'oomwmqo.',
    '.oqqqo..',
    '..ooo...',
    '..000...',
  ]),
  fire1: parseSprite(8, 10, 4, 9, [
    '....q...',
    '...qmq..',
    '..oqmqo.',
    '.oqmwm..',
    '.oqwwqo.',
    'oomwwqqo',
    '.omwmqo.',
    '.ooqqo..',
    '..ooo...',
    '..000...',
  ]),

  // ---- SAILBOAT (12x12 px: real vessel carrying explorers across oceans!) ----
  boat0: parseSprite(12, 12, 6, 10, [
    '.....H......',
    '.....PP.....',
    '.....0w.....',
    '....0wwk....',
    '...0wPPwk...',
    '..0wwPPwwk..',
    '..0wwwwwwk..',
    '.....8......',
    '.0777877770.',
    '..08888880..',
    '..40999904..',
    '...44..44...',
  ]),
  boat1: parseSprite(12, 12, 6, 10, [
    '............',
    '.....H......',
    '.....PP.....',
    '.....0w.....',
    '....0wwk....',
    '...0wPPwk...',
    '..0wwPPwwk..',
    '..0wwwwwwk..',
    '.....8......',
    '.0777877770.',
    '..40888804..',
    '..4.4444.4..',
  ]),

  // ---- DIVERSE TREE SPECIES & LIFECYCLE STAGES (Sapling / Mature / Ancient Giant / Shedding) ----
  treeSaplingMaple: parseSprite(6, 8, 3, 7, [
    '..mm..',
    '.mqqm.',
    '.qoon.',
    '..89..',
    '..89..',
    '..89..',
    '.0000.',
    '......',
  ]),
  treeSaplingBlossom: parseSprite(6, 8, 3, 7, [
    '..wk..',
    '.kuuk.',
    '.uupu.',
    '..6k..',
    '..6k..',
    '..86..',
    '.0000.',
    '......',
  ]),
  treeSaplingPine: parseSprite(6, 8, 3, 7, [
    '..ee..',
    '.ebce.',
    '.ccdd.',
    '..cc..',
    '..89..',
    '..89..',
    '.0000.',
    '......',
  ]),
  treeMaple: parseSprite(10, 14, 5, 13, [
    '...mmmm...',
    '..mqqqqm..',
    '.mqmqqqqo.',
    'mqmqqqooop',
    'qqqqqoooop',
    'qooooonnpp',
    'oonnnnnnpp',
    '.nnnnnnpp.',
    '..99nn99..',
    '...9889...',
    '....89....',
    '....89....',
    '...0890...',
    '..000000..',
  ]),
  treeBlossom: parseSprite(10, 14, 5, 13, [
    '...wwkk...',
    '..wkuukw..',
    '.wkuuuukw.',
    'wkuukuuupu',
    'kuuuuuuupu',
    'uuuuuuuppp',
    'uuuppuuppp',
    '.uppppppp.',
    '..99pp99..',
    '...6kk6...',
    '....k6....',
    '....k6....',
    '...0860...',
    '..000000..',
  ]),
  treeShedding: parseSprite(10, 14, 5, 13, [
    '..8....m..',
    '...8..8...',
    '.m..88..q.',
    '..8.89.8..',
    '...8898...',
    '....89....',
    '...7897...',
    '....89....',
    '....89....',
    '....89....',
    '....89....',
    '.m..89..q.',
    '..q0890n..',
    '.m000000n.',
  ]),

  // ---- GIANT ANCIENT TREES (14x18 px: towering elder canopies for clear big vs small contrast!) ----
  treeOakAncient: parseSprite(14, 18, 7, 17, [
    '....eeeeee....',
    '...ebbbbbbe...',
    '..ebbaaaabbe..',
    '.ebaaaaaabace.',
    'ebaabaaaaabccd',
    'eaaabaaaaacccd',
    'caaaaaaaccccdd',
    'ccaaaaacccccdd',
    'cccaaacccccddd',
    '.cccccccccddd.',
    '..dddddddddd..',
    '....998899....',
    '.....9889.....',
    '.....9889.....',
    '.....9889.....',
    '....898898....',
    '...08988980...',
    '..0000000000..',
  ]),
  treePineAncient: parseSprite(14, 19, 7, 18, [
    '......ee......',
    '.....ebbe.....',
    '.....baac.....',
    '....ebaacc....',
    '....baaccd....',
    '...ebaaccdd...',
    '...baacccdd...',
    '..ebaaccccdd..',
    '..baacccccdd..',
    '.ebaacccccddd.',
    '.baaccccccddd.',
    'ebaaccccccdddd',
    'ccacccccccdddd',
    '.ccccccccdddd.',
    '..dddddddddd..',
    '.....9889.....',
    '.....9889.....',
    '....098890....',
    '...00000000...',
  ]),
  treeMapleAncient: parseSprite(14, 18, 7, 17, [
    '....mmmmmm....',
    '...mqqqqqqm...',
    '..mqqmqqqqqm..',
    '.mqqqqqqqqqom.',
    'mqqmqqqqqoooop',
    'qqqqqqqqqoooop',
    'qooqqqqqoooopp',
    'ooooooooonnppp',
    'ooonnnnnnnnppp',
    '.nnnnnnnnnnpp.',
    '..99nnnnnn99..',
    '....998899....',
    '.....9889.....',
    '.....9889.....',
    '.....9889.....',
    '....898898....',
    '..m08988980q..',
    '..0000000000..',
  ]),
  treeBlossomAncient: parseSprite(14, 18, 7, 17, [
    '....wwkkww....',
    '...wkkukkkw...',
    '..wkuuuuuukw..',
    '.wkuukkuuukkw.',
    'wkuuuuuuuukupu',
    'kuukuuuuuuuupu',
    'uuuuuuuuuuuppp',
    'uuuuppuuuuuppp',
    'uuuppppppuuppp',
    '.uppppppppppp.',
    '..99pppppp99..',
    '....66kk66....',
    '.....6kk6.....',
    '.....6kk6.....',
    '.....6kk6.....',
    '....86kk68....',
    '..u086kk680k..',
    '..0000000000..',
  ]),

  // ---- LEGENDARY WORLD TREE SANCTUARY (24x24 px: monumental golden-emerald sacred tree!) ----
  worldTree0: parseSprite(24, 24, 12, 23, [
    '........m.eeee.m........',
    '......eeebbbbbeee.......',
    '....eebbbwbbbbmbbbe.....',
    '...ebbaaaebbbbaaaabe....',
    '..ebaamabaaabaaabaabe...',
    '.ebaaaaaabaaaaaabaaace..',
    '.eaabaaaaabmbaaaabaccd..',
    'ebaaaa4aabaaabaa4aaaccd.',
    'caaaaaaabaaaaabaaaaaccdd',
    'ccaaaaaabaa4aaabaaacccdd',
    '.ccaaaaabaaaaabaaacccdd.',
    '..cccaaaabaaabaaacccdd..',
    '...ccccccdddddddcccdd...',
    '....ddddd998899ddddd....',
    '.......998848899........',
    '........9884889.........',
    '........9884889.........',
    '........988m889.........',
    '.......898848898........',
    '......89888488898.......',
    '....789888999888987.....',
    '...08988078887088980....',
    '..m00000000000000000m...',
    '....0000000000000000....',
  ]),
  worldTree1: parseSprite(24, 24, 12, 23, [
    '.......w..eeee..w.......',
    '......eeebbbbbeee.......',
    '....eebbbmbbbbwbbbe.....',
    '...ebbaaaebbbbaaaabe....',
    '..ebaababaa4baaabaabe...',
    '.ebaaaaaabaaaaaabaaace..',
    '.eaabaaaaabwbaaaabaccd..',
    'ebaaaamabaaabaaamaaaccd.',
    'caaaaaaabaaaaabaaaaaccdd',
    'ccaaaaaabaa4aaabaaacccdd',
    '.ccaaaaabaaaaabaaacccdd.',
    '..cccaaaabaaabaaacccdd..',
    '...ccccccdddddddcccdd...',
    '....ddddd998899ddddd....',
    '.......9988m8899........',
    '........9884889.........',
    '........9884889.........',
    '........988w889.........',
    '.......898848898........',
    '......89888488898.......',
    '....789888999888987.....',
    '...08988078887088980....',
    '..w00000000000000000w...',
    '....0000000000000000....',
  ]),

  // ---- ALPINE SNOW-CAPPED PEAK (12x15 px: dramatic Elevation 7 mountain summit!) ----
  rockSnowPeak: parseSprite(12, 15, 6, 14, [
    '.....ww.....',
    '....wwww....',
    '....wwkw....',
    '...wwwwwi...',
    '...wwiwwh...',
    '..wwihiiih..',
    '..wiihhhhj..',
    '.iihhhhhhjj.',
    '.ihhhhhhhjj.',
    'ihhhhhhhhjjj',
    'hhhhhhhhjjjj',
    'hhhhhjjjjjjj',
    'hhjjjjjjjjjj',
    '0jjjjjjjjjj0',
    '.0000000000.',
  ]),

  // ---- CIVIC HOSPITAL / CLINIC (12x13 px: white sanctuary with bold crimson cross!) ----
  hospital: parseSprite(12, 13, 6, 12, [
    '.....00.....',
    '....0ww0....',
    '...0wkow0...',
    '..0wkookw0..',
    '.0wkoooowk0.',
    '0wkwkookwkw0',
    '0iiiiwwiiii0',
    '.0kkkkkkkk0.',
    '.0ktk00ktk0.',
    '.0kkk00kkk0.',
    '.0iii00iii0.',
    '.0jjj00jjj0.',
    '.0000000000.',
  ]),

  // ---- GRAND LIBRARY / ACADEMY (12x14 px: indigo-gold domed hall of scrolls & wisdom!) ----
  library: parseSprite(12, 14, 6, 13, [
    '.....mw.....',
    '.....0m0....',
    '....0ttt0...',
    '...0trrrt0..',
    '..0trrmrrt0.',
    '.0trrrrrrrt0',
    '0smmmmmmmmms',
    '0ssssssssss0',
    '.0iim00mii0.',
    '.0ikm00mki0.',
    '.0ihh00hhi0.',
    '.0ihh00hhi0.',
    '.0jjj00jjj0.',
    '.0000000000.',
  ]),

  // ---- GRAND COLOSSEUM / AMPHITHEATER (18x14 px: oval sandstone arena with banners & gladiators!) ----
  colosseum0: parseSprite(18, 14, 9, 13, [
    '..H............H..',
    '..PP..........PP..',
    '...00kkkkkkkk00...',
    '.00kk66555566kk00.',
    '0k60606060606060k0',
    '065555555555555560',
    '0655lP555555Hl5560',
    '065555555555555560',
    '0k66555555555566k0',
    '0k060k060k060k06k0',
    '.0k666666666666k0.',
    '..08808800880880..',
    '...000000000000...',
    '..................',
  ]),
  colosseum1: parseSprite(18, 14, 9, 13, [
    '...H..........H...',
    '..PP..........PP..',
    '...00kkkkkkkk00...',
    '.00kk66555566kk00.',
    '0k60606060606060k0',
    '065555555555555560',
    '065555lPwHl5555560',
    '065555555555555560',
    '0k66555555555566k0',
    '0k060k060k060k06k0',
    '.0k666666666666k0.',
    '..08808800880880..',
    '...000000000000...',
    '..................',
  ]),

  // ---- SACRED WORLD TREE SHRINE / ALTAR (10x12 px: carved stone dais, tribe banner & golden brazier!) ----
  shrine: parseSprite(10, 12, 5, 11, [
    '....mw....',
    '...mqqm...',
    '..0iiii0..',
    '.0iHPPPi0.',
    '.0ihSShi0.',
    '..0ihhi0..',
    '..0ihhi0..',
    '.0iihhii0.',
    '0iih44hii0',
    '0jjjjjjjj0',
    '.00000000.',
    '..........',
  ]),

  // ---- LIVING WORLD TREE EVOLUTIONARY STAGES (Stage 0 -> Stage 4: visibly grows from Sprout to Titanic Canopy!) ----
  // Stage 0: Radiant Sacred Sprout (12x14 px)
  worldTreeStage0: parseSprite(12, 14, 6, 13, [
    '.....m......',
    '....ewe.....',
    '...ebbbe....',
    '..eba4abe...',
    '..caaaacd...',
    '...ccddd....',
    '....989.....',
    '....949.....',
    '....898.....',
    '...78987....',
    '..0898980...',
    '..m00000m...',
    '...00000....',
    '............',
  ]),
  // Stage 1: Young Sacred Sapling-Tree (16x18 px)
  worldTreeStage1: parseSprite(16, 18, 8, 17, [
    '......m.m.......',
    '.....eebee......',
    '...eebbwbbbe....',
    '..ebbaaaababe...',
    '.ebaamabaaabce..',
    '.eaaab4baaaacd..',
    '.ccaaaaaaaaccdd.',
    '..cccaaaaacccdd.',
    '...cccddddccdd..',
    '.....998899.....',
    '......9848......',
    '......9848......',
    '......98m8......',
    '.....898489.....',
    '....78988987....',
    '...0898008980...',
    '..m0000000000m..',
    '....00000000....',
  ]),
  // Stage 3: Towering Elder Titan World Tree (28x28 px)
  worldTreeStage3_0: parseSprite(28, 28, 14, 27, [
    '..........m.eeee.m..........',
    '.......eeebbbbbbbbeee.......',
    '.....eebbbwbbbbbbmbbbee.....',
    '....ebbaaaebbbbbbaaaabbe....',
    '...ebaamabaaabaaabaamabce...',
    '..ebaaaaaabaaaaaabaaaaabce..',
    '.ebaa4aaaaabwbbbaaaa4aaaccd.',
    '.eaabaaaaaabm4mbaaaaaabaccd.',
    'ebaaaaaabaaab4baaabaaaaaccdd',
    'caaaaaaabaaaaaaaaabaaaaaccdd',
    'ccaaaaaabaa4aa4aaabaaaacccdd',
    'cccaaaaabaaaaaaaaabaaacccddd',
    '.cccaaaabaaa44aaabaaaccccdd.',
    '..cccccccaaaaaaaacccccccdd..',
    '...cccccccdddddddccccccdd...',
    '.....ddddd9988899ddddd......',
    '........99888488899.........',
    '.........988848889..........',
    '.........9888m8889..........',
    '.........988848889..........',
    '........89888488898.........',
    '.......898888w888898........',
    '.....78988884848888987......',
    '....7898889999999888987.....',
    '...0898807888m8887088980....',
    '..m089800078888870008980m...',
    '...000000000000000000000....',
    '.....000000000000000000.....',
  ]),
  worldTreeStage3_1: parseSprite(28, 28, 14, 27, [
    '.........w..eeee..w.........',
    '.......eeebbbbbbbbeee.......',
    '.....eebbbmbbbbbbwbbbee.....',
    '....ebbaaaebbbbbbaaaabbe....',
    '...ebaababaa4baaabaaababce..',
    '..ebaaaaaabaaaaaabaaaaabce..',
    '.ebaamaaaaabmbbbaaaamaaaccd.',
    '.eaabaaaaaabw4wbaaaaaabaccd.',
    'ebaaaaaabaaab4baaabaaaaaccdd',
    'caaaaaaabaaaaaaaaabaaaaaccdd',
    'ccaaaaaabaa4aa4aaabaaaacccdd',
    'cccaaaaabaaaaaaaaabaaacccddd',
    '.cccaaaabaaa44aaabaaaccccdd.',
    '..cccccccaaaaaaaacccccccdd..',
    '...cccccccdddddddccccccdd...',
    '.....ddddd9988899ddddd......',
    '........99888m88899.........',
    '.........988848889..........',
    '.........9888w8889..........',
    '.........988848889..........',
    '........89888488898.........',
    '.......898888m888898........',
    '.....78988884848888987......',
    '....7898889999999888987.....',
    '...0898807888w8887088980....',
    '..w089800078888870008980w...',
    '...000000000000000000000....',
    '.....000000000000000000.....',
  ]),
  // Stage 4: Titanic World Canopy (34x32 px: cosmic crown, golden fruits & sprawling luminous roots!)
  worldTreeStage4_0: parseSprite(34, 32, 17, 31, [
    '.............m.eeee.m.............',
    '.........eeebbbbbbbbbbeee.........',
    '.......eebbbwbbbbbbbbmbbbee.......',
    '.....eebbaaaebbbbbbbbaaaabbee.....',
    '....ebaamabaaabaaaabaaabamabce....',
    '...ebaaaaaabaaaa4aaaaabaaaaabce...',
    '..ebaa4aaaaabwbbmbbwbaaaa4aaaccd..',
    '.ebaaabaaaaaabbb4bbbaaaaaabaaaccd.',
    '.eaabaaaaaabaaab4baaabaaaaaabaccd.',
    'ebaaaa4aaaabaaaaaaaaabaaaa4aaaccdd',
    'caaaaaaabaaabaa444aabaaabaaaaaccdd',
    'ccaaaaaabaaaaaab4baaaaaabaaaacccdd',
    'cccaaaaabaaamabaaabamaaabaaacccddd',
    'ccccaaaabaaaaaaaaaaaaaaabaaacccddd',
    '.cccaaaabaaa4aaaaaa4aaabaaaccccdd.',
    '..cccccccaaaaaaaaaaaaaaacccccccdd.',
    '...ccccccccdddddddddddccccccccdd..',
    '.....dddddd99988888999ddddddd.....',
    '.........999888484888999..........',
    '..........9888848488889...........',
    '..........98888m4m88889...........',
    '..........9888848488889...........',
    '.........898888484888898..........',
    '........8988888w4w8888898.........',
    '......789888884888488888987.......',
    '.....78988889999499998888987......',
    '...7898888078888m8888708888987....',
    '..08988800078884848887000888980...',
    '.m08980000007888888870000008980m..',
    '..00000000000000000000000000000...',
    '....0000000000000000000000000.....',
    '.......0000000000000000000........',
  ]),
  worldTreeStage4_1: parseSprite(34, 32, 17, 31, [
    '............w..eeee..w............',
    '.........eeebbbbbbbbbbeee.........',
    '.......eebbbmbbbbbbbbwbbbee.......',
    '.....eebbaaaebbbbbbbbaaaabbee.....',
    '....ebaababaa4baaaab4aabaaababce..',
    '...ebaaaaaabaaaamabaaabaaaaabce...',
    '..ebaamaaaaabmbbwbbmbaaaamaaaccd..',
    '.ebaaabaaaaaabbb4bbbaaaaaabaaaccd.',
    '.eaabaaaaaabaaab4baaabaaaaaabaccd.',
    'ebaaaamaaaabaaaaaaaaabaaaamaaaacdd',
    'caaaaaaabaaabaa444aabaaabaaaaaccdd',
    'ccaaaaaabaaaaaab4baaaaaabaaaacccdd',
    'cccaaaaabaaawabaaabawaaabaaacccddd',
    'ccccaaaabaaaaaaaaaaaaaaabaaacccddd',
    '.cccaaaabaaa4aaaaaa4aaabaaaccccdd.',
    '..cccccccaaaaaaaaaaaaaaacccccccdd.',
    '...ccccccccdddddddddddccccccccdd..',
    '.....dddddd99988888999ddddddd.....',
    '.........999888m8m888999..........',
    '..........9888848488889...........',
    '..........98888w4w88889...........',
    '..........9888848488889...........',
    '.........898888484888898..........',
    '........8988888m4m8888898.........',
    '......789888884888488888987.......',
    '.....78988889999m99998888987......',
    '...7898888078888w8888708888987....',
    '..08988800078884848887000888980...',
    '.w08980000007888888870000008980w..',
    '..00000000000000000000000000000...',
    '....0000000000000000000000000.....',
    '.......0000000000000000000........',
  ]),
} as const;

export type Sprite25DKey = keyof typeof SPRITES_25D;

export function computeSpriteRomBytes(): number {
  let total = 0;
  for (const tile of Object.values(TILES_8X8)) {
    total += tile.length;
  }
  for (const sp of Object.values(SPRITES_25D)) {
    total += sp.pixels.length;
  }
  return total;
}
