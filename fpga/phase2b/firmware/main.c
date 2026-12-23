#include <stdint.h>
#include <stddef.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "quickjs.h"
#include "model_constants.h"

#define MAP_UART 0x40610000u
#define MAX_EDITS 1024

extern const uint8_t model_js[], model_js_end[], initial_state[], initial_state_end[];
extern void board_init(void);
extern void uart_put(uint32_t base,uint8_t data);
extern int uart_get(uint32_t base);
extern void uart_clear_rx(uint32_t base);

typedef struct {uint32_t low, high;} Cell;
static Cell current[GRID_CELLS], previous[GRID_CELLS];
static uint16_t addresses[MAX_EDITS];
static uint8_t packet[18+9*MAX_EDITS];

static uint16_t read16(const uint8_t *p) {return (uint16_t)(p[0]|(p[1]<<8));}
static uint32_t read32(const uint8_t *p) {return (uint32_t)p[0]|(uint32_t)p[1]<<8|(uint32_t)p[2]<<16|(uint32_t)p[3]<<24;}
static void write16(uint8_t *p,uint16_t v) {p[0]=v;p[1]=v>>8;}
static void write32(uint8_t *p,uint32_t v) {write16(p,v);write16(p+2,v>>16);}
static unsigned min_u(unsigned a,unsigned b) {return a<b?a:b;}

static JSValue initial_array(JSContext *ctx,JSValueConst self,int argc,JSValueConst *argv) {
    (void)self;
    if (argc!=1) return JS_ThrowTypeError(ctx,"Expected initial array name");
    size_t n;
    const char *name=JS_ToCStringLen(ctx,&n,argv[0]);
    if (!name) return JS_EXCEPTION;
    const uint8_t *p=initial_state+4+read32(initial_state);
    JSValue result=JS_UNDEFINED;
    while (p+6<=initial_state_end) {
        uint16_t name_len=read16(p);
        uint32_t data_len=read32(p+2);
        p+=6;
        if ((size_t)(initial_state_end-p)<(size_t)name_len+data_len) break;
        if (n==name_len && !memcmp(p,name,n)) {result=JS_NewArrayBufferCopy(ctx,p+name_len,data_len);break;}
        p+=name_len+data_len;
    }
    JS_FreeCString(ctx,name);
    if (JS_IsUndefined(result)) return JS_ThrowReferenceError(ctx,"Missing initial state buffer");
    return result;
}

static void fatal_js(JSContext *ctx,const char *label) {
    JSValue exception=JS_GetException(ctx);
    const char *message=JS_ToCString(ctx,exception);
    printf("FAULT %s: %s\r\n",label,message?message:"unknown");
    JS_FreeCString(ctx,message);
    JS_FreeValue(ctx,exception);
    for (;;) { }
}

static uint32_t field(JSContext *ctx,JSValueConst world,const char *name) {
    JSValue value=JS_GetPropertyStr(ctx,world,name);
    uint32_t result;
    if (JS_ToUint32(ctx,&result,value)<0) fatal_js(ctx,name);
    JS_FreeValue(ctx,value);
    return result;
}

static uint8_t *array_pointer(JSContext *ctx,JSValueConst world,const char *name,size_t expected_size) {
    JSValue value=JS_GetPropertyStr(ctx,world,name);
    size_t offset,length,stride,buffer_size;
    JSValue buffer=JS_GetTypedArrayBuffer(ctx,value,&offset,&length,&stride);
    uint8_t *data=JS_GetArrayBuffer(ctx,&buffer_size,buffer);
    if (!data || length!=expected_size || offset+length>buffer_size) {
        printf("FAULT array %s len=%lu expected=%lu\r\n",name,(unsigned long)length,(unsigned long)expected_size);
        fatal_js(ctx,name);
    }
    JS_FreeValue(ctx,buffer);
    JS_FreeValue(ctx,value);
    return data+offset;
}

typedef struct {
    uint8_t *terrain,*elevation,*resource,*amount,*species,*building,*owner,*territory,*strength;
    uint8_t *fire,*farm,*decor,*road,*weather;
    uint16_t *tree_age;
} MapArrays;

