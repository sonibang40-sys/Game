export interface Vec2 {
  x: number;
  z: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function smootherstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Deterministic PRNG (Mulberry32) */
export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fast deterministic 2D integer hash returning [-1, 1] */
function hash2(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
}

/** Smooth 2D value noise returning roughly [-1, 1] */
export function valueNoise2D(x: number, z: number, seed = 42): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);

  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz);
}

/** Fractional Brownian Motion (fBM) returning roughly [-1, 1] */
export function fbm2D(
  x: number,
  z: number,
  octaves = 5,
  lacunarity = 2.02,
  gain = 0.5,
  seed = 42,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2D(x * freq, z * freq, seed + i * 131);
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }

  return sum / norm;
}

/** Ridged multifractal noise returning [0, 1] — crisp mountain crests */
export function ridgedFbm2D(
  x: number,
  z: number,
  octaves = 5,
  lacunarity = 2.08,
  gain = 0.52,
  seed = 97,
): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(valueNoise2D(x * freq, z * freq, seed + i * 197));
    n = n * n * weight;
    weight = clamp(n * 1.85, 0.2, 1.0);
    sum += n * amp;
    norm += amp;
    freq *= lacunarity;
    amp *= gain;
  }

  return clamp(sum / norm, 0, 1);
}

/** Minimum squared distance from point (px, pz) to segment AB, plus interpolation factor t */
export function pointToSegmentDistSq(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): { distSq: number; t: number } {
  const vx = bx - ax;
  const vz = bz - az;
  const lenSq = vx * vx + vz * vz;
  if (lenSq <= 1e-8) {
    const dx = px - ax;
    const dz = pz - az;
    return { distSq: dx * dx + dz * dz, t: 0 };
  }
  const t = clamp(((px - ax) * vx + (pz - az) * vz) / lenSq, 0, 1);
  const cx = ax + vx * t;
  const cz = az + vz * t;
  const dx = px - cx;
  const dz = pz - cz;
  return { distSq: dx * dx + dz * dz, t };
}

/** Catmull-Rom 2D spline evaluation */
export function evalCatmullRom2D(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  };
}

/** Sample a smooth polyline from control points */
export function sampleSpline2D(points: Vec2[], samplesPerSegment = 8, closed = false): Vec2[] {
  const n = points.length;
  if (n < 2) return [...points];
  const out: Vec2[] = [];
  const segCount = closed ? n : n - 1;

  for (let i = 0; i < segCount; i++) {
    const p0 = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = closed ? points[(i + 1) % n] : points[Math.min(n - 1, i + 1)];
    const p3 = closed ? points[(i + 2) % n] : points[Math.min(n - 1, i + 2)];

    for (let s = 0; s < samplesPerSegment; s++) {
      const t = s / samplesPerSegment;
      out.push(evalCatmullRom2D(p0, p1, p2, p3, t));
    }
  }
  out.push(closed ? { ...points[0] } : { ...points[n - 1] });
  return out;
}

export function dist2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(bx - ax, bz - az);
}
