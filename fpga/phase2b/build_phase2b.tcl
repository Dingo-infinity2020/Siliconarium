# Usage: vivado -mode batch -source fpga/phase2b/build_phase2b.tcl
set root [file normalize [file join [file dirname [info script]] ../..]]
set build_dir [file join $root build phase2b]
set asset_dir [file join $build_dir assets]
file mkdir $build_dir
puts [exec node [file join $root scripts export-phase1-assets.mjs] $asset_dir]
create_project -force siliconarium_phase2b [file join $build_dir project] -part xc7a35tfgg484-2
set phase2b [file join $root fpga phase2b]
set rtl_files [concat [glob [file join $root fpga phase0 *.sv]] [glob [file join $root fpga phase1 *.sv]] [glob [file join $root fpga phase2 *.sv]] [list [file join $phase2b axi_map_bridge.v] [file join $phase2b axi_video_dma.v] [file join $phase2b phase2b_top.sv]]]
add_files -norecurse [concat $rtl_files [glob [file join $asset_dir *.mem]]]
set_property include_dirs [list $asset_dir] [current_fileset]

create_bd_design simulator_system
set mig [create_bd_cell -type ip -vlnv xilinx.com:ip:mig_7series:4.2 memory]
set_property CONFIG.XML_INPUT_FILE [file join $phase2b ax7035b_mig.prj] $mig
set cpu [create_bd_cell -type ip -vlnv xilinx.com:ip:microblaze:11.0 cpu]
set_property -dict [list CONFIG.C_ENDIANNESS {1} CONFIG.C_BASE_VECTORS {0x80000000} \
    CONFIG.C_DEBUG_ENABLED {1} CONFIG.C_USE_BARREL {1} CONFIG.C_USE_DIV {1} \
    CONFIG.C_USE_HW_MUL {2} CONFIG.C_USE_MSR_INSTR {1} CONFIG.C_USE_PCMP_INSTR {1} \
    CONFIG.C_USE_ICACHE {1} CONFIG.C_CACHE_BYTE_SIZE {32768} \
    CONFIG.C_ICACHE_BASEADDR {0x80000000} CONFIG.C_ICACHE_HIGHADDR {0x8FFFFFFF} \
    CONFIG.C_USE_DCACHE {1} CONFIG.C_DCACHE_BYTE_SIZE {8192} \
    CONFIG.C_DCACHE_BASEADDR {0x80000000} CONFIG.C_DCACHE_HIGHADDR {0x8FFFFFFF} \
    CONFIG.C_D_AXI {1} CONFIG.C_I_AXI {0}] $cpu
set mdm [create_bd_cell -type ip -vlnv xilinx.com:ip:mdm:3.2 debug]
set_property CONFIG.C_MB_DBG_PORTS 1 $mdm
connect_bd_intf_net [get_bd_intf_pins cpu/DEBUG] [get_bd_intf_pins debug/MBDEBUG_0]
set rst [create_bd_cell -type ip -vlnv xilinx.com:ip:proc_sys_reset:5.0 reset]
set axi [create_bd_cell -type ip -vlnv xilinx.com:ip:axi_interconnect:2.1 fabric]
set_property -dict [list CONFIG.NUM_SI {4} CONFIG.NUM_MI {4}] $axi
set console [create_bd_cell -type ip -vlnv xilinx.com:ip:axi_uartlite:2.0 console]
set map [create_bd_cell -type module -reference axi_map_bridge map_bridge]
set vdma [create_bd_cell -type module -reference axi_video_dma video_dma]
set_property -dict [list CONFIG.C_BAUDRATE {115200} CONFIG.C_DATA_BITS {8} CONFIG.C_USE_PARITY {0}] $console
connect_bd_intf_net [get_bd_intf_pins cpu/M_AXI_IC] [get_bd_intf_pins fabric/S00_AXI]
connect_bd_intf_net [get_bd_intf_pins cpu/M_AXI_DC] [get_bd_intf_pins fabric/S01_AXI]
connect_bd_intf_net [get_bd_intf_pins cpu/M_AXI_DP] [get_bd_intf_pins fabric/S02_AXI]
connect_bd_intf_net [get_bd_intf_pins video_dma/m_axi] [get_bd_intf_pins fabric/S03_AXI]
connect_bd_intf_net [get_bd_intf_pins fabric/M00_AXI] [get_bd_intf_pins memory/S_AXI]
connect_bd_intf_net [get_bd_intf_pins fabric/M01_AXI] [get_bd_intf_pins console/S_AXI]
connect_bd_intf_net [get_bd_intf_pins fabric/M02_AXI] [get_bd_intf_pins map_bridge/s_axi]
connect_bd_intf_net [get_bd_intf_pins fabric/M03_AXI] [get_bd_intf_pins video_dma/s_axi]

