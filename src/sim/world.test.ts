import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BuildingType,
  CameraMode,
  DEFAULT_SEED,
  GRID_CELLS,
  GRID_W,
  MAX_ANIMALS,
  MAX_NPCS,
  MAX_TRIBES,
  NpcState,
  ResourceType,
  SIM_RULES,
  Terrain,
  TreeSpecies,
  TreeStage,
  WEATHER_CELLS,
  WeatherType,
  WorldMapStyle,
} from './constants';
import {
  AutoCameraDirector,
  DIRECTOR_GLOBAL_DWELL_FRAMES,
  DIRECTOR_LOCAL_DWELL_FRAMES,
  DIRECTOR_SHOTS_BEFORE_GLOBAL,
} from './director';
import { Lfsr32, formatSeedHex, parseSeedHex, sanitizeSeed } from './lfsr';
import { SimWorld, tileToWeatherIdx } from './world';
import { PALETTE_32, TRIBE_COLORS } from '../render/palette';
import {
  DYE_HIGHLIGHT,
  DYE_PRIMARY,
  DYE_SHADOW,
  DYE_TOOL,
  SPRITES_25D,
  TILES_8X8,
  TRANSPARENT,
} from '../render/tiles';
import { ASCII_FONT_ROM_BYTES, drawAsciiText5x7 } from '../render/font5x7';
import { buildFpgaExportSpec } from '../render/exportSpec';

test('32-bit Galois LFSR is strictly deterministic and rejects 0-seed lockup', () => {
  assert.equal(sanitizeSeed(0), DEFAULT_SEED);
  const a = new Lfsr32(0x12345678);
  const b = new Lfsr32(0x12345678);
  for (let i = 0; i < 100; i++) {
    assert.equal(a.nextU32(), b.nextU32());
  }
  assert.equal(formatSeedHex(0x00ab12cd), '00AB12CD');
  assert.equal(parseSeedHex('0x7A35B001'), 0x7a35b001);
  assert.equal(parseSeedHex('not-hex'), null);
});

test('SimWorld reproduces bit-for-bit identical 160x90 world, multi-tribes, local weather, and evolution from same seed', () => {
  const w1 = new SimWorld(0x7a35b001);
  const w2 = new SimWorld(0x7a35b001);
  assert.equal(w1.computeChecksum(), w2.computeChecksum());
  assert.equal(w1.activeTribeCount, w2.activeTribeCount);

  for (let i = 0; i < 240; i++) {
    w1.stepTick();
    w2.stepTick();
  }
  assert.equal(w1.computeChecksum(), w2.computeChecksum());
  assert.equal(w1.totalPop, w2.totalPop);
  assert.deepEqual(Array.from(w1.weatherGrid), Array.from(w2.weatherGrid));

  const w3 = new SimWorld(0xdeadbeef);
  assert.notEqual(w1.computeChecksum(), w3.computeChecksum());
});

test('procedural civilizations spawn 4-6 dynamic tribes with unique Chinese names, languages, and specialties', () => {
  const seeds = [0x7a35b001, 0x13579bdf, 0x2468ace1, 0x99887766];
  const seenCounts = new Set<number>();

  for (const s of seeds) {
    const world = new SimWorld(s);
    const summary = world.getSummary();
    assert.ok(
      summary.activeTribeCount >= 4 && summary.activeTribeCount <= MAX_TRIBES,
      `Expected 4..6 tribes, got ${summary.activeTribeCount}`
    );
    seenCounts.add(summary.activeTribeCount);

    const names = new Set(summary.tribes.map((t) => t.name));
    const langs = new Set(summary.tribes.map((t) => t.language));
    assert.equal(names.size, summary.tribes.length, 'Each tribe must have a unique procedural name');
    assert.equal(langs.size, summary.tribes.length, 'Each tribe must have a unique procedural language');
    for (const t of summary.tribes) {
      assert.ok(/[\u4e00-\u9fa5]/.test(t.name), `Expected Chinese tribe name, got ${t.name}`);
      assert.ok(/[\u4e00-\u9fa5]/.test(t.language), `Expected Chinese language name, got ${t.language}`);
      assert.ok(t.traitName.length >= 2, 'Expected non-empty Chinese specialty trait');
    }
  }
  assert.ok(seenCounts.size >= 2, 'Expected different seeds to vary initial tribe counts');
});

