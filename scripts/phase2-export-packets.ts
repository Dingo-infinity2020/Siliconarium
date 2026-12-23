import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SimWorld } from '../src/sim/world';
import { packFpgaCell } from '../src/sim/fpgaMap';
import { DEFAULT_SEED, GRID_CELLS } from '../src/sim/constants';
import { projectionHash, ramWords } from './fpga-map-utils.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const out=resolve(process.argv[2]??join(root,'build','phase2','packets'));
const maxTick=Number(process.argv[3]??600);
const interval=Number(process.argv[4]??30);
if (!Number.isInteger(maxTick)||maxTick<0||!Number.isInteger(interval)||interval<1) throw new Error('Invalid tick interval');
mkdirSync(out,{recursive:true});

const fmt=(v:number)=>v.toString(16).toUpperCase().padStart(8,'0');
const bcd=(v:number)=>Number.parseInt(Math.min(999,Math.max(0,v)).toString().padStart(3,'0'),16);
const world=new SimWorld(DEFAULT_SEED);
const snapshot=()=>ramWords(Array.from({length:GRID_CELLS},(_,i)=>packFpgaCell(world,i)));
const reference=JSON.parse(readFileSync(join(root,'fpga','rom','golden_vectors_7A35B001.json'),'utf8'));
const checkpointByTick=new Map(reference.checkpoints.map((v:{tick:number})=>[v.tick,v]));
const canonicalMap=readFileSync(join(root,'fpga','rom','initial_world_7A35B001.mem'),'utf8').trim().split(/\s+/).map(v=>BigInt('0x'+v));
let previous=snapshot();
if (previous.some((word:bigint,i:number)=> (word&((1n<<40n)-1n))!==canonicalMap[i]))
  throw new Error('Tick-zero model disagrees with the committed ROM');

function crc16(bytes:Uint8Array):number {
  let crc=0xffff;
  for (const byte of bytes) {
    crc^=byte<<8;
    for(let bit=0;bit<8;bit++) crc=((crc&0x8000)?(crc<<1)^0x1021:crc<<1)&0xffff;
  }
  return crc;
}

const manifest=[];
let tick=0;
for (;;) {
  const summary=world.getSummary();
  const current=snapshot();
  const expectedHash=projectionHash(current);
  const checksum=fmt(world.computeChecksum());
  const golden=checkpointByTick.get(tick) as {checksumHex:string,totalPop:number,year:number,worldTreeStage:number,worldTreeVitality:number,activeTribeCount:number}|undefined;
  if (golden && (golden.checksumHex!==`0x${checksum}` || golden.totalPop!==summary.totalPop ||
    golden.year!==summary.year || golden.worldTreeStage!==summary.worldTreeStage ||
    golden.worldTreeVitality!==summary.worldTreeVitality || golden.activeTribeCount!==summary.activeTribeCount))
    throw new Error(`Golden model mismatch at tick ${tick}`);

  const changes:number[]=[];
  current.forEach((cell:bigint,i:number)=>{if (cell!==previous[i]) changes.push(i)});
  if (changes.length>1024) throw new Error(`Tick ${tick}: ${changes.length} edits exceed atomic staging RAM; decrease the export interval`);
  const filename=`tick_${tick.toString().padStart(6,'0')}.bin`;
  const packet=Buffer.alloc(18+changes.length*9);
  packet[0]=0xa5; packet[1]=0x5a;
  packet.writeUInt32LE(tick,2); packet.writeUInt16LE(changes.length,6); packet.writeUInt32LE(expectedHash,8);
  packet.writeUInt16LE(bcd(summary.totalPop),12); packet.writeUInt16LE(bcd(summary.year),14);
  for (let j=0;j<changes.length;j++) {
    const i=changes[j], offset=16+9*j;
    packet.writeUInt16LE(i,offset);
    for (let byte=0;byte<7;byte++) packet[offset+2+byte]=Number((current[i]>>BigInt(8*byte))&255n);
  }
  packet.writeUInt16LE(crc16(packet.subarray(2,-2)),packet.length-2);
  writeFileSync(join(out,filename),packet);
  manifest.push({tick,file:filename,records:changes.length,bytes:packet.length,
    hash:fmt(expectedHash),hostChecksum:checksum,population:summary.totalPop,year:summary.year,
    worldTreeStage:summary.worldTreeStage,golden:!!golden});
  console.log(`T=${tick} edits=${changes.length} hash=${fmt(expectedHash)} PC=${checksum} POP=${summary.totalPop}${golden?' GOLDEN':''}`);
  previous=current;
  if(tick===maxTick) break;
  const next=Math.min(maxTick,tick+interval,...[60,240,600].filter(v=>v>tick));
  while(tick<next){world.stepTick();tick++;}
}
writeFileSync(join(out,'manifest.json'),JSON.stringify({seed:'7A35B001',initialHash:manifest[0].hash,frames:manifest},null,2)+'\n');
