import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { buildFpgaExportSpec } from '../render/exportSpec';
import { PALETTE_32 } from '../render/palette';

interface ExportModalProps {
  seed: number;
  onClose: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({ seed, onClose }) => {
  const [copied, setCopied] = useState(false);

  const spec = useMemo(() => buildFpgaExportSpec(seed), [seed]);
  const jsonText = useMemo(() => JSON.stringify(spec, null, 2), [spec]);

  const handleDownload = () => {
    const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `artix7_pixel_civ_${spec.meta.currentSeedHex}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(jsonText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored gracefully
    }
  };

  const bramPercent = Math.round(
    (spec.bramBudgetBytes.totalEstimatedBytes * 100) /
      spec.bramBudgetBytes.xc7a35tTotalBramBytes
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[86vh] w-full max-w-3xl flex-col rounded-lg border border-[#313D37] bg-[#161C1A] text-[#E6E2D8] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#26302B] px-5 py-3.5">
          <div>
            <h2 id="export-modal-title" className="text-base font-semibold text-[#F4EFE4]">
              导出 FPGA 参数、32 色调色板与 2.5D OAM 精灵 ROM
            </h2>
            <p className="mt-0.5 text-xs text-[#98A69E] font-mono-tabular">
              {spec.meta.targetDevice} · {spec.meta.internalResolution} · 预估 BRAM{' '}
              {(spec.bramBudgetBytes.totalEstimatedBytes / 1024).toFixed(1)} KB / 225 KB ({bramPercent}%)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭导出窗口"
            className="rounded p-1.5 text-[#98A69E] hover:bg-[#232C28] hover:text-[#F4EFE4] focus-visible:outline-2 focus-visible:outline-[#EDBE3E] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Palette 32 Swatches */}
        <div className="border-b border-[#26302B] px-5 py-3.5">
          <div className="mb-2 flex items-center justify-between text-xs text-[#98A69E]">
            <span>32 色硬件索引调色板 (CLUT 0–31)</span>
            <span className="font-mono-tabular">含 RGB888 / RGB565 / RGB444</span>
          </div>
          <div className="grid grid-cols-8 gap-1.5 sm:grid-cols-16">
            {PALETTE_32.map((c) => (
              <div
                key={c.index}
                title={`#${c.index} ${c.name} ${c.hex} (${c.rgb565})`}
                className="flex flex-col items-center gap-0.5"
              >
                <div
                  className="h-5 w-full rounded-xs border border-black/40"
                  style={{ backgroundColor: c.hex }}
                />
                <span className="font-mono-tabular text-[10px] text-[#8E9B94]">
                  {c.index.toString().padStart(2, '0')}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* AX7035B Pinout & Onboard Peripheral Reference Strip */}
        <div className="border-b border-[#26302B] bg-[#121715] px-5 py-2 font-mono-tabular text-[11px] text-[#A8B6AE] flex flex-wrap items-center justify-between gap-2">
          <span>
            AX7035B 引脚已内嵌: GCLK1={spec.ax7035bBoardSpec.clockOsc50MhzPin} · KEY1–4=M13/K14/K13/L13 · LED1–4=F19/E21/D20/C20
          </span>
          <span className="text-[#79BFD4]">
            纯片上 BRAM 运行 · 256MB DDR3 / 16MB QSPI / LM75 / UART 全预留
          </span>
        </div>

        {/* JSON Preview */}
        <div className="min-h-0 flex-1 overflow-auto bg-[#0E1211] px-5 py-3.5">
          <pre className="font-mono-tabular text-xs leading-relaxed text-[#C7D3CC] whitespace-pre">
            {jsonText.slice(0, 6800)}
            {jsonText.length > 6800 ? '\n... (下载完整 JSON 查看全部 AX7035B XDC 引脚、8×8 地面瓦片与 2.5D OAM 精灵矩阵)' : ''}
          </pre>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-between gap-3 border-t border-[#26302B] px-5 py-3.5">
          <span className="text-xs text-[#8E9B94] font-mono-tabular">
            {Object.keys(spec.tiles8x8).length} 瓦片 + {Object.keys(spec.sprites25d).length} 精灵 + AX7035B 引脚表 + 5×7 字体 ({spec.bramBudgetBytes.asciiFont5x7Rom} B)
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1.5 rounded-md border border-[#34423C] bg-[#1E2623] px-3.5 py-2 text-xs font-medium text-[#E6E2D8] hover:bg-[#27312D] focus-visible:outline-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-[#78B04F]" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? '已复制 JSON' : '复制 JSON'}</span>
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="flex items-center gap-1.5 rounded-md bg-[#EDBE3E] px-4 py-2 text-xs font-semibold text-[#141013] hover:bg-[#F5CB56] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#EDBE3E] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>下载 JSON</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
