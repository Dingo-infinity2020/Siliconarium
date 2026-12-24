// True 3D Voxel -> Oblique 3/4 Isometric Projection Baker for Siliconarium SLTA-v2
// Renders 3D voxel grids with:
//   - Painter's Z-buffer back-to-front sorting
//   - True oblique 3/4 isometric projection (visible diamond base + left/right walls + top plane)
//   - Normal-weighted directional sunlight (top-left warm sun, right cool shade)
//   - Neighbor-based Ambient Occlusion (AO)
//   - Automatic 1px dark charcoal ink outline (index 0)
//   - Emissive windows/lanterns & 6-tribe dye tokens (0xF0..0xF3) preserved cleanly

export class VoxelGrid {
  constructor() {
    this.cells = new Map();
  }
  key(x, y, z) {
    return `${x},${y},${z}`;
  }
  set(x, y, z, mat) {
    const ix = Math.round(x), iy = Math.round(y), iz = Math.round(z);
    if (mat == null) {
      this.cells.delete(this.key(ix, iy, iz));
    } else {
      this.cells.set(this.key(ix, iy, iz), { x: ix, y: iy, z: iz, mat });
    }
  }
  has(x, y, z) {
    return this.cells.has(this.key(Math.round(x), Math.round(y), Math.round(z)));
  }
  box(x0, x1, y0, y1, z0, z1, mat) {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          this.set(x, y, z, mat);
        }
      }
    }
  }
  hollowBox(x0, x1, y0, y1, z0, z1, mat) {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          if (x === x0 || x === x1 || y === y0 || y === y1 || z === z0 || z === z1) {
            this.set(x, y, z, mat);
          }
        }
      }
    }
  }
  sphere(cx, cy, cz, rx, ry, rz, matFn) {
    const x0 = Math.floor(cx - rx), x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry), y1 = Math.ceil(cy + ry);
    const z0 = Math.floor(cz - rz), z1 = Math.ceil(cz + rz);
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) {
          const dx = (x - cx) / rx, dy = (y - cy) / ry, dz = (z - cz) / rz;
          if (dx * dx + dy * dy + dz * dz <= 1.0) {
            const m = typeof matFn === 'function' ? matFn(x, y, z, dx, dy, dz) : matFn;
            if (m != null) this.set(x, y, z, m);
          }
        }
      }
    }
  }
}

/**
 * Palette material descriptor: { top, left, right, ao, emissive?, raw? }
 * - top: sunlit horizontal top plane (+Z)
 * - left: warm-lit left-front face (+Y)
 * - right: cool-shaded right-front face (+X)
 * - ao: darkened crease / base ambient-occlusion color
 */
export const MAT = {
  // Terracotta tiled roof
  ROOF:       { top: 135, left: 133, right: 129, ao: 128 },
  ROOF_DARK:  { top: 132, left: 130, right: 128, ao: 25 },
  // Warm cream plaster walls
  PLASTER:    { top: 143, left: 142, right: 138, ao: 136 },
  // Dressed alpine stone & slate
  STONE:      { top: 118, left: 116, right: 113, ao: 112 },
  STONE_DARK: { top: 115, left: 113, right: 112, ao: 64 + 17 },
  STONE_BASE: { top: 114, left: 112, right: 112, ao: 19 },
  // Warm oak & shaded timber
  WOOD:       { top: 126, left: 124, right: 121, ao: 120 },
  WOOD_DARK:  { top: 123, left: 121, right: 120, ao: 8 },
  // Glowing amber window / lantern / torch
  GLOW:       { top: 150, left: 150, right: 149, ao: 147, emissive: true },
  // Beacon glass & patina copper dome
  GLASS:      { top: 174, left: 173, right: 170, ao: 168, emissive: true },
  PATINA:     { top: 156, left: 154, right: 152, ao: 12 },
  // Foliage (Oak & Pine)
  LEAF_OAK:   { top: 103, left: 101, right: 98,  ao: 96 },
  LEAF_PINE:  { top: 102, left: 99,  right: 97,  ao: 96 },
  // Ship hull, deck, sail & porthole
  HULL_W:     { top: 143, left: 142, right: 137, ao: 136 },
  SAIL:       { top: 143, left: 143, right: 139, ao: 137 },
  PORTHOLE:   { top: 167, left: 166, right: 164, ao: 162, emissive: true },
  FOAM:       { top: 174, left: 173, right: 172, ao: 170 },
  // Smoke puff
  SMOKE:      { top: 142, left: 139, right: 137, ao: 136 },
  // Red/white lighthouse stripe
  STRIPE_R:   { top: 26,  left: 24,  right: 25,  ao: 128 },
  // Tribe dye banners
  DYE_PRI:    { top: 0xf2, left: 0xf2, right: 0xf1, ao: 0xf1, raw: true },
  DYE_HI:     { top: 0xf3, left: 0xf3, right: 0xf2, ao: 0xf1, raw: true },
  // Gate interior dark arch
  ARCH_DARK:  { top: 19,  left: 19,  right: 0,   ao: 0 },
};

