import React, { useRef, useState } from 'react';
import { CloudLightning, CloudRain, Flame, Sun, Wind } from 'lucide-react';
import { TRIBE_SWATCH_HEX } from '../render/palette';
import {
  CELESTIAL_META,
  CameraMode,
  CelestialEvent,
  ChronicleEntry,
  DAY_PHASE_NAMES,
  GRID_H,
  GRID_W,
  VIEW_TILES_H,
  VIEW_TILES_W,
  WEATHER_META,
  WORLD_STYLE_NAMES,
  WORLD_TREE_STAGE_NAMES_ZH,
  WeatherType,
} from '../sim/constants';
import { SimSummary } from '../sim/world';

interface WorldChronicleProps {
  summary: SimSummary;
  cameraMode: CameraMode;
  autoCamEnabled: boolean;
  autoCamLabel: string;
  camX: number;
  camY: number;
  subtitleLang: 'zh' | 'en';
  minimapCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  onJumpCamera: (tx: number, ty: number, switchToLocal?: boolean) => void;
  onToggleCameraMode: () => void;
  onFocusTile: (tile: { tx: number; ty: number } | null) => void;
}

const WeatherIcon: React.FC<{ weather: WeatherType }> = ({ weather }) => {
  switch (weather) {
    case WeatherType.RAIN:
      return <CloudRain className="h-3.5 w-3.5 text-[#70B2FF] shrink-0" aria-hidden="true" />;
    case WeatherType.STORM:
      return <CloudLightning className="h-3.5 w-3.5 text-[#EDBE3E] shrink-0" aria-hidden="true" />;
    case WeatherType.BREEZE:
      return <Wind className="h-3.5 w-3.5 text-[#9ED45D] shrink-0" aria-hidden="true" />;
    case WeatherType.DROUGHT:
      return <Flame className="h-3.5 w-3.5 text-[#FF7B3D] shrink-0" aria-hidden="true" />;
    case WeatherType.CLEAR:
    default:
      return <Sun className="h-3.5 w-3.5 text-[#EDBE3E] shrink-0" aria-hidden="true" />;
  }
};

