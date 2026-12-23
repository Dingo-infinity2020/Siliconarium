`timescale 1ns/1ps
module world_line_renderer #(
    parameter bit DYNAMIC_WORLD = 0
) (
    input  logic       clk,
    input  logic       reset,
    input  logic       start,
    input  logic [8:0] row,
    input  logic [1:0] view_mode,
    output logic       busy,
    output logic       done,
    output wire        write_valid,
    output wire [9:0]  write_x,
    output wire [4:0]  write_color,
    input  wire        map_write_valid,
    input  wire [13:0] map_write_addr,
    input  wire [55:0] map_write_data,
    input  wire        map_check_read,
    input  wire [13:0] map_check_addr,
    output wire [55:0] map_check_data,
    output logic       sprite_budget_cut
);
    `include "phase1_scene.svh"

    (* ram_style = "block", rom_style = "block" *) logic [39:0] world_rom [0:14399];
    (* ram_style = "block", rom_style = "block" *) logic [15:0] neighbor_rom [0:14399];
    (* rom_style = "distributed" *) logic [7:0] tile_rom [0:1279];
    (* rom_style = "block" *) logic [7:0] sprite_rom [0:12227];
    (* rom_style = "block" *) logic [33:0] oam_rows [0:SCENE_OAM_ROWS-1];
    logic [31:0] oam_lines [0:359];
    logic [37:0] sprite_descriptors [0:65];
    initial begin
        $readmemh("initial_world_7A35B001.mem", world_rom);
        $readmemh("world_neighbors.mem", neighbor_rom);
        $readmemh("tiles8x8.mem", tile_rom);
        $readmemh("sprites25d.mem", sprite_rom);
        if (DYNAMIC_WORLD) $readmemh("sprite_descriptors.mem", sprite_descriptors);
        else begin
            $readmemh("local_oam_rows.mem", oam_rows);
            $readmemh("local_oam_lines.mem", oam_lines);
        end
    end

    function automatic logic [4:0] tribe_color(input logic [2:0] id, input logic [1:0] shade);
        logic [4:0] primary, shadow, highlight;
        case (id)
            1: begin primary=24; shadow=25; highlight=26; end
            2: begin primary=27; shadow=28; highlight=29; end
            3: begin primary=22; shadow=23; highlight=20; end
            4: begin primary=14; shadow=12; highlight=31; end
            5: begin primary=30; shadow=25; highlight=20; end
            6: begin primary=4;  shadow=3;  highlight=31; end
            default: begin primary=20; shadow=17; highlight=31; end
        endcase
        case (shade)
            1: return shadow;
            2: return highlight;
            default: return primary;
        endcase
    endfunction

    function automatic logic [4:0] tile_number(input logic [39:0] word,
        input logic x_odd, input logic y_odd);
        logic [2:0] terrain;
        logic [4:0] building;
        logic [1:0] decor;
        terrain = word[2:0]; building = word[19:15]; decor = word[38:37];
        case (building)
            1: return 13; // ROAD
            4: return word[36:33] >= 10 ? 16 : word[36:33] >= 5 ? 15 : 14; // FARM
            7, 8: return 17; // DOCK, BRIDGE
            11: return 18 + (x_odd ^ y_odd); // MOAT
            default: begin
                case (terrain)
                    0: return {4'b0, x_odd ^ y_odd};
                    1: return 2 + x_odd;
                    2: return 4 + decor[0];
                    4: return 10 + decor[0];
                    5: return 12;
                    default: return 6 + decor;
                endcase
            end
        endcase
    endfunction

    function automatic logic [4:0] territory_pixel(input logic [4:0] base,
        input logic [39:0] word, input logic [15:0] flags,
        input logic [2:0] x, input logic [2:0] y, input logic zoom);
        logic [2:0] owner;
        logic [2:0] edge_pixel;
        logic [4:0] color;
        owner = word[25:23];
        edge_pixel = zoom ? 7 : 3;
        color = base;
        if (owner >= 1 && owner <= 6) begin
            if (x[0] == y[0]) color = tribe_color(owner, word[29:26] >= 8 ? 0 : 1);
            if ((y == 0 && flags[12]) || (x == 0 && flags[15])) color = tribe_color(owner, 2);
            if ((x == edge_pixel && flags[13]) || (y == edge_pixel && flags[14])) color = tribe_color(owner, 0);
        end
        return color;
    endfunction

    function automatic logic [4:0] global_pixel(input logic [39:0] word,
        input logic [15:0] flags, input logic [2:0] x, input logic [2:0] y,
        input logic x_odd, input logic y_odd, input logic territory_view);
        logic [4:0] color, crown, highlight, primary;
        logic [2:0] t, elevation, resource;
        logic [4:0] building;
        logic [1:0] decor, species, stage;
        logic [3:0] amount;
        t=word[2:0]; elevation=word[5:3]; resource=word[8:6]; amount=word[12:9];
        species=word[14:13]; building=word[19:15]; decor=word[38:37]; stage=word[34:33];
        case (t)
            0: color=(x==1 && y==1 && !x_odd && !y_odd) ? 2 : 1;
            1: color=(x==1 && y==1 && !x_odd) ? 4 : 3;
            2: color=(x==1 && y==1 && decor[0]) ? 6 : 5;
            4: color=(x==1 && y==1) ? 16 : 15;
            5: color=17;
            default: color=elevation>=4 ? ((x==1 && y==1 && elevation>=5) ? 14 : 11) :
                ((x==1 && y==1 && decor==1) ? 11 : 10);
        endcase

        // Continuous rock masses with highlights on exposed north/west edges,
        // south-facing cliffs, and snow caps at elevation seven.
        if (t == 5) begin
            if (elevation == 7) begin
                color=(x<2 && y<2) ? 31 : (x>=2 && y>=2) ? 18 : 20;
                if (x == 3 && !flags[1]) color=17;
                if (y == 3 && !flags[2]) color=19;
            end else begin
                if (x_odd == y_odd) begin
                    if (x==1 && y==1) color=18;
                    if (x==2 && y==2) color=19;
                end else if (x==2 && y==1) color=19;
                if ((y==0 && !flags[0]) || (x==0 && !flags[3])) color=18;
                if (x==3 && !flags[1]) color=19;
            end
            if (!flags[2] && y>=2) color=y==3 ? 0 : 19;
        end else if (t>=2 && flags[10] && y==3) begin
            color=t==2 ? 6 : 9;
        end else if (elevation>=4) begin
            if (flags[6] && y==3) color=elevation>=5 ? 19 : 9;
            if (flags[4] && y==0) color=14;
        end

        if (territory_view) color=territory_pixel(color,word,flags,x,y,0);
        primary=tribe_color(word[22:20],0);
        if (building != 0) begin
            case (building)
                1: if (x>0 && x<3 && y>0 && y<3) color=7;
                4: color=(x>0 && x<3 && y>0 && y<3) ? 14 : 16;
                7,8: if (y==1 || y==2) color=8;
                11: color=2;
                default: begin
                    color=y<2 ? primary : 0;
                    if (x==1 && y==2) color=22;
                end
            endcase
        end else if (resource == 5) begin
            // The world-tree cell has a gold outline in the macro view.
            color=(x==0 || x==3 || y==0 || y==3) ? 22 : (y<2 ? 14 : 9);
        end else if (resource == 1 && amount != 0) begin
            case (species)
                1: begin crown=13; highlight=12; end
                2: begin crown=26; highlight=22; end
                3: begin crown=30; highlight=31; end
                default: begin crown=12; highlight=14; end
            endcase
            if (stage == 3) begin crown=8; highlight=7; end
            if ((stage==2 || (x>0 && x<3)) && (stage!=0 || y>=1) && y<3)
                color=(x==1 && y==(stage==0 ? 1 : 0)) ? highlight : crown;
            if (x==1 && y==3) color=9;
        end else if (resource==2 && amount!=0 && x>0 && x<3 && y>0 && y<3) begin
            color=(x==1 && y==1) ? 24 : 13;
        end else if (resource==3 && amount!=0 && x>0 && x<3 && y>0 && y<3) begin
            color=(x==1 && y==1) ? 18 : 23;
        end
        return color;
    endfunction

    function automatic logic [4:0] local_pixel(input logic [7:0] tile_pixel,
        input logic [39:0] word, input logic [15:0] flags,
        input logic [2:0] x, input logic [2:0] y,
        input logic x_odd, input logic territory_view);
        logic [2:0] t,e;
        logic [4:0] color;
        t=word[2:0]; e=word[5:3]; color=tile_pixel<32 ? tile_pixel[4:0] : 10;
        if (t==5) begin
            if (e==7) color=(x<4 && y<4) ? 31 : (x>=4 && y>=4) ? 18 : 20;
            else begin
                color=17;
                if ((x[1:0]==y[1:0]) && x[2]) color=19;
                if ((x[1:0]==y[1:0]) && !x[2]) color=18;
            end
            if ((y==0 && !flags[0]) || (x==0 && !flags[3])) color=18;
            if (x==7 && !flags[1]) color=19;
            if (!flags[2] && y>=5) color=y==7 ? 0 : 19;
        end else if (e>=4 && t>=2) begin
            if (t==3 && color==10 && (e>=5 ? x[0]==y[0] : x[1:0]==y[1:0])) color=e>=5 ? 14 : 11;
            if ((y==0 && flags[4]) || (x==0 && flags[7])) color=14;
            if (x==7 && flags[5]) color=12;
            if (flags[6] && y>=5) begin
                if (y==5) color=12;
                else if (y==7) color=e>=5 ? 0 : 9;
                else color=(x[0]^x_odd) ? 8 : e>=5 ? 19 : 7;
            end
        end
        if (t>=2 && flags[10] && y>=6) color=y==7 ? 9 : t==2 ? 6 : 8;
        if (t==1 && ((y==0 && flags[8]) || (x==7 && flags[9]) ||
                     (y==7 && flags[10]) || (x==0 && flags[11]))) color=4;
        if (territory_view) color=territory_pixel(color,word,flags,x,y,1);
        return color;
    endfunction

    function automatic logic [6:0] sprite_id(input logic [39:0] word);
        logic [4:0] building;
        logic [2:0] resource;
        logic [1:0] species, stage;
        building=word[19:15]; resource=word[8:6]; species=word[14:13]; stage=word[34:33];
        case (building)
            2: return 26; 3: return 28; 5: return 24; 6: return 30; 7: return 25;
            9: return 29; 10: return 33; 12: return 34; 13: return 36;
            14: return 55; 15: return 56; 16: return 57; 17: return 59;
            0: begin
                case (resource)
                    1: if (word[12:9]!=0) begin
                        if (stage==3) return 47;
                        if (stage==2) return 48+species;
                        if (stage==1) begin
                            case (species) 0:return 20; 1:return 21; 2:return 45; default:return 46; endcase
                        end
                        case (species) 0:return 19; 1:return 44; 2:return 42; default:return 43; endcase
                    end
                    2: return word[12:9]!=0 ? 16 : 17;
                    3: if (word[12:9]!=0 && word[2:0]!=5) return 23;
                    4: return 18;
                    5: begin
                        case (word[36:33]) 0:return 60; 1:return 61; 2:return 52; 3:return 62; default:return 64; endcase
                    end
                    default: ;
                endcase
            end
            default: ;
        endcase
        return 7'h7f;
    endfunction

    typedef enum logic [3:0] {IDLE, BG_ISSUE, BG_DRAIN, OAM_READ, OAM_LOAD,
        SPRITE_ISSUE, SPRITE_DRAIN, DYN_READ, DYN_DECODE, DYN_GEOMETRY, DYN_ADVANCE} state_t;
    state_t state;
    logic [8:0] line;
    logic [1:0] mode;
    logic [9:0] issue_x;
    wire bg_issue = state==BG_ISSUE;
    wire [7:0] map_x = mode[0] ? SCENE_CAMERA_X + issue_x[9:3] : issue_x[9:2];
    wire [6:0] map_y = mode[0] ? SCENE_CAMERA_Y + line[8:3] : line[8:2];
    wire [13:0] map_addr = map_y * 14'd160 + map_x;

    logic valid1, valid2;
    logic [9:0] x1, x2;
    logic [2:0] px1, py1, px2, py2;
    logic tx_odd1, ty_odd1, tx_odd2;
    logic [39:0] word1, word2;
    logic [15:0] flags1, flags2;
    wire [4:0] tile_id = tile_number(word1,tx_odd1,ty_odd1);
    wire [10:0] tile_addr = {tile_id,py1,px1};
    logic [7:0] tile_q;
    logic [4:0] macro_q;

    logic [31:0] line_oam_q;
    logic [15:0] oam_addr, descriptors_left;
    logic [33:0] oam_q;
    logic [9:0] sprite_x, sprite_out_x;
    logic [13:0] sprite_addr;
    logic [5:0] sprite_left;
    logic [2:0] sprite_owner, sprite_out_owner;
    logic mirrored, sprite_valid;
    logic [7:0] sprite_q;
    wire sprite_issue=state==SPRITE_ISSUE;
    wire [4:0] sprite_color = sprite_q<32 ? sprite_q[4:0] :
        sprite_q==240 ? tribe_color(sprite_out_owner,0) :
        sprite_q==241 ? tribe_color(sprite_out_owner,1) :
        sprite_q==242 ? tribe_color(sprite_out_owner,2) : 17;

    assign write_valid=valid2 || (sprite_valid && sprite_q!=255);
    assign write_x=sprite_valid ? sprite_out_x : x2;
    assign write_color=sprite_valid ? sprite_color : mode[0] ?
        local_pixel(tile_q,word2,flags2,px2,py2,tx_odd2,mode[1]) : macro_q;

    localparam integer SCAN_X_FIRST=SCENE_CAMERA_X-2;
    localparam integer SCAN_X_LAST=SCENE_CAMERA_X+81;
    logic [7:0] candidate_x;
    logic [6:0] candidate_y, candidate_y_last;
    logic [11:0] line_cycles;
    wire dyn_read=DYNAMIC_WORLD && state==DYN_READ;
    wire [13:0] candidate_addr=candidate_y*14'd160+candidate_x;
    wire [6:0] candidate_sprite=sprite_id(word1);
    logic [37:0] candidate_descriptor;
    logic [2:0] candidate_owner;
    logic candidate_mirror;
    wire [13:0] candidate_offset=candidate_descriptor[13:0];
    wire [5:0] candidate_width=candidate_descriptor[19:14];
    wire [5:0] candidate_height=candidate_descriptor[25:20];
    wire [5:0] candidate_anchor_x=candidate_descriptor[31:26];
    wire [5:0] candidate_anchor_y=candidate_descriptor[37:32];
    wire signed [11:0] origin_x=($signed({1'b0,candidate_x})-SCENE_CAMERA_X)*8+4-candidate_anchor_x;
    wire signed [11:0] origin_y=($signed({1'b0,candidate_y})-SCENE_CAMERA_Y)*8+7-candidate_anchor_y;
    wire signed [11:0] sprite_row=$signed({1'b0,line})-origin_y;
    wire signed [11:0] end_x=origin_x+$signed({1'b0,candidate_width});
    wire [9:0] first_x=origin_x<0 ? 0 : origin_x[9:0];
    wire [10:0] last_x=end_x>640 ? 640 : end_x[10:0];
    wire [5:0] clipped_x=origin_x<0 ? -origin_x : 0;
    wire [5:0] first_source_x=candidate_mirror ? candidate_width-1'b1-clipped_x : clipped_x;
    wire [13:0] first_source_addr=candidate_offset+sprite_row[5:0]*candidate_width+first_source_x;
    wire candidate_visible=origin_x<640 && end_x>0 &&
        sprite_row>=0 && sprite_row<$signed({1'b0,candidate_height});
    assign map_check_data={flags1,word1};

    // A single read port is shared by background fetches, dynamic sprite scans,
    // and the world-state verifier during vertical blank. Writes only commit
    // while the renderer is idle in vertical blank.
    wire map_read=bg_issue || dyn_read || (DYNAMIC_WORLD && map_check_read);
    wire [13:0] map_read_addr=bg_issue ? map_addr : dyn_read ? candidate_addr : map_check_addr;
    always_ff @(posedge clk) begin
        if (map_read) begin
            word1<=world_rom[map_read_addr]; flags1<=neighbor_rom[map_read_addr];
        end
        if (DYNAMIC_WORLD && map_write_valid) begin
            world_rom[map_write_addr]<=map_write_data[39:0];
            neighbor_rom[map_write_addr]<=map_write_data[55:40];
        end
    end

    // Synchronous reads allow block ROM inference and one background pixel per clock.
    always_ff @(posedge clk) begin
        if (bg_issue) begin
            x1<=issue_x; px1<=mode[0] ? issue_x[2:0] : {1'b0,issue_x[1:0]};
            py1<=mode[0] ? line[2:0] : {1'b0,line[1:0]};
            tx_odd1<=map_x[0]; ty_odd1<=map_y[0];
        end
        if (valid1) begin
            tile_q<=tile_rom[tile_addr]; macro_q<=global_pixel(word1,flags1,px1,py1,tx_odd1,ty_odd1,mode[1]);
            word2<=word1; flags2<=flags1; x2<=x1; px2<=px1; py2<=py1; tx_odd2<=tx_odd1;
        end
        if (!DYNAMIC_WORLD && start && state==IDLE) line_oam_q<=oam_lines[row];
        if (!DYNAMIC_WORLD && state==OAM_READ) oam_q<=oam_rows[oam_addr];
        if (sprite_issue) begin
            sprite_q<=sprite_rom[sprite_addr]; sprite_out_x<=sprite_x; sprite_out_owner<=sprite_owner;
        end
    end

    always_ff @(posedge clk) begin
        if (reset) begin
            state<=IDLE; busy<=0; done<=0; valid1<=0; valid2<=0; sprite_valid<=0;
            issue_x<=0; line<=0; mode<=0;
            oam_addr<=0; descriptors_left<=0;
            sprite_addr<=0; sprite_x<=0; sprite_left<=0; sprite_owner<=0; mirrored<=0;
            candidate_x<=0; candidate_y<=0; candidate_y_last<=0; line_cycles<=0; sprite_budget_cut<=0;
        end else begin
            valid1<=bg_issue; valid2<=valid1; sprite_valid<=sprite_issue;
            done<=0;
            if (busy) line_cycles<=line_cycles+1'b1;
            case (state)
                IDLE: if (start) begin
                    busy<=1; line<=row; mode<=view_mode; issue_x<=0; line_cycles<=0; state<=BG_ISSUE;
                end
                BG_ISSUE: begin
                    if (issue_x==639) state<=BG_DRAIN;
                    else issue_x<=issue_x+1'b1;
                end
                BG_DRAIN: if (valid2 && x2==639) begin
                    if (DYNAMIC_WORLD && mode[0]) begin
                        candidate_x<=SCAN_X_FIRST;
                        candidate_y<=SCENE_CAMERA_Y+line[8:3];
                        candidate_y_last<=SCENE_CAMERA_Y+line[8:3]+4<90 ?
                            SCENE_CAMERA_Y+line[8:3]+4 : 89;
                        state<=DYN_READ;
                    end else if (!DYNAMIC_WORLD && mode[0] && line_oam_q[31:16]!=0) begin
                        oam_addr<=line_oam_q[15:0]; descriptors_left<=line_oam_q[31:16]; state<=OAM_READ;
                    end else begin busy<=0; done<=1; state<=IDLE; end
                end
                OAM_READ: if (!DYNAMIC_WORLD) state<=OAM_LOAD;
                OAM_LOAD: if (!DYNAMIC_WORLD) begin
                    sprite_x<=oam_q[9:0]; sprite_addr<=oam_q[23:10]; sprite_left<=oam_q[29:24];
                    sprite_owner<=oam_q[32:30]; mirrored<=oam_q[33]; state<=SPRITE_ISSUE;
                end
                SPRITE_ISSUE: begin
                    sprite_x<=sprite_x+1'b1;
                    sprite_addr<=mirrored ? sprite_addr-1'b1 : sprite_addr+1'b1;
                    sprite_left<=sprite_left-1'b1;
                    if (sprite_left==1) state<=SPRITE_DRAIN;
                end
                SPRITE_DRAIN: if (sprite_valid) begin
                    if (DYNAMIC_WORLD) state<=DYN_ADVANCE;
                    else if (descriptors_left==1) begin busy<=0; done<=1; state<=IDLE; end
                    else begin oam_addr<=oam_addr+1'b1; descriptors_left<=descriptors_left-1'b1; state<=OAM_READ; end
                end
                DYN_READ: begin
                    // Never sacrifice the scanout deadline for overfull OAM.
                    if (line_cycles>=3200) begin sprite_budget_cut<=1; busy<=0; done<=1; state<=IDLE; end
                    else state<=DYN_DECODE;
                end
                DYN_DECODE: begin
                    if (candidate_sprite<66) begin
                        candidate_descriptor<=sprite_descriptors[candidate_sprite];
                        candidate_owner<=word1[22:20];
                        candidate_mirror<=word1[8:6]==1 && word1[19:15]==0 && word1[38];
                        state<=DYN_GEOMETRY;
                    end else state<=DYN_ADVANCE;
                end
                DYN_GEOMETRY: begin
                    if (candidate_visible && last_x>first_x) begin
                        sprite_x<=first_x; sprite_addr<=first_source_addr;
                        sprite_left<=last_x-first_x;
                        sprite_owner<=candidate_owner; mirrored<=candidate_mirror; state<=SPRITE_ISSUE;
                    end else state<=DYN_ADVANCE;
                end
                DYN_ADVANCE: begin
                    if (candidate_x==SCAN_X_LAST) begin
                        if (candidate_y==candidate_y_last) begin busy<=0; done<=1; state<=IDLE; end
                        else begin candidate_x<=SCAN_X_FIRST; candidate_y<=candidate_y+1'b1; state<=DYN_READ; end
                    end else begin candidate_x<=candidate_x+1'b1; state<=DYN_READ; end
                end
                default: begin busy<=0; state<=IDLE; end
            endcase
        end
    end
endmodule
