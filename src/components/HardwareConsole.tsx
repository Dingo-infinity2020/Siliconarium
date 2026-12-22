import React, { useState } from 'react';
import {
  ANIMAL_NAMES,
  BUILDING_NAMES,
  CameraMode,
  CelestialEvent,
  ELEVATION_NAMES,
  NpcState,
  RESOURCE_NAMES,
  ResourceType,
  ROLE_NAMES,
  SIM_RULES,
  TERRAIN_NAMES,
  TREE_SPECIES_NAMES,
  TREE_STAGE_NAMES,
  VIEW_MODE_NAMES,
  ViewMode,
  WEATHER_META,
  WORLD_TREE_STAGE_NAMES_ZH,
} from '../sim/constants';
import { SimSummary, TileInspectInfo } from '../sim/world';
import { SixDigitTube, TwoDigitTube } from './SevenSegment';

interface HardwareConsoleProps {
  summary: SimSummary;
  speed: number;
  viewMode: ViewMode;
  cameraMode: CameraMode;
  autoCamEnabled: boolean;
  hoverInfo: TileInspectInfo | null;
  onKey1Reset: () => void;
  onKey2Speed: () => void;
  onKey3ReproLock: () => void;
  onKey4ViewMode: () => void;
  onToggleCameraMode: () => void;
  onToggleAutoCam: () => void;
}

