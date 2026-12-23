import {
  ANIMAL_NAMES,
  AnimalSpecies,
  BUILDING_NAMES,
  BuildingType,
  CELESTIAL_META,
  CIV_TRAIT_META,
  CelestialEvent,
  ChronicleCategory,
  ChronicleEntry,
  CivTrait,
  DAY_CYCLE_TICKS,
  DayPhase,
  DiplomacyState,
  FP_HALF_TILE,
  FP_ONE_TILE,
  FP_SHIFT,
  GRID_CELLS,
  GRID_H,
  GRID_W,
  LANGUAGE_NAMES,
  MAX_ANIMALS,
  MAX_BOATS,
  MAX_CHRONICLE,
  MAX_NPCS,
  MAX_PARTICLES,
  MAX_TRIBES,
  MONARCH_EPITHETS_EN,
  MONARCH_EPITHETS_ZH,
  MONARCH_NAMES_EN,
  MONARCH_NAMES_ZH,
  NpcRole,
  NpcState,
  PHER_CELLS,
  PHER_H,
  PHER_W,
  ROLE_NAMES,
  ResourceType,
  SIM_RULES,
  TRIBE_PREFIXES,
  TRIBE_PREFIXES_EN,
  TRIBE_SUFFIXES,
  TRIBE_SUFFIXES_EN,
  TICKS_PER_YEAR,
  Terrain,
  TreeSpecies,
  TreeStage,
  TribeId,
  WEATHER_CELLS,
  WEATHER_H,
  WEATHER_META,
  WEATHER_W,
  WORLD_MAX_X,
  WORLD_MAX_Y,
  WORLD_STYLE_NAMES,
  WORLD_TREE_AURA_RADIUS,
  WORLD_TREE_STAGE_NAMES_EN,
  WORLD_TREE_STAGE_NAMES_ZH,
  WORLD_TREE_STAGE_THRESHOLDS,
  WeatherType,
  WorldMapStyle,
  getRegionNameZh,
} from './constants';
import { Lfsr32, sanitizeSeed } from './lfsr';

export interface TribeStats {
  tribe: TribeId;
  active: boolean;
  name: string;
  nameEn: string;
  language: string;
  trait: CivTrait;
  traitName: string;
  traitDesc: string;
  era: string;
  kingName: string;
  kingNameEn: string;
  population: number;
  housingCap: number;
  totems: number;
  houses: number;
  halls: number;
  castles: number;
  moats: number;
  arenas: number;
  theaters: number;
  hospitals: number;
  libraries: number;
  colosseums: number;
  shrines: number;
  bridges: number;
  treeAttitude: number;
  farms: number;
  docks: number;
  boats: number;
  dogs: number;
  defenses: number;
  territoryTiles: number;
  foodStock: number;
  woodStock: number;
  births: number;
  deaths: number;
  skirmishes: number;
  raids: number;
  sickCount: number;
  restingCount: number;
  alliesCount: number;
  rivalsCount: number;
  capitalX: number;
  capitalY: number;
}

export interface TileInspectInfo {
  tx: number;
  ty: number;
  regionName: string;
  localWeather: WeatherType;
  terrain: Terrain;
  elevation: number;
  resourceType: ResourceType;
  resourceAmt: number;
  treeSpecies: TreeSpecies;
  treeStage: TreeStage | -1;
  building: BuildingType;
  fire: number;
  owner: TribeId;
  ownerName: string;
  territory: TribeId;
  pherFood: number;
  pherHomeMax: number;
  pherDanger: number;
  npcCount: number;
  sampleNpcRole: NpcRole | -1;
  sampleNpcTribe: TribeId;
  sampleNpcTribeName: string;
  sampleNpcHp: number;
  sampleNpcHunger: number;
  sampleNpcAge: number;
  sampleNpcEnergy: number;
  sampleNpcSick: number;
  sampleNpcState: NpcState | -1;
  sampleAnimalSpecies: AnimalSpecies | -1;
  sampleAnimalTribe: TribeId;
  sampleAnimalTribeName: string;
  hasBoatTribe: TribeId;
  hasBoatTribeName: string;
}

export interface SimSummary {
  seed: number;
  tick: number;
  year: number;
  dayPhase: DayPhase;
  worldStyle: WorldMapStyle;
  worldTreeX: number;
  worldTreeY: number;
  worldTreeVitality: number;
  worldTreeStage: number;
  worldTreeWrath: number;
  worldTreeAbsorbed: number;
  worldTreeOfferings: number;
  worldTreeExploits: number;
  totalWorshippers: number;
  totalExploiters: number;
  shrineCount: number;
  totalPop: number;
  totalCreatures: number;
  ecologicalCapacity: number;
  ecologicalLoadPct: number;
  reproLock: boolean;
  activeTribeCount: number;
  dominantWeather: WeatherType;
  weatherCounts: [number, number, number, number, number];
  celestialEvent: CelestialEvent;
  locustActive: boolean;
  greatDroughtActive: boolean;
  worldAtPeace: boolean;
  deerCount: number;
  wolfCount: number;
  dogCount: number;
  fishCount: number;
  boatCount: number;
  activeFires: number;
  sickNpcs: number;
  restingNpcs: number;
  castleCount: number;
  moatCount: number;
  arenaCount: number;
  theaterCount: number;
  hospitalCount: number;
  libraryCount: number;
  colosseumCount: number;
  bridgeCount: number;
  liveSubtitle: string;
  liveSubtitleEn: string;
  liveSubtitleTribe: TribeId;
  chronicle: ChronicleEntry[];
  tribes: TribeStats[];
}

const DX4 = [1, -1, 0, 0] as const;
const DY4 = [0, 0, 1, -1] as const;

export function packGenes(explore: number, diligence: number, breed: number, aggression: number): number {
  return (
    ((explore & 0xf) |
      ((diligence & 0xf) << 4) |
      ((breed & 0xf) << 8) |
      ((aggression & 0xf) << 12)) &
    0xffff
  );
}

export function getGeneExplore(genes: number): number {
  return genes & 0xf;
}
export function getGeneDiligence(genes: number): number {
  return (genes >> 4) & 0xf;
}
export function getGeneBreed(genes: number): number {
  return (genes >> 8) & 0xf;
}
export function getGeneAggression(genes: number): number {
  return (genes >> 12) & 0xf;
}

export function isWalkableTerrain(t: Terrain): boolean {
  return t === Terrain.SAND || t === Terrain.GRASS || t === Terrain.FERTILE;
}

export function isWaterTerrain(t: Terrain): boolean {
  return t === Terrain.DEEP_WATER || t === Terrain.SHALLOW_WATER;
}

export function isFlatBuildableTerrain(t: Terrain): boolean {
  return t === Terrain.SAND || t === Terrain.GRASS || t === Terrain.FERTILE;
}

export function tileToWeatherIdx(tx: number, ty: number): number {
  const wx = Math.min(WEATHER_W - 1, (tx / 20) | 0);
  const wy = Math.min(WEATHER_H - 1, (ty / 18) | 0);
  return wy * WEATHER_W + wx;
}

export function tileToPherIdx(tx: number, ty: number): number {
  return (ty >> 1) * PHER_W + (tx >> 1);
}

/**
 * Pure-integer 160x90 ecosystem civilization world designed for Xilinx Artix-7 XC7A35T BRAM.
 * Supports 4-6 self-named procedural civilizations (languages, specialties, diplomacy),
 * 40 regional localized weather zones, wildlife food web, seafaring & overseas colonization.
 */
export class SimWorld {
  public seed: number;
  public lfsr: Lfsr32;
  public tick: number = 0;
  public reproLock: boolean = false;

  // Regional 8x5 localized weather field (40 atmospheric zones)
  public weatherGrid = new Uint8Array(WEATHER_CELLS);
  public weatherMoisture = new Uint8Array(WEATHER_CELLS);
  public weatherTemp = new Uint8Array(WEATHER_CELLS);
  public lightningZone: number = -1;
  public lightningFlash: number = 0;

  // 160x90 Grid BRAM arrays (14,400 cells)
  public terrain = new Uint8Array(GRID_CELLS);
  public elevation = new Uint8Array(GRID_CELLS);    // 3 bits (0..7) for crisp 2.5D cliff ledges & plateaus
  public decorVariant = new Uint8Array(GRID_CELLS);
  public resourceType = new Uint8Array(GRID_CELLS);
  public resourceAmt = new Uint8Array(GRID_CELLS);
  public treeSpecies = new Uint8Array(GRID_CELLS);  // 2 bits (0..3): Oak / Pine / Maple / Blossom
  public building = new Uint8Array(GRID_CELLS);
  public owner = new Uint8Array(GRID_CELLS);
  public territory = new Uint8Array(GRID_CELLS);
  public territoryStr = new Uint8Array(GRID_CELLS);
  public roadWear = new Uint8Array(GRID_CELLS);
  public farmGrowth = new Uint8Array(GRID_CELLS);
  public buildingHp = new Uint8Array(GRID_CELLS);
  public tileFire = new Uint8Array(GRID_CELLS);   // 0=none, 1..7 active fire intensity
  public treeAge = new Uint16Array(GRID_CELLS);   // plant aging lifecycle counter

  // World Geography Archetype & Living Sacred World Tree state registers
  public worldStyle: WorldMapStyle = WorldMapStyle.CRESCENT_CALDERA;
  public worldTreeX: number = 0;
  public worldTreeY: number = 0;
  public worldTreeVitality: number = SIM_RULES.worldTreeInitialVitality;
  public worldTreeStage: number = 0;
  public worldTreeWrath: number = 0;
  public worldTreeAbsorbed: number = 0;
  public worldTreeOfferings: number = 0;
  public worldTreeExploits: number = 0;
  public lastExploitTribe: TribeId = 0;
  public lastExploitTick: number = -999;

  // Half-resolution 80x45 pheromone BRAM (3,600 macro-cells, 6 tribe home channels)
  public pherFood = new Uint8Array(PHER_CELLS);
  public pherFoodTmp = new Uint8Array(PHER_CELLS);
  public pherDanger = new Uint8Array(PHER_CELLS);
  public pherDangerTmp = new Uint8Array(PHER_CELLS);
  public pherHome = new Uint8Array(PHER_CELLS * MAX_TRIBES);
  public pherHomeTmp = new Uint8Array(PHER_CELLS * MAX_TRIBES);

  // Spatial lookup linked list per tile (14,400 heads + 512 next pointers)
  public tileNpcHead = new Int16Array(GRID_CELLS);
  public npcNextInTile = new Int16Array(MAX_NPCS);

  // Human NPC SoA Pool (MAX_NPCS = 512)
  public npcAlive = new Uint8Array(MAX_NPCS);
  public npcX = new Int16Array(MAX_NPCS);
  public npcY = new Int16Array(MAX_NPCS);
  public npcVx = new Int8Array(MAX_NPCS);
  public npcVy = new Int8Array(MAX_NPCS);
  public npcFacing = new Uint8Array(MAX_NPCS);
  public npcAnim = new Uint8Array(MAX_NPCS);
  public npcHp = new Uint8Array(MAX_NPCS);
  public npcHunger = new Uint8Array(MAX_NPCS);
  public npcWood = new Uint8Array(MAX_NPCS);
  public npcFood = new Uint8Array(MAX_NPCS);
  public npcTribe = new Uint8Array(MAX_NPCS);
  public npcRole = new Uint8Array(MAX_NPCS);
  public npcGenes = new Uint16Array(MAX_NPCS);
  public npcState = new Uint8Array(MAX_NPCS);
  public npcCooldown = new Uint8Array(MAX_NPCS);
  public npcFlash = new Uint8Array(MAX_NPCS);
  public npcStepTimer = new Uint8Array(MAX_NPCS);
  public npcAge = new Uint16Array(MAX_NPCS);      // Birth -> Child -> Adult -> Elder -> Natural Death
  public npcEnergy = new Uint8Array(MAX_NPCS);    // 0..255 stamina; low triggers Return Home & Rest
  public npcSick = new Uint8Array(MAX_NPCS);      // 0=healthy, 1..255 illness severity/duration

  // Wildlife & Tamed Hound SoA Pool (MAX_ANIMALS = 128)
  public animAlive = new Uint8Array(MAX_ANIMALS);
  public animSpecies = new Uint8Array(MAX_ANIMALS);
  public animTribe = new Uint8Array(MAX_ANIMALS);
  public animX = new Int16Array(MAX_ANIMALS);
  public animY = new Int16Array(MAX_ANIMALS);
  public animVx = new Int8Array(MAX_ANIMALS);
  public animVy = new Int8Array(MAX_ANIMALS);
  public animFacing = new Uint8Array(MAX_ANIMALS);
  public animPhase = new Uint8Array(MAX_ANIMALS);
  public animHp = new Uint8Array(MAX_ANIMALS);
  public animTimer = new Uint8Array(MAX_ANIMALS);
  public animFlash = new Uint8Array(MAX_ANIMALS);
  public animAge = new Uint16Array(MAX_ANIMALS);
  public animHunger = new Uint8Array(MAX_ANIMALS);
  public animSick = new Uint8Array(MAX_ANIMALS);

  // Sailboat Fleet SoA Pool (MAX_BOATS = 32)
  public boatAlive = new Uint8Array(MAX_BOATS);
  public boatTribe = new Uint8Array(MAX_BOATS);
  public boatX = new Int16Array(MAX_BOATS);
  public boatY = new Int16Array(MAX_BOATS);
  public boatVx = new Int8Array(MAX_BOATS);
  public boatVy = new Int8Array(MAX_BOATS);
  public boatFacing = new Uint8Array(MAX_BOATS);
  public boatVoyageTicks = new Uint16Array(MAX_BOATS);
  public boatFishCargo = new Uint8Array(MAX_BOATS);
  public boatCrewGenes = new Uint16Array(MAX_BOATS);
  public boatTimer = new Uint8Array(MAX_BOATS);

  // Integer pixel particle ring buffer (world pixel coords [0..1279, 0..719])
  public partX = new Int16Array(MAX_PARTICLES);
  public partY = new Int16Array(MAX_PARTICLES);
  public partVx = new Int8Array(MAX_PARTICLES);
  public partVy = new Int8Array(MAX_PARTICLES);
  public partLife = new Uint8Array(MAX_PARTICLES);
  public partColor = new Uint8Array(MAX_PARTICLES);
  public partCursor: number = 0;

  // Dynamic Civilizations Registry (slots 1..6; index 0 = neutral)
  public activeTribeCount: number = 0;
  public tribeActive = new Uint8Array(MAX_TRIBES + 1);
  public tribeNames: string[] = ['无主荒野', '', '', '', '', '', ''];
  public tribeNamesEn: string[] = ['WILD', '', '', '', '', '', ''];
  public tribeLangNames: string[] = ['无', '', '', '', '', '', ''];
  public tribeTrait = new Uint8Array(MAX_TRIBES + 1);
  public tribeCapitalX = new Uint8Array(MAX_TRIBES + 1);
  public tribeCapitalY = new Uint8Array(MAX_TRIBES + 1);

  // Elected Monarch Registry (King per civilization — wears golden pixel crown!)
  public tribeKingId = new Int16Array(MAX_TRIBES + 1).fill(-1);
  public tribeKingNameZh: string[] = ['', '', '', '', '', '', ''];
  public tribeKingNameEn: string[] = ['', '', '', '', '', '', ''];

  // World-Scale Historical Phenomenon Registers (compact FPGA registers, ~24 bytes total)
  public celestialEvent: CelestialEvent = CelestialEvent.NONE;
  public celestialTimer: number = 0;
  public greatDroughtTimer: number = 0;
  public locustActive: boolean = false;
  public locustX: number = 0; // Q9.4 fixed-point
  public locustY: number = 0;
  public locustVx: number = 0;
  public locustVy: number = 0;
  public locustTimer: number = 0;

  // 7x7 Diplomacy & Language Affinity matrices
  public diplomacy = new Uint8Array((MAX_TRIBES + 1) * (MAX_TRIBES + 1));
  public langAffinity = new Uint8Array((MAX_TRIBES + 1) * (MAX_TRIBES + 1));

  // Per-tribe runtime counters
  public tribeFoodStock = new Int32Array(MAX_TRIBES + 1);
  public tribeWoodStock = new Int32Array(MAX_TRIBES + 1);
  public tribePop = new Int16Array(MAX_TRIBES + 1);
  public tribeHousingCap = new Int16Array(MAX_TRIBES + 1);
  public tribeTotems = new Int16Array(MAX_TRIBES + 1);
  public tribeHouses = new Int16Array(MAX_TRIBES + 1);
  public tribeHalls = new Int16Array(MAX_TRIBES + 1);
  public tribeCastles = new Int16Array(MAX_TRIBES + 1);
  public tribeMoats = new Int16Array(MAX_TRIBES + 1);
  public tribeArenas = new Int16Array(MAX_TRIBES + 1);
  public tribeTheaters = new Int16Array(MAX_TRIBES + 1);
  public tribeHospitals = new Int16Array(MAX_TRIBES + 1);
  public tribeLibraries = new Int16Array(MAX_TRIBES + 1);
  public tribeColosseums = new Int16Array(MAX_TRIBES + 1);
  public tribeShrines = new Int16Array(MAX_TRIBES + 1);
  public tribeBridges = new Int16Array(MAX_TRIBES + 1);
  public tribeTreeAttitude = new Int8Array(MAX_TRIBES + 1); // -100..+100 (+Devout Pilgrim, -Greedy Exploiter)
  public tribeFarms = new Int16Array(MAX_TRIBES + 1);
  public tribeDocks = new Int16Array(MAX_TRIBES + 1);
  public tribeBoats = new Int16Array(MAX_TRIBES + 1);
  public tribeDogs = new Int16Array(MAX_TRIBES + 1);
  public tribeDefenses = new Int16Array(MAX_TRIBES + 1);
  public tribeTerritoryCount = new Int16Array(MAX_TRIBES + 1);
  public tribeBirths = new Int32Array(MAX_TRIBES + 1);
  public tribeDeaths = new Int32Array(MAX_TRIBES + 1);
  public tribeSkirmishes = new Int32Array(MAX_TRIBES + 1);
  public tribeRaids = new Int32Array(MAX_TRIBES + 1);
  public tribeSick = new Int16Array(MAX_TRIBES + 1);
  public tribeResting = new Int16Array(MAX_TRIBES + 1);

  public totalPop: number = 0;
  public totalCreatures: number = 0;
  public ecologicalCapacity: number = 480;
  public ecologicalLoadPct: number = 25;
  public deerCount: number = 0;
  public wolfCount: number = 0;
  public dogCount: number = 0;
  public fishCount: number = 0;
  public boatCount: number = 0;
  public activeFires: number = 0;
  public totalSickNpcs: number = 0;
  public totalRestingNpcs: number = 0;
  public totalWorshippers: number = 0;
  public totalExploiters: number = 0;
  public totalCastles: number = 0;
  public totalMoats: number = 0;
  public totalArenas: number = 0;
  public totalTheaters: number = 0;
  public totalHospitals: number = 0;
  public totalLibraries: number = 0;
  public totalColosseums: number = 0;
  public totalShrines: number = 0;
  public totalBridges: number = 0;
  public worldAtPeace: boolean = true;

  // Bilingual Live Subtitle (Chinese + FPGA 5x7 ASCII English) & World Annals
  public chronicle: ChronicleEntry[] = [];
  private nextChronicleId: number = 1;
  private lastChronicleTickByCat: Record<ChronicleCategory, number> = {
    settlement: -100,
    maritime: -100,
    wildlife: -100,
    weather: -100,
    diplomacy: -100,
    conflict: -100,
    raid: -100,
    fire: -100,
    plague: -100,
    life: -100,
    monarch: -100,
    celestial: -100,
    drought: -100,
    locust: -100,
    festival: -100,
    world_tree: -100,
  };
  public liveSubtitle: string = '晨曦初照，多个原生氏族正在广袤大陆上燃起营火。';
  public liveSubtitleEn: string = 'DAWN OF A NEW ERA: TRIBES KINDLE HEARTH FIRES ACROSS THE REALM.';
  public liveSubtitleTribe: TribeId = 0;
  private lastSubtitleTick: number = 0;

  constructor(seed: number) {
    this.seed = sanitizeSeed(seed);
    this.lfsr = new Lfsr32(this.seed);
    this.reset(this.seed);
  }

  public reset(newSeed: number): void {
    this.seed = sanitizeSeed(newSeed);
    this.lfsr.reset(this.seed);
    this.tick = 0;

    this.lightningZone = -1;
    this.lightningFlash = 0;

    this.terrain.fill(0);
    this.elevation.fill(0);
    this.decorVariant.fill(0);
    this.resourceType.fill(0);
    this.resourceAmt.fill(0);
    this.treeSpecies.fill(0);
    this.building.fill(0);
    this.owner.fill(0);
    this.territory.fill(0);
    this.territoryStr.fill(0);
    this.roadWear.fill(0);
    this.farmGrowth.fill(0);
    this.buildingHp.fill(0);
    this.tileFire.fill(0);
    this.treeAge.fill(0);
    this.worldTreeX = 0;
    this.worldTreeY = 0;
    this.worldTreeVitality = SIM_RULES.worldTreeInitialVitality;
    this.worldTreeStage = 0;
    this.worldTreeWrath = 0;
    this.worldTreeAbsorbed = 0;
    this.worldTreeOfferings = 0;
    this.worldTreeExploits = 0;
    this.lastExploitTribe = 0;
    this.lastExploitTick = -999;
    this.pherFood.fill(0);
    this.pherDanger.fill(0);
    this.pherHome.fill(0);

    this.npcAlive.fill(0);
    this.npcAge.fill(0);
    this.npcEnergy.fill(220);
    this.npcSick.fill(0);
    this.animAlive.fill(0);
    this.animAge.fill(0);
    this.animHunger.fill(30);
    this.animSick.fill(0);
    this.boatAlive.fill(0);
    this.partLife.fill(0);
    this.partCursor = 0;
    this.tileNpcHead.fill(-1);
    this.npcNextInTile.fill(-1);

    this.activeTribeCount = 0;
    this.tribeActive.fill(0);
    this.tribeNames = ['无主荒野', '', '', '', '', '', ''];
    this.tribeNamesEn = ['WILD', '', '', '', '', '', ''];
    this.tribeLangNames = ['无', '', '', '', '', '', ''];
    this.tribeTrait.fill(0);
    this.tribeCapitalX.fill(GRID_W >> 1);
    this.tribeCapitalY.fill(GRID_H >> 1);
    this.tribeKingId.fill(-1);
    this.tribeKingNameZh = ['', '', '', '', '', '', ''];
    this.tribeKingNameEn = ['', '', '', '', '', '', ''];

    this.celestialEvent = CelestialEvent.NONE;
    this.celestialTimer = 0;
    this.greatDroughtTimer = 0;
    this.locustActive = false;
    this.locustX = 0;
    this.locustY = 0;
    this.locustVx = 0;
    this.locustVy = 0;
    this.locustTimer = 0;

    this.diplomacy.fill(DiplomacyState.NEUTRAL);
    this.langAffinity.fill(0);

    this.tribeFoodStock.fill(0);
    this.tribeWoodStock.fill(0);
    this.tribePop.fill(0);
    this.tribeHousingCap.fill(0);
    this.tribeTotems.fill(0);
    this.tribeHouses.fill(0);
    this.tribeHalls.fill(0);
    this.tribeCastles.fill(0);
    this.tribeMoats.fill(0);
    this.tribeArenas.fill(0);
    this.tribeTheaters.fill(0);
    this.tribeHospitals.fill(0);
    this.tribeLibraries.fill(0);
    this.tribeColosseums.fill(0);
    this.tribeShrines.fill(0);
    this.tribeBridges.fill(0);
    this.tribeTreeAttitude.fill(0);
    this.tribeFarms.fill(0);
    this.tribeDocks.fill(0);
    this.tribeBoats.fill(0);
    this.tribeDogs.fill(0);
    this.tribeDefenses.fill(0);
    this.tribeTerritoryCount.fill(0);
    this.tribeBirths.fill(0);
    this.tribeDeaths.fill(0);
    this.tribeSkirmishes.fill(0);
    this.tribeRaids.fill(0);
    this.tribeSick.fill(0);
    this.tribeResting.fill(0);
    this.totalPop = 0;
    this.totalCreatures = 0;
    this.ecologicalCapacity = 480;
    this.ecologicalLoadPct = 25;
    this.activeFires = 0;
    this.totalSickNpcs = 0;
    this.totalRestingNpcs = 0;
    this.totalWorshippers = 0;
    this.totalExploiters = 0;
    this.totalCastles = 0;
    this.totalMoats = 0;
    this.totalArenas = 0;
    this.totalTheaters = 0;
    this.totalHospitals = 0;
    this.totalLibraries = 0;
    this.totalColosseums = 0;
    this.totalShrines = 0;
    this.totalBridges = 0;
    this.worldAtPeace = true;

    this.chronicle = [];
    this.nextChronicleId = 1;
    this.lastChronicleTickByCat = {
      settlement: -100,
      maritime: -100,
      wildlife: -100,
      weather: -100,
      diplomacy: -100,
      conflict: -100,
      raid: -100,
      fire: -100,
      plague: -100,
      life: -100,
      monarch: -100,
      celestial: -100,
      drought: -100,
      locust: -100,
      festival: -100,
      world_tree: -100,
    };
    this.lastSubtitleTick = 0;

    this.generateMap();
    this.initRegionalWeather();
    this.placeStartingCivilizations();
    this.rebuildTileNpcIndex();
    this.spawnInitialWildlife();
    this.recomputeCounts();
    this.seedInitialPheromones();

    const names: string[] = [];
    const namesEn: string[] = [];
    for (let t = 1; t <= MAX_TRIBES; t++) {
      if (this.tribeActive[t]) {
        names.push(this.tribeNames[t]);
        namesEn.push(this.tribeNamesEn[t]);
      }
    }
    const styleMeta = WORLD_STYLE_NAMES[this.worldStyle];
    const genesisMsg = `新世界「${styleMeta.zh}」纪元开启：世界之树矗立于 (${this.worldTreeX},${this.worldTreeY})，${names.join('、')} 等 ${names.length} 个文明点燃营火。`;
    const genesisEn = `Y0 ${styleMeta.en}: WORLD TREE AT (${this.worldTreeX},${this.worldTreeY}); ${names.length} REALMS RISE.`;
    this.liveSubtitle = genesisMsg;
    this.liveSubtitleEn = genesisEn;
    this.liveSubtitleTribe = 0;
    this.pushChronicle('settlement', 0, this.worldTreeX || (GRID_W >> 1), this.worldTreeY || (GRID_H >> 1), genesisMsg, true, genesisEn, true);
  }

  private rebuildTileNpcIndex(): void {
    this.tileNpcHead.fill(-1);
    for (let id = 0; id < MAX_NPCS; id++) {
      if (this.npcAlive[id] === 0) continue;
      const tx = this.npcX[id] >> FP_SHIFT;
      const ty = this.npcY[id] >> FP_SHIFT;
      const cell = ty * GRID_W + tx;
      this.npcNextInTile[id] = this.tileNpcHead[cell];
      this.tileNpcHead[cell] = id;
    }
  }

  public getTreeStageAt(cell: number): TreeStage {
    const amt = this.resourceAmt[cell];
    if (amt < 5) return TreeStage.SAPLING;
    const age = this.treeAge[cell];
    const sp = this.treeSpecies[cell] as TreeSpecies;
    const tx = cell % GRID_W;
    const ty = (cell / GRID_W) | 0;
    const isDry = this.getLocalWeatherAt(tx, ty) === WeatherType.DROUGHT;
    if (age >= 1750 || (isDry && sp !== TreeSpecies.PINE && age >= 950)) {
      return TreeStage.SHEDDING;
    }
    if (age >= 1050) return TreeStage.ANCIENT;
    return TreeStage.MATURE;
  }

  public getTribeName(tribe: TribeId): string {
    return this.tribeNames[tribe] || '无主荒野';
  }

  public getLocalWeatherAt(tx: number, ty: number): WeatherType {
    return this.weatherGrid[tileToWeatherIdx(tx, ty)] as WeatherType;
  }

  public getDiplomacy(a: TribeId, b: TribeId): DiplomacyState {
    if (a === 0 || b === 0 || a === b) return DiplomacyState.NEUTRAL;
    return this.diplomacy[a * (MAX_TRIBES + 1) + b] as DiplomacyState;
  }

  private setDiplomacy(a: TribeId, b: TribeId, state: DiplomacyState): void {
    this.diplomacy[a * (MAX_TRIBES + 1) + b] = state;
    this.diplomacy[b * (MAX_TRIBES + 1) + a] = state;
  }

  private defaultEnglishAnnals(
    category: ChronicleCategory,
    tribe: TribeId,
    tx: number,
    ty: number
  ): string {
    const tEn = tribe > 0 ? this.tribeNamesEn[tribe] || `TRIBE ${tribe}` : 'WORLD';
    const coord = `(${tx},${ty})`;
    switch (category) {
      case 'monarch':
        return `${tEn} CROWNED A NEW MONARCH AT ${coord}!`;
      case 'celestial':
        return `CELESTIAL OMEN: ${CELESTIAL_META[this.celestialEvent].nameEn} OVER THE LAND!`;
      case 'drought':
        return `GREAT DROUGHT PARCHES THE CONTINENT!`;
      case 'locust':
        return `LOCUST SWARM INVADES FIELDS NEAR ${coord}!`;
      case 'festival':
        return `${tEn} CELEBRATES PEACE & CIVIC GAMES AT ${coord}!`;
      case 'diplomacy':
        return `${tEn} FORGED A PEACEFUL TRADE PACT AT ${coord}.`;
      case 'maritime':
        return `${tEn} LAUNCHED A VOYAGE FROM PORT ${coord}.`;
      case 'raid':
        return `${tEn} RAIDERS LOOTED & TORCHED ${coord}!`;
      case 'fire':
        return `WILDFIRE BLAZES NEAR ${coord}!`;
      case 'plague':
        return `PLAGUE OUTBREAK REPORTED AT ${tEn} ${coord}.`;
      case 'conflict':
        return `BORDER SKIRMISH: ${tEn} CLASHED AT ${coord}.`;
      case 'wildlife':
        return `${tEn} TAMED OR HUNTED WILDLIFE AT ${coord}.`;
      case 'weather':
        return `WEATHER FRONT SHIFTS ACROSS SECTOR ${coord}.`;
      case 'life':
        return `ELDER OF ${tEn} PASSED PEACEFULLY AT ${coord}.`;
      case 'settlement':
      default:
        return `${tEn} EXPANDED SETTLEMENT AT ${coord}.`;
    }
  }

