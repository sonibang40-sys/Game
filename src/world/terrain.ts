import { clamp, fbm2D, lerp, smoothstep } from './math';
import {
  buildRoadNetwork,
  createRoadSpatialIndex,
  type RoadNetwork,
  type RoadSpatialIndex,
} from './roadNetwork';
import {
  GEO,
  HALF_WORLD,
  WATER_LEVEL,
  WORLD_SIZE,
  sampleLakeMask,
  sampleMountainPlateauMask,
  sampleNaturalHeight,
  sampleRiverMask,
  sampleUrbanMask,
} from './worldLayout';

export interface WorldData {
  network: RoadNetwork;
  roadIndex: RoadSpatialIndex;
  gridRes: number;
  heights: Float32Array;
  heightAt(x: number, z: number): number;
  surfaceAt(x: number, z: number): number;
  slopeAt(x: number, z: number): number;
  zoneAt(x: number, z: number, y?: number): string;
}

/**
 * Generates the unified heightfield baked with smooth road embankments,
 * flat urban plots, lake/river carving, and mountain ridges.
 */
export function createWorldData(gridRes = 200): WorldData {
  const network = buildRoadNetwork();
  const roadIndex = createRoadSpatialIndex(network);

  // Sample exact graded heightfield onto a grid for ultra-fast runtime lookup
  // and identical matching between terrain vertices, water foam map, and scenery grounding.
  const size = gridRes + 1;
  const heights = new Float32Array(size * size);

  for (let iz = 0; iz <= gridRes; iz++) {
    const z = -HALF_WORLD + (iz / gridRes) * WORLD_SIZE;
    for (let ix = 0; ix <= gridRes; ix++) {
      const x = -HALF_WORLD + (ix / gridRes) * WORLD_SIZE;
      let h = sampleNaturalHeight(x, z);

      // Smooth weighted embankment grading beneath all non-bridge roads & junctions
      // plus hard ceiling directly under asphalt so terrain NEVER pokes through mountain roads!
      const graded = roadIndex.queryWeighted(x, z, 28);
      if (graded) {
        const roadBedY = graded.y - 0.45;
        h = lerp(h, roadBedY, graded.weight);
        if (graded.minNearY !== null) {
          h = Math.min(h, graded.minNearY - 0.45);
        }
      }

      heights[iz * size + ix] = h;
    }
  }

  /** Bilinear heightfield query matching rendered terrain triangles precisely */
  const heightAt = (x: number, z: number): number => {
    const fx = ((x + HALF_WORLD) / WORLD_SIZE) * gridRes;
    const fz = ((z + HALF_WORLD) / WORLD_SIZE) * gridRes;
    if (fx < 0 || fz < 0 || fx >= gridRes || fz >= gridRes) {
      return sampleNaturalHeight(x, z);
    }
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const h00 = heights[iz * size + ix];
    const h10 = heights[iz * size + (ix + 1)];
    const h01 = heights[(iz + 1) * size + ix];
    const h11 = heights[(iz + 1) * size + (ix + 1)];
    return lerp(lerp(h00, h10, tx), lerp(h01, h11, tx), tz);
  };

  /** Returns walkable surface height including bridge decks & water floor */
  const surfaceAt = (x: number, z: number): number => {
    const ground = heightAt(x, z);
    const bridgeHit = roadIndex.query(x, z, true);
    if (bridgeHit && bridgeHit.dist < bridgeHit.width * 0.52) {
      return Math.max(ground, bridgeHit.roadY + 0.12);
    }
    return Math.max(ground, WATER_LEVEL + 0.35);
  };

  /** Steepness in [0 = flat, 1 = vertical cliff] via central differences */
  const slopeAt = (x: number, z: number): number => {
    const e = 4.0;
    const hx = heightAt(x + e, z) - heightAt(x - e, z);
    const hz = heightAt(x, z + e) - heightAt(x, z - e);
    const grad = Math.hypot(hx, hz) / (2 * e);
    return clamp(grad / 1.45, 0, 1);
  };

  /** Clean Indonesian zone name for subtle location HUD readout */
  const zoneAt = (x: number, z: number, yOverride?: number): string => {
    const y = yOverride ?? heightAt(x, z);
    if (y < WATER_LEVEL + 0.2 && sampleLakeMask(x, z) > 0.3) return 'Danau Verdia';
    if (y < WATER_LEVEL + 0.2 && sampleRiverMask(x, z) > 0.3) return 'Sungai Timur';
    if (sampleRiverMask(x, z) > 0.25 && x > 280 && x < 410) return 'Jembatan Teluk Timur';
    if (sampleRiverMask(x, z) > 0.25 && x > 110 && x < 210) return 'Jembatan Danau';
    if (y < WATER_LEVEL + 0.4) return 'Lautan Pasifik';
    if (sampleUrbanMask(x, z) > 0.45) return 'Kota Bawah';
    if (sampleMountainPlateauMask(x, z) > 0.35) return 'Dataran Tinggi Verdia';
    if (z < -250 && y > 68) return 'Puncak Gunung Verdia';
    if (z < -180 && y > 28) return 'Pegunungan Utara';
    if (sampleLakeMask(x, z) > 0.08) return 'Tepi Danau Verdia';
    if (z > 220 && x < -260) return 'Pantai Barat';
    if (x > 210 && z > 120) return 'Teluk Selatan';
    if (y < 6.5) return 'Pesisir Pantai';
    return 'Perbukitan San Verdia';
  };

  return {
    network,
    roadIndex,
    gridRes,
    heights,
    heightAt,
    surfaceAt,
    slopeAt,
    zoneAt,
  };
}

