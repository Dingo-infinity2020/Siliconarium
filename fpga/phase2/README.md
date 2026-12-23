# AX7035B Phase 2A live world transport

This interim Phase 2 bring-up connects the TypeScript golden simulation to the hardware renderer over the USB-UART connection. The FPGA stores the mutable map in BRAM, derives sprite spans from the current cells, checks the packet CRC, applies the cell updates during vertical blank and independently hashes the whole map. A native RTL LFSR verifies its first 16 outputs against the canonical vectors.

The host executes the NPC, ecological and civilization rules. The full simulation checksum and high-level statistics in the packet manifest are computed by the TypeScript model. The FPGA map hash covers the actual 40-bit cell and 16-bit neighbor-cache words read from BRAM. A standalone simulation kernel and the automatic camera director remain Phase 2 milestones.

## Build, program and exercise

From the repository root, with Node, the project dependencies and Vivado installed:

```powershell
vivado -mode batch -source fpga/phase2/build_phase2.tcl
vivado -mode batch -source fpga/phase2/program_phase2.tcl
npx tsx scripts/phase2-export-packets.ts build/phase2/packets 600 30
powershell -ExecutionPolicy Bypass -File scripts/phase2-stream.ps1 -Port COM3
```

The build produces `build/phase2/siliconarium_phase2.bit` and routed timing, utilization, DRC and route reports. Programming uses volatile JTAG configuration. The packet export checks all fields in the golden checkpoints at ticks 0, 60, 240 and 600, and generates 21 map states. Streaming compares the FPGA's actual map hash at each of these states with the host reference, and writes `build/phase2/hardware_checkpoints.json`.

## Board controls

- HDMI output is 1280x720 at 60 Hz with a 640x360 logical display. KEY4 cycles the same four views as Phase 1.
- The six-digit display updates to the latest accepted population and year. The default seed starts at `050.000` and the tick-600 reference is `126.003`.
- The physical RESET button restores the global view, preserves the accepted world in BRAM and rechecks its hash. If an accepted packet's commit was interrupted, its staged writes are replayed at the next vertical blank. Power cycling reloads the existing Flash configuration.

## Transport and telemetry

The 115200 baud, 8N1 protocol accepts one delta packet at a time, with a maximum of 1024 cell records. All multibyte fields are little endian. The packet is `A5 5A`, tick (32 bits), record count (16 bits), expected map hash (32 bits), population BCD (16 bits), year BCD (16 bits), the records (16-bit address and 56-bit cell), and CRC-16/CCITT-FALSE over the bytes after the magic. The sender waits for the reported tick and hash before sending another delta.

The FPGA reports a periodic line such as `SILICONARIUM P2 T=00000000 H=CF282C2D E=0 M=0 U=0 L=1 B=0`. `T` is the committed tick in hexadecimal, `H` is the computed map hash, `E` is the transport/hash error, `M` is the view, `U` is the scanline underrun, `L` is LFSR parity, and `B` indicates the sprite renderer exhausted its per-line budget.

`tests/world_uart_tb.sv` exercises the initial hash, native LFSR, CRC rejection, vertical-blank commit, metadata and RESET recovery including interrupted commit replay. The Phase 1 video test also supports `DYNAMIC_WORLD=1` to check all four views and their scanline deadlines.

## AX7035B bench results (2026-12-23)

- Vivado 2026.1 synthesized, placed, routed and generated the bitstream with WNS +0.801 ns, WHS +0.088 ns and zero failing timing endpoints. All 3413 routable nets were routed, with zero DRC errors; the report includes 14 DSP pipelining performance warnings.
- Final utilization is 1747 LUTs, 1357 registers, 5 DSPs and 34.5 of 50 BRAM36-equivalent tiles (69%). The dynamic build omits the static OAM span ROM.
- JTAG programming passed. The FPGA accepted 4501 delta records and reported the expected map hash at every one of the 21 states. Every checkpoint had `E=0 U=0 L=1 B=0`. The host independently matched all canonical simulation checkpoint fields.

| Tick | Host full checksum | FPGA map hash | Population | Year | World Tree stage |
| ---: | --- | --- | ---: | ---: | ---: |
| 0 | B28B3F82 | CF282C2D | 50 | 0 | 0 |
| 60 | 9CF169D4 | 83A30287 | 55 | 0 | 0 |
| 240 | 55E87F9E | FE2987C4 | 76 | 1 | 0 |
| 600 | C9795A0E | B2CADCD8 | 126 | 3 | 1 |

- The operator confirmed the live HDMI world at tick 600, the physical `126.003` display and all four views. All 70 UART samples taken during view switching reported the same final hash, with no transport error, underrun or sprite-budget cut.
- The operator pressed the physical RESET button and confirmed the global view and `126.003` display recovered. Eight consecutive post-reset UART samples reported `T=00000258 H=B2CADCD8 E=0 M=0 U=0 L=1 B=0`.
