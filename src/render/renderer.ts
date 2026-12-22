import {
  AnimalSpecies,
  BuildingType,
  CameraMode,
  CelestialEvent,
  GRID_H,
  GRID_W,
  MAX_ANIMALS,
  MAX_BOATS,
  MAX_NPCS,
  MAX_PARTICLES,
  MAX_TRIBES,
  NpcRole,
  NpcState,
  PHER_CELLS,
  ResourceType,
  SCREEN_H,
  SCREEN_W,
  SIM_RULES,
  TILE_SIZE,
  Terrain,
  TreeSpecies,
  TreeStage,
  VIEW_TILES_H,
  VIEW_TILES_W,
  ViewMode,
  WEATHER_W,
  WeatherType,
} from '../sim/constants';
import { SimWorld, tileToPherIdx, tileToWeatherIdx } from '../sim/world';
import { drawAsciiText5x7 } from './font5x7';
import { PALETTE_ABGR, TRIBE_COLORS } from './palette';
import {
  DYE_HIGHLIGHT,
  DYE_PRIMARY,
  DYE_SHADOW,
  DYE_TOOL,
  SPRITES_25D,
  Sprite25D,
  TILES_8X8,
  TRANSPARENT,
} from './tiles';

const DEPTH_ROWS = VIEW_TILES_H + 4; // 49 rows (includes 4 southern overhang rows for 24x24 World Tree, 22x20 Castles & tall ancient pines)

/**
 * Pure 32-color indexed software framebuffer matching an Artix-7 OAM PPU HDMI scanout pipeline.
 * Supports:
 *   - CameraMode.LOCAL_8X8 : 80x45 visible ground tiles + Y-depth sorted multi-size 2.5D OAM sprites
 *   - CameraMode.GLOBAL_4X4: 160x90 entire world @ 4x4 px = 640x360 macro overview with viewport frame
 * Every pixel written to `pixels32` comes strictly from `PALETTE_ABGR[0..31]`.
 * Zero floating-point blur, zero gradients, zero alpha blending.
 */
export class PixelRenderer {
  public readonly width = SCREEN_W;
  public readonly height = SCREEN_H;
  private readonly imageData: ImageData;
  private readonly pixels32: Uint32Array;
  private readonly indexBuf = new Uint8Array(SCREEN_W * SCREEN_H);

  // Zero-allocation per-row Y-depth linked lists (models FPGA OAM scanline buckets)
  private readonly npcRowHead = new Int16Array(DEPTH_ROWS);
  private readonly npcRowNext = new Int16Array(MAX_NPCS);
  private readonly animRowHead = new Int16Array(DEPTH_ROWS);
  private readonly animRowNext = new Int16Array(MAX_ANIMALS);
  private readonly boatRowHead = new Int16Array(DEPTH_ROWS);
  private readonly boatRowNext = new Int16Array(MAX_BOATS);

  constructor(ctx: CanvasRenderingContext2D) {
    this.imageData = ctx.createImageData(SCREEN_W, SCREEN_H);
    this.pixels32 = new Uint32Array(this.imageData.data.buffer);
  }

  public render(
    ctx: CanvasRenderingContext2D,
    world: SimWorld,
    viewMode: ViewMode,
    cameraMode: CameraMode,
    camX: number,
    camY: number,
    hoverTile: { tx: number; ty: number } | null,
    focusTile: { tx: number; ty: number } | null = null,
    showFpgaAsciiTicker: boolean = false,
    autoCamActive: boolean = false
  ): void {
    const clampedCamX = Math.max(0, Math.min(GRID_W - VIEW_TILES_W, camX | 0));
    const clampedCamY = Math.max(0, Math.min(GRID_H - VIEW_TILES_H, camY | 0));

    if (cameraMode === CameraMode.GLOBAL_4X4) {
      this.renderGlobal4x4(world, viewMode, clampedCamX, clampedCamY, hoverTile, focusTile);
    } else {
      this.renderLocal8x8(world, viewMode, clampedCamX, clampedCamY, hoverTile, focusTile);
    }

    // Celestial Phenomena pure 32-color pixel overlays (Aurora / Meteor Shower)
    if (viewMode !== ViewMode.PHEROMONE_HEAT && world.celestialEvent !== CelestialEvent.NONE) {
      this.drawCelestialOverlay(world);
    }

    // Native FPGA 5x7 ASCII English OSD Ticker directly inside the 640x360 indexed framebuffer!
    if (showFpgaAsciiTicker) {
      this.drawFpgaAsciiTicker(world, autoCamActive);
    }

    // Commit CLUT index buffer -> 32-bit ABGR ImageData -> Canvas
    // Supports localized FPGA CLUT lightning swap & Solar Eclipse CLUT dimming (strictly 32-color!)
    const idxBuf = this.indexBuf;
    const out = this.pixels32;
    const isEclipse =
      world.celestialEvent === CelestialEvent.ECLIPSE &&
      viewMode !== ViewMode.PHEROMONE_HEAT;
    const hasLightning =
      world.lightningFlash > 0 &&
      world.lightningZone >= 0 &&
      viewMode !== ViewMode.PHEROMONE_HEAT;

    if (hasLightning || isEclipse) {
      let sx0 = 0;
      let sy0 = 0;
      let sx1 = 0;
      let sy1 = 0;
      if (hasLightning) {
        const lzx = world.lightningZone % WEATHER_W;
        const lzy = (world.lightningZone / WEATHER_W) | 0;
        const zTileX0 = lzx * 20;
        const zTileY0 = lzy * 18;
        const zTileX1 = zTileX0 + 20;
        const zTileY1 = zTileY0 + 18;
        if (cameraMode === CameraMode.GLOBAL_4X4) {
          sx0 = zTileX0 * 4;
          sy0 = zTileY0 * 4;
          sx1 = zTileX1 * 4;
          sy1 = zTileY1 * 4;
        } else {
          sx0 = (zTileX0 - clampedCamX) * 8;
          sy0 = (zTileY0 - clampedCamY) * 8;
          sx1 = (zTileX1 - clampedCamX) * 8;
          sy1 = (zTileY1 - clampedCamY) * 8;
        }
      }

      const osdStartY = showFpgaAsciiTicker ? SCREEN_H - 11 : SCREEN_H;
      for (let py = 0; py < SCREEN_H; py++) {
        const row = py * SCREEN_W;
        const inY = hasLightning && py >= sy0 && py < sy1;
        const applyEclipse = isEclipse && py < osdStartY;
        for (let px = 0; px < SCREEN_W; px++) {
          let c = idxBuf[row + px] & 31;
          if (applyEclipse) {
            // Pure CLUT index dimming: shade daylight terrain down 1 step while keeping fires/gold/lanterns glowing!
            if (c === 11) c = 10;
            else if (c === 10) c = 12;
            else if (c === 5) c = 6;
            else if (c === 4) c = 3;
            else if (c === 3) c = 2;
            else if (c === 2) c = 1;
          }
          if (inY && px >= sx0 && px < sx1) {
            if (c === 1) c = 2;
            else if (c === 3) c = 4;
            else if (c === 4) c = 31;
            else if (c === 18) c = 31;
            else if (c === 29) c = 31;
          }
          out[row + px] = PALETTE_ABGR[c];
        }
      }
    } else {
      for (let i = 0; i < idxBuf.length; i++) {
        out[i] = PALETTE_ABGR[idxBuf[i] & 31];
      }
    }

    ctx.putImageData(this.imageData, 0, 0);
  }

  // =========================================================================
  // MODE A: Local 8x8 Micro View with True 2.5D Y-Depth Sorting (640x360)
  // =========================================================================
  private renderLocal8x8(
    world: SimWorld,
    viewMode: ViewMode,
    camX: number,
    camY: number,
    hoverTile: { tx: number; ty: number } | null,
    focusTile: { tx: number; ty: number } | null
  ): void {
    const waterFrame = (world.tick >> 4) & 1;
    const fireFrame = (world.tick >> 3) & 1;
    const camPxX = camX * TILE_SIZE;
    const camPxY = camY * TILE_SIZE;

    // PASS 1: Ground plane (terrain, shorelines, territory/weather overlays, flat roads/farms/bridges)
    for (let vy = 0; vy < VIEW_TILES_H; vy++) {
      const ty = camY + vy;
      const py0 = vy * TILE_SIZE;
      const rowOff = ty * GRID_W;
      for (let vx = 0; vx < VIEW_TILES_W; vx++) {
        const tx = camX + vx;
        const px0 = vx * TILE_SIZE;
        const cell = rowOff + tx;

        if (viewMode === ViewMode.PHEROMONE_HEAT) {
          this.drawHeatmapCell8x8(world, cell, tx, ty, px0, py0);
        } else {
          this.drawTerrainCell8x8(world, cell, tx, ty, px0, py0, waterFrame);
          if (viewMode === ViewMode.TERRITORY) {
            this.applyTerritoryOverlay8x8(world, cell, tx, ty, px0, py0);
          } else if (viewMode === ViewMode.LOCAL_WEATHER) {
            this.applyWeatherZoneOverlay8x8(world, tx, ty, px0, py0);
          }
        }

        this.drawFlatGroundProps8x8(world, cell, tx, ty, px0, py0, viewMode, waterFrame);
      }
    }

    // Coastal fish swim beneath boats and docks
    this.drawFishLocal(world, camPxX, camPxY);

    // Bucket dynamic entities into Y-depth rows (0 .. DEPTH_ROWS - 1)
    this.npcRowHead.fill(-1);
    this.animRowHead.fill(-1);
    this.boatRowHead.fill(-1);

    for (let bid = 0; bid < MAX_BOATS; bid++) {
      if (world.boatAlive[bid] === 0) continue;
      const sx = (world.boatX[bid] >> 1) - camPxX;
      const row = (world.boatY[bid] >> 4) - camY;
      if (sx < -12 || sx >= SCREEN_W + 12 || row < 0 || row >= DEPTH_ROWS) continue;
      this.boatRowNext[bid] = this.boatRowHead[row];
      this.boatRowHead[row] = bid;
    }

    for (let aid = 0; aid < MAX_ANIMALS; aid++) {
      if (world.animAlive[aid] === 0) continue;
      if (world.animSpecies[aid] === AnimalSpecies.FISH) continue;
      const sx = (world.animX[aid] >> 1) - camPxX;
      const row = (world.animY[aid] >> 4) - camY;
      if (sx < -10 || sx >= SCREEN_W + 10 || row < 0 || row >= DEPTH_ROWS) continue;
      this.animRowNext[aid] = this.animRowHead[row];
      this.animRowHead[row] = aid;
    }

    for (let id = 0; id < MAX_NPCS; id++) {
      if (world.npcAlive[id] === 0) continue;
      const sx = (world.npcX[id] >> 1) - camPxX;
      const row = (world.npcY[id] >> 4) - camY;
      if (sx < -10 || sx >= SCREEN_W + 10 || row < 0 || row >= DEPTH_ROWS) continue;
      this.npcRowNext[id] = this.npcRowHead[row];
      this.npcRowHead[row] = id;
    }

    // PASS 2: True 2.5D Painter's Algorithm (north-to-south row sweep)
    // Tall trees, houses, halls, watchtowers, mountains, boats, animals & humans overlap naturally!
    const bobFrame = (world.tick >> 4) & 1;
    for (let vy = 0; vy < DEPTH_ROWS; vy++) {
      const ty = camY + vy;
      if (ty < 0 || ty >= GRID_H) continue;
      const footY = vy * TILE_SIZE + 7;
      const rowOff = ty * GRID_W;

      // 2a. Vertical tile structures, towering trees, merged mountain massifs & resources on row `ty`
      const vxMin = camX > 1 ? -2 : camX > 0 ? -1 : 0;
      const vxMax =
        camX + VIEW_TILES_W + 1 < GRID_W
          ? VIEW_TILES_W + 1
          : camX + VIEW_TILES_W < GRID_W
            ? VIEW_TILES_W
            : VIEW_TILES_W - 1;
      for (let vx = vxMin; vx <= vxMax; vx++) {
        const tx = camX + vx;
        const cell = rowOff + tx;
        const centerX = vx * TILE_SIZE + 4;
        this.drawVerticalTileSprite(world, cell, tx, ty, centerX, footY, fireFrame, viewMode);
      }

      // 2b. Sailboats on row `vy`
      let bid = this.boatRowHead[vy];
      while (bid !== -1) {
        const sx = (world.boatX[bid] >> 1) - camPxX;
        const sy = (world.boatY[bid] >> 1) - camPxY + 2;
        const sprite = ((bobFrame + (bid & 1)) & 1) === 0 ? SPRITES_25D.boat0 : SPRITES_25D.boat1;
        this.blitSprite25D(sprite, sx, sy, world.boatTribe[bid], 0, world.boatFacing[bid] === 1, false);
        bid = this.boatRowNext[bid];
      }

      // 2c. Land wildlife (deer, wolves) & tamed village dogs on row `vy`
      let aid = this.animRowHead[vy];
      while (aid !== -1) {
        const sp = world.animSpecies[aid] as AnimalSpecies;
        const sx = (world.animX[aid] >> 1) - camPxX;
        const sy = (world.animY[aid] >> 1) - camPxY + 2;
        const frame = (world.animPhase[aid] >> 3) & 1;
        const flip = world.animFacing[aid] === 1;
        const flash = world.animFlash[aid] > 0;

        let sprite: Sprite25D;
        if (sp === AnimalSpecies.DEER) {
          sprite = frame === 0 ? SPRITES_25D.deer0 : SPRITES_25D.deer1;
        } else if (sp === AnimalSpecies.WOLF) {
          sprite = frame === 0 ? SPRITES_25D.wolf0 : SPRITES_25D.wolf1;
        } else {
          sprite = frame === 0 ? SPRITES_25D.dog0 : SPRITES_25D.dog1;
        }
        this.blitSprite25D(sprite, sx, sy, world.animTribe[aid], 0, flip, flash);
        if (world.animSick[aid] > 0) {
          const dx = sx;
          const dy = sy - sprite.anchorY - 1;
          if (dx >= 0 && dx < SCREEN_W && dy >= 0 && dy < SCREEN_H) {
            this.indexBuf[dy * SCREEN_W + dx] = (world.tick & 8) === 0 ? 30 : 14;
          }
        }
        aid = this.animRowNext[aid];
      }

      // 2d. Living Human NPCs (6x8 role-distinct sprites) on row `vy`
      let id = this.npcRowHead[vy];
      while (id !== -1) {
        this.drawSingleNpcLocal(world, id, viewMode, camPxX, camPxY);
        id = this.npcRowNext[id];
      }
    }

    // PASS 3: Particles, drifting Locust Swarm, localized weather precipitation, and crisp tile reticles
    this.drawParticlesLocal(world, camPxX, camPxY);

    if (world.locustActive) {
      this.drawLocustSwarmLocal(world, camPxX, camPxY);
    }

    if (viewMode !== ViewMode.PHEROMONE_HEAT) {
      this.drawLocalWeatherParticles(world, camX, camY, viewMode === ViewMode.LOCAL_WEATHER);
    }

    if (
      focusTile &&
      focusTile.tx >= camX &&
      focusTile.tx < camX + VIEW_TILES_W &&
      focusTile.ty >= camY &&
      focusTile.ty < camY + VIEW_TILES_H
    ) {
      this.drawTileCursor8x8((focusTile.tx - camX) * 8, (focusTile.ty - camY) * 8, 22);
    }
    if (
      hoverTile &&
      hoverTile.tx >= camX &&
      hoverTile.tx < camX + VIEW_TILES_W &&
      hoverTile.ty >= camY &&
      hoverTile.ty < camY + VIEW_TILES_H
    ) {
      this.drawTileCursor8x8((hoverTile.tx - camX) * 8, (hoverTile.ty - camY) * 8, 31);
    }
  }

