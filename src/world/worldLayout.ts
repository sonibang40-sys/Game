import { clamp, fbm2D, ridgedFbm2D, smoothstep } from './math';

export const WORLD_SIZE = 1600;
export const HALF_WORLD = WORLD_SIZE / 2;
export const WATER_LEVEL = 0;

/** Key geographic anchors shared across terrain, roads, bridges, scenery, and camera presets */
export const GEO = {
  urbanBounds: { minX: -260, maxX: 180, minZ: 210, maxZ: 440 },
  urbanElevation: 7.5,
  lakeCenter: { x: -35, z: -45 },
  lakeRadiusX: 155,
  lakeRadiusZ: 92,
  mountainMain: { x: -20, z: -395, peak: 128, radius: 345 },
  mountainPlateau: { x: -20, z: -355, radiusX: 138, radiusZ: 88, elevation: 68 },
  mountainEast: { x: 290, z: -365, peak: 130, radius: 235 },
  mountainWest: { x: -355, z: -335, peak: 122, radius: 235 },
  foothillWest: { x: -340, z: 120, peak: 34, radius: 175 },
  foothillEast: { x: 270, z: 240, peak: 26, radius: 155 },
};

/**
 * Signed distance proxy to the winding river channel connecting Danau Verdia
 * out to the eastern ocean bay (Sungai Timur).
 * Returns distance in meters to river centerline.
 */
export function riverCenterZ(x: number): number {
  return -22 + Math.sin((x - 110) * 0.0115) * 34 + (x - 110) * 0.08;
}

export function riverHalfWidth(x: number): number {
  const mouthWiden = smoothstep(260, 520, x) * 44;
  return 28 + mouthWiden;
}

/**
 * Smooth inland lake mask [0 = outside, 1 = deep lake bed]
 */
export function sampleLakeMask(x: number, z: number): number {
  const dx = (x - GEO.lakeCenter.x) / GEO.lakeRadiusX;
  const dz = (z - GEO.lakeCenter.z) / GEO.lakeRadiusZ;
  const warp = fbm2D(x * 0.006, z * 0.006, 3, 2.0, 0.5, 311) * 0.24;
  const d = Math.hypot(dx, dz) + warp;
  return 1 - smoothstep(0.68, 1.06, d);
}

/**
 * Smooth river channel mask [0 = outside, 1 = deep riverbed]
 */
export function sampleRiverMask(x: number, z: number): number {
  if (x < 65 || x > 690) return 0;
  const cz = riverCenterZ(x);
  const hw = riverHalfWidth(x);
  const d = Math.abs(z - cz);
  const startFade = smoothstep(65, 130, x);
  const mask = (1 - smoothstep(hw * 0.45, hw * 1.35, d)) * startFade;
  return mask;
}

/**
 * Smooth island land mask [0 = deep ocean, 1 = solid island interior]
 */
export function sampleIslandMask(x: number, z: number): number {
  // Elongated organic oval inspired by Los Santos / Blaine County (generous northern mountain shelf)
  const nx = x / 670;
  const nz = (z + 25) / 665;
  const radial = Math.hypot(nx, nz);

  // Add realistic coastal coves, headlands, and peninsulas
  const angle = Math.atan2(nz, nx);
  const coastWarp =
    fbm2D(x * 0.0024, z * 0.0024, 4, 2.05, 0.5, 17) * 0.21 +
    Math.sin(angle * 3 + 0.6) * 0.06 +
    Math.cos(angle * 5 - 1.1) * 0.032;

  // Gentle southeast harbor indentation around eastern river mouth
  const bayDx = (x - 505) / 145;
  const bayDz = (z - 25) / 120;
  const bayCut = Math.exp(-(bayDx * bayDx + bayDz * bayDz)) * 0.26;

  // Gentle southwest sandy bay curve
  const coveDx = (x + 430) / 175;
  const coveDz = (z - 420) / 150;
  const coveCut = Math.exp(-(coveDx * coveDx + coveDz * coveDz)) * 0.13;

  const d = radial - coastWarp + bayCut + coveCut;
  return 1 - smoothstep(0.68, 1.0, d);
}