test('reproLock strictly blocks all NPC births', () => {
  const world = new SimWorld(0x7a35b001);
  world.reproLock = true;
  for (let i = 0; i < 450; i++) {
    world.stepTick();
  }
  const summary = world.getSummary();
  const totalBirths = summary.tribes.reduce((acc, t) => acc + t.births, 0);
  assert.equal(totalBirths, 0);
});

test('160x90 ecosystem evolves continuously with regional 8x5 weather advection, wildlife, buildings, and Chinese chronicle', () => {
  const world = new SimWorld(0x7a35b001);
  assert.equal(world.weatherGrid.length, WEATHER_CELLS);
  assert.ok(world.deerCount > 0, 'Expected initial wild deer');
  assert.ok(world.wolfCount > 0, 'Expected initial wild wolves');
  assert.ok(world.dogCount >= world.activeTribeCount, 'Expected initial companion dogs');
  assert.ok(world.fishCount > 0, 'Expected initial coastal fish');

  const initialWeatherSnapshot = Array.from(world.weatherGrid);
  const seenLocalWeathers = new Set<WeatherType>();

  for (let i = 0; i < 1200; i++) {
    world.stepTick();
    assert.ok(world.totalPop <= MAX_NPCS, `Pop exceeded MAX_NPCS: ${world.totalPop}`);
    if (i % 90 === 0) {
      for (let z = 0; z < WEATHER_CELLS; z++) {
        seenLocalWeathers.add(world.weatherGrid[z] as WeatherType);
      }
    }
  }

  const summary = world.getSummary();
  assert.ok(summary.totalPop >= 30, `Expected thriving multi-tribe population, got ${summary.totalPop}`);
  assert.ok(seenLocalWeathers.size >= 3, 'Expected multiple simultaneous regional weather types');
  assert.notDeepEqual(
    Array.from(world.weatherGrid),
    initialWeatherSnapshot,
    'Expected regional weather grid to advect and evolve'
  );
  assert.ok(summary.chronicle.length >= 3, 'Expected Chinese chronicle entries');
  assert.ok(/[\u4e00-\u9fa5]/.test(summary.liveSubtitle), `Expected Chinese live subtitle, got: ${summary.liveSubtitle}`);

  let roads = 0;
  let builtStructures = 0;
  for (let i = 0; i < GRID_CELLS; i++) {
    if (world.building[i] === BuildingType.ROAD) roads++;
    if (
      world.building[i] === BuildingType.HOUSE ||
      world.building[i] === BuildingType.HALL ||
      world.building[i] === BuildingType.CASTLE ||
      world.building[i] === BuildingType.FARM ||
      world.building[i] === BuildingType.DOCK ||
      world.building[i] === BuildingType.BRIDGE ||
      world.building[i] === BuildingType.PALISADE ||
      world.building[i] === BuildingType.TOWER
    ) {
      builtStructures++;
    }
  }
  assert.ok(roads > 0, 'Expected NPCs to wear dirt roads');
  assert.ok(builtStructures > 0, 'Expected NPCs to construct villages, farms, castles, or docks');
});

