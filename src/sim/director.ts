import {
  CameraMode,
  GRID_H,
  GRID_W,
  MAX_NPCS,
  MAX_TRIBES,
  PHER_CELLS,
  PHER_W,
  VIEW_TILES_H,
  VIEW_TILES_W,
  WEATHER_CELLS,
  WEATHER_H,
  WEATHER_W,
} from './constants';
import type { SimWorld } from './world';

/**
 * Pure-integer FPGA-friendly Auto-Camera Director.
 * Driven strictly by fixed 60 Hz HDMI VSync frames (NEVER simulation tick speed!),
 * so camera pacing, panning speed, and overview cadence stay completely steady
 * whether simulation runs at 1x, 2x, 4x, 8x, or PAUSED.
 *
 * Behavior:
 *  - Evaluates the 8x5 coarse world sectors (20x18 tiles each) by pheromone intensity
 *    (food + home + 2*danger), live villager activity, active fires, and major events.
 *  - Smoothly glides the 80x45 local viewport to high-interest hotspots across islands.
 *  - After every 3 local shots (~27s), switches to Global 4x4 World Overview for ~5.5s
 *    so the viewer appreciates the full 160x90 archipelago before zooming back in.
 */

export const DIRECTOR_LOCAL_DWELL_FRAMES = 540;   // 9.0s @ 60Hz VSync
export const DIRECTOR_GLOBAL_DWELL_FRAMES = 330;  // 5.5s @ 60Hz VSync
export const DIRECTOR_EVENT_GUARD_FRAMES = 210;   // 3.5s min dwell before breaking-news jump
export const DIRECTOR_SHOTS_BEFORE_GLOBAL = 3;    // Every 3 local shots -> 1 global overview

export interface AutoDirectorOutput {
  camX: number;
  camY: number;
  cameraMode: CameraMode;
  changed: boolean;
  focusLabelZh: string;
  focusLabelEn: string;
}

export class AutoCameraDirector {
  public enabled: boolean = true;
  public vsyncFrame: number = 0;
  public phaseFrames: number = 0;
  public localShotsSinceGlobal: number = 1;
  public targetCamX: number = 0;
  public targetCamY: number = 0;
  public lastSector: number = -1;
  public secondLastSector: number = -1;
  public lastSeenMajorEventId: number = 1;
  public focusLabelZh: string = '自动导播 · 生态巡览';
  public focusLabelEn: string = 'AUTO CAM: REALM TOUR';

  // Fixed-size 40-sector score buffer (models 40 x 16-bit BRAM/register array in RTL)
  private readonly sectorScores = new Int32Array(WEATHER_CELLS);

  constructor(initialCamX: number, initialCamY: number) {
    this.targetCamX = clampCamX(initialCamX);
    this.targetCamY = clampCamY(initialCamY);
  }

  public syncToManual(camX: number, camY: number, latestEventId: number): void {
    this.targetCamX = clampCamX(camX);
    this.targetCamY = clampCamY(camY);
    this.phaseFrames = 0;
    this.lastSeenMajorEventId = latestEventId;
  }

  public setEnabled(on: boolean, camX: number, camY: number, latestEventId: number): void {
    this.enabled = on;
    this.targetCamX = clampCamX(camX);
    this.targetCamY = clampCamY(camY);
    this.phaseFrames = 0;
    this.lastSeenMajorEventId = latestEventId;
    if (on) {
      this.focusLabelZh = '自动导播 · 追踪热点';
      this.focusLabelEn = 'AUTO CAM: HOTSPOT LOCK';
    }
  }