export const HardwareConsole: React.FC<HardwareConsoleProps> = ({
  summary,
  speed,
  viewMode,
  cameraMode,
  autoCamEnabled,
  hoverInfo,
  onKey1Reset,
  onKey2Speed,
  onKey3ReproLock,
  onKey4ViewMode,
  onToggleCameraMode,
  onToggleAutoCam,
}) => {
  const [tubeMode, setTubeMode] = useState<'pop_year' | 'tick'>('pop_year');

  // Authentic AX7035B active-low red user LEDs (LED1=F19, LED2=E21, LED3=D20, LED4=C20)
  const led1Run = speed > 0 && ((summary.tick >> 2) & 1) === 0;
  const led2AutoCam = autoCamEnabled;
  const led3ReproLock = summary.reproLock;
  const led4Alert =
    summary.celestialEvent !== CelestialEvent.NONE ||
    summary.locustActive ||
    summary.greatDroughtActive ||
    summary.activeFires > 0 ||
    summary.worldTreeWrath >= 45;

  const popStr = String(Math.min(999, summary.totalPop)).padStart(3, '0');
  const yearStr = String(summary.year % 1000).padStart(3, '0');
  const tickStr = String(summary.tick % 1000000).padStart(6, '0');

  const tubeDigits = tubeMode === 'pop_year' ? `${popStr}${yearStr}` : tickStr;
  const tubeDpIndex = tubeMode === 'pop_year' ? 2 : -1;
  const speedDigits = speed === 0 ? 'PA' : `${speed}X`;
  const speedLabel = speed === 0 ? '暂停' : `${speed}×`;

  return (
    <section
      aria-label="AX7035B 硬件仿真面板"
      className="w-full border-t border-[#26302B] bg-[#161C1A] px-4 py-2 select-none"
    >
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
        {/* Left: AX7035B Onboard KEY1 - KEY4 + Camera View Toggle */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onKey1Reset}
            className="group flex items-center gap-2 rounded-md border border-[#313D37] bg-[#1E2623] px-2.5 py-2 text-left transition-transform duration-100 hover:border-[#4D5F56] hover:bg-[#252F2B] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="font-mono-tabular text-xs font-semibold text-[#A3B0A8]">KEY1</span>
            <span className="text-sm font-medium text-[#F0ECE2]">重来</span>
            <span className="font-mono-tabular text-[11px] text-[#7D8C84]">[1]</span>
          </button>

          <button
            type="button"
            onClick={onKey2Speed}
            aria-pressed={speed !== 1}
            className={`group flex items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-transform duration-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer ${
              speed === 0
                ? 'border-[#C98A2C] bg-[#2D2417] text-[#F7D78C]'
                : speed > 1
                  ? 'border-[#4D7B57] bg-[#1E2D23] text-[#E6F4E8]'
                  : 'border-[#313D37] bg-[#1E2623] text-[#F0ECE2] hover:border-[#4D5F56] hover:bg-[#252F2B]'
            }`}
          >
            <span className="font-mono-tabular text-xs font-semibold text-[#A3B0A8]">KEY2</span>
            <span className="text-sm font-medium">加速 · {speedLabel}</span>
            <span className="font-mono-tabular text-[11px] text-[#7D8C84]">[2]</span>
          </button>

          <button
            type="button"
            onClick={onKey3ReproLock}
            aria-pressed={summary.reproLock}
            className={`group flex items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-transform duration-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer ${
              summary.reproLock
                ? 'border-[#E05246] bg-[#361B1A] text-[#FFD8D4]'
                : 'border-[#313D37] bg-[#1E2623] text-[#F0ECE2] hover:border-[#4D5F56] hover:bg-[#252F2B]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-2.5 w-2.5 rounded-xs border ${
                summary.reproLock
                  ? 'border-[#FF7B6B] bg-[#FF473E]'
                  : 'border-[#46544D] bg-[#141A18]'
              }`}
            />
            <span className="font-mono-tabular text-xs font-semibold text-[#A3B0A8]">KEY3</span>
            <span className="text-sm font-medium">
              {summary.reproLock ? '繁衍已锁' : '停止繁衍'}
            </span>
            <span className="font-mono-tabular text-[11px] text-[#7D8C84]">[3]</span>
          </button>

          <button
            type="button"
            onClick={onKey4ViewMode}
            className={`group flex items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-transform duration-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode !== ViewMode.STANDARD_25D
                ? 'border-[#4C82D8] bg-[#1A2536] text-[#DAE9FF]'
                : 'border-[#313D37] bg-[#1E2623] text-[#F0ECE2] hover:border-[#4D5F56] hover:bg-[#252F2B]'
            }`}
          >
            <span className="font-mono-tabular text-xs font-semibold text-[#A3B0A8]">KEY4</span>
            <span className="text-sm font-medium">视图 · {VIEW_MODE_NAMES[viewMode]}</span>
            <span className="font-mono-tabular text-[11px] text-[#7D8C84]">[4]</span>
          </button>

          <button
            type="button"
            onClick={onToggleCameraMode}
            aria-pressed={cameraMode === CameraMode.GLOBAL_4X4}
            className={`group flex items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-transform duration-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer ${
              cameraMode === CameraMode.GLOBAL_4X4
                ? 'border-[#EDBE3E] bg-[#2D2615] text-[#F8E2A2]'
                : 'border-[#313D37] bg-[#1E2623] text-[#F0ECE2] hover:border-[#4D5F56] hover:bg-[#252F2B]'
            }`}
          >
            <span className="text-sm font-medium">
              {cameraMode === CameraMode.GLOBAL_4X4 ? '镜头 · 全图 4×4' : '镜头 · 局部 8×8'}
            </span>
            <span className="font-mono-tabular text-[11px] text-[#7D8C84]">[M]</span>
          </button>

          <button
            type="button"
            onClick={onToggleAutoCam}
            aria-pressed={autoCamEnabled}
            data-testid="auto-cam-toggle"
            title="自动导播按固定 60Hz VSync 节奏巡览信息素热点并定期切全图总览（不随加速变快变慢），任意拖动/方向键自动切回手动"
            className={`group flex items-center gap-2 rounded-md border px-2.5 py-2 text-left transition-transform duration-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer ${
              autoCamEnabled
                ? 'border-[#78B04F] bg-[#1B2B1E] text-[#DCF5CE]'
                : 'border-[#313D37] bg-[#1E2623] text-[#C4CEC8] hover:border-[#4D5F56] hover:bg-[#252F2B]'
            }`}
          >
            <span className="text-sm font-medium">
              {autoCamEnabled ? '导播 · 自动' : '导播 · 手动'}
            </span>
            <span className="font-mono-tabular text-[11px] text-[#7D8C84]">[C]</span>
          </button>
        </div>

        {/* Right: Simulated AX7035B Onboard LED1-LED4 + 6-Digit 7-Segment Display + Speed Tube */}
        <div className="flex items-center gap-3">
          {/* Authentic AX7035B 4-LED Red Bank (F19 / E21 / D20 / C20) */}
          <div
            className="hidden sm:flex flex-col items-center rounded border border-[#242D29] bg-[#111614] px-2 py-1.5"
            aria-label="AX7035B 板载用户红灯 LED1 至 LED4"
            data-testid="ax7035b-leds"
          >
            <div className="flex items-center gap-2">
              {[
                { id: 'L1', pin: 'F19', tip: 'LED1 (F19) 演化心跳', on: led1Run },
                { id: 'L2', pin: 'E21', tip: 'LED2 (E21) 自动导播', on: led2AutoCam },
                { id: 'L3', pin: 'D20', tip: 'LED3 (D20) 繁衍锁', on: led3ReproLock },
                { id: 'L4', pin: 'C20', tip: 'LED4 (C20) 天象/灾情告警', on: led4Alert },
              ].map((led) => (
                <div
                  key={led.id}
                  title={led.tip}
                  className="flex flex-col items-center gap-0.5"
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-xs border transition-colors ${
                      led.on
                        ? 'border-[#FF8A7A] bg-[#FF3B30] shadow-[0_0_5px_rgba(255,59,48,0.85)]'
                        : 'border-[#332424] bg-[#241616]'
                    }`}
                  />
                  <span className="font-mono-tabular text-[9px] leading-none text-[#7D8C84]">
                    {led.id}
                  </span>
                </div>
              ))}
            </div>
            <span className="mt-1 font-mono-tabular text-[9px] leading-none text-[#6C7A72]">
              AX7035B LED
            </span>
          </div>
          <div className="flex flex-col items-end">
            <button
              type="button"
              onClick={() => setTubeMode((m) => (m === 'pop_year' ? 'tick' : 'pop_year'))}
              aria-label="切换六位数码管显示：人口与纪元或原始 Tick"
              title="点击切换数码管显示：人口.纪元 / 原始 Tick"
              className="cursor-pointer rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E]"
            >
              <SixDigitTube
                digits={tubeDigits}
                dpIndex={tubeDpIndex}
                color="red"
                label={`总人口 ${summary.totalPop}，当前纪元第 ${summary.year} 年，Tick ${summary.tick}`}
              />
            </button>
            <div className="mt-1 flex w-full items-center justify-between gap-3 px-0.5 text-[11px] text-[#98A69E] font-mono-tabular">
              {tubeMode === 'pop_year' ? (
                <>
                  <span>人口 {summary.totalPop} · 承载~{summary.ecologicalCapacity}</span>
                  <span>纪元 Y{summary.year}</span>
                </>
              ) : (
                <>
                  <span>TICK 计数</span>
                  <span>人口 {summary.totalPop} · Y{summary.year}</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-col items-center">
            <TwoDigitTube
              digits={speedDigits}
              color="amber"
              label={`当前演化倍速 ${speedLabel}`}
            />
            <span className="mt-1 text-[11px] text-[#98A69E] font-mono-tabular">
              倍速
            </span>
          </div>
        </div>
      </div>

      {/* Bottom slim hardware register / tile probe strip */}
      <div className="mx-auto mt-1.5 flex max-w-[1440px] flex-wrap items-center justify-between gap-2 border-t border-[#222B27] pt-1.5 text-xs text-[#98A69E]">
        <div className="flex items-center gap-2 font-mono-tabular truncate">
          {hoverInfo ? (
            <>
              <span className="text-[#D6D2C6]">
                {hoverInfo.regionName} ({hoverInfo.tx},{hoverInfo.ty})
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-[#79BFD4]">{WEATHER_META[hoverInfo.localWeather].name}</span>
              <span aria-hidden="true">·</span>
              <span>
                {TERRAIN_NAMES[hoverInfo.terrain]}·{ELEVATION_NAMES[hoverInfo.elevation] ?? '平原'}(H{hoverInfo.elevation})
              </span>
              {hoverInfo.resourceType !== 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      hoverInfo.resourceType === ResourceType.WORLD_TREE ? 'text-[#EDBE3E] font-semibold' : ''
                    }
                  >
                    {hoverInfo.resourceType === ResourceType.TREE && hoverInfo.treeStage !== -1
                      ? `${TREE_SPECIES_NAMES[hoverInfo.treeSpecies]}·${TREE_STAGE_NAMES[hoverInfo.treeStage]}(${hoverInfo.resourceAmt})`
                      : hoverInfo.resourceType === ResourceType.WORLD_TREE
                        ? `世界之树·Lv.${summary.worldTreeStage} ${WORLD_TREE_STAGE_NAMES_ZH[summary.worldTreeStage] ?? ''} (生机:${summary.worldTreeVitality}${summary.worldTreeWrath >= 20 ? ` 怒:${summary.worldTreeWrath}` : ''})`
                        : `${RESOURCE_NAMES[hoverInfo.resourceType]}(${hoverInfo.resourceAmt})`}
                  </span>
                </>
              )}
              {hoverInfo.building !== 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#EDBE3E]">
                    {BUILDING_NAMES[hoverInfo.building]}
                    {hoverInfo.owner !== 0 ? `(${hoverInfo.ownerName})` : ''}
                  </span>
                </>
              )}
              {hoverInfo.fire > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#FF7B3D]">火情:{hoverInfo.fire}</span>
                </>
              )}
              {hoverInfo.npcCount > 0 && hoverInfo.sampleNpcRole !== -1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E6E2D8]">
                    {hoverInfo.sampleNpcTribeName}
                    {hoverInfo.sampleNpcAge < SIM_RULES.npcChildAgeTicks
                      ? '幼童'
                      : ROLE_NAMES[hoverInfo.sampleNpcRole]}{' '}
                    {Math.floor(hoverInfo.sampleNpcAge / 30)}岁 血:{hoverInfo.sampleNpcHp} 体:
                    {hoverInfo.sampleNpcEnergy}
                    {hoverInfo.sampleNpcSick > 0 ? ' (染病)' : ''}
                    {hoverInfo.sampleNpcState === NpcState.REST ? ' (休整)' : ''}
                    {hoverInfo.sampleNpcState === NpcState.CELEBRATE ? ' (欢庆)' : ''}
                    {hoverInfo.sampleNpcState === NpcState.RAID ? ' (劫掠)' : ''}
                    {hoverInfo.sampleNpcState === NpcState.WORSHIP ? ' (朝圣)' : ''}
                    {hoverInfo.sampleNpcState === NpcState.EXPLOIT ? ' (盗采)' : ''}
                    {hoverInfo.npcCount > 1 ? ` (+${hoverInfo.npcCount - 1})` : ''}
                  </span>
                </>
              )}
              {hoverInfo.sampleAnimalSpecies !== -1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#9ED45D]">
                    {hoverInfo.sampleAnimalTribe !== 0
                      ? `${hoverInfo.sampleAnimalTribeName}${ANIMAL_NAMES[hoverInfo.sampleAnimalSpecies]}`
                      : ANIMAL_NAMES[hoverInfo.sampleAnimalSpecies]}
                  </span>
                </>
              )}
              {hoverInfo.hasBoatTribe !== 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#70B2FF]">
                    {hoverInfo.hasBoatTribeName}帆船
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>
                信息素 食:{hoverInfo.pherFood} 家:{hoverInfo.pherHomeMax} 险:{hoverInfo.pherDanger}
              </span>
            </>
          ) : viewMode === ViewMode.PHEROMONE_HEAT ? (
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 bg-[#9ED45D]" />
                食物信息素
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 bg-[#2E70E8]" />
                归巢信息素
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 bg-[#FF7B3D]" />
                危险信息素
              </span>
              <span className="text-[#78867E]">· 半分辨率 80×45 BRAM 压缩层</span>
            </div>
          ) : viewMode === ViewMode.LOCAL_WEATHER ? (
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 bg-[#9ED45D]" />
                和风
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 bg-[#79BFD4]" />
                细雨
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 bg-[#70B2FF]" />
                雷暴
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden="true" className="inline-block h-2 w-2 bg-[#FF7B3D]" />
                旱季
              </span>
              <span className="text-[#78867E]">· 8×5 区域气象锋面向东平流漂移</span>
            </div>
          ) : (
            <span>
              拖动或 WASD 漫游 160×90 大世界 · 按 C 切自动导播 · 按 M 切全图 · 1–4 对应 AX7035B 物理按键
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 font-mono-tabular text-[11px] text-[#7E8C84] whitespace-nowrap shrink-0">
          <span>160×90 大世界</span>
          <span aria-hidden="true">·</span>
          <span>640×360 → 1080p60 (3×)</span>
          <span aria-hidden="true">·</span>
          <span>32色 CLUT</span>
          <span aria-hidden="true">·</span>
          <span>LFSR32</span>
        </div>
      </div>
    </section>
  );
};
