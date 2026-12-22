/**
 * Hardware-friendly integer simulation constants for Xilinx Artix-7 XC7A35T (AX7035B).
 * Internal HDMI scanout: 640x360 @ 60Hz -> 1920x1080 exact 3x integer upscale.
 * World Grid: 160x90 tiles (14,400 cells) continuously simulated in on-chip BRAM (~103 KB / 225 KB).
 * Camera supports:
 *   - Local 8x8 Micro View (80x45 visible tiles = 640x360) with free panning
 *   - Global 4x4 Macro Overview (160x90 entire world = 640x360)
 */

export const SCREEN_W = 640;
export const SCREEN_H = 360;
export const TILE_SIZE = 8;

// Expanded 4x world area (160x90 tiles)
export const GRID_W = 160;
export const GRID_H = 90;
export const GRID_CELLS = GRID_W * GRID_H; // 14,400

// Local camera viewport in 8x8 micro view
export const VIEW_TILES_W = 80; // 640 / 8
export const VIEW_TILES_H = 45; // 360 / 8

// Half-resolution pheromone field (80x45 = 3,600 macro-cells, 2x2 tiles each) for ultra-efficient FPGA BRAM!
export const PHER_W = 80;
export const PHER_H = 45;
export const PHER_CELLS = PHER_W * PHER_H; // 3,600

// Regional localized weather grid (8x5 = 40 atmospheric zones, 20x18 tiles each)
export const WEATHER_W = 8;
export const WEATHER_H = 5;
export const WEATHER_CELLS = WEATHER_W * WEATHER_H; // 40

// Entity capacities (FPGA BRAM hardware pool ceiling; actual population is governed by natural ecology)
export const MAX_TRIBES = 6; // Slots 1..6 (0 = neutral); seeds spawn 4..6 dynamic civilizations
export const MAX_NPCS = 1024;
export const MAX_ANIMALS = 256;
export const MAX_BOATS = 32;
export const MAX_PARTICLES = 192;
export const MAX_CHRONICLE = 64;

// Fixed-point Q9.4 position format: 1 tile = 16 units, 1 micro-pixel = 2 units
export const FP_SHIFT = 4;
export const FP_ONE_TILE = 1 << FP_SHIFT; // 16
export const FP_HALF_TILE = 1 << (FP_SHIFT - 1); // 8
export const WORLD_MAX_X = GRID_W * FP_ONE_TILE - 1; // 2559
export const WORLD_MAX_Y = GRID_H * FP_ONE_TILE - 1; // 1439

// Default 32-bit LFSR seed & maximal-length Galois feedback mask (taps 32, 31, 29, 1)
export const DEFAULT_SEED = 0x7a35b001;
export const LFSR_POLY_MASK = 0xd0000001;

// Simulation timing
export const TICKS_PER_YEAR = 180;
export const SPEED_STEPS = [1, 2, 4, 8, 0] as const;

// World geography archetypes (2 bits) — LFSR selects 4 cohesive, physically-grounded eccentric landforms
export enum WorldMapStyle {
  CRESCENT_CALDERA = 0, // 月牙环海：火山破口弧形大陆与深湾圣岛
  FJORD_PENINSULA = 1,  // 峡湾巨陆：冰川蚀刻的深邃峡湾、半岛与地峡
  TWIN_BRIDGE = 2,      // 双陆地峡：两座雕塑感大陆与窄海断桥海峡
  TECTONIC_SPINE = 3,   // 断层龙脊：S形造山脊梁横贯全陆、迎风与背风双域
}

export const WORLD_STYLE_NAMES: Record<WorldMapStyle, { zh: string; en: string }> = {
  [WorldMapStyle.CRESCENT_CALDERA]: { zh: '月牙环海', en: 'CRESCENT BAY' },
  [WorldMapStyle.FJORD_PENINSULA]: { zh: '峡湾巨陆', en: 'FJORD REALM' },
  [WorldMapStyle.TWIN_BRIDGE]: { zh: '双陆地峡', en: 'TWIN ISTHMUS' },
  [WorldMapStyle.TECTONIC_SPINE]: { zh: '断层龙脊', en: 'DRAGON SPINE' },
};

// Terrain IDs (3 bits)
export enum Terrain {
  DEEP_WATER = 0,
  SHALLOW_WATER = 1,
  SAND = 2,
  GRASS = 3,
  FERTILE = 4,
  ROCK = 5,
}

// Elevation tiers (3 bits: 0..7) for crisp 2.5D cliff-ledge autotiling
export const ELEVATION_NAMES = [
  '深海',     // 0
  '浅海',     // 1
  '海岸沙滩', // 2
  '低地平原', // 3
  '丘陵台地', // 4
  '高原台地', // 5
  '险峻山脉', // 6
  '连绵雪岭', // 7
] as const;

