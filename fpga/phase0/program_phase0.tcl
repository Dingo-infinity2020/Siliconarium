# Usage: vivado -mode batch -source fpga/phase0/program_phase0.tcl
set root [file normalize [file join [file dirname [info script]] ../..]]
if {![info exists bitfile]} {
    set bitfile [file join $root build phase0 siliconarium_phase0.bit]
}
if {![file exists $bitfile]} {
    error "Build Phase 0 before programming: $bitfile"
}

open_hw_manager
connect_hw_server
set targets [get_hw_targets -quiet]
if {[llength $targets] != 1} {
    error "Expected exactly one JTAG target, found: $targets"
}
open_hw_target [lindex $targets 0]
set devices [get_hw_devices -quiet xc7a35t*]
if {[llength $devices] != 1} {
    error "Expected exactly one XC7A35T, found: $devices"
}
set dev [lindex $devices 0]
current_hw_device $dev
refresh_hw_device -update_hw_probes false $dev
set_property PROGRAM.FILE $bitfile $dev
program_hw_devices $dev
refresh_hw_device -update_hw_probes false $dev
puts "Programmed $dev through JTAG."
close_hw_target
disconnect_hw_server
close_hw_manager