static MapArrays live_arrays;
static int16_t *tribe_counts[BUILDING_SHRINE+1];
static int16_t *territory_counts;

static void initialize_map_counters(JSContext *ctx,JSValueConst world) {
    const char *names[BUILDING_SHRINE+1]={
        [BUILDING_TOTEM]="tribeTotems",[BUILDING_HOUSE]="tribeHouses",[BUILDING_HALL]="tribeHalls",
        [BUILDING_CASTLE]="tribeCastles",[BUILDING_MOAT]="tribeMoats",[BUILDING_ARENA]="tribeArenas",
        [BUILDING_THEATER]="tribeTheaters",[BUILDING_HOSPITAL]="tribeHospitals",[BUILDING_LIBRARY]="tribeLibraries",
        [BUILDING_COLOSSEUM]="tribeColosseums",[BUILDING_SHRINE]="tribeShrines",[BUILDING_FARM]="tribeFarms",
        [BUILDING_DOCK]="tribeDocks",[BUILDING_BRIDGE]="tribeBridges",[BUILDING_PALISADE]="tribeDefenses"
    };
    for (unsigned b=0;b<=BUILDING_SHRINE;b++) if (names[b])
        tribe_counts[b]=(int16_t *)array_pointer(ctx,world,names[b],2*(MAX_TRIBES+1));
    tribe_counts[BUILDING_TOWER]=tribe_counts[BUILDING_PALISADE];
    territory_counts=(int16_t *)array_pointer(ctx,world,"tribeTerritoryCount",2*(MAX_TRIBES+1));
}

// Native implementation of SimWorld.recomputeMapCounts. The caller clears
// civilization counts and performs the NPC, animal, housing and diplomacy
// calculations using the original simulation code.
static JSValue recompute_map_counts(JSContext *ctx,JSValueConst world,int argc,JSValueConst *argv) {
    (void)argc;(void)argv;
    const MapArrays *a=&live_arrays;
    unsigned totals[BUILDING_SHRINE+1]={0},fires=0,eco=0;
    unsigned stage=field(ctx,world,"worldTreeStage");
    for (unsigned i=0;i<GRID_CELLS;i++) {
        unsigned kind=a->terrain[i],resource=a->resource[i],b=a->building[i],owner=a->owner[i],t=a->territory[i];
        fires+=a->fire[i]>0;
        if (kind==TERRAIN_FERTILE) eco+=3;
        else if (kind==TERRAIN_GRASS || kind==TERRAIN_SHALLOW_WATER) eco++;
        if (resource==RESOURCE_TREE && a->amount[i]>0) eco+=2;
        else if (resource==RESOURCE_BERRY && a->amount[i]>0) eco+=6;
        else if (resource==RESOURCE_WORLD_TREE) eco+=40+stage*65;
        if (t>=1 && t<=MAX_TRIBES) territory_counts[t]++;
        switch (b) {
            case BUILDING_FARM: eco+=8;break;
            case BUILDING_DOCK: eco+=5;break;
            case BUILDING_LIBRARY: eco+=6;break;
            case BUILDING_HOSPITAL: eco+=4;break;
            case BUILDING_SHRINE: eco+=10;break;
        }
        if (b==BUILDING_BRIDGE) totals[b]++;
        if (owner>=1 && owner<=MAX_TRIBES && b<=BUILDING_SHRINE && tribe_counts[b]) {
            tribe_counts[b][owner]++;
            if (b!=BUILDING_BRIDGE) totals[b]++;
        }
    }
    const char *total_names[BUILDING_SHRINE+1]={
        [BUILDING_CASTLE]="totalCastles",[BUILDING_MOAT]="totalMoats",[BUILDING_ARENA]="totalArenas",
        [BUILDING_THEATER]="totalTheaters",[BUILDING_HOSPITAL]="totalHospitals",[BUILDING_LIBRARY]="totalLibraries",
        [BUILDING_COLOSSEUM]="totalColosseums",[BUILDING_SHRINE]="totalShrines",[BUILDING_BRIDGE]="totalBridges"
    };
    for (unsigned b=0;b<=BUILDING_SHRINE;b++) if (total_names[b])
        JS_SetPropertyStr(ctx,world,total_names[b],JS_NewInt32(ctx,totals[b]));
    JS_SetPropertyStr(ctx,world,"activeFires",JS_NewInt32(ctx,fires));
    return JS_NewInt32(ctx,eco);
}

