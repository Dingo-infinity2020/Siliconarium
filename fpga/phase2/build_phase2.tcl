# Usage: vivado -mode batch -source fpga/phase2/build_phase2.tcl
set root [file normalize [file join [file dirname [info script]] ../..]]
set phase2_build 1
source [file join $root fpga phase1 build_phase1.tcl]