// Resource IDs (3 bits: 0..7)
export enum ResourceType {
  NONE = 0,
  TREE = 1,
  BERRY = 2,
  ORE = 3,
  STUMP = 4,
  WORLD_TREE = 5, // 传说级「世界之树」活体奇观
}

// World Tree 5 evolutionary growth stages (pure integer thresholds on worldTreeVitality 0..1000)
export const WORLD_TREE_STAGE_THRESHOLDS = [0, 180, 380, 640, 880] as const;
export const WORLD_TREE_STAGE_NAMES_ZH = [
  '灵芽初萌', // Stage 0
  '圣苗成木', // Stage 1
  '繁茂圣树', // Stage 2
  '参天古木', // Stage 3
  '穹顶神木', // Stage 4
] as const;
export const WORLD_TREE_STAGE_NAMES_EN = [
  'SPROUT',
  'SAPLING',
  'SACRED TREE',
  'ELDER TITAN',
  'WORLD CANOPY',
] as const;
export const WORLD_TREE_AURA_RADIUS = [12, 20, 30, 44, 62] as const;

// Diverse Tree Species (2 bits: 0..3)
export enum TreeSpecies {
  OAK = 0,     // 翠橡：温暖阔叶，多生于低地沃野
  PINE = 1,    // 苍松：常青针叶，多生于丘陵高原
  MAPLE = 2,   // 金枫：秋金丹红，林色绚烂
  BLOSSOM = 3, // 粉樱：白干绯瓣，点缀海湾与圣地
}

export const TREE_SPECIES_NAMES: Record<TreeSpecies, string> = {
  [TreeSpecies.OAK]: '翠橡',
  [TreeSpecies.PINE]: '苍松',
  [TreeSpecies.MAPLE]: '金枫',
  [TreeSpecies.BLOSSOM]: '粉樱',
};

// Tree Lifecycle Stages (derived from resourceAmt, treeAge & drought)
export enum TreeStage {
  SAPLING = 0,  // 幼苗
  MATURE = 1,   // 青木
  ANCIENT = 2,  // 巨树古木
  SHEDDING = 3, // 落叶枯木
}

export const TREE_STAGE_NAMES: Record<TreeStage, string> = {
  [TreeStage.SAPLING]: '幼苗',
  [TreeStage.MATURE]: '成木',
  [TreeStage.ANCIENT]: '古木巨树',
  [TreeStage.SHEDDING]: '落叶枯枝',
};

// Building IDs (5 bits: 0..17)
export enum BuildingType {
  NONE = 0,
  ROAD = 1,
  TOTEM = 2,
  HOUSE = 3,
  FARM = 4,
  PALISADE = 5,
  TOWER = 6,
  DOCK = 7,
  BRIDGE = 8,
  HALL = 9,
  CASTLE = 10,
  MOAT = 11,
  ARENA = 12,
  THEATER = 13,
  HOSPITAL = 14,
  LIBRARY = 15,
  COLOSSEUM = 16,
  SHRINE = 17, // 圣树祭坛：信徒供奉、凝聚祈福与疗愈气场
}

// Up to 6 simultaneous dynamic civilizations (3 bits: 0 = neutral, 1..6 = tribe slot)
export type TribeId = 0 | 1 | 2 | 3 | 4 | 5 | 6;

// Civilization Specialties (3 bits) — real integer mechanical modifiers
export enum CivTrait {
  SEAFARER = 0,   // 航海家：造船便宜、船速快、爱跨海殖民
  AGRARIAN = 1,   // 农耕宗：农田成长加速、粮仓充盈
  FORESTRY = 2,   // 林猎手：伐木/狩猎高效、擅驯猎犬
  ARCHITECT = 3,  // 筑城师：建屋/木桥/议事厅耗木更低
  NOMAD = 4,      // 游牧探险：高探索欲、擅开荒立图腾
  VANGUARD = 5,   // 尚武卫士：守卫战力强、擅筑哨塔与栅栏
}

// Diplomatic stance between two civilizations (2 bits)
export enum DiplomacyState {
  NEUTRAL = 0, // 未深交
  TRADE = 1,   // 商贸互通（共享语言与和平往来）
  RIVAL = 2,   // 边境敌对
}

// NPC Role IDs (2 bits)
export enum NpcRole {
  GATHERER = 0,
  BUILDER = 1,
  EXPLORER = 2,
  GUARD = 3,
}