test('living lifecycle (aging, home rest, illness recovery, plant aging) and fire/castle mechanics work cleanly', () => {
  const world = new SimWorld(0x7a35b001);

  // Pick a living NPC and an animal + tree to verify aging and resting
  let npcId = -1;
  for (let i = 0; i < MAX_NPCS; i++) {
    if (world.npcAlive[i] === 1) {
      npcId = i;
      break;
    }
  }
  assert.ok(npcId >= 0, 'Expected at least one living NPC');
  const startAge = world.npcAge[npcId];

  // Force low energy near home totem to verify home rest recovery
  world.npcEnergy[npcId] = 20;
  const tribe = world.npcTribe[npcId];
  world.npcX[npcId] = (world.tribeCapitalX[tribe] << 4) + 8;
  world.npcY[npcId] = (world.tribeCapitalY[tribe] << 4) + 8;
  world.npcSick[npcId] = 80;

  let animId = -1;
  for (let i = 0; i < MAX_ANIMALS; i++) {
    if (world.animAlive[i] === 1) {
      animId = i;
      break;
    }
  }
  assert.ok(animId >= 0, 'Expected at least one living animal');
  const startAnimAge = world.animAge[animId];

  // Find a tree tile and a grass tile for fire & fireproof castle checks
  let treeCell = -1;
  let fireCell = -1;
  let castleCell = -1;
  for (let i = 0; i < GRID_CELLS; i++) {
    if (treeCell === -1 && world.resourceType[i] === ResourceType.TREE && world.resourceAmt[i] > 0) {
      treeCell = i;
    } else if (
      fireCell === -1 &&
      world.terrain[i] === Terrain.GRASS &&
      world.building[i] === BuildingType.NONE &&
      world.resourceType[i] === ResourceType.NONE
    ) {
      fireCell = i;
    } else if (
      castleCell === -1 &&
      i !== fireCell &&
      world.terrain[i] === Terrain.GRASS &&
      world.building[i] === BuildingType.NONE
    ) {
      castleCell = i;
    }
    if (treeCell !== -1 && fireCell !== -1 && castleCell !== -1) break;
  }
  assert.ok(treeCell >= 0 && fireCell >= 0 && castleCell >= 0);
  const startTreeAge = world.treeAge[treeCell];

  // Place a wooden house & ignite it, and place a stone castle (fireproof)
  world.building[fireCell] = BuildingType.HOUSE;
  world.owner[fireCell] = tribe;
  world.tileFire[fireCell] = 35;

  world.building[castleCell] = BuildingType.CASTLE;
  world.owner[castleCell] = tribe;
  // Force sustained rain on the burning cell to test rain extinguishing cleanly
  const fx = fireCell % GRID_W;
  const fy = (fireCell / GRID_W) | 0;
  const fz = tileToWeatherIdx(fx, fy);
  world.weatherMoisture[fz] = 225;
  world.weatherGrid[fz] = WeatherType.RAIN;

  let sawRest = false;
  for (let t = 0; t < 160; t++) {
    world.stepTick();
    if (world.npcAlive[npcId] === 1 && world.npcState[npcId] === NpcState.REST) {
      sawRest = true;
    }
  }

  assert.ok(sawRest, 'Expected exhausted villager near settlement to enter NpcState.REST');
  if (world.npcAlive[npcId] === 1) {
    assert.ok(world.npcAge[npcId] > startAge, 'Expected NPC age to advance');
    assert.ok(world.npcEnergy[npcId] > 20, 'Expected resting NPC to recover energy');
    assert.ok(world.npcSick[npcId] < 80, 'Expected sickness duration to tick down and heal');
  }
  if (world.animAlive[animId] === 1) {
    assert.ok(world.animAge[animId] > startAnimAge, 'Expected animal age to advance');
  }
  if (world.resourceType[treeCell] === ResourceType.TREE) {
    assert.ok(world.treeAge[treeCell] >= startTreeAge, 'Expected tree age to advance');
  }
  // Rain should have extinguished the tile fire cleanly
  assert.equal(world.tileFire[fireCell], 0, 'Expected rain to extinguish burning tile');
  // Castle must remain fireproof and intact
  assert.equal(world.building[castleCell], BuildingType.CASTLE);
  assert.equal(world.tileFire[castleCell], 0);
  assert.ok(world.getSummary().castleCount >= 1);
  assert.ok(SIM_RULES.housingPerCastle >= 15);
});

