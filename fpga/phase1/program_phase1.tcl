# Usage: vivado -mode batch -source fpga/phase1/program_phase1.tcl
set root [file normalize [file join [file dirname [info script]] ../..]]
set bitfile [file join $root build phase1 siliconarium_phase1.bit]
source [file join $root fpga phase0 program_phase0.tcl]