create_bd_port -dir I -type clk -freq_hz 200000000 sys_clk_i
create_bd_port -dir I -type rst sys_rst_n
set_property CONFIG.POLARITY ACTIVE_LOW [get_bd_ports sys_rst_n]
connect_bd_net [get_bd_ports sys_clk_i] [get_bd_pins memory/sys_clk_i]
connect_bd_net [get_bd_ports sys_rst_n] [get_bd_pins memory/sys_rst]
create_bd_port -dir O calibrated
connect_bd_net [get_bd_ports calibrated] [get_bd_pins memory/init_calib_complete] [get_bd_pins reset/dcm_locked]
connect_bd_net [get_bd_pins memory/ui_clk_sync_rst] [get_bd_pins reset/ext_reset_in]
connect_bd_net [get_bd_pins debug/Debug_SYS_Rst] [get_bd_pins reset/mb_debug_sys_rst]
connect_bd_net [get_bd_pins reset/mb_reset] [get_bd_pins cpu/Reset]
set clock_targets [list cpu/Clk reset/slowest_sync_clk fabric/ACLK fabric/S00_ACLK fabric/S01_ACLK fabric/S02_ACLK fabric/S03_ACLK fabric/M00_ACLK fabric/M01_ACLK fabric/M02_ACLK fabric/M03_ACLK console/s_axi_aclk map_bridge/s_axi_aclk video_dma/s_axi_aclk]
foreach pin $clock_targets {connect_bd_net [get_bd_pins memory/ui_clk] [get_bd_pins $pin]}
set reset_targets [list fabric/ARESETN fabric/S00_ARESETN fabric/S01_ARESETN fabric/S02_ARESETN fabric/S03_ARESETN fabric/M00_ARESETN fabric/M01_ARESETN fabric/M02_ARESETN fabric/M03_ARESETN console/s_axi_aresetn map_bridge/s_axi_aresetn video_dma/s_axi_aresetn memory/aresetn]
foreach pin $reset_targets {connect_bd_net [get_bd_pins reset/peripheral_aresetn] [get_bd_pins $pin]}
foreach {port pin direction} {console_rx console/rx I console_tx console/tx O map_tx_req map_bridge/map_tx_req O map_tx_ack map_bridge/map_tx_ack I rst_btn_tog map_bridge/rst_btn_tog I pixel_clk video_dma/pixel_clk I vdma_enable video_dma/vdma_enable O vdma_req_tog video_dma/vdma_req_tog I vdma_vblank_tog video_dma/vdma_vblank_tog I} {
    create_bd_port -dir $direction $port
    connect_bd_net [get_bd_ports $port] [get_bd_pins $pin]
}
create_bd_port -dir I -from 8 -to 0 vdma_req_row
connect_bd_net [get_bd_ports vdma_req_row] [get_bd_pins video_dma/vdma_req_row]
create_bd_port -dir I -from 9 -to 0 vdma_rd_addr
connect_bd_net [get_bd_ports vdma_rd_addr] [get_bd_pins video_dma/vdma_rd_addr]
create_bd_port -dir O -from 31 -to 0 vdma_rd_data
connect_bd_net [get_bd_ports vdma_rd_data] [get_bd_pins video_dma/vdma_rd_data]
create_bd_port -dir O -from 7 -to 0 map_tx_data
connect_bd_net [get_bd_ports map_tx_data] [get_bd_pins map_bridge/map_tx_data]
create_bd_port -dir I -from 14 -to 0 map_status
connect_bd_net [get_bd_ports map_status] [get_bd_pins map_bridge/map_status]
create_bd_port -dir I -from 31 -to 0 map_tick
connect_bd_net [get_bd_ports map_tick] [get_bd_pins map_bridge/map_tick]
create_bd_port -dir I -from 31 -to 0 map_hash
connect_bd_net [get_bd_ports map_hash] [get_bd_pins map_bridge/map_hash]
make_bd_intf_pins_external [get_bd_intf_pins memory/DDR3]
set_property name ddr3 [get_bd_intf_ports DDR3_0]
assign_bd_address -offset 0x80000000 -range 256M -target_address_space [get_bd_addr_spaces cpu/Instruction] [get_bd_addr_segs -of_objects [get_bd_intf_pins memory/S_AXI]] -force
assign_bd_address -offset 0x80000000 -range 256M -target_address_space [get_bd_addr_spaces cpu/Data] [get_bd_addr_segs -of_objects [get_bd_intf_pins memory/S_AXI]] -force
assign_bd_address -offset 0x40600000 -range 64K -target_address_space [get_bd_addr_spaces cpu/Data] [get_bd_addr_segs -of_objects [get_bd_intf_pins console/S_AXI]] -force
assign_bd_address -offset 0x40610000 -range 64K -target_address_space [get_bd_addr_spaces cpu/Data] [get_bd_addr_segs -of_objects [get_bd_intf_pins map_bridge/s_axi]] -force
assign_bd_address -offset 0x40620000 -range 64K -target_address_space [get_bd_addr_spaces cpu/Data] [get_bd_addr_segs -of_objects [get_bd_intf_pins video_dma/s_axi]] -force
assign_bd_address -offset 0x80000000 -range 256M -target_address_space [get_bd_addr_spaces video_dma/m_axi] [get_bd_addr_segs -of_objects [get_bd_intf_pins memory/S_AXI]] -force
validate_bd_design
save_bd_design
generate_target all [get_files simulator_system.bd]
set_property synth_checkpoint_mode None [get_files simulator_system.bd]
set_property top phase2b_top [current_fileset]
add_files -fileset constrs_1 -norecurse [list \
    [file join $root fpga constraints ax7035b_top.xdc] \
    [file join $root fpga phase0 phase0_timing.xdc] \
    [file join $root fpga phase0 phase0_reset_timing.xdc] \
    [file join $root fpga phase1 phase1_cdc.xdc] \
    [file join $root fpga phase2 phase2_cdc.xdc] \
    [file join $phase2b phase2b_cdc.xdc]]