export const WorldChronicle: React.FC<WorldChronicleProps> = ({
  summary,
  cameraMode,
  autoCamEnabled,
  autoCamLabel,
  camX,
  camY,
  subtitleLang,
  minimapCanvasRef,
  onJumpCamera,
  onToggleCameraMode,
  onFocusTile,
}) => {
  const draggingRef = useRef(false);
  const [majorOnly, setMajorOnly] = useState(false);
  const domWeather = WEATHER_META[summary.dominantWeather];
  const [cClear, cBreeze, cRain, cStorm, cDrought] = summary.weatherCounts;
  const visibleChronicle = majorOnly
    ? summary.chronicle.filter((e) => e.major)
    : summary.chronicle;
  const ecoStatus =
    summary.ecologicalLoadPct >= 115
      ? { label: '生态危机', cls: 'text-[#DE3C3C]' }
      : summary.ecologicalLoadPct >= 95
        ? { label: '生态过载', cls: 'text-[#FF7B3D]' }
        : summary.ecologicalLoadPct >= 70
          ? { label: '生态平衡', cls: 'text-[#EDBE3E]' }
          : { label: '沃野丰饶', cls: 'text-[#9ED45D]' };

  const panFromMinimapEvent = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const el = minimapCanvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const tx = Math.floor(rx * GRID_W);
    const ty = Math.floor(ry * GRID_H);
    onJumpCamera(tx, ty, true);
  };

  return (
    <aside
      aria-label="世界进程与交互小地图"
      className="flex h-full w-[308px] shrink-0 flex-col border-l border-[#242D29] bg-[#141A18] text-[#E6E2D8]"
    >
      {/* Section 1: Interactive 160x90 World Minimap */}
      <div className="border-b border-[#222B27] px-3 py-2.5">
        <div className="mb-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <h2 className="text-xs font-semibold text-[#F4EFE4] whitespace-nowrap">大世界态势图</h2>
            <span className="font-mono-tabular text-[10px] text-[#9ED45D] truncate">
              {WORLD_STYLE_NAMES[summary.worldStyle].zh}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {summary.worldTreeX > 0 && (
              <button
                type="button"
                onClick={() => onJumpCamera(summary.worldTreeX, summary.worldTreeY, true)}
                title={`定位世界之树圣境 (${summary.worldTreeX},${summary.worldTreeY})`}
                className="font-mono-tabular text-[11px] text-[#9ED45D] hover:underline focus-visible:outline-1 focus-visible:outline-[#EDBE3E] cursor-pointer whitespace-nowrap"
              >
                世界树
              </button>
            )}
            <button
              type="button"
              onClick={onToggleCameraMode}
              className="font-mono-tabular text-[11px] text-[#EDBE3E] hover:underline focus-visible:outline-1 focus-visible:outline-[#EDBE3E] cursor-pointer whitespace-nowrap"
            >
              {cameraMode === CameraMode.GLOBAL_4X4 ? '切局部 8×8' : '切全图 4×4'}
            </button>
          </div>
        </div>

        <div className="relative overflow-hidden border border-[#2C3631] bg-[#0E1211]">
          <canvas
            ref={minimapCanvasRef}
            width={GRID_W}
            height={GRID_H}
            data-testid="world-minimap"
            onMouseDown={(e) => {
              draggingRef.current = true;
              panFromMinimapEvent(e);
            }}
            onMouseMove={(e) => {
              if (draggingRef.current) panFromMinimapEvent(e);
            }}
            onMouseUp={() => {
              draggingRef.current = false;
            }}
            onMouseLeave={() => {
              draggingRef.current = false;
            }}
            className="pixel-canvas block h-[144px] w-full cursor-pointer"
          />
        </div>

        <div className="mt-1 flex items-center justify-between gap-2 font-mono-tabular text-[10px] text-[#8E9B94]">
          <span className={`truncate ${autoCamEnabled ? 'text-[#9ED45D]' : ''}`}>
            {autoCamEnabled
              ? autoCamLabel
              : cameraMode === CameraMode.GLOBAL_4X4
                ? '全图总览 (160×90 全域演化)'
                : `视窗 (${camX},${camY})–(${camX + VIEW_TILES_W},${camY + VIEW_TILES_H})`}
          </span>
          <span className="shrink-0">点击切视角</span>
        </div>
      </div>

      {/* Section 2: Regional 40-Zone Weather & Living Ecology */}
      <div className="border-b border-[#222B27] px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <WeatherIcon weather={summary.dominantWeather} />
            <span className="text-xs font-semibold text-[#F4EFE4]">
              局部气象 · 主导{domWeather.name}
            </span>
          </div>
          <span className="font-mono-tabular text-[11px] text-[#8E9B94] whitespace-nowrap">
            第 {summary.year} 年 · {DAY_PHASE_NAMES[summary.dayPhase]}
          </span>
        </div>

        <div className="mt-1 flex items-center justify-between gap-1 font-mono-tabular text-[11px] text-[#98A69E] whitespace-nowrap">
          <span className="text-[#EDBE3E]">晴{cClear}</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#9ED45D]">风{cBreeze}</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#79BFD4]">雨{cRain}</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#70B2FF]">暴{cStorm}</span>
          <span aria-hidden="true">·</span>
          <span className="text-[#FF7B3D]">旱{cDrought}</span>
        </div>

        {/* Natural Ecological Carrying Capacity (humans + all wildlife!) */}
        <div className="mt-1 flex items-center justify-between gap-1 font-mono-tabular text-[11px] text-[#98A69E] whitespace-nowrap">
          <span>
            生灵 {summary.totalCreatures} / 承载 ~{summary.ecologicalCapacity}
          </span>
          <span className={ecoStatus.cls}>
            {ecoStatus.label} ({summary.ecologicalLoadPct}%)
          </span>
        </div>

        {/* World Events & Civic Landmarks */}
        <div className="mt-1 flex items-center justify-between gap-1 font-mono-tabular text-[11px] text-[#98A69E] whitespace-nowrap">
          <span>
            {summary.celestialEvent !== CelestialEvent.NONE ? (
              <span className="text-[#EDBE3E]">
                天象:{CELESTIAL_META[summary.celestialEvent].name}
              </span>
            ) : summary.locustActive ? (
              <span className="text-[#FF7B3D]">蝗虫突袭中</span>
            ) : summary.greatDroughtActive ? (
              <span className="text-[#FF7B3D]">大地干旱中</span>
            ) : summary.worldAtPeace ? (
              <span className="text-[#9ED45D]">万邦和平</span>
            ) : (
              <span className="text-[#DE3C3C]">列国纷争</span>
            )}
          </span>
          <span>
            堡{summary.castleCount} 医{summary.hospitalCount} 书{summary.libraryCount} 斗
            {summary.colosseumCount} 桥{summary.bridgeCount}
          </span>
        </div>

        <div className="mt-1 flex items-center justify-between gap-1 font-mono-tabular text-[11px] text-[#98A69E] whitespace-nowrap">
          <span>帆船 {summary.boatCount}</span>
          <span aria-hidden="true">·</span>
          <span>鹿{summary.deerCount} 狼{summary.wolfCount} 犬{summary.dogCount}</span>
          <span aria-hidden="true">·</span>
          <span className={summary.sickNpcs > 0 ? 'text-[#E866BA]' : ''}>
            疫{summary.sickNpcs}
          </span>
          <span aria-hidden="true">·</span>
          <span className={summary.activeFires > 0 ? 'text-[#FF7B3D]' : ''}>
            火{summary.activeFires}
          </span>
        </div>

        {/* Living World Tree Growth, Vitality, Worship & Wrath Telemetry */}
        {summary.worldTreeX > 0 && (
          <button
            type="button"
            onClick={() => onJumpCamera(summary.worldTreeX, summary.worldTreeY, true)}
            title={`世界之树（Lv.${summary.worldTreeStage} ${WORLD_TREE_STAGE_NAMES_ZH[summary.worldTreeStage] ?? ''}）· 生机:${summary.worldTreeVitality} · 已吸收生灵:${summary.worldTreeAbsorbed} · 朝拜:${summary.worldTreeOfferings} · 盗采:${summary.worldTreeExploits} · 震怒:${summary.worldTreeWrath}`}
            className="mt-1 flex w-full items-center justify-between gap-1 rounded-xs bg-[#18211D] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#B9C7BF] transition-colors hover:bg-[#1E2A25] focus-visible:outline-1 focus-visible:outline-[#EDBE3E] cursor-pointer whitespace-nowrap"
          >
            <span className="truncate">
              <span className="text-[#9ED45D]">
                圣树Lv.{summary.worldTreeStage} {WORLD_TREE_STAGE_NAMES_ZH[summary.worldTreeStage] ?? ''}
              </span>
              <span className="text-[#8E9B94]"> · 机{summary.worldTreeVitality}</span>
            </span>
            <span className="shrink-0">
              {summary.worldTreeWrath >= 35 ? (
                <span className="text-[#FF6B57] font-semibold">震怒{summary.worldTreeWrath}</span>
              ) : (
                <span className="text-[#EDBE3E]">
                  朝{summary.totalWorshippers} 盗{summary.totalExploiters} 坛{summary.shrineCount}
                </span>
              )}
            </span>
          </button>
        )}
      </div>

      {/* Section 3: Dynamic 4-6 Civilizations (Name, Monarch, Specialty, Language, Diplomacy) */}
      <div className="border-b border-[#222B27] px-3 py-2">
        <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-[#8E9B94]">
          <span>世界文明 ({summary.activeTribeCount})</span>
          <span className="font-mono-tabular">点击定位都城</span>
        </div>
        <div className="max-h-[218px] space-y-0.5 overflow-y-auto pr-0.5">
          {summary.tribes.map((t) => (
            <button
              key={t.tribe}
              type="button"
              onClick={() => onJumpCamera(t.capitalX, t.capitalY, true)}
              title={`${t.name} · ${t.traitName}（${t.traitDesc}）· 语言：${t.language} · 庇护所容量：${t.housingCap}`}
              className="flex w-full flex-col rounded-xs px-1.5 py-0.5 text-left transition-colors hover:bg-[#1C2522] focus-visible:outline-1 focus-visible:outline-[#EDBE3E] cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    aria-hidden="true"
                    className="h-2.5 w-2.5 shrink-0 border border-black/40"
                    style={{ backgroundColor: TRIBE_SWATCH_HEX[t.tribe] }}
                  />
                  <span className="font-semibold text-[#F0ECE2] truncate">
                    {subtitleLang === 'en' ? t.nameEn : t.name}
                  </span>
                  <span className="text-[10px] text-[#9ED45D] shrink-0">{t.traitName}</span>
                  {t.treeAttitude >= 22 && (
                    <span className="text-[10px] text-[#79BFD4] shrink-0">护树</span>
                  )}
                  {t.treeAttitude <= -22 && (
                    <span className="text-[10px] text-[#FF7B3D] shrink-0">盗木</span>
                  )}
                </div>
                <span className="font-mono-tabular text-[11px] text-[#D6D2C6] whitespace-nowrap shrink-0">
                  {t.population}人
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-1 pl-4 font-mono-tabular text-[10px] text-[#8E9B94] whitespace-nowrap">
                <span className="truncate">
                  {t.kingName ? (
                    <span className="text-[#EDBE3E]">
                      {subtitleLang === 'en' ? t.kingNameEn : `王:${t.kingName}`}
                    </span>
                  ) : (
                    `${t.language}·${t.era}`
                  )}
                </span>
                <span className="shrink-0">
                  {t.castles > 0 ? `堡${t.castles} ` : ''}
                  {t.shrines > 0 ? `坛${t.shrines} ` : ''}
                  {t.hospitals > 0 ? `医${t.hospitals} ` : ''}
                  {t.libraries > 0 ? `书${t.libraries} ` : ''}
                  {t.colosseums > 0 ? `斗${t.colosseums} ` : ''}
                  {t.arenas > 0 ? `场${t.arenas} ` : ''}
                  {t.boats > 0 ? `船${t.boats}` : ''}
                  {t.alliesCount > 0 ? ` 盟${t.alliesCount}` : ''}
                  {t.rivalsCount > 0 ? ` 敌${t.rivalsCount}` : ''}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Section 4: Scrollable World Historical Annals (All / Major Events Filter) */}
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-[#222B27] px-3 py-1.5">
          <h2 className="text-xs font-semibold text-[#F4EFE4]">世界编年录</h2>
          <div className="flex items-center gap-1 font-mono-tabular text-[10px]">
            <button
              type="button"
              onClick={() => setMajorOnly(false)}
              aria-pressed={!majorOnly}
              className={`rounded px-1.5 py-0.5 cursor-pointer transition-colors ${
                !majorOnly
                  ? 'bg-[#25302B] text-[#F4EFE4]'
                  : 'text-[#7D8C84] hover:text-[#D6D2C6]'
              }`}
            >
              全部
            </button>
            <button
              type="button"
              onClick={() => setMajorOnly(true)}
              aria-pressed={majorOnly}
              className={`rounded px-1.5 py-0.5 cursor-pointer transition-colors ${
                majorOnly
                  ? 'bg-[#2D2615] text-[#EDBE3E]'
                  : 'text-[#7D8C84] hover:text-[#EDBE3E]'
              }`}
            >
              重大史事
            </button>
          </div>
        </div>

        <ol
          className="min-h-0 flex-1 divide-y divide-[#1D2522] overflow-y-auto px-3"
          aria-label="世界历史进程编年录"
        >
          {visibleChronicle.map((entry: ChronicleEntry) => (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => onJumpCamera(entry.tx, entry.ty, true)}
                onMouseEnter={() => onFocusTile({ tx: entry.tx, ty: entry.ty })}
                onMouseLeave={() => onFocusTile(null)}
                onFocus={() => onFocusTile({ tx: entry.tx, ty: entry.ty })}
                onBlur={() => onFocusTile(null)}
                className="flex w-full items-start gap-2 py-1.5 text-left transition-colors hover:bg-[#1A221F] focus-visible:outline-1 focus-visible:outline-[#EDBE3E] cursor-pointer"
              >
                <span
                  aria-hidden="true"
                  className="mt-1.5 h-1.5 w-1.5 shrink-0"
                  style={{
                    backgroundColor: entry.major ? '#EDBE3E' : TRIBE_SWATCH_HEX[entry.tribe],
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2 font-mono-tabular text-[10px] text-[#7D8C84]">
                    <span className={entry.major ? 'text-[#EDBE3E]' : ''}>
                      第 {entry.year} 年{entry.major ? ' · 大事' : ''}
                    </span>
                    <span>
                      ({entry.tx},{entry.ty})
                    </span>
                  </div>
                  <p
                    className={`mt-0.5 text-[11px] leading-snug ${
                      entry.major ? 'text-[#F4EFE4]' : 'text-[#D6D2C6]'
                    } ${subtitleLang === 'en' ? 'font-mono-tabular text-[10px]' : ''}`}
                  >
                    {subtitleLang === 'en' ? entry.textEn : entry.text}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </aside>
  );
};