static void diffuse(uint8_t *in,uint8_t *out,unsigned decay) {
    for (unsigned y=1;y<PHER_H-1;y++) for (unsigned x=1;x<PHER_W-1;x++) {
        unsigned i=y*PHER_W+x;
        unsigned v=(in[i]*4+in[i-1]+in[i+1]+in[i-PHER_W]+in[i+PHER_W])>>3;
        out[i]=v>decay?v-decay:0;
    }
}

static JSValue update_pheromones(JSContext *ctx,JSValueConst world,int argc,JSValueConst *argv) {
    (void)argc;(void)argv;
    const MapArrays *a=&live_arrays;
    uint8_t *food=array_pointer(ctx,world,"pherFood",PHER_CELLS),*food_tmp=array_pointer(ctx,world,"pherFoodTmp",PHER_CELLS);
    uint8_t *danger=array_pointer(ctx,world,"pherDanger",PHER_CELLS),*danger_tmp=array_pointer(ctx,world,"pherDangerTmp",PHER_CELLS);
    uint8_t *home=array_pointer(ctx,world,"pherHome",PHER_CELLS*MAX_TRIBES),*home_tmp=array_pointer(ctx,world,"pherHomeTmp",PHER_CELLS*MAX_TRIBES);
    unsigned tribes=field(ctx,world,"activeTribeCount");
    for (unsigned y=0;y<GRID_H;y++) for (unsigned x=0;x<GRID_W;x++) {
        unsigned i=y*GRID_W+x,pi=(y>>1)*PHER_W+(x>>1),b=a->building[i],owner=a->owner[i];
        if ((a->resource[i]==RESOURCE_BERRY && a->amount[i]>0) || (b==BUILDING_FARM && a->farm[i]>=8)) {
            if (food[pi]<PHER_FOOD_DEPOSIT) food[pi]=PHER_FOOD_DEPOSIT;
        }
        if ((b==BUILDING_TOTEM || b==BUILDING_HOUSE || b==BUILDING_HALL || b==BUILDING_CASTLE) && owner>=1 && owner<=MAX_TRIBES) {
            unsigned home_i=(owner-1)*PHER_CELLS+pi;
            unsigned v=b==BUILDING_CASTLE || b==BUILDING_TOTEM ? PHER_HOME_DEPOSIT : 175;
            if (home[home_i]<v) home[home_i]=v;
        }
    }
    diffuse(food,food_tmp,3);diffuse(danger,danger_tmp,7);
    memcpy(food,food_tmp,PHER_CELLS);memcpy(danger,danger_tmp,PHER_CELLS);
    for (unsigned t=0;t<tribes;t++) diffuse(home+t*PHER_CELLS,home_tmp+t*PHER_CELLS,2);
    memcpy(home,home_tmp,PHER_CELLS*MAX_TRIBES);
    return JS_UNDEFINED;
}

