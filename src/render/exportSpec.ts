import {
  DEFAULT_SEED,
  FP_SHIFT,
  GRID_CELLS,
  GRID_H,
  GRID_W,
  LFSR_POLY_MASK,
  MAX_ANIMALS,
  MAX_BOATS,
  MAX_NPCS,
  MAX_PARTICLES,
  MAX_TRIBES,
  PHER_CELLS,
  PHER_H,
  PHER_W,
  SCREEN_H,
  SCREEN_W,
  SIM_RULES,
  TILE_SIZE,
  TICKS_PER_YEAR,
  VIEW_TILES_H,
  VIEW_TILES_W,
  WEATHER_CELLS,
  WEATHER_H,
  WEATHER_W,
} from '../sim/constants';
import { formatSeedHex } from '../sim/lfsr';
import { ASCII_FONT_ROM_BYTES } from './font5x7';
import { PALETTE_32, TRIBE_COLORS } from './palette';
import {
  SPRITES_25D,
  Sprite25DKey,
  TILES_8X8,
  TileKey,
  computeSpriteRomBytes,
} from './tiles';

export interface FpgaExportSpec {
  meta: {
    targetDevice: string;
    devBoard: string;
    hdmiOutput: string;
    internalResolution: string;
    integerUpscale: number;
    worldGridDimensions: string;
    localViewportTiles: string;
    pheromoneGridDimensions: string;
    weatherGridDimensions: string;
    tileSizePx: number;
    paletteSize: number;
    maxCivilizations: number;
    currentSeedHex: string;
    exportedAtIso: string;
  };
  bramBudgetBytes: {
    gridPackedWords: number;
    pheromoneHalfResLayers: number;
    regionalWeatherTable: number;
    npcSoaTable: number;
    faunaAndBoatsTable: number;
    tileAndSpriteRom: number;
    asciiFont5x7Rom: number;
    hdmiPingPongLineBuffers: number;
    paletteClut: number;
    totalEstimatedBytes: number;
    xc7a35tTotalBramBytes: number;
  };
  ax7035bBoardSpec: {
    fpgaPart: string;
    logicCells: number;
    slices: number;
    flipFlops: number;
    bramKb: number;
    dspSlices: number;
    ddr3Sdram: string;
    qspiFlash: string;
    clockOsc50MhzPin: string;
    keysActiveLow: {
      KEY1: string;
      KEY2: string;
      KEY3: string;
      KEY4: string;
      RESET: string;
    };
    userLedsActiveLow: {
      LED1: string;
      LED2: string;
      LED3: string;
      LED4: string;
    };
    sevenSegCommonAnode: {
      DIG0_to_7_A_to_DP: string[];
      SEL0_to_5_RightToLeft: string[];
    };
    hdmi1OutputBank35: {
      CLK_P: string;
      CLK_N: string;
      D0_P: string;
      D0_N: string;
      D1_P: string;
      D1_N: string;
      D2_P: string;
      D2_N: string;
      SCL: string;
      SDA: string;
      OUT_EN: string;
      HPD: string;
    };
    peripheralsForExpansion: {
      lm75TempI2cSeedEntropy: { SCL: string; SDA: string };
      usbUartCp2102Chronicle: { RXD: string; TXD: string };
      microSdSpi: { CLK: string; CMD: string; DAT0: string; DAT3: string; CD_N: string };
      gigabitEthJl2121Rgmii: {
        GTXC: string;
        TXD: string[];
        TXEN: string;
        RXC: string;
        RXD: string[];
        RXDV: string;
        MDC: string;
        MDIO: string;
        RESET: string;
      };
    };
  };
  hardwareConstants: {
    lfsrPolynomialHex: string;
    defaultSeedHex: string;
    fixedPointShiftBits: number;
    maxTribes: number;
    maxNpcs: number;
    maxAnimals: number;
    maxBoats: number;
    maxParticles: number;
    ticksPerYear: number;
    rules: typeof SIM_RULES;
    tribePaletteIndices: typeof TRIBE_COLORS;
  };
  palette32: Array<{
    index: number;
    name: string;
    hex: string;
    rgb888: [number, number, number];
    rgb565: string;
    rgb444: string;
  }>;
  tiles8x8: Record<TileKey, number[][]>;
  sprites25d: Record<
    Sprite25DKey,
    { w: number; h: number; anchorX: number; anchorY: number; rows: number[][] }
  >;
}