  private pushChronicle(
    category: ChronicleCategory,
    tribe: TribeId,
    tx: number,
    ty: number,
    text: string,
    force: boolean = false,
    textEn?: string,
    major?: boolean
  ): void {
    const isMajor =
      major ??
      (category === 'monarch' ||
        category === 'celestial' ||
        category === 'drought' ||
        category === 'locust' ||
        category === 'festival' ||
        category === 'diplomacy');

    const cooldown =
      category === 'plague'
        ? 180
        : isMajor
          ? 35
          : category === 'weather'
            ? 55
            : category === 'maritime' || category === 'settlement'
              ? 70
              : 110;
    if (!force && this.tick - this.lastChronicleTickByCat[category] < cooldown) {
      return;
    }
    this.lastChronicleTickByCat[category] = this.tick;

    const enLine = textEn ?? this.defaultEnglishAnnals(category, tribe, tx, ty);
    const entry: ChronicleEntry = {
      id: this.nextChronicleId++,
      year: this.getYear(),
      tick: this.tick,
      category,
      tribe,
      tx,
      ty,
      text,
      textEn: enLine,
      major: isMajor,
    };
    this.chronicle.unshift(entry);
    if (this.chronicle.length > MAX_CHRONICLE) {
      this.chronicle.length = MAX_CHRONICLE;
    }

    if (force || isMajor || this.tick - this.lastSubtitleTick >= 45) {
      this.liveSubtitle = text;
      this.liveSubtitleEn = `Y${entry.year} ${enLine}`;
      this.liveSubtitleTribe = tribe;
      this.lastSubtitleTick = this.tick;
    }
  }

  private setAmbientSubtitle(tribe: TribeId, text: string, textEn?: string): void {
    if (this.tick - this.lastSubtitleTick >= 90) {
      this.liveSubtitle = text;
      this.liveSubtitleEn =
        textEn ?? `Y${this.getYear()} ${this.tribeNamesEn[tribe] || 'WORLD'} VILLAGERS AT WORK.`;
      this.liveSubtitleTribe = tribe;
      this.lastSubtitleTick = this.tick;
    }
  }

  private sampleIntNoise(
    grid: Uint8Array,
    gw: number,
    gh: number,
    x: number,
    y: number,
    scaleShift: number
  ): number {
    const step = 1 << scaleShift;
    const gx = x >> scaleShift;
    const gy = y >> scaleShift;
    const fx = x & (step - 1);
    const fy = y & (step - 1);

    const x0 = gx % gw;
    const x1 = (gx + 1) % gw;
    const y0 = gy % gh;
    const y1 = (gy + 1) % gh;

    const v00 = grid[y0 * gw + x0];
    const v10 = grid[y0 * gw + x1];
    const v01 = grid[y1 * gw + x0];
    const v11 = grid[y1 * gw + x1];

    const top = v00 * (step - fx) + v10 * fx;
    const bot = v01 * (step - fx) + v11 * fx;
    return (top * (step - fy) + bot * fy) >> (scaleShift * 2);
  }

