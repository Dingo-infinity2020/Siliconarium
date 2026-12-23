`timescale 1ns/1ps
// Zero-BRAM AXI4-Lite MMIO bridge replacing axi_uartlite for MicroBlaze -> PPU link.
// 0x00 (W): TX_BYTE [7:0] -> toggle handshake into pixel_clk domain (~10 MB/s)
// 0x04 (R): STATUS  {rst_btn_tog, free_cnt[14:0], map_status[14:0], tx_busy}
// 0x08 (R): COMMITTED_TICK [31:0]
// 0x0C (R): COMMITTED_HASH [31:0]
module axi_map_bridge (
    input  wire        s_axi_aclk,
    input  wire        s_axi_aresetn,
    input  wire [3:0]  s_axi_awaddr,
    input  wire        s_axi_awvalid,
    output reg         s_axi_awready,
    input  wire [31:0] s_axi_wdata,
    input  wire [3:0]  s_axi_wstrb,
    input  wire        s_axi_wvalid,
    output reg         s_axi_wready,
    output reg  [1:0]  s_axi_bresp,
    output reg         s_axi_bvalid,
    input  wire        s_axi_bready,
    input  wire [3:0]  s_axi_araddr,
    input  wire        s_axi_arvalid,
    output reg         s_axi_arready,
    output reg  [31:0] s_axi_rdata,
    output reg  [1:0]  s_axi_rresp,
    output reg         s_axi_rvalid,
    input  wire        s_axi_rready,

    output reg         map_tx_req,
    output reg  [7:0]  map_tx_data,
    input  wire        map_tx_ack,
    input  wire [14:0] map_status,
    input  wire [31:0] map_tick,
    input  wire [31:0] map_hash,
    input  wire        rst_btn_tog
);
    (* ASYNC_REG = "TRUE" *) reg tx_ack_sync1, tx_ack_sync2;
    (* ASYNC_REG = "TRUE" *) reg rst_btn_tog_sync1, rst_btn_tog_sync2;
    (* ASYNC_REG = "TRUE" *) reg [14:0] ppu_status_sync1, ppu_status_sync2;
    (* ASYNC_REG = "TRUE" *) reg [31:0] ppu_tick_sync1, ppu_tick_sync2;
    (* ASYNC_REG = "TRUE" *) reg [31:0] ppu_hash_sync1, ppu_hash_sync2;
    reg [14:0] free_cnt;

    wire tx_busy = (map_tx_req != tx_ack_sync2);

    always @(posedge s_axi_aclk) begin
        if (!s_axi_aresetn) begin
            tx_ack_sync1 <= 1'b0;
            tx_ack_sync2 <= 1'b0;
            rst_btn_tog_sync1 <= 1'b0;
            rst_btn_tog_sync2 <= 1'b0;
            ppu_status_sync1 <= 15'd0;
            ppu_status_sync2 <= 15'd0;
            ppu_tick_sync1 <= 32'd0;
            ppu_tick_sync2 <= 32'd0;
            ppu_hash_sync1 <= 32'd0;
            ppu_hash_sync2 <= 32'd0;
            free_cnt <= 15'd0;
        end else begin
            tx_ack_sync1 <= map_tx_ack;
            tx_ack_sync2 <= tx_ack_sync1;
            rst_btn_tog_sync1 <= rst_btn_tog;
            rst_btn_tog_sync2 <= rst_btn_tog_sync1;
            ppu_status_sync1 <= map_status;
            ppu_status_sync2 <= ppu_status_sync1;
            ppu_tick_sync1 <= map_tick;
            ppu_tick_sync2 <= ppu_tick_sync1;
            ppu_hash_sync1 <= map_hash;
            ppu_hash_sync2 <= ppu_hash_sync1;
            free_cnt <= free_cnt + 15'd1;
        end
    end

    // Write channel: accept AW+W together when not holding a response.
    wire wr_accept = !s_axi_bvalid && s_axi_awvalid && s_axi_wvalid;
    always @(posedge s_axi_aclk) begin
        if (!s_axi_aresetn) begin
            s_axi_awready <= 1'b0;
            s_axi_wready <= 1'b0;
            s_axi_bvalid <= 1'b0;
            s_axi_bresp <= 2'b00;
            map_tx_req <= 1'b0;
            map_tx_data <= 8'd0;
        end else begin
            s_axi_awready <= 1'b0;
            s_axi_wready <= 1'b0;
            if (wr_accept) begin
                s_axi_awready <= 1'b1;
                s_axi_wready <= 1'b1;
                s_axi_bvalid <= 1'b1;
                s_axi_bresp <= 2'b00;
                if (s_axi_awaddr[3:2] == 2'b00 && !tx_busy) begin
                    map_tx_data <= s_axi_wdata[7:0];
                    map_tx_req <= ~map_tx_req;
                end
            end else if (s_axi_bvalid && s_axi_bready) begin
                s_axi_bvalid <= 1'b0;
            end
        end
    end

    // Read channel: single-cycle register snapshot.
    always @(posedge s_axi_aclk) begin
        if (!s_axi_aresetn) begin
            s_axi_arready <= 1'b0;
            s_axi_rvalid <= 1'b0;
            s_axi_rresp <= 2'b00;
            s_axi_rdata <= 32'd0;
        end else begin
            s_axi_arready <= 1'b0;
            if (!s_axi_rvalid && s_axi_arvalid) begin
                s_axi_arready <= 1'b1;
                s_axi_rvalid <= 1'b1;
                s_axi_rresp <= 2'b00;
                case (s_axi_araddr[3:2])
                    2'b01:   s_axi_rdata <= {rst_btn_tog_sync2, free_cnt, ppu_status_sync2, tx_busy};
                    2'b10:   s_axi_rdata <= ppu_tick_sync2;
                    2'b11:   s_axi_rdata <= ppu_hash_sync2;
                    default: s_axi_rdata <= {24'd0, map_tx_data};
                endcase
            end else if (s_axi_rvalid && s_axi_rready) begin
                s_axi_rvalid <= 1'b0;
            end
        end
    end
endmodule