  private drawFlatGroundProps8x8(
    world: SimWorld,
    cell: number,
    tx: number,
    ty: number,
    px0: number,
    py0: number,
    viewMode: ViewMode,
    waterFrame: number
  ): void {
    const b = world.building[cell] as BuildingType;
    const own = world.owner[cell];

    if (b === BuildingType.MOAT) {
      if (viewMode === ViewMode.PHEROMONE_HEAT) {
        this.fillRectIdx(px0 + 1, py0 + 1, 6, 6, 3);
      } else {
        const moatTile = ((waterFrame + ((tx + ty) & 1)) & 1) === 0 ? TILES_8X8.moat0 : TILES_8X8.moat1;
        this.blitOpaqueTile(moatTile, px0, py0);
        // Seamlessly merge moat canal water with adjacent moat/drawbridge tiles
        const isCanal = (ni: number): boolean =>
          world.building[ni] === BuildingType.MOAT || world.building[ni] === BuildingType.BRIDGE;
        if (ty > 0 && isCanal(cell - GRID_W)) this.fillRectIdx(px0 + 1, py0, 6, 1, 2);
        if (ty < GRID_H - 1 && isCanal(cell + GRID_W)) this.fillRectIdx(px0 + 1, py0 + 7, 6, 1, 2);
        if (tx > 0 && isCanal(cell - 1)) this.fillRectIdx(px0, py0 + 1, 1, 6, 2);
        if (tx < GRID_W - 1 && isCanal(cell + 1)) this.fillRectIdx(px0 + 7, py0 + 1, 1, 6, 2);
      }
      return;
    }

    if (b === BuildingType.ROAD) {
      if (viewMode !== ViewMode.PHEROMONE_HEAT) {
        this.blitTileSprite8x8(TILES_8X8.roadCenter, px0, py0, own);
        const isRoadLike = (ni: number): boolean =>
          world.building[ni] !== BuildingType.NONE && world.building[ni] !== BuildingType.MOAT;
        if (ty > 0 && isRoadLike(cell - GRID_W)) this.fillRectIdx(px0 + 3, py0, 2, 3, 7);
        if (ty < GRID_H - 1 && isRoadLike(cell + GRID_W)) this.fillRectIdx(px0 + 3, py0 + 5, 2, 3, 7);
        if (tx > 0 && isRoadLike(cell - 1)) this.fillRectIdx(px0, py0 + 3, 3, 2, 7);
        if (tx < GRID_W - 1 && isRoadLike(cell + 1)) this.fillRectIdx(px0 + 5, py0 + 3, 3, 2, 7);
      }
      return;
    }

    if (b === BuildingType.BRIDGE) {
      this.blitTileSprite8x8(TILES_8X8.bridge, px0, py0, own);
      return;
    }

    if (b === BuildingType.FARM) {
      const g = world.farmGrowth[cell];
      const farmTile = g >= 10 ? TILES_8X8.farmStage2 : g >= 5 ? TILES_8X8.farmStage1 : TILES_8X8.farmStage0;
      if (viewMode === ViewMode.PHEROMONE_HEAT) {
        this.fillRectIdx(px0 + 1, py0 + 1, 2, 2, 22);
      } else {
        this.blitOpaqueTile(farmTile, px0, py0);
      }
    }
  }