// NPC Finite State Machine states (4 bits)
export enum NpcState {
  WANDER = 0,
  SEEK_FOOD = 1,
  GATHER_WOOD = 2,
  BUILD = 3,
  EXPLORE = 4,
  COMBAT = 5,
  RETURN_HOME = 6,
  REST = 7,
  RAID = 8,
  CELEBRATE = 9,
  WORSHIP = 10, // 朝圣祭拜世界之树
  EXPLOIT = 11, // 唯利是图·盗采世界之树灵脂神木
}

// Rare World Celestial Phenomena (2 bits)
export enum CelestialEvent {
  NONE = 0,
  ECLIPSE = 1,       // 日食/血月：阴翳压境，狼群躁动，族人归巢守火
  METEOR_SHOWER = 2, // 流星雨：丰饶天象，田林增速，催生和平庆典
  AURORA = 3,        // 极光：祥瑞天光，疾疫消退，邦交和缓
}

export const CELESTIAL_META: Record<
  CelestialEvent,
  { name: string; nameEn: string; effect: string }
> = {
  [CelestialEvent.NONE]: { name: '常态天象', nameEn: 'CLEAR SKY', effect: '日月循常' },
  [CelestialEvent.ECLIPSE]: {
    name: '日食血月',
    nameEn: 'SOLAR ECLIPSE',
    effect: '天色晦暗，狼群躁动，百姓早归守火',
  },
  [CelestialEvent.METEOR_SHOWER]: {
    name: '流星骤雨',
    nameEn: 'METEOR SHOWER',
    effect: '星辉落野，农林丰产，城邦兴办欢庆',
  },
  [CelestialEvent.AURORA]: {
    name: '极光垂天',
    nameEn: 'GREAT AURORA',
    effect: '天光涤疫，百病渐消，万邦趋于和睦',
  },
};

export enum DayPhase {
  DAWN = 0, // 晨曦：苏醒外出
  DAY = 1,  // 白昼：劳作、远航与征战
  DUSK = 2, // 暮归：陆续归巢休整
}

export const DAY_CYCLE_TICKS = 360;

export const DAY_PHASE_NAMES: Record<DayPhase, string> = {
  [DayPhase.DAWN]: '晨曦',
  [DayPhase.DAY]: '白昼',
  [DayPhase.DUSK]: '暮归',
};

// Non-human ecosystem species (2 bits)
export enum AnimalSpecies {
  DEER = 0,
  WOLF = 1,
  DOG = 2,
  FISH = 3,
}

// Regional localized weather states (3 bits)
export enum WeatherType {
  CLEAR = 0,
  BREEZE = 1,
  RAIN = 2,
  STORM = 3,
  DROUGHT = 4,
}

// FPGA display view modes cycled by KEY4
export enum ViewMode {
  STANDARD_25D = 0,
  TERRITORY = 1,
  PHEROMONE_HEAT = 2,
  LOCAL_WEATHER = 3,
}

// Camera zoom level
export enum CameraMode {
  LOCAL_8X8 = 0,  // 80x45 tiles @ 8x8 px = 640x360
  GLOBAL_4X4 = 1, // 160x90 tiles @ 4x4 px = 640x360
}

export type ChronicleCategory =
  | 'settlement'
  | 'maritime'
  | 'wildlife'
  | 'weather'
  | 'diplomacy'
  | 'conflict'
  | 'raid'
  | 'fire'
  | 'plague'
  | 'life'
  | 'monarch'
  | 'celestial'
  | 'drought'
  | 'locust'
  | 'festival'
  | 'world_tree';

export interface ChronicleEntry {
  id: number;
  year: number;
  tick: number;
  category: ChronicleCategory;
  tribe: TribeId;
  tx: number;
  ty: number;
  text: string;
  textEn: string;
  major: boolean;
}