test('palette has strictly 32 colors, 6 tribe color sets, valid 8x8 & 2.5D OAM ROMs, and fits within XC7A35T 225KB BRAM', () => {
  assert.equal(PALETTE_32.length, 32);
  for (let t = 0; t <= MAX_TRIBES; t++) {
    assert.ok(TRIBE_COLORS[t] && TRIBE_COLORS[t].length === 3, `Missing palette mapping for tribe slot ${t}`);
  }

  const validDynamic = new Set([TRANSPARENT, DYE_PRIMARY, DYE_SHADOW, DYE_HIGHLIGHT, DYE_TOOL]);
  for (const [name, buf] of Object.entries(TILES_8X8)) {
    assert.equal(buf.length, 64, `Tile ${name} must be 8x8 = 64 bytes`);
    for (let i = 0; i < buf.length; i++) {
      const idx = buf[i];
      const ok = (idx >= 0 && idx < 32) || validDynamic.has(idx);
      assert.ok(ok, `Tile ${name} pixel ${i} has invalid palette index ${idx}`);
    }
  }

  for (const [name, sp] of Object.entries(SPRITES_25D)) {
    assert.equal(
      sp.pixels.length,
      sp.w * sp.h,
      `Sprite ${name} must have ${sp.w}x${sp.h} pixels`
    );
    for (let i = 0; i < sp.pixels.length; i++) {
      const idx = sp.pixels[i];
      const ok = (idx >= 0 && idx < 32) || validDynamic.has(idx);
      assert.ok(ok, `Sprite ${name} pixel ${i} has invalid palette index ${idx}`);
    }
  }

  const spec = buildFpgaExportSpec(0x7a35b001);
  assert.equal(spec.palette32.length, 32);
  assert.equal(spec.bramBudgetBytes.asciiFont5x7Rom, ASCII_FONT_ROM_BYTES);
  assert.ok(
    ASCII_FONT_ROM_BYTES >= 300 && ASCII_FONT_ROM_BYTES <= 512,
    `Expected compact <=512B 5x7 ASCII ROM, got ${ASCII_FONT_ROM_BYTES}`
  );
  assert.ok(Object.keys(spec.sprites25d).length >= 50, 'Expected expanded 2.5D OAM sprites incl. World Tree, diverse trees, hospital, library & colosseum');
  assert.equal(SPRITES_25D.castle.w, 22);
  assert.equal(SPRITES_25D.castle.h, 20);
  assert.equal(SPRITES_25D.worldTree0.w, 24);
  assert.equal(SPRITES_25D.worldTree0.h, 24);
  assert.equal(spec.ax7035bBoardSpec.clockOsc50MhzPin, 'Y18');
  assert.equal(spec.ax7035bBoardSpec.keysActiveLow.KEY1, 'M13');
  assert.equal(spec.ax7035bBoardSpec.userLedsActiveLow.LED1, 'F19');
  assert.equal(spec.ax7035bBoardSpec.hdmi1OutputBank35.CLK_P, 'E1');
  assert.ok(
    spec.bramBudgetBytes.totalEstimatedBytes < spec.bramBudgetBytes.xc7a35tTotalBramBytes,
    `Expected BRAM (${spec.bramBudgetBytes.totalEstimatedBytes}) < 225 KB`
  );
  // Ensure 40-bit packed 160x90 world + 1024 NPCs + 256 animals + expanded OAM ROM fits under 70% of XC7A35T BRAM
  assert.ok(
    spec.bramBudgetBytes.totalEstimatedBytes < 158 * 1024,
    `Expected compact BRAM usage < 158 KB, got ${spec.bramBudgetBytes.totalEstimatedBytes}`
  );
});