/**
 * Bake a VoxelGrid into an oblique 3/4 isometric 2D pixel sprite with 1px ink outline.
 * Options: { w, h, cx, cy, sxScale, syScale, szScale, outline=true }
 */
export function bakeVoxelSprite(grid, opts) {
  const {
    w, h,
    cx = w * 0.5,
    cy = h * 0.72,
    sxScale = 1.0,
    syScale = 0.5,
    szScale = 1.0,
    outline = true,
  } = opts;

  const pixels = new Array(w * h).fill(0xff);
  const zbuf = new Array(w * h).fill(-1e9);

  // Collect & sort voxels back-to-front by depth (y axis: back -Y to front +Y, then bottom-to-top z)
  const voxels = Array.from(grid.cells.values());
  voxels.sort((a, b) => a.y - b.y || a.z - b.z || a.x - b.x);

  const plot = (px, py, depth, color) => {
    const ix = Math.round(px), iy = Math.round(py);
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) return;
    const idx = iy * w + ix;
    if (depth >= zbuf[idx]) {
      zbuf[idx] = depth;
      pixels[idx] = color;
    }
  };

  for (const v of voxels) {
    const { x, y, z, mat } = v;
    const openTop   = !grid.has(x, y, z + 1);
    const openFront = !grid.has(x, y + 1, z); // +y faces straight south (camera-facing wall!)
    const openLeft  = !grid.has(x - 1, y, z); // -x subtle warm side rim
    const openRight = !grid.has(x + 1, y, z); // +x subtle cool side rim
    if (!openTop && !openFront && !openLeft && !openRight) continue;

    // 0-degree Axis-Aligned 3/4 Oblique Top-Down Projection (matches orthogonal 8x8 world grid!)
    const sx = cx + x * sxScale;
    const sy = cy + y * syScale - z * szScale;
    const depth = y * 10 + z * 0.5;

    // Neighbor AO: darken roof creases, inner corners & foundation contacts
    const occTop = (grid.has(x - 1, y, z + 1) ? 1 : 0) + (grid.has(x, y - 1, z + 1) ? 1 : 0);
    const occBase = (z === 0 && (grid.has(x, y - 1, 0) || grid.has(x + 1, y, 0))) ? 1 : 0;

    let topCol = mat.top;
    let frontCol = (x <= 0) ? mat.left : mat.right; // gentle NW warm -> SE cool across front plane
    let sideCol = mat.right;
    if (!mat.emissive && !mat.raw) {
      if (occTop >= 2) topCol = mat.ao;
      else if (occTop === 1) topCol = mat.left;
      if (occBase && z === 0) {
        frontCol = mat.ao;
        sideCol = mat.ao;
      }
    }

    if (openTop) {
      plot(sx, sy - 0.5, depth + 0.35, topCol);
      plot(sx + 0.5, sy - 0.5, depth + 0.30, topCol);
    }
    if (openFront) {
      plot(sx, sy + 0.35, depth + 0.25, frontCol);
      plot(sx + 0.5, sy + 0.35, depth + 0.20, frontCol);
    }
    if (openRight && x > 0) {
      plot(sx + 0.65, sy + 0.1, depth + 0.12, sideCol);
    }
    if (openLeft && x < 0) {
      plot(sx - 0.45, sy + 0.1, depth + 0.14, mat.left);
    }
  }

  // Automatic 1px dark charcoal ink outline around outer silhouette
  if (outline) {
    const out = pixels.slice();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (pixels[idx] !== 0xff) continue;
        const n = (y > 0 && pixels[idx - w] !== 0xff);
        const s = (y + 1 < h && pixels[idx + w] !== 0xff);
        const l = (x > 0 && pixels[idx - 1] !== 0xff);
        const r = (x + 1 < w && pixels[idx + 1] !== 0xff);
        if (n || s || l || r) out[idx] = 0; // index 0 = crisp charcoal ink
      }
    }
    return { w, h, pixels: out };
  }
  return { w, h, pixels };
}

