# ALINX AX7035B 首次 FPGA 上板交接指南（Local Agent Handoff）

本文档面向接手本仓库进行 **Vivado 工程创建、RTL/混合架构实现、约束锁定与板级验证** 的本地工程 Agent 与 FPGA 开发者。所有硬件参数与引脚均已与开发板官方手册 `public/assets/aistudio/AX7035B_UG_1f855b43.pdf` 逐一核对。

### 2026-12-23 实板交接状态

- [Phase 0](../fpga/phase0/README.md) 基础外设、HDMI 彩条和复位通过；[Phase 1](../fpga/phase1/README.md) 静态地图、四种视图和数码管通过。当前实际 HDMI 模式为 1280×720@60 Hz。
- [Phase 2A](../fpga/phase2/README.md) 完成动态地图 BRAM、串口传输、LFSR 及独立地图校验，上板通过 21 个更新状态。
- [Phase 2B](../fpga/phase2b/README.md) 将原始仿真规则部署到 MicroBlaze + DDR3 上，通过嵌入式 QuickJS 和原生 C 地图计算自主运行。JTAG 一次性加载 bitstream 和 ELF 后，PC 只读取串口，不参与演化。实板 tick 0～600 的 122 个状态及四组黄金向量均匹配；KEY4 局部视图和运行中的物理 RESET 通过。
- 当前 FPGA 软核保持自主运行。构建与实测记录位于本机 `build/phase2b/`，源代码和复现步骤见 Phase 2B README。15 Hz 目标性能、自动导播、软核按键控制、新种子生成和 QSPI 断电自启动尚待后续接手。当前配置是易失性的，断电后需重新下载 bitstream 和 ELF。

---

## 一、目标板卡硬件规格速查（ALINX AX7035B）

| 资源项 | 规格参数 | 备注 |
| :--- | :--- | :--- |
| **FPGA 芯片** | `XC7A35T-2FGG484I`（Artix-7, 速度等级 -2, 工业级） | Vivado 建工程器件号：`xc7a35tfgg484-2` |
| **逻辑资源** | `33,280` Logic Cells / `5,200` Slices / `41,600` FFs / `90` DSP48E1 | — |
| **片上 BRAM** | **`1,800 Kb` = `50 × RAMB36E1` = `225 KB`** | v1.0 全片上估算仅需 **~145 KB（~64%）** |
| **片外 DDR3** | Micron `MT41J128M16HA-125`（`256 MB`, 16-bit, 400 MHz, BANK34） | v1.0 可不用；v2.0 软核/回放/网络缓冲充足 |
| **配置 Flash** | Numonyx `N25Q128`（128 Mbit / 16 MB QSPI x4） | 固化 `.bin`/`.mcs` 比特流 |
| **主晶振** | `50 MHz` 有源晶振 → **`Y18`**（全局时钟引脚） | 经 MMCM 倍频至 HDMI 像素时钟 |
| **HDMI1 输出** | BANK35 差分 `TMDS_33`（最高 `1080p@60Hz`） | `CLK=E1/D1`, `D0=G1/F1`, `D1=H2/G2`, `D2=K1/J1`, `OUT_EN=M6`（高有效） |
| **用户按键** | `KEY1=M13`, `KEY2=K14`, `KEY3=K13`, `KEY4=L13`, `RESET=F20` | **低电平有效**（需 20 ms 消抖） |
| **用户红灯** | `LED1=F19`, `LED2=E21`, `LED3=D20`, `LED4=C20` | **低电平点亮** |
| **6 位数码管** | 共阳极动态扫描：`DIG0..7 (A..G,DP)` + `SEL0..5` | **段选与位选均为低电平有效** |
| **USB-UART** | Silicon Labs CP2102GM：`RXD=G15`, `TXD=G16` | 调试串口 / 英文编年录实时输出 / 调参保底 |
| **千兆以太网** | 景略 `JL2121-N040I`（RGMII, 10/100/1000 Mbps） | v2.0 局域网实时调参核心通道（引脚见 XDC） |
| **温度传感器** | ON Semi `LM75` I2C：`SCL=M22`, `SDA=N22` | 读取环境温度低位作为真随机世界种子熵源 |
| **MicroSD 卡槽** | SPI / SD 模式（`CLK=N15`, `CMD=P15`, `DAT0=P16`, `DAT3=N13`） | 预留用于保存世界快照与编年录 |

> 完整 Vivado 引脚约束文件已预先生成在：**`fpga/constraints/ax7035b_top.xdc`**。

---

## 二、仓库关键文件与黄金模型映射