test('natural ecological carrying capacity, monarch elections, world events, and 5x7 FPGA English OSD work deterministically', () => {
  assert.equal(MAX_NPCS, 1024);
  assert.equal(MAX_ANIMALS, 256);

  const world = new SimWorld(0x7a35b001);
  const s0 = world.getSummary();
  assert.ok(s0.ecologicalCapacity >= 180, `Expected lush world carrying capacity >= 180, got ${s0.ecologicalCapacity}`);
  assert.equal(
    s0.totalCreatures,
    s0.totalPop + s0.deerCount + s0.wolfCount + s0.dogCount + s0.fishCount
  );

  // Verify Great Drought lowers natural carrying capacity dynamically
  const capNormal = world.ecologicalCapacity;
  world.greatDroughtTimer = 100;
  world.recomputeCounts();
  assert.ok(
    world.ecologicalCapacity < capNormal,
    `Expected Great Drought to reduce ecologicalCapacity (${world.ecologicalCapacity} < ${capNormal})`
  );
  world.greatDroughtTimer = 0;
  world.recomputeCounts();

  // Evolve world to observe monarch elections, major annals, and bilingual ASCII strings
  for (let i = 0; i < 900; i++) {
    world.stepTick();
  }
  const s1 = world.getSummary();
  const majorEntries = s1.chronicle.filter((e) => e.major);
  assert.ok(majorEntries.length >= 2, `Expected major historical annals, got ${majorEntries.length}`);
  for (const e of s1.chronicle) {
    assert.ok(/^[\x20-\x7E]+$/.test(e.textEn), `Expected pure printable ASCII in FPGA English annal: ${e.textEn}`);
  }
  assert.ok(/^[\x20-\x7E]+$/.test(s1.liveSubtitleEn), `Expected pure ASCII liveSubtitleEn: ${s1.liveSubtitleEn}`);

  // Verify 5x7 ASCII pixel-font blitter writes strictly valid 0..31 CLUT indices
  const fb = new Uint8Array(640 * 16);
  drawAsciiText5x7(fb, 640, 16, s1.liveSubtitleEn, 8, 2, 20, -1, 100);
  let lit = 0;
  for (let i = 0; i < fb.length; i++) {
    assert.ok(fb[i] < 32, `Invalid CLUT index ${fb[i]} written by 5x7 font blitter`);
    if (fb[i] === 20) lit++;
  }
  assert.ok(lit > 30, 'Expected 5x7 font blitter to draw visible ASCII glyphs');
});

test('multi-island elevation topography, 4 tree species x 4 stages, World Tree sanctuary, and civic buildings work cleanly', () => {
  const seenStyles = new Set<WorldMapStyle>();
  const probeSeeds = [0x7a35b001, 0x13579bdf, 0x2468ace1, 0xdeadbeef, 0x55aa33cc, 0x99887766];
  for (const seed of probeSeeds) {
    const w = new SimWorld(seed);
    seenStyles.add(w.worldStyle);

    // Verify 8-tier elevation diversity (water, lowland, upland hills, highland/mountain)
    let waterTiles = 0;
    let uplandTiles = 0;
    let highlandOrPeakTiles = 0;
    const speciesSeen = new Set<TreeSpecies>();
    const stagesSeen = new Set<TreeStage>();
    let worldTreeCount = 0;

    for (let i = 0; i < GRID_CELLS; i++) {
      const e = w.elevation[i];
      if (e <= 1) waterTiles++;
      else if (e === 4) uplandTiles++;
      else if (e >= 5) highlandOrPeakTiles++;

      if (w.resourceType[i] === ResourceType.WORLD_TREE) {
        worldTreeCount++;
      } else if (w.resourceType[i] === ResourceType.TREE && w.resourceAmt[i] > 0) {
        speciesSeen.add(w.treeSpecies[i] as TreeSpecies);
        stagesSeen.add(w.getTreeStageAt(i));
      }
    }

    assert.ok(waterTiles > 2000, `Expected substantial ocean/straits separating islands, got ${waterTiles}`);
    assert.ok(uplandTiles > 100, `Expected visible upland hill terraces (elev 4), got ${uplandTiles}`);
    assert.ok(highlandOrPeakTiles > 30, `Expected highland/mountain relief (elev >= 5), got ${highlandOrPeakTiles}`);
    assert.equal(worldTreeCount, 1, 'Expected exactly 1 Sacred World Tree sanctuary per world');
    assert.ok(w.worldTreeX > 0 && w.worldTreeY > 0);
    assert.equal(speciesSeen.size, 4, `Expected all 4 tree species (Oak/Pine/Maple/Blossom), got ${speciesSeen.size}`);
    assert.ok(stagesSeen.size >= 3, `Expected saplings/mature/ancient/shedding tree stages, got ${stagesSeen.size}`);

    // Inspect the World Tree tile directly
    const wtInfo = w.inspectTile(w.worldTreeX, w.worldTreeY);
    assert.ok(wtInfo !== null);
    assert.equal(wtInfo.resourceType, ResourceType.WORLD_TREE);
  }
  assert.ok(seenStyles.size >= 3, `Expected multiple distinct island geographies across seeds, got ${seenStyles.size}`);

  // Verify Hospital heals sick villagers quickly & Library/Colosseum counts propagate to SimSummary
  const world = new SimWorld(0x7a35b001);
  const cx = world.tribeCapitalX[1];
  const cy = world.tribeCapitalY[1];
  const hCell = cy * GRID_W + Math.min(GRID_W - 2, cx + 2);
  const lCell = cy * GRID_W + Math.max(1, cx - 2);
  const colCell = Math.min(GRID_CELLS - 1, (cy + 2) * GRID_W + cx);
  world.terrain[hCell] = Terrain.GRASS;
  world.building[hCell] = BuildingType.HOSPITAL;
  world.owner[hCell] = 1;
  world.terrain[lCell] = Terrain.GRASS;
  world.building[lCell] = BuildingType.LIBRARY;
  world.owner[lCell] = 1;
  world.terrain[colCell] = Terrain.GRASS;
  world.building[colCell] = BuildingType.COLOSSEUM;
  world.owner[colCell] = 1;
  world.recomputeCounts();
  const sum = world.getSummary();
  assert.ok(sum.hospitalCount >= 1);
  assert.ok(sum.libraryCount >= 1);
  assert.ok(sum.colosseumCount >= 1);
});