// =========================================================================
// True 3D Voxel Oblique 3/4 Isometric Sprite Library (ply2d Diorama Style)
// =========================================================================

// 25: Small Isometric Cottage (18x18)
export function buildIsoCottage() {
  const g = new VoxelGrid();
  // Stone foundation slab
  g.box(-3, 3, -2, 2, 0, 0, MAT.STONE_BASE);
  // Warm plaster walls (left bright, right cool shaded)
  g.box(-2, 2, -2, 2, 1, 4, MAT.PLASTER);
  // Timber corner posts
  for (const x of [-2, 2]) for (const y of [-2, 2]) g.box(x, x, y, y, 1, 4, MAT.WOOD);
  // Warm glowing windows on BOTH front faces
  g.set(-1, 2, 2, MAT.GLOW); g.set(-1, 2, 3, MAT.GLOW);
  g.set(2, 0, 2, MAT.GLOW);  g.set(2, 0, 3, MAT.GLOW);
  // Oak door on left-front face
  g.set(1, 2, 1, MAT.WOOD_DARK); g.set(1, 2, 2, MAT.WOOD_DARK);
  // Pitched terracotta gable roof
  for (let z = 0; z <= 3; z++) {
    const half = 3 - z;
    if (half >= 0) {
      g.box(-3, 3, -half, half, 5 + z, 5 + z, z === 3 ? MAT.ROOF : (z === 0 ? MAT.ROOF_DARK : MAT.ROOF));
    }
  }
  // Chimney
  g.box(-2, -1, -1, -1, 7, 9, MAT.STONE);
  return bakeVoxelSprite(g, { w: 18, h: 18, cx: 9, cy: 12.2, sxScale: 1.05, syScale: 0.55, szScale: 1.0 });
}

// 26 / 27: Oblique 3/4 Wooden Villa (20x20, frame 1 has smoke puff)
export function buildIsoVilla(withSmoke = false) {
  const g = new VoxelGrid();
  // L-shaped stone foundation
  g.box(-4, 3, -3, 3, 0, 0, MAT.STONE_BASE);
  // Main plaster block
  g.box(-3, 2, -2, 2, 1, 5, MAT.PLASTER);
  // Front-right wing
  g.box(0, 3, 1, 3, 1, 4, MAT.PLASTER);
  // Half-timber belt beam
  g.box(-3, 2, -2, 2, 3, 3, MAT.WOOD);
  // Glowing windows on both visible faces
  g.set(-2, 2, 2, MAT.GLOW); g.set(-2, 2, 4, MAT.GLOW);
  g.set(0, 2, 4, MAT.GLOW);
  g.set(2, -1, 2, MAT.GLOW); g.set(2, -1, 4, MAT.GLOW);
  g.set(3, 2, 2, MAT.GLOW);
  // Door
  g.set(-1, 2, 1, MAT.WOOD_DARK); g.set(-1, 2, 2, MAT.WOOD_DARK);
  // Main terracotta pitched roof
  for (let z = 0; z <= 3; z++) {
    const h = 3 - z;
    g.box(-4, 3, -h, h, 6 + z, 6 + z, z === 0 ? MAT.ROOF_DARK : MAT.ROOF);
  }
  // Wing roof
  for (let z = 0; z <= 2; z++) {
    const h = 2 - z;
    g.box(0, 3, 1 + z, 3 - Math.floor(z * 0.5), 5 + z, 5 + z, MAT.ROOF);
  }
  // Chimney + optional animated smoke puff
  g.box(-3, -2, -2, -1, 8, 10, MAT.STONE);
  if (withSmoke) {
    g.set(-2, -2, 12, MAT.SMOKE);
    g.set(-3, -2, 13, MAT.SMOKE);
  }
  return bakeVoxelSprite(g, { w: 20, h: 20, cx: 10, cy: 14.0, sxScale: 1.0, syScale: 0.52, szScale: 0.96 });
}