export function buildFpgaExportSpec(currentSeed: number): FpgaExportSpec {
  const tiles8x8 = {} as Record<TileKey, number[][]>;
  const tileKeys = Object.keys(TILES_8X8) as TileKey[];

  for (const key of tileKeys) {
    const raw = TILES_8X8[key];
    const rows: number[][] = [];
    for (let y = 0; y < 8; y++) {
      const row: number[] = [];
      for (let x = 0; x < 8; x++) {
        row.push(raw[y * 8 + x]);
      }
      rows.push(row);
    }
    tiles8x8[key] = rows;
  }

  const sprites25d = {} as Record<
    Sprite25DKey,
    { w: number; h: number; anchorX: number; anchorY: number; rows: number[][] }
  >;
  const spriteKeys = Object.keys(SPRITES_25D) as Sprite25DKey[];
  for (const key of spriteKeys) {
    const sp = SPRITES_25D[key];
    const rows: number[][] = [];
    for (let y = 0; y < sp.h; y++) {
      const row: number[] = [];
      for (let x = 0; x < sp.w; x++) {
        row.push(sp.pixels[y * sp.w + x]);
      }
      rows.push(row);
    }
    sprites25d[key] = {
      w: sp.w,
      h: sp.h,
      anchorX: sp.anchorX,
      anchorY: sp.anchorY,
      rows,
    };
  }

  // Authentic ALINX AX7035B (XC7A35T-2FGG484I) bit-packed BRAM budget (50 x 36Kb = 225 KB on-chip BRAM):
  // - Each tile packed into 40-bit BRAM word (5 bytes x 14,400 = 72.0 KB):
  //   Includes terrain(3b), elevation(3b), resource(3b), resourceAmt(4b), treeSpecies(2b),
  //   building(5b: 0..16 incl. castle/moat/arena/theater/hospital/library/colosseum/bridge),
  //   owner(3b), territory(3b), territoryStr(4b), fire(3b), treeAge/farmGrowth(4b), decor(2b), roadWear(1b)
  // - Half-resolution 80x45 pheromones (3,600 x (2 + 6 tribes) = 28.8 KB)
  // - 8x5 regional weather grid (40 x 6 = 0.24 KB)
  // - 1024 NPCs SoA hardware pool (1024 x 24B = 24.58 KB; population governed naturally by world ecology!)
  // - 256 Animals + 32 Boats hardware pool (5.12 KB)
  // - 8x8 tile ROM + multi-size 2.5D OAM sprite ROM (~8.6 KB incl. 4 tree species x 4 stages, 24x24 World Tree, Colosseum/Hospital/Library)
  // - 5x7 ASCII English OSD Font ROM (475 B!)
  // - Ping-Pong 2-line HDMI scanline PPU buffers (2 x 640 x 5-bit -> 1.28 KB; NO full 640x360 framebuffer!)
  // Total: ~141 KB / 225 KB (~62.7% of XC7A35T on-chip BRAM — zero DDR3 required, 256 MB DDR3 free for future expansion!)
  const gridPackedWords = GRID_CELLS * 5;
  const pheromoneHalfResLayers = PHER_CELLS * (2 + MAX_TRIBES);
  const regionalWeatherTable = WEATHER_CELLS * 6;
  const npcSoaTable = MAX_NPCS * 24;
  const faunaAndBoatsTable = MAX_ANIMALS * 18 + MAX_BOATS * 16;
  const tileAndSpriteRom = computeSpriteRomBytes();
  const asciiFont5x7Rom = ASCII_FONT_ROM_BYTES;
  const hdmiPingPongLineBuffers = SCREEN_W * 2;
  const paletteClut = 32 * 3;
  const totalEstimatedBytes =
    gridPackedWords +
    pheromoneHalfResLayers +
    regionalWeatherTable +
    npcSoaTable +
    faunaAndBoatsTable +
    tileAndSpriteRom +
    asciiFont5x7Rom +
    hdmiPingPongLineBuffers +
    paletteClut;

  return {
    meta: {
      targetDevice: 'Xilinx Artix-7 XC7A35T-2FGG484I',
      devBoard: 'ALINX AX7035B',
      hdmiOutput: '1920x1080 @ 60Hz',
      internalResolution: `${SCREEN_W}x${SCREEN_H}`,
      integerUpscale: 3,
      worldGridDimensions: `${GRID_W}x${GRID_H}`,
      localViewportTiles: `${VIEW_TILES_W}x${VIEW_TILES_H}`,
      pheromoneGridDimensions: `${PHER_W}x${PHER_H}`,
      weatherGridDimensions: `${WEATHER_W}x${WEATHER_H}`,
      tileSizePx: TILE_SIZE,
      paletteSize: PALETTE_32.length,
      maxCivilizations: MAX_TRIBES,
      currentSeedHex: `0x${formatSeedHex(currentSeed)}`,
      exportedAtIso: new Date().toISOString(),
    },
    bramBudgetBytes: {
      gridPackedWords,
      pheromoneHalfResLayers,
      regionalWeatherTable,
      npcSoaTable,
      faunaAndBoatsTable,
      tileAndSpriteRom,
      asciiFont5x7Rom,
      hdmiPingPongLineBuffers,
      paletteClut,
      totalEstimatedBytes,
      xc7a35tTotalBramBytes: 225 * 1024,
    },
    ax7035bBoardSpec: {
      fpgaPart: 'XC7A35T-2FGG484I',
      logicCells: 33280,
      slices: 5200,
      flipFlops: 41600,
      bramKb: 1800,
      dspSlices: 90,
      ddr3Sdram: 'MT41J128M16HA-125 (256MB, 16-bit @ 400MHz / 12.8Gb/s, BANK34)',
      qspiFlash: 'N25Q128 (128Mbit / 16MB, CCLK_0=L12, CS=T19, DQ0..3=P22/R22/P21/R21)',
      clockOsc50MhzPin: 'Y18',
      keysActiveLow: {
        KEY1: 'M13',
        KEY2: 'K14',
        KEY3: 'K13',
        KEY4: 'L13',
        RESET: 'F20',
      },
      userLedsActiveLow: {
        LED1: 'F19',
        LED2: 'E21',
        LED3: 'D20',
        LED4: 'C20',
      },
      sevenSegCommonAnode: {
        DIG0_to_7_A_to_DP: ['J5', 'M3', 'J6', 'H5', 'G4', 'K6', 'K3', 'H4'],
        SEL0_to_5_RightToLeft: ['M2', 'N4', 'L5', 'L4', 'M16', 'M17'],
      },
      hdmi1OutputBank35: {
        CLK_P: 'E1',
        CLK_N: 'D1',
        D0_P: 'G1',
        D0_N: 'F1',
        D1_P: 'H2',
        D1_N: 'G2',
        D2_P: 'K1',
        D2_N: 'J1',
        SCL: 'P4',
        SDA: 'N3',
        OUT_EN: 'M6',
        HPD: 'P5',
      },
      peripheralsForExpansion: {
        lm75TempI2cSeedEntropy: { SCL: 'M22', SDA: 'N22' },
        usbUartCp2102Chronicle: { RXD: 'G15', TXD: 'G16' },
        microSdSpi: { CLK: 'N15', CMD: 'P15', DAT0: 'P16', DAT3: 'N13', CD_N: 'R16' },
        gigabitEthJl2121Rgmii: {
          GTXC: 'L14',
          TXD: ['J21', 'M20', 'L18', 'L20'],
          TXEN: 'L19',
          RXC: 'K18',
          RXD: ['K19', 'M15', 'J17', 'J20'],
          RXDV: 'M21',
          MDC: 'K17',
          MDIO: 'K16',
          RESET: 'L15',
        },
      },
    },
    hardwareConstants: {
      lfsrPolynomialHex: `0x${(LFSR_POLY_MASK >>> 0).toString(16).toUpperCase().padStart(8, '0')}`,
      defaultSeedHex: `0x${formatSeedHex(DEFAULT_SEED)}`,
      fixedPointShiftBits: FP_SHIFT,
      maxTribes: MAX_TRIBES,
      maxNpcs: MAX_NPCS,
      maxAnimals: MAX_ANIMALS,
      maxBoats: MAX_BOATS,
      maxParticles: MAX_PARTICLES,
      ticksPerYear: TICKS_PER_YEAR,
      rules: SIM_RULES,
      tribePaletteIndices: TRIBE_COLORS,
    },
    palette32: PALETTE_32.map((c) => ({
      index: c.index,
      name: c.name,
      hex: c.hex,
      rgb888: c.rgb,
      rgb565: c.rgb565,
      rgb444: c.rgb444,
    })),
    tiles8x8,
    sprites25d,
  };
}