test('AutoCameraDirector paces strictly by fixed 60Hz VSync frames, targets pheromone hotspots, and switches to Global 4x4 overview periodically', () => {
  const world = new SimWorld(0x7a35b001);
  // Seed strong pheromone activity in the eastern half of the world
  for (let i = 0; i < 60; i++) world.stepTick();

  const director = new AutoCameraDirector(0, 0);
  let camX = 0;
  let camY = 0;
  let mode = CameraMode.LOCAL_8X8;
  let sawGlobal = false;
  let sawReturnToLocal = false;
  let camMovedTiles = 0;

  // Run enough fixed VSync frames for 3 local shots + 1 global overview + return to local
  const totalFrames =
    DIRECTOR_LOCAL_DWELL_FRAMES * (DIRECTOR_SHOTS_BEFORE_GLOBAL + 1) +
    DIRECTOR_GLOBAL_DWELL_FRAMES +
    60;

  for (let f = 0; f < totalFrames; f++) {
    const out = director.stepVsyncFrame(world, camX, camY, mode);
    if (out.camX !== camX || out.camY !== camY) camMovedTiles++;
    if (out.cameraMode === CameraMode.GLOBAL_4X4) sawGlobal = true;
    if (sawGlobal && out.cameraMode === CameraMode.LOCAL_8X8) sawReturnToLocal = true;
    camX = out.camX;
    camY = out.camY;
    mode = out.cameraMode;
  }

  assert.ok(camMovedTiles > 0, 'Expected AutoCameraDirector to smoothly pan toward pheromone hotspots');
  assert.ok(sawGlobal, 'Expected AutoCameraDirector to periodically switch to Global 4x4 world overview');
  assert.ok(sawReturnToLocal, 'Expected AutoCameraDirector to zoom back into Local 8x8 after Global overview');

  // Verify manual disable freezes director completely
  director.setEnabled(false, camX, camY, 0);
  const frozen = director.stepVsyncFrame(world, camX, camY, CameraMode.LOCAL_8X8);
  assert.equal(frozen.changed, false);
  assert.equal(frozen.camX, camX);
  assert.equal(frozen.camY, camY);
});