  private drawVerticalTileSprite(
    world: SimWorld,
    cell: number,
    tx: number,
    ty: number,
    centerX: number,
    footY: number,
    fireFrame: number,
    viewMode: ViewMode
  ): void {
    const b = world.building[cell] as BuildingType;
    const own = world.owner[cell];
    const rt = world.resourceType[cell] as ResourceType;
    const amt = world.resourceAmt[cell];
    const t = world.terrain[cell] as Terrain;

    if (b === BuildingType.DOCK) {
      this.blitSprite25D(SPRITES_25D.dock, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.TOTEM) {
      const sp = fireFrame === 0 ? SPRITES_25D.totem0 : SPRITES_25D.totem1;
      this.blitSprite25D(sp, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.HOUSE) {
      this.blitSprite25D(SPRITES_25D.house, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.HALL) {
      this.blitSprite25D(SPRITES_25D.hall, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.CASTLE) {
      this.blitSprite25D(SPRITES_25D.castle, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.ARENA) {
      const sp = ((world.tick >> 4) & 1) === 0 ? SPRITES_25D.arena0 : SPRITES_25D.arena1;
      this.blitSprite25D(sp, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.THEATER) {
      const sp = fireFrame === 0 ? SPRITES_25D.theater0 : SPRITES_25D.theater1;
      this.blitSprite25D(sp, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.HOSPITAL) {
      this.blitSprite25D(SPRITES_25D.hospital, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.LIBRARY) {
      this.blitSprite25D(SPRITES_25D.library, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.COLOSSEUM) {
      const sp = ((world.tick >> 4) & 1) === 0 ? SPRITES_25D.colosseum0 : SPRITES_25D.colosseum1;
      this.blitSprite25D(sp, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.SHRINE) {
      this.blitSprite25D(SPRITES_25D.shrine, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.PALISADE) {
      this.blitSprite25D(SPRITES_25D.palisade, centerX, footY, own, 0, false, false);
    } else if (b === BuildingType.TOWER) {
      this.blitSprite25D(SPRITES_25D.tower, centerX, footY, own, 0, false, false);
    } else if (rt === ResourceType.WORLD_TREE) {
      if (viewMode === ViewMode.PHEROMONE_HEAT) {
        this.fillRectIdx(centerX - 2, footY - 6, 4, 4, 22);
        this.fillRectIdx(centerX - 1, footY - 5, 2, 2, 14);
      } else {
        const pulse = ((world.tick >> 4) & 1) === 0;
        const st = world.worldTreeStage;
        // Sacred sanctuary root-halo beneath the World Tree so it reads unmistakably at every stage (0..4)
        const wrathful = world.worldTreeWrath >= 35;
        const ringOuter = wrathful ? (pulse ? 24 : 26) : pulse ? 22 : 14;
        const ringInner = wrathful ? 26 : 14;
        const ringHalf = 5 + st;
        this.fillRectIdx(centerX - ringHalf, footY - 1, ringHalf * 2, 1, ringOuter);
        this.fillRectIdx(centerX - ringHalf + 2, footY, (ringHalf - 2) * 2, 1, ringInner);
        this.fillRectIdx(centerX - ringHalf + 1, footY - 2, 1, 2, ringOuter);
        this.fillRectIdx(centerX + ringHalf - 1, footY - 2, 1, 2, ringOuter);

        let wtSp: Sprite25D;
        if (st <= 0) wtSp = SPRITES_25D.worldTreeStage0;
        else if (st === 1) wtSp = SPRITES_25D.worldTreeStage1;
        else if (st === 2) wtSp = pulse ? SPRITES_25D.worldTree0 : SPRITES_25D.worldTree1;
        else if (st === 3) wtSp = pulse ? SPRITES_25D.worldTreeStage3_0 : SPRITES_25D.worldTreeStage3_1;
        else wtSp = pulse ? SPRITES_25D.worldTreeStage4_0 : SPRITES_25D.worldTreeStage4_1;
        this.blitSprite25D(wtSp, centerX, footY, 0, 0, false, false);
        // Wrath visual cue: pulsing crimson core rune on the World Tree trunk when angered by greedy exploiters!
        if (wrathful) {
          const runeCol = ((world.tick >> 2) & 1) === 0 ? 24 : 26;
          this.fillRectIdx(centerX - 1, footY - 5, 2, 3, runeCol);
        }
      }
    } else if (rt === ResourceType.TREE && amt > 0) {
      if (viewMode === ViewMode.PHEROMONE_HEAT) {
        this.fillRectIdx(centerX - 1, footY - 4, 2, 2, 12);
      } else {
        const species = world.treeSpecies[cell] as TreeSpecies;
        const stage = world.getTreeStageAt(cell);
        let sp: Sprite25D;
        if (stage === TreeStage.SAPLING) {
          if (species === TreeSpecies.PINE) sp = SPRITES_25D.treeSaplingPine;
          else if (species === TreeSpecies.MAPLE) sp = SPRITES_25D.treeSaplingMaple;
          else if (species === TreeSpecies.BLOSSOM) sp = SPRITES_25D.treeSaplingBlossom;
          else sp = SPRITES_25D.treeSapling;
        } else if (stage === TreeStage.SHEDDING) {
          sp = SPRITES_25D.treeShedding;
        } else if (stage === TreeStage.ANCIENT) {
          if (species === TreeSpecies.PINE) sp = SPRITES_25D.treePineAncient;
          else if (species === TreeSpecies.MAPLE) sp = SPRITES_25D.treeMapleAncient;
          else if (species === TreeSpecies.BLOSSOM) sp = SPRITES_25D.treeBlossomAncient;
          else sp = SPRITES_25D.treeOakAncient;
        } else {
          if (species === TreeSpecies.PINE) sp = SPRITES_25D.treePine;
          else if (species === TreeSpecies.MAPLE) sp = SPRITES_25D.treeMaple;
          else if (species === TreeSpecies.BLOSSOM) sp = SPRITES_25D.treeBlossom;
          else sp = SPRITES_25D.treeOak;
        }
        this.blitSprite25D(sp, centerX, footY, 0, 0, (world.decorVariant[cell] & 2) !== 0, false);
      }
    } else if (rt === ResourceType.STUMP) {
      if (viewMode !== ViewMode.PHEROMONE_HEAT) {
        this.blitSprite25D(SPRITES_25D.treeStump, centerX, footY, 0, 0, false, false);
      }
    } else if (rt === ResourceType.BERRY) {
      if (viewMode === ViewMode.PHEROMONE_HEAT) {
        this.fillRectIdx(centerX - 1, footY - 4, 2, 2, amt > 0 ? 30 : 13);
      } else {
        const sp = amt > 0 ? SPRITES_25D.berryBushRipe : SPRITES_25D.berryBushEmpty;
        this.blitSprite25D(sp, centerX, footY, 0, 0, false, false);
      }
    } else if (t === Terrain.ROCK && viewMode !== ViewMode.PHEROMONE_HEAT) {
      // Seamless neighbor-merged steep 2.5D mountain massif & continuous glacier cordillera!
      this.drawMergedMountainCell(world, cell, tx, ty, centerX - 4, footY - 7);
    } else if (rt === ResourceType.ORE && amt > 0) {
      this.blitSprite25D(SPRITES_25D.oreDeposit, centerX, footY, 0, 0, false, false);
    }

    // Active tile blaze (arson, wildfire, lightning strike)
    if (world.tileFire[cell] > 0) {
      const fSp = (((world.tick >> 2) + (cell & 1)) & 1) === 0 ? SPRITES_25D.fire0 : SPRITES_25D.fire1;
      this.blitSprite25D(fSp, centerX, footY, 0, 0, ((cell >> 1) & 1) === 1, false);
    }
  }

  /**
   * Procedural 32-color Neighbor-Aware Merged Steep Mountain Massif Autotiler (0 extra BRAM!).
   * Fuses adjacent Terrain.ROCK cells into continuous, steep, sheer-cliff alpine ranges
   * with uninterrupted ridge crests, sunlit west faces, shadowed east flanks, continuous snow
   * ridges (elev >= 7), cast south cliff shadows, and embedded golden ore veins.
   */
  private drawMergedMountainCell(
    world: SimWorld,
    cell: number,
    tx: number,
    ty: number,
    px0: number,
    py0: number
  ): void {
    const buf = this.indexBuf;
    const rockN = ty > 0 && world.terrain[cell - GRID_W] === Terrain.ROCK;
    const rockS = ty < GRID_H - 1 && world.terrain[cell + GRID_W] === Terrain.ROCK;
    const rockW = tx > 0 && world.terrain[cell - 1] === Terrain.ROCK;
    const rockE = tx < GRID_W - 1 && world.terrain[cell + 1] === Terrain.ROCK;
    const isSnow = world.elevation[cell] >= 7;
    const snowN = rockN && world.elevation[cell - GRID_W] >= 7;
    const snowS = rockS && world.elevation[cell + GRID_W] >= 7;
    const snowW = rockW && world.elevation[cell - 1] >= 7;
    const snowE = rockE && world.elevation[cell + 1] >= 7;
    const hasOre = world.resourceType[cell] === ResourceType.ORE && world.resourceAmt[cell] > 0;

    // Deterministic gentle crag contour across connected ridge tiles (no isolated spikes!)
    const hash = ((tx * 7 + ty * 13) ^ (tx >> 1)) & 3;
    const baseRise = rockN ? 0 : isSnow ? 5 : 4;

    const put = (dx: number, dy: number, col: number): void => {
      if (dx >= 0 && dx < SCREEN_W && dy >= 0 && dy < SCREEN_H) {
        buf[dy * SCREEN_W + dx] = col;
      }
    };

    for (let x = 0; x < 8; x++) {
      // Smoothly bevel only exposed outer corners of the massif; keep connected neighbors 100% seamless
      let colRise = baseRise;
      if (!rockN) {
        if (!rockW && x === 0) colRise -= 3;
        else if (!rockW && x === 1) colRise -= 1;
        if (!rockE && x === 7) colRise -= 3;
        else if (!rockE && x === 6) colRise -= 1;
        if (x >= 2 && x <= 5 && ((x + hash) & 3) === 0) colRise += 1;
      }

      const yTop = py0 - colRise;
      const yBot = py0 + 7;

      for (let y = yTop; y <= yBot; y++) {
        const relY = y - py0;
        let col = 17; // Slate granite body

        if (!rockN && y === yTop) {
          col = 0; // Crisp dark skyline silhouette along northern ridge crest
        } else if (!rockW && x === 0) {
          col = 0; // Crisp western massif outline
        } else if (!rockE && x === 7) {
          col = 0; // Crisp eastern massif outline
        } else if (!rockS && relY === 7) {
          col = 0; // Crisp base of sheer southern cliff wall
        } else if (!rockS && relY >= 3) {
          // Towering sheer striated southern cliff escarpment (5px steep vertical wall!)
          if (relY === 3) {
            col = 18; // Sharp sunlit cliff brow overhang
          } else if (relY === 4) {
            col = ((tx * 3 + x) & 1) === 0 ? 17 : 19;
          } else if (relY === 5) {
            col = ((tx + x) & 2) === 0 ? 19 : 17;
          } else {
            col = ((tx + x) & 1) === 0 ? 19 : 0; // Deep sheer base shadow
          }
        } else if (isSnow) {
          // Sculpted faceted alpine peak spine (NW snow cap + exposed dark rocky ridges & SE cliff shadows — NEVER flat white!)
          const gx = tx * 8 + x;
          const gy = ty * 8 + relY;
          const ridgeWave = ((gx - gy + ((tx * 3 + ty) & 3)) & 7);
          if (!snowS && relY >= 5) {
            // Steep rocky shoulder dropping from snow peak into granite cliff
            col = relY === 5 ? 18 : relY === 6 ? 19 : 17;
          } else if (!snowE && x >= 5) {
            // Shadowed icy-slate eastern ridge face
            col = x === 7 ? 19 : 17;
          } else if (!snowN && relY <= 1) {
            col = relY === 0 ? 31 : 20;
          } else if (!snowW && x <= 2) {
            col = x === 0 ? 20 : 31;
          } else if (ridgeWave === 0 || ridgeWave === 1) {
            col = 31; // Bright sunlit snow crest rib
          } else if (ridgeWave === 2 || ridgeWave === 3) {
            col = 20; // Cool alpine snow midtone
          } else if (ridgeWave === 4) {
            col = 18; // Exposed pale granite ridge line
          } else if (ridgeWave === 5 || ridgeWave === 6) {
            col = 17; // Shadowed slate facet
          } else {
            col = 19; // Deep crevasse shadow rib
          }
        } else {
          // Steep faceted granite massif (sun from NW -> bright crest/west, dark terraced strata & east shadow)
          const gx = tx * 8 + x;
          const gy = ty * 8 + relY;
          const diag = (gx + gy * 2) & 7;
          const stepLedge = (gy + ((tx * 5 + (gx >> 2)) & 3)) & 7;
          if (!rockN && y === yTop + 1) {
            col = 18; // Sunlit ridge rim
          } else if (!rockW && x <= 2) {
            col = x === 1 ? 18 : 17; // Sunlit western escarpment
          } else if (!rockE && x >= 5) {
            col = x === 6 ? 19 : 17; // Steep shadowed eastern wall
          } else if (rockN && snowN && relY <= 1) {
            // Snow-to-rock scree rim beneath an alpine snow spine
            col = ((x + tx) & 1) === 0 ? 20 : 18;
          } else if (stepLedge === 0) {
            col = 18; // Sunlit horizontal rock terrace lip
          } else if (stepLedge === 1) {
            col = 19; // Sharp under-ledge cliff shadow (creates continuous 2.5D terraced steepness!)
          } else if (diag === 0) {
            col = 18; // Diagonal sunlit granite facet
          } else if (diag === 4 || diag === 5) {
            col = 19; // Diagonal cliff shadow seam
          } else {
            col = 17; // Slate granite body
          }
        }

        put(px0 + x, y, col);
      }

      // 2px steep ground cast shadow south of sheer cliff walls so mountain ranges loom tall!
      if (!rockS) {
        const s1 = py0 + 8;
        const s2 = py0 + 9;
        if (s1 >= 0 && s1 < SCREEN_H && px0 + x >= 0 && px0 + x < SCREEN_W) {
          buf[s1 * SCREEN_W + px0 + x] = ((x + tx) & 1) === 0 ? 0 : 19;
        }
        if (s2 >= 0 && s2 < SCREEN_H && px0 + x >= 0 && px0 + x < SCREEN_W && ((x + tx) & 1) === 0) {
          buf[s2 * SCREEN_W + px0 + x] = 19;
        }
      }
    }

    // Embedded gleaming mineral ore veins directly inside the sheer cliff face!
    if (hasOre) {
      const oy = !rockS ? py0 + 4 : py0 + 2;
      put(px0 + 2, oy, 22);
      put(px0 + 3, oy, 23);
      put(px0 + 3, oy + 1, 22);
      put(px0 + 5, oy + 1, 23);
      put(px0 + 4, oy + 2, 22);
    }
  }

  private drawSingleNpcLocal(
    world: SimWorld,
    id: number,
    viewMode: ViewMode,
    camPxX: number,
    camPxY: number
  ): void {
    const sx = (world.npcX[id] >> 1) - camPxX;
    const sy = (world.npcY[id] >> 1) - camPxY + 2;
    const tribe = world.npcTribe[id];
    const role = world.npcRole[id] as NpcRole;
    const facingLeft = world.npcFacing[id] === 1;
    const walkFrame = (world.npcAnim[id] >> 3) & 1;

    const isChild = world.npcAge[id] < SIM_RULES.npcChildAgeTicks;

    let sprite: Sprite25D;
    let toolIdx = 7;
    if (isChild) {
      sprite = walkFrame === 0 ? SPRITES_25D.npcChild0 : SPRITES_25D.npcChild1;
      toolIdx = 7;
    } else if (role === NpcRole.BUILDER) {
      sprite = walkFrame === 0 ? SPRITES_25D.npcBuilder0 : SPRITES_25D.npcBuilder1;
      toolIdx = 18;
    } else if (role === NpcRole.EXPLORER) {
      sprite = walkFrame === 0 ? SPRITES_25D.npcExplorer0 : SPRITES_25D.npcExplorer1;
      toolIdx = 20;
    } else if (role === NpcRole.GUARD) {
      sprite = walkFrame === 0 ? SPRITES_25D.npcGuard0 : SPRITES_25D.npcGuard1;
      toolIdx = 31;
    } else {
      sprite = walkFrame === 0 ? SPRITES_25D.npcGatherer0 : SPRITES_25D.npcGatherer1;
      toolIdx = 18;
    }

    const isFlash = world.npcFlash[id] > 0;
    if (isFlash) {
      this.blitSprite25D(sprite, sx, sy, 0, 31, facingLeft, true);
    } else {
      this.blitSprite25D(sprite, sx, sy, tribe, toolIdx, facingLeft, false);
    }

    // Elected Monarch Golden Pixel Crown (visible right above the King's head!)
    const isKing = world.tribeKingId[tribe] === id;
    if (isKing) {
      const cy = sy - sprite.anchorY - 1;
      if (cy >= 1 && cy < SCREEN_H) {
        if (sx - 1 >= 0 && sx - 1 < SCREEN_W) this.indexBuf[cy * SCREEN_W + sx - 1] = 22;
        if (sx >= 0 && sx < SCREEN_W) {
          this.indexBuf[cy * SCREEN_W + sx] = 22;
          this.indexBuf[(cy - 1) * SCREEN_W + sx] = (world.tick & 8) === 0 ? 31 : 22;
        }
        if (sx + 1 >= 0 && sx + 1 < SCREEN_W) this.indexBuf[cy * SCREEN_W + sx + 1] = 22;
      }
    }

    // Crisp 1px overhead status indicator (combat/raid, celebration, illness, resting, hunger, cargo)
    const state = world.npcState[id] as NpcState;
    if (
      !isKing &&
      (viewMode !== ViewMode.PHEROMONE_HEAT ||
        state === NpcState.COMBAT ||
        state === NpcState.RAID)
    ) {
      let dotIdx = -1;
      if (state === NpcState.COMBAT || state === NpcState.RAID) {
        dotIdx = (world.tick & 4) === 0 ? 31 : 26;
      } else if (state === NpcState.WORSHIP) {
        dotIdx = (world.tick & 4) === 0 ? 22 : 14;
      } else if (state === NpcState.EXPLOIT) {
        dotIdx = (world.tick & 4) === 0 ? 24 : 22;
      } else if (state === NpcState.CELEBRATE) {
        dotIdx = (world.tick & 4) === 0 ? 22 : 31;
      } else if (world.npcSick[id] > 0) {
        dotIdx = (world.tick & 8) === 0 ? 30 : 14;
      } else if (state === NpcState.REST) {
        dotIdx = 29;
      } else if (world.npcHunger[id] >= SIM_RULES.hungryThreshold) {
        dotIdx = (world.tick & 8) === 0 ? 26 : 22;
      } else if (world.npcWood[id] >= 3) {
        dotIdx = 7;
      } else if (world.npcFood[id] > 0) {
        dotIdx = 24;
      }

      if (dotIdx !== -1) {
        const dx = sx;
        const dy = sy - sprite.anchorY - 1;
        if (dx >= 0 && dx < SCREEN_W && dy >= 0 && dy < SCREEN_H) {
          this.indexBuf[dy * SCREEN_W + dx] = dotIdx;
        }
      }
    }
  }

  private drawFishLocal(world: SimWorld, camPxX: number, camPxY: number): void {
    const fFrame = (world.tick >> 4) & 1;
    for (let aid = 0; aid < MAX_ANIMALS; aid++) {
      if (world.animAlive[aid] === 0 || world.animSpecies[aid] !== AnimalSpecies.FISH) continue;
      const sx = (world.animX[aid] >> 1) - camPxX;
      const sy = (world.animY[aid] >> 1) - camPxY;
      if (sx < -6 || sx >= SCREEN_W + 6 || sy < -6 || sy >= SCREEN_H + 6) continue;
      const sprite = fFrame === 0 ? SPRITES_25D.fish0 : SPRITES_25D.fish1;
      this.blitSprite25D(sprite, sx, sy, 0, 0, world.animFacing[aid] === 1, false);
    }
  }

  private drawParticlesLocal(world: SimWorld, camPxX: number, camPxY: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (world.partLife[i] === 0) continue;
      const x = world.partX[i] - camPxX;
      const y = world.partY[i] - camPxY;
      if (x >= 0 && x < SCREEN_W && y >= 0 && y < SCREEN_H) {
        this.indexBuf[y * SCREEN_W + x] = world.partColor[i];
      }
    }
  }

  // =========================================================================
  // MODE B: Global 4x4 Macro Overview (entire 160x90 world -> 640x360)
  // =========================================================================
  private renderGlobal4x4(
    world: SimWorld,
    viewMode: ViewMode,
    camX: number,
    camY: number,
    hoverTile: { tx: number; ty: number } | null,
    focusTile: { tx: number; ty: number } | null
  ): void {
    const buf = this.indexBuf;
    const waterFrame = (world.tick >> 4) & 1;
    const fireFrame = (world.tick >> 3) & 1;

    for (let ty = 0; ty < GRID_H; ty++) {
      const py0 = ty * 4;
      const rowOff = ty * GRID_W;
      for (let tx = 0; tx < GRID_W; tx++) {
        const px0 = tx * 4;
        const cell = rowOff + tx;
        const t = world.terrain[cell] as Terrain;

        let c0 = 10;
        let c1 = 10;

        if (viewMode === ViewMode.PHEROMONE_HEAT) {
          const pIdx = tileToPherIdx(tx, ty);
          const food = world.pherFood[pIdx];
          const danger = world.pherDanger[pIdx];
          let home = 0;
          for (let tr = 0; tr < MAX_TRIBES; tr++) {
            const v = world.pherHome[tr * PHER_CELLS + pIdx];
            if (v > home) home = v;
          }
          c0 = t <= Terrain.SHALLOW_WATER ? 1 : t === Terrain.ROCK ? 19 : 0;
          if (danger >= 20) c0 = danger >= 120 ? 31 : danger >= 60 ? 26 : 24;
          else if (food >= 16) c0 = food >= 110 ? 22 : food >= 55 ? 14 : 10;
          else if (home >= 18) c0 = home >= 120 ? 29 : home >= 60 ? 27 : 28;
          c1 = c0;
        } else {
          switch (t) {
            case Terrain.DEEP_WATER:
              c0 = 1;
              c1 = ((tx + ty + waterFrame) & 3) === 0 ? 2 : 1;
              break;
            case Terrain.SHALLOW_WATER:
              c0 = 3;
              c1 = ((tx + waterFrame) & 3) === 0 ? 4 : 3;
              break;
            case Terrain.SAND:
              c0 = 5;
              c1 = (world.decorVariant[cell] & 1) === 0 ? 5 : 6;
              break;
            case Terrain.FERTILE:
              c0 = 15;
              c1 = 16;
              break;
            case Terrain.ROCK:
              c0 = 17;
              c1 = 18;
              break;
            case Terrain.GRASS:
            default: {
              const elev = world.elevation[cell];
              if (elev >= 5) {
                c0 = 11;
                c1 = 14;
              } else if (elev === 4) {
                c0 = 11;
                c1 = 10;
              } else {
                c0 = 10;
                c1 = world.decorVariant[cell] === 1 ? 11 : 10;
              }
              break;
            }
          }
        }

        for (let y = 0; y < 4; y++) {
          const r = (py0 + y) * SCREEN_W + px0;
          const useAlt = y === 1 && c1 !== c0;
          buf[r] = c0;
          buf[r + 1] = useAlt ? c1 : c0;
          buf[r + 2] = c0;
          buf[r + 3] = c0;
        }

        if (viewMode !== ViewMode.PHEROMONE_HEAT) {
          const elev = world.elevation[cell];
          if (t === Terrain.ROCK) {
            const rockN = ty > 0 && world.terrain[cell - GRID_W] === Terrain.ROCK;
            const rockS = ty < GRID_H - 1 && world.terrain[cell + GRID_W] === Terrain.ROCK;
            const rockW = tx > 0 && world.terrain[cell - 1] === Terrain.ROCK;
            const rockE = tx < GRID_W - 1 && world.terrain[cell + 1] === Terrain.ROCK;
            if (elev >= 7) {
              // Faceted alpine snow peak spine (sunlit NW snow, shadowed SE granite ridge — crisp & sculpted!)
              this.fillRectIdx(px0, py0, 4, 4, 20);
              this.fillRectIdx(px0, py0, 2, 2, 31);
              this.fillRectIdx(px0 + 2, py0 + 2, 2, 2, 18);
              buf[(py0 + 3) * SCREEN_W + px0 + 3] = 17;
              if (!rockE || world.elevation[cell + 1] < 7) this.fillRectIdx(px0 + 3, py0, 1, 4, 17);
              if (!rockS || world.elevation[cell + GRID_W] < 7) this.fillRectIdx(px0, py0 + 3, 4, 1, 19);
            } else {
              // Seamless merged steep slate massif with craggy strata & NW/SE relief
              this.fillRectIdx(px0, py0, 4, 4, 17);
              if (((tx + ty) & 1) === 0) {
                buf[(py0 + 1) * SCREEN_W + px0 + 1] = 18;
                buf[(py0 + 2) * SCREEN_W + px0 + 2] = 19;
              } else {
                buf[(py0 + 1) * SCREEN_W + px0 + 2] = 19;
              }
              if (!rockN) this.fillRectIdx(px0, py0, 4, 1, 18);
              if (!rockW) this.fillRectIdx(px0, py0, 1, 4, 18);
              if (!rockE) this.fillRectIdx(px0 + 3, py0, 1, 4, 19);
            }
            if (!rockS) {
              // Sheer southern cliff face + cast shadow line!
              this.fillRectIdx(px0, py0 + 2, 4, 1, 19);
              this.fillRectIdx(px0, py0 + 3, 4, 1, 0);
            }
          } else if (t >= Terrain.SAND && ty < GRID_H - 1 && world.terrain[cell + GRID_W] <= Terrain.SHALLOW_WATER) {
            const lip = t === Terrain.SAND ? 6 : 9;
            this.fillRectIdx(px0, py0 + 3, 4, 1, lip);
          } else if (elev >= 4 && ty < GRID_H - 1 && world.elevation[cell + GRID_W] < elev) {
            // Crisp 1px south-facing 2.5D terrace escarpment in Global 4x4 view!
            this.fillRectIdx(px0, py0 + 3, 4, 1, elev >= 5 ? 19 : 9);
            if (ty > 0 && world.elevation[cell - GRID_W] < elev) {
              this.fillRectIdx(px0, py0, 4, 1, 14);
            }
          } else if (elev >= 4 && ty > 0 && world.elevation[cell - GRID_W] < elev) {
            this.fillRectIdx(px0, py0, 4, 1, 14);
          }
        }

        const terr = world.territory[cell];
        if (viewMode === ViewMode.TERRITORY && terr >= 1 && terr <= MAX_TRIBES) {
          const [pCol, sCol, hCol] = TRIBE_COLORS[terr] ?? TRIBE_COLORS[0];
          const dense = world.territoryStr[cell] >= 130;
          for (let y = 0; y < 4; y++) {
            const r = (py0 + y) * SCREEN_W + px0;
            for (let x = 0; x < 4; x++) {
              if (((x + y) & 1) === 0) buf[r + x] = dense ? pCol : sCol;
            }
          }
          if (ty === 0 || world.territory[cell - GRID_W] !== terr) this.fillRectIdx(px0, py0, 4, 1, hCol);
          if (ty === GRID_H - 1 || world.territory[cell + GRID_W] !== terr) this.fillRectIdx(px0, py0 + 3, 4, 1, pCol);
          if (tx === 0 || world.territory[cell - 1] !== terr) this.fillRectIdx(px0, py0, 1, 4, hCol);
          if (tx === GRID_W - 1 || world.territory[cell + 1] !== terr) this.fillRectIdx(px0 + 3, py0, 1, 4, pCol);
        }

        if (viewMode === ViewMode.LOCAL_WEATHER) {
          const wz = world.weatherGrid[tileToWeatherIdx(tx, ty)] as WeatherType;
          let wCol = -1;
          if (wz === WeatherType.RAIN) wCol = 4;
          else if (wz === WeatherType.STORM) wCol = 29;
          else if (wz === WeatherType.BREEZE) wCol = 14;
          else if (wz === WeatherType.DROUGHT) wCol = 26;
          if (wCol !== -1) {
            for (let y = 0; y < 4; y++) {
              const r = (py0 + y) * SCREEN_W + px0;
              for (let x = 0; x < 4; x++) {
                if (((x + y) & 1) === 0) buf[r + x] = wCol;
              }
            }
          }
          if (tx > 0 && tx % 20 === 0 && (ty & 1) === 0) {
            buf[py0 * SCREEN_W + px0] = 20;
            buf[(py0 + 2) * SCREEN_W + px0] = 20;
          }
          if (ty > 0 && ty % 18 === 0 && (tx & 1) === 0) {
            buf[py0 * SCREEN_W + px0] = 20;
            buf[py0 * SCREEN_W + px0 + 2] = 20;
          }
        }

        // Proportionate 4x4 macro landmarks
        const b = world.building[cell] as BuildingType;
        const own = world.owner[cell];
        const rt = world.resourceType[cell] as ResourceType;
        const amt = world.resourceAmt[cell];

        if (b !== BuildingType.NONE) {
          const [pCol, sCol, hCol] = TRIBE_COLORS[own] ?? TRIBE_COLORS[0];
          if (b === BuildingType.ROAD) {
            if (viewMode !== ViewMode.PHEROMONE_HEAT) {
              this.fillRectIdx(px0 + 1, py0 + 1, 2, 2, 7);
            }
          } else if (b === BuildingType.BRIDGE || b === BuildingType.DOCK) {
            this.fillRectIdx(px0, py0 + 1, 4, 2, 8);
            buf[(py0 + 1) * SCREEN_W + px0 + 1] = pCol;
          } else if (b === BuildingType.FARM) {
            const fc = world.farmGrowth[cell] >= 10 ? 22 : world.farmGrowth[cell] >= 5 ? 14 : 16;
            this.fillRectIdx(px0, py0, 4, 4, 16);
            this.fillRectIdx(px0 + 1, py0 + 1, 2, 2, fc);
          } else if (b === BuildingType.TOTEM) {
            this.fillRectIdx(px0, py0 - 1, 4, 5, 0);
            this.fillRectIdx(px0, py0 - 1, 4, 3, pCol);
            buf[(py0 + 1) * SCREEN_W + px0 + 1] = fireFrame === 0 ? 22 : 31;
            buf[(py0 + 1) * SCREEN_W + px0 + 2] = 26;
          } else if (b === BuildingType.HALL) {
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 5, 0);
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 2, pCol);
            this.fillRectIdx(px0, py0 + 1, 4, 2, 18);
            buf[py0 * SCREEN_W + px0 + 1] = hCol;
          } else if (b === BuildingType.MOAT) {
            this.fillRectIdx(px0, py0, 4, 4, ((tx + ty + waterFrame) & 1) === 0 ? 2 : 3);
            buf[py0 * SCREEN_W + px0] = 17;
          } else if (b === BuildingType.CASTLE) {
            this.fillRectIdx(px0 - 2, py0 - 3, 8, 7, 0);
            this.fillRectIdx(px0 - 2, py0 - 3, 2, 2, pCol);
            this.fillRectIdx(px0 + 4, py0 - 3, 2, 2, pCol);
            this.fillRectIdx(px0 - 1, py0 - 2, 6, 5, 18);
            this.fillRectIdx(px0 + 1, py0 - 2, 2, 2, hCol);
            if (py0 + 2 < SCREEN_H) buf[(py0 + 2) * SCREEN_W + px0 + 1] = 22;
          } else if (b === BuildingType.ARENA) {
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 5, 18);
            this.fillRectIdx(px0, py0, 4, 3, 14);
            buf[(py0 + 1) * SCREEN_W + px0 + 1] = 31;
            buf[(py0 + 1) * SCREEN_W + px0 + 2] = pCol;
          } else if (b === BuildingType.THEATER) {
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 5, 0);
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 2, 30);
            this.fillRectIdx(px0, py0 + 1, 4, 2, 22);
            buf[py0 * SCREEN_W + px0 + 1] = 31;
          } else if (b === BuildingType.HOSPITAL) {
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 5, 0);
            this.fillRectIdx(px0, py0, 4, 3, 31);
            buf[(py0 + 1) * SCREEN_W + px0 + 1] = 24;
            buf[(py0 + 1) * SCREEN_W + px0 + 2] = 24;
          } else if (b === BuildingType.LIBRARY) {
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 5, 0);
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 2, 27);
            this.fillRectIdx(px0, py0 + 1, 4, 2, 20);
            buf[py0 * SCREEN_W + px0 + 1] = 22;
          } else if (b === BuildingType.COLOSSEUM) {
            this.fillRectIdx(px0 - 2, py0 - 2, 8, 6, 0);
            this.fillRectIdx(px0 - 1, py0 - 1, 6, 4, 5);
            this.fillRectIdx(px0, py0, 4, 2, 22);
            buf[py0 * SCREEN_W + px0 + 1] = pCol;
          } else if (b === BuildingType.SHRINE) {
            this.fillRectIdx(px0, py0 - 1, 4, 5, 0);
            this.fillRectIdx(px0 + 1, py0, 2, 3, 18);
            buf[py0 * SCREEN_W + px0 + 1] = ((world.tick >> 4) & 1) === 0 ? 22 : 14;
            buf[(py0 + 2) * SCREEN_W + px0 + 2] = pCol;
          } else if (b === BuildingType.HOUSE) {
            this.fillRectIdx(px0, py0, 4, 4, 0);
            this.fillRectIdx(px0, py0, 4, 2, pCol);
            this.fillRectIdx(px0 + 1, py0 + 2, 2, 1, 8);
          } else if (b === BuildingType.TOWER) {
            this.fillRectIdx(px0 + 1, py0 - 1, 2, 5, 17);
            this.fillRectIdx(px0, py0 - 1, 4, 1, pCol);
          } else if (b === BuildingType.PALISADE) {
            this.fillRectIdx(px0, py0 + 1, 4, 2, 7);
            buf[(py0 + 1) * SCREEN_W + px0 + 1] = sCol;
          }
        } else if (viewMode !== ViewMode.PHEROMONE_HEAT) {
          if (rt === ResourceType.WORLD_TREE) {
            // Growing 5-stage Sacred World Tree landmark in Global 4x4 overview!
            const st = world.worldTreeStage;
            const pulseC =
              world.worldTreeWrath >= 45
                ? ((world.tick >> 3) & 1) === 0
                  ? 24
                  : 22
                : ((world.tick >> 4) & 1) === 0
                  ? 22
                  : 31;
            const halfW = 2 + st; // 2..6 -> width 4..12 px
            const hCanopy = 3 + st; // 3..7 px tall
            this.fillRectIdx(px0 + 2 - halfW, py0 + 1 - hCanopy, halfW * 2, hCanopy, 13);
            this.fillRectIdx(px0 + 3 - halfW, py0 + 2 - hCanopy, Math.max(2, halfW * 2 - 2), Math.max(2, hCanopy - 2), 14);
            this.fillRectIdx(px0 + 1, py0 - (st >> 1), 2, 2, pulseC);
            this.fillRectIdx(px0 + 1, py0 + 1, 2, 2 + (st >= 3 ? 1 : 0), 9);
          } else if (rt === ResourceType.TREE && amt > 0) {
            const sp = world.treeSpecies[cell] as TreeSpecies;
            const stage = world.getTreeStageAt(cell);
            let crownC = 12;
            let hiC = 14;
            if (stage === TreeStage.SHEDDING) {
              crownC = 8;
              hiC = 7;
            } else if (sp === TreeSpecies.MAPLE) {
              crownC = 26;
              hiC = 22;
            } else if (sp === TreeSpecies.BLOSSOM) {
              crownC = 30;
              hiC = 31;
            } else if (sp === TreeSpecies.PINE) {
              crownC = 13;
              hiC = 12;
            }
            const h = stage === TreeStage.ANCIENT ? 5 : stage === TreeStage.SAPLING ? 2 : 4;
            const w = stage === TreeStage.ANCIENT ? 4 : 2;
            const ox = stage === TreeStage.ANCIENT ? 0 : 1;
            this.fillRectIdx(px0 + ox, py0 + 3 - h, w, h, crownC);
            if (py0 + 3 - h >= 0) buf[(py0 + 3 - h) * SCREEN_W + px0 + 1] = hiC;
            buf[(py0 + 3) * SCREEN_W + px0 + 1] = 9;
          } else if (rt === ResourceType.BERRY && amt > 0) {
            this.fillRectIdx(px0 + 1, py0 + 1, 2, 2, 13);
            buf[(py0 + 1) * SCREEN_W + px0 + 1] = 24;
          } else if (rt === ResourceType.ORE && amt > 0) {
            this.fillRectIdx(px0 + 1, py0 + 1, 2, 2, 23);
            buf[(py0 + 1) * SCREEN_W + px0 + 1] = 18;
          }
        }

        if (world.tileFire[cell] > 0) {
          const flameC = ((world.tick >> 2) + tx + ty) & 1 ? 22 : 26;
          this.fillRectIdx(px0 + 1, py0, 2, 3, flameC);
          buf[(py0 + 2) * SCREEN_W + px0 + 1] = 24;
        }
      }
    }

    // Global 4x4 entities: Boats (5x4), NPCs (2x2), Wildlife (1x1)
    for (let bid = 0; bid < MAX_BOATS; bid++) {
      if (world.boatAlive[bid] === 0) continue;
      const sx = world.boatX[bid] >> 2;
      const sy = world.boatY[bid] >> 2;
      const [pCol] = TRIBE_COLORS[world.boatTribe[bid]] ?? TRIBE_COLORS[0];
      this.fillRectIdx(sx - 2, sy, 5, 1, 8);
      this.fillRectIdx(sx - 1, sy - 2, 3, 2, 31);
      if (sx >= 0 && sx < SCREEN_W && sy - 1 >= 0 && sy - 1 < SCREEN_H) {
        buf[(sy - 1) * SCREEN_W + sx] = pCol;
      }
    }

    for (let aid = 0; aid < MAX_ANIMALS; aid++) {
      if (world.animAlive[aid] === 0) continue;
      const sp = world.animSpecies[aid] as AnimalSpecies;
      if (sp === AnimalSpecies.FISH) continue;
      const sx = world.animX[aid] >> 2;
      const sy = world.animY[aid] >> 2;
      if (sx >= 0 && sx < SCREEN_W && sy >= 0 && sy < SCREEN_H) {
        buf[sy * SCREEN_W + sx] = sp === AnimalSpecies.DEER ? 21 : sp === AnimalSpecies.WOLF ? 18 : 22;
      }
    }

    for (let id = 0; id < MAX_NPCS; id++) {
      if (world.npcAlive[id] === 0) continue;
      const sx = world.npcX[id] >> 2;
      const sy = world.npcY[id] >> 2;
      const [pCol, , hCol] = TRIBE_COLORS[world.npcTribe[id]] ?? TRIBE_COLORS[0];
      if (sx >= 0 && sx + 1 < SCREEN_W && sy >= 0 && sy + 1 < SCREEN_H) {
        const st = world.npcState[id] as NpcState;
        const headCol =
          st === NpcState.COMBAT || st === NpcState.RAID
            ? 31
            : world.npcSick[id] > 0
              ? 30
              : hCol;
        buf[sy * SCREEN_W + sx] = headCol;
        buf[sy * SCREEN_W + sx + 1] = pCol;
        buf[(sy + 1) * SCREEN_W + sx] = pCol;
        buf[(sy + 1) * SCREEN_W + sx + 1] = 0;
      }
    }

    if (world.locustActive) {
      this.drawLocustSwarmGlobal(world);
    }

    if (viewMode !== ViewMode.PHEROMONE_HEAT) {
      this.drawGlobalWeatherParticles(world);
    }

    const fx0 = camX * 4;
    const fy0 = camY * 4;
    const fw = VIEW_TILES_W * 4;
    const fh = VIEW_TILES_H * 4;
    this.drawDashedRect(fx0, fy0, fw, fh, 20, 0);

    if (focusTile && focusTile.tx >= 0 && focusTile.tx < GRID_W && focusTile.ty >= 0 && focusTile.ty < GRID_H) {
      this.drawRectOutline(focusTile.tx * 4 - 1, focusTile.ty * 4 - 1, 6, 6, 22);
    }
    if (hoverTile && hoverTile.tx >= 0 && hoverTile.tx < GRID_W && hoverTile.ty >= 0 && hoverTile.ty < GRID_H) {
      this.drawRectOutline(hoverTile.tx * 4, hoverTile.ty * 4, 4, 4, 31);
    }
  }

  // =========================================================================
  // Terrain & Overlay Helpers
  // =========================================================================
  private drawTerrainCell8x8(
    world: SimWorld,
    cell: number,
    tx: number,
    ty: number,
    px0: number,
    py0: number,
    waterFrame: number
  ): void {
    const t = world.terrain[cell] as Terrain;
    const v = world.decorVariant[cell];
    let tile: Uint8Array;

    switch (t) {
      case Terrain.DEEP_WATER:
        tile = ((waterFrame + ((tx + ty) & 1)) & 1) === 0 ? TILES_8X8.deepWater0 : TILES_8X8.deepWater1;
        break;
      case Terrain.SHALLOW_WATER:
        tile = ((waterFrame + (tx & 1)) & 1) === 0 ? TILES_8X8.shallowWater0 : TILES_8X8.shallowWater1;
        break;
      case Terrain.SAND:
        tile = (v & 1) === 0 ? TILES_8X8.sand0 : TILES_8X8.sand1;
        break;
      case Terrain.FERTILE:
        tile = (v & 1) === 0 ? TILES_8X8.fertile0 : TILES_8X8.fertile1;
        break;
      case Terrain.ROCK:
        tile = TILES_8X8.rockGround;
        break;
      case Terrain.GRASS:
      default:
        if (v === 0) tile = TILES_8X8.grassPlain;
        else if (v === 1) tile = TILES_8X8.grassTuft;
        else if (v === 2) tile = TILES_8X8.grassFlowerCream;
        else tile = TILES_8X8.grassFlowerWild;
        break;
    }

    this.blitOpaqueTile(tile, px0, py0);

    const elev = world.elevation[cell];
    const buf = this.indexBuf;

    // Subtle sunlit upland/highland turf shading so raised plateaus read instantly vs lowlands
    if (t === Terrain.GRASS && elev >= 4) {
      const hiCol = elev >= 5 ? 14 : 11;
      for (let y = 0; y < 8; y++) {
        const row = (py0 + y) * SCREEN_W + px0;
        for (let x = 0; x < 8; x++) {
          if (buf[row + x] === 10 && (((x + y + (elev === 5 ? 0 : 1)) & (elev >= 5 ? 1 : 3)) === 0)) {
            buf[row + x] = hiCol;
          }
        }
      }
    }

    // 2.5D Terraced Cliff Escarpments & Sunlit Ridge Rims (pure 32-color pixel relief; ROCK uses merged massif pass!)
    if (elev >= 4 && t >= Terrain.SAND && t !== Terrain.ROCK) {
      const dropSouth = ty < GRID_H - 1 && world.elevation[cell + GRID_W] < elev;
      const dropNorth = ty > 0 && world.elevation[cell - GRID_W] < elev;
      const dropWest = tx > 0 && world.elevation[cell - 1] < elev;
      const dropEast = tx < GRID_W - 1 && world.elevation[cell + 1] < elev;

      if (dropNorth) {
        this.fillRectIdx(px0, py0, 8, 1, 14);
      }
      if (dropWest) {
        this.fillRectIdx(px0, py0, 1, 8, 14);
      }
      if (dropEast) {
        this.fillRectIdx(px0 + 7, py0, 1, 8, 12);
      }
      if (dropSouth) {
        if (elev >= 5) {
          // 3px steep rocky-earth highland cliff wall
          this.fillRectIdx(px0, py0 + 4, 8, 1, 12);
          for (let x = 0; x < 8; x++) {
            buf[(py0 + 5) * SCREEN_W + px0 + x] = ((tx + x) & 1) === 0 ? 17 : 8;
            buf[(py0 + 6) * SCREEN_W + px0 + x] = ((tx + x) & 2) === 0 ? 19 : 9;
            buf[(py0 + 7) * SCREEN_W + px0 + x] = 0;
          }
        } else {
          // 2px warm earthen upland terrace ledge
          this.fillRectIdx(px0, py0 + 5, 8, 1, 12);
          for (let x = 0; x < 8; x++) {
            buf[(py0 + 6) * SCREEN_W + px0 + x] = ((tx + x) & 1) === 0 ? 8 : 7;
            buf[(py0 + 7) * SCREEN_W + px0 + x] = 9;
          }
        }
      }
    } else if (t >= Terrain.SAND && ty > 0 && world.elevation[cell - GRID_W] >= 4) {
      // 1px cast shadow at the southern foot of a cliff terrace
      const shadowCol = t === Terrain.SAND ? 6 : t === Terrain.FERTILE ? 16 : 12;
      this.fillRectIdx(px0, py0, 8, 1, shadowCol);
    }

    // 2.5D island shelf edge on southern shoreline
    if (t >= Terrain.SAND && ty < GRID_H - 1 && world.terrain[cell + GRID_W] <= Terrain.SHALLOW_WATER) {
      this.fillRectIdx(px0, py0 + 6, 8, 1, t === Terrain.SAND ? 6 : 8);
      this.fillRectIdx(px0, py0 + 7, 8, 1, 9);
    }

    // 1px animated shoreline foam on shallow water bordering land
    if (t === Terrain.SHALLOW_WATER) {
      const foamIdx = ((waterFrame + ((tx + ty) & 1)) & 1) === 0 ? 4 : 31;
      if (ty > 0 && world.terrain[cell - GRID_W] >= Terrain.SAND) {
        this.fillRectIdx(px0, py0, 8, 1, foamIdx === 31 ? 4 : foamIdx);
      }
      if (ty < GRID_H - 1 && world.terrain[cell + GRID_W] >= Terrain.SAND) {
        this.fillRectIdx(px0, py0 + 7, 8, 1, 4);
      }
      if (tx > 0 && world.terrain[cell - 1] >= Terrain.SAND) {
        this.fillRectIdx(px0, py0, 1, 8, 4);
      }
      if (tx < GRID_W - 1 && world.terrain[cell + 1] >= Terrain.SAND) {
        this.fillRectIdx(px0 + 7, py0, 1, 8, 4);
      }
    }
  }

  private applyTerritoryOverlay8x8(
    world: SimWorld,
    cell: number,
    tx: number,
    ty: number,
    px0: number,
    py0: number
  ): void {
    const terr = world.territory[cell];
    if (terr < 1 || terr > MAX_TRIBES) return;

    const [pCol, sCol, hCol] = TRIBE_COLORS[terr] ?? TRIBE_COLORS[0];
    const str = world.territoryStr[cell];
    const dense = str >= 140;

    for (let y = 0; y < 8; y++) {
      const rowOff = (py0 + y) * SCREEN_W + px0;
      for (let x = 0; x < 8; x++) {
        const hit = dense ? ((x + y) & 1) === 0 : (x & 1) === 0 && (y & 1) === 0;
        if (hit) {
          this.indexBuf[rowOff + x] = dense ? pCol : sCol;
        }
      }
    }

    if (ty === 0 || world.territory[cell - GRID_W] !== terr) {
      this.fillRectIdx(px0, py0, 8, 1, hCol);
    }
    if (ty === GRID_H - 1 || world.territory[cell + GRID_W] !== terr) {
      this.fillRectIdx(px0, py0 + 7, 8, 1, pCol);
    }
    if (tx === 0 || world.territory[cell - 1] !== terr) {
      this.fillRectIdx(px0, py0, 1, 8, hCol);
    }
    if (tx === GRID_W - 1 || world.territory[cell + 1] !== terr) {
      this.fillRectIdx(px0 + 7, py0, 1, 8, pCol);
    }
  }

  private applyWeatherZoneOverlay8x8(
    world: SimWorld,
    tx: number,
    ty: number,
    px0: number,
    py0: number
  ): void {
    const zIdx = tileToWeatherIdx(tx, ty);
    const w = world.weatherGrid[zIdx] as WeatherType;

    let tintCol = -1;
    let dense = false;
    if (w === WeatherType.RAIN) {
      tintCol = 4;
      dense = false;
    } else if (w === WeatherType.STORM) {
      tintCol = 29;
      dense = true;
    } else if (w === WeatherType.BREEZE) {
      tintCol = 14;
      dense = false;
    } else if (w === WeatherType.DROUGHT) {
      tintCol = 26;
      dense = true;
    }

    if (tintCol !== -1) {
      for (let y = 0; y < 8; y++) {
        const rowOff = (py0 + y) * SCREEN_W + px0;
        for (let x = 0; x < 8; x++) {
          const hit = dense ? ((x + y) & 1) === 0 : (x & 1) === 0 && (y & 1) === 0;
          if (hit) this.indexBuf[rowOff + x] = tintCol;
        }
      }
    }

    if (tx > 0 && tx % 20 === 0) {
      for (let y = 0; y < 8; y += 2) {
        this.indexBuf[(py0 + y) * SCREEN_W + px0] = 20;
      }
    }
    if (ty > 0 && ty % 18 === 0) {
      for (let x = 0; x < 8; x += 2) {
        this.indexBuf[py0 * SCREEN_W + px0 + x] = 20;
      }
    }
  }

  private drawHeatmapCell8x8(
    world: SimWorld,
    cell: number,
    tx: number,
    ty: number,
    px0: number,
    py0: number
  ): void {
    const t = world.terrain[cell] as Terrain;
    let baseIdx = 0;
    if (t === Terrain.DEEP_WATER) baseIdx = 1;
    else if (t === Terrain.SHALLOW_WATER) baseIdx = 2;
    else if (t === Terrain.ROCK) baseIdx = 19;
    else if (t === Terrain.FERTILE) baseIdx = 9;

    const pIdx = tileToPherIdx(tx, ty);
    const food = world.pherFood[pIdx];
    const danger = world.pherDanger[pIdx];
    let home = 0;
    for (let tr = 0; tr < MAX_TRIBES; tr++) {
      const v = world.pherHome[tr * PHER_CELLS + pIdx];
      if (v > home) home = v;
    }

    let heatIdx = baseIdx;
    let ditherMode = 0;

    if (danger >= 16) {
      if (danger >= 160) heatIdx = 31;
      else if (danger >= 90) heatIdx = 26;
      else if (danger >= 40) heatIdx = 24;
      else {
        heatIdx = 25;
        ditherMode = 1;
      }
    } else if (food >= 14) {
      if (food >= 130) heatIdx = 22;
      else if (food >= 75) heatIdx = 14;
      else if (food >= 35) heatIdx = 10;
      else {
        heatIdx = 12;
        ditherMode = 1;
      }
    } else if (home >= 16) {
      if (home >= 135) heatIdx = 29;
      else if (home >= 75) heatIdx = 27;
      else if (home >= 35) heatIdx = 28;
      else {
        heatIdx = 28;
        ditherMode = 2;
      }
    }

    for (let y = 0; y < 8; y++) {
      const rowOff = (py0 + y) * SCREEN_W + px0;
      for (let x = 0; x < 8; x++) {
        let c = heatIdx;
        if (ditherMode === 1 && ((x + y) & 1) === 1) c = baseIdx;
        else if (ditherMode === 2 && ((x & 1) !== 0 || (y & 1) !== 0)) c = baseIdx;
        this.indexBuf[rowOff + x] = c;
      }
    }

    if ((tx & 7) === 0 && (ty & 7) === 0) {
      this.indexBuf[py0 * SCREEN_W + px0] = 17;
    }
  }

  // =========================================================================
  // Localized Regional Weather Particles (pure integer hash, zero extra RAM)
  // =========================================================================
  private drawLocalWeatherParticles(
    world: SimWorld,
    camX: number,
    camY: number,
    emphasize: boolean
  ): void {
    const t = world.tick;
    const buf = this.indexBuf;
    const sampleCount = emphasize ? 180 : 128;

    for (let i = 0; i < sampleCount; i++) {
      const h1 = ((i * 73 + 19) * 131) & 1023;
      const h2 = ((i * 41 + 97) * 89) & 511;
      const sx = (h1 + t * -2 + 40960) % SCREEN_W;
      const sy = (h2 + t * 4) % SCREEN_H;

      const worldTx = camX + (sx >> 3);
      const worldTy = camY + (sy >> 3);
      const w = world.weatherGrid[tileToWeatherIdx(worldTx, worldTy)] as WeatherType;
      if (w === WeatherType.CLEAR) continue;

      if (w === WeatherType.RAIN || w === WeatherType.STORM) {
        const streakLen = w === WeatherType.STORM ? 4 : 3;
        const col = (i & 3) === 0 ? 31 : w === WeatherType.STORM ? 29 : 4;
        for (let k = 0; k < streakLen; k++) {
          const px = sx - (k >> 1);
          const py = sy + k;
          if (px >= 0 && px < SCREEN_W && py >= 0 && py < SCREEN_H) {
            buf[py * SCREEN_W + px] = col;
          }
        }
      } else if (w === WeatherType.BREEZE && (i & 1) === 0) {
        const bx = (h1 + (t >> 1) * 2) % SCREEN_W;
        const by = (h2 + ((t >> 2) + ((t + i) & 3))) % SCREEN_H;
        const bw = world.weatherGrid[tileToWeatherIdx(camX + (bx >> 3), camY + (by >> 3))] as WeatherType;
        if (bw === WeatherType.BREEZE) {
          buf[by * SCREEN_W + bx] = (i & 2) === 0 ? 20 : 14;
        }
      } else if (w === WeatherType.DROUGHT && (i & 1) === 0) {
        const dx = (h1 + (t >> 2)) % SCREEN_W;
        const dy = (h2 + ((t >> 3) & 7)) % SCREEN_H;
        const dw = world.weatherGrid[tileToWeatherIdx(camX + (dx >> 3), camY + (dy >> 3))] as WeatherType;
        if (dw === WeatherType.DROUGHT) {
          buf[dy * SCREEN_W + dx] = (i & 2) === 0 ? 22 : 5;
        }
      }
    }
  }

  private drawGlobalWeatherParticles(world: SimWorld): void {
    const t = world.tick;
    const buf = this.indexBuf;
    for (let i = 0; i < 160; i++) {
      const h1 = ((i * 79 + 23) * 127) & 1023;
      const h2 = ((i * 43 + 89) * 97) & 511;
      const sx = (h1 + t * -1 + 40960) % SCREEN_W;
      const sy = (h2 + t * 3) % SCREEN_H;
      const w = world.weatherGrid[tileToWeatherIdx(sx >> 2, sy >> 2)] as WeatherType;
      if (w === WeatherType.RAIN || w === WeatherType.STORM) {
        const col = w === WeatherType.STORM ? 31 : 4;
        buf[sy * SCREEN_W + sx] = col;
        if (sy + 1 < SCREEN_H && sx > 0) {
          buf[(sy + 1) * SCREEN_W + sx - 1] = w === WeatherType.STORM ? 29 : 4;
        }
      } else if (w === WeatherType.DROUGHT && (i & 3) === 0) {
        buf[sy * SCREEN_W + sx] = 22;
      }
    }
  }

  // =========================================================================
  // Locust Swarm, Celestial Phenomena & FPGA 5x7 ASCII OSD Ticker
  // =========================================================================
  private drawLocustSwarmLocal(world: SimWorld, camPxX: number, camPxY: number): void {
    const cx = (world.locustX >> 1) - camPxX;
    const cy = (world.locustY >> 1) - camPxY;
    if (cx < -48 || cx >= SCREEN_W + 48 || cy < -36 || cy >= SCREEN_H + 36) return;
    const buf = this.indexBuf;
    const t = world.tick;
    for (let i = 0; i < 48; i++) {
      const h1 = (((i * 53 + t * 5) * 97) & 63) - 32;
      const h2 = (((i * 37 + t * 7) * 71) & 47) - 24;
      const px = cx + h1;
      const py = cy + h2;
      if (px >= 1 && px < SCREEN_W - 1 && py >= 1 && py < SCREEN_H - 1) {
        const col = (i & 3) === 0 ? 22 : (i & 1) === 0 ? 23 : 0;
        buf[py * SCREEN_W + px] = col;
        buf[py * SCREEN_W + px + ((t + i) & 1 ? 1 : -1)] = 0;
      }
    }
  }

  private drawLocustSwarmGlobal(world: SimWorld): void {
    const cx = world.locustX >> 2;
    const cy = world.locustY >> 2;
    const buf = this.indexBuf;
    const t = world.tick;
    for (let i = 0; i < 32; i++) {
      const h1 = (((i * 41 + t * 3) * 83) & 31) - 16;
      const h2 = (((i * 29 + t * 5) * 61) & 23) - 12;
      const px = cx + h1;
      const py = cy + h2;
      if (px >= 0 && px < SCREEN_W && py >= 0 && py < SCREEN_H) {
        buf[py * SCREEN_W + px] = (i & 2) === 0 ? 22 : 0;
      }
    }
  }

  private drawCelestialOverlay(world: SimWorld): void {
    const buf = this.indexBuf;
    const t = world.tick;
    if (world.celestialEvent === CelestialEvent.AURORA) {
      // Shimmering 32-color aurora ribbons across the upper sky rows (no alpha!)
      for (let x = 0; x < SCREEN_W; x += 2) {
        const wave = ((x >> 4) + (t >> 3)) & 7;
        const yBase = 2 + (wave < 4 ? wave : 7 - wave);
        const c1 = ((x >> 3) + (t >> 4)) & 1 ? 14 : 4;
        const c2 = ((x >> 4) + (t >> 3)) & 1 ? 29 : 30;
        if (yBase < SCREEN_H) buf[yBase * SCREEN_W + x] = c1;
        if (yBase + 2 < SCREEN_H) buf[(yBase + 2) * SCREEN_W + x] = c2;
        if (yBase + 4 < SCREEN_H && (x & 3) === 0) buf[(yBase + 4) * SCREEN_W + x] = 31;
      }
    } else if (world.celestialEvent === CelestialEvent.METEOR_SHOWER) {
      // Crisp diagonal shooting star streaks (pure CLUT indices 31, 22, 20)
      for (let i = 0; i < 10; i++) {
        const phase = (t * 4 + i * 71) % 320;
        const x0 = (i * 67 + phase) % SCREEN_W;
        const y0 = (i * 29 + phase) % (SCREEN_H - 40);
        for (let k = 0; k < 5; k++) {
          const px = x0 - k;
          const py = y0 - k;
          if (px >= 0 && px < SCREEN_W && py >= 0 && py < SCREEN_H) {
            buf[py * SCREEN_W + px] = k === 0 ? 31 : k < 3 ? 22 : 20;
          }
        }
      }
    }
  }

  private drawFpgaAsciiTicker(world: SimWorld, autoCamActive: boolean): void {
    const barY = SCREEN_H - 11; // y = 349..359
    const highlightBorder =
      world.celestialEvent !== CelestialEvent.NONE || world.locustActive || world.greatDroughtTimer > 0
        ? 22
        : 19;
    this.fillRectIdx(0, barY, SCREEN_W, 1, highlightBorder);
    this.fillRectIdx(0, barY + 1, SCREEN_W, 10, 0);

    // 4x4 tribe-colored pixel swatch on the left
    const [pCol] = TRIBE_COLORS[world.liveSubtitleTribe] ?? TRIBE_COLORS[0];
    this.fillRectIdx(4, barY + 4, 4, 4, pCol);

    // Render crisp 5x7 ASCII ROM text directly into the 640x360 framebuffer!
    drawAsciiText5x7(
      this.indexBuf,
      SCREEN_W,
      SCREEN_H,
      world.liveSubtitleEn,
      12,
      barY + 2,
      20,
      -1,
      autoCamActive ? 92 : 103
    );

    if (autoCamActive) {
      drawAsciiText5x7(
        this.indexBuf,
        SCREEN_W,
        SCREEN_H,
        '[AUTOCAM]',
        SCREEN_W - 58,
        barY + 2,
        22,
        -1,
        10
      );
    }
  }

  // =========================================================================
  // Low-level Blitters & Primitives
  // =========================================================================
  private drawTileCursor8x8(px0: number, py0: number, colorIdx: number): void {
    const pts: Array<[number, number]> = [
      [0, 0], [1, 0], [0, 1],
      [7, 0], [6, 0], [7, 1],
      [0, 7], [1, 7], [0, 6],
      [7, 7], [6, 7], [7, 6],
    ];
    for (let i = 0; i < pts.length; i++) {
      const x = px0 + pts[i][0];
      const y = py0 + pts[i][1];
      if (x >= 0 && x < SCREEN_W && y >= 0 && y < SCREEN_H) {
        this.indexBuf[y * SCREEN_W + x] = colorIdx;
      }
    }
  }

  private drawRectOutline(x0: number, y0: number, w: number, h: number, colorIdx: number): void {
    const buf = this.indexBuf;
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= SCREEN_W) continue;
      if (y0 >= 0 && y0 < SCREEN_H) buf[y0 * SCREEN_W + x] = colorIdx;
      if (y0 + h - 1 >= 0 && y0 + h - 1 < SCREEN_H) buf[(y0 + h - 1) * SCREEN_W + x] = colorIdx;
    }
    for (let y = y0; y < y0 + h; y++) {
      if (y < 0 || y >= SCREEN_H) continue;
      if (x0 >= 0 && x0 < SCREEN_W) buf[y * SCREEN_W + x0] = colorIdx;
      if (x0 + w - 1 >= 0 && x0 + w - 1 < SCREEN_W) buf[y * SCREEN_W + x0 + w - 1] = colorIdx;
    }
  }

