`timescale 1ns/1ps
module world_uart_tb;
    `include "phase1_scene.svh"
    logic clk=0;
    always #5 clk=~clk;
    logic reset=1, rx=1, vblank=0;
    wire write_valid,read_valid,error,lfsr_ok,toggle;
    wire [13:0] write_addr,read_addr;
    wire [55:0] write_data;
    logic [55:0] read_data;
    wire [31:0] tick,hash;
    wire [23:0] display_bcd;
    phase2_world_uart dut (.clk(clk),.reset(reset),.rx(rx),.vblank_start(vblank),
        .map_write_valid(write_valid),.map_write_addr(write_addr),.map_write_data(write_data),
        .map_check_read(read_valid),.map_check_addr(read_addr),.map_check_data(read_data),
        .committed_tick(tick),.committed_hash(hash),.committed_bcd(display_bcd),.display_toggle(toggle),
        .transport_error(error),.lfsr_verified(lfsr_ok));

    logic [39:0] map [0:14399];
    logic [15:0] flags [0:14399];
    integer writes=0;
    always_ff @(posedge clk) begin
        if(read_valid) read_data<={flags[read_addr],map[read_addr]};
        if(write_valid) begin map[write_addr]<=write_data[39:0]; flags[write_addr]<=write_data[55:40]; writes<=writes+1; end
    end

    function automatic [31:0] expected_hash(input logic [55:0] cell0);
        logic [31:0] h;
        logic [55:0] word;
        h=32'h811c9dc5;
        for(integer i=0;i<14400;i=i+1) begin
            word=i==0 ? cell0 : {flags[i],map[i]};
            h=(h^word[31:0])*32'h01000193;
            h=(h^{8'h00,word[55:32]})*32'h01000193;
        end
        return h;
    endfunction

    task automatic send_byte(input logic [7:0] value);
        @(negedge clk); rx=0; repeat(645) @(negedge clk);
        for(integer i=0;i<8;i=i+1) begin rx=value[i]; repeat(645) @(negedge clk); end
        rx=1; repeat(645) @(negedge clk);
    endtask

    task automatic send_packet(input logic [31:0] new_tick, input logic [31:0] expected,
        input logic [55:0] new_word, input logic corrupt);
        logic [7:0] bytes [0:26];
        logic [15:0] crc;
        bytes[0]=8'ha5; bytes[1]=8'h5a;
        for(integer j=0;j<4;j=j+1) bytes[2+j]=new_tick[j*8+:8];
        bytes[6]=1; bytes[7]=0;
        for(integer j=0;j<4;j=j+1) bytes[8+j]=expected[j*8+:8];
        bytes[12]=8'h55; bytes[13]=0; bytes[14]=1; bytes[15]=0;
        bytes[16]=0; bytes[17]=0;
        for(integer j=0;j<7;j=j+1) bytes[18+j]=new_word[j*8+:8];
        crc=16'hffff;
        for(integer j=2;j<25;j=j+1) begin
            crc=crc^{bytes[j],8'h00};
            for(integer k=0;k<8;k=k+1) crc=crc[15] ? (crc<<1)^16'h1021 : crc<<1;
        end
        bytes[25]=crc[7:0]; bytes[26]=crc[15:8]^(corrupt?8'h01:8'h00);
        for(integer j=0;j<27;j=j+1) send_byte(bytes[j]);
    endtask

    task automatic blank_and_wait;
        @(negedge clk); vblank=1;
        @(negedge clk); vblank=0;
        repeat(40000) @(negedge clk);
    endtask

    logic [55:0] changed;
    logic [31:0] expected;
    initial begin
        $readmemh("initial_world_7A35B001.mem",map);
        $readmemh("world_neighbors.mem",flags);
        if(expected_hash({flags[0],map[0]})!==SCENE_INITIAL_HASH) $fatal(1,"Reference hash mismatch");
        repeat(5) @(negedge clk); reset=0;
        blank_and_wait();
        if(hash!==SCENE_INITIAL_HASH||error||!lfsr_ok) $fatal(1,"Initial hash/LFSR failed");
        changed={flags[0],map[0]} ^ 56'h00000000000001;
        expected=expected_hash(changed);
        send_packet(30,expected,changed,0);
        if(writes!=0||tick!=0) $fatal(1,"Map changed before vertical blank");
        blank_and_wait();
        if(writes!=1||tick!=30||hash!==expected||display_bcd!==24'h055001||error)
            $fatal(1,"Valid packet failed: writes=%d T=%d H=%h BCD=%h E=%b",writes,tick,hash,display_bcd,error);
        send_packet(60,expected,changed^56'h1,1);
        blank_and_wait();
        if(writes!=1||tick!=30||!error) $fatal(1,"Corrupt CRC was not rejected");
        @(negedge clk); reset=1; repeat(10) @(negedge clk); reset=0;
        blank_and_wait();
        if(hash!==expected||tick!=30||error||display_bcd!==24'h055001) $fatal(1,"Soft reset did not preserve verified world");
        changed=changed^56'h2;
        expected=expected_hash(changed);
        send_packet(60,expected,changed,0);
        @(negedge clk); vblank=1;
        @(negedge clk); vblank=0;
        wait(writes==2);
        @(negedge clk); reset=1; repeat(10) @(negedge clk); reset=0;
        blank_and_wait();
        if(writes!=3||hash!==expected||tick!=60||error||display_bcd!==24'h055001)
            $fatal(1,"Soft reset failed to replay interrupted commit");
        $display("UART world transport: native LFSR, initial hash, CRC rejection, atomic commit, BCD metadata, soft reset and interrupted commit replay passed");
        $finish;
    end
endmodule
