# Usage: vivado -mode batch -source fpga/phase2/program_phase2.tcl
set root [file normalize [file join [file dirname [info script]] ../..]]
set bitfile [file join $root build phase2 siliconarium_phase2.bit]
source [file join $root fpga phase0 program_phase0.tcl]