  private drawDashedRect(
    x0: number,
    y0: number,
    w: number,
    h: number,
    lightIdx: number,
    darkIdx: number
  ): void {
    const buf = this.indexBuf;
    for (let x = x0; x < x0 + w; x++) {
      if (x < 0 || x >= SCREEN_W) continue;
      const col = ((x >> 2) & 1) === 0 ? lightIdx : darkIdx;
      if (y0 >= 0 && y0 < SCREEN_H) buf[y0 * SCREEN_W + x] = col;
      if (y0 + h - 1 >= 0 && y0 + h - 1 < SCREEN_H) buf[(y0 + h - 1) * SCREEN_W + x] = col;
    }
    for (let y = y0; y < y0 + h; y++) {
      if (y < 0 || y >= SCREEN_H) continue;
      const col = ((y >> 2) & 1) === 0 ? lightIdx : darkIdx;
      if (x0 >= 0 && x0 < SCREEN_W) buf[y * SCREEN_W + x0] = col;
      if (x0 + w - 1 >= 0 && x0 + w - 1 < SCREEN_W) buf[y * SCREEN_W + x0 + w - 1] = col;
    }
  }

  private blitOpaqueTile(tile: Uint8Array, px0: number, py0: number): void {
    const buf = this.indexBuf;
    for (let y = 0; y < 8; y++) {
      const dstRow = (py0 + y) * SCREEN_W + px0;
      const srcRow = y * 8;
      for (let x = 0; x < 8; x++) {
        buf[dstRow + x] = tile[srcRow + x];
      }
    }
  }