/**
 * Smooth urban plain flattening mask [0 = natural terrain, 1 = graded city plain]
 */
export function sampleUrbanMask(x: number, z: number): number {
  const { minX, maxX, minZ, maxZ } = GEO.urbanBounds;
  const pad = 70;
  const mx =
    smoothstep(minX - pad, minX - 10, x) * (1 - smoothstep(maxX + 10, maxX + pad, x));
  const mz =
    smoothstep(minZ - pad, minZ - 10, z) * (1 - smoothstep(maxZ + 10, maxZ + pad, z));
  return mx * mz;
}

/**
 * Wide flat-topped highland plateau mask on Mount Verdia [0 = natural slope, 1 = flat buildable village mesa]
 */
export function sampleMountainPlateauMask(x: number, z: number): number {
  const p = GEO.mountainPlateau;
  const dx = (x - p.x) / p.radiusX;
  const dz = (z - p.z) / p.radiusZ;
  const warp = fbm2D(x * 0.008, z * 0.008, 2, 2.0, 0.5, 444) * 0.14;
  const d = Math.hypot(dx, dz) + warp;
  return 1 - smoothstep(0.68, 1.38, d);
}

/**
 * Natural (ungraded) terrain height at (x, z) BEFORE road embankment smoothing.
 * Used both to pick realistic road node elevations and to build the final heightfield.
 */