// 28: Isometric Lighthouse / Watchtower (18x24)
export function buildIsoLighthouse() {
  const g = new VoxelGrid();
  // Jagged rocky island plinth
  g.sphere(0, 0, 1, 3.2, 3.2, 1.8, MAT.STONE_DARK);
  g.box(-2, 2, -2, 2, 0, 1, MAT.STONE);
  // Tapered red/white striped cylindrical tower
  for (let z = 2; z <= 10; z++) {
    const r = z <= 5 ? 1.85 : (z <= 8 ? 1.55 : 1.35);
    const band = Math.floor((z - 2) / 2) % 2 === 0 ? MAT.PLASTER : MAT.STRIPE_R;
    g.sphere(0, 0, z, r, r, 0.7, band);
  }
  // Door at base
  g.set(1, 2, 2, MAT.WOOD_DARK);
  // Stone observation deck balcony
  g.box(-2, 2, -2, 2, 11, 11, MAT.STONE);
  // Glowing lantern room
  g.box(-1, 1, -1, 1, 12, 13, MAT.GLOW);
  g.set(0, 1, 12, MAT.GLASS); g.set(1, 0, 13, MAT.GLASS);
  // Patina copper dome roof
  g.sphere(0, 0, 14.5, 1.7, 1.7, 1.1, MAT.PATINA);
  g.set(0, 0, 16, MAT.ROOF);
  return bakeVoxelSprite(g, { w: 18, h: 24, cx: 9, cy: 18.8, sxScale: 1.05, syScale: 0.52, szScale: 0.98 });
}

// 29: Grand Isometric Town Hall (24x24)
export function buildIsoTownHall() {
  const g = new VoxelGrid();
  // Stepped stone plinth
  g.box(-5, 5, -3, 3, 0, 0, MAT.STONE_BASE);
  g.box(-4, 4, -2, 2, 1, 1, MAT.STONE);
  // Main cream plaster hall
  g.box(-4, 4, -2, 2, 2, 6, MAT.PLASTER);
  // Timber cornice & side pillars
  g.box(-4, 4, -2, 2, 4, 4, MAT.WOOD);
  // Glowing tall arched windows
  for (const x of [-3, -1, 1, 3]) {
    g.set(x, 2, 3, MAT.GLOW);
    g.set(x, 2, 5, MAT.GLOW);
  }
  g.set(4, -1, 3, MAT.GLOW); g.set(4, 1, 3, MAT.GLOW);
  // Pillared stone porch
  g.box(-1, 1, 3, 3, 2, 2, MAT.WOOD_DARK);
  g.box(-2, 2, 2, 3, 1, 1, MAT.STONE);
  // Terracotta hipped roof
  for (let z = 0; z <= 3; z++) {
    const hw = 4 - Math.floor(z * 0.6);
    const hd = 3 - z;
    g.box(-hw, hw, -hd, hd, 7 + z, 7 + z, z === 0 ? MAT.ROOF_DARK : MAT.ROOF);
  }
  // Roof spire & waving tribe dye banner
  g.box(0, 0, 0, 0, 11, 14, MAT.WOOD_DARK);
  g.set(1, 0, 14, MAT.DYE_PRI); g.set(2, 0, 14, MAT.DYE_HI);
  g.set(1, 0, 13, MAT.DYE_PRI);
  return bakeVoxelSprite(g, { w: 24, h: 24, cx: 12, cy: 17.5, sxScale: 1.0, syScale: 0.50, szScale: 0.96 });
}

