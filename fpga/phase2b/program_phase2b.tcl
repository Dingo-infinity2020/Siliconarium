set root [file normalize [file join [file dirname [info script]] ../..]]
set bitfile [file join $root build phase2b siliconarium_phase2b.bit]
source [file join $root fpga phase0 program_phase0.tcl]