test('cohesive sculpted landforms and continuous merged steep mountain cordilleras eliminate isolated rock spikes', () => {
  const probeSeeds = [
    0x7a35b001,
    0x13579bdf,
    0x2468ace1,
    0xdeadbeef,
    0x55aa33cc,
    0x99887766,
    0x42424242,
    0x0fedcba9,
  ];
  const seenStyles = new Set<WorldMapStyle>();

  for (const seed of probeSeeds) {
    const w = new SimWorld(seed);
    seenStyles.add(w.worldStyle);

    let rockCount = 0;
    let isolatedRockSpikes = 0;
    let connectedRockCells = 0;
    let snowRidges = 0;

    for (let y = 1; y < 89; y++) {
      for (let x = 1; x < 159; x++) {
        const idx = y * GRID_W + x;
        if (w.terrain[idx] !== Terrain.ROCK) continue;
        rockCount++;
        if (w.elevation[idx] >= 7) snowRidges++;

        let orthoNeighbors = 0;
        if (w.terrain[idx - 1] === Terrain.ROCK) orthoNeighbors++;
        if (w.terrain[idx + 1] === Terrain.ROCK) orthoNeighbors++;
        if (w.terrain[idx - GRID_W] === Terrain.ROCK) orthoNeighbors++;
        if (w.terrain[idx + GRID_W] === Terrain.ROCK) orthoNeighbors++;

        if (orthoNeighbors === 0) isolatedRockSpikes++;
        if (orthoNeighbors >= 2) connectedRockCells++;
      }
    }

    assert.ok(rockCount >= 60, `Expected continuous mountain cordillera (>=60 rock tiles) on seed 0x${seed.toString(16)}, got ${rockCount}`);
    assert.equal(
      isolatedRockSpikes,
      0,
      `Expected zero isolated 1x1 rock spikes on seed 0x${seed.toString(16)}, found ${isolatedRockSpikes}`
    );
    const connectedRatio = connectedRockCells / Math.max(1, rockCount);
    assert.ok(
      connectedRatio >= 0.85,
      `Expected >=85% multi-neighbor merged mountain cells on seed 0x${seed.toString(16)}, got ${(connectedRatio * 100).toFixed(1)}%`
    );
    assert.ok(
      snowRidges >= 10,
      `Expected continuous snow-capped interior alpine ridges (elev 7) on seed 0x${seed.toString(16)}, got ${snowRidges}`
    );
  }

  assert.equal(seenStyles.size, 4, `Expected all 4 cohesive landform archetypes across seeds, got ${seenStyles.size}`);
});