// 33: Grand Isometric Castle Fortress (34x32)
export function buildIsoCastle() {
  const g = new VoxelGrid();
  // Deep stone foundation plinth with base AO
  g.box(-6, 6, -6, 6, 0, 0, MAT.STONE_BASE);
  // Outer curtain walls (hollow square)
  g.hollowBox(-5, 5, -5, 5, 1, 5, MAT.STONE);
  // Wall crenellations
  for (let i = -4; i <= 4; i += 2) {
    g.set(i, 5, 6, MAT.STONE);
    g.set(i, -5, 6, MAT.STONE);
    g.set(5, i, 6, MAT.STONE);
    g.set(-5, i, 6, MAT.STONE);
  }
  // Four corner isometric towers with battlements & dye caps
  const corners = [[-5, -5], [5, -5], [-5, 5], [5, 5]];
  for (const [cx, cy] of corners) {
    g.box(cx - 1, cx + 1, cy - 1, cy + 1, 1, 8, MAT.STONE);
    // Battlement ring
    for (let dx = -1; dx <= 1; dx += 2) {
      for (let dy = -1; dy <= 1; dy += 2) {
        g.set(cx + dx, cy + dy, 9, MAT.STONE);
      }
    }
    // Conical terracotta corner roof accent
    g.set(cx, cy, 9, MAT.ROOF);
    g.set(cx, cy, 10, MAT.ROOF);
  }
  // Tall inner central keep
  g.box(-2, 2, -2, 2, 1, 11, MAT.STONE);
  g.box(-2, 2, -2, 2, 12, 12, MAT.ROOF_DARK);
  g.box(-1, 1, -1, 1, 13, 13, MAT.ROOF);
  g.set(0, 0, 14, MAT.ROOF);
  // Glowing keep windows
  g.set(-1, 2, 9, MAT.GLOW); g.set(1, 2, 9, MAT.GLOW);
  g.set(2, -1, 9, MAT.GLOW); g.set(2, 1, 9, MAT.GLOW);
  // Arched glowing main gate on left-front wall (+y)
  g.box(-1, 1, 5, 5, 1, 3, MAT.ARCH_DARK);
  g.set(-2, 5, 2, MAT.GLOW); g.set(2, 5, 2, MAT.GLOW);
  // Waving tribe dye banners on keep & front tower
  g.box(0, 0, 0, 0, 15, 17, MAT.WOOD_DARK);
  g.set(1, 0, 17, MAT.DYE_PRI); g.set(2, 0, 17, MAT.DYE_HI);
  g.set(1, 0, 16, MAT.DYE_PRI);
  g.box(-5, -5, 5, 5, 11, 12, MAT.WOOD_DARK);
  g.set(-4, 5, 12, MAT.DYE_PRI);
  return bakeVoxelSprite(g, { w: 34, h: 32, cx: 17, cy: 20.8, sxScale: 1.05, syScale: 0.50, szScale: 0.90 });
}

// 40 / 41: Oblique 3/4 Twin-Sail Galleon (18x14)
export function buildIsoShip(frame = 0) {
  const g = new VoxelGrid();
  // Waterline foam wake
  g.box(-4, 4, -1, 1, 0, 0, MAT.FOAM);
  // Curved white 3D hull
  g.box(-3, 3, -1, 1, 1, 2, MAT.HULL_W);
  g.box(-4, 4, 0, 0, 2, 2, MAT.HULL_W); // bow & stern
  // Blue portholes on visible side
  g.set(-2, 1, 1, MAT.PORTHOLE);
  g.set(0, 1, 1, MAT.PORTHOLE);
  g.set(2, 1, 1, MAT.PORTHOLE);
  // Warm oak deck
  g.box(-3, 3, -1, 1, 3, 3, MAT.WOOD);
  // Twin masts
  g.box(-1, -1, 0, 0, 4, 9, MAT.WOOD_DARK);
  g.box(2, 2, 0, 0, 4, 7, MAT.WOOD_DARK);
  // Billowing curved sails (frame 1 slightly puffed)
  const sOff = frame ? 1 : 0;
  g.box(-2, 0, sOff, sOff, 5, 8, MAT.SAIL);
  g.box(1, 3, 0, sOff, 5, 7, MAT.SAIL);
  // Tribe dye pennant at mainmast peak
  g.set(-1, 0, 10, MAT.DYE_PRI);
  g.set(0, 0, 10, MAT.DYE_HI);
  return bakeVoxelSprite(g, { w: 18, h: 14, cx: 9, cy: 10.6, sxScale: 1.0, syScale: 0.45, szScale: 0.92 });
}

