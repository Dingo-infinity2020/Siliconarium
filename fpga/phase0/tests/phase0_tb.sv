`timescale 1ns/1ps
module phase0_tb;
    logic clk = 0;
    always #5 clk = ~clk;

    logic reset = 1;
    logic de = 0;
    logic [1:0] control = 0;
    logic [7:0] data = 0;
    wire [9:0] symbol;
    tmds_encoder encoder (.clk(clk), .reset(reset), .de(de), .control(control),
        .data(data), .symbol(symbol));

    wire [23:0] rgb;
    wire active, hsync, vsync;
    video_colorbars_720p bars (.clk(clk), .reset(reset), .rgb(rgb),
        .de(active), .hsync(hsync), .vsync(vsync));

    integer measured_disparity = 0;
    integer active_pixels = 0;
    integer horizontal_sync_pixels = 0;
    integer vertical_sync_pixels = 0;

    task automatic send_control(input logic [1:0] code, input logic [9:0] expected);
        @(negedge clk);
        de = 0;
        control = code;
        @(posedge clk);
        #1;
        if (symbol !== expected || encoder.disparity !== 0)
            $fatal(1, "Invalid TMDS control encoding: %b", code);
        measured_disparity = 0;
    endtask

    task automatic send_data(input logic [7:0] value);
        logic [7:0] q, decoded;
        integer ones;
        @(negedge clk);
        de = 1;
        data = value;
        @(posedge clk);
        #1;
        q = symbol[9] ? ~symbol[7:0] : symbol[7:0];
        decoded[0] = q[0];
        for (integer i = 1; i < 8; i = i + 1)
            decoded[i] = q[i] ^ q[i-1] ^ !symbol[8];
        if (decoded !== value)
            $fatal(1, "Invalid TMDS data for %h: got %h", value, decoded);

        ones = 0;
        for (integer i = 0; i < 10; i = i + 1)
            ones = ones + symbol[i];
        measured_disparity = measured_disparity + 2*ones - 10;
        if ($signed(encoder.disparity) !== measured_disparity ||
            measured_disparity < -8 || measured_disparity > 8)
            $fatal(1, "TMDS disparity mismatch: %d", measured_disparity);
    endtask

    initial begin
        repeat (3) @(negedge clk);
        reset = 0;
        send_control(0, 10'b1101010100);
        send_control(1, 10'b0010101011);
        send_control(2, 10'b0101010100);
        send_control(3, 10'b1010101011);
        for (integer pass = 0; pass < 8; pass = pass + 1)
            for (integer i = 0; i < 256; i = i + 1)
                send_data((i*73 + pass*19) & 8'hff);
        send_control(0, 10'b1101010100);
        $display("TMDS encoder: control symbols, 2048 data symbols and running disparity passed");

        // Restart the counters, then sample exactly one complete 720p frame.
        @(negedge clk);
        reset = 1;
        @(posedge clk);
        @(negedge clk);
        reset = 0;
        #1;
        repeat (1650*750) begin
            if (active) active_pixels++;
            if (hsync) horizontal_sync_pixels++;
            if (vsync) vertical_sync_pixels++;
            @(negedge clk);
        end
        if (active_pixels != 1280*720 || horizontal_sync_pixels != 40*750 ||
            vertical_sync_pixels != 5*1650 || bars.x !== 0 || bars.y !== 0)
            $fatal(1, "720p frame timing mismatch: de=%d h=%d v=%d", active_pixels,
                horizontal_sync_pixels, vertical_sync_pixels);
        $display("720p60 timing: complete frame and sync widths passed");
        $finish;
    end
endmodule
