# AX7035B Phase 1 static world

The Phase 1 bitstream uses the validated Artix-7 720p60 DVI-compatible output. It renders a 640x360 logical image and repeats each logical pixel 2x2. The design reads the existing 40-bit seed `0x7A35B001` map, 32-color CLUT, terrain and sprite ROMs, and 5x7 ASCII font. It uses two 640x5-bit scanline buffers.

The Node exporter, `scripts/export-phase1-assets.mjs`, derives neighbor flags and per-scanline sprite spans from the canonical map and sprite metadata. The FPGA reads the sprite ROM, composites transparent and tribe-dyed pixels in painter order, and renders a complete new line ahead of scanout. No frame image is stored. The local view is centered on the initial World Tree at tile (72,50), with camera origin (32,28). The global view uses macro landmarks and the local view uses detailed anchored sprites. The map represents tick zero; live NPC, wildlife, weather and civilization evolution are for subsequent simulation integration.

## Build and program

With Node and Vivado installed and Artix-7 support present, run these from the repository root.

```powershell
vivado -mode batch -source fpga/phase1/build_phase1.tcl
vivado -mode batch -source fpga/phase1/program_phase1.tcl
```

The scripts generate derived assets and a project under `build/phase1`, run synthesis, place and route, write timing and DRC reports, and produce `siliconarium_phase1.bit`. Programming uses JTAG volatile configuration.

## Test controls

- KEY4 cycles through four modes at vertical blank: global 4x4, local 8x8, global territory, local territory.
- The seven-segment display shows the initial population and year from the golden vector, `050.000`.
- LED1 is the board heartbeat. LED4 lights on a scanline underrun or while KEY4 is pressed.
- The serial port at 115200 baud, 8N1, emits `SILICONARIUM P1 720P M=0 U=0`. `M` is the active view (0-3). `U` is sticky scanline-underrun status, cleared by RESET.
- The RESET button returns to the default global view. Cycling power reloads the board's existing Flash configuration.

The `tests/world_video_tb.sv` behavioral test exercises the actual pixel pipeline, four view changes, all 640x360 logical pixels in each frame, palette validity and the scanline deadline. It writes PPM previews of the four views. The canonical ROM export was rerun and the committed map, palette, tiles, sprites, font and golden vectors were confirmed identical.

## AX7035B bench results (2026-12-22)

- Vivado 2026.1: synthesis, routing, bitstream generation and JTAG programming passed. WNS +5.177 ns, WHS +0.115 ns; zero DRC checks and zero routing errors.
- The design uses 771 LUTs, 545 registers and 43.5 of 50 BRAM36-equivalent tiles (87%). The statically derived OAM spans and neighbor cache are the primary opportunities to reclaim memory for the simulation engine.
- All four views passed the 230,400-logical-pixel behavioral test without underrun. The operator confirmed the map, four view changes, `050.000` and RESET recovery on the board. Fifty-one UART samples during view changes reported M=0-3 and U=0; the reset capture reported M=0 U=0 after reset.