  private blitTileSprite8x8(tile: Uint8Array, px0: number, py0: number, tribe: number): void {
    const buf = this.indexBuf;
    const [pCol, sCol, hCol] = TRIBE_COLORS[tribe] ?? TRIBE_COLORS[0];
    for (let y = 0; y < 8; y++) {
      const dy = py0 + y;
      if (dy < 0 || dy >= SCREEN_H) continue;
      const dstRow = dy * SCREEN_W;
      const srcRow = y * 8;
      for (let x = 0; x < 8; x++) {
        const dx = px0 + x;
        if (dx < 0 || dx >= SCREEN_W) continue;
        let pix = tile[srcRow + x];
        if (pix === TRANSPARENT) continue;
        if (pix === DYE_PRIMARY) pix = pCol;
        else if (pix === DYE_SHADOW) pix = sCol;
        else if (pix === DYE_HIGHLIGHT) pix = hCol;
        buf[dstRow + dx] = pix;
      }
    }
  }

  private blitSprite25D(
    sprite: Sprite25D,
    footX: number,
    footY: number,
    tribe: number,
    toolIdx: number,
    flipX: boolean,
    flashWhite: boolean
  ): void {
    const buf = this.indexBuf;
    const { w, h, anchorX, anchorY, pixels } = sprite;
    const px0 = footX - anchorX;
    const py0 = footY - anchorY;
    const [pCol, sCol, hCol] = TRIBE_COLORS[tribe] ?? TRIBE_COLORS[0];

    for (let y = 0; y < h; y++) {
      const dy = py0 + y;
      if (dy < 0 || dy >= SCREEN_H) continue;
      const dstRow = dy * SCREEN_W;
      const srcRow = y * w;
      for (let x = 0; x < w; x++) {
        const dx = px0 + x;
        if (dx < 0 || dx >= SCREEN_W) continue;
        const sx = flipX ? w - 1 - x : x;
        let pix = pixels[srcRow + sx];
        if (pix === TRANSPARENT) continue;

        if (flashWhite) {
          pix = pix === 0 ? 0 : 31;
        } else if (pix === DYE_PRIMARY) {
          pix = pCol;
        } else if (pix === DYE_SHADOW) {
          pix = sCol;
        } else if (pix === DYE_HIGHLIGHT) {
          pix = hCol;
        } else if (pix === DYE_TOOL) {
          pix = toolIdx;
        }

        buf[dstRow + dx] = pix;
      }
    }
  }