```text
├── src/
│   ├── sim/
│   │   ├── constants.ts        # 所有网格尺寸、枚举、规则常量、阈值（硬件常数单一事实源）
│   │   ├── lfsr.ts             # 32-bit Galois LFSR (poly 0xD0000001, default seed 0x7A35B001)
│   │   ├── world.ts            # 160x90 纯整数确定性仿真内核（地形/生态/世界树/外交/气象/NPC）
│   │   ├── director.ts         # 固定 60Hz VSync 节拍自动导播状态机（不随仿真倍速变化）
│   │   └── world.test.ts       # 12 项确定性与硬件约束单元测试（npm test）
│   └── render/
│       ├── palette.ts          # 严格 32 色索引 CLUT（含 RGB888 / RGB565 / RGB444）
│       ├── tiles.ts            # 8x8 背景块 + 57+ 个 2.5D OAM 精灵（含 5 阶段世界树与祭坛）
│       ├── font5x7.ts          # 475 B 5x7 可打印 ASCII 像素字库（用于 HDMI 英文 OSD 字幕）
│       ├── renderer.ts         # 640x360 索引帧渲染参考（含邻接融合陡峭山脉算法）
│       └── exportSpec.ts       # 硬件资源预算与导出规格生成器
├── scripts/
│   └── export-fpga-rom.ts      # 一键导出 .mem ROM 文件与黄金校验向量（npm run export:fpga）
├── fpga/
│   ├── constraints/
│   │   └── ax7035b_top.xdc     # 已核对 AX7035B 引脚与时序约束文件
│   └── rom/                    # 由 npm run export:fpga 自动生成（可直接 $readmemh 加载）
│       ├── palette32_rgb888.mem
│       ├── palette32_rgb565.mem
│       ├── tiles8x8.mem & tiles8x8_meta.json
│       ├── sprites25d.mem & sprites25d_meta.json
│       ├── font5x7_ascii.mem
│       ├── initial_world_7A35B001.mem   # 160x90 40-bit 位压缩初始地图（Phase 1 静态出图直接用）
│       ├── golden_vectors_7A35B001.json # Tick 0/60/240/600 确定性校验向量
│       └── fpga_spec_7A35B001.json      # 完整机器可读规格表
├── docs/
│   ├── GAME_DESIGN_AND_ROADMAP.md       # v1.0 冻结设计 + v2.0 时代/灭绝/24h寿命/局域网调参蓝图
│   └── FPGA_BRINGUP_HANDOFF.md          # 本文档
└── public/assets/aistudio/AX7035B_UG_1f855b43.pdf  # 开发板官方用户手册原件
```

---

## 三、架构选型建议：纯 RTL vs 混合架构（强烈推荐后者用于长期演进）

由于本项目已明确 **v1.0 先快速点亮 HDMI 1080p60**、**v2.0 要扩展自主时代树、随机灭绝事件、24h 倒计时及 JL2121 局域网实时调参**，建议在 XC7A35T 上优先采用 **Hybrid 混合架构（RTL PPU + 软核仿真引擎）**：

1. **纯 RTL 视频管线（确定性 60fps，零掉帧）**
   - **MMCM 时钟树**：`50 MHz (Y18)` → `148.5 MHz`（1080p60 像素时钟）+ `742.5 MHz`（5× TMDS OSERDES2 串行时钟）+ `50/75 MHz`（逻辑与系统总线时钟）。
   - **扫描线型 Ping-Pong PPU（无整帧 640×360 帧缓冲！）**：
     - 内部渲染分辨率 `640×360`，硬件行列计数器各自除以 `3`（`px = h_cnt / 3`, `py = v_cnt / 3`，实际用 `mod-3` 计数器零除法实现！）直接整数 `3×` 放大到 `1920×1080@60Hz`。
     - 仅需 **2 行 × 640 × 5-bit（~1.28 KB BRAM）** 乒乓行缓冲：当前扫描线读缓冲 A 查 `32×24-bit CLUT` 输出 RGB888 → TMDS 编码器；同时行渲染器提前绘制下一条 `py+1` 逻辑行写入缓冲 B。
   - **硬件外设驱动**：4 按键消抖、4 LED（高/低有效注意取反）、6 位数码管（~1 kHz 动态扫描共阳极）、5×7 ASCII OSD 底部英文字幕条（直接读 `font5x7_ascii.mem`）。