export function sampleNaturalHeight(x: number, z: number): number {
  const island = sampleIslandMask(x, z);

  // Base seabed depth far from island
  const seabed = -26 + fbm2D(x * 0.004, z * 0.004, 3, 2.0, 0.5, 53) * 4.5;
  if (island <= 0.001) {
    return seabed;
  }

  // Rolling continental landmass height
  const baseRolls =
    9.5 +
    fbm2D(x * 0.0028, z * 0.0028, 4, 2.0, 0.5, 71) * 14 +
    fbm2D(x * 0.009, z * 0.009, 3, 2.05, 0.48, 109) * 4.2;

  // Dramatic northern mountain massif (Mount Verdia / Chiliad-style)
  const mainDx = (x - GEO.mountainMain.x) / GEO.mountainMain.radius;
  const mainDz = (z - GEO.mountainMain.z) / (GEO.mountainMain.radius * 0.78);
  const mainFalloff = Math.exp(-(mainDx * mainDx + mainDz * mainDz) * 1.45);
  const mainRidge = ridgedFbm2D(x * 0.0048, z * 0.0048, 5, 2.08, 0.52, 211);
  const mainHeight = mainFalloff * (38 + mainRidge * (GEO.mountainMain.peak - 24));

  // Secondary eastern peak
  const eastDx = (x - GEO.mountainEast.x) / GEO.mountainEast.radius;
  const eastDz = (z - GEO.mountainEast.z) / (GEO.mountainEast.radius * 0.85);
  const eastFalloff = Math.exp(-(eastDx * eastDx + eastDz * eastDz) * 1.6);
  const eastRidge = ridgedFbm2D(x * 0.0054, z * 0.0054, 4, 2.1, 0.5, 307);
  const eastHeight = eastFalloff * (26 + eastRidge * (GEO.mountainEast.peak - 18));

  // Secondary western coastal peak
  const westDx = (x - GEO.mountainWest.x) / GEO.mountainWest.radius;
  const westDz = (z - GEO.mountainWest.z) / (GEO.mountainWest.radius * 0.88);
  const westFalloff = Math.exp(-(westDx * westDx + westDz * westDz) * 1.6);
  const westRidge = ridgedFbm2D(x * 0.0052, z * 0.0052, 4, 2.06, 0.5, 401);
  const westHeight = westFalloff * (22 + westRidge * (GEO.mountainWest.peak - 16));

  // Western & eastern rolling foothills (Vinewood-style hills framing the urban plain)
  const fwDx = (x - GEO.foothillWest.x) / GEO.foothillWest.radius;
  const fwDz = (z - GEO.foothillWest.z) / GEO.foothillWest.radius;
  const fwHeight =
    Math.exp(-(fwDx * fwDx + fwDz * fwDz) * 1.7) *
    (18 + ridgedFbm2D(x * 0.007, z * 0.007, 3, 2.0, 0.5, 509) * 26);

  const feDx = (x - GEO.foothillEast.x) / GEO.foothillEast.radius;
  const feDz = (z - GEO.foothillEast.z) / GEO.foothillEast.radius;
  const feHeight =
    Math.exp(-(feDx * feDx + feDz * feDz) * 1.7) *
    (12 + fbm2D(x * 0.0065, z * 0.0065, 3, 2.0, 0.5, 607) * 22);

  // Subtle fine rock/soil micro-undulation
  const detail = fbm2D(x * 0.022, z * 0.022, 3, 2.05, 0.45, 701) * 1.35;

  // Keep the entire northern mountain range cleanly north of Danau Verdia & Sungai Timur
  // so lake shores and bridge approaches remain gentle, scenic river valleys!
  const northMountainMask = 1 - smoothstep(-210, -105, z);
  const mountainSum = Math.max(mainHeight, eastHeight * 0.94, westHeight * 0.94) * northMountainMask;

  // Keep eastern bridge approach free of steep foothills
  const bridgeValleyClear =
    1 -
    Math.exp(-((x - 345) * (x - 345)) / (110 * 110) - ((z - 25) * (z - 25)) / (165 * 165));

  let landH =
    baseRolls + mountainSum + (fwHeight + feHeight * bridgeValleyClear) + detail;

  // Blend smoothly to flat sandy beaches along the southern & southwestern shore
  const southBeachFactor =
    smoothstep(180, 420, z) * (1 - smoothstep(200, 450, x)) * 0.45;
  landH = landH * (1 - southBeachFactor) + Math.min(landH, 9.5) * southBeachFactor;

  // Combine island elevation with sloped underwater shelf
  const coastalLift = Math.pow(island, 0.72);
  let h = seabed + (landH - seabed) * coastalLift;

  // Gentle sandy beach shelf right around sea level
  if (h > -4 && h < 5.5 && z > 80) {
    h = h * 0.78 + 0.5 * 0.22;
  }

  // Flatten coastal plain smoothly AFTER coastal lift for a dead-flat urban road grid
  const urbanMask = sampleUrbanMask(x, z);
  h = h * (1 - urbanMask) + GEO.urbanElevation * urbanMask;

  // Sculpt wide, realistic buildable highland village plateau on Mount Verdia!
  const plateauMask = sampleMountainPlateauMask(x, z);
  if (plateauMask > 0.001) {
    h = h * (1 - plateauMask) + GEO.mountainPlateau.elevation * plateauMask;
  }

  // Carve inland lake basin (Danau Verdia) and connecting river channel (Sungai Timur)
  const lakeMask = sampleLakeMask(x, z);
  const riverMask = sampleRiverMask(x, z);
  const waterCut = Math.max(lakeMask, riverMask);

  if (waterCut > 0.001) {
    // Protect shoreline smoothly without vertical cliffs
    const bedDepth = lakeMask >= riverMask ? -10.5 : -7.5;
    const bedNoise = fbm2D(x * 0.015, z * 0.015, 2, 2.0, 0.5, 811) * 1.2;
    const targetBed = bedDepth + bedNoise;
    h = h * (1 - waterCut) + targetBed * waterCut;
  }

  // Keep a small scenic rocky islet inside the western side of the lake
  const isletDx = (x + 92) / 28;
  const isletDz = (z + 52) / 20;
  const islet = Math.exp(-(isletDx * isletDx + isletDz * isletDz) * 1.9);
  if (islet > 0.05) {
    h = Math.max(h, -8 + islet * 15.5);
  }

  return clamp(h, -32, 165);
}