static JSValue update_territory(JSContext *ctx,JSValueConst world,int argc,JSValueConst *argv) {
    (void)ctx;(void)world;(void)argc;(void)argv;
    const MapArrays *a=&live_arrays;
    for (unsigned y=1;y<GRID_H-1;y++) for (unsigned x=1;x<GRID_W-1;x++) {
        unsigned i=y*GRID_W+x,b=a->building[i],own=a->owner[i];
        if (b!=BUILDING_NONE && own>=1 && own<=MAX_TRIBES) {
            a->territory[i]=own;
            unsigned anchor=b==BUILDING_TOTEM || b==BUILDING_HALL ? 250 :
                b==BUILDING_TOWER || b==BUILDING_HOUSE || b==BUILDING_DOCK ? 215 : b==BUILDING_PALISADE ? 190 : 160;
            if (a->strength[i]<anchor) a->strength[i]=anchor;
        }
        unsigned str=a->strength[i],terr=a->territory[i];
        if (str>38 && terr>=1 && terr<=MAX_TRIBES) {
            unsigned spread=str-24,neighbors[4]={i+1,i-1,i+GRID_W,i-GRID_W};
            for (unsigned d=0;d<4;d++) {
                unsigned n=neighbors[d],kind=a->terrain[n],building=a->building[n];
                if (building!=BUILDING_BRIDGE && building!=BUILDING_DOCK && kind!=TERRAIN_SAND && kind!=TERRAIN_GRASS && kind!=TERRAIN_FERTILE) continue;
                if (a->territory[n]==terr) {if (a->strength[n]<spread) a->strength[n]=spread;}
                else if ((unsigned)a->strength[n]+16<spread) {a->territory[n]=terr;a->strength[n]=spread-10;}
            }
        } else if (str>0 && b==BUILDING_NONE) {
            a->strength[i]=str>1?str-1:0;
            if (a->strength[i]==0) a->territory[i]=0;
        }
    }
    return JS_UNDEFINED;
}

static MapArrays get_map_arrays(JSContext *ctx,JSValueConst world) {
    MapArrays a={
        .terrain=array_pointer(ctx,world,"terrain",GRID_CELLS), .elevation=array_pointer(ctx,world,"elevation",GRID_CELLS),
        .resource=array_pointer(ctx,world,"resourceType",GRID_CELLS), .amount=array_pointer(ctx,world,"resourceAmt",GRID_CELLS),
        .species=array_pointer(ctx,world,"treeSpecies",GRID_CELLS), .building=array_pointer(ctx,world,"building",GRID_CELLS),
        .owner=array_pointer(ctx,world,"owner",GRID_CELLS), .territory=array_pointer(ctx,world,"territory",GRID_CELLS),
        .strength=array_pointer(ctx,world,"territoryStr",GRID_CELLS), .fire=array_pointer(ctx,world,"tileFire",GRID_CELLS),
        .farm=array_pointer(ctx,world,"farmGrowth",GRID_CELLS), .decor=array_pointer(ctx,world,"decorVariant",GRID_CELLS),
        .road=array_pointer(ctx,world,"roadWear",GRID_CELLS), .weather=array_pointer(ctx,world,"weatherGrid",40),
        .tree_age=(uint16_t *)array_pointer(ctx,world,"treeAge",GRID_CELLS*2),
    };
    return a;
}

// Same packed cell format as src/sim/fpgaMap.ts, followed by the neighbor
// cache from scripts/fpga-map-utils.mjs. Use direct array accesses so the PPU
// projection does not execute thousands of BigInt expressions in the VM.
static void project(const MapArrays *a,unsigned tree_stage) {
    for (unsigned y=0;y<GRID_H;y++) for (unsigned x=0;x<GRID_W;x++) {
        unsigned i=y*GRID_W+x, resource=a->resource[i], stage=0;
        if (a->building[i]==BUILDING_FARM) stage=min_u(15,a->farm[i]);
        else if (resource==RESOURCE_TREE && a->amount[i]>=5) {
            unsigned age=a->tree_age[i];
            unsigned dry=a->weather[(y/18)*WEATHER_W+x/20]==WEATHER_DROUGHT;
            stage=age>=1750 || (dry && a->species[i]!=SPECIES_PINE && age>=950) ? 3 : age>=1050 ? 2 : 1;
        } else if (resource==RESOURCE_WORLD_TREE) stage=tree_stage;
        unsigned fire=min_u(7,a->fire[i]), flags=0;
        int neighbors[4]={y?(int)i-GRID_W:-1,x+1<GRID_W?(int)i+1:-1,
            y+1<GRID_H?(int)i+GRID_W:-1,x?(int)i-1:-1};
        for (unsigned dir=0;dir<4;dir++) {
            int n=neighbors[dir];
            if (n<0) {flags|=1u<<(12+dir);continue;}
            unsigned terrain=a->terrain[n];
            if (terrain==5) flags|=1u<<dir;
            if (a->elevation[n]<a->elevation[i]) flags|=1u<<(4+dir);
            if (a->terrain[i]==1 ? terrain>=2 : terrain<=1) flags|=1u<<(8+dir);
            if (a->territory[n]!=a->territory[i]) flags|=1u<<(12+dir);
        }
        current[i].low=a->terrain[i]|((uint32_t)a->elevation[i]<<3)|((uint32_t)resource<<6)|
            (min_u(15,a->amount[i])<<9)|((uint32_t)a->species[i]<<13)|((uint32_t)a->building[i]<<15)|
            ((uint32_t)a->owner[i]<<20)|((uint32_t)a->territory[i]<<23)|((uint32_t)(a->strength[i]>>4)<<26)|(fire<<30);
        current[i].high=(fire>>2)|(stage<<1)|((uint32_t)a->decor[i]<<5)|((a->road[i]>=10?1u:0u)<<7)|(flags<<8);
    }
}

