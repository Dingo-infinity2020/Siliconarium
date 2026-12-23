const W=160, H=90;
export const field = (word, shift, mask) => Number((word >> BigInt(shift)) & BigInt(mask));
const terrain = word => field(word, 0, 7);
const elevation = word => field(word, 3, 7);
const tribe = word => field(word, 23, 7);

/** Cache north/east/south/west rock, drop, coast and territory-border flags. */
export function neighborFlags(map) {
  if (map.length!==W*H) throw new Error('Invalid world dimensions');
  return map.map((word, i) => {
    const x = i % W, y = Math.floor(i / W);
    const t = terrain(word), e = elevation(word), tr = tribe(word);
    const adjacent = [y > 0 ? i - W : -1, x < W - 1 ? i + 1 : -1,
      y < H - 1 ? i + W : -1, x > 0 ? i - 1 : -1];
    let mask = 0;
    for (let dir = 0; dir < 4; dir++) {
      const ni = adjacent[dir];
      if (ni < 0) { mask |= 1 << (12 + dir); continue; }
      const n = map[ni], nt = terrain(n);
      if (nt === 5) mask |= 1 << dir;
      if (elevation(n) < e) mask |= 1 << (4 + dir);
      if (t === 1 ? nt >= 2 : nt <= 1) mask |= 1 << (8 + dir);
      if (tribe(n) !== tr) mask |= 1 << (12 + dir);
    }
    return mask;
  });
}

/** FNV projection of the FPGA RAM words (map+flags), matching the RTL scan. */
export function projectionHash(cells) {
  let hash=0x811c9dc5;
  for (const cell of cells) {
    hash=Math.imul(hash^Number(cell&0xffffffffn),0x01000193)>>>0;
    hash=Math.imul(hash^Number(cell>>32n),0x01000193)>>>0;
  }
  return hash;
}

export function ramWords(map, flags=neighborFlags(map)) {
  return map.map((word,i)=>word|(BigInt(flags[i])<<40n));
}
