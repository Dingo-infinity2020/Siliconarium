`timescale 1ns/1ps
module phase2b_top (
    input wire sys_clk_50m, sys_rst_n,
    input wire [3:0] key,
    output wire [3:0] led,
    output wire [7:0] seg_dig,
    output wire [5:0] seg_sel,
    output wire hdmi_clk_p, hdmi_clk_n,
    output wire [2:0] hdmi_d_p, hdmi_d_n,
    output wire hdmi_out_en,
    input wire hdmi_hpd,
    inout wire hdmi_scl, hdmi_sda,
    input wire uart_rxd,
    output wire uart_txd,
    inout wire [15:0] ddr3_dq,
    inout wire [1:0] ddr3_dqs_n, ddr3_dqs_p,
    output wire [13:0] ddr3_addr,
    output wire [2:0] ddr3_ba,
    output wire ddr3_ras_n, ddr3_cas_n, ddr3_we_n, ddr3_reset_n,
    output wire [0:0] ddr3_ck_p, ddr3_ck_n, ddr3_cke, ddr3_cs_n, ddr3_odt,
    output wire [1:0] ddr3_dm
);
    wire pll_fb, pll_fb_buf, ddr_clk_raw, ddr_clk, pll_locked, ddr_calibrated;
    // MIG uses the 200 MHz reference derived from the board's 50 MHz oscillator.
    PLLE2_BASE #(.CLKIN1_PERIOD(20.0), .DIVCLK_DIVIDE(1), .CLKFBOUT_MULT(20),
        .CLKOUT0_DIVIDE(5), .STARTUP_WAIT("FALSE")) ddr_clock_pll (
        .CLKIN1(sys_clk_50m), .CLKFBIN(pll_fb_buf), .CLKFBOUT(pll_fb),
        .CLKOUT0(ddr_clk_raw), .LOCKED(pll_locked), .PWRDWN(1'b0), .RST(1'b0)
    );
    BUFG ddr_feedback (.I(pll_fb), .O(pll_fb_buf));
    BUFG ddr_clock_buffer (.I(ddr_clk_raw), .O(ddr_clk));

    wire map_tx_req, map_tx_ack;
    wire [7:0] map_tx_data;
    wire [14:0] map_status;
    wire [31:0] map_tick, map_hash;
    wire [3:0] console_led;
    wire pixel_clk, vdma_enable, vdma_req_tog, vdma_vblank_tog;
    wire [8:0] vdma_req_row;
    wire [9:0] vdma_rd_addr;
    wire [31:0] vdma_rd_data;
    // Debounce physical RESET (sys_rst_n, active low) in 50 MHz domain and emit a
    // toggle bit on release so the display console is already out of reset when MicroBlaze reseeds.
    (* ASYNC_REG = "TRUE" *) reg rst_sync1 = 1'b1, rst_sync2 = 1'b1;
    reg rst_deb = 1'b1, rst_deb_prev = 1'b1, rst_btn_tog = 1'b0;
    reg [19:0] rst_db_cnt = 20'd0;
    always @(posedge sys_clk_50m) begin
        rst_sync1 <= sys_rst_n;
        rst_sync2 <= rst_sync1;
        if (rst_sync2 == rst_deb) begin
            rst_db_cnt <= 20'd0;
        end else if (rst_db_cnt == 20'd999_999) begin
            rst_db_cnt <= 20'd0;
            rst_deb <= rst_sync2;
        end else begin
            rst_db_cnt <= rst_db_cnt + 20'd1;
        end
        rst_deb_prev <= rst_deb;
        if (!rst_deb_prev && rst_deb) begin
            rst_btn_tog <= ~rst_btn_tog;
        end
    end

    simulator_system system (
        .sys_clk_i(ddr_clk), .sys_rst_n(pll_locked), .calibrated(ddr_calibrated),
        .ddr3_addr(ddr3_addr), .ddr3_ba(ddr3_ba), .ddr3_ras_n(ddr3_ras_n),
        .ddr3_cas_n(ddr3_cas_n), .ddr3_we_n(ddr3_we_n), .ddr3_reset_n(ddr3_reset_n),
        .ddr3_ck_p(ddr3_ck_p), .ddr3_ck_n(ddr3_ck_n), .ddr3_cke(ddr3_cke),
        .ddr3_cs_n(ddr3_cs_n), .ddr3_odt(ddr3_odt), .ddr3_dm(ddr3_dm),
        .ddr3_dq(ddr3_dq), .ddr3_dqs_n(ddr3_dqs_n), .ddr3_dqs_p(ddr3_dqs_p),
        .console_rx(uart_rxd), .console_tx(uart_txd),
        .map_tx_req(map_tx_req), .map_tx_data(map_tx_data), .map_tx_ack(map_tx_ack),
        .map_status(map_status), .map_tick(map_tick), .map_hash(map_hash),
        .rst_btn_tog(rst_btn_tog),
        .pixel_clk(pixel_clk), .vdma_enable(vdma_enable),
        .vdma_req_tog(vdma_req_tog), .vdma_req_row(vdma_req_row),
        .vdma_vblank_tog(vdma_vblank_tog), .vdma_rd_addr(vdma_rd_addr), .vdma_rd_data(vdma_rd_data)
    );

    phase0_top #(.STATIC_WORLD(1), .DYNAMIC_WORLD(1), .AUTONOMOUS_WORLD(1), .VDMA_ONLY(1)) console (
        .sys_clk_50m(sys_clk_50m), .sys_rst_n(sys_rst_n), .key(key), .led(console_led),
        .seg_dig(seg_dig), .seg_sel(seg_sel), .hdmi_clk_p(hdmi_clk_p), .hdmi_clk_n(hdmi_clk_n),
        .hdmi_d_p(hdmi_d_p), .hdmi_d_n(hdmi_d_n), .hdmi_out_en(hdmi_out_en),
        .hdmi_hpd(hdmi_hpd), .hdmi_scl(hdmi_scl), .hdmi_sda(hdmi_sda),
        .uart_rxd(1'b1), .uart_txd(),
        .ext_tx_req(map_tx_req), .ext_tx_data(map_tx_data), .ext_tx_ack(map_tx_ack),
        .map_status(map_status), .map_tick(map_tick), .map_hash(map_hash),
        .pixel_clk_out(pixel_clk), .vdma_enable(vdma_enable),
        .vdma_req_tog(vdma_req_tog), .vdma_req_row(vdma_req_row),
        .vdma_vblank_tog(vdma_vblank_tog), .vdma_rd_addr(vdma_rd_addr), .vdma_rd_data(vdma_rd_data)
    );
    assign led={console_led[3:2],!ddr_calibrated,console_led[0]};
endmodule
