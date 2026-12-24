`timescale 1ns/1ps
module world_video_720p #(
    parameter bit DYNAMIC_WORLD = 0,
    parameter bit AUTONOMOUS_WORLD = 0,
    parameter bit VDMA_ONLY = 0
) (
    input  logic        clk,
    input  logic        reset,
    input  logic        view_key_n,
    input  logic [2:0]  key_buttons_n,
    input  logic        uart_rx,
    input  logic        ext_tx_req,
    input  logic [7:0]  ext_tx_data,
    output wire         ext_tx_ack,
    output wire [14:0]  map_status,
    output wire [31:0]  map_tick,
    output wire [31:0]  map_hash,
    output wire         repro_locked_out,
    output logic [23:0] rgb,
    output logic        de,
    output logic        hsync,
    output logic        vsync,
    output logic [1:0]  active_view,
    output logic        underrun,
    output wire         world_uart_tx,
    output wire [23:0]  world_display_bcd,
    output wire         world_display_toggle,
    input  wire         vdma_enable,
    output logic        vdma_req_tog,
    output logic [8:0]  vdma_req_row,
    output logic        vdma_vblank_tog,
    output wire  [9:0]  vdma_rd_addr,
    input  wire  [31:0] vdma_rd_data
);
    logic [10:0] x;
    logic [9:0] y;
    (* ASYNC_REG = "TRUE" *) logic [1:0] view_key_sync = 2'b11;
    (* ASYNC_REG = "TRUE" *) logic [2:0] kbtn_sync1 = 3'b111, kbtn_sync2 = 3'b111;
    logic [2:0] kbtn_prev = 3'b111;
    logic [1:0] k1_cnt = 0, k2_cnt = 0, k3_cnt = 0;
    logic key_previous;
    logic [1:0] requested_view;

    // 720p60 is the validated hardware link: 640x360 logical pixels, repeated 2x2.
    // Start in the final vertical blank lines so logical line zero can be prepared.
    always_ff @(posedge clk) begin
        if (reset) begin
            x<=0; y<=748;
            view_key_sync<=2'b11; key_previous<=1; requested_view<=0; active_view<=0;
            kbtn_sync1<=3'b111; kbtn_sync2<=3'b111; kbtn_prev<=3'b111;
            k1_cnt<=0; k2_cnt<=0; k3_cnt<=0;
        end else begin
            if (x==1649) begin x<=0; y<=y==749 ? 0 : y+1'b1; end
            else x<=x+1'b1;

            view_key_sync<={view_key_sync[0],view_key_n};
            key_previous<=view_key_sync[1];
            if (key_previous && !view_key_sync[1]) requested_view<=requested_view+1'b1;
            // Synchronize debounced KEY1..KEY3 into pixel clock and count falling edges (modulo 4).
            kbtn_sync1<=key_buttons_n;
            kbtn_sync2<=kbtn_sync1;
            kbtn_prev<=kbtn_sync2;
            if (kbtn_prev[0] && !kbtn_sync2[0]) k1_cnt<=k1_cnt+1'b1;
            if (kbtn_prev[1] && !kbtn_sync2[1]) k2_cnt<=k2_cnt+1'b1;
            if (kbtn_prev[2] && !kbtn_sync2[2]) k3_cnt<=k3_cnt+1'b1;
            // A camera change becomes visible at a frame boundary only.
            if (x==0 && y==720) active_view<=requested_view;
        end
    end

    wire prefill = x==1 && y==748;
    wire next_line = x==1 && y<718 && !y[0];
    wire [8:0] target_row = prefill ? 0 : y[9:1]+1'b1;
    wire render_busy, render_done, write_valid;
    wire [9:0] write_x;
    wire [4:0] write_color;
    wire render_request = !reset && (prefill || next_line);
    wire render_start = render_request && !render_busy;
    wire map_write_valid,map_check_read,sprite_budget_cut;
    wire [13:0] map_write_addr,map_check_addr;
    wire [55:0] map_write_data,map_check_data;
    wire [31:0] world_tick,world_hash;
    wire transport_error,lfsr_verified,ext_packet_pending,ext_updater_busy,ext_vis_pending;
    wire [7:0] active_cam_x, active_vis_flags;
    wire [6:0] active_cam_y, active_part_count;
    wire [5:0] active_lightning_zone, part_read_addr;
    wire [15:0] active_tick_lo16;
    wire [8:0] active_ent_count;
    wire [7:0] ent_read_addr;
    wire [47:0] ent_read_data;
    wire [23:0] part_read_data;

    if (!VDMA_ONLY) begin : legacy_ppu
        world_line_renderer #(.DYNAMIC_WORLD(DYNAMIC_WORLD)) renderer (
            .clk(clk), .reset(reset), .start(render_start), .row(target_row), .view_mode(active_view),
            .busy(render_busy), .done(render_done), .write_valid(write_valid),
            .write_x(write_x), .write_color(write_color), .map_write_valid(map_write_valid),
            .map_write_addr(map_write_addr), .map_write_data(map_write_data),
            .map_check_read(map_check_read), .map_check_addr(map_check_addr), .map_check_data(map_check_data),
            .sprite_budget_cut(sprite_budget_cut),
            .cam_x(active_cam_x), .cam_y(active_cam_y), .anim_tick(active_tick_lo16),
            .ent_count(active_ent_count), .part_count(active_part_count),
            .ent_read_addr(ent_read_addr), .ent_read_data(ent_read_data),
            .part_read_addr(part_read_addr), .part_read_data(part_read_data)
        );
    end else begin : vdma_only_ppu_stub
        assign render_busy=0; assign render_done=0; assign write_valid=0;
        assign write_x=0; assign write_color=0; assign map_check_read=0;
        assign map_check_addr=0; assign sprite_budget_cut=0;
        assign ent_read_addr=0; assign part_read_addr=0;
    end

    function automatic logic [7:0] hex_nibble(input logic [3:0] nibble);
        return nibble<10 ? 8'd48+nibble : 8'd55+nibble;
    endfunction
    function automatic logic [63:0] hex_word(input logic [31:0] value);
        logic [63:0] encoded;
        for (integer i=0;i<8;i=i+1) encoded[63-i*8-:8]=hex_nibble(value[31-i*4-:4]);
        return encoded;
    endfunction

    if (VDMA_ONLY) begin : vdma_only_transport
        assign ext_tx_ack=ext_tx_req;
        assign ext_packet_pending=0; assign ext_updater_busy=0; assign ext_vis_pending=0;
        assign map_write_valid=0; assign map_write_addr=0; assign map_write_data=0;
        assign world_tick=0; assign world_hash=0; assign world_display_bcd=24'h050000;
        assign world_display_toggle=0; assign transport_error=0; assign lfsr_verified=1;
        assign active_cam_x=0; assign active_cam_y=0; assign active_vis_flags=0;
        assign active_lightning_zone=0; assign active_tick_lo16=0;
        assign active_ent_count=0; assign active_part_count=0;
        assign ent_read_data=0; assign part_read_data=0;
        assign world_uart_tx=1'b1;
        assign map_status={k3_cnt,k2_cnt,k1_cnt,1'b0,1'b0,1'b0,1'b0,1'b1,underrun,active_view,1'b0};
        assign map_tick=32'd0;
        assign map_hash=32'd0;
        assign repro_locked_out=1'b0;
    end else if (DYNAMIC_WORLD) begin : live_transport
        phase2_world_uart world_update (
            .clk(clk),.reset(reset),.rx(uart_rx),.vblank_start(x==0 && y==720),
            .ext_tx_req(ext_tx_req),.ext_tx_data(ext_tx_data),.ext_tx_ack(ext_tx_ack),
            .ext_packet_pending(ext_packet_pending),.ext_updater_busy(ext_updater_busy),.ext_vis_pending(ext_vis_pending),
            .map_write_valid(map_write_valid),.map_write_addr(map_write_addr),.map_write_data(map_write_data),
            .map_check_read(map_check_read),.map_check_addr(map_check_addr),.map_check_data(map_check_data),
            .committed_tick(world_tick),.committed_hash(world_hash),.committed_bcd(world_display_bcd),
            .display_toggle(world_display_toggle),.transport_error(transport_error),.lfsr_verified(lfsr_verified),
            .active_cam_x(active_cam_x),.active_cam_y(active_cam_y),
            .active_vis_flags(active_vis_flags),.active_lightning_zone(active_lightning_zone),
            .active_tick_lo16(active_tick_lo16),.active_ent_count(active_ent_count),.active_part_count(active_part_count),
            .ent_read_addr(ent_read_addr),.ent_read_data(ent_read_data),
            .part_read_addr(part_read_addr),.part_read_data(part_read_data)
        );
        wire [64*8-1:0] status_message={"SILICONARIUM P2 T=",hex_word(world_tick)," H=",hex_word(world_hash),
            " E=",hex_nibble({3'b0,transport_error})," M=",hex_nibble({2'b0,active_view}),
            " U=",hex_nibble({3'b0,underrun})," L=",hex_nibble({3'b0,lfsr_verified}),
            " B=",hex_nibble({3'b0,sprite_budget_cut}),
            " K=",hex_nibble({2'b0,k3_cnt}),hex_nibble({k2_cnt,k1_cnt}),8'h0d,8'h0a};
        uart_periodic_message #(.MESSAGE_BYTES(64),.INTERVAL_CYCLES(1237500),.BAUD_TICKS(321)) telemetry (
            .clk(clk),.reset(reset),.message(status_message),.tx(world_uart_tx)
        );
        assign map_status={k3_cnt,k2_cnt,k1_cnt,ext_vis_pending,ext_updater_busy,ext_packet_pending,sprite_budget_cut,lfsr_verified,underrun,active_view,transport_error};
        assign map_tick=world_tick;
        assign map_hash=world_hash;
        assign repro_locked_out=active_vis_flags[5];
    end else begin : frozen_transport
        assign ext_tx_ack=0; assign ext_packet_pending=0; assign ext_updater_busy=0; assign ext_vis_pending=0;
        assign map_status=0; assign map_tick=0; assign map_hash=0; assign repro_locked_out=0;
        assign map_write_valid=0; assign map_write_addr=0; assign map_write_data=0;
        assign map_check_read=0; assign map_check_addr=0;
        assign world_tick=0; assign world_hash=0; assign transport_error=0; assign lfsr_verified=0;
        assign world_uart_tx=1; assign world_display_bcd=24'h050000; assign world_display_toggle=0;
        assign active_cam_x=8'd32; assign active_cam_y=7'd28;
        assign active_vis_flags=0; assign active_lightning_zone=0; assign active_tick_lo16=0;
        assign active_ent_count=0; assign active_part_count=0;
        assign ent_read_data=0; assign part_read_data=0;
    end

    // Two 640x5-bit line memories. Scanout owns the current logical row while
    // the renderer fills the alternate bank with the next logical row.
    (* ram_style = "block" *) logic [4:0] bank0 [0:639];
    (* ram_style = "block" *) logic [4:0] bank1 [0:639];
    logic write_bank;
    logic [8:0] write_row, row0, row1;
    logic [1:0] bank_valid;
    wire [8:0] scan_row = y[9:1];
    wire [9:0] scan_x = x[10:1];
    wire scan_bank = y[1];
    wire active = !reset && x<1280 && y<720;
    wire row_ready = scan_bank ? bank_valid[1] && row1==scan_row : bank_valid[0] && row0==scan_row;
    assign vdma_rd_addr = scan_row[0] ? (10'd320 + {1'b0, scan_x[9:1]}) : {1'b0, scan_x[9:1]};
    logic [4:0] read0, read1;
    if (!VDMA_ONLY) begin : legacy_linebuf
        always_ff @(posedge clk) begin
            if (write_valid && !reset && !write_bank) bank0[write_x]<=write_color;
            if (write_valid && !reset && write_bank) bank1[write_x]<=write_color;
            if (active) begin read0<=bank0[scan_x]; read1<=bank1[scan_x]; end
        end
    end else begin : no_legacy_linebuf
        always_comb begin read0=5'd0; read1=5'd0; end
    end

    logic [2:0] vdma_req_delay;
    always_ff @(posedge clk) begin
        if (reset) begin
            write_bank<=0; write_row<=0; row0<=0; row1<=0; bank_valid<=0; underrun<=0;
            vdma_req_tog<=0; vdma_req_row<=0; vdma_vblank_tog<=0; vdma_req_delay<=0;
        end else begin
            // Hold vdma_req_row stable for 3 pixel_clk cycles (~40 ns) before toggling
            // vdma_req_tog so all 9 bits settle cleanly across the pixel_clk -> s_axi_aclk CDC.
            if (prefill || next_line) begin
                vdma_req_row<=target_row;
                vdma_req_delay<=3'd3;
            end else if (vdma_req_delay!=3'd0) begin
                vdma_req_delay<=vdma_req_delay-3'd1;
                if (vdma_req_delay==3'd1) vdma_req_tog<=~vdma_req_tog;
            end
            if (x==0 && y==720) begin
                vdma_vblank_tog<=~vdma_vblank_tog;
            end
            if (render_done) begin
                bank_valid[write_bank]<=1;
                if (write_bank) row1<=write_row;
                else row0<=write_row;
            end
            if (render_start) begin
                write_bank<=target_row[0]; write_row<=target_row; bank_valid[target_row[0]]<=0;
            end
            if ((render_request && render_busy) || (active && !row_ready)) underrun<=1;
        end
    end

    // Independent HDMI OSD overlay, using the exported column-oriented 5x7 font.
    (* rom_style = "distributed" *) logic [7:0] text_rom [0:767];
    (* rom_style = "distributed" *) logic [7:0] font_rom [0:474];
    logic [23:0] palette_rom [0:31];
    initial begin
        if (AUTONOMOUS_WORLD) $readmemh("osd_text_autonomous.mem",text_rom);
        else if (DYNAMIC_WORLD) $readmemh("osd_text_dynamic.mem",text_rom);
        else $readmemh("osd_text.mem",text_rom);
        $readmemh("font5x7_ascii.mem",font_rom);
        $readmemh("palette32_rgb888.mem",palette_rom);
    end

    wire [9:0] text_x = scan_x>=4 ? scan_x-4 : 0;
    wire [6:0] character = text_x/6;
    wire [2:0] glyph_column = text_x%6;
    wire second_line = scan_row>=351;
    wire [2:0] glyph_row = second_line ? scan_row-351 : scan_row-343;
    wire glyph_active = active && scan_x>=4 && character<96 && glyph_column<5 &&
        ((scan_row>=343 && scan_row<350) || (scan_row>=351 && scan_row<358));
    wire [9:0] text_addr = {active_view,second_line}*10'd96 + character;
    logic [7:0] osd_character;
    always_comb begin
        osd_character=glyph_active ? text_rom[text_addr] : 8'd32;
        if (DYNAMIC_WORLD && glyph_active && second_line) begin
            if (character>=7 && character<=14)
                osd_character=hex_nibble(world_tick[(14-character)*4+:4]);
            else if (character>=22 && character<=24)
                osd_character=hex_nibble(world_display_bcd[12+(24-character)*4+:4]);
            else if (character>=33 && character<=35)
                osd_character=hex_nibble(world_display_bcd[(35-character)*4+:4]);
            else if (active_vis_flags[6] && character>=80 && character<=84) begin
                case (character)
                    80: osd_character=8'd80; // P
                    81: osd_character=8'd65; // A
                    82: osd_character=8'd85; // U
                    83: osd_character=8'd83; // S
                    default: osd_character=8'd69; // E
                endcase
            end else if (active_vis_flags[7] && character>=80 && character<=83) begin
                case (character)
                    80: osd_character=8'd70; // F
                    81: osd_character=8'd65; // A
                    82: osd_character=8'd83; // S
                    default: osd_character=8'd84; // T
                endcase
            end else if (active_vis_flags[5] && character>=87 && character<=90) begin
                case (character)
                    87: osd_character=8'd76; // L
                    88: osd_character=8'd79; // O
                    89: osd_character=8'd67; // C
                    default: osd_character=8'd75; // K
                endcase
            end
        end
    end

    logic de1, de2, hs1, hs2, vs1, vs2;
    logic scan_bank1, row_ready1, glyph_active1, glyph_active2, bar1, bar2;
    logic separator1, separator2;
    logic [2:0] glyph_column1, glyph_row1, glyph_row2;
    logic [7:0] char_q, font_q;
    logic [4:0] scene_q;
    logic [15:0] vdma_rgb565_q;
    wire [23:0] vdma_rgb888 = {
        vdma_rgb565_q[15:11], vdma_rgb565_q[15:13],
        vdma_rgb565_q[10:5],  vdma_rgb565_q[10:9],
        vdma_rgb565_q[4:0],   vdma_rgb565_q[4:2]
    };
    // Tier 2: exact Eclipse & localized Lightning CLUT index remap (0 BRAM36)
    logic [9:0] sx1, sx2;
    logic [8:0] sy1, sy2;
    wire eclipse_active = active_vis_flags[0];
    wire lightning_active = (active_vis_flags[3:2] != 2'b00);
    wire [2:0] lzx = active_lightning_zone[2:0];
    wire [2:0] lzy = active_lightning_zone[5:3];
    wire [7:0] lz_tx0 = lzx * 8'd20;
    wire [6:0] lz_ty0 = lzy * 7'd18;
    wire signed [11:0] l_px0 = active_view[0] ? ($signed({4'b0,lz_tx0}) - $signed({4'b0,active_cam_x})) * 8 : $signed({4'b0,lz_tx0}) * 4;
    wire signed [11:0] l_py0 = active_view[0] ? ($signed({5'b0,lz_ty0}) - $signed({5'b0,active_cam_y})) * 8 : $signed({5'b0,lz_ty0}) * 4;
    wire signed [11:0] l_px1 = l_px0 + (active_view[0] ? 12'sd160 : 12'sd80);
    wire signed [11:0] l_py1 = l_py0 + (active_view[0] ? 12'sd144 : 12'sd72);
    wire in_lightning2 = lightning_active && !bar2 &&
        $signed({2'b0,sx2}) >= l_px0 && $signed({2'b0,sx2}) < l_px1 &&
        $signed({3'b0,sy2}) >= l_py0 && $signed({3'b0,sy2}) < l_py1;

    function automatic logic [4:0] apply_clut_fx(input logic [4:0] c, input logic do_ecl, input logic do_lgt);
        logic [4:0] r;
        r = c;
        if (do_ecl) begin
            case (r)
                5'd11: r = 5'd10;
                5'd10: r = 5'd12;
                5'd5:  r = 5'd6;
                5'd4:  r = 5'd3;
                5'd3:  r = 5'd2;
                5'd2:  r = 5'd1;
                default: ;
            endcase
        end
        if (do_lgt) begin
            case (r)
                5'd1:  r = 5'd2;
                5'd3:  r = 5'd4;
                5'd4:  r = 5'd31;
                5'd18: r = 5'd31;
                5'd29: r = 5'd31;
                default: ;
            endcase
        end
        return r;
    endfunction

    wire [8:0] font_addr = ((char_q>=32 && char_q<=126) ? (char_q-32)*9'd5 : 9'd0) + glyph_column1;
    wire [4:0] base_index = !de2 ? 0 : bar2 ?
        (separator2 ? 19 : glyph_active2 && font_q[glyph_row2] ? 20 : 0) : scene_q;
    wire [4:0] final_index = (!de2 || bar2) ? base_index : apply_clut_fx(base_index, eclipse_active, in_lightning2);

    always_ff @(posedge clk) begin
        if (reset) begin
            de1<=0; de2<=0; de<=0; hs1<=0; hs2<=0; hsync<=0; vs1<=0; vs2<=0; vsync<=0;
            scan_bank1<=0; row_ready1<=0; glyph_active1<=0; glyph_active2<=0;
            bar1<=0; bar2<=0; separator1<=0; separator2<=0;
            sx1<=0; sx2<=0; sy1<=0; sy2<=0;
            glyph_column1<=0; glyph_row1<=0; glyph_row2<=0; char_q<=32; font_q<=0; scene_q<=0; vdma_rgb565_q<=0; rgb<=0;
        end else begin
            // Stage 1 aligns the synchronous line read with character ROM data.
            de1<=active; hs1<=x>=1390 && x<1430; vs1<=y>=725 && y<730;
            scan_bank1<=scan_bank; row_ready1<=row_ready;
            char_q<=osd_character;
            sx1<=scan_x; sy1<=scan_row;
            glyph_column1<=glyph_column; glyph_row1<=glyph_row; glyph_active1<=glyph_active;
            bar1<=scan_row>=342; separator1<=scan_row==342;

            // Stage 2 fetches the font column and selects the current scene index.
            de2<=de1; hs2<=hs1; vs2<=vs1;
            sx2<=sx1; sy2<=sy1;
            font_q<=font_rom[font_addr]; glyph_row2<=glyph_row1; glyph_active2<=glyph_active1;
            bar2<=bar1; separator2<=separator1;
            scene_q<=row_ready1 ? (scan_bank1 ? read1 : read0) : 24;
            vdma_rgb565_q<=sx1[0] ? vdma_rd_data[31:16] : vdma_rd_data[15:0];

            // Stage 3 expands the 5-bit index (or RGB565 framebuffer) to RGB888 for the TMDS encoder.
            rgb<=(vdma_enable && de2) ? vdma_rgb888 : palette_rom[final_index]; de<=de2; hsync<=hs2; vsync<=vs2;
        end
    end
endmodule
