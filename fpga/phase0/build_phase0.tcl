# Usage: vivado -mode batch -source fpga/phase0/build_phase0.tcl
set root [file normalize [file join [file dirname [info script]] ../..]]
set source_dir [file join $root fpga phase0]
set build_dir [file join $root build phase0]
file mkdir $build_dir
set part xc7a35tfgg484-2

if {[llength [get_parts -quiet $part]] != 1} {
    error "Artix-7 device support for $part is missing. Install it with Add Design Tools or Devices."
}

create_project -force siliconarium_phase0 [file join $build_dir project] -part $part
add_files -norecurse [glob [file join $source_dir *.sv]]
set_property top phase0_top [current_fileset]
add_files -fileset constrs_1 -norecurse [list \
    [file join $root fpga constraints ax7035b_top.xdc] \
    [file join $source_dir phase0_timing.xdc] \
    [file join $source_dir phase0_reset_timing.xdc]]
set_property USED_IN_SYNTHESIS false [get_files phase0_reset_timing.xdc]
update_compile_order -fileset sources_1

launch_runs synth_1 -jobs 4
wait_on_run synth_1
if {[get_property PROGRESS [get_runs synth_1]] ne "100%"} {
    error "Phase 0 synthesis failed: [get_property STATUS [get_runs synth_1]]"
}

launch_runs impl_1 -to_step route_design -jobs 4
wait_on_run impl_1
if {[get_property PROGRESS [get_runs impl_1]] ne "100%"} {
    error "Phase 0 implementation failed: [get_property STATUS [get_runs impl_1]]"
}

open_run impl_1
set reset_presets [get_pins -hierarchical -filter {NAME =~ video/video_reset_sync_reg*/PRE}]
if {[llength $reset_presets] != 4} {
    error "Expected four asynchronous preset pins on the video reset synchronizer."
}
report_timing_summary -check_timing_verbose -file [file join $build_dir timing_summary.rpt]
report_utilization -file [file join $build_dir utilization.rpt]
report_drc -file [file join $build_dir drc.rpt]
foreach delay_type {max min} {
    set critical_path [get_timing_paths -delay_type $delay_type -max_paths 1]
    if {![llength $critical_path] || [get_property SLACK $critical_path] < 0} {
        error "Phase 0 timing check failed ($delay_type). See timing_summary.rpt."
    }
}
write_bitstream -force [file join $build_dir siliconarium_phase0.bit]
puts "Phase 0 bitstream: [file join $build_dir siliconarium_phase0.bit]"
