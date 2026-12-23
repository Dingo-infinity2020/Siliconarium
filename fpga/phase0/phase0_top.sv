`timescale 1ns/1ps
module phase0_top #(
    parameter bit STATIC_WORLD = 0,
    parameter bit DYNAMIC_WORLD = 0,
    parameter bit AUTONOMOUS_WORLD = 0,
    parameter bit VDMA_ONLY = 0
) (
    input  wire       sys_clk_50m,
    input  wire       sys_rst_n,
    input  wire [3:0] key,
    output wire [3:0] led,
    output logic [7:0] seg_dig,
    output logic [5:0] seg_sel,
    output wire       hdmi_clk_p,
    output wire       hdmi_clk_n,
    output wire [2:0] hdmi_d_p,
    output wire [2:0] hdmi_d_n,
    output wire       hdmi_out_en,
    input  wire       hdmi_hpd,
    inout  wire       hdmi_scl,
    inout  wire       hdmi_sda,
    input  wire       uart_rxd,
    output wire       uart_txd,
    input  wire       ext_tx_req,
    input  wire [7:0] ext_tx_data,
    output wire       ext_tx_ack,
    output wire [14:0] map_status,
    output wire [31:0] map_tick,
    output wire [31:0] map_hash,
    output wire        pixel_clk_out,
    input  wire        vdma_enable,
    output wire        vdma_req_tog,
    output wire [8:0]  vdma_req_row,
    output wire        vdma_vblank_tog,
    output wire [9:0]  vdma_rd_addr,
    input  wire [31:0] vdma_rd_data
);
    (* ASYNC_REG = "TRUE" *) logic [3:0] reset_sync = 4'hf;
    always_ff @(posedge sys_clk_50m or negedge sys_rst_n) begin
        if (!sys_rst_n)
            reset_sync <= 4'hf;
        else
            reset_sync <= {reset_sync[2:0], 1'b0};
    end
    wire reset = reset_sync[3];

    (* ASYNC_REG = "TRUE" *) logic [3:0] key_sync1, key_sync2;
    logic [3:0] key_stable;
    logic [19:0] key_count [0:3];
    logic [24:0] heartbeat_count;
    logic heartbeat;
    wire [1:0] view_mode_pixel;
    wire underrun_pixel;
    wire world_uart_tx;
    wire repro_locked_pixel;
    wire [23:0] world_display_bcd;
    wire world_display_toggle;
    (* ASYNC_REG = "TRUE" *) logic [1:0] repro_lock_sync = 2'b00;
    (* ASYNC_REG = "TRUE" *) logic [2:0] view_status_sync1, view_status_sync2;
    (* ASYNC_REG = "TRUE" *) logic [1:0] display_toggle_sync=0;
    logic display_toggle_previous;
    logic [23:0] world_bcd=24'h050000;

    always_ff @(posedge sys_clk_50m) begin
        if (reset) begin
            key_sync1 <= 4'hf;
            key_sync2 <= 4'hf;
            key_stable <= 4'hf;
            for (integer i = 0; i < 4; i = i + 1)
                key_count[i] <= 0;
            heartbeat_count <= 0;
            heartbeat <= 0;
            view_status_sync1 <= 0;
            view_status_sync2 <= 0;
            display_toggle_sync<=0;
            display_toggle_previous<=0;
            world_bcd<=24'h050000;
        end else begin
            key_sync1 <= key;
            key_sync2 <= key_sync1;
            view_status_sync1 <= {underrun_pixel,view_mode_pixel};
            view_status_sync2 <= view_status_sync1;
            repro_lock_sync <= {repro_lock_sync[0], repro_locked_pixel};
            if (DYNAMIC_WORLD) begin
                display_toggle_sync<={display_toggle_sync[0],world_display_toggle};
                display_toggle_previous<=display_toggle_sync[1];
                // The source holds the BCD bus until the next map commit.
                if (display_toggle_previous!=display_toggle_sync[1]) world_bcd<=world_display_bcd;
            end
            for (integer i = 0; i < 4; i = i + 1) begin
                if (key_sync2[i] == key_stable[i]) begin
                    key_count[i] <= 0;
                end else if (key_count[i] == 999999) begin
                    key_stable[i] <= key_sync2[i];
                    key_count[i] <= 0;
                end else begin
                    key_count[i] <= key_count[i] + 1'b1;
                end
            end

            if (heartbeat_count == 24999999) begin
                heartbeat_count <= 0;
                heartbeat <= !heartbeat;
            end else begin
                heartbeat_count <= heartbeat_count + 1'b1;
            end
        end
    end

    // Active-low LEDs. LED1 blinks while KEY1 is released; LED3 latches reproLock; LED4 lights on KEY4/underrun.
    assign led = reset ? 4'hf : {key_stable[3] & !view_status_sync2[2], key_stable[2] & !repro_lock_sync[1], key_stable[1], key_stable[0] & !heartbeat};

    logic [15:0] scan_count;
    logic [2:0] digit;
    always_ff @(posedge sys_clk_50m) begin
        if (reset) begin
            scan_count <= 0;
            digit <= 0;
        end else if (scan_count == 49999) begin
            scan_count <= 0;
            digit <= (digit == 5) ? 0 : digit + 1'b1;
        end else begin
            scan_count <= scan_count + 1'b1;
        end
    end

    // Common-anode 7035.01. SEL0 is rightmost and DIG[0] is segment A.
    // Blank the digit while switching segment values, avoiding ghost illumination.
    function automatic logic [7:0] digit_pattern(input logic [3:0] value);
        case(value)
            0:return 8'hc0; 1:return 8'hf9; 2:return 8'ha4; 3:return 8'hb0; 4:return 8'h99;
            5:return 8'h92; 6:return 8'h82; 7:return 8'hf8; 8:return 8'h80; 9:return 8'h90;
            default:return 8'hff;
        endcase
    endfunction
    always_comb begin
        seg_sel = 6'h3f;
        if (DYNAMIC_WORLD) begin
            seg_dig=digit_pattern(world_bcd[digit*4+:4]);
            if (digit==3) seg_dig[7]=0;
        end else if (STATIC_WORLD) begin
            // Golden tick-zero population and year: 050.000.
            case (digit)
                0,1,2,5: seg_dig = 8'hc0;
                3: seg_dig = 8'h40; // 0 and decimal point
                4: seg_dig = 8'h92; // 5
                default: seg_dig = 8'hff;
            endcase
        end else begin
            case (digit)
                0: seg_dig = 8'hf9; // 1
                1: seg_dig = 8'hc0; // 0
                2: seg_dig = 8'h12; // 5 and decimal point
                3: seg_dig = 8'hb0; // 3
                4: seg_dig = 8'hc0; // 0
                5: seg_dig = 8'hf8; // 7
                default: seg_dig = 8'hff;
            endcase
        end
        if (!reset && digit < 6 && scan_count > 4 && scan_count < 49995)
            seg_sel[digit] = 1'b0;
        if (reset)
            seg_dig = 8'hff;
    end

    hdmi_720p #(.STATIC_WORLD(STATIC_WORLD),.DYNAMIC_WORLD(DYNAMIC_WORLD),.AUTONOMOUS_WORLD(AUTONOMOUS_WORLD),.VDMA_ONLY(VDMA_ONLY)) video (
        .sys_clk(sys_clk_50m), .reset(reset), .view_key_n(key_stable[3]), .key_buttons_n(key_stable[2:0]), .uart_rx(uart_rxd),
        .ext_tx_req(ext_tx_req), .ext_tx_data(ext_tx_data), .ext_tx_ack(ext_tx_ack),
        .map_status(map_status), .map_tick(map_tick), .map_hash(map_hash), .repro_locked_out(repro_locked_pixel), .ready(hdmi_out_en),
        .clk_p(hdmi_clk_p), .clk_n(hdmi_clk_n), .d_p(hdmi_d_p), .d_n(hdmi_d_n),
        .active_view(view_mode_pixel), .underrun(underrun_pixel),.world_uart_tx(world_uart_tx),
        .world_display_bcd(world_display_bcd),.world_display_toggle(world_display_toggle),
        .pixel_clk_out(pixel_clk_out),
        .vdma_enable(vdma_enable),.vdma_req_tog(vdma_req_tog),.vdma_req_row(vdma_req_row),
        .vdma_vblank_tog(vdma_vblank_tog),.vdma_rd_addr(vdma_rd_addr),.vdma_rd_data(vdma_rd_data)
    );
    // Fixed-mode DVI-compatible output does not use EDID. The board has pull-ups.
    assign hdmi_scl = 1'bz;
    assign hdmi_sda = 1'bz;

    if (DYNAMIC_WORLD) begin : dynamic_console
        assign uart_txd=world_uart_tx;
    end else if (STATIC_WORLD) begin : world_console
        wire [7:0] mode_char=8'd48+{6'd0,view_status_sync2[1:0]};
        wire [7:0] underrun_char=8'd48+{7'd0,view_status_sync2[2]};
        wire [30*8-1:0] message={"SILICONARIUM P1 720P M=",mode_char," U=",underrun_char,8'h0d,8'h0a};
        uart_periodic_message #(.MESSAGE_BYTES(30)) console (
            .clk(sys_clk_50m), .reset(reset), .message(message), .tx(uart_txd)
        );
    end else begin : bars_console
        uart_phase0_banner console (.clk(sys_clk_50m), .reset(reset), .tx(uart_txd));
    end
endmodule

module uart_phase0_banner #(
    parameter integer INTERVAL_CYCLES = 50000000
) (
    input  logic clk,
    input  logic reset,
    output wire  tx
);
    localparam integer MESSAGE_BYTES = 22;
    localparam logic [MESSAGE_BYTES*8-1:0] MESSAGE = {"SILICONARIUM P0 720P", 8'h0d, 8'h0a};
    uart_periodic_message #(.MESSAGE_BYTES(MESSAGE_BYTES),.INTERVAL_CYCLES(INTERVAL_CYCLES)) sender (
        .clk(clk),.reset(reset),.message(MESSAGE),.tx(tx)
    );
endmodule

module uart_periodic_message #(
    parameter integer MESSAGE_BYTES = 22,
    parameter integer INTERVAL_CYCLES = 50000000,
    parameter integer BAUD_TICKS = 434
) (
    input logic clk,
    input logic reset,
    input logic [MESSAGE_BYTES*8-1:0] message,
    output wire tx
);
    logic [$clog2(INTERVAL_CYCLES+1)-1:0] interval_count;
    logic [$clog2(BAUD_TICKS+1)-1:0] baud_count;
    logic [3:0] bit_count;
    logic [$clog2(MESSAGE_BYTES+1)-1:0] byte_index;
    logic [MESSAGE_BYTES*8-1:0] latched_message;
    logic [9:0] shift;
    logic sending;
    assign tx = sending ? shift[0] : 1'b1;

    always_ff @(posedge clk) begin
        if (reset) begin
            interval_count <= 0;
            baud_count <= 0;
            bit_count <= 0;
            byte_index <= 0;
            shift <= 10'h3ff;
            sending <= 0;
            latched_message <= 0;
        end else if (!sending) begin
            if (interval_count == INTERVAL_CYCLES-1) begin
                interval_count <= 0;
                baud_count <= 0;
                bit_count <= 0;
                byte_index <= 0;
                latched_message <= message;
                shift <= {1'b1, message[MESSAGE_BYTES*8-1 -: 8], 1'b0};
                sending <= 1;
            end else begin
                interval_count <= interval_count + 1'b1;
            end
        end else if (baud_count == BAUD_TICKS-1) begin
            baud_count <= 0;
            if (bit_count != 9) begin
                bit_count <= bit_count + 1'b1;
                shift <= {1'b1, shift[9:1]};
            end else if (byte_index != MESSAGE_BYTES-1) begin
                bit_count <= 0;
                byte_index <= byte_index + 1'b1;
                shift <= {1'b1, latched_message[(MESSAGE_BYTES-1-byte_index)*8-1 -: 8], 1'b0};
            end else begin
                sending <= 0;
            end
        end else begin
            baud_count <= baud_count + 1'b1;
        end
    end
endmodule