  /**
   * Generate physically-grounded, eccentric & cohesive 160x90 landforms using pure-integer
   * domain warping, tectonic ridge curves, fjord carving, coastal smoothing, and merged
   * continuous mountain cordilleras (eliminating scattered tiny islands & isolated rock spikes).
   */
  private generateMap(): void {
    const cW = 14;
    const cH = 9;
    const mW = 28;
    const mH = 16;
    const fW = 54;
    const fH = 32;

    const elevCoarse = new Uint8Array(cW * cH);
    const elevMid = new Uint8Array(mW * mH);
    const elevFine = new Uint8Array(fW * fH);
    const moistCoarse = new Uint8Array(cW * cH);
    const moistMid = new Uint8Array(mW * mH);
    const warpXField = new Uint8Array(cW * cH);
    const warpYField = new Uint8Array(cW * cH);

    for (let i = 0; i < elevCoarse.length; i++) {
      elevCoarse[i] = this.lfsr.nextBits(8);
      moistCoarse[i] = this.lfsr.nextBits(8);
      warpXField[i] = this.lfsr.nextBits(8);
      warpYField[i] = this.lfsr.nextBits(8);
    }
    for (let i = 0; i < elevMid.length; i++) {
      elevMid[i] = this.lfsr.nextBits(8);
      moistMid[i] = this.lfsr.nextBits(8);
    }
    for (let i = 0; i < elevFine.length; i++) {
      elevFine[i] = this.lfsr.nextBits(8);
    }

    // Choose 1 of 4 dramatic, cohesive, physically-grounded landforms deterministically via LFSR
    this.worldStyle = this.lfsr.nextBits(2) as WorldMapStyle;

    // Optional deterministic mirror/flip for rich seed variety while keeping physics sound
    const flipX = this.lfsr.nextBits(1) === 1;
    const flipY = this.lfsr.nextBits(1) === 1;
    const jit = (span: number) => this.lfsr.nextRange(span * 2 + 1) - span;
    const shiftX = jit(6);
    const shiftY = jit(4);

    // Pure-integer distance-squared to a line segment (returns distSq * 4 in integer units)
    const segDistSq = (px: number, py: number, ax: number, ay: number, bx: number, by: number): number => {
      const abx = bx - ax;
      const aby = by - ay;
      const abLenSq = abx * abx + aby * aby;
      if (abLenSq <= 0) {
        const dx = px - ax;
        const dy = py - ay;
        return dx * dx + dy * dy;
      }
      const apx = px - ax;
      const apy = py - ay;
      let t = ((apx * abx + apy * aby) << 8) / abLenSq;
      t = t < 0 ? 0 : t > 256 ? 256 : t | 0;
      const cx = ax + ((abx * t) >> 8);
      const cy = ay + ((aby * t) >> 8);
      const dx = px - cx;
      const dy = py - cy;
      return dx * dx + dy * dy;
    };

    const heightMap = new Int16Array(GRID_CELLS);
    const moistMap = new Uint8Array(GRID_CELLS);
    const m1Map = new Uint8Array(GRID_CELLS);

    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        const idx = y * GRID_W + x;
        this.decorVariant[idx] = this.lfsr.nextBits(2);

        // Pure-integer domain warping (+-10 tiles) gives coastlines authentic peninsulas, coves & arcs!
        const wxNoise = this.sampleIntNoise(warpXField, cW, cH, x, y, 4) - 128;
        const wyNoise = this.sampleIntNoise(warpYField, cW, cH, x, y, 4) - 128;
        const ux = (flipX ? GRID_W - 1 - x : x) + ((wxNoise * 11) >> 7) + shiftX;
        const uy = (flipY ? GRID_H - 1 - y : y) + ((wyNoise * 8) >> 7) + shiftY;

        const e1 = this.sampleIntNoise(elevCoarse, cW, cH, x, y, 4);
        const e2 = this.sampleIntNoise(elevMid, mW, mH, x, y, 3);
        const e3 = this.sampleIntNoise(elevFine, fW, fH, x, y, 2);
        const noiseH = (e1 * 5 + e2 * 3 + e3 * 2) >> 3;

        let baseH = 0;
        let ridgeBoost = 0;

        if (this.worldStyle === WorldMapStyle.CRESCENT_CALDERA) {
          // Ancient volcanic caldera crescent continent wrapping around a deep sheltered inland bay + 1 sentinel bay isle
          const cx = 78;
          const cy = 46;
          const dx = ux - cx;
          const dy = ((uy - cy) * 14) >> 3; // vertical aspect ratio correction
          const dist = Math.round(Math.sqrt(dx * dx + dy * dy)) | 0; // pure integer radius from caldera center
          // Broad crescent ring peaking around radius 38..54
          const ringDelta = Math.abs(dist - 44);
          let ringH = Math.max(0, 188 - ringDelta * 5);
          // Carve the caldera sea mouth toward the East-Southeast so ocean enters the inner lagoon naturally!
          if (dx > 16 && Math.abs(uy - (cy + 4)) < 17) {
            const mouthCut = (17 - Math.abs(uy - (cy + 4))) * 11;
            ringH = Math.max(0, ringH - mouthCut);
          }
          // Inner volcanic sanctuary islet offset slightly inside the bay
          const idx2 = ux - (cx - 4);
          const idy2 = uy - (cy - 1);
          const isleSq = idx2 * idx2 + ((idy2 * idy2 * 12) >> 3);
          const isleH = isleSq < 280 ? 156 - ((isleSq * 156) / 280 | 0) : 0;
          baseH = Math.max(ringH, isleH);
          // Continuous curved volcanic mountain rim along the outer western/northern/southern arc!
          const rimDist = Math.abs(dist - 49);
          if (dx < 24 && rimDist < 8) {
            ridgeBoost = (8 - rimDist) * 10;
          }
        } else if (this.worldStyle === WorldMapStyle.FJORD_PENINSULA) {
          // One grand sculpted continent carved by 3 deep glacial fjords & hammerhead peninsulas + 1 rugged isle
          const c1 = segDistSq(ux, uy, 28, 26, 76, 44);
          const c2 = segDistSq(ux, uy, 76, 44, 126, 30);
          const c3 = segDistSq(ux, uy, 68, 46, 118, 68);
          const c4 = segDistSq(ux, uy, 32, 64, 72, 52);
          const minSpineSq = Math.min(c1, c2, c3, c4);
          const spineDist = Math.round(Math.sqrt(minSpineSq)) | 0;
          baseH = Math.max(0, 194 - spineDist * 5);

          // Deep glacial fjord channels slicing inland (physically eroded U-valleys!)
          const f1 = segDistSq(ux, uy, 80, 2, 74, 34);
          const f2 = segDistSq(ux, uy, 14, 46, 56, 45);
          const f3 = segDistSq(ux, uy, 90, 88, 92, 56);
          const fDist = Math.round(Math.sqrt(Math.min(f1, f2, f3))) | 0;
          if (fDist < 12) {
            baseH -= (12 - fDist) * 14;
          }

          // One distinct rugged offshore island in the northeast/southeast bay
          const ox = ux - 134;
          const oy = uy - 64;
          const offSq = ox * ox + ((oy * oy * 11) >> 3);
          const offH = offSq < 360 ? 162 - ((offSq * 162) / 360 | 0) : 0;
          baseH = Math.max(baseH, offH);

          // Continuous highland watersheds running down the peninsula spines
          if (spineDist < 7 && fDist >= 10) {
            ridgeBoost = (7 - spineDist) * 11;
          }
        } else if (this.worldStyle === WorldMapStyle.TWIN_BRIDGE) {
          // Two contrasting large sculpted continents nearly kissing across a narrow winding strait & land-shoal
          const westA = segDistSq(ux, uy, 30, 24, 52, 46);
          const westB = segDistSq(ux, uy, 52, 46, 34, 68);
          const westD = Math.round(Math.sqrt(Math.min(westA, westB))) | 0;
          const westH = Math.max(0, 192 - westD * 5);

          const eastA = segDistSq(ux, uy, 126, 22, 108, 48);
          const eastB = segDistSq(ux, uy, 108, 48, 128, 68);
          const eastD = Math.round(Math.sqrt(Math.min(eastA, eastB))) | 0;
          const eastH = Math.max(0, 194 - eastD * 5);

          // Narrow stepping-stone volcanic shoal / bridgeable strait across the central channel
          const bridgeSq = segDistSq(ux, uy, 56, 46, 104, 46);
          const bridgeD = Math.round(Math.sqrt(bridgeSq)) | 0;
          const shoalH = bridgeD < 11 ? 118 - bridgeD * 6 : 0;

          baseH = Math.max(westH, eastH, shoalH);

          // Towering twin coastal cordilleras on each continent's backbone
          const mWest = Math.round(Math.sqrt(segDistSq(ux, uy, 24, 24, 38, 66))) | 0;
          const mEast = Math.round(Math.sqrt(segDistSq(ux, uy, 132, 24, 122, 68))) | 0;
          const minCord = Math.min(mWest, mEast);
          if (minCord < 7) {
            ridgeBoost = (7 - minCord) * 12;
          }
        } else {
          // TECTONIC_SPINE: Dramatic S-shaped dragon-back continent split by a continuous mountain cordillera + 1 isle
          const s1 = segDistSq(ux, uy, 24, 64, 58, 46);
          const s2 = segDistSq(ux, uy, 58, 46, 98, 42);
          const s3 = segDistSq(ux, uy, 98, 42, 134, 26);
          const s4 = segDistSq(ux, uy, 68, 52, 92, 68);
          const mainD = Math.round(Math.sqrt(Math.min(s1, s2, s3, s4))) | 0;
          baseH = Math.max(0, 196 - mainD * 4);

          // One distinct coastal twin-peak island south-east of the dragon's head
          const ix = ux - 130;
          const iy = uy - 66;
          const iSq = ix * ix + ((iy * iy * 12) >> 3);
          const iH = iSq < 340 ? 168 - ((iSq * 168) / 340 | 0) : 0;
          baseH = Math.max(baseH, iH);

          // Massive unbroken S-curve tectonic mountain spine with 2 natural mountain passes!
          const spineCordD = Math.round(Math.sqrt(Math.min(s1, s2, s3))) | 0;
          const pass1 = Math.abs(ux - 56) + Math.abs(uy - 47);
          const pass2 = Math.abs(ux - 102) + Math.abs(uy - 41);
          const inPass = pass1 < 7 || pass2 < 7;
          if (spineCordD < 8 && !inPass) {
            ridgeBoost = (8 - spineCordD) * 11;
          }
        }

        // Smooth ocean framing near outer map border
        const edgeDist = Math.min(x, GRID_W - 1 - x, y, GRID_H - 1 - y);
        const borderDrop = edgeDist < 7 ? (7 - edgeDist) * 28 : 0;

        // Rain-shadow physics: west side of mountain ridges receives slightly higher moisture
        const m1 = this.sampleIntNoise(moistCoarse, cW, cH, x, y, 4);
        const m2 = this.sampleIntNoise(moistMid, mW, mH, x, y, 3);
        const rawMoist = (m1 * 5 + m2 * 3) >> 3;
        const windwardBonus = x < (GRID_W >> 1) ? 14 : -8;

        heightMap[idx] = baseH + ridgeBoost + ((noiseH * 88) >> 8) - 26 - borderDrop;
        moistMap[idx] = clampInt(rawMoist + windwardBonus, 0, 255);
        m1Map[idx] = m1;
      }
    }

    // PASS 1: Classify initial terrain & 8-tier elevation
    for (let i = 0; i < GRID_CELLS; i++) {
      const h = heightMap[i];
      const moist = moistMap[i];
      let terr: Terrain;
      let elevTier: number;
      if (h < 82) {
        terr = Terrain.DEEP_WATER;
        elevTier = 0;
      } else if (h < 104) {
        terr = Terrain.SHALLOW_WATER;
        elevTier = 1;
      } else if (h < 116) {
        terr = Terrain.SAND;
        elevTier = 2;
      } else if (h < 150) {
        terr = moist > 142 ? Terrain.FERTILE : Terrain.GRASS;
        elevTier = 3;
      } else if (h < 186) {
        terr = moist > 168 ? Terrain.FERTILE : Terrain.GRASS;
        elevTier = 4;
      } else if (h < 216) {
        terr = Terrain.GRASS;
        elevTier = 5;
      } else if (h < 252) {
        terr = Terrain.ROCK;
        elevTier = 6;
      } else {
        terr = Terrain.ROCK;
        elevTier = 7;
      }
      this.terrain[i] = terr;
      this.elevation[i] = elevTier;
    }

    // PASS 2: Pure-integer geological cellular smoothing
    // (a) Remove tiny 1-2 tile stray land flecks in the ocean so coastlines are bold & cohesive
    const terrCopy = new Uint8Array(this.terrain);
    for (let y = 2; y < GRID_H - 2; y++) {
      for (let x = 2; x < GRID_W - 2; x++) {
        const idx = y * GRID_W + x;
        let landN8 = 0;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            if (ox === 0 && oy === 0) continue;
            if (terrCopy[(y + oy) * GRID_W + (x + ox)] >= Terrain.SAND) landN8++;
          }
        }
        if (terrCopy[idx] >= Terrain.SAND && landN8 <= 2) {
          this.terrain[idx] = Terrain.SHALLOW_WATER;
          this.elevation[idx] = 1;
        } else if (terrCopy[idx] <= Terrain.SHALLOW_WATER && landN8 >= 6) {
          this.terrain[idx] = Terrain.SAND;
          this.elevation[idx] = 2;
        }
      }
    }

    // (b) Mountain Cordillera Merging: bridge 1-tile rock gaps & erode isolated single-tile rock spikes!
    const rockMask = new Uint8Array(GRID_CELLS);
    for (let i = 0; i < GRID_CELLS; i++) {
      rockMask[i] = this.terrain[i] === Terrain.ROCK ? 1 : 0;
    }
    // Morphological closing on mountain ridges (fills 1-tile notches between adjacent rocks!)
    for (let y = 2; y < GRID_H - 2; y++) {
      for (let x = 2; x < GRID_W - 2; x++) {
        const idx = y * GRID_W + x;
        if (rockMask[idx] === 1 || this.terrain[idx] <= Terrain.SHALLOW_WATER) continue;
        const rn = rockMask[idx - GRID_W];
        const rs = rockMask[idx + GRID_W];
        const rw = rockMask[idx - 1];
        const re = rockMask[idx + 1];
        const orthSum = rn + rs + rw + re;
        if (orthSum >= 3 || (rn === 1 && rs === 1) || (rw === 1 && re === 1)) {
          this.terrain[idx] = Terrain.ROCK;
          this.elevation[idx] = 6;
        }
      }
    }
    // Re-snapshot and erode lone/spike rocks (< 2 orthogonal rock neighbors -> smooth to highland plateau H5)
    // Two passes ensure thin 2-tile whiskers also collapse cleanly into solid merged cordilleras!
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < GRID_CELLS; i++) {
        rockMask[i] = this.terrain[i] === Terrain.ROCK ? 1 : 0;
      }
      for (let y = 2; y < GRID_H - 2; y++) {
        for (let x = 2; x < GRID_W - 2; x++) {
          const idx = y * GRID_W + x;
          if (rockMask[idx] === 0) continue;
          const orthSum =
            rockMask[idx - GRID_W] +
            rockMask[idx + GRID_W] +
            rockMask[idx - 1] +
            rockMask[idx + 1];
          if (orthSum < 2) {
            this.terrain[idx] = Terrain.GRASS;
            this.elevation[idx] = 5;
          }
        }
      }
    }
    // Promote ONLY the true alpine peak spines (surrounded by rock on all 4 sides AND highest elevation)
    // to Snow Ridges (elev 7), keeping 70-85% of the massif as steep layered rocky cliffs (elev 6)!
    for (let i = 0; i < GRID_CELLS; i++) {
      rockMask[i] = this.terrain[i] === Terrain.ROCK ? 1 : 0;
    }
    for (let y = 2; y < GRID_H - 2; y++) {
      for (let x = 2; x < GRID_W - 2; x++) {
        const idx = y * GRID_W + x;
        const orthSum =
          rockMask[idx - GRID_W] +
          rockMask[idx + GRID_W] +
          rockMask[idx - 1] +
          rockMask[idx + 1];
        if (rockMask[idx] === 1) {
          if (orthSum === 4 && heightMap[idx] >= 244) {
            this.elevation[idx] = 7; // Crisp high alpine snow spine!
          } else {
            this.elevation[idx] = 6; // Steep rugged rocky cliff massif
          }
        } else if (this.terrain[idx] >= Terrain.GRASS && orthSum >= 1) {
          if (this.elevation[idx] < 5) this.elevation[idx] = 5; // Foothill shelf right beside cliffs
        }
      }
    }

    // PASS 3: Smooth coastal shallow-water shelf around all landmasses
    for (let y = 1; y < GRID_H - 1; y++) {
      for (let x = 1; x < GRID_W - 1; x++) {
        const idx = y * GRID_W + x;
        if (this.terrain[idx] === Terrain.DEEP_WATER) {
          let nearLand = false;
          for (let d = 0; d < 4; d++) {
            const nt = this.terrain[(y + DY4[d]) * GRID_W + (x + DX4[d])];
            if (nt >= Terrain.SAND) {
              nearLand = true;
              break;
            }
          }
          if (nearLand) {
            this.terrain[idx] = Terrain.SHALLOW_WATER;
            this.elevation[idx] = 1;
          }
        }
      }
    }

    // PASS 4: Diverse flora & exposed mountain-face ore seams
    for (let idx = 0; idx < GRID_CELLS; idx++) {
      const terr = this.terrain[idx] as Terrain;
      const elevTier = this.elevation[idx];
      const moist = moistMap[idx];
      const m1 = m1Map[idx];
      const roll = this.lfsr.nextBits(8);

      if (terr === Terrain.GRASS || terr === Terrain.FERTILE) {
        const treeCutoff = terr === Terrain.FERTILE ? 46 : moist > 95 ? 82 : 52;
        if (roll < treeCutoff) {
          this.resourceType[idx] = ResourceType.TREE;
          const stageRoll = this.lfsr.nextBits(4);
          if (stageRoll < 2) {
            this.resourceAmt[idx] = 3 + (roll & 1);
            this.treeAge[idx] = 20 + this.lfsr.nextRange(80);
          } else if (stageRoll < 10) {
            this.resourceAmt[idx] = 7 + (roll & 5);
            this.treeAge[idx] = 240 + this.lfsr.nextRange(680);
          } else if (stageRoll < 15) {
            this.resourceAmt[idx] = 11 + (roll & 3);
            this.treeAge[idx] = 1120 + this.lfsr.nextRange(480);
          } else {
            this.resourceAmt[idx] = 8;
            this.treeAge[idx] = 1780 + this.lfsr.nextRange(200);
          }
          this.treeSpecies[idx] = this.pickNaturalTreeSpecies(elevTier, moist, m1, roll);
        } else if (roll >= (terr === Terrain.FERTILE ? 202 : 230)) {
          this.resourceType[idx] = ResourceType.BERRY;
          this.resourceAmt[idx] = 8 + (roll & 7);
        }
      } else if (terr === Terrain.ROCK && elevTier === 6 && roll < 52) {
        // Gleaming mineral seams embedded along lower cliff faces
        this.resourceType[idx] = ResourceType.ORE;
        this.resourceAmt[idx] = 10 + (roll & 5);
      }
    }

    // Place the living, growing Sacred World Tree on a scenic sanctuary clearing!
    this.placeWorldTree();
  }

  private pickNaturalTreeSpecies(elevTier: number, moist: number, groveNoise: number, roll: number): TreeSpecies {
    if (elevTier >= 5) {
      if ((roll & 7) === 0) return TreeSpecies.BLOSSOM;
      if ((roll & 7) === 1) return TreeSpecies.MAPLE;
      return TreeSpecies.PINE;
    }
    if (elevTier === 4) {
      if (groveNoise > 165) return TreeSpecies.MAPLE;
      if (groveNoise < 88) return TreeSpecies.PINE;
      if ((roll & 3) === 0) return TreeSpecies.BLOSSOM;
      return (roll & 1) === 0 ? TreeSpecies.PINE : TreeSpecies.OAK;
    }
    // Lowland valleys & coastal groves
    if (groveNoise > 176) return TreeSpecies.BLOSSOM;
    if (groveNoise > 136 && moist < 165) return TreeSpecies.MAPLE;
    if (groveNoise < 68) return TreeSpecies.PINE;
    return TreeSpecies.OAK;
  }

  private placeWorldTree(): void {
    let bestX = GRID_W >> 1;
    let bestY = GRID_H >> 1;
    let bestScore = -999999;

    for (let y = 14; y < GRID_H - 14; y += 2) {
      for (let x = 18; x < GRID_W - 18; x += 2) {
        const idx = y * GRID_W + x;
        const t = this.terrain[idx] as Terrain;
        if (t !== Terrain.GRASS && t !== Terrain.FERTILE) continue;
        const el = this.elevation[idx];
        let clearLand = 0;
        let nearRock = 0;
        for (let oy = -3; oy <= 3; oy++) {
          for (let ox = -3; ox <= 3; ox++) {
            const nt = this.terrain[(y + oy) * GRID_W + (x + ox)] as Terrain;
            if (isWalkableTerrain(nt)) clearLand++;
            else if (nt === Terrain.ROCK) nearRock++;
          }
        }
        if (clearLand < 30) continue;
        const dx = x - (GRID_W >> 1);
        const dy = y - (GRID_H >> 1);
        // Prefer scenic open sanctuaries near the continent's heart, gently framed by mountains
        const score = el * 20 + clearLand * 5 + Math.min(nearRock, 8) * 3 - ((dx * dx + dy * dy) >> 3);
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestY = y;
        }
      }
    }

    this.worldTreeX = bestX;
    this.worldTreeY = bestY;
    this.worldTreeVitality = SIM_RULES.worldTreeInitialVitality;
    this.worldTreeStage = this.computeWorldTreeStage(this.worldTreeVitality);
    const center = bestY * GRID_W + bestX;
    this.terrain[center] = Terrain.FERTILE;
    if (this.elevation[center] < 4) this.elevation[center] = 4;
    this.resourceType[center] = ResourceType.WORLD_TREE;
    this.resourceAmt[center] = 15;
    this.building[center] = BuildingType.NONE;

    // Ring the World Tree with fertile soil and open pilgrimage clearing + sacred guardian blossoms
    for (let oy = -2; oy <= 2; oy++) {
      for (let ox = -2; ox <= 2; ox++) {
        if (ox === 0 && oy === 0) continue;
        const nx = clampInt(bestX + ox, 2, GRID_W - 3);
        const ny = clampInt(bestY + oy, 2, GRID_H - 3);
        const ni = ny * GRID_W + nx;
        if (Math.abs(ox) <= 1 && Math.abs(oy) <= 1) {
          this.terrain[ni] = Terrain.FERTILE;
          if (this.elevation[ni] < 3) this.elevation[ni] = 3;
          this.resourceType[ni] = ResourceType.NONE;
          this.resourceAmt[ni] = 0;
        } else if (isWalkableTerrain(this.terrain[ni] as Terrain) && this.lfsr.nextBits(2) === 0) {
          this.resourceType[ni] = ResourceType.TREE;
          this.resourceAmt[ni] = 12;
          this.treeAge[ni] = 1250;
          this.treeSpecies[ni] = this.lfsr.nextBits(1) === 0 ? TreeSpecies.BLOSSOM : TreeSpecies.MAPLE;
        }
      }
    }

    // Ensure clearing the 3x3 sanctuary did not leave any orphaned single-tile rock spike nearby
    for (let oy = -3; oy <= 3; oy++) {
      for (let ox = -3; ox <= 3; ox++) {
        const nx = clampInt(bestX + ox, 1, GRID_W - 2);
        const ny = clampInt(bestY + oy, 1, GRID_H - 2);
        const ni = ny * GRID_W + nx;
        if (this.terrain[ni] !== Terrain.ROCK) continue;
        let rn = 0;
        if (this.terrain[ni - 1] === Terrain.ROCK) rn++;
        if (this.terrain[ni + 1] === Terrain.ROCK) rn++;
        if (this.terrain[ni - GRID_W] === Terrain.ROCK) rn++;
        if (this.terrain[ni + GRID_W] === Terrain.ROCK) rn++;
        if (rn < 2) {
          this.terrain[ni] = Terrain.GRASS;
          this.elevation[ni] = 5;
          if (this.resourceType[ni] === ResourceType.ORE) {
            this.resourceType[ni] = ResourceType.NONE;
            this.resourceAmt[ni] = 0;
          }
        }
      }
    }
  }

  public computeWorldTreeStage(vitality: number): number {
    for (let s = WORLD_TREE_STAGE_THRESHOLDS.length - 1; s >= 0; s--) {
      if (vitality >= WORLD_TREE_STAGE_THRESHOLDS[s]) return s;
    }
    return 0;
  }

  /** Initialize 8x5 regional localized weather zones with spatial gradients */
  private initRegionalWeather(): void {
    for (let wy = 0; wy < WEATHER_H; wy++) {
      for (let wx = 0; wx < WEATHER_W; wx++) {
        const idx = wy * WEATHER_W + wx;
        // Latitude warmth + LFSR moisture pockets
        const baseMoist = 80 + this.lfsr.nextRange(130);
        const baseTemp = 70 + wy * 22 + this.lfsr.nextRange(65);
        this.weatherMoisture[idx] = clampInt(baseMoist, 0, 255);
        this.weatherTemp[idx] = clampInt(baseTemp, 0, 255);
        this.weatherGrid[idx] = this.classifyLocalWeather(this.weatherMoisture[idx], this.weatherTemp[idx]);
      }
    }
  }

  private classifyLocalWeather(moist: number, temp: number): WeatherType {
    if (moist >= 198 && temp >= 120) return WeatherType.STORM;
    if (moist >= 162) return WeatherType.RAIN;
    if (moist <= 78 && temp >= 150) return WeatherType.DROUGHT;
    if (moist >= 118 && moist < 162 && temp < 160) return WeatherType.BREEZE;
    return WeatherType.CLEAR;
  }

  /** Advect regional moisture & weather fronts eastward across the 8x5 atmospheric grid */
  private updateRegionalWeather(): void {
    const nextMoist = new Uint8Array(WEATHER_CELLS);
    const nextTemp = new Uint8Array(WEATHER_CELLS);
    let notableZone = -1;
    let notableWeather: WeatherType = WeatherType.CLEAR;

    for (let wy = 0; wy < WEATHER_H; wy++) {
      for (let wx = 0; wx < WEATHER_W; wx++) {
        const i = wy * WEATHER_W + wx;
        const westIdx = wy * WEATHER_W + ((wx + WEATHER_W - 1) % WEATHER_W);
        const northIdx = ((wy + WEATHER_H - 1) % WEATHER_H) * WEATHER_W + wx;

        // Advection from west + gentle north-south mixing + LFSR synoptic perturbation
        const advM = (this.weatherMoisture[i] * 4 + this.weatherMoisture[westIdx] * 3 + this.weatherMoisture[northIdx]) >> 3;
        const deltaM = this.lfsr.nextRange(49) - 24;
        nextMoist[i] = clampInt(advM + deltaM, 30, 240);

        const advT = (this.weatherTemp[i] * 5 + this.weatherTemp[westIdx] * 2 + this.weatherTemp[northIdx]) >> 3;
        const deltaT = this.lfsr.nextRange(25) - 12;
        nextTemp[i] = clampInt(advT + deltaT, 45, 235);
      }
    }

    this.weatherMoisture.set(nextMoist);
    this.weatherTemp.set(nextTemp);

    for (let i = 0; i < WEATHER_CELLS; i++) {
      const prev = this.weatherGrid[i] as WeatherType;
      const cur = this.classifyLocalWeather(this.weatherMoisture[i], this.weatherTemp[i]);
      this.weatherGrid[i] = cur;
      if (prev !== cur && (cur === WeatherType.STORM || cur === WeatherType.RAIN || cur === WeatherType.DROUGHT)) {
        notableZone = i;
        notableWeather = cur;
      }
    }

    if (notableZone !== -1) {
      const wx = notableZone % WEATHER_W;
      const wy = (notableZone / WEATHER_W) | 0;
      const tx = wx * 20 + 10;
      const ty = wy * 18 + 9;
      const region = getRegionNameZh(tx, ty);
      const wm = WEATHER_META[notableWeather];
      this.pushChronicle(
        'weather',
        0,
        tx,
        ty,
        `气象变化：${region}迎来「${wm.name}」，${wm.effect}。`
      );
    }
  }

  private synthesizeTribeIdentity(slot: TribeId, usedPrefixes: Set<number>, usedLangs: Set<number>): void {
    let pIdx = this.lfsr.nextRange(TRIBE_PREFIXES.length);
    for (let tries = 0; tries < TRIBE_PREFIXES.length && usedPrefixes.has(pIdx); tries++) {
      pIdx = (pIdx + 1) % TRIBE_PREFIXES.length;
    }
    usedPrefixes.add(pIdx);
    const sIdx = this.lfsr.nextRange(TRIBE_SUFFIXES.length);

    let lIdx = this.lfsr.nextRange(LANGUAGE_NAMES.length);
    for (let tries = 0; tries < LANGUAGE_NAMES.length && usedLangs.has(lIdx); tries++) {
      lIdx = (lIdx + 1) % LANGUAGE_NAMES.length;
    }
    usedLangs.add(lIdx);

    this.tribeNames[slot] = `${TRIBE_PREFIXES[pIdx]}${TRIBE_SUFFIXES[sIdx]}`;
    this.tribeNamesEn[slot] = `${TRIBE_PREFIXES_EN[pIdx]} ${TRIBE_SUFFIXES_EN[sIdx]}`;
    this.tribeLangNames[slot] = LANGUAGE_NAMES[lIdx];
    const trait = ((slot - 1 + this.lfsr.nextRange(6)) % 6) as CivTrait;
    this.tribeTrait[slot] = trait;
    // Seed rich ideological diversity toward the World Tree: Agrarian/Nomad lean devout, Architect/Vanguard/Forestry lean utilitarian/greedy
    const traitBase =
      trait === CivTrait.AGRARIAN || trait === CivTrait.NOMAD
        ? 18
        : trait === CivTrait.ARCHITECT || trait === CivTrait.VANGUARD || trait === CivTrait.FORESTRY
          ? -16
          : 4;
    this.tribeTreeAttitude[slot] = clampInt(traitBase + this.lfsr.nextRange(25) - 12, -80, 80);
    this.tribeActive[slot] = 1;
  }

  private findHabitableSite(targetX: number, targetY: number, minDistFrom: Array<[number, number]>): [number, number] {
    let bestX = targetX;
    let bestY = targetY;
    let bestScore = -999999;

    for (let y = 7; y < GRID_H - 7; y += 2) {
      for (let x = 8; x < GRID_W - 8; x += 2) {
        const idx = y * GRID_W + x;
        const t = this.terrain[idx];
        if (t !== Terrain.GRASS && t !== Terrain.FERTILE) continue;

        let tooClose = false;
        const dwx = x - this.worldTreeX;
        const dwy = y - this.worldTreeY;
        if (dwx * dwx + dwy * dwy < 8 * 8) tooClose = true;
        for (let k = 0; k < minDistFrom.length && !tooClose; k++) {
          const ddx = x - minDistFrom[k][0];
          const ddy = y - minDistFrom[k][1];
          if (ddx * ddx + ddy * ddy < 26 * 26) {
            tooClose = true;
            break;
          }
        }
        if (tooClose) continue;

        let landCount = 0;
        let resBonus = 0;
        for (let oy = -3; oy <= 3; oy++) {
          for (let ox = -3; ox <= 3; ox++) {
            const ni = (y + oy) * GRID_W + (x + ox);
            const nt = this.terrain[ni];
            if (isWalkableTerrain(nt)) landCount++;
            if (nt === Terrain.FERTILE) resBonus += 2;
            if (this.resourceType[ni] === ResourceType.TREE) resBonus += 2;
            if (this.resourceType[ni] === ResourceType.BERRY) resBonus += 5;
          }
        }
        if (landCount < 18) continue;

        const dtx = x - targetX;
        const dty = y - targetY;
        const distPenalty = (dtx * dtx + dty * dty) >> 3;
        const score = landCount * 4 + resBonus - distPenalty;
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestY = y;
        }
      }
    }

    for (let oy = -2; oy <= 2; oy++) {
      for (let ox = -2; ox <= 2; ox++) {
        const nx = clampInt(bestX + ox, 3, GRID_W - 4);
        const ny = clampInt(bestY + oy, 3, GRID_H - 4);
        const ni = ny * GRID_W + nx;
        if (this.resourceType[ni] === ResourceType.WORLD_TREE) continue;
        if (!isWalkableTerrain(this.terrain[ni])) {
          this.terrain[ni] = Terrain.GRASS;
          this.elevation[ni] = 3;
          this.resourceType[ni] = ResourceType.NONE;
          this.resourceAmt[ni] = 0;
        }
      }
    }

    return [bestX, bestY];
  }

  /** Spawn 4 to 6 unique self-named civilizations spread across the 160x90 world */
  private placeStartingCivilizations(): void {
    // Dynamically pick 4, 5, or 6 starting civilizations from LFSR!
    const startCount = 4 + this.lfsr.nextRange(3); // 4..6
    const anchors: Array<[number, number]> = [
      [30, 24],
      [82, 22],
      [130, 26],
      [34, 66],
      [84, 68],
      [128, 64],
    ];

    const usedPrefixes = new Set<number>();
    const usedLangs = new Set<number>();
    const placed: Array<[number, number]> = [];

    for (let s = 1; s <= startCount; s++) {
      const tribe = s as TribeId;
      this.synthesizeTribeIdentity(tribe, usedPrefixes, usedLangs);
      this.activeTribeCount = s;

      const [ax, ay] = anchors[s - 1];
      const [sx, sy] = this.findHabitableSite(ax, ay, placed);
      placed.push([sx, sy]);
      this.tribeCapitalX[tribe] = sx;
      this.tribeCapitalY[tribe] = sy;

      this.seedTribeSettlement(tribe, sx, sy, SIM_RULES.initialNpcsPerTribe);
    }
  }

  private seedTribeSettlement(tribe: TribeId, sx: number, sy: number, npcCount: number): void {
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const ni = (sy + oy) * GRID_W + (sx + ox);
        this.resourceType[ni] = ResourceType.NONE;
        this.resourceAmt[ni] = 0;
        this.territory[ni] = tribe;
        this.territoryStr[ni] = 225;
      }
    }

    const centerIdx = sy * GRID_W + sx;
    this.terrain[centerIdx] = Terrain.GRASS;
    this.building[centerIdx] = BuildingType.TOTEM;
    this.owner[centerIdx] = tribe;
    this.buildingHp[centerIdx] = 255;

    const berryOffsets: Array<[number, number]> = [
      [2, 1],
      [-2, 1],
      [0, 2],
    ];
    let berriesPlaced = 0;
    for (let i = 0; i < berryOffsets.length && berriesPlaced < 2; i++) {
      const bx = clampInt(sx + berryOffsets[i][0], 2, GRID_W - 3);
      const by = clampInt(sy + berryOffsets[i][1], 2, GRID_H - 3);
      const bi = by * GRID_W + bx;
      if (isWalkableTerrain(this.terrain[bi]) && this.building[bi] === BuildingType.NONE) {
        this.resourceType[bi] = ResourceType.BERRY;
        this.resourceAmt[bi] = 14;
        berriesPlaced++;
      }
    }

    const treeOffsets: Array<[number, number]> = [
      [-3, -2],
      [3, -2],
      [-3, 2],
      [3, 2],
    ];
    for (let i = 0; i < treeOffsets.length; i++) {
      const tx = clampInt(sx + treeOffsets[i][0], 2, GRID_W - 3);
      const ty = clampInt(sy + treeOffsets[i][1], 2, GRID_H - 3);
      const ti = ty * GRID_W + tx;
      if (
        isWalkableTerrain(this.terrain[ti]) &&
        this.building[ti] === BuildingType.NONE &&
        this.resourceType[ti] === ResourceType.NONE
      ) {
        this.resourceType[ti] = ResourceType.TREE;
        this.resourceAmt[ti] = 10;
      }
    }

    const trait = this.tribeTrait[tribe] as CivTrait;
    this.tribeFoodStock[tribe] = trait === CivTrait.AGRARIAN ? 36 : 24;
    this.tribeWoodStock[tribe] = trait === CivTrait.ARCHITECT || trait === CivTrait.SEAFARER ? 18 : 12;

    for (let n = 0; n < npcCount; n++) {
      const role: NpcRole =
        n < 4
          ? NpcRole.GATHERER
          : n < 6
            ? NpcRole.BUILDER
            : n < 8
              ? NpcRole.EXPLORER
              : NpcRole.GUARD;

      const baseExplore = trait === CivTrait.NOMAD || trait === CivTrait.SEAFARER ? 11 : 7;
      const baseDiligence = trait === CivTrait.ARCHITECT || trait === CivTrait.AGRARIAN ? 11 : 7;
      const baseAggro = trait === CivTrait.VANGUARD ? 11 : 6;

      const gExplore = clampNibble(baseExplore + (this.lfsr.nextBits(3) - 3));
      const gDiligence = clampNibble(baseDiligence + (this.lfsr.nextBits(3) - 3));
      const gBreed = clampNibble((trait === CivTrait.AGRARIAN ? 9 : 7) + (this.lfsr.nextBits(3) - 3));
      const gAggro = clampNibble(baseAggro + (this.lfsr.nextBits(3) - 3));

      const ox = (this.lfsr.nextRange(3) - 1) * FP_ONE_TILE;
      const oy = (this.lfsr.nextRange(3) - 1) * FP_ONE_TILE;
      const fx = sx * FP_ONE_TILE + FP_HALF_TILE + ox;
      const fy = sy * FP_ONE_TILE + FP_HALF_TILE + oy;

      this.spawnNpc(tribe, role, fx, fy, packGenes(gExplore, gDiligence, gBreed, gAggro));
    }

    // Companion dog (Forestry tribes start with 2 hounds!)
    const startDogs = trait === CivTrait.FORESTRY ? 2 : 1;
    for (let d = 0; d < startDogs; d++) {
      this.spawnAnimal(
        AnimalSpecies.DOG,
        tribe,
        (sx + 1 - d * 2) * FP_ONE_TILE + FP_HALF_TILE,
        sy * FP_ONE_TILE + FP_HALF_TILE
      );
    }
  }

  private spawnInitialWildlife(): void {
    let deer = 0;
    for (let tries = 0; tries < 420 && deer < 36; tries++) {
      const tx = 4 + this.lfsr.nextRange(GRID_W - 8);
      const ty = 4 + this.lfsr.nextRange(GRID_H - 8);
      const cell = ty * GRID_W + tx;
      if (
        (this.terrain[cell] === Terrain.GRASS || this.terrain[cell] === Terrain.FERTILE) &&
        this.territory[cell] === 0
      ) {
        if (this.spawnAnimal(AnimalSpecies.DEER, 0, tx * FP_ONE_TILE + 8, ty * FP_ONE_TILE + 8) !== -1) {
          deer++;
        }
      }
    }

    let wolves = 0;
    for (let tries = 0; tries < 420 && wolves < 14; tries++) {
      const tx = 4 + this.lfsr.nextRange(GRID_W - 8);
      const ty = 4 + this.lfsr.nextRange(GRID_H - 8);
      const cell = ty * GRID_W + tx;
      if (
        isWalkableTerrain(this.terrain[cell]) &&
        this.territory[cell] === 0 &&
        this.resourceType[cell] === ResourceType.TREE
      ) {
        if (this.spawnAnimal(AnimalSpecies.WOLF, 0, tx * FP_ONE_TILE + 8, ty * FP_ONE_TILE + 8) !== -1) {
          wolves++;
        }
      }
    }

    let fish = 0;
    for (let tries = 0; tries < 480 && fish < 28; tries++) {
      const tx = 2 + this.lfsr.nextRange(GRID_W - 4);
      const ty = 2 + this.lfsr.nextRange(GRID_H - 4);
      if (this.terrain[ty * GRID_W + tx] === Terrain.SHALLOW_WATER) {
        if (this.spawnAnimal(AnimalSpecies.FISH, 0, tx * FP_ONE_TILE + 8, ty * FP_ONE_TILE + 8) !== -1) {
          fish++;
        }
      }
    }
  }

  private seedInitialPheromones(): void {
    for (let i = 0; i < 8; i++) {
      this.updatePheromones();
    }
  }

  public spawnNpc(
    tribe: TribeId,
    role: NpcRole,
    fx: number,
    fy: number,
    genes: number,
    isNewborn: boolean = false
  ): number {
    for (let id = 0; id < MAX_NPCS; id++) {
      if (this.npcAlive[id] === 0) {
        this.npcAlive[id] = 1;
        this.npcX[id] = clampInt(fx, FP_ONE_TILE, WORLD_MAX_X - FP_ONE_TILE);
        this.npcY[id] = clampInt(fy, FP_ONE_TILE, WORLD_MAX_Y - FP_ONE_TILE);
        this.npcVx[id] = 0;
        this.npcVy[id] = 0;
        this.npcFacing[id] = this.lfsr.nextBits(1);
        this.npcAnim[id] = this.lfsr.nextBits(4);
        this.npcHp[id] = SIM_RULES.maxNpcHp;
        this.npcHunger[id] = 28 + this.lfsr.nextBits(5);
        this.npcWood[id] = 0;
        this.npcFood[id] = 0;
        this.npcTribe[id] = tribe;
        this.npcRole[id] = role;
        this.npcGenes[id] = genes & 0xffff;
        this.npcState[id] = NpcState.WANDER;
        this.npcCooldown[id] = 30 + this.lfsr.nextBits(6);
        this.npcFlash[id] = 0;
        this.npcStepTimer[id] = this.lfsr.nextBits(3);
        this.npcAge[id] = isNewborn ? 0 : 140 + this.lfsr.nextRange(260);
        this.npcEnergy[id] = 200 + this.lfsr.nextBits(5);
        this.npcSick[id] = 0;
        return id;
      }
    }
    return -1;
  }

  public spawnAnimal(
    species: AnimalSpecies,
    tribe: TribeId,
    fx: number,
    fy: number,
    isNewborn: boolean = false
  ): number {
    for (let id = 0; id < MAX_ANIMALS; id++) {
      if (this.animAlive[id] === 0) {
        this.animAlive[id] = 1;
        this.animSpecies[id] = species;
        this.animTribe[id] = tribe;
        this.animX[id] = clampInt(fx, FP_ONE_TILE, WORLD_MAX_X - FP_ONE_TILE);
        this.animY[id] = clampInt(fy, FP_ONE_TILE, WORLD_MAX_Y - FP_ONE_TILE);
        this.animVx[id] = 0;
        this.animVy[id] = 0;
        this.animFacing[id] = this.lfsr.nextBits(1);
        this.animPhase[id] = this.lfsr.nextBits(4);
        this.animHp[id] = species === AnimalSpecies.WOLF ? 65 : species === AnimalSpecies.DOG ? 80 : 40;
        this.animTimer[id] = this.lfsr.nextBits(4);
        this.animFlash[id] = 0;
        this.animAge[id] = isNewborn ? 0 : 120 + this.lfsr.nextRange(320);
        this.animHunger[id] = 30 + this.lfsr.nextBits(5);
        this.animSick[id] = 0;
        return id;
      }
    }
    return -1;
  }

  public spawnBoat(tribe: TribeId, fx: number, fy: number, crewGenes: number): number {
    const maxBoats = this.tribeTrait[tribe] === CivTrait.SEAFARER ? SIM_RULES.maxBoatsPerTribe + 2 : SIM_RULES.maxBoatsPerTribe;
    if (this.tribeBoats[tribe] >= maxBoats) return -1;
    for (let id = 0; id < MAX_BOATS; id++) {
      if (this.boatAlive[id] === 0) {
        this.boatAlive[id] = 1;
        this.boatTribe[id] = tribe;
        this.boatX[id] = clampInt(fx, FP_ONE_TILE, WORLD_MAX_X - FP_ONE_TILE);
        this.boatY[id] = clampInt(fy, FP_ONE_TILE, WORLD_MAX_Y - FP_ONE_TILE);
        this.boatVx[id] = 0;
        this.boatVy[id] = 0;
        this.boatFacing[id] = this.lfsr.nextBits(1);
        this.boatVoyageTicks[id] = 0;
        this.boatFishCargo[id] = 0;
        this.boatCrewGenes[id] = crewGenes & 0xffff;
        this.boatTimer[id] = 0;
        this.tribeBoats[tribe]++;
        return id;
      }
    }
    return -1;
  }

  public spawnParticle(px: number, py: number, vx: number, vy: number, life: number, colorIdx: number): void {
    const i = this.partCursor;
    this.partCursor = (i + 1) % MAX_PARTICLES;
    this.partX[i] = px;
    this.partY[i] = py;
    this.partVx[i] = vx;
    this.partVy[i] = vy;
    this.partLife[i] = life;
    this.partColor[i] = colorIdx & 31;
  }

  /** Advance the entire 160x90 world by 1 deterministic integer tick (always active even outside camera view!) */
  public stepTick(): void {
    this.tick++;

    // 1. Regional localized weather advection + occasional localized lightning in stormy zones
    if (this.lightningFlash > 0) this.lightningFlash--;
    if ((this.tick % SIM_RULES.weatherUpdateInterval) === 0) {
      this.updateRegionalWeather();
    }
    if ((this.tick & 31) === 0) {
      const z = this.lfsr.nextRange(WEATHER_CELLS);
      if (this.weatherGrid[z] === WeatherType.STORM && this.lfsr.nextBits(2) === 0) {
        this.lightningZone = z;
        this.lightningFlash = 3;
        const wx = z % WEATHER_W;
        const wy = (z / WEATHER_W) | 0;
        const sx = wx * 20 + 2 + this.lfsr.nextRange(16);
        const sy = wy * 18 + 2 + this.lfsr.nextRange(14);
        this.spawnParticle(sx * 8 + 4, sy * 8 + 2, 0, 1, 8, 31);
        this.spawnParticle(sx * 8 + 3, sy * 8 + 4, 1, 0, 6, 22);
        // Storm lightning can ignite wild forest fire or wooden roofs!
        const strikeCell = sy * GRID_W + sx;
        if (
          this.isTileFlammable(strikeCell) &&
          this.lfsr.nextBits(2) === 0
        ) {
          this.tileFire[strikeCell] = 5;
          this.pushChronicle(
            'fire',
            this.owner[strikeCell] as TribeId,
            sx,
            sy,
            `天雷引火：${getRegionNameZh(sx, sy)} (${sx}, ${sy}) 遭雷击燃起山火！`
          );
        }
      }
    }

    // 2. Rebuild per-tile NPC linked list
    this.rebuildTileNpcIndex();

    // 3. Half-resolution 80x45 pheromone diffusion & decay
    if ((this.tick % SIM_RULES.pheromoneDecayInterval) === 0) {
      this.updatePheromones();
    }

    // 4. Farms, buildings, castles, fire spread, plant lifecycle & territory
    if ((this.tick % 7) === 0) {
      this.updateFarmsAndBuildings();
    }
    if ((this.tick % SIM_RULES.fireUpdateInterval) === 0) {
      this.updateTileFires();
    }
    if ((this.tick % SIM_RULES.resourceRegrowInterval) === 0) {
      this.updateResourceRegrowth();
    }
    if ((this.tick % SIM_RULES.territorySpreadInterval) === 0) {
      this.updateTerritory();
    }

    // 4b. Living Sacred World Tree heartbeat (life siphon, continental blessing & wrath retribution)
    if ((this.tick % SIM_RULES.worldTreePulseInterval) === 0) {
      this.updateWorldTree();
    }

    // 5. Update all NPCs, animals, sailboats, particles & macro world events across the 160x90 world
    this.updateNpcs();
    this.updateAnimals();
    this.updateBoats();
    this.updateParticles();
    this.updateWorldEvents();

    // 6. Recompute counters
    this.recomputeCounts();
  }

  /**
   * Absorb lingering life essence from nearby dying NPCs, wildlife, or ancient trees
   * into the Sacred World Tree, fueling its growth across 5 visible stages!
   */
  public absorbLifeIntoWorldTree(tx: number, ty: number, amount: number, isHuman: boolean): void {
    if (this.worldTreeX <= 0 || this.worldTreeY <= 0 || amount <= 0) return;
    const aura = WORLD_TREE_AURA_RADIUS[this.worldTreeStage] + 10;
    const dx = this.worldTreeX - tx;
    const dy = this.worldTreeY - ty;
    if (Math.abs(dx) > aura || Math.abs(dy) > aura) return;

    const prevStage = this.worldTreeStage;
    this.worldTreeVitality = clampInt(
      this.worldTreeVitality + amount,
      0,
      SIM_RULES.worldTreeMaxVitality
    );
    this.worldTreeAbsorbed += amount;
    this.worldTreeStage = this.computeWorldTreeStage(this.worldTreeVitality);

    // Emit emerald/gold soul-mote flowing toward the World Tree!
    const vx = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const vy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    this.spawnParticle(tx * 8 + 4, ty * 8 + 2, vx, vy, 12, isHuman ? 22 : 14);
    this.spawnParticle(this.worldTreeX * 8 + 4, this.worldTreeY * 8 - 4, 0, -1, 8, 29);

    if (this.worldTreeStage > prevStage) {
      this.announceWorldTreeStageChange(prevStage, this.worldTreeStage);
    }
  }

  private announceWorldTreeStageChange(prevStage: number, nextStage: number): void {
    const zhName = WORLD_TREE_STAGE_NAMES_ZH[nextStage] ?? '圣树';
    const enName = WORLD_TREE_STAGE_NAMES_EN[nextStage] ?? 'SACRED TREE';
    const aura = WORLD_TREE_AURA_RADIUS[nextStage] ?? 30;
    if (nextStage > prevStage) {
      for (let k = 0; k < 6; k++) {
        this.spawnParticle(
          this.worldTreeX * 8 + this.lfsr.nextRange(17) - 4,
          this.worldTreeY * 8 - 6 + this.lfsr.nextRange(10),
          this.lfsr.nextBits(1) ? 1 : -1,
          -1,
          14,
          (k & 1) === 0 ? 22 : 14
        );
      }
      this.pushChronicle(
        'world_tree',
        0,
        this.worldTreeX,
        this.worldTreeY,
        `世界树进阶：圣木汲取万物生息，成长为 Lv.${nextStage}「${zhName}」，生机灵域扩至 ${aura} 格！`,
        true,
        `WORLD TREE EVOLVED TO LV.${nextStage} ${enName} (AURA ${aura})!`,
        true
      );
    } else if (nextStage < prevStage) {
      this.pushChronicle(
        'world_tree',
        this.lastExploitTribe,
        this.worldTreeX,
        this.worldTreeY,
        `圣木凋零：因连番盗采金汁，世界树生机受挫退回 Lv.${nextStage}「${zhName}」！`,
        true,
        `WORLD TREE WITHERED TO LV.${nextStage} ${enName} FROM EXPLOITATION!`,
        true
      );
    }
  }

  /**
   * Living Sacred World Tree Pulse (pure integer + LFSR):
   *  1. Gentle root life-siphon from creatures lingering near its roots (visible emerald/gold motes).
   *  2. Expanding continental vitality blessing (fertile soil, sacred blossoms, crop boost, drought-breaking rain).
   *  3. World Tree Retribution when greedy exploitation pushes worldTreeWrath >= 55.
   */
  private updateWorldTree(): void {
    if (this.worldTreeX <= 0 || this.worldTreeY <= 0) return;
    const wx = this.worldTreeX;
    const wy = this.worldTreeY;
    const prevStage = this.worldTreeStage;
    const aura = WORLD_TREE_AURA_RADIUS[this.worldTreeStage];

    // 1. Calm wrath gradually when undisturbed
    if (this.worldTreeWrath > 0 && this.tick - this.lastExploitTick > 48) {
      this.worldTreeWrath = this.worldTreeWrath > 2 ? this.worldTreeWrath - 2 : 0;
    }

    // 2. Gentle photosynthesis + shrine resonance + root life-siphon from nearby creatures
    const passiveGain = 1 + (this.totalShrines > 0 ? Math.min(3, this.totalShrines) : 0);
    this.worldTreeVitality = clampInt(
      this.worldTreeVitality + passiveGain,
      0,
      SIM_RULES.worldTreeMaxVitality
    );

    // Siphon a small wisp of vitality from nearby wild animals or greedy/aging trespassers inside 8-tile root zone
    let siphoned = 0;
    for (let aid = 0; aid < MAX_ANIMALS && siphoned < 2; aid++) {
      if (this.animAlive[aid] === 0) continue;
      const sp = this.animSpecies[aid] as AnimalSpecies;
      if (sp === AnimalSpecies.FISH) continue;
      const ax = this.animX[aid] >> FP_SHIFT;
      const ay = this.animY[aid] >> FP_SHIFT;
      if (Math.abs(ax - wx) <= 8 && Math.abs(ay - wy) <= 8 && this.lfsr.nextBits(2) === 0) {
        if (this.animHp[aid] <= 4) {
          this.animAlive[aid] = 0;
          this.absorbLifeIntoWorldTree(ax, ay, 8, false);
        } else {
          this.animHp[aid] -= 3;
          this.worldTreeVitality = clampInt(this.worldTreeVitality + 4, 0, SIM_RULES.worldTreeMaxVitality);
          this.worldTreeAbsorbed += 4;
          const vx = wx > ax ? 1 : wx < ax ? -1 : 0;
          const vy = wy > ay ? 1 : wy < ay ? -1 : 0;
          this.spawnParticle(ax * 8 + 4, ay * 8 + 2, vx, vy, 10, 14);
        }
        siphoned++;
      }
    }

    // 3. Continental Vitality Blessing inside expanding aura radius
    const blessingSamples = 2 + this.worldTreeStage * 2;
    for (let s = 0; s < blessingSamples; s++) {
      const rx = clampInt(wx + this.lfsr.nextRange(aura * 2 + 1) - aura, 2, GRID_W - 3);
      const ry = clampInt(wy + this.lfsr.nextRange(aura * 2 + 1) - aura, 2, GRID_H - 3);
      const cell = ry * GRID_W + rx;
      const t = this.terrain[cell] as Terrain;
      const b = this.building[cell] as BuildingType;

      if (b === BuildingType.FARM && this.farmGrowth[cell] < 14) {
        this.farmGrowth[cell] = Math.min(14, this.farmGrowth[cell] + 2);
      } else if (t === Terrain.GRASS && b === BuildingType.NONE && this.lfsr.nextBits(2) === 0) {
        this.terrain[cell] = Terrain.FERTILE;
      } else if (
        (t === Terrain.GRASS || t === Terrain.FERTILE) &&
        b === BuildingType.NONE &&
        this.resourceType[cell] === ResourceType.NONE &&
        this.lfsr.nextBits(3) === 0
      ) {
        if (this.lfsr.nextBits(2) === 0) {
          this.resourceType[cell] = ResourceType.BERRY;
          this.resourceAmt[cell] = 8;
        } else {
          this.resourceType[cell] = ResourceType.TREE;
          this.resourceAmt[cell] = 4;
          this.treeAge[cell] = 10;
          this.treeSpecies[cell] =
            this.lfsr.nextBits(1) === 0 ? TreeSpecies.BLOSSOM : TreeSpecies.OAK;
        }
      }
    }

    // At Stage 3 & Stage 4, World Tree canopy transpiration actively breaks local droughts!
    if (this.worldTreeStage >= 3) {
      const wz = tileToWeatherIdx(wx, wy);
      if (this.weatherGrid[wz] === WeatherType.DROUGHT) {
        this.weatherMoisture[wz] = 175;
        this.weatherGrid[wz] = WeatherType.RAIN;
      }
    }

    // Emit glowing canopy pollen (crimson sparks if wrathful, emerald-gold if serene!)
    const pollenCount = 1 + (this.worldTreeStage >> 1);
    for (let p = 0; p < pollenCount; p++) {
      const col =
        this.worldTreeWrath >= 45
          ? (p & 1) === 0
            ? 24
            : 26
          : (p & 1) === 0
            ? 22
            : 14;
      this.spawnParticle(
        wx * 8 + this.lfsr.nextRange(15) - 3,
        wy * 8 - 4 - this.worldTreeStage * 3 + this.lfsr.nextRange(8),
        this.lfsr.nextBits(1) ? 1 : -1,
        1,
        10,
        col
      );
    }

    // 4. World Tree Retribution (神木反噬) when greedy exploitation enrages it!
    if (this.worldTreeWrath >= 55) {
      let punished = 0;
      for (let id = 0; id < MAX_NPCS && punished < 4; id++) {
        if (this.npcAlive[id] === 0) continue;
        const ntx = this.npcX[id] >> FP_SHIFT;
        const nty = this.npcY[id] >> FP_SHIFT;
        if (Math.abs(ntx - wx) > 12 || Math.abs(nty - wy) > 12) continue;
        const nTribe = this.npcTribe[id] as TribeId;
        const isGreedyTarget =
          this.npcState[id] === NpcState.EXPLOIT ||
          nTribe === this.lastExploitTribe ||
          this.tribeTreeAttitude[nTribe] <= -20;
        if (!isGreedyTarget) continue;

        const dmg = 14 + this.worldTreeStage * 3;
        this.npcFlash[id] = 6;
        const vx = wx > ntx ? 1 : wx < ntx ? -1 : 0;
        const vy = wy > nty ? 1 : wy < nty ? -1 : 0;
        this.spawnParticle(ntx * 8 + 4, nty * 8 + 2, vx, vy, 10, 24);
        if (this.npcHp[id] <= dmg) {
          this.killNpc(id);
        } else {
          this.npcHp[id] -= dmg;
          this.worldTreeVitality = clampInt(this.worldTreeVitality + 6, 0, SIM_RULES.worldTreeMaxVitality);
          this.worldTreeAbsorbed += 6;
        }
        punished++;
      }

      // Summon a forest guardian wolf near the roots when wrath spikes high!
      if (this.worldTreeWrath >= 72 && this.wolfCount < 32 && this.lfsr.nextBits(2) === 0) {
        const sx = clampInt(wx + this.lfsr.nextRange(5) - 2, 2, GRID_W - 3);
        const sy = clampInt(wy + this.lfsr.nextRange(5) - 2, 2, GRID_H - 3);
        if (this.isTileWalkable(sy * GRID_W + sx)) {
          this.spawnAnimal(AnimalSpecies.WOLF, 0, sx * FP_ONE_TILE + 8, sy * FP_ONE_TILE + 8);
          this.pushChronicle(
            'world_tree',
            this.lastExploitTribe,
            wx,
            wy,
            `神木反噬：世界树因盗采震怒，汲取冒犯者生机并召来林狼护卫圣境！`,
            true,
            `WORLD TREE WRATH: LIFE SIPHON & GUARDIAN WOLF UNLEASHED!`,
            true
          );
        }
      }
      this.worldTreeWrath = Math.max(0, this.worldTreeWrath - 6);
    }

    // 5. Detect stage transition
    this.worldTreeStage = this.computeWorldTreeStage(this.worldTreeVitality);
    if (this.worldTreeStage !== prevStage) {
      this.announceWorldTreeStageChange(prevStage, this.worldTreeStage);
    }
  }

  /**
   * Macro World History Director (pure integer + 32-bit LFSR):
   * - Monarch Elections (国王选举)
   * - Celestial Phenomena (日食血月 / 流星骤雨 / 极光垂天)
   * - Great Continental Drought (大地干旱)
   * - Drifting Locust Swarm (蝗虫突袭)
   */
  private updateWorldEvents(): void {
    // A. Celestial event lifecycle
    if (this.celestialTimer > 0) {
      this.celestialTimer--;
      if (this.celestialEvent === CelestialEvent.METEOR_SHOWER && (this.tick & 3) === 0) {
        const mx = this.lfsr.nextRange(GRID_W) * 8;
        const my = this.lfsr.nextRange(GRID_H >> 1) * 8;
        this.spawnParticle(mx, my, 2, 2, 8, this.lfsr.nextBits(1) ? 22 : 31);
      } else if (this.celestialEvent === CelestialEvent.AURORA && (this.tick & 7) === 0) {
        const ax = this.lfsr.nextRange(GRID_W) * 8;
        const ay = (4 + this.lfsr.nextRange(18)) * 8;
        this.spawnParticle(ax, ay, 1, 0, 10, this.lfsr.nextBits(1) ? 14 : 29);
      }
      if (this.celestialTimer === 0) {
        this.celestialEvent = CelestialEvent.NONE;
      }
    }

    // B. Great Drought timer
    if (this.greatDroughtTimer > 0) {
      this.greatDroughtTimer--;
      if ((this.tick & 31) === 0) {
        const z = this.lfsr.nextRange(WEATHER_CELLS);
        this.weatherGrid[z] = WeatherType.DROUGHT;
        this.weatherMoisture[z] = 10;
      }
    }

    // C. Drifting Locust Swarm (devours farms & berry bushes until dispersed by rain or time)
    if (this.locustActive) {
      this.locustTimer--;
      this.locustX = clampInt(this.locustX + this.locustVx, 4 * FP_ONE_TILE, (GRID_W - 5) * FP_ONE_TILE);
      this.locustY = clampInt(this.locustY + this.locustVy, 4 * FP_ONE_TILE, (GRID_H - 5) * FP_ONE_TILE);
      if ((this.tick & 31) === 0) {
        this.locustVx = clampInt(this.locustVx + (this.lfsr.nextRange(3) - 1), -4, 4);
        this.locustVy = clampInt(this.locustVy + (this.lfsr.nextRange(3) - 1), -3, 3);
        if (this.locustVx === 0 && this.locustVy === 0) this.locustVx = 2;
      }

      const ltx = this.locustX >> FP_SHIFT;
      const lty = this.locustY >> FP_SHIFT;
      const localW = this.getLocalWeatherAt(ltx, lty);
      if (localW === WeatherType.STORM || localW === WeatherType.RAIN) {
        this.locustTimer = this.locustTimer > 8 ? this.locustTimer - 8 : 0;
      }

      // Devour ripe crops & berries inside 9x7 swarm footprint
      if ((this.tick & 3) === 0) {
        for (let oy = -3; oy <= 3; oy++) {
          const ny = lty + oy;
          if (ny < 1 || ny >= GRID_H - 1) continue;
          for (let ox = -4; ox <= 4; ox++) {
            const nx = ltx + ox;
            if (nx < 1 || nx >= GRID_W - 1) continue;
            const c = ny * GRID_W + nx;
            if (this.building[c] === BuildingType.FARM && this.farmGrowth[c] > 1) {
              this.farmGrowth[c] = 1;
              if (this.lfsr.nextBits(2) === 0) {
                this.spawnParticle(nx * 8 + 4, ny * 8 + 4, 1, -1, 6, 23);
              }
            } else if (this.resourceType[c] === ResourceType.BERRY && this.resourceAmt[c] > 0) {
              this.resourceAmt[c] = Math.max(0, this.resourceAmt[c] - 2);
            }
          }
        }
      }

      if (this.locustTimer <= 0) {
        this.locustActive = false;
        this.pushChronicle(
          'locust',
          0,
          ltx,
          lty,
          `蝗灾平息：席卷${getRegionNameZh(ltx, lty)}的蝗群终于散去，农田重获喘息。`,
          false,
          `LOCUST SWARM DISPERSED OVER (${ltx},${lty}).`,
          true
        );
      }
    }

    // D. Periodic World Turning-Point Trigger (Celestial / Great Drought / Locust Swarm)
    if (this.tick >= 260 && (this.tick % 320) === 0) {
      const roll = this.lfsr.nextRange(10);
      if (roll <= 3 && this.celestialEvent === CelestialEvent.NONE) {
        const pick = (1 + this.lfsr.nextRange(3)) as CelestialEvent;
        this.celestialEvent = pick;
        this.celestialTimer = SIM_RULES.celestialDurationTicks;
        const meta = CELESTIAL_META[pick];
        if (pick === CelestialEvent.AURORA) {
          // Aurora heals sickness & nudges rivals toward peace!
          for (let id = 0; id < MAX_NPCS; id++) {
            if (this.npcAlive[id] === 1 && this.npcSick[id] > 0) {
              this.npcSick[id] = this.npcSick[id] >> 1;
            }
          }
          for (let a = 1; a <= this.activeTribeCount; a++) {
            for (let b = a + 1; b <= this.activeTribeCount; b++) {
              if (this.getDiplomacy(a as TribeId, b as TribeId) === DiplomacyState.RIVAL && this.lfsr.nextBits(1) === 0) {
                this.setDiplomacy(a as TribeId, b as TribeId, DiplomacyState.NEUTRAL);
              }
            }
          }
        }
        this.pushChronicle(
          'celestial',
          0,
          GRID_W >> 1,
          GRID_H >> 1,
          `天象骤变：苍穹现「${meta.name}」异象！${meta.effect}。`,
          true,
          `CELESTIAL OMEN: ${meta.nameEn} APPEARS IN THE SKY!`,
          true
        );
      } else if (roll === 4 || roll === 5) {
        if (!this.locustActive) {
          const sx = 12 + this.lfsr.nextRange(GRID_W - 24);
          const sy = 12 + this.lfsr.nextRange(GRID_H - 24);
          this.locustActive = true;
          this.locustX = sx * FP_ONE_TILE + FP_HALF_TILE;
          this.locustY = sy * FP_ONE_TILE + FP_HALF_TILE;
          this.locustVx = this.lfsr.nextBits(1) === 0 ? 3 : -3;
          this.locustVy = this.lfsr.nextRange(3) - 1;
          this.locustTimer = SIM_RULES.locustDurationTicks;
          this.pushChronicle(
            'locust',
            0,
            sx,
            sy,
            `蝗虫突袭：漫天蝗群自${getRegionNameZh(sx, sy)} (${sx}, ${sy}) 压境，正疯狂啃食农田与浆果！`,
            true,
            `LOCUST SWARM STRIKES (${sx},${sy})! CROPS DEVOURED!`,
            true
          );
        }
      } else if (roll === 6 && this.greatDroughtTimer === 0) {
        this.greatDroughtTimer = SIM_RULES.greatDroughtDurationTicks;
        for (let z = 0; z < WEATHER_CELLS; z++) {
          if (this.lfsr.nextRange(10) < 7) {
            this.weatherGrid[z] = WeatherType.DROUGHT;
            this.weatherMoisture[z] = 8;
          }
        }
        this.pushChronicle(
          'drought',
          0,
          GRID_W >> 1,
          GRID_H >> 1,
          `大地干旱：赤日炎炎，大陆七成地域陷入持久大旱，农作迟滞且山火易燃！`,
          true,
          `GREAT DROUGHT PARCHES THE CONTINENT! HARVESTS SLOW!`,
          true
        );
      }
    }

    // E. Monarch Elections (国王选举 — each thriving realm crowns an actual living NPC!)
    if ((this.tick % 90) === 45) {
      for (let s = 1; s <= this.activeTribeCount; s++) {
        const t = s as TribeId;
        const curKing = this.tribeKingId[t];
        const kingStillAlive = curKing >= 0 && curKing < MAX_NPCS && this.npcAlive[curKing] === 1 && this.npcTribe[curKing] === t;
        if (kingStillAlive) continue;
        this.tribeKingId[t] = -1;

        if (this.tribePop[t] >= SIM_RULES.monarchMinPop) {
          let bestNpc = -1;
          let bestScore = -1;
          for (let id = 0; id < MAX_NPCS; id++) {
            if (this.npcAlive[id] === 0 || this.npcTribe[id] !== t) continue;
            if (this.npcAge[id] < SIM_RULES.npcChildAgeTicks) continue;
            const g = this.npcGenes[id];
            const score =
              (this.npcHp[id] >> 1) +
              getGeneDiligence(g) * 4 +
              getGeneExplore(g) * 2 +
              (this.npcAge[id] >> 3);
            if (score > bestScore) {
              bestScore = score;
              bestNpc = id;
            }
          }
          if (bestNpc !== -1) {
            this.tribeKingId[t] = bestNpc;
            const nIdx = (bestNpc + this.lfsr.nextRange(MONARCH_NAMES_ZH.length)) % MONARCH_NAMES_ZH.length;
            const isPeaceful = !this.hasAnyRival(t);
            const eIdx = isPeaceful
              ? 1 // 和平之王
              : this.tribeCastles[t] > 0 || this.tribeTrait[t] === CivTrait.ARCHITECT
                ? 0 // 筑城之王
                : this.tribeTrait[t] === CivTrait.SEAFARER
                  ? 2 // 航海之王
                  : this.tribeTrait[t] === CivTrait.AGRARIAN
                    ? 3 // 丰年之王
                    : this.tribeTrait[t] === CivTrait.VANGUARD
                      ? 4 // 雄狮之王
                      : 5; // 圣明之王

            this.tribeKingNameZh[t] = `${MONARCH_NAMES_ZH[nIdx]}·${MONARCH_EPITHETS_ZH[eIdx]}`;
            this.tribeKingNameEn[t] = `KING ${MONARCH_NAMES_EN[nIdx]} ${MONARCH_EPITHETS_EN[eIdx]}`;
            const kx = this.npcX[bestNpc] >> FP_SHIFT;
            const ky = this.npcY[bestNpc] >> FP_SHIFT;
            this.spawnParticle(kx * 8 + 4, ky * 8 - 2, 0, -1, 14, 22);
            this.spawnParticle(kx * 8 + 2, ky * 8 - 1, -1, -1, 12, 31);
            this.spawnParticle(kx * 8 + 6, ky * 8 - 1, 1, -1, 12, 31);
            this.pushChronicle(
              'monarch',
              t,
              kx,
              ky,
              `国王选举：${this.tribeNames[t]}推举贤者「${this.tribeKingNameZh[t]}」登基执政！`,
              true,
              `ELECTION: ${this.tribeNamesEn[t]} CROWNS ${this.tribeKingNameEn[t]}!`,
              true
            );
          }
        }
      }
    }
  }

  /** Excavate a stone-lined water moat ring around a newly built Grand Castle with southern drawbridge! */
  private digCastleMoat(cx: number, cy: number, tribe: TribeId): number {
    let dug = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== 2) continue;
        const mx = cx + dx;
        const my = cy + dy;
        if (mx < 2 || mx >= GRID_W - 2 || my < 2 || my >= GRID_H - 2) continue;
        const mi = my * GRID_W + mx;
        if (!isFlatBuildableTerrain(this.terrain[mi])) continue;
        const mb = this.building[mi] as BuildingType;
        if (
          this.resourceType[mi] === ResourceType.WORLD_TREE ||
          mb === BuildingType.TOTEM ||
          mb === BuildingType.HOUSE ||
          mb === BuildingType.HALL ||
          mb === BuildingType.CASTLE ||
          mb === BuildingType.ARENA ||
          mb === BuildingType.THEATER ||
          mb === BuildingType.HOSPITAL ||
          mb === BuildingType.LIBRARY ||
          mb === BuildingType.COLOSSEUM ||
          mb === BuildingType.DOCK
        ) {
          continue;
        }

        // Leave southern gateway (and intersecting main roads) as wooden drawbridges!
        if ((dx === 0 && dy === 2) || (mb === BuildingType.ROAD && (dx === 0 || dy === 0))) {
          this.building[mi] = BuildingType.BRIDGE;
          this.owner[mi] = tribe;
          this.buildingHp[mi] = 220;
          continue;
        }

        this.resourceType[mi] = ResourceType.NONE;
        this.resourceAmt[mi] = 0;
        this.tileFire[mi] = 0;
        this.building[mi] = BuildingType.MOAT;
        this.owner[mi] = tribe;
        this.territory[mi] = tribe;
        this.territoryStr[mi] = 240;
        this.buildingHp[mi] = 255;
        dug++;
      }
    }
    return dug;
  }

  public getDayPhase(): DayPhase {
    const m = this.tick % DAY_CYCLE_TICKS;
    if (m < 80) return DayPhase.DAWN;
    if (m < 260) return DayPhase.DAY;
    return DayPhase.DUSK;
  }

  private isTileFlammable(cell: number): boolean {
    const b = this.building[cell] as BuildingType;
    if (
      b === BuildingType.CASTLE ||
      b === BuildingType.MOAT ||
      b === BuildingType.ARENA ||
      b === BuildingType.THEATER ||
      b === BuildingType.HOSPITAL ||
      b === BuildingType.LIBRARY ||
      b === BuildingType.COLOSSEUM ||
      b === BuildingType.TOTEM ||
      b === BuildingType.ROAD ||
      b === BuildingType.BRIDGE
    ) {
      return false;
    }
    if (
      b === BuildingType.HOUSE ||
      b === BuildingType.FARM ||
      b === BuildingType.PALISADE ||
      b === BuildingType.TOWER ||
      b === BuildingType.DOCK ||
      b === BuildingType.HALL
    ) {
      return true;
    }
    return this.resourceType[cell] === ResourceType.TREE && this.resourceAmt[cell] > 0;
  }

  private nextFireCell(start: number): number {
    const limit = (GRID_H - 1) * GRID_W;
    for (let i = start; i < limit; i++) {
      const x = i % GRID_W;
      if (x === 0 || x === GRID_W - 1) continue;
      if (this.tileFire[i] !== 0) return i;
    }
    return -1;
  }

  private nextActiveBuildingCell(start: number): number {
    const limit = (GRID_H - 1) * GRID_W;
    for (let i = start; i < limit; i++) {
      const x = i % GRID_W;
      if (x === 0 || x === GRID_W - 1) continue;
      const b = this.building[i];
      if (b !== BuildingType.NONE && b !== BuildingType.ROAD && b !== BuildingType.BRIDGE) return i;
    }
    return -1;
  }

  private nextAliveNpc(start: number): number {
    for (let id = start; id < MAX_NPCS; id++) {
      if (this.npcAlive[id] !== 0) return id;
    }
    return -1;
  }

  private nextAliveAnimal(start: number): number {
    for (let aid = start; aid < MAX_ANIMALS; aid++) {
      if (this.animAlive[aid] !== 0) return aid;
    }
    return -1;
  }

  private nextAliveBoat(start: number): number {
    for (let bid = start; bid < MAX_BOATS; bid++) {
      if (this.boatAlive[bid] !== 0) return bid;
    }
    return -1;
  }

  private updateTileFires(): void {
    for (let i = this.nextFireCell(GRID_W + 1); i >= 0; i = this.nextFireCell(i + 1)) {
      const x = i % GRID_W;
      const y = (i / GRID_W) | 0;
      const f = this.tileFire[i];
      if (f === 0) continue;

        const localW = this.getLocalWeatherAt(x, y);
        // Smoke & ember particles
        if (this.lfsr.nextBits(1) === 0) {
          this.spawnParticle(
            x * 8 + 2 + this.lfsr.nextBits(2),
            y * 8 + 2,
            this.lfsr.nextBits(1) ? 1 : -1,
            -1,
            6 + this.lfsr.nextBits(2),
            this.lfsr.nextBits(1) ? 26 : 19
          );
        }

        // Local rain extinguishes fire rapidly
        if (localW === WeatherType.RAIN || localW === WeatherType.STORM) {
          this.tileFire[i] = f > 3 ? f - 3 : 0;
          continue;
        }

        // Spread fire to flammable neighbors (faster in drought/breeze!)
        const spreadMask = localW === WeatherType.DROUGHT ? 3 : 7;
        if (f >= 3 && (this.lfsr.nextBits(3) & spreadMask) === 0) {
          const d = this.lfsr.nextBits(2);
          const nx = x + DX4[d];
          const ny = y + DY4[d];
          const ni = ny * GRID_W + nx;
          if (this.tileFire[ni] === 0 && this.isTileFlammable(ni)) {
            this.tileFire[ni] = 4;
          }
        }

        // Burn damage to wooden buildings, farms, and forests
        const b = this.building[i] as BuildingType;
        const own = this.owner[i] as TribeId;
        if (b !== BuildingType.NONE && b !== BuildingType.CASTLE && b !== BuildingType.TOTEM) {
          const dmg = b === BuildingType.HALL ? 18 : 30;
          if (this.buildingHp[i] <= dmg) {
            const bName = BUILDING_NAMES[b];
            this.building[i] = BuildingType.NONE;
            this.owner[i] = 0;
            this.farmGrowth[i] = 0;
            this.buildingHp[i] = 0;
            this.tileFire[i] = 1;
            if (own >= 1 && own <= MAX_TRIBES) {
              this.pushChronicle(
                'fire',
                own,
                x,
                y,
                `大火焚毁：${this.tribeNames[own]}位于 (${x}, ${y}) 的${bName}化为焦土！`
              );
            }
          } else {
            this.buildingHp[i] -= dmg;
          }
        } else if (this.resourceType[i] === ResourceType.TREE) {
          if (this.resourceAmt[i] <= 3) {
            this.resourceType[i] = ResourceType.STUMP;
            this.resourceAmt[i] = 0;
            this.treeAge[i] = 0;
            // Wood ash can fertilize burned forest soil!
            if (this.terrain[i] === Terrain.GRASS && this.lfsr.nextBits(1) === 0) {
              this.terrain[i] = Terrain.FERTILE;
            }
            this.tileFire[i] = 1;
          } else {
            this.resourceAmt[i] -= 3;
          }
        }

        // Natural burn-out decay
        if (this.lfsr.nextBits(1) === 0) {
          this.tileFire[i] = f > 0 ? f - 1 : 0;
        }
    }
  }

  private updatePheromones(): void {
    // Emit from 160x90 grid downsampled into 80x45 pheromone macro-cells
    for (let y = 0; y < GRID_H; y++) {
      const py = y >> 1;
      for (let x = 0; x < GRID_W; x++) {
        const i = y * GRID_W + x;
        const pi = py * PHER_W + (x >> 1);
        const rt = this.resourceType[i];
        const b = this.building[i];
        const own = this.owner[i];

        if ((rt === ResourceType.BERRY && this.resourceAmt[i] > 0) || (b === BuildingType.FARM && this.farmGrowth[i] >= 8)) {
          if (this.pherFood[pi] < SIM_RULES.pheromoneFoodDeposit) {
            this.pherFood[pi] = SIM_RULES.pheromoneFoodDeposit;
          }
        }
        if (
          (b === BuildingType.TOTEM ||
            b === BuildingType.HOUSE ||
            b === BuildingType.HALL ||
            b === BuildingType.CASTLE) &&
          own >= 1 &&
          own <= MAX_TRIBES
        ) {
          const homeBase = (own - 1) * PHER_CELLS;
          const val =
            b === BuildingType.CASTLE || b === BuildingType.TOTEM
              ? SIM_RULES.pheromoneHomeDeposit
              : 175;
          if (this.pherHome[homeBase + pi] < val) {
            this.pherHome[homeBase + pi] = val;
          }
        }
      }
    }

    // Diffuse & decay food + danger pheromones over 80x45
    for (let py = 1; py < PHER_H - 1; py++) {
      const row = py * PHER_W;
      for (let px = 1; px < PHER_W - 1; px++) {
        const pi = row + px;
        const fc = this.pherFood[pi];
        const fN = this.pherFood[pi - 1] + this.pherFood[pi + 1] + this.pherFood[pi - PHER_W] + this.pherFood[pi + PHER_W];
        let fn = (fc * 4 + fN) >> 3;
        fn = fn > 3 ? fn - 3 : 0;
        this.pherFoodTmp[pi] = fn > 255 ? 255 : fn;

        const dc = this.pherDanger[pi];
        const dN = this.pherDanger[pi - 1] + this.pherDanger[pi + 1] + this.pherDanger[pi - PHER_W] + this.pherDanger[pi + PHER_W];
        let dn = (dc * 4 + dN) >> 3;
        dn = dn > 7 ? dn - 7 : 0;
        this.pherDangerTmp[pi] = dn > 255 ? 255 : dn;
      }
    }
    this.pherFood.set(this.pherFoodTmp);
    this.pherDanger.set(this.pherDangerTmp);

    // Diffuse & decay home scent for active tribes (1..activeTribeCount)
    for (let t = 0; t < this.activeTribeCount; t++) {
      const base = t * PHER_CELLS;
      for (let py = 1; py < PHER_H - 1; py++) {
        const row = base + py * PHER_W;
        for (let px = 1; px < PHER_W - 1; px++) {
          const i = row + px;
          const hc = this.pherHome[i];
          const hN = this.pherHome[i - 1] + this.pherHome[i + 1] + this.pherHome[i - PHER_W] + this.pherHome[i + PHER_W];
          let hn = (hc * 4 + hN) >> 3;
          hn = hn > 2 ? hn - 2 : 0;
          this.pherHomeTmp[i] = hn > 255 ? 255 : hn;
        }
      }
    }
    this.pherHome.set(this.pherHomeTmp);
  }

  private isTileWalkable(cell: number): boolean {
    if (this.building[cell] === BuildingType.BRIDGE || this.building[cell] === BuildingType.DOCK) {
      return true;
    }
    return isWalkableTerrain(this.terrain[cell] as Terrain);
  }

  private updateFarmsAndBuildings(): void {
    const halfTick = (this.tick % 14) === 0;

    for (let i = this.nextActiveBuildingCell(GRID_W + 1); i >= 0; i = this.nextActiveBuildingCell(i + 1)) {
      const x = i % GRID_W;
      const y = (i / GRID_W) | 0;
      const b = this.building[i];
      if (b === BuildingType.NONE || b === BuildingType.ROAD || b === BuildingType.BRIDGE) continue;

        const own = this.owner[i] as TribeId;
        const localW = this.getLocalWeatherAt(x, y);

        if (b === BuildingType.FARM) {
          const isWet =
            localW === WeatherType.RAIN ||
            localW === WeatherType.STORM ||
            this.celestialEvent === CelestialEvent.METEOR_SHOWER;
          const isAgrarian = own >= 1 && this.tribeTrait[own] === CivTrait.AGRARIAN;
          const hasLibBonus = own >= 1 && this.tribeLibraries[own] > 0;
          const shouldGrow =
            isWet
              ? true
              : localW === WeatherType.DROUGHT
                ? halfTick && this.lfsr.nextBits(1) === 0
                : halfTick;
          if (shouldGrow && this.farmGrowth[i] < 15) {
            const step =
              (this.terrain[i] === Terrain.FERTILE ? 2 : 1) +
              (isAgrarian ? 1 : 0) +
              (hasLibBonus && this.lfsr.nextBits(1) === 0 ? 1 : 0);
            this.farmGrowth[i] = Math.min(15, this.farmGrowth[i] + step);
          }
        } else if (halfTick && b === BuildingType.HOSPITAL && own >= 1 && own <= MAX_TRIBES) {
          // Hospital emits soothing healing sparkles & cures nearby sick villagers
          if (this.lfsr.nextBits(2) === 0) {
            this.spawnParticle(x * 8 + 4, y * 8 - 1, 0, -1, 7, 4);
          }
        } else if (halfTick && b === BuildingType.LIBRARY && own >= 1 && own <= MAX_TRIBES) {
          // Library sparks scholarly wisdom & fosters diplomacy/trade between literate realms
          if (this.lfsr.nextBits(3) === 0) {
            this.spawnParticle(x * 8 + 4, y * 8 - 2, 0, -1, 7, 29);
          }
          if (this.lfsr.nextRange(520) === 0) {
            for (let o = 1; o <= this.activeTribeCount; o++) {
              if (o === own) continue;
              if (this.getDiplomacy(own, o as TribeId) === DiplomacyState.NEUTRAL) {
                this.setDiplomacy(own, o as TribeId, DiplomacyState.TRADE);
                this.pushChronicle(
                  'diplomacy',
                  own,
                  x,
                  y,
                  `文教兴邦：${this.tribeNames[own]}藏书阁与${this.tribeNames[o]}互译典籍，两国缔结商贸盟约！`,
                  false,
                  `ACADEMY: ${this.tribeNamesEn[own]} & ${this.tribeNamesEn[o]} FORGE SCHOLARLY PACT!`,
                  true
                );
                break;
              }
            }
          }
        } else if (halfTick && b === BuildingType.COLOSSEUM && own >= 1 && own <= MAX_TRIBES) {
          // Grand Colosseum hosts roaring tournaments that train guards & channel martial rivalry!
          if (this.lfsr.nextBits(2) === 0) {
            this.spawnParticle(
              x * 8 + 3 + this.lfsr.nextBits(2),
              y * 8,
              this.lfsr.nextBits(1) ? 1 : -1,
              -1,
              7,
              this.lfsr.nextBits(1) === 0 ? 22 : 24
            );
          }
          if (this.lfsr.nextRange(480) === 0) {
            for (let o = 1; o <= this.activeTribeCount; o++) {
              if (o !== own && this.getDiplomacy(own, o as TribeId) === DiplomacyState.RIVAL) {
                this.setDiplomacy(own, o as TribeId, DiplomacyState.NEUTRAL);
                break;
              }
            }
            this.pushChronicle(
              'festival',
              own,
              x,
              y,
              `斗兽盛典：${this.tribeNames[own]}在 (${x}, ${y}) 大斗兽场举行角斗锦标赛，万众欢腾！`,
              false,
              `TOURNAMENT: ${this.tribeNamesEn[own]} HOSTS GRAND COLOSSEUM GAMES AT (${x},${y})!`,
              true
            );
          }
        } else if (halfTick && (b === BuildingType.ARENA || b === BuildingType.THEATER) && own >= 1 && own <= MAX_TRIBES) {
          // Festive civic sparks & occasional peace-promoting Tribal / World Games!
          if (this.lfsr.nextBits(2) === 0) {
            this.spawnParticle(
              x * 8 + 2 + this.lfsr.nextBits(2),
              y * 8,
              this.lfsr.nextBits(1) ? 1 : -1,
              -1,
              7,
              b === BuildingType.ARENA ? 22 : 30
            );
          }
          if (this.lfsr.nextRange(420) === 0) {
            // Host games / festival that fosters peace & trade with another realm!
            for (let o = 1; o <= this.activeTribeCount; o++) {
              if (o === own) continue;
              const d = this.getDiplomacy(own, o as TribeId);
              if (d === DiplomacyState.RIVAL) {
                this.setDiplomacy(own, o as TribeId, DiplomacyState.NEUTRAL);
                break;
              } else if (d === DiplomacyState.NEUTRAL) {
                this.setDiplomacy(own, o as TribeId, DiplomacyState.TRADE);
                break;
              }
            }
            const venueZh = b === BuildingType.ARENA ? '万邦运动会' : '盛世游艺大典';
            const venueEn = b === BuildingType.ARENA ? 'GRAND ATHLETIC GAMES' : 'ROYAL THEATER FESTIVAL';
            this.pushChronicle(
              'festival',
              own,
              x,
              y,
              `和平盛事：${this.tribeNames[own]}在 (${x}, ${y}) 举办「${venueZh}」，四方宾朋欢聚一堂！`,
              false,
              `FESTIVAL: ${this.tribeNamesEn[own]} HOSTS ${venueEn} AT (${x},${y})!`,
              true
            );
          }
        } else if (halfTick && b === BuildingType.TOTEM) {
          if (localW !== WeatherType.RAIN && this.lfsr.nextBits(3) === 0) {
            this.spawnParticle(
              x * 8 + 3 + this.lfsr.nextBits(1),
              y * 8 + 2,
              this.lfsr.nextBits(1) === 0 ? 0 : this.lfsr.nextBits(1) === 0 ? -1 : 1,
              -1,
              5 + this.lfsr.nextBits(2),
              this.lfsr.nextBits(1) === 0 ? 22 : 26
            );
          }
        } else if (halfTick && b === BuildingType.DOCK && own >= 1 && own <= MAX_TRIBES) {
          if (this.lfsr.nextBits(3) === 0) {
            this.tribeFoodStock[own] += 2;
            this.spawnParticle(x * 8 + 4, y * 8 + 4, 0, -1, 5, 4);
          }
          const boatCost = this.tribeTrait[own] === CivTrait.SEAFARER ? SIM_RULES.woodCostBoat - 2 : SIM_RULES.woodCostBoat;
          if (this.tribeWoodStock[own] >= boatCost && this.lfsr.nextBits(4) === 0) {
            const waterAdj = this.findAdjacentWaterTile(x, y);
            if (waterAdj) {
              const bid = this.spawnBoat(
                own,
                waterAdj[0] * FP_ONE_TILE + FP_HALF_TILE,
                waterAdj[1] * FP_ONE_TILE + FP_HALF_TILE,
                packGenes(11, 8, 7, 7)
              );
              if (bid !== -1) {
                this.tribeWoodStock[own] -= boatCost;
                this.pushChronicle(
                  'maritime',
                  own,
                  x,
                  y,
                  `${this.tribeNames[own]} 的造船工在 (${x}, ${y}) 码头下水了一艘远航帆船！`
                );
              }
            }
          }
        } else if (halfTick && b === BuildingType.TOWER && own >= 1 && own <= MAX_TRIBES) {
          this.fireWatchtower(x, y, own, 3, 12);
        } else if (halfTick && b === BuildingType.SHRINE && own >= 1 && own <= MAX_TRIBES) {
          // Sacred Tree Shrine channels faith into the World Tree & emits golden incense sparks
          if (this.lfsr.nextBits(3) === 0) {
            this.spawnParticle(x * 8 + 4, y * 8 - 1, 0, -1, 8, this.lfsr.nextBits(1) ? 22 : 14);
          }
          if (this.lfsr.nextBits(4) === 0 && this.worldTreeVitality < SIM_RULES.worldTreeMaxVitality) {
            this.worldTreeVitality = Math.min(SIM_RULES.worldTreeMaxVitality, this.worldTreeVitality + 2);
            if (this.worldTreeWrath > 0) this.worldTreeWrath--;
          }
        } else if (halfTick && b === BuildingType.CASTLE && own >= 1 && own <= MAX_TRIBES) {
          // Castles fire long-range defensive volleys & emit royal hearth embers
          this.fireWatchtower(x, y, own, SIM_RULES.castleArrowRange, 18);
          if (this.lfsr.nextBits(3) === 0) {
            this.spawnParticle(x * 8 + 4, y * 8 - 4, 0, -1, 7, 20);
          }
        }
    }
  }

  private findAdjacentWaterTile(tx: number, ty: number): [number, number] | null {
    for (let d = 0; d < 4; d++) {
      const nx = tx + DX4[d];
      const ny = ty + DY4[d];
      if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
      if (isWaterTerrain(this.terrain[ny * GRID_W + nx] as Terrain)) {
        return [nx, ny];
      }
    }
    return null;
  }

  private fireWatchtower(tx: number, ty: number, own: TribeId, range: number, baseDmg: number): void {
    for (let oy = -range; oy <= range; oy++) {
      const ny = ty + oy;
      if (ny < 0 || ny >= GRID_H) continue;
      for (let ox = -range; ox <= range; ox++) {
        const nx = tx + ox;
        if (nx < 0 || nx >= GRID_W) continue;
        let nid = this.tileNpcHead[ny * GRID_W + nx];
        while (nid !== -1) {
          const other = this.npcTribe[nid] as TribeId;
          if (
            this.npcAlive[nid] === 1 &&
            other !== own &&
            this.getDiplomacy(own, other) !== DiplomacyState.TRADE
          ) {
            const dmg = this.tribeTrait[own] === CivTrait.VANGUARD ? baseDmg + 4 : baseDmg;
            if (this.npcHp[nid] <= dmg) {
              this.killNpc(nid);
            } else {
              this.npcHp[nid] -= dmg;
              this.npcFlash[nid] = 5;
            }
            this.tribeSkirmishes[own]++;
            this.pherDanger[tileToPherIdx(nx, ny)] = SIM_RULES.pheromoneDangerDeposit;
            this.spawnParticle(this.npcX[nid] >> 1, this.npcY[nid] >> 1, 0, -1, 6, 31);
            return;
          }
          nid = this.npcNextInTile[nid];
        }
      }
    }
  }

  private updateResourceRegrowth(): void {
    // Stochastic LFSR sampling across 160x90 modulated by LOCAL regional weather, plant aging & ecological load!
    const samples = this.ecologicalLoadPct > 110 ? 110 : this.ecologicalLoadPct > 95 ? 135 : 160;
    for (let s = 0; s < samples; s++) {
      const x = 1 + this.lfsr.nextRange(GRID_W - 2);
      const y = 1 + this.lfsr.nextRange(GRID_H - 2);
      const i = y * GRID_W + x;
      const localW = this.getLocalWeatherAt(x, y);
      if (localW === WeatherType.DROUGHT && this.lfsr.nextBits(1) === 0) continue;

      const t = this.terrain[i];
      const rt = this.resourceType[i];
      const b = this.building[i];

      if (rt === ResourceType.WORLD_TREE) {
        // Sacred World Tree emits golden-emerald pollen & nourishes surrounding land
        if (this.lfsr.nextBits(1) === 0) {
          this.spawnParticle(
            x * 8 + this.lfsr.nextRange(13) - 2,
            y * 8 - 8 + this.lfsr.nextRange(8),
            this.lfsr.nextBits(1) ? 1 : -1,
            1,
            10,
            this.lfsr.nextBits(1) === 0 ? 22 : 14
          );
        }
      } else if (rt === ResourceType.STUMP) {
        if (this.lfsr.nextBits(2) === 0) {
          if (this.lfsr.nextBits(2) === 0 && b === BuildingType.NONE) {
            this.resourceType[i] = ResourceType.TREE;
            this.resourceAmt[i] = 2;
            this.treeAge[i] = 0;
            // Keep prior species or naturally mutate slightly
            if (this.lfsr.nextBits(3) === 0) {
              this.treeSpecies[i] = this.lfsr.nextBits(2) as TreeSpecies;
            }
          } else {
            this.resourceType[i] = ResourceType.NONE;
            this.resourceAmt[i] = 0;
            this.treeAge[i] = 0;
          }
        }
      } else if (rt === ResourceType.BERRY) {
        const boost = localW === WeatherType.RAIN || localW === WeatherType.STORM ? 3 : 2;
        if (this.resourceAmt[i] < 15) {
          this.resourceAmt[i] = Math.min(15, this.resourceAmt[i] + boost);
        }
      } else if (rt === ResourceType.TREE) {
        this.treeAge[i] = Math.min(60000, this.treeAge[i] + 45);
        // Shedding / autumn elder trees release drifting fallen leaf pixels!
        if (this.treeAge[i] >= 1750 && this.lfsr.nextBits(2) === 0) {
          const sp = this.treeSpecies[i] as TreeSpecies;
          const leafCol = sp === TreeSpecies.BLOSSOM ? 30 : sp === TreeSpecies.MAPLE ? 26 : 22;
          this.spawnParticle(x * 8 + 4, y * 8 - 2, 1, 1, 7, leafCol);
        }
        // Ancient trees naturally die of old age, releasing essence to the World Tree & enriching soil!
        if (this.treeAge[i] >= SIM_RULES.treeMaxAgeTicks && this.lfsr.nextBits(2) === 0) {
          this.resourceType[i] = ResourceType.STUMP;
          this.resourceAmt[i] = 0;
          this.treeAge[i] = 0;
          this.absorbLifeIntoWorldTree(x, y, 6, false);
          if (t === Terrain.GRASS && this.lfsr.nextBits(2) === 0) {
            this.terrain[i] = Terrain.FERTILE;
          }
        } else if (this.resourceAmt[i] < 14) {
          this.resourceAmt[i]++;
        }
      } else if (
        rt === ResourceType.NONE &&
        b === BuildingType.NONE &&
        (t === Terrain.GRASS || t === Terrain.FERTILE)
      ) {
        const dir = this.lfsr.nextBits(2);
        const ni = (y + DY4[dir]) * GRID_W + (x + DX4[dir]);
        const nrt = this.resourceType[ni];
        const treeChance = localW === WeatherType.BREEZE || localW === WeatherType.RAIN ? 2 : 3;
        if ((nrt === ResourceType.TREE || nrt === ResourceType.WORLD_TREE) && this.lfsr.nextBits(treeChance) === 0) {
          this.resourceType[i] = ResourceType.TREE;
          this.resourceAmt[i] = 3;
          this.treeAge[i] = 0;
          if (nrt === ResourceType.WORLD_TREE) {
            this.treeSpecies[i] = this.lfsr.nextBits(1) === 0 ? TreeSpecies.BLOSSOM : TreeSpecies.OAK;
          } else {
            this.treeSpecies[i] =
              this.lfsr.nextBits(4) === 0
                ? (this.lfsr.nextBits(2) as TreeSpecies)
                : this.treeSpecies[ni];
          }
        } else if (nrt === ResourceType.BERRY && this.lfsr.nextBits(4) === 0) {
          this.resourceType[i] = ResourceType.BERRY;
          this.resourceAmt[i] = 5;
        }
      }
    }

    // Natural ecological wildlife balance (driven by world carrying capacity & predator-prey ratio)
    const ecoRoom = this.totalCreatures < this.ecologicalCapacity;
    const naturalDeerBaseline = Math.max(20, this.ecologicalCapacity >> 4);
    const naturalFishBaseline = Math.max(18, this.ecologicalCapacity >> 4);
    if (ecoRoom && this.deerCount < naturalDeerBaseline && this.lfsr.nextBits(1) === 0) {
      const rx = 4 + this.lfsr.nextRange(GRID_W - 8);
      const ry = 4 + this.lfsr.nextRange(GRID_H - 8);
      const ci = ry * GRID_W + rx;
      if (this.terrain[ci] === Terrain.GRASS || this.terrain[ci] === Terrain.FERTILE) {
        this.spawnAnimal(AnimalSpecies.DEER, 0, rx * FP_ONE_TILE + 8, ry * FP_ONE_TILE + 8);
      }
    }
    if (ecoRoom && this.wolfCount * 3 < this.deerCount && this.deerCount >= 14 && this.lfsr.nextBits(2) === 0) {
      const rx = 4 + this.lfsr.nextRange(GRID_W - 8);
      const ry = 4 + this.lfsr.nextRange(GRID_H - 8);
      const ci = ry * GRID_W + rx;
      if (this.resourceType[ci] === ResourceType.TREE && this.territory[ci] === 0) {
        this.spawnAnimal(AnimalSpecies.WOLF, 0, rx * FP_ONE_TILE + 8, ry * FP_ONE_TILE + 8);
      }
    }
    if (ecoRoom && this.fishCount < naturalFishBaseline && this.lfsr.nextBits(1) === 0) {
      const rx = 2 + this.lfsr.nextRange(GRID_W - 4);
      const ry = 2 + this.lfsr.nextRange(GRID_H - 4);
      if (this.terrain[ry * GRID_W + rx] === Terrain.SHALLOW_WATER) {
        this.spawnAnimal(AnimalSpecies.FISH, 0, rx * FP_ONE_TILE + 8, ry * FP_ONE_TILE + 8);
      }
    }
  }

  private updateTerritory(): void {
    for (let y = 1; y < GRID_H - 1; y++) {
      for (let x = 1; x < GRID_W - 1; x++) {
        const i = y * GRID_W + x;
        const b = this.building[i];
        const own = this.owner[i];
        if (b !== BuildingType.NONE && own >= 1 && own <= MAX_TRIBES) {
          this.territory[i] = own;
          const anchorStr =
            b === BuildingType.TOTEM || b === BuildingType.HALL
              ? 250
              : b === BuildingType.TOWER || b === BuildingType.HOUSE || b === BuildingType.DOCK
                ? 215
                : b === BuildingType.PALISADE
                  ? 190
                  : 160;
          if (this.territoryStr[i] < anchorStr) {
            this.territoryStr[i] = anchorStr;
          }
        }

        const str = this.territoryStr[i];
        const terrOwn = this.territory[i];
        if (str > 38 && terrOwn >= 1 && terrOwn <= MAX_TRIBES) {
          const spreadStr = str - 24;
          for (let d = 0; d < 4; d++) {
            const ni = (y + DY4[d]) * GRID_W + (x + DX4[d]);
            if (!this.isTileWalkable(ni)) continue;
            if (this.territory[ni] === terrOwn) {
              if (this.territoryStr[ni] < spreadStr) {
                this.territoryStr[ni] = spreadStr;
              }
            } else if (this.territoryStr[ni] + 16 < spreadStr) {
              this.territory[ni] = terrOwn;
              this.territoryStr[ni] = spreadStr - 10;
            }
          }
        } else if (str > 0 && b === BuildingType.NONE) {
          this.territoryStr[i] = str > 1 ? str - 1 : 0;
          if (this.territoryStr[i] === 0) {
            this.territory[i] = 0;
          }
        }
      }
    }
  }

  private updateNpcs(): void {
    const doHungerTick = (this.tick % SIM_RULES.hungerTickInterval) === 0;
    const dayPhase = this.getDayPhase();

    for (let id = this.nextAliveNpc(0); id >= 0; id = this.nextAliveNpc(id + 1)) {
      if (this.npcAlive[id] === 0) continue;

      if (this.npcCooldown[id] > 0) this.npcCooldown[id]--;
      if (this.npcFlash[id] > 0) this.npcFlash[id]--;

      const tribe = this.npcTribe[id] as TribeId;
      const role = this.npcRole[id] as NpcRole;
      const trait = this.tribeTrait[tribe] as CivTrait;
      const genes = this.npcGenes[id];
      const gExplore = getGeneExplore(genes);
      const gDiligence = getGeneDiligence(genes);
      const gBreed = getGeneBreed(genes);
      const gAggro = getGeneAggression(genes);

      const tx = this.npcX[id] >> FP_SHIFT;
      const ty = this.npcY[id] >> FP_SHIFT;
      const cell = ty * GRID_W + tx;
      const pIdx = tileToPherIdx(tx, ty);
      const curB = this.building[cell] as BuildingType;
      const atFriendlyHome =
        this.owner[cell] === tribe &&
        (curB === BuildingType.HOUSE ||
          curB === BuildingType.HALL ||
          curB === BuildingType.CASTLE ||
          curB === BuildingType.HOSPITAL ||
          curB === BuildingType.TOTEM);
      const atCivicVenue =
        this.owner[cell] === tribe &&
        (curB === BuildingType.ARENA ||
          curB === BuildingType.THEATER ||
          curB === BuildingType.COLOSSEUM ||
          curB === BuildingType.LIBRARY);

      // Enemy moat defense hazard (rivals wading through castle moat take attrition!)
      if (
        curB === BuildingType.MOAT &&
        this.owner[cell] !== tribe &&
        this.owner[cell] !== 0 &&
        this.getDiplomacy(tribe, this.owner[cell] as TribeId) !== DiplomacyState.TRADE &&
        (this.tick & 7) === (id & 7)
      ) {
        if (this.npcHp[id] <= 5) {
          this.killNpc(id);
          continue;
        }
        this.npcHp[id] -= 5;
        this.npcFlash[id] = 3;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 4);
      }

      if (doHungerTick) {
        // 1. Aging & Natural Old-Age Death (生 -> 长 -> 老 -> 死)
        this.npcAge[id]++;
        const maxLife = SIM_RULES.npcMaxAgeTicks + gDiligence * 20;
        if (this.npcAge[id] >= maxLife && this.lfsr.nextBits(4) === 0) {
          this.killNpc(id);
          if (this.lfsr.nextBits(3) === 0) {
            this.pushChronicle(
              'life',
              tribe,
              tx,
              ty,
              `寿终正寝：${this.tribeNames[tribe]}的一位年迈${ROLE_NAMES[role]}安详离世。`
            );
          }
          continue;
        }

        // 2. Hunger & Starvation (density-dependent scarcity when total creatures exceed natural carrying capacity)
        const ecoOverloaded = this.ecologicalLoadPct >= 100;
        const hungerStep = ecoOverloaded && this.lfsr.nextBits(1) === 0 ? 2 : 1;
        if (this.npcHunger[id] < 255) {
          this.npcHunger[id] = Math.min(255, this.npcHunger[id] + hungerStep);
        }
        if (this.npcHunger[id] >= SIM_RULES.starveThreshold) {
          if (this.npcHp[id] <= 2) {
            this.killNpc(id);
            continue;
          }
          this.npcHp[id] -= 2;
        } else if (this.npcHunger[id] < 80 && this.npcSick[id] === 0 && this.npcHp[id] < SIM_RULES.maxNpcHp) {
          this.npcHp[id]++;
        }

        // 3. Stamina Drain vs. Resting at Home / Celebrating at Arena or Theater
        if (this.npcState[id] === NpcState.REST && atFriendlyHome) {
          const restBoost = curB === BuildingType.CASTLE || curB === BuildingType.HALL ? 14 : 10;
          this.npcEnergy[id] = Math.min(255, this.npcEnergy[id] + restBoost);
          if (this.npcHp[id] < SIM_RULES.maxNpcHp) {
            this.npcHp[id] = Math.min(SIM_RULES.maxNpcHp, this.npcHp[id] + 2);
          }
          if (this.npcSick[id] > 0) {
            this.npcSick[id] = this.npcSick[id] > 6 ? this.npcSick[id] - 6 : 0;
          }
          if (this.lfsr.nextBits(3) === 0) {
            this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 6, 20); // cozy home chimney smoke
          }
        } else if (this.npcState[id] === NpcState.CELEBRATE && atCivicVenue) {
          this.npcEnergy[id] = Math.min(255, this.npcEnergy[id] + 12);
          if (this.npcHp[id] < SIM_RULES.maxNpcHp) {
            this.npcHp[id] = Math.min(SIM_RULES.maxNpcHp, this.npcHp[id] + 3);
          }
          if (this.npcSick[id] > 0) {
            this.npcSick[id] = this.npcSick[id] > 4 ? this.npcSick[id] - 4 : 0;
          }
          if (this.lfsr.nextBits(2) === 0) {
            this.spawnParticle(tx * 8 + 4, ty * 8, this.lfsr.nextBits(1) ? 1 : -1, -1, 6, 22);
          }
        } else {
          const drain = dayPhase === DayPhase.DUSK ? 2 : 1;
          this.npcEnergy[id] = this.npcEnergy[id] > drain ? this.npcEnergy[id] - drain : 0;
        }

        // 4. Natural Density-Dependent Disease, Hospital Sanitation & Recovery (生病、医馆救治、瘟疫与康复)
        const overcrowded =
          this.ecologicalLoadPct >= 92 || this.tribePop[tribe] > this.tribeHousingCap[tribe] + 8;
        const nearHospital =
          this.tribeHospitals[tribe] > 0 &&
          (curB === BuildingType.HOSPITAL || this.hasNearbyBuilding(tx, ty, BuildingType.HOSPITAL, 6));
        const nearWorldTree =
          Math.abs(tx - this.worldTreeX) <= 5 && Math.abs(ty - this.worldTreeY) <= 5;
        if (this.npcSick[id] > 0) {
          // Contagion to adjacent villagers on same tile (Hospital sanitation drastically curbs spread!)
          const spreadBits = (overcrowded ? 5 : 7) + (nearHospital ? 2 : 0);
          let nid = this.tileNpcHead[cell];
          while (nid !== -1) {
            if (nid !== id && this.npcAlive[nid] === 1 && this.npcSick[nid] === 0 && this.lfsr.nextBits(spreadBits) === 0) {
              this.npcSick[nid] = 65 + this.lfsr.nextBits(5);
            }
            nid = this.npcNextInTile[nid];
          }
          // Hospital / World Tree active healing!
          if (nearHospital || nearWorldTree) {
            const healStep = curB === BuildingType.HOSPITAL ? 22 : 12;
            this.npcSick[id] = this.npcSick[id] > healStep ? this.npcSick[id] - healStep : 0;
            if (this.npcHp[id] < SIM_RULES.maxNpcHp) {
              this.npcHp[id] = Math.min(SIM_RULES.maxNpcHp, this.npcHp[id] + 4);
            }
          } else {
            // Illness drains HP unless resting in shelter
            if (!atFriendlyHome && this.lfsr.nextBits(overcrowded ? 1 : 2) === 0) {
              if (this.npcHp[id] <= 2) {
                this.killNpc(id);
                if (this.lfsr.nextBits(3) === 0) {
                  this.pushChronicle(
                    'plague',
                    tribe,
                    tx,
                    ty,
                    `疫病夺命：${this.tribeNames[tribe]}一名染病${ROLE_NAMES[role]}在 (${tx}, ${ty}) 病逝。`,
                    false,
                    `PLAGUE CLAIMED A ${this.tribeNamesEn[tribe]} VILLAGER AT (${tx},${ty}).`,
                    false
                  );
                }
                continue;
              }
              this.npcHp[id] -= 2;
            }
            // Natural immune recovery timer
            this.npcSick[id] = this.npcSick[id] > 2 ? this.npcSick[id] - 2 : 0;
          }
        } else {
          // Spontaneous illness chance (driven naturally by starvation, exhaustion, storm, or ecological overcrowding)
          const localW = this.getLocalWeatherAt(tx, ty);
          const vulnerable =
            this.npcHunger[id] > 175 ||
            this.npcEnergy[id] < 40 ||
            localW === WeatherType.STORM ||
            overcrowded;
          const outbreakOdds = this.ecologicalLoadPct >= 105 ? 360 : overcrowded ? 580 : 760;
          if (vulnerable && this.lfsr.nextRange(outbreakOdds) === 0) {
            this.npcSick[id] = 70 + this.lfsr.nextBits(5);
            const isMajorPlague = overcrowded && this.tribeSick[tribe] >= 4;
            this.pushChronicle(
              'plague',
              tribe,
              tx,
              ty,
              isMajorPlague
                ? `瘟疫流行：因人口稠密与生态承压，${this.tribeNames[tribe]} (${tx}, ${ty}) 爆发瘟疫！`
                : `疾疫初现：${this.tribeNames[tribe]}有族人在 (${tx}, ${ty}) 染上寒热疫病，正返家休养。`,
              false,
              isMajorPlague
                ? `PLAGUE OUTBREAK HITS CROWDED ${this.tribeNamesEn[tribe]} AT (${tx},${ty})!`
                : `ILLNESS REPORTED AT ${this.tribeNamesEn[tribe]} (${tx},${ty}).`,
              isMajorPlague
            );
          }
        }
      }

      if (this.npcHunger[id] >= SIM_RULES.hungryThreshold && this.npcFood[id] > 0) {
        this.npcFood[id]--;
        this.npcHunger[id] = Math.max(0, this.npcHunger[id] - SIM_RULES.eatHungerReduction);
      }

      // 0. Fire safety: burn damage if standing in fire; friendly villagers help extinguish fire!
      if (this.tileFire[cell] > 0) {
        if (this.owner[cell] === tribe || this.territory[cell] === tribe) {
          if (this.lfsr.nextBits(2) === 0) {
            this.tileFire[cell] = this.tileFire[cell] > 2 ? this.tileFire[cell] - 2 : 0;
            this.spawnParticle(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 4);
          }
        } else if ((this.tick & 7) === (id & 7)) {
          if (this.npcHp[id] <= 4) {
            this.killNpc(id);
            continue;
          }
          this.npcHp[id] -= 4;
          this.npcFlash[id] = 3;
        }
      }

      const isChild = this.npcAge[id] < SIM_RULES.npcChildAgeTicks;

      // 1. Inter-civilization encounters: Peaceful Language/Trade Exchange OR Border Conflict!
      const otherId = this.findNearbyOtherTribeNpc(tx, ty, tribe);
      if (otherId !== -1 && !isChild) {
        const otherTribe = this.npcTribe[otherId] as TribeId;
        const dip = this.getDiplomacy(tribe, otherTribe);

        if (dip === DiplomacyState.TRADE) {
          if ((this.tick & 31) === (id & 31)) {
            this.tribeFoodStock[tribe]++;
            this.tribeWoodStock[otherTribe]++;
            this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 6, 22);
          }
        } else {
          const scarcityPressure = this.ecologicalLoadPct >= 82;
          const peacefulRoll =
            dip === DiplomacyState.NEUTRAL &&
            !scarcityPressure &&
            role !== NpcRole.GUARD &&
            trait !== CivTrait.VANGUARD &&
            gAggro < 9;

          if (peacefulRoll) {
            const pairIdx = tribe * (MAX_TRIBES + 1) + otherTribe;
            const revIdx = otherTribe * (MAX_TRIBES + 1) + tribe;
            if (this.langAffinity[pairIdx] < 255) {
              this.langAffinity[pairIdx] += 4;
              this.langAffinity[revIdx] = this.langAffinity[pairIdx];
            }
            if (this.langAffinity[pairIdx] >= 28) {
              this.setDiplomacy(tribe, otherTribe, DiplomacyState.TRADE);
              this.pushChronicle(
                'diplomacy',
                tribe,
                tx,
                ty,
                `文明交融：${this.tribeNames[tribe]}与${this.tribeNames[otherTribe]}互通「${this.tribeLangNames[tribe]}」与「${this.tribeLangNames[otherTribe]}」，缔结商贸盟约！`,
                true
              );
            }
          } else {
            this.pherDanger[pIdx] = SIM_RULES.pheromoneDangerDeposit;
            const inOwnTerr = this.territory[cell] === tribe;
            if (
              dip === DiplomacyState.RIVAL ||
              role === NpcRole.GUARD ||
              trait === CivTrait.VANGUARD ||
              gAggro >= 8 ||
              inOwnTerr
            ) {
              if (dip === DiplomacyState.NEUTRAL) {
                this.setDiplomacy(tribe, otherTribe, DiplomacyState.RIVAL);
                this.pushChronicle(
                  'conflict',
                  tribe,
                  tx,
                  ty,
                  `边境摩擦：${this.tribeNames[tribe]}与${this.tribeNames[otherTribe]}因争夺资源陷入敌对！`,
                  true
                );
              }
              this.npcState[id] = NpcState.COMBAT;
              this.performCombat(id, otherId, role, trait, gAggro);
              continue;
            }
          }
        }
      }

      // 1b. Rival Raiding, Looting & Arson (烧、抢、夺敌方村落与农田！)
      if (
        !isChild &&
        curB !== BuildingType.NONE &&
        this.owner[cell] >= 1 &&
        this.owner[cell] !== tribe &&
        this.getDiplomacy(tribe, this.owner[cell] as TribeId) === DiplomacyState.RIVAL
      ) {
        const victim = this.owner[cell] as TribeId;
        if (role === NpcRole.GUARD || gAggro >= 8 || trait === CivTrait.VANGUARD || this.npcState[id] === NpcState.RAID) {
          this.pherDanger[pIdx] = SIM_RULES.pheromoneDangerDeposit;
          if ((this.tick & 7) === (id & 7)) {
            // Loot food & wood from enemy settlement!
            let looted = false;
            if (this.tribeFoodStock[victim] >= 3) {
              const stealF = Math.min(4, this.tribeFoodStock[victim]);
              this.tribeFoodStock[victim] -= stealF;
              this.npcFood[id] = Math.min(10, this.npcFood[id] + stealF);
              looted = true;
            }
            if (this.tribeWoodStock[victim] >= 3) {
              const stealW = Math.min(4, this.tribeWoodStock[victim]);
              this.tribeWoodStock[victim] -= stealW;
              this.npcWood[id] = Math.min(12, this.npcWood[id] + stealW);
              looted = true;
            }
            // Arson: torch enemy wooden house, farm, palisade, dock, tower, or hall (castles resist fire!)
            if (this.isTileFlammable(cell) && this.tileFire[cell] === 0 && this.lfsr.nextBits(1) === 0) {
              this.tileFire[cell] = 6;
              this.tribeRaids[tribe]++;
              this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 8, 26);
              this.pushChronicle(
                'raid',
                tribe,
                tx,
                ty,
                `劫掠焚城：${this.tribeNames[tribe]}勇士突袭 (${tx}, ${ty})，洗劫粮木并点燃了${this.tribeNames[victim]}的${BUILDING_NAMES[curB]}！`
              );
            } else if (looted) {
              this.tribeRaids[tribe]++;
              this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 7, 22);
              this.setAmbientSubtitle(
                tribe,
                `${this.tribeNames[tribe]}劫掠者在 (${tx}, ${ty}) 强夺了${this.tribeNames[victim]}的粮草与木材！`
              );
            }
          }
        }
      }

      // 2. Wildlife interactions (adults hunt deer, fight wolves, tame companion dogs)
      if (!isChild) {
        this.handleWildlifeInteractions(id, tx, ty, pIdx, tribe, role, trait, gAggro);
        if (this.npcAlive[id] === 0) continue;
      }

      // 3. Tile interactions (harvest, deposit, chop, build houses/halls/castles, reproduce)
      this.handleTileInteractions(id, tx, ty, cell, pIdx, tribe, role, trait, gExplore, gDiligence, gBreed, gAggro);
      if (this.npcAlive[id] === 0) continue;

      // 4. Emergent FSM intent (Home Rest, Celebration, World Tree Pilgrimage vs Greedy Exploitation)
      const tribeInFamine = this.tribeFoodStock[tribe] < this.tribePop[tribe];
      const hasCivicVenue = this.tribeArenas[tribe] > 0 || this.tribeTheaters[tribe] > 0;
      const wtDist = Math.abs(tx - this.worldTreeX) + Math.abs(ty - this.worldTreeY);
      const wtPullRange = WORLD_TREE_AURA_RADIUS[this.worldTreeStage] + 22;
      const attitude = this.tribeTreeAttitude[tribe];
      const wantsRest =
        this.npcSick[id] > 0 ||
        this.npcHp[id] < 58 ||
        this.npcEnergy[id] < SIM_RULES.restTriggerEnergy ||
        (this.celestialEvent === CelestialEvent.ECLIPSE && role !== NpcRole.GUARD) ||
        (dayPhase === DayPhase.DUSK && this.npcEnergy[id] < 120 && role !== NpcRole.GUARD);
      const stillResting =
        this.npcState[id] === NpcState.REST &&
        (this.npcEnergy[id] < SIM_RULES.restWakeEnergy || this.npcSick[id] > 0 || this.npcHp[id] < 85);
      const wantsCelebrate =
        hasCivicVenue &&
        !tribeInFamine &&
        this.npcHunger[id] < 105 &&
        this.npcSick[id] === 0 &&
        (dayPhase === DayPhase.DUSK ||
          this.celestialEvent === CelestialEvent.METEOR_SHOWER ||
          (this.worldAtPeace && ((id + (this.tick >> 6)) & 7) === 0));
      const keepWorship =
        this.npcState[id] === NpcState.WORSHIP &&
        this.npcEnergy[id] > 70 &&
        this.npcHunger[id] < 135;
      const startWorship =
        !isChild &&
        this.worldTreeX > 0 &&
        this.npcHunger[id] < 115 &&
        this.npcEnergy[id] > 110 &&
        (attitude >= 6 || (attitude >= -4 && gAggro <= 5)) &&
        (wtDist <= wtPullRange || role === NpcRole.EXPLORER) &&
        ((id + (this.tick >> 7)) & 7) === 0;
      const keepExploit =
        this.npcState[id] === NpcState.EXPLOIT &&
        this.npcWood[id] < 8 &&
        this.npcEnergy[id] > 70 &&
        this.worldTreeVitality >= 20;
      const startExploit =
        !isChild &&
        this.worldTreeX > 0 &&
        this.worldTreeVitality >= 28 &&
        this.npcWood[id] < 6 &&
        this.npcHunger[id] < 135 &&
        (attitude <= -6 || (gAggro >= 10 && this.tribeWoodStock[tribe] < 18)) &&
        (wtDist <= wtPullRange || role === NpcRole.GATHERER || role === NpcRole.EXPLORER) &&
        ((id + (this.tick >> 7)) & 7) === 1;

      if (this.npcHunger[id] >= SIM_RULES.hungryThreshold) {
        this.npcState[id] = NpcState.SEEK_FOOD;
      } else if (keepWorship && wtDist <= 4) {
        this.npcState[id] = NpcState.WORSHIP;
      } else if (wantsRest || stillResting) {
        this.npcState[id] = NpcState.REST;
      } else if (wantsCelebrate) {
        this.npcState[id] = NpcState.CELEBRATE;
      } else if (isChild) {
        this.npcState[id] = NpcState.RETURN_HOME;
      } else if (
        role === NpcRole.GUARD &&
        (this.pherDanger[pIdx] > 10 || (attitude >= 16 && this.worldTreeWrath >= 30))
      ) {
        this.npcState[id] = NpcState.COMBAT;
      } else if (
        (role === NpcRole.GUARD || (gAggro >= 11 && trait === CivTrait.VANGUARD)) &&
        this.hasAnyRival(tribe) &&
        this.npcHunger[id] < 110 &&
        this.npcEnergy[id] > 130 &&
        this.npcFood[id] < 3
      ) {
        this.npcState[id] = NpcState.RAID;
      } else if (keepWorship || startWorship) {
        this.npcState[id] = NpcState.WORSHIP;
      } else if (keepExploit || startExploit) {
        this.npcState[id] = NpcState.EXPLOIT;
      } else if (this.npcWood[id] >= 5 || this.npcFood[id] >= 4) {
        if (role === NpcRole.EXPLORER && gExplore >= 9 && this.npcWood[id] >= SIM_RULES.woodCostTotem) {
          this.npcState[id] = NpcState.EXPLORE;
        } else {
          this.npcState[id] =
            role === NpcRole.BUILDER || this.npcWood[id] >= 3
              ? NpcState.BUILD
              : NpcState.RETURN_HOME;
        }
      } else if (tribeInFamine && role !== NpcRole.GUARD && this.npcFood[id] < 3) {
        this.npcState[id] = NpcState.SEEK_FOOD;
      } else if (role === NpcRole.EXPLORER || (gExplore >= 11 && this.npcHunger[id] < 110)) {
        this.npcState[id] = NpcState.EXPLORE;
      } else if (role === NpcRole.BUILDER && this.npcWood[id] < 6) {
        this.npcState[id] = NpcState.GATHER_WOOD;
      } else if (role === NpcRole.GATHERER) {
        this.npcState[id] =
          this.tribeFoodStock[tribe] < this.tribePop[tribe] * 2
            ? NpcState.SEEK_FOOD
            : NpcState.GATHER_WOOD;
      } else {
        this.npcState[id] = NpcState.WANDER;
      }

      // 5. Steer & move (paused peacefully while resting in shelter or enjoying show at theater/arena!)
      if (
        (this.npcState[id] === NpcState.REST && atFriendlyHome) ||
        (this.npcState[id] === NpcState.CELEBRATE && atCivicVenue && (this.tick & 3) !== 0)
      ) {
        this.npcVx[id] = 0;
        this.npcVy[id] = 0;
        continue;
      }
      this.steerAndMoveNpc(id, tx, ty, cell, tribe, role, trait, gExplore);
    }
  }

  private hasAnyRival(tribe: TribeId): boolean {
    for (let o = 1; o <= this.activeTribeCount; o++) {
      if (o !== tribe && this.getDiplomacy(tribe, o as TribeId) === DiplomacyState.RIVAL) {
        return true;
      }
    }
    return false;
  }

  private handleWildlifeInteractions(
    id: number,
    tx: number,
    ty: number,
    pIdx: number,
    tribe: TribeId,
    role: NpcRole,
    trait: CivTrait,
    gAggro: number
  ): void {
    if ((this.tick & 7) !== (id & 7)) return;
    const nx = this.npcX[id];
    const ny = this.npcY[id];

    for (let aid = 0; aid < MAX_ANIMALS; aid++) {
      if (this.animAlive[aid] === 0) continue;
      if (Math.abs(this.animX[aid] - nx) > 22 || Math.abs(this.animY[aid] - ny) > 22) continue;

      const sp = this.animSpecies[aid] as AnimalSpecies;
      if (sp === AnimalSpecies.DEER) {
        if (this.npcHunger[id] >= 110 || role === NpcRole.GATHERER || trait === CivTrait.FORESTRY) {
          this.animFlash[aid] = 4;
          const dmg = trait === CivTrait.FORESTRY ? 26 : 18;
          if (this.animHp[aid] <= dmg) {
            this.animAlive[aid] = 0;
            this.absorbLifeIntoWorldTree(tx, ty, 8, false);
            this.npcFood[id] = Math.min(12, this.npcFood[id] + 4);
            this.npcHunger[id] = Math.max(0, this.npcHunger[id] - 90);
            this.spawnParticle(tx * 8 + 4, ty * 8 + 4, 0, -1, 7, 24);
            this.pushChronicle(
              'wildlife',
              tribe,
              tx,
              ty,
              `${this.tribeNames[tribe]}的${ROLE_NAMES[role]}在 (${tx}, ${ty}) 猎获了一头林鹿。`
            );
          } else {
            this.animHp[aid] -= dmg;
          }
          return;
        }
      } else if (sp === AnimalSpecies.WOLF) {
        const maxDogs = trait === CivTrait.FORESTRY ? SIM_RULES.maxDogsPerTribe + 2 : SIM_RULES.maxDogsPerTribe;
        const tameChance = trait === CivTrait.FORESTRY ? 2 : 3;
        if (
          this.npcHunger[id] < 105 &&
          this.npcFood[id] > 0 &&
          this.tribeDogs[tribe] < maxDogs &&
          this.lfsr.nextBits(tameChance) === 0
        ) {
          this.npcFood[id]--;
          this.animSpecies[aid] = AnimalSpecies.DOG;
          this.animTribe[aid] = tribe;
          this.animHp[aid] = 85;
          this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 10, 31);
          this.pushChronicle(
            'wildlife',
            tribe,
            tx,
            ty,
            `${this.tribeNames[tribe]}的${ROLE_NAMES[role]}以食物驯服了一只忠诚猎犬！`
          );
          return;
        }
        this.pherDanger[pIdx] = SIM_RULES.pheromoneDangerDeposit;
        this.animFlash[aid] = 4;
        const dmg = role === NpcRole.GUARD || trait === CivTrait.VANGUARD ? 24 : 11 + (gAggro >> 2);
        if (this.animHp[aid] <= dmg) {
          this.animAlive[aid] = 0;
          this.absorbLifeIntoWorldTree(tx, ty, 9, false);
          this.npcFood[id] = Math.min(12, this.npcFood[id] + 2);
          this.spawnParticle(tx * 8 + 4, ty * 8 + 4, 1, -1, 6, 31);
          this.pushChronicle(
            'wildlife',
            tribe,
            tx,
            ty,
            `${this.tribeNames[tribe]}卫士在 (${tx}, ${ty}) 击退了来犯的野狼。`
          );
        } else {
          this.animHp[aid] -= dmg;
        }
        return;
      }
    }
  }

  private findNearbyOtherTribeNpc(tx: number, ty: number, tribe: TribeId): number {
    for (let oy = -1; oy <= 1; oy++) {
      const ny = ty + oy;
      if (ny < 0 || ny >= GRID_H) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const nx = tx + ox;
        if (nx < 0 || nx >= GRID_W) continue;
        let nid = this.tileNpcHead[ny * GRID_W + nx];
        while (nid !== -1) {
          if (this.npcAlive[nid] === 1 && this.npcTribe[nid] !== tribe) {
            return nid;
          }
          nid = this.npcNextInTile[nid];
        }
      }
    }
    return -1;
  }

  private performCombat(id: number, enemyId: number, role: NpcRole, trait: CivTrait, gAggro: number): void {
    const tribe = this.npcTribe[id] as TribeId;
    const enemyTribe = this.npcTribe[enemyId] as TribeId;
    const dx = this.npcX[enemyId] - this.npcX[id];
    const dy = this.npcY[enemyId] - this.npcY[id];
    if (dx !== 0) this.npcFacing[id] = dx < 0 ? 1 : 0;

    if (dx > 8 || dx < -8 || dy > 8 || dy < -8) {
      this.npcVx[id] = dx > 0 ? 2 : dx < 0 ? -2 : 0;
      this.npcVy[id] = dy > 0 ? 2 : dy < 0 ? -2 : 0;
      this.applyNpcMovement(id);
      return;
    }

    if ((this.tick & 7) === (id & 7)) {
      const baseDmg =
        role === NpcRole.GUARD ? SIM_RULES.guardDamageBase : SIM_RULES.civilianDamageBase;
      const traitBonus = trait === CivTrait.VANGUARD ? 5 : 0;
      const dmg = baseDmg + traitBonus + (gAggro >> 2);
      this.npcFlash[enemyId] = 5;
      this.tribeSkirmishes[tribe]++;

      this.spawnParticle(
        (this.npcX[id] + this.npcX[enemyId]) >> 2,
        (this.npcY[id] + this.npcY[enemyId]) >> 2,
        this.lfsr.nextBits(1) === 0 ? -1 : 1,
        -1,
        6,
        31
      );

      if (this.npcHp[enemyId] <= dmg) {
        this.npcWood[id] = Math.min(15, this.npcWood[id] + this.npcWood[enemyId]);
        this.npcFood[id] = Math.min(15, this.npcFood[id] + this.npcFood[enemyId]);
        const tx = this.npcX[id] >> FP_SHIFT;
        const ty = this.npcY[id] >> FP_SHIFT;
        this.killNpc(enemyId);
        this.pushChronicle(
          'conflict',
          tribe,
          tx,
          ty,
          `边境冲突：${this.tribeNames[tribe]}${ROLE_NAMES[role]}在 (${tx}, ${ty}) 击退了${this.tribeNames[enemyTribe]}部众。`
        );
      } else {
        this.npcHp[enemyId] -= dmg;
      }
    }
  }

  private handleTileInteractions(
    id: number,
    tx: number,
    ty: number,
    cell: number,
    pIdx: number,
    tribe: TribeId,
    role: NpcRole,
    trait: CivTrait,
    gExplore: number,
    gDiligence: number,
    gBreed: number,
    gAggro: number
  ): void {
    const b = this.building[cell];
    const rt = this.resourceType[cell];

    // 0. World Tree Pilgrimage (祭拜供奉) vs. Greedy Exploitation (唯利盗采金汁)
    if (
      this.worldTreeX > 0 &&
      Math.abs(tx - this.worldTreeX) <= 2 &&
      Math.abs(ty - this.worldTreeY) <= 2
    ) {
      const curState = this.npcState[id] as NpcState;
      if (curState === NpcState.WORSHIP) {
        let bonus = SIM_RULES.worldTreeWorshipVitalityGain;
        if (this.npcFood[id] > 0) {
          this.npcFood[id]--;
          bonus += 4;
        } else if (this.npcWood[id] > 0) {
          this.npcWood[id]--;
          bonus += 4;
        }
        const prevStage = this.worldTreeStage;
        this.worldTreeVitality = clampInt(
          this.worldTreeVitality + bonus,
          0,
          SIM_RULES.worldTreeMaxVitality
        );
        this.worldTreeWrath = this.worldTreeWrath > 10 ? this.worldTreeWrath - 10 : 0;
        this.worldTreeOfferings++;
        this.tribeTreeAttitude[tribe] = clampInt(this.tribeTreeAttitude[tribe] + 2, -100, 100);
        // World Tree bestows healing, energy & sacred blessing onto the pilgrim!
        this.npcHp[id] = SIM_RULES.maxNpcHp;
        this.npcSick[id] = 0;
        this.npcEnergy[id] = Math.min(255, this.npcEnergy[id] + 75);
        this.npcState[id] = NpcState.RETURN_HOME;
        this.spawnParticle(this.worldTreeX * 8 + 4, this.worldTreeY * 8 - 4, 0, -1, 10, 22);
        this.spawnParticle(tx * 8 + 4, ty * 8 + 1, 0, -1, 8, 14);
        this.worldTreeStage = this.computeWorldTreeStage(this.worldTreeVitality);
        if (this.worldTreeStage > prevStage) {
          this.announceWorldTreeStageChange(prevStage, this.worldTreeStage);
        } else {
          this.pushChronicle(
            'world_tree',
            tribe,
            this.worldTreeX,
            this.worldTreeY,
            `圣木朝圣：${this.tribeNames[tribe]}信众在世界树下虔诚祭拜供奉，圣木生机勃发并赐福佑护！`,
            false,
            `PILGRIMAGE: ${this.tribeNamesEn[tribe]} WORSHIPS THE WORLD TREE (+${bonus} VITALITY).`,
            false
          );
        }
      } else if (curState === NpcState.EXPLOIT && this.worldTreeVitality >= 20) {
        const prevStage = this.worldTreeStage;
        this.npcWood[id] = Math.min(12, this.npcWood[id] + SIM_RULES.worldTreeExploitWoodGain);
        this.npcFood[id] = Math.min(12, this.npcFood[id] + SIM_RULES.worldTreeExploitFoodGain);
        this.worldTreeVitality = clampInt(
          this.worldTreeVitality - SIM_RULES.worldTreeExploitVitalityDrain,
          0,
          SIM_RULES.worldTreeMaxVitality
        );
        this.worldTreeWrath = clampInt(this.worldTreeWrath + 22, 0, 100);
        this.worldTreeExploits++;
        this.lastExploitTribe = tribe;
        this.lastExploitTick = this.tick;
        this.tribeTreeAttitude[tribe] = clampInt(this.tribeTreeAttitude[tribe] - 3, -100, 100);
        this.pherDanger[pIdx] = SIM_RULES.pheromoneDangerDeposit;
        this.npcState[id] = NpcState.RETURN_HOME;
        this.spawnParticle(this.worldTreeX * 8 + 4, this.worldTreeY * 8, 1, -1, 9, 24);
        this.spawnParticle(tx * 8 + 4, ty * 8 + 2, -1, -1, 8, 22);

        // Devout civilizations denounce greedy exploiters -> emergent Holy Guardian Rivalry!
        for (let o = 1; o <= this.activeTribeCount; o++) {
          if (o === tribe || this.tribeActive[o] === 0) continue;
          if (
            this.tribeTreeAttitude[o] >= 18 &&
            this.getDiplomacy(o as TribeId, tribe) !== DiplomacyState.RIVAL
          ) {
            this.setDiplomacy(o as TribeId, tribe, DiplomacyState.RIVAL);
            this.pushChronicle(
              'conflict',
              o as TribeId,
              this.worldTreeX,
              this.worldTreeY,
              `护树圣战：虔诚的${this.tribeNames[o]}痛斥${this.tribeNames[tribe]}唯利盗采世界树，两国反目成仇！`,
              true,
              `SACRED FEUD: ${this.tribeNamesEn[o]} DENOUNCES ${this.tribeNamesEn[tribe]} FOR EXPLOITING WORLD TREE!`,
              true
            );
            break;
          }
        }

        this.worldTreeStage = this.computeWorldTreeStage(this.worldTreeVitality);
        if (this.worldTreeStage < prevStage) {
          this.announceWorldTreeStageChange(prevStage, this.worldTreeStage);
        } else {
          this.pushChronicle(
            'world_tree',
            tribe,
            this.worldTreeX,
            this.worldTreeY,
            `唯利盗采：${this.tribeNames[tribe]}贪利者斫伐世界树攫取金汁木料，引动圣木震怒(${this.worldTreeWrath})！`,
            false,
            `EXPLOIT: ${this.tribeNamesEn[tribe]} HARVESTED GOLDEN SAP FROM WORLD TREE!`,
            false
          );
        }
      }
    }

    // A. Eat / harvest berries & wheat
    if (rt === ResourceType.BERRY && this.resourceAmt[cell] > 0) {
      if (this.npcHunger[id] >= 90) {
        this.resourceAmt[cell]--;
        this.npcHunger[id] = Math.max(0, this.npcHunger[id] - SIM_RULES.eatHungerReduction);
        this.pherFood[pIdx] = SIM_RULES.pheromoneFoodDeposit;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 24);
      } else if (this.npcFood[id] < 6 && (this.tick & 7) === (id & 7)) {
        this.resourceAmt[cell]--;
        this.npcFood[id]++;
        this.pherFood[pIdx] = SIM_RULES.pheromoneFoodDeposit;
      }
    } else if (b === BuildingType.FARM && this.farmGrowth[cell] >= 10) {
      if (this.owner[cell] === tribe || this.npcHunger[id] >= SIM_RULES.hungryThreshold) {
        this.farmGrowth[cell] = 2;
        if (this.npcHunger[id] >= 80) {
          this.npcHunger[id] = Math.max(0, this.npcHunger[id] - SIM_RULES.eatHungerReduction);
        } else {
          this.npcFood[id] = Math.min(10, this.npcFood[id] + 2);
        }
        this.pherFood[pIdx] = SIM_RULES.pheromoneFoodDeposit;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 3, 0, -1, 5, 22);
        this.setAmbientSubtitle(
          tribe,
          `${this.tribeNames[tribe]}的农夫正在 (${tx}, ${ty}) 收割金黄麦田。`
        );
      }
    }

    // B. Deposit / withdraw at friendly settlement (Totem / House / Hall / Castle) & adopt dogs
    if (
      (b === BuildingType.TOTEM ||
        b === BuildingType.HOUSE ||
        b === BuildingType.HALL ||
        b === BuildingType.CASTLE) &&
      this.owner[cell] === tribe
    ) {
      if (this.npcFood[id] > 0) {
        this.tribeFoodStock[tribe] += this.npcFood[id];
        this.npcFood[id] = 0;
      }
      if (this.npcWood[id] > 0 && role === NpcRole.GATHERER) {
        this.tribeWoodStock[tribe] += this.npcWood[id];
        this.npcWood[id] = 0;
      }
      if (this.npcHunger[id] >= SIM_RULES.hungryThreshold && this.tribeFoodStock[tribe] > 0) {
        this.tribeFoodStock[tribe]--;
        this.npcHunger[id] = Math.max(0, this.npcHunger[id] - SIM_RULES.eatHungerReduction);
      }
      if (role === NpcRole.BUILDER && this.npcWood[id] < 7 && this.tribeWoodStock[tribe] >= 3) {
        const take = Math.min(7 - this.npcWood[id], this.tribeWoodStock[tribe]);
        this.tribeWoodStock[tribe] -= take;
        this.npcWood[id] += take;
      }
      const maxDogs = trait === CivTrait.FORESTRY ? SIM_RULES.maxDogsPerTribe + 2 : SIM_RULES.maxDogsPerTribe;
      if (
        b === BuildingType.TOTEM &&
        this.tribeFoodStock[tribe] >= 28 &&
        this.tribeDogs[tribe] < maxDogs &&
        this.lfsr.nextRange(280) === 0
      ) {
        this.tribeFoodStock[tribe] -= 6;
        const did = this.spawnAnimal(AnimalSpecies.DOG, tribe, this.npcX[id], this.npcY[id]);
        if (did !== -1) {
          this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 9, 22);
          this.pushChronicle(
            'wildlife',
            tribe,
            tx,
            ty,
            `${this.tribeNames[tribe]}在营火旁养育了一只忠诚的村落猎犬。`
          );
        }
      }
    }

    // C. Chop nearby tree
    if (this.npcWood[id] < 9 && (this.tick & 7) === (id & 7)) {
      let treeCell = -1;
      if (rt === ResourceType.TREE && this.resourceAmt[cell] > 0) {
        treeCell = cell;
      } else {
        for (let d = 0; d < 4; d++) {
          const nx = tx + DX4[d];
          const ny = ty + DY4[d];
          if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
          const ni = ny * GRID_W + nx;
          if (this.resourceType[ni] === ResourceType.TREE && this.resourceAmt[ni] > 0) {
            treeCell = ni;
            break;
          }
        }
      }
      if (treeCell !== -1) {
        this.resourceAmt[treeCell]--;
        this.npcWood[id] += trait === CivTrait.FORESTRY ? 2 : 1;
        if (this.npcWood[id] > 12) this.npcWood[id] = 12;
        const tcx = treeCell % GRID_W;
        const tcy = (treeCell / GRID_W) | 0;
        this.spawnParticle(tcx * 8 + 4, tcy * 8 + 4, this.lfsr.nextBits(1) ? 1 : -1, -1, 5, 7);
        this.spawnParticle(tcx * 8 + 3, tcy * 8 + 2, 0, -1, 5, 14);
        if (this.resourceAmt[treeCell] === 0) {
          this.resourceType[treeCell] = ResourceType.STUMP;
          this.setAmbientSubtitle(
            tribe,
            `${this.tribeNames[tribe]}的伐木工在 (${tcx}, ${tcy}) 采伐林木，搬运回村。`
          );
        }
      }
    }

    // D. Auto-Building (specialty cost modifiers applied in pure integers!)
    if (
      this.npcHunger[id] < 140 &&
      this.npcWood[id] >= 2 &&
      isFlatBuildableTerrain(this.terrain[cell]) &&
      (this.resourceType[cell] === ResourceType.NONE || this.resourceType[cell] === ResourceType.STUMP)
    ) {
      const homeScent = this.pherHome[(tribe - 1) * PHER_CELLS + pIdx];
      const nearEnemyBorder =
        this.isAdjacentToRivalTerritory(tx, ty, tribe) || this.pherDanger[pIdx] > 20;
      const adjWater = this.findAdjacentWaterTile(tx, ty);

      const archDisc = trait === CivTrait.ARCHITECT ? 1 : 0;
      const dockCost = trait === CivTrait.SEAFARER ? SIM_RULES.woodCostDock - 1 : SIM_RULES.woodCostDock;
      const houseCost = SIM_RULES.woodCostHouse - archDisc;
      const bridgeCost = SIM_RULES.woodCostBridge - archDisc;
      const hallCost = SIM_RULES.woodCostHallUpgrade - archDisc;
      const totemCost = trait === CivTrait.NOMAD ? SIM_RULES.woodCostTotem - 2 : SIM_RULES.woodCostTotem;

      // 1. Wooden Dock + Sailboat launch
      if (
        b === BuildingType.NONE &&
        adjWater !== null &&
        this.npcWood[id] >= dockCost &&
        this.tribeDocks[tribe] < 3 &&
        homeScent >= 16 &&
        !this.hasNearbyBuilding(tx, ty, BuildingType.DOCK, 7)
      ) {
        this.npcWood[id] -= dockCost;
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.DOCK;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 220;
        this.buildingHp[cell] = 200;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 3, 0, -1, 8, 4);
        this.pushChronicle(
          'maritime',
          tribe,
          tx,
          ty,
          `${this.tribeNames[tribe]}工匠在海岸 (${tx}, ${ty}) 修建了木码头！`
        );
        const bid = this.spawnBoat(
          tribe,
          adjWater[0] * FP_ONE_TILE + FP_HALF_TILE,
          adjWater[1] * FP_ONE_TILE + FP_HALF_TILE,
          this.npcGenes[id]
        );
        if (bid !== -1) {
          this.pushChronicle(
            'maritime',
            tribe,
            adjWater[0],
            adjWater[1],
            `${this.tribeNames[tribe]}首艘帆船扬帆出海，驶向未知海域！`
          );
        }
      }
      // 2. Wooden Bridge across narrow shallow strait
      else if (adjWater !== null && this.npcWood[id] >= bridgeCost) {
        const bx = adjWater[0];
        const by = adjWater[1];
        const bCell = by * GRID_W + bx;
        if (
          this.terrain[bCell] === Terrain.SHALLOW_WATER &&
          this.building[bCell] === BuildingType.NONE &&
          this.isNarrowChannel(bx, by)
        ) {
          this.npcWood[id] -= bridgeCost;
          this.building[bCell] = BuildingType.BRIDGE;
          this.owner[bCell] = tribe;
          this.buildingHp[bCell] = 160;
          this.spawnParticle(bx * 8 + 4, by * 8 + 4, 0, -1, 6, 7);
          this.pushChronicle(
            'settlement',
            tribe,
            bx,
            by,
            `${this.tribeNames[tribe]}在浅水海峡 (${bx}, ${by}) 架起了一座木桥。`
          );
        }
      }
      // 3. Frontier Outpost Totem (or dynamic new civilization split if far away & room in slots!)
      else if (
        b === BuildingType.NONE &&
        this.npcWood[id] >= totemCost &&
        this.tribeTotems[tribe] < SIM_RULES.maxTotemsPerTribe &&
        this.territory[cell] === 0 &&
        homeScent < 16 &&
        this.isFarFromAllTotems(tx, ty, SIM_RULES.outpostMinDistTiles) &&
        (role === NpcRole.EXPLORER || gExplore >= 10 || trait === CivTrait.NOMAD)
      ) {
        this.npcWood[id] -= totemCost;
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.TOTEM;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 240;
        this.buildingHp[cell] = 255;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 10, 22);
        this.pushChronicle(
          'settlement',
          tribe,
          tx,
          ty,
          `${this.tribeNames[tribe]}探险队在${getRegionNameZh(tx, ty)} (${tx}, ${ty}) 插旗建立新聚落！`,
          true
        );
      }
      // 4. Border Palisade & Watchtower
      else if (nearEnemyBorder && b === BuildingType.NONE && this.npcWood[id] >= SIM_RULES.woodCostPalisade) {
        if (role === NpcRole.GUARD || role === NpcRole.BUILDER || gAggro >= 8 || trait === CivTrait.VANGUARD) {
          this.npcWood[id] -= SIM_RULES.woodCostPalisade;
          this.resourceType[cell] = ResourceType.NONE;
          this.building[cell] = BuildingType.PALISADE;
          this.owner[cell] = tribe;
          this.buildingHp[cell] = trait === CivTrait.ARCHITECT ? 220 : 180;
          this.spawnParticle(tx * 8 + 4, ty * 8 + 4, 0, -1, 6, 7);
          this.pushChronicle(
            'conflict',
            tribe,
            tx,
            ty,
            `${this.tribeNames[tribe]}在边境 (${tx}, ${ty}) 修筑木栅栏防线。`
          );
        }
      } else if (
        nearEnemyBorder &&
        b === BuildingType.PALISADE &&
        this.owner[cell] === tribe &&
        this.npcWood[id] >= SIM_RULES.woodCostTower - archDisc
      ) {
        this.npcWood[id] -= SIM_RULES.woodCostTower - archDisc;
        this.building[cell] = BuildingType.TOWER;
        this.buildingHp[cell] = 250;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 8, 20);
        this.pushChronicle(
          'conflict',
          tribe,
          tx,
          ty,
          `${this.tribeNames[tribe]}在边疆 (${tx}, ${ty}) 竖起一座箭楼哨塔。`
        );
      }
      // 4b. Upgrade Stone Hall -> Grand Stone Citadel Castle + Defensive Moat (巨石城堡 + 护城河!)
      else if (
        b === BuildingType.HALL &&
        this.owner[cell] === tribe &&
        this.tribeHouses[tribe] >= 3 &&
        this.tribeCastles[tribe] < 2 &&
        (this.npcWood[id] >= SIM_RULES.woodCostCastleUpgrade - archDisc ||
          (this.npcWood[id] >= 5 && this.tribeWoodStock[tribe] >= 6))
      ) {
        const cost = SIM_RULES.woodCostCastleUpgrade - archDisc;
        if (this.npcWood[id] >= cost) {
          this.npcWood[id] -= cost;
        } else {
          const fromStock = cost - this.npcWood[id];
          this.npcWood[id] = 0;
          this.tribeWoodStock[tribe] = Math.max(0, this.tribeWoodStock[tribe] - fromStock);
        }
        this.building[cell] = BuildingType.CASTLE;
        this.buildingHp[cell] = 255;
        this.territoryStr[cell] = 255;
        this.tribeCapitalX[tribe] = tx;
        this.tribeCapitalY[tribe] = ty;
        const dugMoats = this.digCastleMoat(tx, ty, tribe);
        this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 12, 22);
        this.spawnParticle(tx * 8 + 2, ty * 8 - 2, -1, -1, 10, 31);
        this.pushChronicle(
          'settlement',
          tribe,
          tx,
          ty,
          dugMoats > 0
            ? `宏伟城邦：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 筑起巨石城堡并开凿环城护城河！`
            : `宏伟城邦：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 筑起巨石城堡，步入「城堡王国」时代！`,
          true,
          dugMoats > 0
            ? `CITADEL: ${this.tribeNamesEn[tribe]} BUILT GRAND CASTLE & MOAT AT (${tx},${ty})!`
            : `CITADEL: ${this.tribeNamesEn[tribe]} BUILT GRAND CASTLE AT (${tx},${ty})!`,
          true
        );
      }
      // 4c. Peaceful Civic Venues: Sports Arena (运动场) & Entertainment Theater (游艺剧场)
      else if (
        b === BuildingType.NONE &&
        homeScent >= 30 &&
        this.tribePop[tribe] >= 14 &&
        this.tribeHouses[tribe] + this.tribeHalls[tribe] + this.tribeCastles[tribe] >= 3 &&
        (!this.hasAnyRival(tribe) || this.tribeCastles[tribe] > 0) &&
        this.tribeArenas[tribe] < 1 &&
        this.hasClearBuildingSpacing(tx, ty) &&
        (this.npcWood[id] >= SIM_RULES.woodCostArena - archDisc ||
          (this.npcWood[id] >= 4 && this.tribeWoodStock[tribe] >= 4))
      ) {
        const cost = SIM_RULES.woodCostArena - archDisc;
        if (this.npcWood[id] >= cost) {
          this.npcWood[id] -= cost;
        } else {
          this.tribeWoodStock[tribe] = Math.max(0, this.tribeWoodStock[tribe] - (cost - this.npcWood[id]));
          this.npcWood[id] = 0;
        }
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.ARENA;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 240;
        this.buildingHp[cell] = 230;
        this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 10, 22);
        this.pushChronicle(
          'festival',
          tribe,
          tx,
          ty,
          `和平盛景：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 兴建了露天运动场，百姓开展竞技盛会！`,
          true,
          `PEACE: ${this.tribeNamesEn[tribe]} BUILT SPORTS ARENA AT (${tx},${ty})!`,
          true
        );
      } else if (
        b === BuildingType.NONE &&
        homeScent >= 30 &&
        this.tribePop[tribe] >= 16 &&
        this.tribeHouses[tribe] + this.tribeHalls[tribe] + this.tribeCastles[tribe] >= 4 &&
        (!this.hasAnyRival(tribe) || this.tribeArenas[tribe] > 0) &&
        this.tribeTheaters[tribe] < 1 &&
        this.hasClearBuildingSpacing(tx, ty) &&
        (this.npcWood[id] >= SIM_RULES.woodCostTheater - archDisc ||
          (this.npcWood[id] >= 4 && this.tribeWoodStock[tribe] >= 4))
      ) {
        const cost = SIM_RULES.woodCostTheater - archDisc;
        if (this.npcWood[id] >= cost) {
          this.npcWood[id] -= cost;
        } else {
          this.tribeWoodStock[tribe] = Math.max(0, this.tribeWoodStock[tribe] - (cost - this.npcWood[id]));
          this.npcWood[id] = 0;
        }
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.THEATER;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 240;
        this.buildingHp[cell] = 220;
        this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 10, 30);
        this.pushChronicle(
          'festival',
          tribe,
          tx,
          ty,
          `盛世乐土：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 落成游艺剧场，歌舞欢宴不绝！`,
          true,
          `GOLDEN AGE: ${this.tribeNamesEn[tribe]} OPENED THEATER AT (${tx},${ty})!`,
          true
        );
      }
      // 4d. Civic Hospital / Clinic (医馆医院 — curbs plagues & heals villagers!)
      else if (
        b === BuildingType.NONE &&
        homeScent >= 28 &&
        (this.tribePop[tribe] >= 12 || this.tribeSick[tribe] >= 2) &&
        this.tribeHospitals[tribe] < 2 &&
        this.hasClearBuildingSpacing(tx, ty) &&
        !this.hasNearbyBuilding(tx, ty, BuildingType.HOSPITAL, 10) &&
        (this.npcWood[id] >= SIM_RULES.woodCostHospital - archDisc ||
          (this.npcWood[id] >= 3 && this.tribeWoodStock[tribe] >= 4))
      ) {
        const cost = SIM_RULES.woodCostHospital - archDisc;
        if (this.npcWood[id] >= cost) {
          this.npcWood[id] -= cost;
        } else {
          this.tribeWoodStock[tribe] = Math.max(0, this.tribeWoodStock[tribe] - (cost - this.npcWood[id]));
          this.npcWood[id] = 0;
        }
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.HOSPITAL;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 230;
        this.buildingHp[cell] = 220;
        this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 10, 4);
        this.pushChronicle(
          'settlement',
          tribe,
          tx,
          ty,
          `悬壶济世：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 建成医馆医院，救治染病族人并遏制瘟疫！`,
          false,
          `MEDICINE: ${this.tribeNamesEn[tribe]} BUILT HOSPITAL AT (${tx},${ty})!`,
          true
        );
      }
      // 4e. Grand Library / Academy (藏书图书馆 — boosts crops & scholarly diplomacy!)
      else if (
        b === BuildingType.NONE &&
        homeScent >= 28 &&
        this.tribePop[tribe] >= 13 &&
        this.tribeHouses[tribe] + this.tribeHalls[tribe] >= 2 &&
        this.tribeLibraries[tribe] < 2 &&
        this.hasClearBuildingSpacing(tx, ty) &&
        !this.hasNearbyBuilding(tx, ty, BuildingType.LIBRARY, 10) &&
        (this.npcWood[id] >= SIM_RULES.woodCostLibrary - archDisc ||
          (this.npcWood[id] >= 4 && this.tribeWoodStock[tribe] >= 4))
      ) {
        const cost = SIM_RULES.woodCostLibrary - archDisc;
        if (this.npcWood[id] >= cost) {
          this.npcWood[id] -= cost;
        } else {
          this.tribeWoodStock[tribe] = Math.max(0, this.tribeWoodStock[tribe] - (cost - this.npcWood[id]));
          this.npcWood[id] = 0;
        }
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.LIBRARY;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 235;
        this.buildingHp[cell] = 225;
        this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 10, 29);
        this.pushChronicle(
          'settlement',
          tribe,
          tx,
          ty,
          `文脉相承：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 落成藏书图书馆，农技与外交日兴！`,
          false,
          `KNOWLEDGE: ${this.tribeNamesEn[tribe]} BUILT GRAND LIBRARY AT (${tx},${ty})!`,
          true
        );
      }
      // 4f. Grand Colosseum (大斗兽场 — monumental sandstone arena for prosperous realms!)
      else if (
        b === BuildingType.NONE &&
        homeScent >= 26 &&
        this.tribePop[tribe] >= 18 &&
        (this.tribeCastles[tribe] > 0 || this.tribeHalls[tribe] > 0) &&
        this.tribeColosseums[tribe] < 1 &&
        this.hasClearBuildingSpacing(tx, ty) &&
        (this.npcWood[id] >= SIM_RULES.woodCostColosseum - archDisc ||
          (this.npcWood[id] >= 5 && this.tribeWoodStock[tribe] >= 5))
      ) {
        const cost = SIM_RULES.woodCostColosseum - archDisc;
        if (this.npcWood[id] >= cost) {
          this.npcWood[id] -= cost;
        } else {
          this.tribeWoodStock[tribe] = Math.max(0, this.tribeWoodStock[tribe] - (cost - this.npcWood[id]));
          this.npcWood[id] = 0;
        }
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.COLOSSEUM;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 245;
        this.buildingHp[cell] = 245;
        this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 12, 22);
        this.pushChronicle(
          'festival',
          tribe,
          tx,
          ty,
          `宏伟奇观：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 竣工大斗兽场，筹备盛大竞技赛！`,
          true,
          `WONDER: ${this.tribeNamesEn[tribe]} COMPLETED COLOSSEUM AT (${tx},${ty})!`,
          true
        );
      }
      // 4g. Sacred World Tree Shrine (圣树祭坛 — devout tribes erect altars near the World Tree or village!)
      else if (
        b === BuildingType.NONE &&
        this.tribeTreeAttitude[tribe] >= 10 &&
        this.tribeShrines[tribe] < 2 &&
        (homeScent >= 24 || Math.abs(tx - this.worldTreeX) + Math.abs(ty - this.worldTreeY) <= 14) &&
        (Math.abs(tx - this.worldTreeX) + Math.abs(ty - this.worldTreeY) >= 3) &&
        this.hasClearBuildingSpacing(tx, ty) &&
        !this.hasNearbyBuilding(tx, ty, BuildingType.SHRINE, 6) &&
        this.npcWood[id] >= SIM_RULES.woodCostShrine - archDisc
      ) {
        this.npcWood[id] -= SIM_RULES.woodCostShrine - archDisc;
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.SHRINE;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 235;
        this.buildingHp[cell] = 235;
        this.tribeTreeAttitude[tribe] = clampInt(this.tribeTreeAttitude[tribe] + 8, -100, 100);
        this.worldTreeVitality = clampInt(this.worldTreeVitality + 18, 0, SIM_RULES.worldTreeMaxVitality);
        this.spawnParticle(tx * 8 + 4, ty * 8, 0, -1, 10, 22);
        this.pushChronicle(
          'world_tree',
          tribe,
          tx,
          ty,
          `圣坛落成：${this.tribeNames[tribe]}在 (${tx}, ${ty}) 修筑圣树祭坛，香火缭绕滋养世界之树！`,
          false,
          `SHRINE: ${this.tribeNamesEn[tribe]} ERECTED WORLD TREE SHRINE AT (${tx},${ty})!`,
          true
        );
      }
      // 5. Upgrade House -> Stone-Roof Village Hall
      else if (
        b === BuildingType.HOUSE &&
        this.owner[cell] === tribe &&
        this.npcWood[id] >= hallCost &&
        this.tribeHouses[tribe] >= 3 &&
        this.tribeHalls[tribe] < 4 &&
        this.tribePop[tribe] + 2 >= this.tribeHousingCap[tribe]
      ) {
        this.npcWood[id] -= hallCost;
        this.building[cell] = BuildingType.HALL;
        this.buildingHp[cell] = 250;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 2, 0, -1, 9, 31);
        this.pushChronicle(
          'settlement',
          tribe,
          tx,
          ty,
          `${this.tribeNames[tribe]}将木屋扩建为石顶议事厅 (${tx}, ${ty})，文明迈入城邦阶段！`
        );
      }
      // 6. Build Wooden House
      else if (
        b === BuildingType.NONE &&
        homeScent >= 36 &&
        this.npcWood[id] >= houseCost &&
        this.tribePop[tribe] + 3 >= this.tribeHousingCap[tribe] &&
        this.hasClearBuildingSpacing(tx, ty)
      ) {
        this.npcWood[id] -= houseCost;
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.HOUSE;
        this.owner[cell] = tribe;
        this.territory[cell] = tribe;
        this.territoryStr[cell] = 210;
        this.buildingHp[cell] = 200;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 3, 0, -1, 7, 20);
        this.setAmbientSubtitle(
          tribe,
          `${this.tribeNames[tribe]}的工匠在 (${tx}, ${ty}) 搭起一座新木屋。`
        );
      }
      // 7. Till Farmland
      else if (
        b === BuildingType.NONE &&
        homeScent >= 32 &&
        this.npcWood[id] >= SIM_RULES.woodCostFarm &&
        (this.terrain[cell] === Terrain.FERTILE || this.tribeFarms[tribe] * 3 < this.tribePop[tribe]) &&
        gDiligence >= 4
      ) {
        this.npcWood[id] -= SIM_RULES.woodCostFarm;
        this.resourceType[cell] = ResourceType.NONE;
        this.building[cell] = BuildingType.FARM;
        this.owner[cell] = tribe;
        this.farmGrowth[cell] = 3;
        this.buildingHp[cell] = 120;
        this.spawnParticle(tx * 8 + 4, ty * 8 + 4, 0, -1, 6, 14);
      }
    }

    // E. Natural Logistic Reproduction (governed by food, mates & natural ecological carrying capacity — NO artificial God pop cap!)
    const breedHungerCutoff = SIM_RULES.wellFedThreshold - (gBreed - 7) * 3;
    const ecoLoad = this.ecologicalLoadPct;
    const ecoAllowsBirth =
      ecoLoad < 75
        ? true
        : ecoLoad < 95
          ? this.lfsr.nextBits(1) === 0
          : ecoLoad < 112
            ? this.lfsr.nextBits(3) === 0
            : false;
    const shelterStressOk =
      this.tribePop[tribe] <= this.tribeHousingCap[tribe] + 6 || this.lfsr.nextBits(1) === 0;
    if (
      !this.reproLock &&
      ecoAllowsBirth &&
      shelterStressOk &&
      this.npcAge[id] >= SIM_RULES.npcChildAgeTicks &&
      this.npcSick[id] === 0 &&
      this.npcCooldown[id] === 0 &&
      this.npcHunger[id] < breedHungerCutoff &&
      this.totalPop < MAX_NPCS
    ) {
      const mateId = this.findNearbyMate(id, tx, ty, tribe);
      if (mateId !== -1 && this.npcAge[mateId] >= SIM_RULES.npcChildAgeTicks) {
        // Dynamic carrying-capacity fertility curve (prevents extinction at low pop, slows near cap).
        const cap = Math.max(36, this.tribeHousingCap[tribe] * 2 + 24);
        const lowPop = this.totalPop < 20 || this.totalPop * 100 < cap * 40;
        let conceive = false;
        let cdOk = 130;
        let cdFail = 45;
        if (lowPop) {
          conceive = true;
          cdOk = 85;
        } else if (this.totalPop * 100 < cap * 80) {
          conceive = this.lfsr.nextRange(3) !== 0; // ~2/3 steady growth
          cdOk = 130;
          cdFail = 45;
        } else if (this.totalPop < cap) {
          conceive = this.lfsr.nextRange(3) === 0; // ~1/3 tapering near cap
          cdOk = SIM_RULES.breedCooldownTicks;
          cdFail = 90;
        } else {
          conceive = this.lfsr.nextRange(6) === 0; // ~1/6 saturated
          cdOk = SIM_RULES.breedCooldownTicks;
          cdFail = 120;
        }
        if (!conceive) {
          this.npcCooldown[id] = cdFail;
          this.npcCooldown[mateId] = cdFail;
        } else {
          const childGenes = this.mutateGenes(this.npcGenes[id], this.npcGenes[mateId]);
          const childRole = this.pickRoleFromGenes(childGenes, trait);
          const childId = this.spawnNpc(tribe, childRole, this.npcX[id], this.npcY[id], childGenes, true);
          if (childId !== -1) {
            this.npcHunger[id] = Math.min(255, this.npcHunger[id] + 45);
            this.npcCooldown[id] = cdOk;
            this.npcCooldown[mateId] = cdOk;
            this.tribePop[tribe]++;
            this.totalPop++;
            this.tribeBirths[tribe]++;
            this.spawnParticle(tx * 8 + 4, ty * 8 + 1, 0, -1, 9, 31);
            if (this.tribePop[tribe] % 25 === 0) {
              this.pushChronicle(
                'life',
                tribe,
                tx,
                ty,
                `人丁兴旺：${this.tribeNames[tribe]}人口突破 ${this.tribePop[tribe]} 人！`
              );
            }
          }
        }
      }
    }
  }

  private updateAnimals(): void {
    const doBioTick = (this.tick & 7) === 0;

    for (let aid = this.nextAliveAnimal(0); aid >= 0; aid = this.nextAliveAnimal(aid + 1)) {
      if (this.animAlive[aid] === 0) continue;
      if (this.animFlash[aid] > 0) this.animFlash[aid]--;

      const sp = this.animSpecies[aid] as AnimalSpecies;
      const tribe = this.animTribe[aid] as TribeId;
      const tx = this.animX[aid] >> FP_SHIFT;
      const ty = this.animY[aid] >> FP_SHIFT;
      const cell = ty * GRID_W + tx;

      // Full animal lifecycle: aging, hunger, disease, natural death & reproduction!
      if (doBioTick) {
        this.animAge[aid]++;
        if (this.animAge[aid] >= SIM_RULES.animalMaxAgeTicks && this.lfsr.nextBits(4) === 0) {
          this.animAlive[aid] = 0;
          this.absorbLifeIntoWorldTree(tx, ty, 7, false);
          continue;
        }
        if (this.animHunger[aid] < 255) this.animHunger[aid]++;

        if (sp === AnimalSpecies.DEER) {
          const t = this.terrain[cell] as Terrain;
          if (t === Terrain.GRASS || t === Terrain.FERTILE) {
            this.animHunger[aid] = this.animHunger[aid] > 6 ? this.animHunger[aid] - 6 : 0;
          }
        } else if (sp === AnimalSpecies.DOG && tribe >= 1 && this.territory[cell] === tribe) {
          this.animHunger[aid] = this.animHunger[aid] > 8 ? this.animHunger[aid] - 8 : 0;
        } else if (sp === AnimalSpecies.FISH) {
          this.animHunger[aid] = 20;
        }

        if (this.animHunger[aid] >= 245) {
          if (this.animHp[aid] <= 3) {
            this.animAlive[aid] = 0;
            this.absorbLifeIntoWorldTree(tx, ty, 6, false);
            continue;
          }
          this.animHp[aid] -= 3;
        }

        // Wildlife disease & immune recovery
        if (this.animSick[aid] > 0) {
          if (this.lfsr.nextBits(3) === 0) {
            if (this.animHp[aid] <= 2) {
              this.animAlive[aid] = 0;
              this.absorbLifeIntoWorldTree(tx, ty, 6, false);
              continue;
            }
            this.animHp[aid] -= 2;
          }
          this.animSick[aid]--;
        } else if (sp !== AnimalSpecies.FISH && this.lfsr.nextRange(1800) === 0) {
          this.animSick[aid] = 45 + this.lfsr.nextBits(5);
        }

        // Natural animal reproduction (regulated by world carrying capacity & predator-prey balance!)
        if (
          this.animAge[aid] >= 120 &&
          this.animHunger[aid] < 95 &&
          this.animSick[aid] === 0 &&
          this.ecologicalLoadPct < 115 &&
          this.lfsr.nextRange(this.ecologicalLoadPct > 90 ? 420 : 250) === 0
        ) {
          if (sp === AnimalSpecies.DEER && this.totalCreatures < this.ecologicalCapacity) {
            this.spawnAnimal(AnimalSpecies.DEER, 0, this.animX[aid], this.animY[aid], true);
          } else if (sp === AnimalSpecies.WOLF && this.wolfCount * 3 < this.deerCount) {
            this.spawnAnimal(AnimalSpecies.WOLF, 0, this.animX[aid], this.animY[aid], true);
          } else if (
            sp === AnimalSpecies.DOG &&
            tribe >= 1 &&
            tribe <= MAX_TRIBES &&
            this.tribeDogs[tribe] < SIM_RULES.maxDogsPerTribe
          ) {
            this.spawnAnimal(AnimalSpecies.DOG, tribe, this.animX[aid], this.animY[aid], true);
          }
        }
      }

      if (this.animTimer[aid] > 0) {
        this.animTimer[aid]--;
      } else {
        this.animTimer[aid] = sp === AnimalSpecies.FISH ? 12 + this.lfsr.nextBits(4) : 8 + this.lfsr.nextBits(3);
        let bestDir = this.lfsr.nextBits(2);
        let bestScore = -9999;

        for (let d = 0; d < 4; d++) {
          const nx = tx + DX4[d];
          const ny = ty + DY4[d];
          if (nx <= 1 || nx >= GRID_W - 2 || ny <= 1 || ny >= GRID_H - 2) continue;
          const ni = ny * GRID_W + nx;
          const nt = this.terrain[ni] as Terrain;

          if (sp === AnimalSpecies.FISH) {
            if (!isWaterTerrain(nt)) continue;
            let score = this.lfsr.nextBits(4);
            if (nt === Terrain.SHALLOW_WATER) score += 20;
            if (score > bestScore) {
              bestScore = score;
              bestDir = d;
            }
          } else {
            if (!this.isTileWalkable(ni)) continue;
            let score = this.lfsr.nextBits(4);
            const pi = tileToPherIdx(nx, ny);
            if (this.tileFire[ni] > 0) score -= 80; // Animals flee active fire!

            if (sp === AnimalSpecies.DEER) {
              if (nt === Terrain.GRASS || nt === Terrain.FERTILE) score += 12;
              if (this.territory[ni] !== 0) score -= 18;
              if (this.pherDanger[pi] > 10) score -= 40;
            } else if (sp === AnimalSpecies.WOLF) {
              if (this.resourceType[ni] === ResourceType.TREE) score += 10;
              if (this.territory[ni] === 0) score += 6;
            } else if (sp === AnimalSpecies.DOG && tribe >= 1 && tribe <= MAX_TRIBES) {
              const homeScent = this.pherHome[(tribe - 1) * PHER_CELLS + pi];
              score += (homeScent >> 1) + this.pherDanger[pi] * 3;
            }

            if (score > bestScore) {
              bestScore = score;
              bestDir = d;
            }
          }
        }

        const speed = sp === AnimalSpecies.FISH ? 1 : sp === AnimalSpecies.DOG ? 2 : 1;
        this.animVx[aid] = DX4[bestDir] * speed;
        this.animVy[aid] = DY4[bestDir] * speed;
        if (DX4[bestDir] !== 0) this.animFacing[aid] = DX4[bestDir] < 0 ? 1 : 0;
      }

      const nx = clampInt(this.animX[aid] + this.animVx[aid], FP_ONE_TILE, WORLD_MAX_X - FP_ONE_TILE);
      const ny = clampInt(this.animY[aid] + this.animVy[aid], FP_ONE_TILE, WORLD_MAX_Y - FP_ONE_TILE);
      const ncell = (ny >> FP_SHIFT) * GRID_W + (nx >> FP_SHIFT);
      const valid =
        sp === AnimalSpecies.FISH
          ? isWaterTerrain(this.terrain[ncell] as Terrain)
          : this.isTileWalkable(ncell);

      if (valid) {
        this.animX[aid] = nx;
        this.animY[aid] = ny;
        this.animPhase[aid] = (this.animPhase[aid] + 1) & 0xff;
      } else {
        this.animTimer[aid] = 0;
      }

      if ((this.tick & 15) === (aid & 15)) {
        if (sp === AnimalSpecies.DOG && tribe >= 1 && tribe <= MAX_TRIBES) {
          for (let oid = 0; oid < MAX_ANIMALS; oid++) {
            if (this.animAlive[oid] === 0 || this.animSpecies[oid] !== AnimalSpecies.WOLF) continue;
            if (
              Math.abs(this.animX[oid] - this.animX[aid]) < 24 &&
              Math.abs(this.animY[oid] - this.animY[aid]) < 24
            ) {
              this.animFlash[oid] = 4;
              if (this.animHp[oid] <= 25) {
                this.animAlive[oid] = 0;
                this.absorbLifeIntoWorldTree(this.animX[oid] >> FP_SHIFT, this.animY[oid] >> FP_SHIFT, 8, false);
                this.spawnParticle(this.animX[oid] >> 1, this.animY[oid] >> 1, 0, -1, 6, 31);
                this.pushChronicle(
                  'wildlife',
                  tribe,
                  tx,
                  ty,
                  `${this.tribeNames[tribe]}的忠犬在 (${tx}, ${ty}) 勇猛驱逐了一只孤狼！`
                );
              } else {
                this.animHp[oid] -= 25;
              }
              break;
            }
          }
        } else if (sp === AnimalSpecies.WOLF) {
          for (let oid = 0; oid < MAX_ANIMALS; oid++) {
            if (this.animAlive[oid] === 0 || this.animSpecies[oid] !== AnimalSpecies.DEER) continue;
            if (
              Math.abs(this.animX[oid] - this.animX[aid]) < 18 &&
              Math.abs(this.animY[oid] - this.animY[aid]) < 18
            ) {
              this.animAlive[oid] = 0;
              this.absorbLifeIntoWorldTree(this.animX[oid] >> FP_SHIFT, this.animY[oid] >> FP_SHIFT, 7, false);
              this.animHunger[aid] = Math.max(0, this.animHunger[aid] - 110);
              this.spawnParticle(this.animX[oid] >> 1, this.animY[oid] >> 1, 0, -1, 5, 24);
              break;
            }
          }
        }
      }
    }
  }

  private updateBoats(): void {
    for (let bid = this.nextAliveBoat(0); bid >= 0; bid = this.nextAliveBoat(bid + 1)) {
      if (this.boatAlive[bid] === 0) continue;

      const tribe = this.boatTribe[bid] as TribeId;
      this.boatVoyageTicks[bid]++;
      const tx = this.boatX[bid] >> FP_SHIFT;
      const ty = this.boatY[bid] >> FP_SHIFT;
      const localW = this.getLocalWeatherAt(tx, ty);
      const isSeafarer = this.tribeTrait[tribe] === CivTrait.SEAFARER;
      const speed = localW === WeatherType.BREEZE || isSeafarer ? 2 : 1;

      if ((this.tick & 7) === (bid & 7)) {
        this.spawnParticle(this.boatX[bid] >> 1, (this.boatY[bid] >> 1) + 2, 0, 0, 5, 4);
      }

      if (this.boatTimer[bid] > 0) {
        this.boatTimer[bid]--;
      } else {
        this.boatTimer[bid] = 10 + this.lfsr.nextBits(3);
        let bestDir = -1;
        let bestScore = -9999;

        for (let d = 0; d < 4; d++) {
          const nx = tx + DX4[d];
          const ny = ty + DY4[d];
          if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
          const nt = this.terrain[ny * GRID_W + nx] as Terrain;
          if (!isWaterTerrain(nt)) continue;

          let score = this.lfsr.nextBits(4);
          if (DX4[d] * this.boatVx[bid] > 0 || DY4[d] * this.boatVy[bid] > 0) score += 24;
          if (nt === Terrain.SHALLOW_WATER) score += 8;

          if (score > bestScore) {
            bestScore = score;
            bestDir = d;
          }
        }

        if (bestDir !== -1) {
          this.boatVx[bid] = DX4[bestDir] * speed;
          this.boatVy[bid] = DY4[bestDir] * speed;
          if (DX4[bestDir] !== 0) this.boatFacing[bid] = DX4[bestDir] < 0 ? 1 : 0;
        }
      }

      const nx = clampInt(this.boatX[bid] + this.boatVx[bid], FP_ONE_TILE, WORLD_MAX_X - FP_ONE_TILE);
      const ny = clampInt(this.boatY[bid] + this.boatVy[bid], FP_ONE_TILE, WORLD_MAX_Y - FP_ONE_TILE);
      const ncell = (ny >> FP_SHIFT) * GRID_W + (nx >> FP_SHIFT);
      if (isWaterTerrain(this.terrain[ncell] as Terrain)) {
        this.boatX[bid] = nx;
        this.boatY[bid] = ny;
      } else {
        this.boatTimer[bid] = 0;
      }

      if ((this.tick & 31) === (bid & 31) && this.terrain[ty * GRID_W + tx] === Terrain.SHALLOW_WATER) {
        this.tribeFoodStock[tribe] += isSeafarer ? 3 : 2;
        this.boatFishCargo[bid] = Math.min(15, this.boatFishCargo[bid] + 1);
      }

      // Overseas shore landing: either found a colony OR establish peaceful maritime trade with another tribe!
      if (this.boatVoyageTicks[bid] >= 110 && (this.tick & 15) === (bid & 15)) {
        for (let d = 0; d < 4; d++) {
          const lx = tx + DX4[d];
          const ly = ty + DY4[d];
          if (lx <= 2 || lx >= GRID_W - 3 || ly <= 2 || ly >= GRID_H - 3) continue;
          const lc = ly * GRID_W + lx;
          const shoreTerr = this.territory[lc] as TribeId;

          // Maritime diplomatic visit to another civilization's coast!
          if (shoreTerr !== 0 && shoreTerr !== tribe && this.getDiplomacy(tribe, shoreTerr) === DiplomacyState.NEUTRAL) {
            this.setDiplomacy(tribe, shoreTerr, DiplomacyState.TRADE);
            this.tribeFoodStock[tribe] += 8;
            this.tribeFoodStock[shoreTerr] += 8;
            this.boatVoyageTicks[bid] = 0;
            this.pushChronicle(
              'diplomacy',
              tribe,
              lx,
              ly,
              `海上丝路：${this.tribeNames[tribe]}帆船停靠${this.tribeNames[shoreTerr]}海岸，两族互通语言并开启海上贸易！`,
              true
            );
            break;
          }

          if (
            this.tribeTotems[tribe] < SIM_RULES.maxTotemsPerTribe &&
            isFlatBuildableTerrain(this.terrain[lc] as Terrain) &&
            shoreTerr === 0 &&
            this.building[lc] === BuildingType.NONE &&
            this.isFarFromAllTotems(lx, ly, SIM_RULES.outpostMinDistTiles)
          ) {
            // Check if a distant overseas colony splits into a newly named independent civilization!
            let targetTribe: TribeId = tribe;
            if (this.activeTribeCount < MAX_TRIBES && this.tribeTotems[tribe] >= 2 && this.lfsr.nextBits(2) === 0) {
              const newSlot = (this.activeTribeCount + 1) as TribeId;
              const usedP = new Set<number>();
              const usedL = new Set<number>();
              this.synthesizeTribeIdentity(newSlot, usedP, usedL);
              this.activeTribeCount = newSlot;
              this.tribeCapitalX[newSlot] = lx;
              this.tribeCapitalY[newSlot] = ly;
              this.setDiplomacy(tribe, newSlot, DiplomacyState.TRADE);
              targetTribe = newSlot;
              this.pushChronicle(
                'settlement',
                newSlot,
                lx,
                ly,
                `新文明诞生：${this.tribeNames[tribe]}海外开拓者在 (${lx}, ${ly}) 自立门户，定名「${this.tribeNames[newSlot]}」（${this.tribeLangNames[newSlot]} · ${CIV_TRAIT_META[this.tribeTrait[newSlot] as CivTrait].name}）！`,
                true
              );
            } else {
              this.pushChronicle(
                'maritime',
                tribe,
                lx,
                ly,
                `${this.tribeNames[tribe]}远航船队跨海登陆 (${lx}, ${ly})，建立海外新据点！`,
                true
              );
            }

            this.resourceType[lc] = ResourceType.NONE;
            this.building[lc] = BuildingType.TOTEM;
            this.owner[lc] = targetTribe;
            this.territory[lc] = targetTribe;
            this.territoryStr[lc] = 240;
            this.buildingHp[lc] = 255;

            if (!this.reproLock && this.totalPop + 2 <= MAX_NPCS) {
              this.spawnNpc(targetTribe, NpcRole.EXPLORER, lx * FP_ONE_TILE + 8, ly * FP_ONE_TILE + 8, this.boatCrewGenes[bid]);
              this.spawnNpc(targetTribe, NpcRole.BUILDER, lx * FP_ONE_TILE + 8, ly * FP_ONE_TILE + 8, this.boatCrewGenes[bid]);
            }

            this.boatVoyageTicks[bid] = 0;
            this.spawnParticle(lx * 8 + 4, ly * 8 + 2, 0, -1, 10, 22);
            break;
          }
        }
      }
    }
  }

  private hasNearbyBuilding(tx: number, ty: number, type: BuildingType, radius: number): boolean {
    for (let oy = -radius; oy <= radius; oy++) {
      const ny = ty + oy;
      if (ny < 0 || ny >= GRID_H) continue;
      for (let ox = -radius; ox <= radius; ox++) {
        const nx = tx + ox;
        if (nx < 0 || nx >= GRID_W) continue;
        if (this.building[ny * GRID_W + nx] === type) return true;
      }
    }
    return false;
  }

  private isNarrowChannel(tx: number, ty: number): boolean {
    const isLandOrBridge = (x: number, y: number): boolean => {
      if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) return false;
      const idx = y * GRID_W + x;
      return (
        isWalkableTerrain(this.terrain[idx] as Terrain) ||
        this.building[idx] === BuildingType.BRIDGE
      );
    };
    const isShallow = (x: number, y: number): boolean =>
      x >= 0 && x < GRID_W && y >= 0 && y < GRID_H && this.terrain[y * GRID_W + x] === Terrain.SHALLOW_WATER;

    // Supports 1..3 tile bridge spans across shallow straits between islands!
    let northOk = false;
    let southOk = false;
    for (let s = 1; s <= 3; s++) {
      if (isLandOrBridge(tx, ty - s)) {
        northOk = true;
        break;
      }
      if (!isShallow(tx, ty - s)) break;
    }
    for (let s = 1; s <= 3; s++) {
      if (isLandOrBridge(tx, ty + s)) {
        southOk = true;
        break;
      }
      if (!isShallow(tx, ty + s)) break;
    }
    if (northOk && southOk) return true;

    let westOk = false;
    let eastOk = false;
    for (let s = 1; s <= 3; s++) {
      if (isLandOrBridge(tx - s, ty)) {
        westOk = true;
        break;
      }
      if (!isShallow(tx - s, ty)) break;
    }
    for (let s = 1; s <= 3; s++) {
      if (isLandOrBridge(tx + s, ty)) {
        eastOk = true;
        break;
      }
      if (!isShallow(tx + s, ty)) break;
    }
    return westOk && eastOk;
  }

  private findNearbyMate(selfId: number, tx: number, ty: number, tribe: TribeId): number {
    for (let oy = -1; oy <= 1; oy++) {
      const ny = ty + oy;
      if (ny < 0 || ny >= GRID_H) continue;
      for (let ox = -1; ox <= 1; ox++) {
        const nx = tx + ox;
        if (nx < 0 || nx >= GRID_W) continue;
        let nid = this.tileNpcHead[ny * GRID_W + nx];
        while (nid !== -1) {
          if (
            nid !== selfId &&
            this.npcAlive[nid] === 1 &&
            this.npcTribe[nid] === tribe &&
            this.npcHunger[nid] < SIM_RULES.wellFedThreshold &&
            this.npcCooldown[nid] === 0
          ) {
            return nid;
          }
          nid = this.npcNextInTile[nid];
        }
      }
    }
    return -1;
  }

  private mutateGenes(g1: number, g2: number): number {
    let e = this.lfsr.nextBits(1) ? getGeneExplore(g1) : getGeneExplore(g2);
    let d = this.lfsr.nextBits(1) ? getGeneDiligence(g1) : getGeneDiligence(g2);
    let b = this.lfsr.nextBits(1) ? getGeneBreed(g1) : getGeneBreed(g2);
    let a = this.lfsr.nextBits(1) ? getGeneAggression(g1) : getGeneAggression(g2);

    const which = this.lfsr.nextBits(2);
    const delta = this.lfsr.nextBits(1) === 0 ? 1 : -1;
    if (which === 0) e = clampNibble(e + delta);
    else if (which === 1) d = clampNibble(d + delta);
    else if (which === 2) b = clampNibble(b + delta);
    else a = clampNibble(a + delta);

    return packGenes(e, d, b, a);
  }

  private pickRoleFromGenes(genes: number, trait: CivTrait): NpcRole {
    const e = getGeneExplore(genes);
    const d = getGeneDiligence(genes);
    const a = getGeneAggression(genes);
    const roll = this.lfsr.nextBits(4);
    if ((a >= 11 || trait === CivTrait.VANGUARD) && roll < 9) return NpcRole.GUARD;
    if ((e >= 11 || trait === CivTrait.NOMAD || trait === CivTrait.SEAFARER) && roll < 8) return NpcRole.EXPLORER;
    if ((d >= 10 || trait === CivTrait.ARCHITECT) && roll < 8) return NpcRole.BUILDER;
    const r = this.lfsr.nextRange(10);
    if (r < 4) return NpcRole.GATHERER;
    if (r < 7) return NpcRole.BUILDER;
    if (r < 9) return NpcRole.EXPLORER;
    return NpcRole.GUARD;
  }

  private isAdjacentToRivalTerritory(tx: number, ty: number, tribe: TribeId): boolean {
    for (let oy = -2; oy <= 2; oy++) {
      const ny = ty + oy;
      if (ny < 0 || ny >= GRID_H) continue;
      for (let ox = -2; ox <= 2; ox++) {
        const nx = tx + ox;
        if (nx < 0 || nx >= GRID_W) continue;
        const t = this.territory[ny * GRID_W + nx] as TribeId;
        if (t !== 0 && t !== tribe && this.getDiplomacy(tribe, t) !== DiplomacyState.TRADE) {
          return true;
        }
      }
    }
    return false;
  }

  private isFarFromAllTotems(tx: number, ty: number, minDist: number): boolean {
    const minSq = minDist * minDist;
    for (let y = 0; y < GRID_H; y++) {
      for (let x = 0; x < GRID_W; x++) {
        if (this.building[y * GRID_W + x] === BuildingType.TOTEM) {
          const dx = x - tx;
          const dy = y - ty;
          if (dx * dx + dy * dy < minSq) return false;
        }
      }
    }
    return true;
  }

  private hasClearBuildingSpacing(tx: number, ty: number): boolean {
    let solidAdjacent = 0;
    for (let d = 0; d < 4; d++) {
      const ni = (ty + DY4[d]) * GRID_W + (tx + DX4[d]);
      const b = this.building[ni];
      if (b === BuildingType.HOUSE || b === BuildingType.HALL || b === BuildingType.TOTEM) {
        solidAdjacent++;
      }
    }
    return solidAdjacent <= 1;
  }

  private steerAndMoveNpc(
    id: number,
    tx: number,
    ty: number,
    cell: number,
    tribe: TribeId,
    role: NpcRole,
    trait: CivTrait,
    gExplore: number
  ): void {
    if (this.npcStepTimer[id] > 0) {
      this.npcStepTimer[id]--;
      this.applyNpcMovement(id);
      return;
    }

    this.npcStepTimer[id] = 6 + this.lfsr.nextBits(3);
    const state = this.npcState[id] as NpcState;
    const homeBase = (tribe - 1) * PHER_CELLS;

    let bestDir = -1;
    let bestScore = -99999;

    for (let d = 0; d < 4; d++) {
      const nx = tx + DX4[d];
      const ny = ty + DY4[d];
      if (nx <= 0 || nx >= GRID_W - 1 || ny <= 0 || ny >= GRID_H - 1) continue;
      const ni = ny * GRID_W + nx;
      if (!this.isTileWalkable(ni)) continue;
      if (
        (this.building[ni] === BuildingType.PALISADE || this.building[ni] === BuildingType.TOWER) &&
        this.owner[ni] !== tribe &&
        this.getDiplomacy(tribe, this.owner[ni] as TribeId) !== DiplomacyState.TRADE
      ) {
        continue;
      }

      const npi = tileToPherIdx(nx, ny);
      let score = this.lfsr.nextBits(4);

      if (this.building[ni] === BuildingType.ROAD || this.building[ni] === BuildingType.BRIDGE) {
        score += 7;
      }
      if (this.building[ni] === BuildingType.MOAT) {
        score -= this.owner[ni] === tribe ? 180 : 420;
      }

      if (state === NpcState.REST) {
        score += this.pherHome[homeBase + npi] * 3;
        const nb = this.building[ni] as BuildingType;
        if (
          this.owner[ni] === tribe &&
          (nb === BuildingType.HOUSE ||
            nb === BuildingType.HALL ||
            nb === BuildingType.CASTLE ||
            nb === BuildingType.TOTEM)
        ) {
          score += 500;
        }
      } else if (state === NpcState.CELEBRATE) {
        score += this.pherHome[homeBase + npi] * 2;
        const nb = this.building[ni] as BuildingType;
        if (this.owner[ni] === tribe && (nb === BuildingType.ARENA || nb === BuildingType.THEATER)) {
          score += 620;
        }
      } else if (state === NpcState.RAID) {
        // March aggressively toward rival territory & enemy structures!
        const nt = this.territory[ni] as TribeId;
        const nOwn = this.owner[ni] as TribeId;
        if (nt >= 1 && nt !== tribe && this.getDiplomacy(tribe, nt) === DiplomacyState.RIVAL) {
          score += 180;
        }
        if (
          nOwn >= 1 &&
          nOwn !== tribe &&
          this.getDiplomacy(tribe, nOwn) === DiplomacyState.RIVAL &&
          this.building[ni] !== BuildingType.NONE &&
          this.building[ni] !== BuildingType.MOAT
        ) {
          score += 420;
        }
        score += this.pherDanger[npi] * 3 + (255 - this.pherHome[homeBase + npi]);
      } else if (state === NpcState.SEEK_FOOD) {
        score += this.pherFood[npi] * 3;
        if (this.resourceType[ni] === ResourceType.BERRY && this.resourceAmt[ni] > 0) score += 400;
        if (this.building[ni] === BuildingType.FARM && this.farmGrowth[ni] >= 8) score += 350;
        if (this.tribeFoodStock[tribe] > 0) score += this.pherHome[homeBase + npi];
      } else if (state === NpcState.GATHER_WOOD) {
        if (this.resourceType[ni] === ResourceType.TREE && this.resourceAmt[ni] > 0) score += 320;
        const nx2 = clampInt(tx + DX4[d] * 2, 1, GRID_W - 2);
        const ny2 = clampInt(ty + DY4[d] * 2, 1, GRID_H - 2);
        if (this.resourceType[ny2 * GRID_W + nx2] === ResourceType.TREE) score += 160;
        score += this.pherHome[homeBase + npi] >> 2;
      } else if (state === NpcState.RETURN_HOME || state === NpcState.BUILD) {
        score += this.pherHome[homeBase + npi] * 2;
        if (
          (this.tribeDocks[tribe] === 0 || trait === CivTrait.SEAFARER) &&
          this.findAdjacentWaterTile(nx, ny) !== null
        ) {
          score += trait === CivTrait.SEAFARER ? 90 : 55;
        }
        if (
          state === NpcState.BUILD &&
          this.building[ni] === BuildingType.NONE &&
          this.resourceType[ni] === ResourceType.NONE
        ) {
          score += 24;
        }
      } else if (state === NpcState.EXPLORE) {
        score += (255 - this.pherHome[homeBase + npi]) * 2;
        if (this.territory[ni] === 0) score += 45 + gExplore * 3;
        if (this.terrain[ni] === Terrain.FERTILE) score += 20;
      } else if (state === NpcState.WORSHIP || state === NpcState.EXPLOIT) {
        const curDist = Math.abs(tx - this.worldTreeX) + Math.abs(ty - this.worldTreeY);
        const nextDist = Math.abs(nx - this.worldTreeX) + Math.abs(ny - this.worldTreeY);
        score += (curDist - nextDist) * 200;
        if (this.building[ni] === BuildingType.SHRINE && state === NpcState.WORSHIP) score += 40;
      } else if (state === NpcState.COMBAT) {
        score += this.pherDanger[npi] * 4;
        if (this.isAdjacentToRivalTerritory(nx, ny, tribe)) score += 60;
        if (this.tribeTreeAttitude[tribe] >= 16 && this.worldTreeWrath >= 30) {
          const curDist = Math.abs(tx - this.worldTreeX) + Math.abs(ty - this.worldTreeY);
          const nextDist = Math.abs(nx - this.worldTreeX) + Math.abs(ny - this.worldTreeY);
          score += (curDist - nextDist) * 140;
        }
      } else {
        if (role === NpcRole.GUARD) {
          score += this.pherDanger[npi] * 3;
          const h = this.pherHome[homeBase + npi];
          score += 120 - Math.abs(h - 85);
        } else {
          score += this.pherHome[homeBase + npi];
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestDir = d;
      }
    }

    if (bestDir !== -1) {
      const isElderOrSick =
        this.npcAge[id] >= SIM_RULES.npcElderAgeTicks ||
        this.npcSick[id] > 0 ||
        this.building[cell] === BuildingType.MOAT;
      const onFastPath =
        this.building[cell] === BuildingType.ROAD ||
        this.building[cell] === BuildingType.BRIDGE ||
        trait === CivTrait.NOMAD;
      const speed = isElderOrSick ? 1 : onFastPath ? 2 : 1 + this.lfsr.nextBits(1);
      this.npcVx[id] = DX4[bestDir] * speed;
      this.npcVy[id] = DY4[bestDir] * speed;
      if (DX4[bestDir] !== 0) this.npcFacing[id] = DX4[bestDir] < 0 ? 1 : 0;
    } else {
      this.npcVx[id] = 0;
      this.npcVy[id] = 0;
    }

    this.applyNpcMovement(id);
  }

  private applyNpcMovement(id: number): void {
    const vx = this.npcVx[id];
    const vy = this.npcVy[id];
    if (vx === 0 && vy === 0) return;

    const nx = clampInt(this.npcX[id] + vx, FP_ONE_TILE, WORLD_MAX_X - FP_ONE_TILE);
    const ny = clampInt(this.npcY[id] + vy, FP_ONE_TILE, WORLD_MAX_Y - FP_ONE_TILE);
    const ntx = nx >> FP_SHIFT;
    const nty = ny >> FP_SHIFT;
    const ncell = nty * GRID_W + ntx;

    if (!this.isTileWalkable(ncell)) {
      this.npcVx[id] = 0;
      this.npcVy[id] = 0;
      this.npcStepTimer[id] = 0;
      return;
    }

    const oldTx = this.npcX[id] >> FP_SHIFT;
    const oldTy = this.npcY[id] >> FP_SHIFT;
    this.npcX[id] = nx;
    this.npcY[id] = ny;
    this.npcAnim[id] = (this.npcAnim[id] + 1) & 0xff;

    if (ntx !== oldTx || nty !== oldTy) {
      const tribe = this.npcTribe[id] as TribeId;
      if (
        this.building[ncell] === BuildingType.NONE &&
        this.resourceType[ncell] === ResourceType.NONE &&
        isFlatBuildableTerrain(this.terrain[ncell] as Terrain)
      ) {
        if (this.roadWear[ncell] < 255) this.roadWear[ncell]++;
        if (this.roadWear[ncell] >= SIM_RULES.roadWearThreshold) {
          this.building[ncell] = BuildingType.ROAD;
          this.owner[ncell] = tribe;
        }
      }

      if (this.npcFood[id] > 0) {
        const pi = tileToPherIdx(ntx, nty);
        if (this.pherFood[pi] < 120) this.pherFood[pi] = 120;
      }
    }
  }

  private killNpc(id: number): void {
    if (this.npcAlive[id] === 0) return;
    const tribe = this.npcTribe[id] as TribeId;
    const tx = this.npcX[id] >> FP_SHIFT;
    const ty = this.npcY[id] >> FP_SHIFT;
    this.npcAlive[id] = 0;
    this.tribeDeaths[tribe]++;
    this.absorbLifeIntoWorldTree(tx, ty, 14, true);
    this.spawnParticle(this.npcX[id] >> 1, this.npcY[id] >> 1, 0, -1, 8, 20);
    if (this.tribeKingId[tribe] === id) {
      const oldZh = this.tribeKingNameZh[tribe];
      const oldEn = this.tribeKingNameEn[tribe];
      this.tribeKingId[tribe] = -1;
      this.tribeKingNameZh[tribe] = '';
      this.tribeKingNameEn[tribe] = '';
      if (oldZh) {
        this.pushChronicle(
          'monarch',
          tribe,
          tx,
          ty,
          `王位更迭：${this.tribeNames[tribe]}君主「${oldZh}」辞世，国中筹备新一轮国王选举。`,
          false,
          `SUCCESSION: ${oldEn} OF ${this.tribeNamesEn[tribe]} PASSED AWAY.`,
          true
        );
      }
    }
  }

  private updateParticles(): void {
    const maxPxX = GRID_W * 8 - 1;
    const maxPxY = GRID_H * 8 - 1;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.partLife[i] === 0) continue;
      this.partLife[i]--;
      if ((this.tick & 1) === 0) {
        this.partX[i] = clampInt(this.partX[i] + this.partVx[i], 0, maxPxX);
        this.partY[i] = clampInt(this.partY[i] + this.partVy[i], 0, maxPxY);
      }
    }
  }

  public recomputeCounts(): void {
    this.tribePop.fill(0);
    this.tribeTotems.fill(0);
    this.tribeHouses.fill(0);
    this.tribeHalls.fill(0);
    this.tribeCastles.fill(0);
    this.tribeMoats.fill(0);
    this.tribeArenas.fill(0);
    this.tribeTheaters.fill(0);
    this.tribeHospitals.fill(0);
    this.tribeLibraries.fill(0);
    this.tribeColosseums.fill(0);
    this.tribeShrines.fill(0);
    this.tribeBridges.fill(0);
    this.tribeFarms.fill(0);
    this.tribeDocks.fill(0);
    this.tribeBoats.fill(0);
    this.tribeDogs.fill(0);
    this.tribeDefenses.fill(0);
    this.tribeTerritoryCount.fill(0);
    this.tribeSick.fill(0);
    this.tribeResting.fill(0);

    let pop = 0;
    let sick = 0;
    let resting = 0;
    let worshippers = 0;
    let exploiters = 0;
    for (let id = 0; id < MAX_NPCS; id++) {
      if (this.npcAlive[id] === 1) {
        pop++;
        const tr = this.npcTribe[id];
        this.tribePop[tr]++;
        if (this.npcSick[id] > 0) {
          sick++;
          this.tribeSick[tr]++;
        }
        const st = this.npcState[id] as NpcState;
        if (st === NpcState.REST) {
          resting++;
          this.tribeResting[tr]++;
        } else if (st === NpcState.WORSHIP) {
          worshippers++;
        } else if (st === NpcState.EXPLOIT) {
          exploiters++;
        }
      }
    }
    this.totalPop = pop;
    this.totalSickNpcs = sick;
    this.totalRestingNpcs = resting;
    this.totalWorshippers = worshippers;
    this.totalExploiters = exploiters;

    let deer = 0;
    let wolves = 0;
    let dogs = 0;
    let fish = 0;
    for (let aid = 0; aid < MAX_ANIMALS; aid++) {
      if (this.animAlive[aid] === 0) continue;
      const sp = this.animSpecies[aid] as AnimalSpecies;
      if (sp === AnimalSpecies.DEER) deer++;
      else if (sp === AnimalSpecies.WOLF) wolves++;
      else if (sp === AnimalSpecies.DOG) {
        dogs++;
        const tr = this.animTribe[aid];
        if (tr >= 1 && tr <= MAX_TRIBES) this.tribeDogs[tr]++;
      } else if (sp === AnimalSpecies.FISH) fish++;
    }
    this.deerCount = deer;
    this.wolfCount = wolves;
    this.dogCount = dogs;
    this.fishCount = fish;

    let boats = 0;
    for (let bid = 0; bid < MAX_BOATS; bid++) {
      if (this.boatAlive[bid] === 1) {
        boats++;
        const tr = this.boatTribe[bid];
        if (tr >= 1 && tr <= MAX_TRIBES) this.tribeBoats[tr]++;
      }
    }
    this.boatCount = boats;

    const ecoScore = this.recomputeMapCounts();
    const fires = this.activeFires;

    // Resource-driven Natural Ecological Carrying Capacity (covers ALL living beings: humans + wildlife!)
    let ecoCap = ecoScore >> 5;
    if (this.greatDroughtTimer > 0) ecoCap -= ecoCap >> 2;
    if (this.locustActive) ecoCap -= ecoCap >> 3;
    ecoCap -= fires * 2;
    this.ecologicalCapacity = Math.max(80, Math.min(MAX_NPCS + MAX_ANIMALS, ecoCap));
    this.totalCreatures = pop + deer + wolves + dogs + fish;
    this.ecologicalLoadPct = Math.min(
      250,
      Math.floor((this.totalCreatures * 100) / Math.max(1, this.ecologicalCapacity))
    );

    let anyRival = false;
    for (let t = 1; t <= this.activeTribeCount; t++) {
      this.tribeHousingCap[t] =
        Math.max(1, this.tribeTotems[t]) * SIM_RULES.baseHousingPerTotem +
        this.tribeHouses[t] * SIM_RULES.housingPerHouse +
        this.tribeHalls[t] * SIM_RULES.housingPerHall +
        this.tribeCastles[t] * SIM_RULES.housingPerCastle;
      for (let o = t + 1; o <= this.activeTribeCount; o++) {
        if (this.getDiplomacy(t as TribeId, o as TribeId) === DiplomacyState.RIVAL) {
          anyRival = true;
        }
      }
    }
    this.worldAtPeace = !anyRival;
  }

  /** Scan renderable map cells and update civilization and ecology counters. */
  private recomputeMapCounts(): number {
    let fires = 0;
    let castles = 0;
    let moats = 0;
    let arenas = 0;
    let theaters = 0;
    let hospitals = 0;
    let libraries = 0;
    let colosseums = 0;
    let shrines = 0;
    let bridges = 0;
    let ecoScore = 0;
    for (let i = 0; i < GRID_CELLS; i++) {
      if (this.tileFire[i] > 0) fires++;
      const terrKind = this.terrain[i] as Terrain;
      if (terrKind === Terrain.FERTILE) ecoScore += 3;
      else if (terrKind === Terrain.GRASS || terrKind === Terrain.SHALLOW_WATER) ecoScore += 1;

      const rt = this.resourceType[i] as ResourceType;
      if (rt === ResourceType.TREE && this.resourceAmt[i] > 0) ecoScore += 2;
      else if (rt === ResourceType.BERRY && this.resourceAmt[i] > 0) ecoScore += 6;
      else if (rt === ResourceType.WORLD_TREE) ecoScore += 40 + this.worldTreeStage * 65;

      const t = this.territory[i];
      if (t >= 1 && t <= MAX_TRIBES) this.tribeTerritoryCount[t]++;
      const b = this.building[i];
      const own = this.owner[i];
      if (b === BuildingType.FARM) ecoScore += 8;
      else if (b === BuildingType.DOCK) ecoScore += 5;
      else if (b === BuildingType.LIBRARY) ecoScore += 6;
      else if (b === BuildingType.HOSPITAL) ecoScore += 4;
      else if (b === BuildingType.SHRINE) ecoScore += 10;

      if (b === BuildingType.BRIDGE) {
        bridges++;
        if (own >= 1 && own <= MAX_TRIBES) this.tribeBridges[own]++;
      }

      if (own >= 1 && own <= MAX_TRIBES) {
        if (b === BuildingType.TOTEM) this.tribeTotems[own]++;
        else if (b === BuildingType.HOUSE) this.tribeHouses[own]++;
        else if (b === BuildingType.HALL) this.tribeHalls[own]++;
        else if (b === BuildingType.CASTLE) {
          this.tribeCastles[own]++;
          castles++;
        } else if (b === BuildingType.MOAT) {
          this.tribeMoats[own]++;
          moats++;
        } else if (b === BuildingType.ARENA) {
          this.tribeArenas[own]++;
          arenas++;
        } else if (b === BuildingType.THEATER) {
          this.tribeTheaters[own]++;
          theaters++;
        } else if (b === BuildingType.HOSPITAL) {
          this.tribeHospitals[own]++;
          hospitals++;
        } else if (b === BuildingType.LIBRARY) {
          this.tribeLibraries[own]++;
          libraries++;
        } else if (b === BuildingType.COLOSSEUM) {
          this.tribeColosseums[own]++;
          colosseums++;
        } else if (b === BuildingType.SHRINE) {
          this.tribeShrines[own]++;
          shrines++;
        } else if (b === BuildingType.FARM) this.tribeFarms[own]++;
        else if (b === BuildingType.DOCK) this.tribeDocks[own]++;
        else if (b === BuildingType.PALISADE || b === BuildingType.TOWER) this.tribeDefenses[own]++;
      }
    }
    this.activeFires = fires;
    this.totalCastles = castles;
    this.totalMoats = moats;
    this.totalArenas = arenas;
    this.totalTheaters = theaters;
    this.totalHospitals = hospitals;
    this.totalLibraries = libraries;
    this.totalColosseums = colosseums;
    this.totalShrines = shrines;
    this.totalBridges = bridges;
    return ecoScore;
  }

  public getYear(): number {
    return (this.tick / TICKS_PER_YEAR) | 0;
  }

  private getTribeEraZh(t: TribeId): string {
    if (this.tribeArenas[t] > 0 && this.tribeTheaters[t] > 0 && !this.hasAnyRival(t)) {
      return '黄金盛世';
    }
    if (this.tribeCastles[t] > 0) return '城堡王国';
    if (this.tribeHalls[t] > 0 && (this.tribeDocks[t] > 0 || this.tribeDefenses[t] >= 2)) {
      return '城邦纪元';
    }
    if (this.tribeBoats[t] > 0 || this.tribeDocks[t] > 0) return '航海纪元';
    if (this.tribeDefenses[t] >= 2) return '筑城纪元';
    if (this.tribeHouses[t] >= 2) return '村落纪元';
    return '营火纪元';
  }

  public getSummary(): SimSummary {
    const weatherCounts: [number, number, number, number, number] = [0, 0, 0, 0, 0];
    for (let i = 0; i < WEATHER_CELLS; i++) {
      weatherCounts[this.weatherGrid[i]]++;
    }
    let dominantWeather: WeatherType = WeatherType.CLEAR;
    let bestC = -1;
    for (let w = 0; w < 5; w++) {
      if (weatherCounts[w] > bestC) {
        bestC = weatherCounts[w];
        dominantWeather = w as WeatherType;
      }
    }

    const tribes: TribeStats[] = [];
    for (let s = 1; s <= this.activeTribeCount; s++) {
      const t = s as TribeId;
      let allies = 0;
      let rivals = 0;
      for (let o = 1; o <= this.activeTribeCount; o++) {
        if (o === s) continue;
        const d = this.getDiplomacy(t, o as TribeId);
        if (d === DiplomacyState.TRADE) allies++;
        else if (d === DiplomacyState.RIVAL) rivals++;
      }
      const trait = this.tribeTrait[t] as CivTrait;
      tribes.push({
        tribe: t,
        active: this.tribeActive[t] === 1,
        name: this.tribeNames[t],
        nameEn: this.tribeNamesEn[t],
        language: this.tribeLangNames[t],
        trait,
        traitName: CIV_TRAIT_META[trait].name,
        traitDesc: CIV_TRAIT_META[trait].desc,
        era: this.getTribeEraZh(t),
        kingName: this.tribeKingNameZh[t],
        kingNameEn: this.tribeKingNameEn[t],
        population: this.tribePop[t],
        housingCap: this.tribeHousingCap[t],
        totems: this.tribeTotems[t],
        houses: this.tribeHouses[t],
        halls: this.tribeHalls[t],
        castles: this.tribeCastles[t],
        moats: this.tribeMoats[t],
        arenas: this.tribeArenas[t],
        theaters: this.tribeTheaters[t],
        hospitals: this.tribeHospitals[t],
        libraries: this.tribeLibraries[t],
        colosseums: this.tribeColosseums[t],
        shrines: this.tribeShrines[t],
        bridges: this.tribeBridges[t],
        treeAttitude: this.tribeTreeAttitude[t],
        farms: this.tribeFarms[t],
        docks: this.tribeDocks[t],
        boats: this.tribeBoats[t],
        dogs: this.tribeDogs[t],
        defenses: this.tribeDefenses[t],
        territoryTiles: this.tribeTerritoryCount[t],
        foodStock: this.tribeFoodStock[t],
        woodStock: this.tribeWoodStock[t],
        births: this.tribeBirths[t],
        deaths: this.tribeDeaths[t],
        skirmishes: this.tribeSkirmishes[t],
        raids: this.tribeRaids[t],
        sickCount: this.tribeSick[t],
        restingCount: this.tribeResting[t],
        alliesCount: allies,
        rivalsCount: rivals,
        capitalX: this.tribeCapitalX[t],
        capitalY: this.tribeCapitalY[t],
      });
    }

    return {
      seed: this.seed,
      worldStyle: this.worldStyle,
      worldTreeX: this.worldTreeX,
      worldTreeY: this.worldTreeY,
      worldTreeVitality: this.worldTreeVitality,
      worldTreeStage: this.worldTreeStage,
      worldTreeWrath: this.worldTreeWrath,
      worldTreeAbsorbed: this.worldTreeAbsorbed,
      worldTreeOfferings: this.worldTreeOfferings,
      worldTreeExploits: this.worldTreeExploits,
      totalWorshippers: this.totalWorshippers,
      totalExploiters: this.totalExploiters,
      shrineCount: this.totalShrines,
      tick: this.tick,
      year: this.getYear(),
      dayPhase: this.getDayPhase(),
      totalPop: this.totalPop,
      totalCreatures: this.totalCreatures,
      ecologicalCapacity: this.ecologicalCapacity,
      ecologicalLoadPct: this.ecologicalLoadPct,
      reproLock: this.reproLock,
      activeTribeCount: this.activeTribeCount,
      dominantWeather,
      weatherCounts,
      celestialEvent: this.celestialEvent,
      locustActive: this.locustActive,
      greatDroughtActive: this.greatDroughtTimer > 0,
      worldAtPeace: this.worldAtPeace,
      deerCount: this.deerCount,
      wolfCount: this.wolfCount,
      dogCount: this.dogCount,
      fishCount: this.fishCount,
      boatCount: this.boatCount,
      activeFires: this.activeFires,
      sickNpcs: this.totalSickNpcs,
      restingNpcs: this.totalRestingNpcs,
      castleCount: this.totalCastles,
      moatCount: this.totalMoats,
      arenaCount: this.totalArenas,
      theaterCount: this.totalTheaters,
      hospitalCount: this.totalHospitals,
      libraryCount: this.totalLibraries,
      colosseumCount: this.totalColosseums,
      bridgeCount: this.totalBridges,
      liveSubtitle: this.liveSubtitle,
      liveSubtitleEn: this.liveSubtitleEn,
      liveSubtitleTribe: this.liveSubtitleTribe,
      chronicle: this.chronicle.slice(),
      tribes,
    };
  }

  public inspectTile(tx: number, ty: number): TileInspectInfo | null {
    if (tx < 0 || tx >= GRID_W || ty < 0 || ty >= GRID_H) return null;
    const i = ty * GRID_W + tx;
    const pi = tileToPherIdx(tx, ty);
    let pherHomeMax = 0;
    for (let t = 0; t < this.activeTribeCount; t++) {
      const v = this.pherHome[t * PHER_CELLS + pi];
      if (v > pherHomeMax) pherHomeMax = v;
    }

    let npcCount = 0;
    let sampleNpcRole: NpcRole | -1 = -1;
    let sampleNpcTribe: TribeId = 0;
    let sampleNpcHp = 0;
    let sampleNpcHunger = 0;
    let sampleNpcAge = 0;
    let sampleNpcEnergy = 0;
    let sampleNpcSick = 0;
    let sampleNpcState: NpcState | -1 = -1;

    let nid = this.tileNpcHead[i];
    while (nid !== -1) {
      if (this.npcAlive[nid] === 1) {
        if (npcCount === 0) {
          sampleNpcRole = this.npcRole[nid] as NpcRole;
          sampleNpcTribe = this.npcTribe[nid] as TribeId;
          sampleNpcHp = this.npcHp[nid];
          sampleNpcHunger = this.npcHunger[nid];
          sampleNpcAge = this.npcAge[nid];
          sampleNpcEnergy = this.npcEnergy[nid];
          sampleNpcSick = this.npcSick[nid];
          sampleNpcState = this.npcState[nid] as NpcState;
        }
        npcCount++;
      }
      nid = this.npcNextInTile[nid];
    }

    let sampleAnimalSpecies: AnimalSpecies | -1 = -1;
    let sampleAnimalTribe: TribeId = 0;
    for (let aid = 0; aid < MAX_ANIMALS; aid++) {
      if (this.animAlive[aid] === 0) continue;
      if ((this.animX[aid] >> FP_SHIFT) === tx && (this.animY[aid] >> FP_SHIFT) === ty) {
        sampleAnimalSpecies = this.animSpecies[aid] as AnimalSpecies;
        sampleAnimalTribe = this.animTribe[aid] as TribeId;
        break;
      }
    }

    let hasBoatTribe: TribeId = 0;
    for (let bid = 0; bid < MAX_BOATS; bid++) {
      if (this.boatAlive[bid] === 0) continue;
      if ((this.boatX[bid] >> FP_SHIFT) === tx && (this.boatY[bid] >> FP_SHIFT) === ty) {
        hasBoatTribe = this.boatTribe[bid] as TribeId;
        break;
      }
    }

    const own = this.owner[i] as TribeId;
    return {
      tx,
      ty,
      regionName: getRegionNameZh(tx, ty),
      localWeather: this.getLocalWeatherAt(tx, ty),
      terrain: this.terrain[i] as Terrain,
      elevation: this.elevation[i],
      resourceType: this.resourceType[i] as ResourceType,
      resourceAmt: this.resourceAmt[i],
      treeSpecies: this.treeSpecies[i] as TreeSpecies,
      treeStage: this.resourceType[i] === ResourceType.TREE ? this.getTreeStageAt(i) : -1,
      building: this.building[i] as BuildingType,
      fire: this.tileFire[i],
      owner: own,
      ownerName: this.getTribeName(own),
      territory: this.territory[i] as TribeId,
      pherFood: this.pherFood[pi],
      pherHomeMax,
      pherDanger: this.pherDanger[pi],
      npcCount,
      sampleNpcRole,
      sampleNpcTribe,
      sampleNpcTribeName: this.getTribeName(sampleNpcTribe),
      sampleNpcHp,
      sampleNpcHunger,
      sampleNpcAge,
      sampleNpcEnergy,
      sampleNpcSick,
      sampleNpcState,
      sampleAnimalSpecies,
      sampleAnimalTribe,
      sampleAnimalTribeName: this.getTribeName(sampleAnimalTribe),
      hasBoatTribe,
      hasBoatTribeName: this.getTribeName(hasBoatTribe),
    };
  }

  public computeChecksum(): number {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < GRID_CELLS; i++) {
      h = Math.imul(
        h ^
          (this.terrain[i] |
            (this.elevation[i] << 3) |
            (this.building[i] << 6) |
            (this.resourceAmt[i] << 11) |
            (this.treeSpecies[i] << 15) |
            (this.tileFire[i] << 17)),
        16777619
      ) >>> 0;
    }
    for (let id = 0; id < MAX_NPCS; id++) {
      if (this.npcAlive[id] === 1) {
        const v = (this.npcX[id] & 0xfff) ^ ((this.npcY[id] & 0xfff) << 12) ^ (this.npcGenes[id] << 4);
        h = Math.imul(h ^ v, 16777619) >>> 0;
      }
    }
    for (let w = 0; w < WEATHER_CELLS; w++) {
      h = Math.imul(h ^ this.weatherGrid[w] ^ (this.weatherMoisture[w] << 3), 16777619) >>> 0;
    }
    h = Math.imul(
      h ^ (this.worldTreeVitality | (this.worldTreeStage << 11) | (this.worldTreeWrath << 15)),
      16777619
    ) >>> 0;
    return h >>> 0;
  }
}

export function getAnimalLabel(sp: AnimalSpecies): string {
  return ANIMAL_NAMES[sp];
}

function clampNibble(v: number): number {
  return v < 0 ? 0 : v > 15 ? 15 : v;
}

function clampInt(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