  private fillRectIdx(x0: number, y0: number, w: number, h: number, colorIdx: number): void {
    const buf = this.indexBuf;
    for (let y = y0; y < y0 + h; y++) {
      if (y < 0 || y >= SCREEN_H) continue;
      const row = y * SCREEN_W;
      for (let x = x0; x < x0 + w; x++) {
        if (x < 0 || x >= SCREEN_W) continue;
        buf[row + x] = colorIdx;
      }
    }
  }
}

/**
 * Pure 32-color 160x90 interactive minimap renderer (1 pixel = 1 world tile).
 */
export class MinimapRenderer {
  private readonly imageData: ImageData;
  private readonly pixels32: Uint32Array;
  private readonly indexBuf = new Uint8Array(GRID_W * GRID_H);

  constructor(ctx: CanvasRenderingContext2D) {
    this.imageData = ctx.createImageData(GRID_W, GRID_H);
    this.pixels32 = new Uint32Array(this.imageData.data.buffer);
  }

  public render(
    ctx: CanvasRenderingContext2D,
    world: SimWorld,
    camX: number,
    camY: number,
    cameraMode: CameraMode,
    viewMode: ViewMode
  ): void {
    const buf = this.indexBuf;

    for (let ty = 0; ty < GRID_H; ty++) {
      const row = ty * GRID_W;
      for (let tx = 0; tx < GRID_W; tx++) {
        const cell = row + tx;
        const t = world.terrain[cell] as Terrain;
        const b = world.building[cell] as BuildingType;
        const own = world.owner[cell];
        const terr = world.territory[cell];

        let col = 10;
        const elev = world.elevation[cell];
        if (t === Terrain.DEEP_WATER) col = 1;
        else if (t === Terrain.SHALLOW_WATER) col = 3;
        else if (t === Terrain.SAND) col = 5;
        else if (t === Terrain.FERTILE) col = 15;
        else if (t === Terrain.ROCK) {
          col =
            elev >= 7
              ? 20
              : ty + 1 < GRID_H && world.terrain[cell + GRID_W] !== Terrain.ROCK
                ? 19
                : 17;
        }
        else if (world.resourceType[cell] === ResourceType.WORLD_TREE) col = 22;
        else if (world.resourceType[cell] === ResourceType.TREE && world.resourceAmt[cell] > 0) {
          const sp = world.treeSpecies[cell] as TreeSpecies;
          col = sp === TreeSpecies.MAPLE ? 26 : sp === TreeSpecies.BLOSSOM ? 30 : sp === TreeSpecies.PINE ? 13 : 12;
        } else {
          col = elev >= 5 ? 14 : elev === 4 ? 11 : 10;
        }

        if (terr >= 1 && terr <= MAX_TRIBES && ((tx + ty) & 1) === 0) {
          const [pCol, sCol] = TRIBE_COLORS[terr] ?? TRIBE_COLORS[0];
          col = viewMode === ViewMode.TERRITORY ? pCol : sCol;
        }

        if (b !== BuildingType.NONE && b !== BuildingType.ROAD) {
          const [pCol, , hCol] = TRIBE_COLORS[own] ?? TRIBE_COLORS[0];
          col =
            b === BuildingType.MOAT
              ? 3
              : b === BuildingType.CASTLE || b === BuildingType.HOSPITAL
                ? 31
                : b === BuildingType.COLOSSEUM || b === BuildingType.SHRINE
                  ? 22
                  : b === BuildingType.LIBRARY
                    ? 29
                    : b === BuildingType.ARENA
                      ? 14
                      : b === BuildingType.THEATER
                        ? 30
                        : b === BuildingType.TOTEM || b === BuildingType.HALL
                          ? hCol
                          : pCol;
        }

        const w = world.weatherGrid[tileToWeatherIdx(tx, ty)] as WeatherType;
        if ((w === WeatherType.STORM || w === WeatherType.RAIN) && ((tx + ty + (world.tick >> 3)) & 3) === 0) {
          col = w === WeatherType.STORM ? 31 : 4;
        } else if (w === WeatherType.DROUGHT && ((tx + ty) & 3) === 0) {
          col = 26;
        }

        if (world.tileFire[cell] > 0) {
          col = ((world.tick >> 2) + tx + ty) & 1 ? 22 : 26;
        }

        buf[cell] = col;
      }
    }

    // Drifting Locust Swarm indicator on minimap
    if (world.locustActive) {
      const ltx = world.locustX >> 4;
      const lty = world.locustY >> 4;
      for (let oy = -2; oy <= 2; oy++) {
        const ny = lty + oy;
        if (ny < 0 || ny >= GRID_H) continue;
        for (let ox = -3; ox <= 3; ox++) {
          const nx = ltx + ox;
          if (nx < 0 || nx >= GRID_W) continue;
          if (((nx + ny + (world.tick >> 2)) & 1) === 0) {
            buf[ny * GRID_W + nx] = 22;
          }
        }
      }
    }

    for (let bid = 0; bid < MAX_BOATS; bid++) {
      if (world.boatAlive[bid] === 0) continue;
      const tx = world.boatX[bid] >> 4;
      const ty = world.boatY[bid] >> 4;
      if (tx >= 0 && tx < GRID_W && ty >= 0 && ty < GRID_H) {
        buf[ty * GRID_W + tx] = 31;
      }
    }

    // Growing Sacred World Tree beacon on minimap (scales across stages 0..4, pulses crimson if wrathful!)
    if (world.worldTreeX > 0 && world.worldTreeY > 0) {
      const wx = world.worldTreeX;
      const wy = world.worldTreeY;
      const pulse =
        world.worldTreeWrath >= 45
          ? ((world.tick >> 3) & 1) === 0
            ? 24
            : 22
          : ((world.tick >> 4) & 1) === 0
            ? 22
            : 31;
      const halo = world.worldTreeWrath >= 45 ? 26 : 14;
      if (wy > 0) buf[(wy - 1) * GRID_W + wx] = halo;
      if (wy + 1 < GRID_H) buf[(wy + 1) * GRID_W + wx] = halo;
      if (wx > 0) buf[wy * GRID_W + wx - 1] = halo;
      if (wx + 1 < GRID_W) buf[wy * GRID_W + wx + 1] = halo;
      if (world.worldTreeStage >= 3) {
        if (wy > 0 && wx > 0) buf[(wy - 1) * GRID_W + wx - 1] = 13;
        if (wy > 0 && wx + 1 < GRID_W) buf[(wy - 1) * GRID_W + wx + 1] = 13;
        if (wy + 1 < GRID_H && wx > 0) buf[(wy + 1) * GRID_W + wx - 1] = 13;
        if (wy + 1 < GRID_H && wx + 1 < GRID_W) buf[(wy + 1) * GRID_W + wx + 1] = 13;
      }
      buf[wy * GRID_W + wx] = pulse;
    }

    const fx0 = cameraMode === CameraMode.GLOBAL_4X4 ? 0 : Math.max(0, Math.min(GRID_W - VIEW_TILES_W, camX | 0));
    const fy0 = cameraMode === CameraMode.GLOBAL_4X4 ? 0 : Math.max(0, Math.min(GRID_H - VIEW_TILES_H, camY | 0));
    const fw = cameraMode === CameraMode.GLOBAL_4X4 ? GRID_W : VIEW_TILES_W;
    const fh = cameraMode === CameraMode.GLOBAL_4X4 ? GRID_H : VIEW_TILES_H;
    const boxCol = cameraMode === CameraMode.GLOBAL_4X4 ? 22 : 31;

    for (let x = fx0; x < fx0 + fw; x++) {
      buf[fy0 * GRID_W + x] = boxCol;
      buf[(fy0 + fh - 1) * GRID_W + x] = boxCol;
    }
    for (let y = fy0; y < fy0 + fh; y++) {
      buf[y * GRID_W + fx0] = boxCol;
      buf[y * GRID_W + fx0 + fw - 1] = boxCol;
    }

    const out = this.pixels32;
    for (let i = 0; i < buf.length; i++) {
      out[i] = PALETTE_ABGR[buf[i] & 31];
    }
    ctx.putImageData(this.imageData, 0, 0);
  }
}