static uint32_t hash_map(const Cell *cells) {
    uint32_t h=0x811c9dc5;
    for (unsigned i=0;i<GRID_CELLS;i++) {
        h=(h^cells[i].low)*0x01000193u;
        h=(h^cells[i].high)*0x01000193u;
    }
    return h;
}

static uint16_t bcd(unsigned n) {n=min_u(999,n);return (n/100<<8)|((n/10%10)<<4)|n%10;}

static uint16_t crc16(const uint8_t *data,unsigned size) {
    uint16_t crc=0xffff;
    for (unsigned i=0;i<size;i++) {
        crc^=(uint16_t)data[i]<<8;
        for (unsigned bit=0;bit<8;bit++) crc=(uint16_t)((crc<<1)^(crc&0x8000?0x1021:0));
    }
    return crc;
}

static int await_map(uint32_t tick,uint32_t hash) {
    char line[96];
    unsigned n=0;
    for (unsigned idle=0;idle<30000000u;idle++) {
        int ch=uart_get(MAP_UART);
        if (ch<0) continue;
        if (ch=='\n') {
            line[n]=0;n=0;
            unsigned t,h,e,m,u,l,b;
            if (sscanf(line,"SILICONARIUM P2 T=%x H=%x E=%u M=%u U=%u L=%u B=%u",&t,&h,&e,&m,&u,&l,&b)==7 &&
                t==tick && h==hash && e==0 && u==0 && l==1 && b==0) return 1;
        } else if (ch!='\r') {if (n<sizeof(line)-1) line[n++]=(char)ch;else n=0;}
    }
    return 0;
}

static void send_delta(unsigned count,uint32_t tick,unsigned population,unsigned year,uint32_t hash) {
    packet[0]=0xa5;packet[1]=0x5a;
    write32(packet+2,tick);write16(packet+6,count);write32(packet+8,hash);
    write16(packet+12,bcd(population));write16(packet+14,bcd(year));
    for (unsigned j=0;j<count;j++) {
        unsigned i=addresses[j];uint8_t *p=packet+16+j*9;
        write16(p,i);write32(p+2,previous[i].low);write16(p+6,previous[i].high);p[8]=previous[i].high>>16;
    }
    unsigned size=18+9*count;
    write16(packet+size-2,crc16(packet+2,size-4));
    for (;;) {
        uart_clear_rx(MAP_UART);
        for (unsigned i=0;i<size;i++) uart_put(MAP_UART,packet[i]);
        uart_clear_rx(MAP_UART);
        if (await_map(tick,hash)) return;
        printf("RETRY MAP T=%lu H=%08lX\r\n",(unsigned long)tick,(unsigned long)hash);
    }
}

static uint32_t publish_map(uint32_t tick,unsigned population,unsigned year) {
    unsigned count=0;
    for (unsigned i=0;i<GRID_CELLS;i++) if (current[i].low!=previous[i].low || current[i].high!=previous[i].high) {
        previous[i]=current[i];addresses[count++]=i;
        if (count==MAX_EDITS) {send_delta(count,tick,population,year,hash_map(previous));count=0;}
    }
    uint32_t hash=hash_map(previous);
    send_delta(count,tick,population,year,hash);
    return hash;
}

