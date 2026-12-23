`timescale 1ns/1ps
module hdmi_720p #(
    parameter bit STATIC_WORLD = 0,
    parameter bit DYNAMIC_WORLD = 0,
    parameter bit AUTONOMOUS_WORLD = 0,
    parameter bit VDMA_ONLY = 0
) (
    input  logic       sys_clk,
    input  logic       reset,
    input  logic       view_key_n,
    input  logic [2:0] key_buttons_n,
    input  logic       uart_rx,
    input  logic       ext_tx_req,
    input  logic [7:0] ext_tx_data,
    output wire        ext_tx_ack,
    output wire [14:0] map_status,
    output wire [31:0] map_tick,
    output wire [31:0] map_hash,
    output wire        repro_locked_out,
    output wire        ready,
    output wire        clk_p,
    output wire        clk_n,
    output wire [2:0]  d_p,
    output wire [2:0]  d_n,
    output wire [1:0]  active_view,
    output wire        underrun,
    output wire        world_uart_tx,
    output wire [23:0] world_display_bcd,
    output wire        world_display_toggle,
    output wire        pixel_clk_out,
    input  wire        vdma_enable,
    output wire        vdma_req_tog,
    output wire [8:0]  vdma_req_row,
    output wire        vdma_vblank_tog,
    output wire [9:0]  vdma_rd_addr,
    input  wire [31:0] vdma_rd_data
);
    wire pll_fb, pll_fb_buffered, clk27_unbuffered, clk27, pll_locked;
    wire mmcm_fb, mmcm_fb_buffered, pixel_unbuffered, serial_unbuffered;
    wire pixel_clk, serial_clk, mmcm_locked;

    // 50 MHz -> 27 MHz (VCO 1350 MHz), then 27 MHz -> 74.25 and 371.25 MHz.
    // The two stages provide exact CEA-861 frequencies within Artix-7 clock limits.
    PLLE2_BASE #(
        .CLKIN1_PERIOD(20.0), .DIVCLK_DIVIDE(1), .CLKFBOUT_MULT(27),
        .CLKOUT0_DIVIDE(50), .STARTUP_WAIT("FALSE")
    ) pll (
        .CLKIN1(sys_clk), .CLKFBIN(pll_fb_buffered), .CLKFBOUT(pll_fb),
        .CLKOUT0(clk27_unbuffered), .LOCKED(pll_locked),
        .RST(reset), .PWRDWN(1'b0)
    );
    BUFG pll_feedback (.I(pll_fb), .O(pll_fb_buffered));
    BUFG clk27_buf (.I(clk27_unbuffered), .O(clk27));

    MMCME2_BASE #(
        .CLKIN1_PERIOD(37.037037), .DIVCLK_DIVIDE(1), .CLKFBOUT_MULT_F(27.5),
        .CLKOUT0_DIVIDE_F(10.0), .CLKOUT1_DIVIDE(2), .STARTUP_WAIT("FALSE")
    ) mmcm (
        .CLKIN1(clk27), .CLKFBIN(mmcm_fb_buffered), .CLKFBOUT(mmcm_fb),
        .CLKOUT0(pixel_unbuffered), .CLKOUT1(serial_unbuffered),
        .LOCKED(mmcm_locked), .RST(reset | !pll_locked), .PWRDWN(1'b0)
    );
    BUFG mmcm_feedback (.I(mmcm_fb), .O(mmcm_fb_buffered));
    BUFG pixel_buf (.I(pixel_unbuffered), .O(pixel_clk));
    BUFG serial_buf (.I(serial_unbuffered), .O(serial_clk));
    assign pixel_clk_out = pixel_clk;

    wire video_async_reset = reset | !pll_locked | !mmcm_locked;
    (* ASYNC_REG = "TRUE" *) logic [3:0] video_reset_sync = 4'hf;
    always_ff @(posedge pixel_clk or posedge video_async_reset) begin
        if (video_async_reset)
            video_reset_sync <= 4'hf;
        else
            video_reset_sync <= {video_reset_sync[2:0], 1'b0};
    end
    wire video_reset = video_reset_sync[3];
    assign ready = !video_reset;

    logic [23:0] rgb;
    logic de, hsync, vsync;
    if (STATIC_WORLD) begin : world_render
        // The video link needs asynchronous reset assertion when the clocks stop,
        // but BRAM control pins must only see synchronous changes. Register both
        // edges of the reset in the pixel domain before releasing the PPU.
        (* ASYNC_REG = "TRUE" *) logic [1:0] world_reset_sync = 2'b11;
        always_ff @(posedge pixel_clk)
            world_reset_sync <= {world_reset_sync[0],video_reset};
        world_video_720p #(.DYNAMIC_WORLD(DYNAMIC_WORLD),.AUTONOMOUS_WORLD(AUTONOMOUS_WORLD),.VDMA_ONLY(VDMA_ONLY)) world_image (
            .clk(pixel_clk), .reset(world_reset_sync[1]), .view_key_n(view_key_n), .key_buttons_n(key_buttons_n), .uart_rx(uart_rx),
            .ext_tx_req(ext_tx_req), .ext_tx_data(ext_tx_data), .ext_tx_ack(ext_tx_ack),
            .map_status(map_status), .map_tick(map_tick), .map_hash(map_hash), .repro_locked_out(repro_locked_out), .rgb(rgb),
            .de(de), .hsync(hsync), .vsync(vsync), .active_view(active_view), .underrun(underrun),
            .world_uart_tx(world_uart_tx),.world_display_bcd(world_display_bcd),.world_display_toggle(world_display_toggle),
            .vdma_enable(vdma_enable),.vdma_req_tog(vdma_req_tog),.vdma_req_row(vdma_req_row),
            .vdma_vblank_tog(vdma_vblank_tog),.vdma_rd_addr(vdma_rd_addr),.vdma_rd_data(vdma_rd_data)
        );
    end else begin : bars_render
        assign ext_tx_ack=0; assign map_status=0; assign map_tick=0; assign map_hash=0; assign repro_locked_out=0;
        assign vdma_req_tog=0; assign vdma_req_row=0; assign vdma_vblank_tog=0; assign vdma_rd_addr=0;
        video_colorbars_720p bars (
            .clk(pixel_clk), .reset(video_reset), .rgb(rgb),
            .de(de), .hsync(hsync), .vsync(vsync)
        );
        assign active_view=0;
        assign underrun=0;
        assign world_uart_tx=1;
        assign world_display_bcd=24'h050000;
        assign world_display_toggle=0;
    end

    wire [9:0] symbols [0:2];
    tmds_encoder blue (.clk(pixel_clk), .reset(video_reset), .de(de),
        .control({vsync, hsync}), .data(rgb[7:0]), .symbol(symbols[0]));
    tmds_encoder green (.clk(pixel_clk), .reset(video_reset), .de(de),
        .control(2'b00), .data(rgb[15:8]), .symbol(symbols[1]));
    tmds_encoder red (.clk(pixel_clk), .reset(video_reset), .de(de),
        .control(2'b00), .data(rgb[23:16]), .symbol(symbols[2]));

    for (genvar ch = 0; ch < 3; ch = ch + 1) begin : lanes
        tmds_serializer lane (.pixel_clk(pixel_clk), .serial_clk(serial_clk),
            .reset(video_reset), .symbol(symbols[ch]), .out_p(d_p[ch]), .out_n(d_n[ch]));
    end
    tmds_serializer clock_lane (.pixel_clk(pixel_clk), .serial_clk(serial_clk),
        .reset(video_reset), .symbol(10'b0000011111), .out_p(clk_p), .out_n(clk_n));
endmodule

module video_colorbars_720p (
    input  logic        clk,
    input  logic        reset,
    output logic [23:0] rgb,
    output logic        de,
    output logic        hsync,
    output logic        vsync
);
    logic [10:0] x;
    logic [9:0] y;

    // 1280x720p60, 1650x750 total, positive horizontal and vertical sync.
    always_ff @(posedge clk) begin
        if (reset) begin
            x <= 0;
            y <= 0;
        end else if (x == 1649) begin
            x <= 0;
            y <= (y == 749) ? 0 : y + 1'b1;
        end else begin
            x <= x + 1'b1;
        end
    end

    always_comb begin
        de = !reset && x < 1280 && y < 720;
        hsync = !reset && x >= 1390 && x < 1430;
        vsync = !reset && y >= 725 && y < 730;
        if (!de)           rgb = 24'h000000;
        else if (x < 160)  rgb = 24'hffffff;
        else if (x < 320)  rgb = 24'hffff00;
        else if (x < 480)  rgb = 24'h00ffff;
        else if (x < 640)  rgb = 24'h00ff00;
        else if (x < 800)  rgb = 24'hff00ff;
        else if (x < 960)  rgb = 24'hff0000;
        else if (x < 1120) rgb = 24'h0000ff;
        else               rgb = 24'h000000;
    end
endmodule

module tmds_serializer (
    input  wire       pixel_clk,
    input  wire       serial_clk,
    input  wire       reset,
    input  wire [9:0] symbol,
    output wire       out_p,
    output wire       out_n
);
    wire shift1, shift2, serial_data;

    // 10-bit DDR, least-significant bit first. Cascaded master/slave OSERDESE2.
    OSERDESE2 #(
        .DATA_RATE_OQ("DDR"), .DATA_RATE_TQ("SDR"), .DATA_WIDTH(10),
        .SERDES_MODE("MASTER"), .TRISTATE_WIDTH(1)
    ) master (
        .CLK(serial_clk), .CLKDIV(pixel_clk), .RST(reset), .OCE(1'b1),
        .D1(symbol[0]), .D2(symbol[1]), .D3(symbol[2]), .D4(symbol[3]),
        .D5(symbol[4]), .D6(symbol[5]), .D7(symbol[6]), .D8(symbol[7]),
        .SHIFTIN1(shift1), .SHIFTIN2(shift2), .SHIFTOUT1(), .SHIFTOUT2(),
        .OQ(serial_data), .T1(1'b0), .T2(1'b0), .T3(1'b0), .T4(1'b0),
        .TCE(1'b0), .TBYTEIN(1'b0), .OFB(), .TQ(), .TFB(), .TBYTEOUT()
    );
    OSERDESE2 #(
        .DATA_RATE_OQ("DDR"), .DATA_RATE_TQ("SDR"), .DATA_WIDTH(10),
        .SERDES_MODE("SLAVE"), .TRISTATE_WIDTH(1)
    ) slave (
        .CLK(serial_clk), .CLKDIV(pixel_clk), .RST(reset), .OCE(1'b1),
        .D1(1'b0), .D2(1'b0), .D3(symbol[8]), .D4(symbol[9]),
        .D5(1'b0), .D6(1'b0), .D7(1'b0), .D8(1'b0),
        .SHIFTIN1(1'b0), .SHIFTIN2(1'b0), .SHIFTOUT1(shift1), .SHIFTOUT2(shift2),
        .OQ(), .T1(1'b0), .T2(1'b0), .T3(1'b0), .T4(1'b0),
        .TCE(1'b0), .TBYTEIN(1'b0), .OFB(), .TQ(), .TFB(), .TBYTEOUT()
    );
    OBUFDS #(.IOSTANDARD("TMDS_33")) diff_buffer (.I(serial_data), .O(out_p), .OB(out_n));
endmodule
