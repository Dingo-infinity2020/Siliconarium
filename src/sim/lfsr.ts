import { DEFAULT_SEED, LFSR_POLY_MASK } from './constants';

/**
 * 32-bit Galois LFSR pseudo-random number generator.
 * Direct 1:1 equivalent to a 32-bit Verilog shift register:
 *   always @(posedge clk) lfsr <= (lfsr >> 1) ^ (lfsr[0] ? 32'hD0000001 : 32'h0);
 */
export class Lfsr32 {
  public state: number;

  constructor(seed: number) {
    this.state = sanitizeSeed(seed);
  }

  public reset(seed: number): void {
    this.state = sanitizeSeed(seed);
  }

  public nextU32(): number {
    let s = this.state >>> 0;
    const lsb = s & 1;
    s = s >>> 1;
    if (lsb !== 0) {
      s = (s ^ LFSR_POLY_MASK) >>> 0;
    }
    this.state = s;
    return s;
  }

  /** Advance multiple clocks to reduce bit correlation when drawing multi-bit values */
  public nextMixed(): number {
    let acc = 0;
    for (let i = 0; i < 4; i++) {
      acc = ((acc << 8) | (this.nextU32() & 0xff)) >>> 0;
    }
    return acc;
  }

  /** Return integer in [0, (1 << bits) - 1] */
  public nextBits(bits: number): number {
    const mask = bits >= 32 ? 0xffffffff : ((1 << bits) - 1);
    return (this.nextMixed() & mask) >>> 0;
  }

  /** Return integer in [0, maxExclusive - 1] using pure integer modulo */
  public nextRange(maxExclusive: number): number {
    if (maxExclusive <= 1) return 0;
    return (this.nextMixed() >>> 0) % maxExclusive;
  }
}

export function sanitizeSeed(seed: number): number {
  const u = seed >>> 0;
  return u === 0 ? DEFAULT_SEED : u;
}

export function formatSeedHex(seed: number): string {
  return (seed >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function parseSeedHex(input: string): number | null {
  const cleaned = input.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{1,8}$/.test(cleaned)) {
    return null;
  }
  const parsed = parseInt(cleaned, 16) >>> 0;
  return sanitizeSeed(parsed);
}
