`timescale 1ns/1ps
module world_video_tb #(parameter bit DYNAMIC_WORLD=0);
    `include "phase1_scene.svh"
    logic clk=0;
    always #5 clk=~clk;
    logic reset=1, key_n=1;
    wire [23:0] rgb;
    wire de, hs, vs, underrun;
    wire [1:0] mode;
    world_video_720p #(.DYNAMIC_WORLD(DYNAMIC_WORLD)) dut (.clk(clk),.reset(reset),.view_key_n(key_n),.uart_rx(1'b1),.rgb(rgb),
        .de(de),.hsync(hs),.vsync(vs),.active_view(mode),.underrun(underrun),
        .world_uart_tx(),.world_display_bcd(),.world_display_toggle());

    logic [23:0] colors[0:31];
    logic [31:0] palette_seen;
    integer output_file, frame=0, pixel=0, line=0, sampled=0, mode_change=0;
    logic last_de=0;
    logic matched;

    task automatic open_frame(input integer n);
        string filename;
        case (n)
            0: filename="phase1_global.ppm";
            1: filename="phase1_local.ppm";
            2: filename="phase1_global_territory.ppm";
            default: filename="phase1_local_territory.ppm";
        endcase
        output_file=$fopen(filename,"wb");
        if (!output_file) $fatal(1,"Could not open frame output");
        $fwrite(output_file,"P6\n640 360\n255\n");
        palette_seen=0;
    endtask

    initial begin
        $readmemh("palette32_rgb888.mem",colors);
        open_frame(0);
        repeat (5) @(negedge clk);
        reset=0;
    end

    // Hold the synchronized key low long enough to be recognized, then release.
    always @(posedge mode_change[0]) begin
        key_n=0;
        repeat (12) @(negedge clk);
        key_n=1;
    end
    always @(posedge mode_change[1]) begin
        key_n=0;
        repeat (12) @(negedge clk);
        key_n=1;
    end

    always @(negedge clk) begin
        if (!reset) begin
            if (underrun) $fatal(1,"Scanline underrun at physical x=%d y=%d",dut.x,dut.y);
            if (DYNAMIC_WORLD && dut.sprite_budget_cut) $fatal(1,"Dynamic sprite budget exhausted");
            if (de) begin
                if (pixel==0 && line==0 && mode!==frame[1:0])
                    $fatal(1,"Wrong frame mode: expected %d got %d",frame,mode);
                if (DYNAMIC_WORLD && frame>0 && pixel==0 && line==0 &&
                    (dut.world_hash!==SCENE_INITIAL_HASH || dut.transport_error || !dut.lfsr_verified))
                    $fatal(1,"Initial FPGA map hash or LFSR check failed");
                if (!pixel[0] && !line[0]) begin
                    matched=0;
                    for (integer i=0;i<32;i++) if (rgb===colors[i]) begin matched=1; palette_seen[i]=1; end
                    if (!matched) $fatal(1,"Pixel outside palette: %h",rgb);
                    $fwrite(output_file,"%c%c%c",rgb[23:16],rgb[15:8],rgb[7:0]);
                    sampled=sampled+1;
                end
                pixel=pixel+1;
            end else if (last_de) begin
                if (pixel!=1280) $fatal(1,"Invalid active line length: %d",pixel);
                pixel=0;
                if (line==719) begin
                    if (sampled!=640*360 || $countones(palette_seen)<10)
                        $fatal(1,"Incomplete or implausible frame: %d pixels, %d colors",sampled,$countones(palette_seen));
                    $fclose(output_file);
                    $display("Frame mode %d: %d pixels, %d palette colors, no underrun",frame,sampled,$countones(palette_seen));
                    if (frame==3) $finish;
                    frame=frame+1; line=0; sampled=0;
                    open_frame(frame);
                    // Toggle bit1 on the second change, bit0 on first and third.
                    mode_change=frame;
                end else line=line+1;
            end
            last_de=de;
        end
    end
endmodule
