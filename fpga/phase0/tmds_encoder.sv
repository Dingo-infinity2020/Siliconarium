`timescale 1ns/1ps
module tmds_encoder (
    input  logic       clk,
    input  logic       reset,
    input  logic       de,
    input  logic [1:0] control,
    input  logic [7:0] data,
    output logic [9:0] symbol
);
    function automatic logic [3:0] count_ones(input logic [7:0] value);
        logic [3:0] count;
        count = 0;
        for (integer i = 0; i < 8; i = i + 1)
            count = count + value[i];
        return count;
    endfunction

    function automatic logic [8:0] transition_word(input logic [7:0] value);
        logic [3:0] input_ones;
        logic use_xnor;
        logic [8:0] encoded;
        input_ones = count_ones(value);
        use_xnor = (input_ones > 4) || ((input_ones == 4) && !value[0]);
        encoded[0] = value[0];
        for (integer i = 1; i < 8; i = i + 1)
            encoded[i] = encoded[i-1] ^ value[i] ^ use_xnor;
        encoded[8] = !use_xnor;
        return encoded;
    endfunction

    wire [8:0] q_m = transition_word(data);
    wire [3:0] encoded_ones = count_ones(q_m[7:0]);
    wire signed [5:0] balance = $signed({1'b0, encoded_ones, 1'b0}) - 6'sd8;
    logic signed [5:0] disparity;

    always_ff @(posedge clk) begin
        if (reset) begin
            symbol <= 10'b1101010100;
            disparity <= 0;
        end else if (!de) begin
            disparity <= 0;
            case (control)
                2'b00: symbol <= 10'b1101010100;
                2'b01: symbol <= 10'b0010101011;
                2'b10: symbol <= 10'b0101010100;
                2'b11: symbol <= 10'b1010101011;
            endcase
        end else if ((disparity == 0) || (balance == 0)) begin
            symbol <= {~q_m[8], q_m[8], q_m[8] ? q_m[7:0] : ~q_m[7:0]};
            disparity <= disparity + (q_m[8] ? balance : -balance);
        end else if ((disparity > 0 && balance > 0) || (disparity < 0 && balance < 0)) begin
            symbol <= {1'b1, q_m[8], ~q_m[7:0]};
            disparity <= disparity - balance + (q_m[8] ? 6'sd2 : 6'sd0);
        end else begin
            symbol <= {1'b0, q_m[8], q_m[7:0]};
            disparity <= disparity + balance - (q_m[8] ? 6'sd0 : 6'sd2);
        end
    end
endmodule