export const SIM_RULES = {
  baseHousingPerTotem: 10,
  housingPerHouse: 5,
  housingPerHall: 10,
  housingPerCastle: 18,
  initialNpcsPerTribe: 10,
  maxNpcHp: 100,
  hungerTickInterval: 4,
  hungryThreshold: 145,
  starveThreshold: 245,
  wellFedThreshold: 96,
  eatHungerReduction: 125,
  breedCooldownTicks: 175,
  woodCostHouse: 5,
  woodCostHallUpgrade: 7,
  woodCostCastleUpgrade: 11,
  woodCostFarm: 3,
  woodCostPalisade: 3,
  woodCostTower: 6,
  woodCostDock: 4,
  woodCostBridge: 3,
  woodCostBoat: 6,
  woodCostTotem: 7,
  roadWearThreshold: 14,
  pheromoneDecayInterval: 6,
  pheromoneFoodDeposit: 185,
  pheromoneHomeDeposit: 225,
  pheromoneDangerDeposit: 240,
  resourceRegrowInterval: 20,
  farmGrowthInterval: 14,
  guardDamageBase: 14,
  civilianDamageBase: 6,
  territorySpreadInterval: 8,
  outpostMinDistTiles: 16,
  maxTotemsPerTribe: 6,
  weatherUpdateInterval: 90,
  maxBoatsPerTribe: 5,
  maxDogsPerTribe: 5,
  // Birth / Aging / Disease / Rest / Arson / Siege rules (pure integer)
  npcChildAgeTicks: 110,
  npcElderAgeTicks: 1100,
  npcMaxAgeTicks: 1600,
  animalMaxAgeTicks: 1250,
  treeMaxAgeTicks: 2200,
  restTriggerEnergy: 65,
  restWakeEnergy: 220,
  fireUpdateInterval: 10,
  castleArrowRange: 5,
  castleArrowInterval: 18,
  // Grand Castle Moat, Peace Civic Venues, Monarchs & World Disasters
  woodCostArena: 8,
  woodCostTheater: 8,
  woodCostHospital: 7,
  woodCostLibrary: 8,
  woodCostColosseum: 10,
  woodCostShrine: 6,
  monarchMinPop: 14,
  celestialIntervalTicks: 780,
  celestialDurationTicks: 190,
  locustDurationTicks: 210,
  greatDroughtDurationTicks: 240,
  // Living World Tree lifecycle, absorption & ideological rules (pure integer)
  worldTreeInitialVitality: 90,
  worldTreeMaxVitality: 1000,
  worldTreePulseInterval: 24,
  worldTreeExploitWoodGain: 6,
  worldTreeExploitFoodGain: 4,
  worldTreeExploitVitalityDrain: 14,
  worldTreeWorshipVitalityGain: 12,
} as const;

// Procedural Chinese & Compact FPGA English Civilization Naming ROM tables (deterministic via LFSR)
export const TRIBE_PREFIXES = [
  '赤炎', '沧澜', '金穗', '青林', '紫霞', '霜狼',
  '曦海', '岳川', '星帆', '玄石', '苍原', '云泽',
  '白鹭', '晨风', '磐山', '赤松', '明溪', '暮雪',
] as const;

export const TRIBE_PREFIXES_EN = [
  'EMBER', 'TIDAL', 'GOLD', 'VERDANT', 'VIOLET', 'FROST',
  'DAWN', 'CREST', 'STAR', 'OBSID', 'STEPPE', 'MIST',
  'HERON', 'GALE', 'IRON', 'PINE', 'BROOK', 'SNOW',
] as const;

export const TRIBE_SUFFIXES = ['部', '氏', '邦', '族', '盟', '国'] as const;
export const TRIBE_SUFFIXES_EN = ['CLAN', 'HOUSE', 'LEAGUE', 'TRIBE', 'UNION', 'REALM'] as const;

export const MONARCH_NAMES_ZH = [
  '昭明', '玄策', '沧溟', '青梧', '赤羽', '星澜',
  '景和', '磐岳', '清霜', '曦曜', '云帆', '鸿轩',
] as const;

export const MONARCH_NAMES_EN = [
  'ALDRIC', 'CAELUM', 'SOLON', 'VEREN', 'TORIN', 'LYRA',
  'ORION', 'MARCUS', 'SYLVIA', 'THERON', 'AURELIA', 'DARIUS',
] as const;

export const MONARCH_EPITHETS_ZH = [
  '筑城之王', '和平之王', '航海之王', '丰年之王', '雄狮之王', '圣明之王',
] as const;

export const MONARCH_EPITHETS_EN = [
  'THE BUILDER', 'THE PEACEMAKER', 'THE NAVIGATOR', 'THE BOUNTIFUL', 'THE LION', 'THE WISE',
] as const;

export const LANGUAGE_NAMES = [
  '古炎语', '潮汐语', '原野语', '林风语', '星霜语', '岩脉语',
  '云泽语', '沧海语', '赤松语', '晨曦语', '青川语', '雪岭语',
] as const;

export const CIV_TRAIT_META: Record<CivTrait, { name: string; desc: string }> = {
  [CivTrait.SEAFARER]: { name: '航海家', desc: '造船省木、顺风提速、热衷跨海建埠' },
  [CivTrait.AGRARIAN]: { name: '农耕宗', desc: '农田丰产增速、人口稳健繁衍' },
  [CivTrait.FORESTRY]: { name: '林猎手', desc: '擅伐木狩猎与驯犬、林地复苏快' },
  [CivTrait.ARCHITECT]: { name: '筑城师', desc: '建屋修桥议事厅省木、城防坚固' },
  [CivTrait.NOMAD]: { name: '游牧探险', desc: '高探索欲、脚步轻快、擅远征开荒' },
  [CivTrait.VANGUARD]: { name: '尚武卫士', desc: '守卫骁勇善战、重边防哨塔' },
};

