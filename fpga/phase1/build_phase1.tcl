# Usage: vivado -mode batch -source fpga/phase1/build_phase1.tcl
set root [file normalize [file join [file dirname [info script]] ../..]]
set phase0 [file join $root fpga phase0]
set phase1 [file join $root fpga phase1]
set phase2 [file join $root fpga phase2]
set dynamic_world [expr {[info exists phase2_build] && $phase2_build}]
set phase_name [expr {$dynamic_world ? "phase2" : "phase1"}]
set build_dir [file join $root build $phase_name]
set asset_dir [file join $build_dir assets]
file mkdir $build_dir
puts [exec node [file join $root scripts export-phase1-assets.mjs] $asset_dir]
set part xc7a35tfgg484-2
if {[llength [get_parts -quiet $part]] != 1} {
    error "Artix-7 device support for $part is missing."
}

create_project -force siliconarium_$phase_name [file join $build_dir project] -part $part
set rtl_files [concat [glob [file join $phase0 *.sv]] [glob [file join $phase1 *.sv]]]
if {$dynamic_world} {set rtl_files [concat $rtl_files [glob [file join $phase2 *.sv]]]}
add_files -norecurse [concat $rtl_files [glob [file join $asset_dir *.mem]]]
set_property include_dirs [list $asset_dir] [current_fileset]
set_property top phase0_top [current_fileset]
set_property generic [list STATIC_WORLD=1 DYNAMIC_WORLD=$dynamic_world] [current_fileset]
add_files -fileset constrs_1 -norecurse [list \
    [file join $root fpga constraints ax7035b_top.xdc] \
    [file join $phase0 phase0_timing.xdc] \
    [file join $phase0 phase0_reset_timing.xdc] \
    [file join $phase1 phase1_cdc.xdc]]
set_property USED_IN_SYNTHESIS false [get_files {phase0_reset_timing.xdc phase1_cdc.xdc}]
if {$dynamic_world} {
    add_files -fileset constrs_1 -norecurse [file join $phase2 phase2_cdc.xdc]
    set_property USED_IN_SYNTHESIS false [get_files phase2_cdc.xdc]
}
update_compile_order -fileset sources_1

launch_runs synth_1 -jobs 4
wait_on_run synth_1
if {[get_property PROGRESS [get_runs synth_1]] ne "100%"} {
    error "Phase 1 synthesis failed: [get_property STATUS [get_runs synth_1]]"
}

launch_runs impl_1 -to_step route_design -jobs 4
wait_on_run impl_1
if {[get_property PROGRESS [get_runs impl_1]] ne "100%"} {
    error "Phase 1 implementation failed: [get_property STATUS [get_runs impl_1]]"
}

open_run impl_1
if {[llength [get_pins -hierarchical -filter {NAME =~ video/video_reset_sync_reg*/PRE}]] != 4} {
    error "Expected four asynchronous video reset pins."
}
set expected_status_pins [expr {$dynamic_world ? 1 : 3}]
if {[llength [get_pins -hierarchical -filter {NAME =~ *view_key_sync_reg*0*/D}]] != 1 ||
    [llength [get_pins -hierarchical -filter {NAME =~ *view_status_sync1_reg*/D}]] != $expected_status_pins ||
    [llength [get_pins -hierarchical -filter {NAME =~ *world_reset_sync_reg*0*/D}]] != 1} {
    error "Unexpected view, status, or PPU reset synchronizer pin count."
}
if {$dynamic_world && ([llength [get_pins -hierarchical -filter {NAME =~ *display_toggle_sync_reg*0*/D}]] != 1 ||
    [llength [get_pins -hierarchical -filter {NAME =~ *world_bcd_reg*/D}]] != 24)} {
    error "Unexpected display CDC pin count."
}
report_timing_summary -check_timing_verbose -file [file join $build_dir timing_summary.rpt]
report_utilization -file [file join $build_dir utilization.rpt]
report_drc -file [file join $build_dir drc.rpt]
report_route_status -file [file join $build_dir route_status.rpt]
foreach delay_type {max min} {
    set critical_path [get_timing_paths -delay_type $delay_type -max_paths 1]
    if {![llength $critical_path] || [get_property SLACK $critical_path] < 0} {
        error "Phase 1 timing check failed ($delay_type). See timing_summary.rpt."
    }
}
write_bitstream -force [file join $build_dir siliconarium_$phase_name.bit]
puts "$phase_name bitstream: [file join $build_dir siliconarium_$phase_name.bit]"