int main(void) {
    board_init();setvbuf(stdout,NULL,_IONBF,0);
    printf("SILICONARIUM FPGA CPU BOOT\r\n");
    JSRuntime *runtime=JS_NewRuntime();
    if (!runtime) {printf("FAULT runtime allocation\r\n");return 1;}
    JS_SetMemoryLimit(runtime,96*1024*1024);JS_SetMaxStackSize(runtime,512*1024);
    JSContext *ctx=JS_NewContext(runtime);
    if (!ctx) {printf("FAULT context allocation\r\n");return 1;}
    JSValue global=JS_GetGlobalObject(ctx);
    JS_SetPropertyStr(ctx,global,"__initialMeta",JS_NewStringLen(ctx,(const char *)initial_state+4,read32(initial_state)));
    JS_SetPropertyStr(ctx,global,"__initialArray",JS_NewCFunction(ctx,initial_array,"initialArray",1));
    printf("SILICONARIUM FPGA MODEL LOAD\r\n");
    JSValue evaluated=JS_Eval(ctx,(const char *)model_js,model_js_end-model_js,"siliconarium.js",JS_EVAL_TYPE_GLOBAL);
    if (JS_IsException(evaluated)) fatal_js(ctx,"model load");
    JS_FreeValue(ctx,evaluated);
    JSValue world=JS_GetPropertyStr(ctx,global,"world"), step=JS_GetPropertyStr(ctx,global,"stepWorld");
    JSValue checksum=JS_GetPropertyStr(ctx,global,"checksumWorld");
    live_arrays=get_map_arrays(ctx,world);
    initialize_map_counters(ctx,world);
    JS_SetPropertyStr(ctx,world,"recomputeMapCounts",JS_NewCFunction(ctx,recompute_map_counts,"recomputeMapCounts",0));
    JS_SetPropertyStr(ctx,world,"updatePheromones",JS_NewCFunction(ctx,update_pheromones,"updatePheromones",0));
    JS_SetPropertyStr(ctx,world,"updateTerritory",JS_NewCFunction(ctx,update_territory,"updateTerritory",0));
    MapArrays arrays=live_arrays;
    project(&arrays,field(ctx,world,"worldTreeStage"));
    if (hash_map(current)!=0xcf282c2d) {printf("FAULT initial map %08lX\r\n",(unsigned long)hash_map(current));return 1;}
    memcpy(previous,current,sizeof previous);
    for (;;) {
        uint32_t tick=field(ctx,world,"tick");
        if (tick<=1 || tick%5==0) {
            unsigned pop=field(ctx,world,"totalPop"), year=tick/TICKS_PER_YEAR;
            unsigned stage=field(ctx,world,"worldTreeStage"), vitality=field(ctx,world,"worldTreeVitality");
            unsigned tribes=field(ctx,world,"activeTribeCount");
            JSValue result=JS_Call(ctx,checksum,JS_UNDEFINED,0,NULL);
            uint32_t full_hash;
            if (JS_IsException(result)||JS_ToUint32(ctx,&full_hash,result)<0) fatal_js(ctx,"checksum");
            JS_FreeValue(ctx,result);
            project(&arrays,stage);
            uint32_t map_hash=publish_map(tick,pop,year);
            printf("SILICONARIUM FPGA T=%lu C=%08lX H=%08lX P=%u Y=%u A=%u S=%u V=%u\r\n",
                (unsigned long)tick,(unsigned long)full_hash,(unsigned long)map_hash,pop,year,tribes,stage,vitality);
        }
        JSValue result=JS_Call(ctx,step,JS_UNDEFINED,0,NULL);
        if (JS_IsException(result)) fatal_js(ctx,"stepTick");
        JS_FreeValue(ctx,result);
        printf("TICK %lu\r\n",(unsigned long)(tick+1));
    }
}
