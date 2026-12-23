`timescale 1ns/1ps
// Packet transport and atomic frame-boundary map update. The host sends
// A5 5A | tick32 | count16 | expected_hash32 | popBCD16 | yearBCD16
// | count * (address16, cell56)
// | CRC16-CCITT, all multi-byte fields little endian. CRC excludes the magic.
module phase2_world_uart (
    input  logic        clk,
    input  logic        reset,
    input  logic        rx,
    input  logic        vblank_start,
    input  logic        ext_tx_req,
    input  logic [7:0]  ext_tx_data,
    output logic        ext_tx_ack,
    output wire         ext_packet_pending,
    output wire         ext_updater_busy,
    output wire         ext_vis_pending,
    output wire         map_write_valid,
    output wire [13:0]  map_write_addr,
    output wire [55:0]  map_write_data,
    output wire         map_check_read,
    output wire [13:0]  map_check_addr,
    input  wire [55:0]  map_check_data,
    output logic [31:0] committed_tick,
    output logic [31:0] committed_hash,
    output logic [23:0] committed_bcd,
    output logic        display_toggle,
    output logic        transport_error,
    output wire         lfsr_verified,
    // Visual frame outputs (atomically swapped on vblank_start)
    output logic [7:0]  active_cam_x,
    output logic [6:0]  active_cam_y,
    output logic [7:0]  active_vis_flags,
    output logic [5:0]  active_lightning_zone,
    output logic [15:0] active_tick_lo16,
    output logic [8:0]  active_ent_count,
    output logic [6:0]  active_part_count,
    input  wire [7:0]   ent_read_addr,
    output logic [47:0] ent_read_data,
    input  wire [5:0]   part_read_addr,
    output wire [23:0]  part_read_data
);
    `include "phase1_scene.svh"
    localparam integer MAX_RECORDS=1024;
    (* ram_style="block" *) logic [69:0] staging [0:MAX_RECORDS-1];
    logic [69:0] staged_q;
    wire [7:0] uart_rx_byte;
    wire uart_rx_valid, rx_error;
    uart_rx_7425 receiver (.clk(clk),.reset(reset),.rx(rx),.data(uart_rx_byte),.valid(uart_rx_valid),.framing_error(rx_error));
    (* ASYNC_REG = "TRUE" *) logic ext_req_sync1 = 1'b0, ext_req_sync2 = 1'b0;
    logic ext_rx_valid;
    always_ff @(posedge clk) begin
        if (reset) begin
            ext_req_sync1 <= 1'b0;
            ext_req_sync2 <= 1'b0;
            ext_tx_ack <= 1'b0;
            ext_rx_valid <= 1'b0;
        end else begin
            ext_req_sync1 <= ext_tx_req;
            ext_req_sync2 <= ext_req_sync1;
            ext_rx_valid <= 1'b0;
            if (ext_req_sync2 != ext_tx_ack) begin
                ext_tx_ack <= ext_req_sync2;
                ext_rx_valid <= 1'b1;
            end
        end
    end
    wire rx_valid = ext_rx_valid || uart_rx_valid;
    wire [7:0] rx_byte = ext_rx_valid ? ext_tx_data : uart_rx_byte;

    function automatic logic [15:0] crc_byte(input logic [15:0] previous,input logic [7:0] data);
        logic [15:0] next_crc;
        next_crc=previous^{data,8'h00};
        for (integer i=0;i<8;i=i+1)
            next_crc=next_crc[15] ? (next_crc<<1)^16'h1021 : next_crc<<1;
        return next_crc;
    endfunction

    // Double-buffered visual entity OAM (2x 256x48b = 2 RAMB18 / 1 BRAM36)
    // and distributed-RAM particle ring (2x 64x24b = 0 BRAM36).
    (* ram_style="block" *) logic [47:0] ent_bank0 [0:255];
    (* ram_style="block" *) logic [47:0] ent_bank1 [0:255];
    (* ram_style="distributed" *) logic [23:0] part_bank0 [0:63];
    (* ram_style="distributed" *) logic [23:0] part_bank1 [0:63];
    logic vis_active_bank;
    logic vis_pending;
    logic [7:0] pend_cam_x;
    logic [6:0] pend_cam_y;
    logic [7:0] pend_vis_flags;
    logic [5:0] pend_lightning_zone;
    logic [15:0] pend_tick_lo16;
    logic [8:0] pend_ent_count, vis_exp_ent, vis_rec_ent;
    logic [6:0] pend_part_count, vis_exp_part, vis_rec_part;
    logic [63:0] vis_header;
    logic [47:0] vis_word;
    logic [2:0] vis_byte;
    wire vis_wr_bank = !vis_active_bank;

    always_ff @(posedge clk) begin
        if (vis_active_bank) ent_read_data <= ent_bank1[ent_read_addr];
        else ent_read_data <= ent_bank0[ent_read_addr];
    end
    assign part_read_data = vis_active_bank ? part_bank1[part_read_addr] : part_bank0[part_read_addr];

    typedef enum logic [3:0] {
        MAGIC_A5, MAGIC_5A, HEADER, RECORD, CRC_LOW, CRC_HIGH,
        VIS_HEADER, VIS_ENT, VIS_PART, VIS_CRC_LOW, VIS_CRC_HIGH
    } packet_state_t;
    packet_state_t packet_state;
    logic [3:0] byte_number;
    logic [111:0] packet_header;
    logic [71:0] record_bytes;
    logic [15:0] crc, received_count, expected_count;
    logic [7:0] crc_low;
    logic [31:0] pending_tick,pending_hash;
    logic [23:0] pending_bcd;
    logic packet_pending,packet_fault;
    wire [15:0] received_address=record_bytes[15:0];
    wire [55:0] received_cell={rx_byte,record_bytes[63:16]};
    wire packet_taken;
    wire updater_busy;

    always_ff @(posedge clk) begin
        if (reset) begin
            packet_state<=MAGIC_A5; byte_number<=0; packet_header<=0; record_bytes<=0;
            crc<=16'hffff; received_count<=0; expected_count<=0; crc_low<=0;
            pending_tick<=0; pending_hash<=0; pending_bcd<=0; packet_pending<=0; packet_fault<=0;
            vis_active_bank<=0; vis_pending<=0;
            pend_cam_x<=SCENE_CAMERA_X; pend_cam_y<=SCENE_CAMERA_Y;
            pend_vis_flags<=0; pend_lightning_zone<=0; pend_tick_lo16<=0;
            pend_ent_count<=0; pend_part_count<=0;
            vis_exp_ent<=0; vis_rec_ent<=0; vis_exp_part<=0; vis_rec_part<=0;
            vis_header<=0; vis_word<=0; vis_byte<=0;
            active_cam_x<=SCENE_CAMERA_X; active_cam_y<=SCENE_CAMERA_Y;
            active_vis_flags<=0; active_lightning_zone<=0; active_tick_lo16<=0;
            active_ent_count<=0; active_part_count<=0;
        end else begin
            packet_fault<=0;
            if (packet_taken) packet_pending<=0;
            if (vblank_start && vis_pending) begin
                vis_active_bank<=!vis_active_bank;
                vis_pending<=0;
                active_cam_x<=pend_cam_x;
                active_cam_y<=pend_cam_y;
                active_vis_flags<=pend_vis_flags;
                active_lightning_zone<=pend_lightning_zone;
                active_tick_lo16<=pend_tick_lo16;
                active_ent_count<=pend_ent_count;
                active_part_count<=pend_part_count;
            end
            if (rx_error) begin packet_state<=MAGIC_A5; packet_fault<=1; end
            else if (rx_valid && !packet_pending && !updater_busy) begin
                case (packet_state)
                    MAGIC_A5: if (rx_byte==8'ha5) packet_state<=MAGIC_5A;
                    MAGIC_5A: begin
                        if (rx_byte==8'h5a) begin
                            packet_state<=HEADER; byte_number<=0; crc<=16'hffff; received_count<=0;
                        end else if (rx_byte==8'h5b) begin
                            packet_state<=VIS_HEADER; byte_number<=0; crc<=16'hffff;
                            vis_rec_ent<=0; vis_rec_part<=0; vis_byte<=0;
                        end else if (rx_byte!=8'ha5) packet_state<=MAGIC_A5;
                    end
                    HEADER: begin
                        packet_header[byte_number*8+:8]<=rx_byte;
                        crc<=crc_byte(crc,rx_byte);
                        if (byte_number==13) begin
                            pending_tick<=packet_header[31:0]; pending_hash<=packet_header[79:48];
                            pending_bcd<={packet_header[91:80],rx_byte[3:0],packet_header[103:96]};
                            expected_count<=packet_header[47:32]; byte_number<=0;
                            if (packet_header[47:32]>MAX_RECORDS) begin packet_fault<=1; packet_state<=MAGIC_A5; end
                            else if (packet_header[47:32]==0) packet_state<=CRC_LOW;
                            else packet_state<=RECORD;
                        end else byte_number<=byte_number+1'b1;
                    end
                    RECORD: begin
                        record_bytes[byte_number*8+:8]<=rx_byte;
                        crc<=crc_byte(crc,rx_byte);
                        if (byte_number==8) begin
                            byte_number<=0;
                            if (received_address>=14400) begin packet_fault<=1; packet_state<=MAGIC_A5; end
                            else begin
                                staging[received_count[9:0]]<={received_cell,received_address[13:0]};
                                received_count<=received_count+1'b1;
                                if (received_count+1'b1==expected_count) packet_state<=CRC_LOW;
                            end
                        end else byte_number<=byte_number+1'b1;
                    end
                    CRC_LOW: begin crc_low<=rx_byte; packet_state<=CRC_HIGH; end
                    CRC_HIGH: begin
                        if ({rx_byte,crc_low}==crc) packet_pending<=1;
                        else packet_fault<=1;
                        packet_state<=MAGIC_A5;
                    end
                    VIS_HEADER: begin
                        vis_header[byte_number*8+:8]<=rx_byte;
                        crc<=crc_byte(crc,rx_byte);
                        if (byte_number==7) begin
                            pend_cam_x<=vis_header[7:0] <= 80 ? vis_header[7:0] : 8'd80;
                            pend_cam_y<=vis_header[14:8] <= 45 ? vis_header[14:8] : 7'd45;
                            vis_exp_ent<={1'b0, vis_header[23:16]};
                            vis_exp_part<=vis_header[30:24] <= 64 ? vis_header[30:24] : 7'd64;
                            pend_vis_flags<=vis_header[39:32];
                            pend_lightning_zone<=vis_header[45:40];
                            pend_tick_lo16<={rx_byte, vis_header[55:48]};
                            vis_byte<=0; byte_number<=0;
                            if (vis_header[23:16]!=0) packet_state<=VIS_ENT;
                            else if (vis_header[30:24]!=0 && vis_header[30:24]<=64) packet_state<=VIS_PART;
                            else packet_state<=VIS_CRC_LOW;
                        end else byte_number<=byte_number+1'b1;
                    end
                    VIS_ENT: begin
                        vis_word[vis_byte*8+:8]<=rx_byte;
                        crc<=crc_byte(crc,rx_byte);
                        if (vis_byte==5) begin
                            vis_byte<=0;
                            if (!vis_pending) begin
                                if (vis_wr_bank) ent_bank1[vis_rec_ent[7:0]]<={rx_byte, vis_word[39:0]};
                                else ent_bank0[vis_rec_ent[7:0]]<={rx_byte, vis_word[39:0]};
                            end
                            vis_rec_ent<=vis_rec_ent+1'b1;
                            if (vis_rec_ent+1'b1==vis_exp_ent) begin
                                if (vis_exp_part!=0) packet_state<=VIS_PART;
                                else packet_state<=VIS_CRC_LOW;
                            end
                        end else vis_byte<=vis_byte+1'b1;
                    end
                    VIS_PART: begin
                        vis_word[vis_byte*8+:8]<=rx_byte;
                        crc<=crc_byte(crc,rx_byte);
                        if (vis_byte==2) begin
                            vis_byte<=0;
                            if (!vis_pending) begin
                                if (vis_wr_bank) part_bank1[vis_rec_part[5:0]]<={rx_byte, vis_word[15:0]};
                                else part_bank0[vis_rec_part[5:0]]<={rx_byte, vis_word[15:0]};
                            end
                            vis_rec_part<=vis_rec_part+1'b1;
                            if (vis_rec_part+1'b1==vis_exp_part) packet_state<=VIS_CRC_LOW;
                        end else vis_byte<=vis_byte+1'b1;
                    end
                    VIS_CRC_LOW: begin crc_low<=rx_byte; packet_state<=VIS_CRC_HIGH; end
                    VIS_CRC_HIGH: begin
                        if ({rx_byte,crc_low}==crc && !vis_pending) begin
                            pend_ent_count<=vis_exp_ent;
                            pend_part_count<=vis_exp_part;
                            vis_pending<=1;
                        end
                        packet_state<=MAGIC_A5;
                    end
                    default: packet_state<=MAGIC_A5;
                endcase
            end
        end
    end

    // Vertical blank provides 46,200 clocks before the first scanline prefill.
    // At most 2048 clocks apply the staged writes, and 28,801 clocks scan the
    // entire updated map for an independent FPGA-computed FNV projection hash.
    typedef enum logic [2:0] {WAIT_BLANK,APPLY_READ,APPLY_WRITE,HASH_PRIME,HASH_LOW,HASH_HIGH} update_state_t;
    update_state_t update_state;
    logic [15:0] apply_index, apply_count;
    logic [13:0] hash_index;
    logic [31:0] running_hash, target_tick,target_hash;
    logic [23:0] target_bcd;
    logic initial_hash_needed;
    logic commit_in_progress=0;
    // Configuration initializes the RAM and its metadata. A soft reset keeps
    // the committed map; the next vertical blank verifies it again.
    initial begin committed_tick=0; committed_hash=SCENE_INITIAL_HASH; committed_bcd=24'h050000; display_toggle=0; end
    wire [31:0] hash_low_next=(running_hash^map_check_data[31:0])*32'h01000193;
    wire [31:0] hash_high_next=(running_hash^{8'h00,map_check_data[55:32]})*32'h01000193;
    assign updater_busy=update_state!=WAIT_BLANK || commit_in_progress;
    assign ext_packet_pending=packet_pending;
    assign ext_updater_busy=updater_busy;
    assign ext_vis_pending=vis_pending;
    assign packet_taken=update_state==WAIT_BLANK && vblank_start && packet_pending;
    assign map_write_valid=!reset && update_state==APPLY_WRITE;
    assign map_write_addr=staged_q[13:0];
    assign map_write_data=staged_q[69:14];
    assign map_check_read=!reset && (update_state==HASH_PRIME || (update_state==HASH_HIGH && hash_index<14399));
    assign map_check_addr=update_state==HASH_PRIME ? 0 : hash_index+1'b1;
    always_ff @(posedge clk) if (update_state==APPLY_READ) staged_q<=staging[apply_index[9:0]];

    always_ff @(posedge clk) begin
        if (reset) begin
            // Keep the accepted staging buffer and its target metadata alive.
            // If RESET interrupted writes, replay them from the beginning at
            // the next vertical blank before accepting another packet.
            update_state<=WAIT_BLANK; apply_index<=0; hash_index<=0;
            running_hash<=0;
            transport_error<=0; initial_hash_needed<=1;
        end else begin
            if (packet_fault) transport_error<=1;
            case (update_state)
                WAIT_BLANK: if (vblank_start && (packet_pending || initial_hash_needed || commit_in_progress)) begin
                    apply_index<=0; hash_index<=0; running_hash<=32'h811c9dc5;
                    initial_hash_needed<=0;
                    if (commit_in_progress) begin
                        if (apply_count==0) update_state<=HASH_PRIME;
                        else update_state<=APPLY_READ;
                    end else if (packet_pending) begin
                        commit_in_progress<=1;
                        target_tick<=pending_tick; target_hash<=pending_hash; target_bcd<=pending_bcd; apply_count<=expected_count;
                        if (expected_count==0) update_state<=HASH_PRIME;
                        else update_state<=APPLY_READ;
                    end else begin
                        target_tick<=committed_tick; target_hash<=committed_hash; target_bcd<=committed_bcd; update_state<=HASH_PRIME;
                    end
                end
                APPLY_READ: update_state<=APPLY_WRITE;
                APPLY_WRITE: if (apply_index+1'b1==apply_count) update_state<=HASH_PRIME;
                    else begin apply_index<=apply_index+1'b1; update_state<=APPLY_READ; end
                HASH_PRIME: update_state<=HASH_LOW;
                HASH_LOW: begin running_hash<=hash_low_next; update_state<=HASH_HIGH; end
                HASH_HIGH: begin
                    running_hash<=hash_high_next;
                    if (hash_index==14399) begin
                        committed_tick<=target_tick; committed_hash<=hash_high_next;
                        committed_bcd<=target_bcd; display_toggle<=!display_toggle;
                        transport_error<=hash_high_next!=target_hash; update_state<=WAIT_BLANK;
                        commit_in_progress<=0;
                    end else begin hash_index<=hash_index+1'b1; update_state<=HASH_LOW; end
                end
                default: update_state<=WAIT_BLANK;
            endcase
        end
    end

    // Native FPGA LFSR parity check against the exact committed golden vectors.
    logic [31:0] lfsr_expected [0:15];
    initial $readmemh("lfsr_expected.mem",lfsr_expected);
    logic [31:0] lfsr;
    logic [3:0] lfsr_index;
    logic lfsr_done,lfsr_pass;
    wire [31:0] lfsr_next=(lfsr>>1)^(lfsr[0] ? 32'hD0000001 : 32'h0);
    always_ff @(posedge clk) begin
        if (reset) begin lfsr<=32'h7A35B001; lfsr_index<=0; lfsr_done<=0; lfsr_pass<=1; end
        else if (!lfsr_done) begin
            lfsr<=lfsr_next;
            if (lfsr_next!=lfsr_expected[lfsr_index]) lfsr_pass<=0;
            if (lfsr_index==15) lfsr_done<=1;
            else lfsr_index<=lfsr_index+1'b1;
        end
    end
    assign lfsr_verified=lfsr_done && lfsr_pass;
endmodule

module uart_rx_7425 (
    input logic clk,reset,rx,
    output logic [7:0] data,
    output logic valid,framing_error
);
    localparam integer BIT_TICKS=321; // 74.25 MHz / 231481 baud (axi_uartlite @ 230400, 100MHz/16/27, 0.075% err)
    (* ASYNC_REG="TRUE" *) logic [1:0] rx_sync=2'b11;
    typedef enum logic [1:0] {RX_IDLE,RX_START,RX_DATA,RX_STOP} rx_state_t;
    rx_state_t state;
    logic [9:0] samples;
    logic [2:0] bit_index;
    logic [7:0] shift;
    always_ff @(posedge clk) begin
        if (reset) begin rx_sync<=2'b11; state<=RX_IDLE; samples<=0; bit_index<=0; shift<=0; data<=0; valid<=0; framing_error<=0; end
        else begin
            rx_sync<={rx_sync[0],rx}; valid<=0; framing_error<=0;
            case (state)
                RX_IDLE: if (!rx_sync[1]) begin samples<=BIT_TICKS/2-1; state<=RX_START; end
                RX_START: if (samples==0) begin
                    if (!rx_sync[1]) begin samples<=BIT_TICKS-1; bit_index<=0; state<=RX_DATA; end
                    else state<=RX_IDLE;
                end else samples<=samples-1'b1;
                RX_DATA: if (samples==0) begin
                    shift[bit_index]<=rx_sync[1]; samples<=BIT_TICKS-1;
                    if (bit_index==7) state<=RX_STOP; else bit_index<=bit_index+1'b1;
                end else samples<=samples-1'b1;
                RX_STOP: if (samples==0) begin
                    state<=RX_IDLE;
                    if (rx_sync[1]) begin data<=shift; valid<=1; end else framing_error<=1;
                end else samples<=samples-1'b1;
            endcase
        end
    end
endmodule
