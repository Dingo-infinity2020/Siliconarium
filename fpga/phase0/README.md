# AX7035B Phase 0

This initial hardware test uses `phase0_top`, the repository's AX7035B pin constraints, and the `xc7a35tfgg484-2` part. Its video test uses 1280×720 at 60 Hz with a 74.25 MHz pixel clock and a 371.25 MHz DDR serializer clock. The video is a fixed-mode DVI-compatible signal over HDMI1 (HDMI O/J6).

## Build and program

Run the following from the repository root with a Vivado installation that includes Artix-7 device support.

```powershell
vivado -mode batch -source fpga/phase0/build_phase0.tcl
vivado -mode batch -source fpga/phase0/program_phase0.tcl
```

The build script generates the Vivado project, timing and utilization reports, DRC report, and `build/phase0/siliconarium_phase0.bit`. It requires nonnegative setup and hold slack before generating the bitstream. The programming script selects an XC7A35T over JTAG and configures its volatile FPGA fabric.

## Board checks

- The display shows eight vertical color bars in white, yellow, cyan, green, magenta, red, blue, and black.
- LED1 blinks once per second. Holding KEY1 forces LED1 on. KEY2 through KEY4 light the corresponding LEDs while pressed, with 20 ms debounce.
- The seven-segment display reads `7035.01`.
- The CP2102N UART sends `SILICONARIUM P0 720P` approximately once per second at 115200 baud, 8N1.
- RESET restarts the tests.

The behavioral testbench in `tests/phase0_tb.sv` checks control and data TMDS symbols, running disparity, and the complete 720p frame timing. `tests/phase0_io_tb.sv` checks UART framing, the six-digit scan, and key debounce with a simulation-only video stub. Implementation and board-level video validation are required before using the design as the basis for the world renderer.

## AX7035B bench results (2026-12-22)

- Vivado 2026.1, `xc7a35tfgg484-2`: synthesis, routing, bitstream generation and JTAG configuration succeeded. Routed WNS +9.124 ns, WHS +0.117 ns, zero failing timing endpoints, zero DRC checks and zero routing errors.
- Resources: 208 LUTs, 248 slice registers, 8 OSERDESE2 instances, one PLL and one MMCM.
- The display showed eight vertical color bars. The operator confirmed `7035.01`, LED1 heartbeat, all four KEY/LED behaviors, and successful recovery after pressing the physical RESET button. COM3 received the expected periodic banner at 115200 baud and resumed cleanly after RESET.
- Cycling board power reloaded the ALINX factory image from the on-board Flash, as verified by its UART banner. JTAG reprogramming restored the Phase 0 UART banner and the eight color bars. The test bitstream remains in volatile FPGA configuration memory.