// 20: 3D Volumetric Isometric Oak Tree (18x22)
export function buildIsoOak() {
  const g = new VoxelGrid();
  // Textured bark trunk + slight root flare
  g.box(-1, 0, -1, 0, 0, 0, MAT.WOOD_DARK);
  g.box(0, 0, 0, 0, 0, 6, MAT.WOOD);
  // Multi-lobe rounded volumetric crown
  g.sphere(0, 0, 9.5, 3.2, 3.2, 2.8, MAT.LEAF_OAK);
  g.sphere(-1.8, 1.2, 8.2, 2.1, 2.1, 1.9, MAT.LEAF_OAK);
  g.sphere(1.8, -0.8, 8.4, 2.0, 2.0, 1.9, MAT.LEAF_OAK);
  g.sphere(-0.8, -1.0, 11.4, 1.9, 1.9, 1.6, MAT.LEAF_OAK);
  return bakeVoxelSprite(g, { w: 18, h: 22, cx: 9, cy: 16.5, sxScale: 1.05, syScale: 0.48, szScale: 0.96 });
}

// 21: 3D Volumetric Layered Pine Tree (17x24)
export function buildIsoPine() {
  const g = new VoxelGrid();
  // Trunk
  g.box(0, 0, 0, 0, 0, 5, MAT.WOOD);
  // 4 stepped tapering conifer tiers
  g.sphere(0, 0, 5.5, 3.1, 3.1, 1.3, MAT.LEAF_PINE);
  g.sphere(0, 0, 8.2, 2.5, 2.5, 1.3, MAT.LEAF_PINE);
  g.sphere(0, 0, 10.8, 1.9, 1.9, 1.2, MAT.LEAF_PINE);
  g.sphere(0, 0, 13.0, 1.2, 1.2, 1.2, MAT.LEAF_PINE);
  g.set(0, 0, 15, MAT.LEAF_PINE);
  return bakeVoxelSprite(g, { w: 17, h: 24, cx: 8.5, cy: 18.2, sxScale: 1.02, syScale: 0.46, szScale: 0.96 });
}

// 22 / 23: Faceted 3D Rock Mountain & Ore Deposit (ONLY on slots 22/23!)
export function buildIsoRock(variant = 0) {
  const g = new VoxelGrid();
  if (variant === 0) {
    g.sphere(0, 0, 1.8, 3.0, 2.4, 2.4, MAT.STONE);
    g.sphere(1.6, 0.5, 1.1, 1.5, 1.3, 1.2, MAT.STONE_DARK);
  } else {
    g.sphere(-0.3, 0, 1.7, 2.8, 2.2, 2.1, MAT.STONE_DARK);
    g.set(-1, 1, 2, MAT.GLOW); g.set(1, 1, 1, MAT.GLOW); g.set(0, 1, 3, MAT.GLOW);
  }
  return bakeVoxelSprite(g, { w: 14, h: 12, cx: 7, cy: 8.6, sxScale: 1.0, syScale: 0.56, szScale: 0.96 });
}