export const DIPLOMACY_NAMES: Record<DiplomacyState, string> = {
  [DiplomacyState.NEUTRAL]: '中立',
  [DiplomacyState.TRADE]: '通商互通',
  [DiplomacyState.RIVAL]: '边境敌对',
};

export const TERRAIN_NAMES: Record<Terrain, string> = {
  [Terrain.DEEP_WATER]: '深海',
  [Terrain.SHALLOW_WATER]: '浅海',
  [Terrain.SAND]: '沙滩',
  [Terrain.GRASS]: '草地',
  [Terrain.FERTILE]: '沃土',
  [Terrain.ROCK]: '岩山',
};

export const RESOURCE_NAMES: Record<ResourceType, string> = {
  [ResourceType.NONE]: '无',
  [ResourceType.TREE]: '森林',
  [ResourceType.BERRY]: '浆果丛',
  [ResourceType.ORE]: '矿脉',
  [ResourceType.STUMP]: '树桩',
  [ResourceType.WORLD_TREE]: '世界之树',
};

export const BUILDING_NAMES: Record<BuildingType, string> = {
  [BuildingType.NONE]: '无',
  [BuildingType.ROAD]: '土路',
  [BuildingType.TOTEM]: '营火图腾',
  [BuildingType.HOUSE]: '木屋',
  [BuildingType.FARM]: '农田',
  [BuildingType.PALISADE]: '木栅栏',
  [BuildingType.TOWER]: '哨塔',
  [BuildingType.DOCK]: '木码头',
  [BuildingType.BRIDGE]: '木桥',
  [BuildingType.HALL]: '议事厅',
  [BuildingType.CASTLE]: '巨石城堡',
  [BuildingType.MOAT]: '护城河',
  [BuildingType.ARENA]: '运动场',
  [BuildingType.THEATER]: '游艺剧场',
  [BuildingType.HOSPITAL]: '医馆医院',
  [BuildingType.LIBRARY]: '藏书图书馆',
  [BuildingType.COLOSSEUM]: '斗兽场',
  [BuildingType.SHRINE]: '圣树祭坛',
};

export const VIEW_MODE_NAMES: Record<ViewMode, string> = {
  [ViewMode.STANDARD_25D]: '2.5D 像素',
  [ViewMode.TERRITORY]: '阵营领地',
  [ViewMode.PHEROMONE_HEAT]: '信息素热力',
  [ViewMode.LOCAL_WEATHER]: '局部气象',
};

export const ROLE_NAMES: Record<NpcRole, string> = {
  [NpcRole.GATHERER]: '采集者',
  [NpcRole.BUILDER]: '工匠',
  [NpcRole.EXPLORER]: '探险者',
  [NpcRole.GUARD]: '守卫',
};

export const ANIMAL_NAMES: Record<AnimalSpecies, string> = {
  [AnimalSpecies.DEER]: '林鹿',
  [AnimalSpecies.WOLF]: '孤狼',
  [AnimalSpecies.DOG]: '驯犬',
  [AnimalSpecies.FISH]: '鱼群',
};

export const WEATHER_META: Record<WeatherType, { name: string; effect: string }> = {
  [WeatherType.CLEAR]: { name: '晴朗', effect: '风平浪静，农牧均衡生长' },
  [WeatherType.BREEZE]: { name: '和风', effect: '林木加速萌发，帆船顺风提速' },
  [WeatherType.RAIN]: { name: '细雨', effect: '局部农田与浆果生长提速 2 倍' },
  [WeatherType.STORM]: { name: '雷暴', effect: '暴雨润田，高地偶发闪电火花' },
  [WeatherType.DROUGHT]: { name: '旱季', effect: '农作放缓，部落更依赖渔业与狩猎' },
};

// Region names for the 8x5 weather grid (N/Mid/S x W/Mid/E)
export function getRegionNameZh(tx: number, ty: number): string {
  const horiz = tx < 53 ? '西部' : tx > 106 ? '东部' : '中部';
  const vert = ty < 30 ? '北' : ty > 60 ? '南' : '';
  if (vert === '') return horiz === '中部' ? '中央腹地' : `${horiz}沿岸`;
  if (horiz === '中部') return `${vert}部地区`;
  return `${horiz[0]}${vert}地区`;
}