  /**
   * Advance exactly 1 fixed 60 Hz HDMI VSync frame (independent of sim speed!).
   */
  public stepVsyncFrame(
    world: SimWorld,
    currentCamX: number,
    currentCamY: number,
    currentMode: CameraMode
  ): AutoDirectorOutput {
    this.vsyncFrame++;
    if (!this.enabled) {
      return {
        camX: currentCamX,
        camY: currentCamY,
        cameraMode: currentMode,
        changed: false,
        focusLabelZh: '手动镜头',
        focusLabelEn: 'MANUAL CAM',
      };
    }

    let nextCamX = currentCamX;
    let nextCamY = currentCamY;
    let nextMode = currentMode;
    let changed = false;

    this.phaseFrames++;

    // 1. Check for a fresh breaking major historical event (after min dwell guard)
    const latest = world.chronicle.length > 0 ? world.chronicle[0] : null;
    if (
      latest &&
      latest.major &&
      latest.id > this.lastSeenMajorEventId &&
      this.phaseFrames >= DIRECTOR_EVENT_GUARD_FRAMES
    ) {
      this.lastSeenMajorEventId = latest.id;
      if (
        latest.category === 'celestial' ||
        latest.category === 'drought'
      ) {
        // World-scale omens look best from Global 4x4 Overview!
        nextMode = CameraMode.GLOBAL_4X4;
        this.phaseFrames = 0;
        this.localShotsSinceGlobal = 0;
        this.focusLabelZh = '自动导播 · 全图观象';
        this.focusLabelEn = 'AUTO CAM: WORLD OMEN';
        changed = nextMode !== currentMode;
      } else {
        nextMode = CameraMode.LOCAL_8X8;
        this.targetCamX = clampCamX(latest.tx - (VIEW_TILES_W >> 1));
        this.targetCamY = clampCamY(latest.ty - (VIEW_TILES_H >> 1));
        this.phaseFrames = 0;
        if (latest.category === 'world_tree') {
          this.focusLabelZh = `自动导播 · 圣树异动 (${latest.tx},${latest.ty})`;
          this.focusLabelEn = `AUTO CAM: WORLD TREE (${latest.tx},${latest.ty})`;
        } else {
          this.focusLabelZh = `自动导播 · 大事追踪 (${latest.tx},${latest.ty})`;
          this.focusLabelEn = `AUTO CAM: EVENT (${latest.tx},${latest.ty})`;
        }
        changed = nextMode !== currentMode;
      }
    } else if (currentMode === CameraMode.GLOBAL_4X4) {
      // 2. Global 4x4 overview timer -> dive back into top pheromone/activity hotspot
      if (this.phaseFrames >= DIRECTOR_GLOBAL_DWELL_FRAMES) {
        const pick = this.pickBestHotspotSector(world);
        this.targetCamX = clampCamX(pick.tx - (VIEW_TILES_W >> 1));
        this.targetCamY = clampCamY(pick.ty - (VIEW_TILES_H >> 1));
        nextMode = CameraMode.LOCAL_8X8;
        this.phaseFrames = 0;
        this.localShotsSinceGlobal = 1;
        this.focusLabelZh = pick.labelZh;
        this.focusLabelEn = pick.labelEn;
        changed = true;
      }
    } else {
      // 3. Local 8x8 close-up timer -> either switch to Global 4x4 or pan to next pheromone hotspot
      if (this.phaseFrames >= DIRECTOR_LOCAL_DWELL_FRAMES) {
        if (this.localShotsSinceGlobal >= DIRECTOR_SHOTS_BEFORE_GLOBAL) {
          nextMode = CameraMode.GLOBAL_4X4;
          this.phaseFrames = 0;
          this.localShotsSinceGlobal = 0;
          this.focusLabelZh = '自动导播 · 全图巡览';
          this.focusLabelEn = 'AUTO CAM: GLOBAL MAP';
          changed = true;
        } else {
          const pick = this.pickBestHotspotSector(world);
          this.targetCamX = clampCamX(pick.tx - (VIEW_TILES_W >> 1));
          this.targetCamY = clampCamY(pick.ty - (VIEW_TILES_H >> 1));
          this.phaseFrames = 0;
          this.localShotsSinceGlobal++;
          this.focusLabelZh = pick.labelZh;
          this.focusLabelEn = pick.labelEn;
        }
      }
    }

    // 4. Smooth integer camera glide every 2 VSync frames (30 tile-steps/sec max -> calm, crisp motion)
    if (nextMode === CameraMode.LOCAL_8X8 && (this.vsyncFrame & 1) === 0) {
      const dx = this.targetCamX - nextCamX;
      const dy = this.targetCamY - nextCamY;
      if (dx !== 0) {
        const stepX = Math.abs(dx) > 12 ? 2 : 1;
        nextCamX += dx > 0 ? stepX : -stepX;
        changed = true;
      }
      if (dy !== 0) {
        const stepY = Math.abs(dy) > 10 ? 2 : 1;
        nextCamY += dy > 0 ? stepY : -stepY;
        changed = true;
      }
    }

    return {
      camX: clampCamX(nextCamX),
      camY: clampCamY(nextCamY),
      cameraMode: nextMode,
      changed,
      focusLabelZh: this.focusLabelZh,
      focusLabelEn: this.focusLabelEn,
    };
  }

