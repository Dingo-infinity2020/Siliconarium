# 像素生态文明沙盒 · Artix-7 FPGA 原型与上板工程包

面向 **ALINX AX7035B（Xilinx Artix-7 `XC7A35T-2FGG484I`）** 打造的纯整数、32 色索引调色板、640×360 → 1080p60（3× 整数放大）像素生态文明演化沙盒 PC 黄金参考模型与 FPGA 首次上板交接套件。

---

## 快速开始

```bash
# 1. 安装依赖
npm install

# 2. 启动浏览器实时可视化黄金模型 (http://localhost:3000)
npm run dev

# 3. 运行确定性、地形连通性、世界树机制与 XC7A35T BRAM 预算单元测试
npm test

# 4. 一键导出 Vivado 可直接 $readmemh 加载的 ROM (.mem) 与黄金校验向量
npm run export:fpga
```

---

## 项目核心文档（交接必读）

- **首次 FPGA 上板交接指南（Local Agent 必读）**：[`docs/FPGA_BRINGUP_HANDOFF.md`](docs/FPGA_BRINGUP_HANDOFF.md)  
  包含 AX7035B 官方板卡规格核对、推荐 Hybrid/RTL 架构、40-bit 地图位域定义、LFSR32 等价 Verilog、Phase 0–4 分阶段上板检查清单。
- **游戏设计文档与 v2.0 演进路线图**：[`docs/GAME_DESIGN_AND_ROADMAP.md`](docs/GAME_DESIGN_AND_ROADMAP.md)  
  包含 v1.0 冻结基线，以及下一代 v2.0 深度系统规划：**NPC 自主文明时代跃迁（石器→用火→钢铁改造自然→工业→未知分支）、全阶段随机灭绝事件、24 小时宇宙硬寿命强制毁灭机制、以及基于 AX7035B 板载 JL2121 千兆以太网的局域网实时调参寄存器协议**。
- **Vivado 引脚与时序约束文件**：[`fpga/constraints/ax7035b_top.xdc`](fpga/constraints/ax7035b_top.xdc)
- **导出的 FPGA ROM 与黄金校验向量**：[`fpga/rom/`](fpga/rom/)
- **开发板官方用户手册**：[`public/assets/aistudio/AX7035B_UG_1f855b43.pdf`](public/assets/aistudio/AX7035B_UG_1f855b43.pdf)

---

## 核心硬件约束红线（v1.0 上板基线）

- **目标器件**：`xc7a35tfgg484-2`（50 × 36Kb BRAM = 225 KB；当前 v1.0 估算占用 **~145 KB / 225 KB**）
- **视频管线**：`640×360` 内部逻辑帧 → 乒乓双行缓冲 PPU → `3×` 整数放大至 HDMI1 `1920×1080@60Hz`
- **色彩与运算**：严格 **32 色索引 CLUT**（零渐变/零抗锯齿/零透明混合）、纯整数 + 32-bit Galois LFSR（`0x80200003`）
- **物理交互**：完整映射 AX7035B 板载 `KEY1–KEY4`、`RESET`、`LED1–LED4` 与 `6 位数码管`