// 16: Ripe Berry Bush (emerald leafy shrub + warm crimson berries)
export function buildBerryBush(ripe = true) {
  const g = new VoxelGrid();
  g.sphere(0, 0, 1.4, 2.3, 1.8, 1.6, ripe ? MAT.LEAF_OAK : MAT.LEAF_PINE);
  g.sphere(-1.1, 0.5, 1.1, 1.2, 1.1, 1.0, ripe ? MAT.LEAF_OAK : MAT.LEAF_PINE);
  g.sphere(1.1, -0.3, 1.1, 1.2, 1.1, 1.0, MAT.LEAF_PINE);
  if (ripe) {
    g.set(-1, 1, 2, MAT.STRIPE_R);
    g.set(1, 1, 2, MAT.STRIPE_R);
    g.set(0, 1, 1, MAT.STRIPE_R);
    g.set(-2, 0, 1, MAT.STRIPE_R);
    g.set(0, 0, 3, MAT.STRIPE_R);
  }
  return bakeVoxelSprite(g, { w: 10, h: 9, cx: 5, cy: 6.8, sxScale: 1.0, syScale: 0.55, szScale: 0.95 });
}

// 18: Tree Stump (cut oak rings top + bark sides)
export function buildTreeStump() {
  const g = new VoxelGrid();
  g.box(-1, 1, -1, 1, 0, 1, MAT.WOOD_DARK);
  g.box(-1, 1, -1, 0, 2, 2, MAT.WOOD);
  g.set(0, 0, 2, MAT.PLASTER); // warm pale cut wood core
  return bakeVoxelSprite(g, { w: 9, h: 8, cx: 4.5, cy: 6.2, sxScale: 1.0, syScale: 0.56, szScale: 0.95 });
}

// 24: Tribe Totem / Shrine Pedestal (14x18, 0-deg 3/4 oblique)
export function buildIsoTotem() {
  const g = new VoxelGrid();
  g.box(-2, 2, -2, 2, 0, 0, MAT.STONE_BASE);
  g.box(-1, 1, -1, 1, 1, 1, MAT.STONE);
  g.box(0, 0, 0, 0, 2, 9, MAT.WOOD_DARK);
  g.box(-1, 1, 0, 0, 6, 6, MAT.WOOD);
  g.set(0, 1, 4, MAT.GLOW);
  g.set(0, 0, 10, MAT.DYE_HI);
  g.set(1, 0, 9, MAT.DYE_PRI);
  g.set(-1, 0, 9, MAT.DYE_PRI);
  return bakeVoxelSprite(g, { w: 14, h: 18, cx: 7, cy: 13.8, sxScale: 1.05, syScale: 0.54, szScale: 0.96 });
}

// 30: Temple / Sanctuary (18x20, stepped plinth + domed roof + glowing arch)
export function buildIsoTemple() {
  const g = new VoxelGrid();
  g.box(-3, 3, -3, 3, 0, 0, MAT.STONE_BASE);
  g.box(-2, 2, -2, 2, 1, 1, MAT.STONE);
  g.box(-2, 2, -2, 2, 2, 6, MAT.PLASTER);
  g.set(0, 2, 3, MAT.GLOW);
  g.set(0, 2, 4, MAT.GLOW);
  g.set(-2, 1, 4, MAT.GLOW);
  g.set(2, 1, 4, MAT.GLOW);
  g.sphere(0, 0, 7.6, 2.3, 2.3, 1.8, MAT.PATINA);
  g.set(0, 0, 10, MAT.GLOW);
  return bakeVoxelSprite(g, { w: 18, h: 20, cx: 9, cy: 15.0, sxScale: 1.05, syScale: 0.54, szScale: 0.96 });
}

// 55: Hospital / Infirmary (18x18, warm plaster + terracotta cross ridge)
export function buildIsoHospital() {
  const g = new VoxelGrid();
  g.box(-3, 3, -2, 2, 0, 0, MAT.STONE_BASE);
  g.box(-3, 3, -2, 2, 1, 5, MAT.PLASTER);
  g.set(0, 2, 2, MAT.WOOD_DARK);
  g.set(-2, 2, 3, MAT.GLOW);
  g.set(2, 2, 3, MAT.GLOW);
  g.box(-3, 3, -2, 2, 6, 6, MAT.ROOF_DARK);
  g.box(-2, 2, -1, 1, 7, 7, MAT.ROOF);
  // Crisp red-cross roof emblem
  g.set(0, 0, 8, MAT.STRIPE_R);
  g.set(-1, 0, 8, MAT.STRIPE_R);
  g.set(1, 0, 8, MAT.STRIPE_R);
  g.set(0, -1, 8, MAT.STRIPE_R);
  g.set(0, 1, 8, MAT.STRIPE_R);
  return bakeVoxelSprite(g, { w: 18, h: 18, cx: 9, cy: 13.5, sxScale: 1.0, syScale: 0.54, szScale: 0.96 });
}

