import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, PanelRightClose, PanelRightOpen, RefreshCw } from 'lucide-react';
import { ExportModal } from './components/ExportModal';
import { HardwareConsole } from './components/HardwareConsole';
import { WorldChronicle } from './components/WorldChronicle';
import { TRIBE_SWATCH_HEX } from './render/palette';
import { MinimapRenderer, PixelRenderer } from './render/renderer';
import {
  CameraMode,
  DEFAULT_SEED,
  GRID_H,
  GRID_W,
  SCREEN_H,
  SCREEN_W,
  SPEED_STEPS,
  VIEW_TILES_H,
  VIEW_TILES_W,
  ViewMode,
} from './sim/constants';
import { AutoCameraDirector } from './sim/director';
import { Lfsr32, formatSeedHex, parseSeedHex } from './sim/lfsr';
import { SimSummary, SimWorld, TileInspectInfo } from './sim/world';

function clampCamX(x: number): number {
  return Math.max(0, Math.min(GRID_W - VIEW_TILES_W, Math.round(x)));
}

function clampCamY(y: number): number {
  return Math.max(0, Math.min(GRID_H - VIEW_TILES_H, Math.round(y)));
}

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const minimapCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const worldRef = useRef<SimWorld>(new SimWorld(DEFAULT_SEED));
  const rendererRef = useRef<PixelRenderer | null>(null);
  const minimapRendererRef = useRef<MinimapRenderer | null>(null);
  const seedGenRef = useRef<Lfsr32>(new Lfsr32(0x13579bdf));

  const speedIdxRef = useRef<number>(0);
  const viewModeRef = useRef<ViewMode>(ViewMode.STANDARD_25D);
  const cameraModeRef = useRef<CameraMode>(CameraMode.LOCAL_8X8);
  const camXRef = useRef<number>(clampCamX(worldRef.current.tribeCapitalX[1] - (VIEW_TILES_W >> 1)));
  const camYRef = useRef<number>(clampCamY(worldRef.current.tribeCapitalY[1] - (VIEW_TILES_H >> 1)));
  const directorRef = useRef<AutoCameraDirector>(
    new AutoCameraDirector(camXRef.current, camYRef.current)
  );

  const hoverTileRef = useRef<{ tx: number; ty: number } | null>(null);
  const focusTileRef = useRef<{ tx: number; ty: number } | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    moved: boolean;
    startClientX: number;
    startClientY: number;
    startCamX: number;
    startCamY: number;
  }>({
    active: false,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startCamX: 0,
    startCamY: 0,
  });

  const [speedIdx, setSpeedIdx] = useState<number>(0);
  const [viewMode, setViewMode] = useState<ViewMode>(ViewMode.STANDARD_25D);
  const [cameraMode, setCameraMode] = useState<CameraMode>(CameraMode.LOCAL_8X8);
  const [autoCamEnabled, setAutoCamEnabled] = useState<boolean>(true);
  const [autoCamLabel, setAutoCamLabel] = useState<string>('自动导播 · 生态巡览');
  const [camPos, setCamPos] = useState<{ x: number; y: number }>({
    x: camXRef.current,
    y: camYRef.current,
  });
  const [summary, setSummary] = useState<SimSummary>(() => worldRef.current.getSummary());
  const [seedInput, setSeedInput] = useState<string>(() => formatSeedHex(DEFAULT_SEED));
  const [seedError, setSeedError] = useState<boolean>(false);
  const [hoverInfo, setHoverInfo] = useState<TileInspectInfo | null>(null);
  const [showExport, setShowExport] = useState<boolean>(false);
  const [showChronicle, setShowChronicle] = useState<boolean>(true);
  const [subtitleLang, setSubtitleLang] = useState<'zh' | 'en'>('zh');
  const subtitleLangRef = useRef<'zh' | 'en'>('zh');
  const [canvasSize, setCanvasSize] = useState<{ w: number; h: number }>({ w: 1088, h: 612 });

  const currentSpeed = SPEED_STEPS[speedIdx];

  useEffect(() => {
    document.body.dataset.state = currentSpeed === 0 ? 'paused' : 'playing';
  }, [currentSpeed]);

  // Compute crisp pixel-art display size
  useEffect(() => {
    const updateSize = () => {
      const el = stageRef.current;
      if (!el) return;
      const availW = Math.max(320, el.clientWidth - 16);
      const availH = Math.max(180, el.clientHeight - 40);
      const maxScaleW = Math.floor(availW / SCREEN_W);
      const maxScaleH = Math.floor(availH / SCREEN_H);
      const intScale = Math.min(maxScaleW, maxScaleH);

      if (intScale >= 2 || (intScale === 1 && availW < 820)) {
        setCanvasSize({ w: SCREEN_W * intScale, h: SCREEN_H * intScale });
      } else {
        const fitScale = Math.min(availW / SCREEN_W, availH / SCREEN_H);
        const w = Math.max(320, Math.floor((SCREEN_W * fitScale) / 16) * 16);
        const h = Math.round((w * SCREEN_H) / SCREEN_W);
        setCanvasSize({ w, h });
      }
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    if (stageRef.current) ro.observe(stageRef.current);
    window.addEventListener('resize', updateSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, [showChronicle]);

  const pauseAutoCamForManual = useCallback(() => {
    if (directorRef.current.enabled) {
      const latestId =
        worldRef.current.chronicle.length > 0 ? worldRef.current.chronicle[0].id : 0;
      directorRef.current.setEnabled(false, camXRef.current, camYRef.current, latestId);
      setAutoCamEnabled(false);
      setAutoCamLabel('手动镜头');
    }
  }, []);

  const setCamera = useCallback(
    (nx: number, ny: number, isManual = true) => {
      if (isManual) pauseAutoCamForManual();
      const cx = clampCamX(nx);
      const cy = clampCamY(ny);
      camXRef.current = cx;
      camYRef.current = cy;
      if (isManual) {
        const latestId =
          worldRef.current.chronicle.length > 0 ? worldRef.current.chronicle[0].id : 0;
        directorRef.current.syncToManual(cx, cy, latestId);
      }
      setCamPos({ x: cx, y: cy });
    },
    [pauseAutoCamForManual]
  );

  const jumpCameraToTile = useCallback(
    (tx: number, ty: number, switchToLocal = true) => {
      setCamera(tx - (VIEW_TILES_W >> 1), ty - (VIEW_TILES_H >> 1), true);
      if (switchToLocal && cameraModeRef.current !== CameraMode.LOCAL_8X8) {
        cameraModeRef.current = CameraMode.LOCAL_8X8;
        setCameraMode(CameraMode.LOCAL_8X8);
      }
    },
    [setCamera]
  );

  const toggleCameraMode = useCallback(() => {
    pauseAutoCamForManual();
    setCameraMode((prev) => {
      const next =
        prev === CameraMode.LOCAL_8X8 ? CameraMode.GLOBAL_4X4 : CameraMode.LOCAL_8X8;
      cameraModeRef.current = next;
      return next;
    });
  }, [pauseAutoCamForManual]);

  const toggleAutoCam = useCallback(() => {
    const next = !directorRef.current.enabled;
    const latestId =
      worldRef.current.chronicle.length > 0 ? worldRef.current.chronicle[0].id : 0;
    directorRef.current.setEnabled(next, camXRef.current, camYRef.current, latestId);
    setAutoCamEnabled(next);
    setAutoCamLabel(next ? '自动导播 · 追踪热点' : '手动镜头');
  }, []);

  const syncHud = useCallback(() => {
    const world = worldRef.current;
    setSummary(world.getSummary());
    if (hoverTileRef.current) {
      setHoverInfo(world.inspectTile(hoverTileRef.current.tx, hoverTileRef.current.ty));
    }
  }, []);

  const rebuildWithSeed = useCallback(
    (nextSeed: number) => {
      const prevLock = worldRef.current.reproLock;
      worldRef.current.reset(nextSeed);
      worldRef.current.reproLock = prevLock;
      setSeedInput(formatSeedHex(worldRef.current.seed));
      setSeedError(false);
      // Center camera on first active civilization's capital and reset director target cleanly
      const capX = worldRef.current.tribeCapitalX[1] || 80;
      const capY = worldRef.current.tribeCapitalY[1] || 45;
      const cx = clampCamX(capX - (VIEW_TILES_W >> 1));
      const cy = clampCamY(capY - (VIEW_TILES_H >> 1));
      camXRef.current = cx;
      camYRef.current = cy;
      cameraModeRef.current = CameraMode.LOCAL_8X8;
      setCameraMode(CameraMode.LOCAL_8X8);
      setCamPos({ x: cx, y: cy });
      const latestId =
        worldRef.current.chronicle.length > 0 ? worldRef.current.chronicle[0].id : 0;
      directorRef.current.syncToManual(cx, cy, latestId);
      directorRef.current.localShotsSinceGlobal = 0;
      syncHud();
    },
    [syncHud]
  );

  const handleKey1Reset = useCallback(() => {
    const nextSeed = seedGenRef.current.nextMixed();
    rebuildWithSeed(nextSeed);
  }, [rebuildWithSeed]);

  const handleKey2Speed = useCallback(() => {
    setSpeedIdx((prev) => {
      const next = (prev + 1) % SPEED_STEPS.length;
      speedIdxRef.current = next;
      return next;
    });
  }, []);

  const handleKey3ReproLock = useCallback(() => {
    worldRef.current.reproLock = !worldRef.current.reproLock;
    syncHud();
  }, [syncHud]);

  const handleKey4ViewMode = useCallback(() => {
    setViewMode((prev) => {
      const next = ((prev + 1) % 4) as ViewMode;
      viewModeRef.current = next;
      return next;
    });
  }, []);

  const handleFocusTile = useCallback((tile: { tx: number; ty: number } | null) => {
    focusTileRef.current = tile;
  }, []);

  const handleToggleSubtitleLang = useCallback(() => {
    setSubtitleLang((prev) => {
      const next = prev === 'zh' ? 'en' : 'zh';
      subtitleLangRef.current = next;
      return next;
    });
  }, []);

  // Keyboard shortcuts: 1-4 (AX7035B keys), M (camera mode), C (auto-camera director), WASD / Arrows (pan camera)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'Escape' && showExport) {
        setShowExport(false);
        return;
      }
      if (showExport) return;

      if (e.key === '1') {
        e.preventDefault();
        handleKey1Reset();
      } else if (e.key === '2') {
        e.preventDefault();
        handleKey2Speed();
      } else if (e.key === '3') {
        e.preventDefault();
        handleKey3ReproLock();
      } else if (e.key === '4') {
        e.preventDefault();
        handleKey4ViewMode();
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleCameraMode();
      } else if (e.key === 'c' || e.key === 'C') {
        e.preventDefault();
        toggleAutoCam();
      } else if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        setCamera(camXRef.current - 6, camYRef.current, true);
      } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        setCamera(camXRef.current + 6, camYRef.current, true);
      } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
        e.preventDefault();
        setCamera(camXRef.current, camYRef.current - 5, true);
      } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
        e.preventDefault();
        setCamera(camXRef.current, camYRef.current + 5, true);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showExport,
    handleKey1Reset,
    handleKey2Speed,
    handleKey3ReproLock,
    handleKey4ViewMode,
    toggleCameraMode,
    toggleAutoCam,
    setCamera,
  ]);

  // Main 60Hz Fixed-Timestep Simulation + Scanout Loop (Main 640x360 + Minimap 160x90)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const renderer = new PixelRenderer(ctx);
    rendererRef.current = renderer;

    let rafId = 0;
    let frameCounter = 0;
    let lastTime = performance.now();
    let simAccumulator = 0;
    let vsyncAccumulator = 0;
    const STEP_MS = 1000 / 60;

    const renderMinimapNow = () => {
      const mCanvas = minimapCanvasRef.current;
      if (!mCanvas) return;
      const mCtx = mCanvas.getContext('2d', { alpha: false });
      if (!mCtx) return;
      if (!minimapRendererRef.current) {
        minimapRendererRef.current = new MinimapRenderer(mCtx);
      }
      minimapRendererRef.current.render(
        mCtx,
        worldRef.current,
        camXRef.current,
        camYRef.current,
        cameraModeRef.current,
        viewModeRef.current
      );
    };

    renderer.render(
      ctx,
      worldRef.current,
      viewModeRef.current,
      cameraModeRef.current,
      camXRef.current,
      camYRef.current,
      hoverTileRef.current,
      focusTileRef.current,
      subtitleLangRef.current === 'en',
      directorRef.current.enabled
    );
    renderMinimapNow();

    const loop = (now: number) => {
      const rawDt = now - lastTime;
      lastTime = now;
      const clampedDt = Math.min(rawDt, 50);
      const speed = SPEED_STEPS[speedIdxRef.current];

      // 1. Simulation steps scale with KEY2 speed (1x / 2x / 4x / 8x / PAUSE)
      if (speed > 0) {
        simAccumulator += clampedDt;
        while (simAccumulator >= STEP_MS) {
          for (let s = 0; s < speed; s++) {
            worldRef.current.stepTick();
          }
          simAccumulator -= STEP_MS;
        }
      } else {
        simAccumulator = 0;
      }

      // 2. Auto-Camera Director runs strictly on fixed 60Hz wall-clock HDMI VSync frames!
      // NEVER accelerates or slows down when simulation speed changes.
      vsyncAccumulator += clampedDt;
      let camDirtyFromDirector = false;
      while (vsyncAccumulator >= STEP_MS) {
        const dirOut = directorRef.current.stepVsyncFrame(
          worldRef.current,
          camXRef.current,
          camYRef.current,
          cameraModeRef.current
        );
        if (dirOut.changed) {
          camXRef.current = dirOut.camX;
          camYRef.current = dirOut.camY;
          if (dirOut.cameraMode !== cameraModeRef.current) {
            cameraModeRef.current = dirOut.cameraMode;
            setCameraMode(dirOut.cameraMode);
          }
          camDirtyFromDirector = true;
        }
        vsyncAccumulator -= STEP_MS;
      }

      renderer.render(
        ctx,
        worldRef.current,
        viewModeRef.current,
        cameraModeRef.current,
        camXRef.current,
        camYRef.current,
        hoverTileRef.current,
        focusTileRef.current,
        subtitleLangRef.current === 'en',
        directorRef.current.enabled
      );

      frameCounter++;
      if (frameCounter % 3 === 0) {
        renderMinimapNow();
      }
      if (frameCounter >= 10) {
        frameCounter = 0;
        setSummary(worldRef.current.getSummary());
        if (camDirtyFromDirector || directorRef.current.enabled) {
          setCamPos({ x: camXRef.current, y: camYRef.current });
          setAutoCamLabel(
            subtitleLangRef.current === 'en'
              ? directorRef.current.focusLabelEn
              : directorRef.current.focusLabelZh
          );
        }
        if (hoverTileRef.current) {
          setHoverInfo(
            worldRef.current.inspectTile(hoverTileRef.current.tx, hoverTileRef.current.ty)
          );
        }
      }

      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const handleSeedSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseSeedHex(seedInput);
    if (parsed === null) {
      setSeedError(true);
      return;
    }
    rebuildWithSeed(parsed);
  };

  const clientToWorldTile = (e: React.MouseEvent<HTMLCanvasElement>): { tx: number; ty: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const rx = Math.max(0, Math.min(0.9999, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(0.9999, (e.clientY - rect.top) / rect.height));

    if (cameraModeRef.current === CameraMode.GLOBAL_4X4) {
      return {
        tx: Math.floor(rx * GRID_W),
        ty: Math.floor(ry * GRID_H),
      };
    }
    return {
      tx: camXRef.current + Math.floor(rx * VIEW_TILES_W),
      ty: camYRef.current + Math.floor(ry * VIEW_TILES_H),
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    if (cameraModeRef.current === CameraMode.GLOBAL_4X4) {
      const tile = clientToWorldTile(e);
      if (tile) {
        jumpCameraToTile(tile.tx, tile.ty, true);
      }
      return;
    }

    dragStateRef.current = {
      active: true,
      moved: false,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCamX: camXRef.current,
      startCamY: camYRef.current,
    };
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const ds = dragStateRef.current;
    if (ds.active && cameraModeRef.current === CameraMode.LOCAL_8X8 && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const dxPx = e.clientX - ds.startClientX;
      const dyPx = e.clientY - ds.startClientY;
      if (Math.abs(dxPx) > 3 || Math.abs(dyPx) > 3) {
        ds.moved = true;
      }
      const dxTiles = Math.round((dxPx / rect.width) * VIEW_TILES_W);
      const dyTiles = Math.round((dyPx / rect.height) * VIEW_TILES_H);
      setCamera(ds.startCamX - dxTiles, ds.startCamY - dyTiles);
    }

    const tile = clientToWorldTile(e);
    if (tile && tile.tx >= 0 && tile.tx < GRID_W && tile.ty >= 0 && tile.ty < GRID_H) {
      hoverTileRef.current = tile;
      setHoverInfo(worldRef.current.inspectTile(tile.tx, tile.ty));
    }
  };

  const handleCanvasMouseUp = () => {
    dragStateRef.current.active = false;
  };

  const handleCanvasPointerLeave = () => {
    dragStateRef.current.active = false;
    hoverTileRef.current = null;
    setHoverInfo(null);
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#111514] text-[#E6E2D8]">
      {/* Compact Top Bar (All Chinese) */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-[#242D29] bg-[#161C1A] px-4 py-2">
        <div className="flex items-center gap-5 min-w-0">
          <h1 className="text-sm font-bold tracking-tight text-[#F4EFE4] whitespace-nowrap shrink-0">
            像素生态文明 · Artix-7 大世界原型
          </h1>

          {/* Compact Multi-Civilization Header Summary */}
          <div
            className="hidden xl:flex items-center gap-3.5 text-xs font-mono-tabular text-[#B8C4BC] overflow-hidden"
            aria-label="当前活跃文明实时人口"
          >
            {summary.tribes.slice(0, 6).map((t) => (
              <button
                key={t.tribe}
                type="button"
                onClick={() => jumpCameraToTile(t.capitalX, t.capitalY, true)}
                title={`点击定位 ${t.name}（${t.traitName} · ${t.language}）`}
                className="flex items-center gap-1.5 whitespace-nowrap hover:text-[#F4EFE4] cursor-pointer"
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 shrink-0 border border-black/40"
                  style={{ backgroundColor: TRIBE_SWATCH_HEX[t.tribe] }}
                />
                <span className="text-[#E6E2D8] font-sans font-medium">{t.name}</span>
                <span>{t.population}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <form onSubmit={handleSeedSubmit} className="flex items-center gap-1.5">
            <label htmlFor="lfsr-seed-input" className="text-xs text-[#98A69E] whitespace-nowrap">
              LFSR 种子
            </label>
            <input
              id="lfsr-seed-input"
              type="text"
              value={seedInput}
              onChange={(e) => {
                setSeedInput(e.target.value.toUpperCase());
                setSeedError(false);
              }}
              maxLength={10}
              spellCheck={false}
              aria-invalid={seedError}
              className={`w-24 rounded border bg-[#0E1211] px-2 py-1 font-mono-tabular text-xs text-[#F4EFE4] focus-visible:outline-2 focus-visible:outline-[#EDBE3E] ${
                seedError ? 'border-[#DE3C3C]' : 'border-[#313D37]'
              }`}
            />
            <button
              type="submit"
              title="使用该 32-bit 种子一键复现地图与演化历史"
              className="flex items-center gap-1 rounded border border-[#313D37] bg-[#1E2623] px-2.5 py-1 text-xs font-medium text-[#E6E2D8] hover:bg-[#27312D] focus-visible:outline-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" />
              <span>复现</span>
            </button>
          </form>

          <button
            type="button"
            onClick={() => setShowChronicle((v) => !v)}
            aria-pressed={showChronicle}
            className="hidden lg:flex items-center gap-1.5 rounded border border-[#313D37] bg-[#1E2623] px-2.5 py-1.5 text-xs font-medium text-[#E6E2D8] hover:bg-[#27312D] focus-visible:outline-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer"
          >
            {showChronicle ? (
              <PanelRightClose className="h-3.5 w-3.5 text-[#98A69E]" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5 text-[#98A69E]" />
            )}
            <span>世界进程</span>
          </button>

          <button
            type="button"
            onClick={() => setShowExport(true)}
            className="flex items-center gap-1.5 rounded bg-[#EDBE3E] px-3 py-1.5 text-xs font-semibold text-[#141013] hover:bg-[#F5CB56] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>导出参数与调色板</span>
          </button>
        </div>
      </header>

      {/* Middle Split: Left Pixel Terrarium + Live Chinese Subtitle | Right World Chronicle & Minimap */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main
          ref={stageRef}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-1.5 overflow-hidden bg-[#0D100F] p-2"
        >
          <div
            className="relative border border-[#2B3530] bg-[#141013] shadow-2xl"
            style={{ width: canvasSize.w, height: canvasSize.h }}
          >
            <canvas
              ref={canvasRef}
              width={SCREEN_W}
              height={SCREEN_H}
              data-testid="ecosystem-canvas"
              data-view-mode={viewMode}
              data-camera-mode={cameraMode}
              data-auto-cam={autoCamEnabled ? 'on' : 'off'}
              data-world-style={summary.worldStyle}
              data-cam-x={camPos.x}
              data-cam-y={camPos.y}
              data-seed={formatSeedHex(summary.seed)}
              data-pop={summary.totalPop}
              data-tribes={summary.activeTribeCount}
              data-tick={summary.tick}
              onMouseDown={handleCanvasMouseDown}
              onMouseMove={handleCanvasMouseMove}
              onMouseUp={handleCanvasMouseUp}
              onMouseLeave={handleCanvasPointerLeave}
              style={{ width: canvasSize.w, height: canvasSize.h }}
              className={`pixel-canvas block ${
                cameraMode === CameraMode.GLOBAL_4X4 ? 'cursor-pointer' : 'cursor-grab active:cursor-grabbing'
              }`}
            />
          </div>

          {/* Crisp 1-line Live Subtitle Caption + FPGA 5x7 English OSD Toggle */}
          <div
            style={{ maxWidth: canvasSize.w }}
            className="flex w-full items-center justify-between gap-2 px-1 text-xs text-[#D6D2C6]"
          >
            <div
              role="status"
              aria-live="polite"
              data-testid="live-subtitle"
              className="flex min-w-0 flex-1 items-center gap-2"
            >
              <span
                aria-hidden="true"
                className="h-2 w-2 shrink-0 border border-black/40"
                style={{ backgroundColor: TRIBE_SWATCH_HEX[summary.liveSubtitleTribe] }}
              />
              <span
                className={`truncate tracking-wide ${
                  subtitleLang === 'en' ? 'font-mono-tabular text-[11px] text-[#E6E2D8]' : 'font-normal'
                }`}
              >
                {subtitleLang === 'en' ? summary.liveSubtitleEn : summary.liveSubtitle}
              </span>
            </div>
            <button
              type="button"
              onClick={handleToggleSubtitleLang}
              aria-pressed={subtitleLang === 'en'}
              title="切换中文解说 / FPGA 原生 5×7 英文字幕 OSD 预览（仅占 475 B BRAM）"
              className={`shrink-0 whitespace-nowrap rounded border px-2 py-0.5 font-mono-tabular text-[11px] transition-colors focus-visible:outline-1 focus-visible:outline-[#EDBE3E] cursor-pointer ${
                subtitleLang === 'en'
                  ? 'border-[#EDBE3E] bg-[#2D2615] text-[#F8E2A2]'
                  : 'border-[#313D37] bg-[#181F1C] text-[#98A69E] hover:text-[#E6E2D8]'
              }`}
            >
              {subtitleLang === 'en' ? 'FPGA EN (5×7)' : '字幕: 中文 / FPGA EN'}
            </button>
          </div>
        </main>

        {showChronicle && (
          <div className="hidden lg:block h-full">
            <WorldChronicle
              summary={summary}
              cameraMode={cameraMode}
              autoCamEnabled={autoCamEnabled}
              autoCamLabel={autoCamLabel}
              camX={camPos.x}
              camY={camPos.y}
              subtitleLang={subtitleLang}
              minimapCanvasRef={minimapCanvasRef}
              onJumpCamera={jumpCameraToTile}
              onToggleCameraMode={toggleCameraMode}
              onFocusTile={handleFocusTile}
            />
          </div>
        )}
      </div>

      {/* Bottom Simulated AX7035B FPGA Hardware Console */}
      <HardwareConsole
        summary={summary}
        speed={currentSpeed}
        viewMode={viewMode}
        cameraMode={cameraMode}
        autoCamEnabled={autoCamEnabled}
        hoverInfo={hoverInfo}
        onKey1Reset={handleKey1Reset}
        onKey2Speed={handleKey2Speed}
        onKey3ReproLock={handleKey3ReproLock}
        onKey4ViewMode={handleKey4ViewMode}
        onToggleCameraMode={toggleCameraMode}
        onToggleAutoCam={toggleAutoCam}
      />

      {showExport && <ExportModal seed={summary.seed} onClose={() => setShowExport(false)} />}
    </div>
  );
}
