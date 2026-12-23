# The soft processor and PPU exchange serial data through UART receivers.
# Exclude only their asynchronously sampled input paths.
set_false_path -to [get_pins -hierarchical -filter {NAME =~ *world_update/receiver/rx_sync_reg*0*/D}]
