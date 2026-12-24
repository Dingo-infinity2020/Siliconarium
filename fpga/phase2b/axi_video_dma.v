`timescale 1ns/1ps
// M1: 640x360 RGB565 double-buffered AXI4-Burst Video DMA + ping-pong line buffer (1 BRAM36).
// AXI4-Lite slave registers (base 0x40620000):
//   0x00 CTRL       [0]=enable, [1]=W1S flip_req (auto-clears on vblank), [2]=W1C underrun_cnt
//   0x04 STATUS     [0]=active_bank, [1]=flip_pending, [2]=dma_busy, [3]=enable,
//                   [15:8]=underrun_cnt (sat), [31:16]=vsync_cnt (wraps)
//   0x08 BANK0_ADDR default 0x8F000000
//   0x0C BANK1_ADDR default 0x8F100000
module axi_video_dma (
    input  wire        s_axi_aclk,
    input  wire        s_axi_aresetn,
    // AXI4-Lite slave (control/status)
    input  wire [3:0]  s_axi_awaddr,
    input  wire        s_axi_awvalid,
    output reg         s_axi_awready,
    input  wire [31:0] s_axi_wdata,
    input  wire [3:0]  s_axi_wstrb,
    input  wire        s_axi_wvalid,
    output reg         s_axi_wready,
    output wire [1:0]  s_axi_bresp,
    output reg         s_axi_bvalid,
    input  wire        s_axi_bready,
    input  wire [3:0]  s_axi_araddr,
    input  wire        s_axi_arvalid,
    output reg         s_axi_arready,
    output reg  [31:0] s_axi_rdata,
    output wire [1:0]  s_axi_rresp,
    output reg         s_axi_rvalid,
    input  wire        s_axi_rready,
    // AXI4 read-only master (to DDR3 via interconnect S03_AXI)
    output reg  [31:0] m_axi_araddr,
    output wire [7:0]  m_axi_arlen,
    output wire [2:0]  m_axi_arsize,
    output wire [1:0]  m_axi_arburst,
    output wire        m_axi_arlock,
    output wire [3:0]  m_axi_arcache,
    output wire [2:0]  m_axi_arprot,
    output wire [3:0]  m_axi_arqos,
    output reg         m_axi_arvalid,
    input  wire        m_axi_arready,
    input  wire [31:0] m_axi_rdata,
    input  wire [1:0]  m_axi_rresp,
    input  wire        m_axi_rlast,
    input  wire        m_axi_rvalid,
    output wire        m_axi_rready,
    // Video domain interface (pixel_clk = 74.25 MHz)
    input  wire        pixel_clk,
    input  wire        vdma_req_tog,
    input  wire [8:0]  vdma_req_row,
    input  wire        vdma_vblank_tog,
    output wire        vdma_enable,
    input  wire [9:0]  vdma_rd_addr,
    output reg  [31:0] vdma_rd_data
);
    assign s_axi_bresp   = 2'b00;
    assign s_axi_rresp   = 2'b00;
    assign m_axi_arlen   = 8'd31;      // 32 beats per burst (128 bytes)
    assign m_axi_arsize  = 3'b010;     // 4 bytes per beat
    assign m_axi_arburst = 2'b01;      // INCR
    assign m_axi_arlock  = 1'b0;
    assign m_axi_arcache = 4'b0010;    // Normal non-cacheable bufferable
    assign m_axi_arprot  = 3'b000;
    assign m_axi_arqos   = 4'b1111;    // Highest priority for scanout
    assign m_axi_rready  = 1'b1;       // Always ready to sink into line buffer

    // Ping-pong line buffer: 2 banks x 320 x 32-bit = 640 x 32-bit (1 BRAM36).
    (* ram_style = "block" *) reg [31:0] line_buf [0:639];

    // Control registers (s_axi_aclk domain)
    reg        ctrl_enable;
    reg        active_bank;
    reg        flip_pending;
    reg [31:0] bank0_addr;
    reg [31:0] bank1_addr;
    reg [7:0]  underrun_cnt;
    reg [15:0] vsync_cnt;

    // CDC from pixel_clk -> s_axi_aclk
    (* ASYNC_REG = "TRUE" *) reg req_tog_s1, req_tog_s2, req_tog_s3;
    (* ASYNC_REG = "TRUE" *) reg vbl_tog_s1, vbl_tog_s2;
    reg vbl_tog_prev;
    (* ASYNC_REG = "TRUE" *) reg [8:0] req_row_s1, req_row_s2;
    reg [8:0] fetch_row_lat;

    // CDC from s_axi_aclk -> pixel_clk
    (* ASYNC_REG = "TRUE" *) reg en_pix_s1, en_pix_s2;
    always @(posedge pixel_clk) begin
        en_pix_s1 <= ctrl_enable;
        en_pix_s2 <= en_pix_s1;
        vdma_rd_data <= line_buf[vdma_rd_addr];
    end
    assign vdma_enable = en_pix_s2;

    wire req_pulse = (req_tog_s2 != req_tog_s3);
    wire vbl_pulse = (vbl_tog_s2 != vbl_tog_prev);

    // DMA state machine
    localparam [1:0] DMA_IDLE = 2'd0, DMA_AR = 2'd1, DMA_R = 2'd2;
    reg [1:0]  dma_state;
    reg        fetch_bank;
    reg [3:0]  burst_idx;     // 0..9 (10 bursts x 32 words = 320 words = 640 RGB565 px)
    reg [4:0]  beat_idx;      // 0..31
    reg [31:0] fetch_addr;
    wire       dma_busy = (dma_state != DMA_IDLE);

    // Line buffer write port (s_axi_aclk)
    wire [8:0] wr_word_idx = {burst_idx, beat_idx}; // 0..319
    wire [9:0] wr_buf_addr = fetch_bank ? (10'd320 + {1'b0, wr_word_idx}) : {1'b0, wr_word_idx};
    wire       buf_wr_en   = (dma_state == DMA_R) && m_axi_rvalid && m_axi_rready;

    always @(posedge s_axi_aclk) begin
        if (buf_wr_en) begin
            line_buf[wr_buf_addr] <= m_axi_rdata;
        end
    end

    // AXI4-Lite write channel helper
    reg aw_seen, w_seen;
    reg [3:0] aw_addr_lat;
    reg [31:0] w_data_lat;

    // Combined control, CDC, and DMA FSM
    always @(posedge s_axi_aclk) begin
        if (!s_axi_aresetn) begin
            s_axi_awready <= 1'b0;
            s_axi_wready  <= 1'b0;
            s_axi_bvalid  <= 1'b0;
            s_axi_arready <= 1'b0;
            s_axi_rvalid  <= 1'b0;
            s_axi_rdata   <= 32'd0;
            aw_seen       <= 1'b0;
            w_seen        <= 1'b0;
            aw_addr_lat   <= 4'd0;
            w_data_lat    <= 32'd0;

            ctrl_enable   <= 1'b0;
            active_bank   <= 1'b0;
            flip_pending  <= 1'b0;
            bank0_addr    <= 32'h8F00_0000;
            bank1_addr    <= 32'h8F10_0000;
            underrun_cnt  <= 8'd0;
            vsync_cnt     <= 16'd0;

            req_tog_s1    <= 1'b0;
            req_tog_s2    <= 1'b0;
            req_tog_s3    <= 1'b0;
            vbl_tog_s1    <= 1'b0;
            vbl_tog_s2    <= 1'b0;
            vbl_tog_prev  <= 1'b0;
            req_row_s1    <= 9'd0;
            req_row_s2    <= 9'd0;
            fetch_row_lat <= 9'd0;

            dma_state     <= DMA_IDLE;
            m_axi_arvalid <= 1'b0;
            m_axi_araddr  <= 32'd0;
            fetch_bank    <= 1'b0;
            burst_idx     <= 4'd0;
            beat_idx      <= 5'd0;
            fetch_addr    <= 32'd0;
        end else begin
            // CDC synchronizers
            req_tog_s1   <= vdma_req_tog;
            req_tog_s2   <= req_tog_s1;
            req_tog_s3   <= req_tog_s2;

            vbl_tog_s1   <= vdma_vblank_tog;
            vbl_tog_s2   <= vbl_tog_s1;
            vbl_tog_prev <= vbl_tog_s2;

            req_row_s1   <= vdma_req_row;
            req_row_s2   <= req_row_s1;

            // Default one-shot AXI4-Lite ready strobes
            s_axi_awready <= 1'b0;
            s_axi_wready  <= 1'b0;
            s_axi_arready <= 1'b0;

            if (s_axi_bvalid && s_axi_bready) s_axi_bvalid <= 1'b0;
            if (s_axi_rvalid && s_axi_rready) s_axi_rvalid <= 1'b0;

            // Capture AXI4-Lite AW & W
            if (!aw_seen && !s_axi_bvalid && s_axi_awvalid) begin
                s_axi_awready <= 1'b1;
                aw_seen       <= 1'b1;
                aw_addr_lat   <= s_axi_awaddr;
            end
            if (!w_seen && !s_axi_bvalid && s_axi_wvalid) begin
                s_axi_wready <= 1'b1;
                w_seen       <= 1'b1;
                w_data_lat   <= s_axi_wdata;
            end
            if (aw_seen && w_seen && !s_axi_bvalid) begin
                aw_seen      <= 1'b0;
                w_seen       <= 1'b0;
                s_axi_bvalid <= 1'b1;
                case (aw_addr_lat[3:2])
                    2'b00: begin
                        ctrl_enable <= w_data_lat[0];
                        if (w_data_lat[1]) flip_pending <= 1'b1;
                        if (w_data_lat[2]) underrun_cnt <= 8'd0;
                    end
                    2'b10: bank0_addr <= w_data_lat;
                    2'b11: bank1_addr <= w_data_lat;
                    default: ;
                endcase
            end

            // AXI4-Lite Read
            if (!s_axi_rvalid && s_axi_arvalid) begin
                s_axi_arready <= 1'b1;
                s_axi_rvalid  <= 1'b1;
                case (s_axi_araddr[3:2])
                    2'b00: s_axi_rdata <= {31'd0, ctrl_enable};
                    2'b01: s_axi_rdata <= {vsync_cnt, underrun_cnt, 4'd0, ctrl_enable, dma_busy, flip_pending, active_bank};
                    2'b10: s_axi_rdata <= bank0_addr;
                    2'b11: s_axi_rdata <= bank1_addr;
                endcase
            end

            // VBlank handling: tear-free page flip & frame counter
            if (vbl_pulse) begin
                vsync_cnt <= vsync_cnt + 16'd1;
                if (flip_pending) begin
                    active_bank  <= ~active_bank;
                    flip_pending <= 1'b0;
                end
            end

            // Line-fetch DMA FSM
            case (dma_state)
                DMA_IDLE: begin
                    m_axi_arvalid <= 1'b0;
                    if (req_pulse && ctrl_enable) begin
                        // Latch row once on toggle edge after 3-cycle pixel_clk hold + 2-FF sync
                        fetch_row_lat <= req_row_s2;
                        fetch_bank    <= req_row_s2[0];
                        // row * 1280 = row * 1024 + row * 256
                        fetch_addr    <= (active_bank ? bank1_addr : bank0_addr)
                                         + {13'd0, req_row_s2, 10'd0}
                                         + {15'd0, req_row_s2, 8'd0};
                        m_axi_araddr  <= (active_bank ? bank1_addr : bank0_addr)
                                         + {13'd0, req_row_s2, 10'd0}
                                         + {15'd0, req_row_s2, 8'd0};
                        burst_idx     <= 4'd0;
                        beat_idx      <= 5'd0;
                        m_axi_arvalid <= 1'b1;
                        dma_state     <= DMA_AR;
                    end
                end
                DMA_AR: begin
                    if (req_pulse && ctrl_enable && underrun_cnt != 8'hFF) begin
                        underrun_cnt <= underrun_cnt + 8'd1;
                    end
                    if (m_axi_arvalid && m_axi_arready) begin
                        m_axi_arvalid <= 1'b0;
                        beat_idx      <= 5'd0;
                        dma_state     <= DMA_R;
                    end
                end
                DMA_R: begin
                    if (req_pulse && ctrl_enable && underrun_cnt != 8'hFF) begin
                        underrun_cnt <= underrun_cnt + 8'd1;
                    end
                    if (m_axi_rvalid && m_axi_rready) begin
                        beat_idx <= beat_idx + 5'd1;
                        if (m_axi_rlast || beat_idx == 5'd31) begin
                            if (burst_idx == 4'd9) begin
                                dma_state <= DMA_IDLE;
                            end else begin
                                burst_idx     <= burst_idx + 4'd1;
                                fetch_addr    <= fetch_addr + 32'd128;
                                m_axi_araddr  <= fetch_addr + 32'd128;
                                m_axi_arvalid <= 1'b1;
                                dma_state     <= DMA_AR;
                            end
                        end
                    end
                end
                default: dma_state <= DMA_IDLE;
            endcase
        end
    end
endmodule
