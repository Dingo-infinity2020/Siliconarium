/**
 * Strictly 32-color indexed palette (CLUT indices 0..31) for FPGA BRAM scanout.
 * Warm, crisp tabletop pixel terrarium palette with dedicated highlights, shadows,
 * natural terrain ramps, and 3 vivid tribe color pairs (Crimson, Ultramarine, Amber).
 */

export interface PaletteColor {
  index: number;
  name: string;
  hex: string;
  rgb: [number, number, number];
  rgb565: string;
  rgb444: string;
  abgr32: number; // Little-endian 0xAABBGGRR for direct Uint32Array ImageData writes
}

const RAW_PALETTE: Array<[string, string]> = [
  ['ink_shadow', '#141013'],      // 0: Deep ink / 1px 2.5D bottom shadow / outline
  ['deep_water', '#203854'],      // 1: Deep ocean base
  ['mid_water', '#2B5178'],       // 2: Deep water wave highlight
  ['shallow_water', '#3E7A9E'],   // 3: Shallow coastal water
  ['water_foam', '#79BFD4'],      // 4: Animated ripple & shoreline foam
  ['sand_light', '#E8CB8F'],      // 5: Sunlit warm sand
  ['sand_mid', '#CFA869'],        // 6: Sand grain / dry earth / road highlight
  ['dirt_road', '#9E7445'],       // 7: Dirt road / warm timber / palisade log
  ['wood_mid', '#6E4B2B'],        // 8: Cabin timber / tree trunk / fence shadow
  ['wood_dark', '#472F1C'],       // 9: Deep bark / shadow wall / furrow dark
  ['grass_base', '#598D40'],      // 10: Warm sunlit meadow grass
  ['grass_light', '#78B04F'],     // 11: Grass tuft highlight
  ['grass_deep', '#3B6B32'],      // 12: Tree canopy mid / lush turf
  ['forest_dark', '#234725'],     // 13: Canopy shadow / berry bush base
  ['canopy_sun', '#9ED45D'],      // 14: Sunlit tree crown / young sprouts
  ['fertile_soil', '#7D5B36'],    // 15: Rich fertile loam soil
  ['farm_furrow', '#593D22'],     // 16: Tilled farmland dark furrow
  ['rock_base', '#6D747D'],       // 17: Mountain rock body
  ['rock_light', '#A0ABB5'],      // 18: 2.5D mountain ridge highlight / iron ore
  ['rock_dark', '#444A52'],       // 19: Mountain cliff shadow
  ['cream_light', '#F4E8C8'],     // 20: Flower petals / skin light / parchment
  ['skin_wheat', '#DDA973'],      // 21: NPC skin / thatch / mid wheat
  ['amber_main', '#EDBE3E'],      // 22: Amber tribe primary / ripe wheat / fire core
  ['amber_dark', '#B07619'],      // 23: Amber tribe shadow / copper ore
  ['crimson_main', '#DE3C3C'],    // 24: Crimson tribe primary / red berries / fire
  ['crimson_dark', '#8F1E28'],    // 25: Crimson tribe roof shadow
  ['flame_orange', '#FF7B3D'],    // 26: Flame / crimson highlight / danger heat
  ['blue_main', '#2E70E8'],       // 27: Ultramarine tribe primary
  ['blue_dark', '#1A418F'],       // 28: Ultramarine tribe roof shadow
  ['blue_light', '#70B2FF'],      // 29: Ultramarine highlight / home pheromone
  ['magenta_berry', '#C94FB6'],   // 30: Wildflower / berry accent / high pheromone
  ['pure_white', '#FFFFFF'],      // 31: Specular glint / banner star / UI cursor
];

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbTo565Hex(r: number, g: number, b: number): string {
  const v = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
  return '0x' + v.toString(16).toUpperCase().padStart(4, '0');
}

function rgbTo444Hex(r: number, g: number, b: number): string {
  const v = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
  return '0x' + v.toString(16).toUpperCase().padStart(3, '0');
}

export const PALETTE_32: readonly PaletteColor[] = RAW_PALETTE.map(([name, hex], index) => {
  const [r, g, b] = hexToRgb(hex);
  const abgr32 = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  return {
    index,
    name,
    hex,
    rgb: [r, g, b],
    rgb565: rgbTo565Hex(r, g, b),
    rgb444: rgbTo444Hex(r, g, b),
    abgr32,
  };
});

// Fast O(1) lookup table for the 640x360 pixel framebuffer
export const PALETTE_ABGR = new Uint32Array(PALETTE_32.map((c) => c.abgr32));

// Tribe palette indices: [primary, shadow, highlight] — strictly within CLUT 0..31
export const TRIBE_COLORS: Record<number, readonly [number, number, number]> = {
  0: [20, 17, 31], // Neutral
  1: [24, 25, 26], // Slot 1: Crimson (#DE3C3C)
  2: [27, 28, 29], // Slot 2: Ultramarine (#2E70E8)
  3: [22, 23, 20], // Slot 3: Amber (#EDBE3E)
  4: [14, 12, 31], // Slot 4: Jade (#9ED45D)
  5: [30, 25, 20], // Slot 5: Orchid (#C94FB6)
  6: [4, 3, 31],   // Slot 6: Frost Cyan (#79BFD4)
};

export const TRIBE_SWATCH_HEX: Record<number, string> = {
  0: '#98A69E',
  1: PALETTE_32[24].hex,
  2: PALETTE_32[27].hex,
  3: PALETTE_32[22].hex,
  4: PALETTE_32[14].hex,
  5: PALETTE_32[30].hex,
  6: PALETTE_32[4].hex,
};