2. **仿真内核（两种路线任选）**
   - **路线 A（Hybrid 推荐：VexRiscv / PicoRV32 / MicroBlaze 软核 + 共享双端口 BRAM）**：
     - 将 `src/sim/lfsr.ts`、`src/sim/world.ts`、`src/sim/director.ts` 1:1 翻译为纯定点数 C（零 `float`/零 `malloc`，全部静态数组），跑在软核上（每帧仅需更新 15 Hz 仿真步，CPU 算力绰绰有余！）。
     - 共享双端口 BRAM（`tile_bram[14400]`, `oam_sprite_list`, `osd_text_buf[96]`）在 VBlank 期间与 RTL PPU 同步。
     - **最大优势**：首次上板周期缩短 5–10 倍；v2.0 加石器→工业时代、陨石坑、24h 倒计时和 JL2121 局域网 UDP/HTTP 调参几乎全部是 C 代码迭代，无需反复重做复杂 RTL 状态机！
   - **路线 B（纯 RTL 硬核路线）**：
     - 严格按下方 40-bit 网格 BRAM 与 24-byte NPC SoA 内存布局，用多周期硬件 FSM 在每帧 VBlank + 活动期后台顺序遍历 `1024` NPC 与 `14400` 格子；适合追求极致纯 Verilog 工程教学展示。

---

## 四、核心数据结构位域规范（与 `initial_world_7A35B001.mem` 对齐）

### 4.1 40-bit 世界格子 BRAM 位域（`14,400 × 40-bit = 72.0 KB`）

`scripts/export-fpga-rom.ts` 导出的 `initial_world_7A35B001.mem` 严格按以下 40-bit（10 位十六进制）格式打包每一格 `(x, y)`（行优先索引 `idx = y * 160 + x`）：

| 位域 | 位宽 | 字段名 | 取值范围与含义 |
| :--- | :--- | :--- | :--- |
| `[2:0]` | 3-bit | `terrain` | `0`深海 `1`浅海 `2`沙滩 `3`草地 `4`沃土 `5`山岩 |
| `[5:3]` | 3-bit | `elevation` | `0..7`（`4`丘陵 `5`高地 `6`陡峭岩壁 `7`高脊雪顶） |
| `[8:6]` | 3-bit | `resourceType` | `0`无 `1`林木 `2`浆果 `3`矿脉 `4`树桩 `5`世界之树 |
| `[12:9]` | 4-bit | `resourceAmt` | `0..15` 资源储量 |
| `[14:13]` | 2-bit | `treeSpecies` | `0`橡树 `1`寒松 `2`金枫 `3`樱花 |
| `[19:15]` | 5-bit | `building` | `0..17`（`0`无 `1`路 `2`图腾 `3`农田 `4`木屋 `5`议事厅 `6`栅栏 `7`哨塔 `8`码头 `9`桥 `10`城堡 `11`护城河 `12`运动场 `13`剧场 `14`医馆 `15`图书馆 `16`斗兽场 `17`圣树祭坛） |
| `[22:20]` | 3-bit | `owner` | `0`无主 `1..6` 归属文明 ID |
| `[25:23]` | 3-bit | `territory` | `0`中立 `1..6` 领土归属文明 ID |
| `[29:26]` | 4-bit | `territoryStr` | 领土强度高 4 位（`territoryStr >> 4`） |
| `[32:30]` | 3-bit | `fire` | 火情等级（`0`无火 `1..7`） |
| `[36:33]` | 4-bit | `stageOrGrowth` | 林木年龄段（`0..3`）/ 农田生长度（`0..15`） |
| `[38:37]` | 2-bit | `decorVariant` | `0..3` 地表花草/纹理变体 |
| `[39]` | 1-bit | `roadWearFlag` | 踩踏成路标记 |

### 4.2 32-bit Galois LFSR 硬件参考（Verilog 1:1 等价）

```verilog
// 对应 src/sim/lfsr.ts (LFSR_POLY_MASK = 32'hD0000001, DEFAULT_SEED = 32'h7A35B001)
wire lsb = lfsr_reg[0];
wire [31:0] lfsr_next = (lfsr_reg >> 1) ^ (lsb ? 32'hD0000001 : 32'h0);
```

### 4.3 按键、LED 与数码管硬件语义映射

- **按键（低有效，需消抖 + 上升/下降沿检测）**：
  - `RESET (F20)`：硬件全局异步复位、同步释放
  - `KEY1 (M13)`：生成新世界种子重来（若接 LM75 温度传感器，可混入当前温度 LSB + 自由运行计数器）
  - `KEY2 (K14)`：循环切换演化倍速 `1× → 2× → 4× → 8× → 暂停 → 1×`
  - `KEY3 (K13)`：切换「繁衍锁」（锁定时屏蔽所有新建人口）
  - `KEY4 (L13)`：循环切换视图模式 `2.5D像素 → 信息素热力 → 文明领土 → 局部气象`（长按 > 0.8s 建议复用为切换局部 8×8 / 全图 4×4 或自动导播开关！）