set_property USED_IN_SYNTHESIS false [get_files {phase0_reset_timing.xdc phase1_cdc.xdc phase2_cdc.xdc phase2b_cdc.xdc}]
update_compile_order -fileset sources_1
launch_runs synth_1 -jobs 4
wait_on_run synth_1
if {[get_property PROGRESS [get_runs synth_1]] ne "100%"} {error "Phase 2B synthesis failed: [get_property STATUS [get_runs synth_1]]"}
launch_runs impl_1 -to_step route_design -jobs 4
wait_on_run impl_1
if {[get_property PROGRESS [get_runs impl_1]] ne "100%"} {error "Phase 2B implementation failed: [get_property STATUS [get_runs impl_1]]"}
open_run impl_1
report_timing_summary -check_timing_verbose -file [file join $build_dir timing_summary.rpt]
report_utilization -file [file join $build_dir utilization.rpt]
report_drc -file [file join $build_dir drc.rpt]
report_route_status -file [file join $build_dir route_status.rpt]
foreach delay_type {max min} {
    set critical_path [get_timing_paths -delay_type $delay_type -max_paths 1]
    if {![llength $critical_path] || [get_property SLACK $critical_path] < 0} {
        error "Phase 2B timing check failed ($delay_type)."
    }
}
write_bitstream -force [file join $build_dir siliconarium_phase2b.bit]
