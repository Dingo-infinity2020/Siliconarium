## =============================================================================
## ALINX AX7035B (Xilinx Artix-7 XC7A35T-2FGG484I) Master Pin Constraints (.xdc)
## Verified against AX7035B_UG REV 1.0 (pages 9, 14-17, 21-23, 25-26, 32-33)
## Target Project: Pixel Ecosystem Civilization Sandbox (640x360 -> 1080p60)
## =============================================================================

## --- Bitstream & Configuration Properties (N25Q128 128Mbit QSPI x4 Flash) ---
set_property CFGBVS VCCO [current_design]
set_property CONFIG_VOLTAGE 3.3 [current_design]
set_property BITSTREAM.GENERAL.COMPRESS true [current_design]
set_property BITSTREAM.CONFIG.CONFIGRATE 50 [current_design]
set_property BITSTREAM.CONFIG.SPI_BUSWIDTH 4 [current_design]

## --- 50 MHz Onboard Active Crystal Oscillator (Page 9: GCLK Pin Y18) ---
set_property PACKAGE_PIN Y18 [get_ports sys_clk_50m]
set_property IOSTANDARD LVCMOS33 [get_ports sys_clk_50m]
create_clock -period 20.000 -name sys_clk_50m -waveform {0.000 10.000} [get_ports sys_clk_50m]

## --- Reset & 4 User Push Buttons (Page 32: Active-Low!) ---
set_property PACKAGE_PIN F20 [get_ports sys_rst_n]
set_property IOSTANDARD LVCMOS33 [get_ports sys_rst_n]

set_property PACKAGE_PIN M13 [get_ports {key[0]}] ;# KEY1: New Seed / Reset World
set_property PACKAGE_PIN K14 [get_ports {key[1]}] ;# KEY2: Cycle Speed (1x/2x/4x/8x/Pause)
set_property PACKAGE_PIN K13 [get_ports {key[2]}] ;# KEY3: Toggle Reproduction Lock
set_property PACKAGE_PIN L13 [get_ports {key[3]}] ;# KEY4: Cycle View Mode (Long-press: Global/AutoCam)
set_property IOSTANDARD LVCMOS33 [get_ports {key[*]}]

## --- 4 User Red LEDs (Page 33: Active-Low!) ---
set_property PACKAGE_PIN F19 [get_ports {led[0]}] ;# LED1: Simulation Heartbeat
set_property PACKAGE_PIN E21 [get_ports {led[1]}] ;# LED2: Auto-Camera Director Active
set_property PACKAGE_PIN D20 [get_ports {led[2]}] ;# LED3: Reproduction Lock Active
set_property PACKAGE_PIN C20 [get_ports {led[3]}] ;# LED4: Omen / Disaster / World Tree Wrath Alert
set_property IOSTANDARD LVCMOS33 [get_ports {led[*]}]

## --- 6-Digit Common-Anode 7-Segment Display (Page 25: Active-Low DIG & SEL!) ---
set_property PACKAGE_PIN J5  [get_ports {seg_dig[0]}] ;# Segment A
set_property PACKAGE_PIN M3  [get_ports {seg_dig[1]}] ;# Segment B
set_property PACKAGE_PIN J6  [get_ports {seg_dig[2]}] ;# Segment C
set_property PACKAGE_PIN H5  [get_ports {seg_dig[3]}] ;# Segment D
set_property PACKAGE_PIN G4  [get_ports {seg_dig[4]}] ;# Segment E
set_property PACKAGE_PIN K6  [get_ports {seg_dig[5]}] ;# Segment F
set_property PACKAGE_PIN K3  [get_ports {seg_dig[6]}] ;# Segment G
set_property PACKAGE_PIN H4  [get_ports {seg_dig[7]}] ;# Decimal Point DP
set_property IOSTANDARD LVCMOS33 [get_ports {seg_dig[*]}]

set_property PACKAGE_PIN M2  [get_ports {seg_sel[0]}] ;# Digit 0 (rightmost)
set_property PACKAGE_PIN N4  [get_ports {seg_sel[1]}] ;# Digit 1
set_property PACKAGE_PIN L5  [get_ports {seg_sel[2]}] ;# Digit 2
set_property PACKAGE_PIN L4  [get_ports {seg_sel[3]}] ;# Digit 3 (enable DP here for POP.YEAR)
set_property PACKAGE_PIN M16 [get_ports {seg_sel[4]}] ;# Digit 4
set_property PACKAGE_PIN M17 [get_ports {seg_sel[5]}] ;# Digit 5 (leftmost)
set_property IOSTANDARD LVCMOS33 [get_ports {seg_sel[*]}]