test('living World Tree grows across stages via life absorption, lifts continental ecology, and reacts to worship vs greedy exploitation', () => {
  const world = new SimWorld(0x7a35b001);
  const s0 = world.getSummary();
  assert.equal(s0.worldTreeStage, 0, 'World Tree starts at Stage 0 (Sapling)');
  assert.ok(s0.worldTreeVitality >= 40 && s0.worldTreeVitality < 180);
  const baseCap = s0.ecologicalCapacity;

  // Verify life absorption feeds the World Tree and grows it all the way to Stage 4 (World Canopy)
  const wtx = world.worldTreeX;
  const wty = world.worldTreeY;
  world.absorbLifeIntoWorldTree(wtx + 2, wty, 160, true);
  assert.equal(world.worldTreeStage, 1, 'Expected growth to Stage 1 after absorbing nearby life');
  world.absorbLifeIntoWorldTree(wtx - 2, wty + 1, 220, true);
  assert.equal(world.worldTreeStage, 2, 'Expected growth to Stage 2');
  world.absorbLifeIntoWorldTree(wtx + 1, wty - 2, 260, true);
  assert.equal(world.worldTreeStage, 3, 'Expected growth to Stage 3');
  world.absorbLifeIntoWorldTree(wtx, wty + 2, 260, true);
  assert.equal(world.worldTreeStage, 4, 'Expected growth to Stage 4 (World Canopy)');

  world.recomputeCounts();
  const sGrown = world.getSummary();
  assert.ok(
    sGrown.ecologicalCapacity > baseCap,
    `Expected Stage 4 World Tree to lift continental carrying capacity (${sGrown.ecologicalCapacity} > ${baseCap})`
  );

  // Verify World Tree growth emits major historical annals with pure printable ASCII English
  const wtAnnals = sGrown.chronicle.filter((e) => e.category === 'world_tree');
  assert.ok(wtAnnals.length >= 2, `Expected major World Tree chronicle entries, got ${wtAnnals.length}`);
  for (const e of wtAnnals) {
    assert.ok(/^[\x20-\x7E]+$/.test(e.textEn), `Expected pure ASCII in World Tree annal: ${e.textEn}`);
  }

  // Verify devout worship (NpcState.WORSHIP) and greedy exploitation (NpcState.EXPLOIT)
  let pilgrimId = -1;
  let exploiterId = -1;
  for (let id = 0; id < MAX_NPCS; id++) {
    if (world.npcAlive[id] === 0) continue;
    if (pilgrimId === -1) {
      pilgrimId = id;
    } else if (world.npcTribe[id] !== world.npcTribe[pilgrimId]) {
      exploiterId = id;
      break;
    }
  }
  assert.ok(pilgrimId >= 0 && exploiterId >= 0, 'Expected NPCs from two distinct tribes');

  const devoutTribe = world.npcTribe[pilgrimId];
  const greedyTribe = world.npcTribe[exploiterId];

  // Place pilgrim adjacent to World Tree in WORSHIP state
  world.npcAge[pilgrimId] = SIM_RULES.npcChildAgeTicks + 60;
  world.npcState[pilgrimId] = NpcState.WORSHIP;
  world.npcX[pilgrimId] = ((wtx + 1) << 4) + 8;
  world.npcY[pilgrimId] = (wty << 4) + 8;
  world.npcHp[pilgrimId] = 60;
  world.npcHunger[pilgrimId] = 20;
  world.npcEnergy[pilgrimId] = 170;
  world.npcSick[pilgrimId] = 50;

  // Place exploiter adjacent to World Tree in EXPLOIT state
  world.npcAge[exploiterId] = SIM_RULES.npcChildAgeTicks + 60;
  world.npcState[exploiterId] = NpcState.EXPLOIT;
  world.npcX[exploiterId] = ((wtx - 1) << 4) + 8;
  world.npcY[exploiterId] = (wty << 4) + 8;
  world.npcHunger[exploiterId] = 20;
  world.npcEnergy[exploiterId] = 170;
  world.npcWood[exploiterId] = 0;
  world.worldTreeWrath = 50;
  const greedyWoodBefore = world.tribeWoodStock[greedyTribe];
  const offeringsBefore = world.worldTreeOfferings;
  const exploitsBefore = world.worldTreeExploits;
  const devoutAttBefore = world.tribeTreeAttitude[devoutTribe];
  const greedyAttBefore = world.tribeTreeAttitude[greedyTribe];

  // Also test BuildingType.SHRINE tracking
  const shrineCell = Math.min(GRID_CELLS - 1, (wty + 3) * GRID_W + wtx);
  world.terrain[shrineCell] = Terrain.GRASS;
  world.building[shrineCell] = BuildingType.SHRINE;
  world.owner[shrineCell] = devoutTribe;

  for (let t = 0; t < 24; t++) {
    world.stepTick();
  }

  const sAfter = world.getSummary();
  assert.ok(sAfter.shrineCount >= 1, 'Expected Shrine count to register in SimSummary');
  assert.ok(
    world.worldTreeOfferings > offeringsBefore,
    `Expected pilgrim worship offering to increment (${world.worldTreeOfferings} > ${offeringsBefore})`
  );
  assert.ok(
    world.worldTreeExploits > exploitsBefore || world.tribeWoodStock[greedyTribe] > greedyWoodBefore,
    'Expected greedy exploiter to harvest golden sap wood/food from the World Tree'
  );
  assert.ok(
    world.tribeTreeAttitude[devoutTribe] > devoutAttBefore,
    `Expected worship to raise tribe attitude (${world.tribeTreeAttitude[devoutTribe]} > ${devoutAttBefore})`
  );
  assert.ok(
    world.tribeTreeAttitude[greedyTribe] < greedyAttBefore,
    `Expected exploitation to lower tribe attitude (${world.tribeTreeAttitude[greedyTribe]} < ${greedyAttBefore})`
  );
  assert.ok(
    SPRITES_25D.worldTreeStage0.w === 12 &&
      SPRITES_25D.worldTreeStage4_0.w === 34 &&
      SPRITES_25D.shrine.w === 10,
    'Expected all 5-stage World Tree and Shrine 2.5D sprites present'
  );
});


