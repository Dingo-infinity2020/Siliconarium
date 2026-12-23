# Only the first D input of the debounced view-key synchronizer and the three
# first-stage status inputs cross between the system and pixel domains.
set_false_path -to [get_pins -hierarchical -filter {NAME =~ *view_key_sync_reg*0*/D}]
set_false_path -to [get_pins -hierarchical -filter {NAME =~ *kbtn_sync1_reg*/D}]
set_false_path -to [get_pins -hierarchical -filter {NAME =~ *view_status_sync1_reg*/D}]
# The asynchronous assertion of the link reset is synchronized again before
# any block RAM controls. Its second stage and all BRAM paths remain timed.
set_false_path -to [get_pins -hierarchical -filter {NAME =~ *world_reset_sync_reg*0*/D}]