// 56: Library / Scholar Hall (18x19, blue-slate roof + tall warm windows)
export function buildIsoLibrary() {
  const g = new VoxelGrid();
  g.box(-3, 3, -2, 2, 0, 0, MAT.STONE_BASE);
  g.box(-3, 3, -2, 2, 1, 6, MAT.PLASTER);
  g.box(-3, 3, -2, 2, 3, 3, MAT.WOOD);
  for (const x of [-2, 0, 2]) {
    g.set(x, 2, 2, MAT.GLOW);
    g.set(x, 2, 4, MAT.GLOW);
  }
  g.box(-3, 3, -2, 2, 7, 7, MAT.PATINA);
  g.box(-2, 2, -1, 1, 8, 8, MAT.PATINA);
  g.box(-1, 1, 0, 0, 9, 9, MAT.STONE);
  g.set(0, 0, 10, MAT.DYE_HI);
  return bakeVoxelSprite(g, { w: 18, h: 19, cx: 9, cy: 14.0, sxScale: 1.0, syScale: 0.54, szScale: 0.96 });
}

// 59: Timber Dock / Shipyard Pier (18x16, pilings + plank deck + crates)
export function buildIsoDock() {
  const g = new VoxelGrid();
  for (const px of [-3, 0, 3]) {
    for (const py of [-2, 2]) g.box(px, px, py, py, 0, 1, MAT.WOOD_DARK);
  }
  g.box(-3, 3, -2, 2, 2, 2, MAT.WOOD);
  g.box(-2, -1, -1, 0, 3, 3, MAT.PLASTER); // cargo crate
  g.set(2, 1, 3, MAT.DYE_PRI);             // mooring pennant
  g.set(2, 1, 4, MAT.DYE_HI);
  g.set(0, -2, 3, MAT.GLOW);               // pier lantern
  return bakeVoxelSprite(g, { w: 18, h: 16, cx: 9, cy: 11.5, sxScale: 1.05, syScale: 0.55, szScale: 0.95 });
}

// 52/53: Monumental World Tree (28x28, emerald-gold layered canopy + buttress roots)
export function buildIsoWorldTree(frame = 0) {
  const g = new VoxelGrid();
  // Gnarled buttress roots
  g.box(-3, 3, -2, 2, 0, 1, MAT.WOOD_DARK);
  g.box(-2, 2, -2, 2, 1, 4, MAT.WOOD_DARK);
  g.box(-1, 1, -1, 1, 2, 9, MAT.WOOD);
  // Multi-tiered lush glowing canopy
  g.sphere(0, 0, 10.5, 5.8, 5.2, 3.2, MAT.LEAF_DARK);
  g.sphere(-2.2, -0.8, 12.2, 3.8, 3.5, 2.6, MAT.LEAF_MID);
  g.sphere(2.2, 0.8, 11.8, 3.6, 3.4, 2.5, MAT.LEAF_MID);
  g.sphere(0, -1.0, 14.5, 4.2, 3.6, 2.8, MAT.LEAF_SUN);
  // Subtle golden aura blossoms (shimmer slightly between frame 0 & 1)
  g.set(frame ? -3 : -2, 2, 12, MAT.GLOW);
  g.set(frame ? 2 : 3, 1, 11, MAT.GLOW);
  g.set(0, -2, 16, MAT.GLOW);
  g.set(frame ? 1 : -1, 0, 15, MAT.GLOW);
  return bakeVoxelSprite(g, { w: 28, h: 28, cx: 14, cy: 23.0, sxScale: 1.0, syScale: 0.52, szScale: 0.95 });
}