/**
 * Computes realistic biome vertex RGB [0..1] for California / GTA-5-inspired landscape:
 * wet sand -> warm beach sand -> urban graded earth -> dry golden grass & lush meadow ->
 * chaparral olive hillside -> stratified granite cliff rock -> misty alpine peak.
 */
export function computeBiomeColor(
  x: number,
  z: number,
  h: number,
  slope: number,
  roadDist: number | null,
): [number, number, number] {
  const macro = fbm2D(x * 0.0055, z * 0.0055, 3, 2.0, 0.5, 919);
  const patch = fbm2D(x * 0.018, z * 0.018, 2, 2.0, 0.5, 977);
  const urban = sampleUrbanMask(x, z);

  // Rich, realistic Southern-California / GTA-5 palette in sRGB (converted to linear below!)
  const deepSeabed: [number, number, number] = [0.06, 0.14, 0.18];
  const shallowSand: [number, number, number] = [0.54, 0.48, 0.36];
  const wetSand: [number, number, number] = [0.46, 0.39, 0.28];
  const beachSand: [number, number, number] = [0.76, 0.67, 0.49];
  const coastalGrass: [number, number, number] = [0.27, 0.38, 0.17];
  const lushMeadow: [number, number, number] = [0.21, 0.34, 0.14];
  const dryChaparral: [number, number, number] = [0.44, 0.40, 0.22];
  const oliveScrub: [number, number, number] = [0.30, 0.33, 0.18];
  const rockLight: [number, number, number] = [0.42, 0.39, 0.35];
  const rockDark: [number, number, number] = [0.26, 0.24, 0.22];
  const alpineSlate: [number, number, number] = [0.52, 0.50, 0.47];
  const urbanSoil: [number, number, number] = [0.36, 0.37, 0.31];
  const shoulderGravel: [number, number, number] = [0.44, 0.40, 0.34];

  let r = 0;
  let g = 0;
  let b = 0;

  if (h < -6) {
    const t = smoothstep(-20, -6, h);
    r = lerp(deepSeabed[0], shallowSand[0], t);
    g = lerp(deepSeabed[1], shallowSand[1], t);
    b = lerp(deepSeabed[2], shallowSand[2], t);
  } else if (h < 1.8) {
    const t = smoothstep(-6, 1.8, h);
    r = lerp(shallowSand[0], wetSand[0], t);
    g = lerp(shallowSand[1], wetSand[1], t);
    b = lerp(shallowSand[2], wetSand[2], t);
  } else if (h < 5.5) {
    const t = smoothstep(1.8, 5.5, h);
    r = lerp(wetSand[0], beachSand[0], t);
    g = lerp(wetSand[1], beachSand[1], t);
    b = lerp(wetSand[2], beachSand[2], t);
  } else {
    // Transition beach into California coastal grass & golden chaparral hills
    const beachToGrass = smoothstep(5.0, 10.5, h);
    const grassMix = clamp(0.5 + macro * 0.65, 0, 1);
    const baseGrassR = lerp(lushMeadow[0], coastalGrass[0], grassMix);
    const baseGrassG = lerp(lushMeadow[1], coastalGrass[1], grassMix);
    const baseGrassB = lerp(lushMeadow[2], coastalGrass[2], grassMix);

    // Dry hillside chaparral blend on warmer mid-altitudes
    const chapT = smoothstep(18, 56, h) * clamp(0.45 + macro * 0.55, 0, 1);
    const hillR = lerp(baseGrassR, lerp(oliveScrub[0], dryChaparral[0], clamp(0.5 + patch * 0.5, 0, 1)), chapT);
    const hillG = lerp(baseGrassG, lerp(oliveScrub[1], dryChaparral[1], clamp(0.5 + patch * 0.5, 0, 1)), chapT);
    const hillB = lerp(baseGrassB, lerp(oliveScrub[2], dryChaparral[2], clamp(0.5 + patch * 0.5, 0, 1)), chapT);

    r = lerp(beachSand[0], hillR, beachToGrass);
    g = lerp(beachSand[1], hillG, beachToGrass);
    b = lerp(beachSand[2], hillB, beachToGrass);

    // High-altitude alpine stone & pale dust tint on Mount Verdia peak
    if (h > 84) {
      const alpineT = smoothstep(84, 134, h);
      r = lerp(r, alpineSlate[0], alpineT * 0.72);
      g = lerp(g, alpineSlate[1], alpineT * 0.72);
      b = lerp(b, alpineSlate[2], alpineT * 0.72);
    }
  }

  // Blend exposed stratified granite cliffs on steep slopes!
  if (h > 1.2) {
    const strata = 0.5 + 0.5 * Math.sin(h * 0.55 + macro * 4.0);
    const rockR = lerp(rockDark[0], rockLight[0], strata);
    const rockG = lerp(rockDark[1], rockLight[1], strata);
    const rockB = lerp(rockDark[2], rockLight[2], strata);
    const rockMask = smoothstep(0.18, 0.42, slope);
    r = lerp(r, rockR, rockMask);
    g = lerp(g, rockG, rockMask);
    b = lerp(b, rockB, rockMask);
  }

  // Subtle graded urban soil/lawn tint inside flat downtown plain
  if (urban > 0.05 && slope < 0.25) {
    const lawnMix = smoothstep(-0.2, 0.35, macro);
    const uR = lerp(urbanSoil[0], 0.29, lawnMix * 0.35);
    const uG = lerp(urbanSoil[1], 0.37, lawnMix * 0.35);
    const uB = lerp(urbanSoil[2], 0.22, lawnMix * 0.35);
    r = lerp(r, uR, urban * 0.72);
    g = lerp(g, uG, urban * 0.72);
    b = lerp(b, uB, urban * 0.72);
  }

  // Inviting lush highland meadow on the wide flat Mount Verdia village plateau
  const plateau = sampleMountainPlateauMask(x, z);
  if (plateau > 0.05 && slope < 0.24) {
    const mMix = smoothstep(-0.25, 0.4, macro);
    const pR = lerp(0.24, 0.33, mMix);
    const pG = lerp(0.36, 0.42, mMix);
    const pB = lerp(0.18, 0.22, mMix);
    r = lerp(r, pR, plateau * 0.78);
    g = lerp(g, pG, plateau * 0.78);
    b = lerp(b, pB, plateau * 0.78);
  }

  // Natural gravel verge along road shoulders for seamless asphalt-to-earth contact
  if (roadDist !== null && roadDist < 17) {
    const verge = 1 - smoothstep(6.0, 15.5, roadDist);
    r = lerp(r, shoulderGravel[0], verge * 0.72);
    g = lerp(g, shoulderGravel[1], verge * 0.72);
    b = lerp(b, shoulderGravel[2], verge * 0.72);
  }

  // Subtle organic tonal variation so wide plains never look flat
  const varMul = 0.90 + patch * 0.16;
  return [
    clamp(r * varMul, 0, 1),
    clamp(g * varMul, 0, 1),
    clamp(b * varMul, 0, 1),
  ];
}

export { GEO, WORLD_SIZE, HALF_WORLD, WATER_LEVEL };
