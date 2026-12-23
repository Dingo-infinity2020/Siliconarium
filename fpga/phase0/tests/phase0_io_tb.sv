`timescale 1ns/1ps

// A simulation-only video stub. Compile this test with phase0_top.sv,
// without hdmi_720p.sv, so the board I/O can be tested without vendor primitives.
module hdmi_720p #(parameter bit STATIC_WORLD=0, parameter bit DYNAMIC_WORLD=0, parameter bit AUTONOMOUS_WORLD=0) (
    input wire sys_clk, reset, view_key_n, uart_rx,
    output wire ready, clk_p, clk_n,
    output wire [2:0] d_p, d_n,
    output wire [1:0] active_view,
    output wire underrun, world_uart_tx,
    output wire [23:0] world_display_bcd,
    output wire world_display_toggle
);
    assign ready = !reset;
    assign clk_p = 0;
    assign clk_n = 1;
    assign d_p = 0;
    assign d_n = 3'b111;
    assign active_view = 0;
    assign underrun = 0;
    assign world_uart_tx = 1;
    assign world_display_bcd = 24'h050000;
    assign world_display_toggle = 0;
endmodule

module phase0_io_tb;
    logic clk = 0;
    always #10 clk = ~clk;
    logic reset_n = 0;
    logic [3:0] key = 4'hf;
    wire [3:0] led;
    wire [7:0] segments;
    wire [5:0] select_n;
    tri scl, sda;

    phase0_top board (
        .sys_clk_50m(clk), .sys_rst_n(reset_n), .key(key), .led(led),
        .seg_dig(segments), .seg_sel(select_n), .hdmi_clk_p(), .hdmi_clk_n(),
        .hdmi_d_p(), .hdmi_d_n(), .hdmi_out_en(), .hdmi_hpd(1'b0),
        .hdmi_scl(scl), .hdmi_sda(sda), .uart_rxd(1'b1), .uart_txd()
    );

    wire tx;
    uart_phase0_banner #(.INTERVAL_CYCLES(30)) uart (
        .clk(clk), .reset(!reset_n), .tx(tx)
    );
    localparam logic [22*8-1:0] EXPECTED = {"SILICONARIUM P0 720P", 8'h0d, 8'h0a};

    task automatic check_uart;
        logic [7:0] received;
        for (integer n = 0; n < 22; n = n + 1) begin
            @(negedge tx);
            repeat (217) @(negedge clk);
            if (tx !== 0) $fatal(1, "UART start bit missing");
            for (integer bit_number = 0; bit_number < 8; bit_number = bit_number + 1) begin
                repeat (434) @(negedge clk);
                received[bit_number] = tx;
            end
            repeat (434) @(negedge clk);
            if (tx !== 1 || received !== EXPECTED[(22-n)*8-1 -: 8])
                $fatal(1, "UART byte %d invalid: %h", n, received);
        end
        $display("UART: complete 22-byte banner, start and stop bits passed");
    endtask

    task automatic check_display;
        logic [5:0] seen;
        seen = 0;
        repeat (300010) begin
            @(negedge clk);
            case (select_n)
                6'b111110: begin if (segments !== 8'hf9) $fatal(1, "SEL0"); seen[0] = 1; end
                6'b111101: begin if (segments !== 8'hc0) $fatal(1, "SEL1"); seen[1] = 1; end
                6'b111011: begin if (segments !== 8'h12) $fatal(1, "SEL2"); seen[2] = 1; end
                6'b110111: begin if (segments !== 8'hb0) $fatal(1, "SEL3"); seen[3] = 1; end
                6'b101111: begin if (segments !== 8'hc0) $fatal(1, "SEL4"); seen[4] = 1; end
                6'b011111: begin if (segments !== 8'hf8) $fatal(1, "SEL5"); seen[5] = 1; end
                6'b111111: ;
                default: $fatal(1, "More than one digit selected: %b", select_n);
            endcase
        end
        if (seen !== 6'h3f) $fatal(1, "Incomplete six-digit scan");
        $display("Seven-segment: all six active-low digits and 7035.01 passed");
    endtask

    task automatic check_keys;
        repeat (10) @(negedge clk);
        key = 0;
        repeat (999990) @(negedge clk);
        if (led !== 4'hf) $fatal(1, "Keys accepted before debounce interval");
        repeat (30) @(negedge clk);
        if (led !== 0) $fatal(1, "Pressed keys did not light all LEDs");
        key = 4'hf;
        repeat (1000020) @(negedge clk);
        if (led !== 4'hf) $fatal(1, "Released keys did not extinguish all LEDs");
        $display("Keys: all four inputs and active-low LEDs passed 20 ms debounce");
    endtask

    initial begin
        repeat (10) @(negedge clk);
        reset_n = 1;
        fork
            check_uart();
            check_display();
            check_keys();
        join
        $finish;
    end
endmodule