- **用户红灯（低有效点亮）**：
  - `LED1 (F19)`：仿真心跳闪烁（暂停常灭）
  - `LED2 (E21)`：自动导播激活常亮
  - `LED3 (D20)`：繁衍锁激活常亮
  - `LED4 (C20)`：天象 / 蝗灾 / 大旱 / 火情 / 世界树震怒告警常亮
- **6 位数码管（共阳极，低有效）**：
  - 默认显示 `[总人口 3位].[当前纪元年 3位]`（中间第 3 位数码管 `SEL3` 点亮小数点 `DP`）；例：`087.001` 表示总人口 87、第 1 年。

---

## 五、分阶段首次上板检查清单（Phase 0 → Phase 4）

请本地 Agent 严格按以下里程碑渐进推进，每一阶段单独在实板上验证通过后再进入下一阶段：

- [ ] **Phase 0 · 开发板基础点亮（Board Sanity）**
  - 使用 `fpga/constraints/ax7035b_top.xdc` 建立 Vivado 工程（器件 `xc7a35tfgg484-2`）。
  - 例化 Clocking Wizard（50 MHz → `148.5 MHz` + `742.5 MHz`），输出 HDMI 1080p60 彩条信号（注意拉高 `hdmi_out_en = 1'b1` 启用 HDMI +5V 供电！）。
  - 验证 `KEY1–4` 消抖控制 `LED1–4`，`6 位数码管` 稳定无鬼影显示 `7035.01`。
- [ ] **Phase 1 · 静态大世界 PPU 渲染上板（Static World Bring-up）**
  - 运行 `npm run export:fpga` 确认 `fpga/rom/*.mem` 为最新。
  - 将 `palette32_rgb888.mem`、`tiles8x8.mem`、`sprites25d.mem`、`font5x7_ascii.mem`、`initial_world_7A35B001.mem` 加载至片上 BRAM。
  - 实现 `640×360` 乒乓双行 PPU + `3×` 整数放大至 `1920×1080@60Hz`，在显示器上看到种子 `0x7A35B001` 的「月牙环海」静态像素世界、连绵陡峭山脉与世界之树，并用 `KEY4` 切换视角验证。
  - 验证底部 5×7 ASCII 英文 OSD 字幕条清晰可读。
- [ ] **Phase 2 · 仿真内核上板与黄金向量逐位校验（Golden-Vector Parity）**
  - 集成仿真内核（推荐 VexRiscv / MicroBlaze 运行 1:1 定点 C 端口，或纯 RTL 引擎）。
  - 以种子 `0x7A35B001` 运行至 `tick = 0, 60, 240, 600`，将计算出的 `checksum`、`totalPop`、`activeTribeCount`、`worldTreeStage`、`worldTreeVitality` 通过 CP2102 USB-UART 打印，与 `fpga/rom/golden_vectors_7A35B001.json` 逐项比对一致。
  - 接入 `AutoCameraDirector` 固定 60 Hz VSync 自动导播，确认调至 `8×` 加速时镜头平移速度与全图切换节拍**纹丝不变**。
- [ ] **Phase 3 · 固化 QSPI Flash 与稳定烤机**
  - 生成 `.bin` 固化至板载 `N25Q128` QSPI Flash，断电重启自启动 HDMI 1080p60 演示。
  - 连续运行 1 小时验证零内存泄漏、零死锁、生态自然平衡。
- [ ] **Phase 4 · 联网调参与 v2.0 深层演化**
  - 取消 `ax7035b_top.xdc` 中 JL2121 千兆以太网引脚注释，接入 `docs/GAME_DESIGN_AND_ROADMAP.md` 定义的 `UDP 7035` / HTTP 局域网调参寄存器协议。
  - 迭代实现 v2.0 自主时代树、灭绝事件与 24 小时世界寿命强制终局机制。

---

## 六、本地 Agent 常用指令

```bash
npm install              # 安装 PC 原型与导出工具依赖
npm run dev              # 启动 PC 黄金原型 (http://localhost:3000)
npm test                 # 运行 12 项确定性、地形、世界树与 BRAM 预算单元测试
npm run lint             # TypeScript 严格静态检查
npm run export:fpga      # 重新生成 fpga/rom/*.mem 与 golden_vectors_7A35B001.json
```
