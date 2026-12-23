# Asynchronous board controls enter explicit synchronizers (or are unused in Phase 0).
set_false_path -from [get_ports {sys_rst_n key[*] hdmi_hpd uart_rxd}]

# These peripheral outputs have no external synchronous timing requirement.
set_false_path -to [get_ports {led[*] seg_dig[*] seg_sel[*] hdmi_out_en uart_txd hdmi_scl hdmi_sda}]
