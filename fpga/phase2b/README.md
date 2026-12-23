# AX7035B Phase 2B autonomous simulation

The XC7A35T runs a MicroBlaze processor at the DDR3 controller's 100 MHz user clock. Its 16 KiB instruction cache and 8 KiB data cache serve the firmware and model state in the board's 256 MiB DDR3. The original `SimWorld` TypeScript rules are bundled as JavaScript and evaluated by a bare-metal QuickJS runtime on that processor. The canonical seed's tick-zero state is loaded with the firmware. No evolved world data or later golden state is embedded.

The processor executes the model's tick loop continuously. The map-counting, pheromone and territory passes use native C functions over the same typed arrays. The other simulation rules, including NPC interactions, births, deaths, wildlife, weather, civilization and World Tree evolution, execute the original model methods. The firmware calls the original `computeChecksum()` method and derives the renderer projection from the live model arrays. It sends CRC-protected delta packets over a UART connection internal to the FPGA fabric. The independent pixel-clock renderer commits them at vertical blank and confirms the resulting BRAM hash. A second UART exposes telemetry through the physical USB-UART bridge.

The HDMI output remains 1280x720 at 60 Hz. KEY4 selects the four validated map views, and the physical RESET button restores the global view without resetting the processor/DDR3. LED2 indicates that DDR3 calibration completed. The `FPGA SIM` OSD identifies this build. The simulation currently runs at the speed supported by the embedded runtime. The fixed-rate camera director, seed regeneration controls and persistent boot remain future integration steps.

## Build and start

From the repository root with Vivado 2026.1, its MicroBlaze cross compiler, Node and Git installed:

```powershell
vivado -mode batch -source fpga/phase2b/build_phase2b.tcl
.\scripts\build-phase2b-firmware.ps1
vivado -mode batch -source fpga/phase2b/program_phase2b.tcl
```

For bench verification, generate an independent reference on the PC. This reference is used only by the monitor and is never loaded into the FPGA.

```powershell
npx tsx scripts/phase2-export-packets.ts build/phase2b/reference 600 5
.\scripts\phase2b-monitor.ps1 -Port COM3 -UntilTick 600
```

In another terminal, load the ELF through the MicroBlaze Debug Module:

```powershell
xsdb fpga/phase2b/load_phase2b.tcl
```

The loader first verifies DDR3 reads and writes, then downloads `build/phase2b/firmware/siliconarium.elf` into memory, starts execution and disconnects the debugger. The monitor only reads UART data. Firmware loading is a one-time configuration operation for a powered board. The processor continues simulating when the monitor closes. Both the bitstream and firmware are volatile at this stage.

## Implementation references

- [ALINX AX7035B user manual](https://docs.alinx.com/wiki/AMD-Dev-Board/Artix-7/AX7035B/AX7035B-User-Manual.html) and the repository's copy of the board manual specify the DDR3 component, clock and pins. `ax7035b_mig.prj` adapts the DDR3 component configuration from the public [AX7035 BRAM/DDR3 example](https://github.com/CY0807/BRAM_DDR3_HDMI) to the AX7035B device and AXI bus.
- QuickJS sources are obtained in the ignored build directory from [the pinned upstream revision](https://github.com/bellard/quickjs/tree/6daaa0f12ac4614ffe81376f6f86cc962d4693e7) under the upstream MIT license. The firmware build disables OS thread-dependent Atomics and supplies bare-metal UART, memory allocation and UTC time stubs. The model does not depend on wall-clock time.
- The ROM snapshot exporter serializes the 115 typed arrays and scalar properties before the first simulation tick, and the bundled runtime restores their original prototypes. The host golden checkpoints are not included in the firmware.

## Initial hardware build and memory test

- Routed WNS +0.611 ns, WHS +0.039 ns; zero failing timing endpoints and zero routing errors across 22,552 routable nets. DRC completed with zero errors and 24 warnings.
- Utilization is 12,205 LUTs, 11,306 registers and 42.5 of 50 BRAM36-equivalent tiles (85%).
- JTAG bitstream download and MicroBlaze Debug Module discovery passed. DDR3 read-back passed at byte addresses `0x81000000`, `0x82000000`, `0x88000000`, and `0x8E000000`.
- During autonomous operation the operator confirmed that KEY4 switched to the local map, HDMI remained stable, and the population display updated. Pressing the physical RESET button restored the global view and the accumulated population/year while evolution continued.

## Autonomous world bench results (2026-12-23)

The processor advanced from tick zero to tick 600 in 512.54 seconds after the initial checkpoint (approximately 1.17 ticks/s). All 122 reported states (tick 0, tick 1 and each multiple of five through tick 600) matched the independent host reference for both the full simulation checksum and PPU map hash, as well as population, year and World Tree stage. The four canonical golden checkpoints also matched the active civilization count and World Tree vitality. The firmware reported zero faults or map retries. The debug connection had already been closed and the PC serial monitor only read telemetry throughout this run.

| Tick | Full checksum | PPU map hash | Population | Year | Civilizations | Tree stage | Tree vitality |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |
| 0 | B28B3F82 | CF282C2D | 50 | 0 | 5 | 0 | 90 |
| 60 | 9CF169D4 | 83A30287 | 55 | 0 | 5 | 0 | 103 |
| 240 | 55E87F9E | FE2987C4 | 76 | 1 | 5 | 0 | 148 |
| 600 | C9795A0E | B2CADCD8 | 126 | 3 | 5 | 1 | 267 |

The monitor exited after tick 600 and the firmware continued its autonomous loop. The local bench artifacts are `build/phase2b/siliconarium_phase2b.bit`, `build/phase2b/firmware/siliconarium.elf`, `build/phase2b/autonomous_checkpoints.json`, `build/phase2b/autonomous_uart.txt`, `build/phase2b/load.log` and the routed reports. The original 12 host model tests passed after extracting the native-compatible map-counting method.