## --- HDMI1 Output Interface (Pages 16-17: BANK35 Differential TMDS_33, up to 1080p@60Hz) ---
set_property PACKAGE_PIN E1 [get_ports hdmi_clk_p]
set_property PACKAGE_PIN D1 [get_ports hdmi_clk_n]
set_property PACKAGE_PIN G1 [get_ports {hdmi_d_p[0]}]
set_property PACKAGE_PIN F1 [get_ports {hdmi_d_n[0]}]
set_property PACKAGE_PIN H2 [get_ports {hdmi_d_p[1]}]
set_property PACKAGE_PIN G2 [get_ports {hdmi_d_n[1]}]
set_property PACKAGE_PIN K1 [get_ports {hdmi_d_p[2]}]
set_property PACKAGE_PIN J1 [get_ports {hdmi_d_n[2]}]
set_property IOSTANDARD TMDS_33 [get_ports hdmi_clk_p]
set_property IOSTANDARD TMDS_33 [get_ports hdmi_clk_n]
set_property IOSTANDARD TMDS_33 [get_ports {hdmi_d_p[*]}]
set_property IOSTANDARD TMDS_33 [get_ports {hdmi_d_n[*]}]

set_property PACKAGE_PIN M6 [get_ports hdmi_out_en] ;# Drive HIGH (1'b1) to supply +5V to HDMI sink
set_property PACKAGE_PIN P5 [get_ports hdmi_hpd]    ;# Hot-Plug Detect input
set_property PACKAGE_PIN P4 [get_ports hdmi_scl]    ;# DDC I2C SCL
set_property PACKAGE_PIN N3 [get_ports hdmi_sda]    ;# DDC I2C SDA
set_property IOSTANDARD LVCMOS33 [get_ports {hdmi_out_en hdmi_hpd hdmi_scl hdmi_sda}]

## --- USB-UART Bridge CP2102GM (Pages 22-23: Chronicle Log & Phase-1 Debug/Param Control) ---
set_property PACKAGE_PIN G15 [get_ports uart_rxd]
set_property PACKAGE_PIN G16 [get_ports uart_txd]
set_property IOSTANDARD LVCMOS33 [get_ports {uart_rxd uart_txd}]

## =============================================================================
## PHASE 2 / v2.0 EXPANSION PERIPHERALS (Uncomment when integrating modules)
## =============================================================================

## --- Onboard Gigabit Ethernet PHY JL2121-N040I RGMII (Pages 14-15: LAN Live Param Control) ---
# set_property PACKAGE_PIN L14 [get_ports eth_gtxc]
# set_property PACKAGE_PIN J21 [get_ports {eth_txd[0]}]
# set_property PACKAGE_PIN M20 [get_ports {eth_txd[1]}]
# set_property PACKAGE_PIN L18 [get_ports {eth_txd[2]}]
# set_property PACKAGE_PIN L20 [get_ports {eth_txd[3]}]
# set_property PACKAGE_PIN L19 [get_ports eth_txen]
# set_property PACKAGE_PIN K18 [get_ports eth_rxc]
# set_property PACKAGE_PIN K19 [get_ports {eth_rxd[0]}]
# set_property PACKAGE_PIN M15 [get_ports {eth_rxd[1]}]
# set_property PACKAGE_PIN J17 [get_ports {eth_rxd[2]}]
# set_property PACKAGE_PIN J20 [get_ports {eth_rxd[3]}]
# set_property PACKAGE_PIN M21 [get_ports eth_rxdv]
# set_property PACKAGE_PIN K17 [get_ports eth_mdc]
# set_property PACKAGE_PIN K16 [get_ports eth_mdio]
# set_property PACKAGE_PIN L15 [get_ports eth_reset_n]
# set_property IOSTANDARD LVCMOS33 [get_ports {eth_gtxc eth_txd[*] eth_txen eth_rxc eth_rxd[*] eth_rxdv eth_mdc eth_mdio eth_reset_n}]
# create_clock -period 8.000 -name eth_rxc [get_ports eth_rxc]

## --- Onboard LM75 Temperature Sensor I2C (Page 26: Hardware Seed Entropy) ---
# set_property PACKAGE_PIN M22 [get_ports lm75_scl]
# set_property PACKAGE_PIN N22 [get_ports lm75_sda]
# set_property IOSTANDARD LVCMOS33 [get_ports {lm75_scl lm75_sda}]

## --- MicroSD Card Slot SPI Mode (Page 21: World Snapshot & Chronicle Storage) ---
# set_property PACKAGE_PIN N15 [get_ports sd_clk]
# set_property PACKAGE_PIN P15 [get_ports sd_cmd]
# set_property PACKAGE_PIN P16 [get_ports sd_dat0]
# set_property PACKAGE_PIN R17 [get_ports sd_dat1]
# set_property PACKAGE_PIN N14 [get_ports sd_dat2]
# set_property PACKAGE_PIN N13 [get_ports sd_dat3]
# set_property PACKAGE_PIN R16 [get_ports sd_cd_n]
# set_property IOSTANDARD LVCMOS33 [get_ports {sd_clk sd_cmd sd_dat0 sd_dat1 sd_dat2 sd_dat3 sd_cd_n}]
