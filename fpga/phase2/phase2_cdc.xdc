# The committed display bus remains stable until the next packet. Its change
# toggle is synchronized first; bound the data path so it arrives before the
# system clock samples the bus after the two synchronization stages.
set_false_path -to [get_pins -hierarchical -filter {NAME =~ *display_toggle_sync_reg*0*/D}]
set_max_delay -datapath_only 10.0 \
    -from [get_cells -hierarchical -filter {NAME =~ *committed_bcd_reg*}] \
    -to [get_pins -hierarchical -filter {NAME =~ *world_bcd_reg*/D}]