  /**
   * Pure-integer scoring of all 40 sectors (8x5 grid) prioritizing dense pheromone fields,
   * active populations, fires, locust swarms, and the World Tree sanctuary.
   */
  public pickBestHotspotSector(world: SimWorld): {
    sector: number;
    tx: number;
    ty: number;
    score: number;
    labelZh: string;
    labelEn: string;
  } {
    this.sectorScores.fill(0);

    // 1. Sample half-resolution pheromone field (80x45 -> 8x5 sectors; 10x9 pher cells per sector)
    for (let py = 0; py < 45; py++) {
      const sy = Math.min(WEATHER_H - 1, (py / 9) | 0);
      const rowOff = py * PHER_W;
      for (let px = 0; px < PHER_W; px++) {
        const sx = Math.min(WEATHER_W - 1, (px / 10) | 0);
        const sIdx = sy * WEATHER_W + sx;
        const pi = rowOff + px;
        let homeMax = 0;
        for (let tr = 0; tr < MAX_TRIBES; tr++) {
          const hv = world.pherHome[tr * PHER_CELLS + pi];
          if (hv > homeMax) homeMax = hv;
        }
        // Danger pheromones weighted 2x so battles & frontier drama catch the camera!
        const pScore = (world.pherFood[pi] + homeMax + (world.pherDanger[pi] << 1)) >> 3;
        this.sectorScores[sIdx] += pScore;
      }
    }

    // 2. Active NPC density per sector (pure integer bucket accumulation)
    for (let id = 0; id < MAX_NPCS; id++) {
      if (world.npcAlive[id] === 0) continue;
      const tx = world.npcX[id] >> 4;
      const ty = world.npcY[id] >> 4;
      const sx = Math.min(WEATHER_W - 1, (tx / 20) | 0);
      const sy = Math.min(WEATHER_H - 1, (ty / 18) | 0);
      this.sectorScores[sy * WEATHER_W + sx] += 14;
    }

    // 3. Active World Tree sanctuary & Locust Swarm interest bonuses
    if (world.worldTreeX > 0 && world.worldTreeY > 0) {
      const wsx = Math.min(WEATHER_W - 1, (world.worldTreeX / 20) | 0);
      const wsy = Math.min(WEATHER_H - 1, (world.worldTreeY / 18) | 0);
      const treeInterest =
        180 +
        world.worldTreeWrath * 4 +
        (world.totalWorshippers + world.totalExploiters) * 18;
      this.sectorScores[wsy * WEATHER_W + wsx] += treeInterest;
    }
    if (world.locustActive) {
      const ltx = world.locustX >> 4;
      const lty = world.locustY >> 4;
      const lsx = Math.min(WEATHER_W - 1, (ltx / 20) | 0);
      const lsy = Math.min(WEATHER_H - 1, (lty / 18) | 0);
      this.sectorScores[lsy * WEATHER_W + lsx] += 420;
    }

    // 4. Pick highest-scoring sector while avoiding the last 2 visited sectors (ensures rich tour!)
    let bestSector = 0;
    let bestScore = -1;
    for (let s = 0; s < WEATHER_CELLS; s++) {
      let sc = this.sectorScores[s];
      if (s === this.lastSector) sc = sc >> 3;
      else if (s === this.secondLastSector) sc = sc >> 1;
      if (sc > bestScore) {
        bestScore = sc;
        bestSector = s;
      }
    }

    this.secondLastSector = this.lastSector;
    this.lastSector = bestSector;

    const bsx = bestSector % WEATHER_W;
    const bsy = (bestSector / WEATHER_W) | 0;
    const tx = Math.min(GRID_W - 1, bsx * 20 + 10);
    const ty = Math.min(GRID_H - 1, bsy * 18 + 9);

    return {
      sector: bestSector,
      tx,
      ty,
      score: bestScore,
      labelZh: `自动导播 · 信息素热点 (${tx},${ty})`,
      labelEn: `AUTO CAM: HOTSPOT (${tx},${ty})`,
    };
  }
}

function clampCamX(x: number): number {
  const xi = x | 0;
  return xi < 0 ? 0 : xi > GRID_W - VIEW_TILES_W ? GRID_W - VIEW_TILES_W : xi;
}

function clampCamY(y: number): number {
  const yi = y | 0;
  return yi < 0 ? 0 : yi > GRID_H - VIEW_TILES_H ? GRID_H - VIEW_TILES_H : yi;
}
