import * as THREE from 'three';
import { createRng, fbm2D } from '../world/math';

export interface ProceduralTextureSet {
  terrainDetail: THREE.CanvasTexture;
  terrainBump: THREE.CanvasTexture;
  terrainRoughness: THREE.CanvasTexture;
  highwayAlbedo: THREE.CanvasTexture;
  streetAlbedo: THREE.CanvasTexture;
  mountainAlbedo: THREE.CanvasTexture;
  intersectionAlbedo: THREE.CanvasTexture;
  crosswalkIntersectionAlbedo: THREE.CanvasTexture;
  mountainIntersectionAlbedo: THREE.CanvasTexture;
  asphaltBump: THREE.CanvasTexture;
  asphaltRoughness: THREE.CanvasTexture;
  concreteAlbedo: THREE.CanvasTexture;
  concreteBump: THREE.CanvasTexture;
  dispose(): void;
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.max(1, Math.min(8, anisotropy));
  tex.needsUpdate = true;
  return tex;
}

/** Generate seamless tileable ground noise value for a 2D periodic canvas */
function periodicFbm(u: number, v: number, scale: number, seed: number): number {
  // Toroidal sampling approximation via 4-corner bilinear blend for zero tile seams
  const x = u * scale;
  const z = v * scale;
  const a = fbm2D(x, z, 4, 2.04, 0.52, seed);
  const b = fbm2D(x - scale, z, 4, 2.04, 0.52, seed);
  const c = fbm2D(x, z - scale, 4, 2.04, 0.52, seed);
  const d = fbm2D(x - scale, z - scale, 4, 2.04, 0.52, seed);
  const sx = u * u * (3 - 2 * u);
  const sy = v * v * (3 - 2 * v);
  const ab = a * (1 - sx) + b * sx;
  const cd = c * (1 - sx) + d * sx;
  return ab * (1 - sy) + cd * sy;
}

/**
 * Generates crisp, realistic seamless ground detail/bump/roughness maps
 * that multiply with our 7-biome terrain vertex colors.
 */
function buildTerrainMaps(size: number, anisotropy: number) {
  const colorCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colorCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const cCtx = colorCanvas.getContext('2d')!;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;

  const cImg = cCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const rng = createRng(1337);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = periodicFbm(u, v, 6, 41);
      const mid = periodicFbm(u, v, 14, 93);
      const grit = (rng() - 0.5) * 0.16;

      // Subtle strata/grain relief that looks great on both dirt plains and rock cliffs
      const heightVal = Math.max(0, Math.min(1, 0.5 + macro * 0.34 + mid * 0.25 + grit));

      // Neutral bright detail multiplier (centers near ~228 so vertex biome colors stay vibrant)
      const lum = Math.max(158, Math.min(255, Math.round(202 + (heightVal - 0.5) * 86)));
      const warmTint = Math.round((macro * 0.5 + 0.5) * 10 - 5);

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.min(255, Math.max(0, lum + warmTint));
      cImg.data[idx + 1] = Math.min(255, Math.max(0, lum));
      cImg.data[idx + 2] = Math.min(255, Math.max(0, lum - warmTint));
      cImg.data[idx + 3] = 255;

      const bVal = Math.round(heightVal * 255);
      bImg.data[idx] = bVal;
      bImg.data[idx + 1] = bVal;
      bImg.data[idx + 2] = bVal;
      bImg.data[idx + 3] = 255;

      // High matte natural roughness with subtle mineral sheen variance
      const rVal = Math.round(Math.max(185, Math.min(250, 212 + (0.5 - heightVal) * 65)));
      rImg.data[idx] = rVal;
      rImg.data[idx + 1] = rVal;
      rImg.data[idx + 2] = rVal;
      rImg.data[idx + 3] = 255;
    }
  }

  cCtx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Subtle fine scattered pebbles & dry organic blades for close-up ground realism
  cCtx.globalAlpha = 0.16;
  for (let i = 0; i < 1600; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const rad = 0.7 + rng() * 1.9;
    cCtx.fillStyle = rng() > 0.45 ? '#8e8679' : '#d6d0c4';
    cCtx.beginPath();
    cCtx.arc(px, py, rad, 0, Math.PI * 2);
    cCtx.fill();
  }
  cCtx.globalAlpha = 1;

  const repeats = 54;
  return {
    terrainDetail: configureTexture(colorCanvas, true, anisotropy, repeats, repeats),
    terrainBump: configureTexture(bumpCanvas, false, anisotropy, repeats, repeats),
    terrainRoughness: configureTexture(roughCanvas, false, anisotropy, repeats, repeats),
  };
}

/** Realistic dark California asphalt base painted with crisp weathered road markings */
function buildAsphaltCanvas(
  kind: 'highway' | 'street' | 'mountain',
  width = 512,
  height = 512,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const rng = createRng(kind === 'highway' ? 201 : kind === 'street' ? 202 : 203);

  // Base weathered dark slate asphalt (matte realistic charcoal)
  ctx.fillStyle = kind === 'mountain' ? '#434549' : '#3a3d42';
  ctx.fillRect(0, 0, width, height);

  // Subtle macro patch tonal variation so long stretches never look flat/plastic
  for (let i = 0; i < 42; i++) {
    const px = rng() * width;
    const py = rng() * height;
    const rx = 28 + rng() * 58;
    const ry = 40 + rng() * 90;
    const darker = rng() > 0.45;
    ctx.fillStyle = darker ? 'rgba(22, 24, 28, 0.08)' : 'rgba(92, 95, 102, 0.06)';
    ctx.beginPath();
    ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle tire wear tracks & center lane oil sheen along lanes
  const drawWearBand = (cx: number, w: number, alpha: number) => {
    const grad = ctx.createLinearGradient(cx - w, 0, cx + w, 0);
    grad.addColorStop(0, 'rgba(20, 22, 24, 0)');
    grad.addColorStop(0.5, `rgba(18, 20, 23, ${alpha})`);
    grad.addColorStop(1, 'rgba(20, 22, 24, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(cx - w, 0, w * 2, height);
  };

  if (kind === 'highway') {
    drawWearBand(width * 0.16, 26, 0.34);
    drawWearBand(width * 0.37, 26, 0.32);
    drawWearBand(width * 0.63, 26, 0.32);
    drawWearBand(width * 0.84, 26, 0.34);
    // Subtle dark oil line between wheel tracks
    drawWearBand(width * 0.265, 12, 0.16);
    drawWearBand(width * 0.735, 12, 0.16);
  } else {
    drawWearBand(width * 0.23, 30, 0.28);
    drawWearBand(width * 0.36, 24, 0.24);
    drawWearBand(width * 0.64, 24, 0.24);
    drawWearBand(width * 0.77, 30, 0.28);
  }

  // Subtle tar-sealed hairline cracks (very restrained for clean look)
  ctx.strokeStyle = 'rgba(20, 21, 24, 0.42)';
  ctx.lineWidth = kind === 'highway' ? 1.4 : 1.1;
  const crackCount = kind === 'mountain' ? 8 : 5;
  for (let c = 0; c < crackCount; c++) {
    let cx = width * (0.14 + rng() * 0.72);
    let cy = rng() * height;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (rng() - 0.5) * 28;
      cy += 12 + rng() * 26;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  // Fine mineral aggregate speckle (tileable density)
  const speckleCount = kind === 'highway' ? 8500 : 4800;
  for (let i = 0; i < speckleCount; i++) {
    const px = rng() * width;
    const py = rng() * height;
    const bright = rng() > 0.5 ? 78 + rng() * 32 : 26 + rng() * 20;
    ctx.fillStyle = `rgba(${bright}, ${bright}, ${bright + 2}, ${0.16 + rng() * 0.18})`;
    ctx.fillRect(px, py, 1.4, 1.4);
  }

  // Crisp subtle edge border: concrete gutter on city/highway, natural dusty gravel on mountain
  const edgeW = kind === 'highway' ? 20 : kind === 'street' ? 12 : 18;
  if (kind === 'mountain') {
    const leftGrad = ctx.createLinearGradient(0, 0, edgeW, 0);
    leftGrad.addColorStop(0, 'rgba(116,108,94,0.82)');
    leftGrad.addColorStop(1, 'rgba(116,108,94,0)');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(0, 0, edgeW, height);

    const rightGrad = ctx.createLinearGradient(width - edgeW, 0, width, 0);
    rightGrad.addColorStop(0, 'rgba(116,108,94,0)');
    rightGrad.addColorStop(1, 'rgba(116,108,94,0.82)');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(width - edgeW, 0, edgeW, height);
  } else {
    // Clean concrete curb/gutter strip so edges stay razor-sharp against sidewalks & shoulders
    ctx.fillStyle = 'rgba(128, 126, 120, 0.55)';
    ctx.fillRect(0, 0, edgeW * 0.45, height);
    ctx.fillRect(width - edgeW * 0.45, 0, edgeW * 0.45, height);

    const leftGrad = ctx.createLinearGradient(edgeW * 0.45, 0, edgeW, 0);
    leftGrad.addColorStop(0, 'rgba(72, 73, 76, 0.55)');
    leftGrad.addColorStop(1, 'rgba(58, 61, 66, 0)');
    ctx.fillStyle = leftGrad;
    ctx.fillRect(edgeW * 0.45, 0, edgeW * 0.55, height);

    const rightGrad = ctx.createLinearGradient(width - edgeW, 0, width - edgeW * 0.45, 0);
    rightGrad.addColorStop(0, 'rgba(58, 61, 66, 0)');
    rightGrad.addColorStop(1, 'rgba(72, 73, 76, 0.55)');
    ctx.fillStyle = rightGrad;
    ctx.fillRect(width - edgeW, 0, edgeW * 0.55, height);
  }

  // Outer crisp slightly-weathered white shoulder stripes
  const stripeW = kind === 'highway' ? 6.5 : 4.5;
  ctx.fillStyle = 'rgba(226, 226, 218, 0.88)';
  ctx.fillRect(edgeW + 3, 0, stripeW, height);
  ctx.fillRect(width - edgeW - 3 - stripeW, 0, stripeW, height);

  if (kind === 'highway') {
    // Double yellow California median lines
    ctx.fillStyle = 'rgba(232, 184, 58, 0.94)';
    ctx.fillRect(width / 2 - 8.5, 0, 5.5, height);
    ctx.fillRect(width / 2 + 3, 0, 5.5, height);

    // Dashed white lane dividers
    ctx.fillStyle = 'rgba(226, 226, 218, 0.84)';
    for (let y = 0; y < height; y += 128) {
      ctx.fillRect(width * 0.27 - 2.5, y + 18, 5, 58);
      ctx.fillRect(width * 0.73 - 2.5, y + 18, 5, 58);
    }
  } else if (kind === 'street') {
    // Dashed amber-yellow centerline
    ctx.fillStyle = 'rgba(228, 182, 66, 0.88)';
    for (let y = 0; y < height; y += 128) {
      ctx.fillRect(width / 2 - 2.5, y + 14, 5, 62);
    }
  } else {
    // Mountain pass double yellow centerline
    ctx.fillStyle = 'rgba(226, 178, 56, 0.88)';
    ctx.fillRect(width / 2 - 5, 0, 3.2, height);
    ctx.fillRect(width / 2 + 1.8, 0, 3.2, height);
  }

  return canvas;
}

function buildAsphaltDataMaps(size: number, anisotropy: number) {
  const bCanvas = document.createElement('canvas');
  const rCanvas = document.createElement('canvas');
  bCanvas.width = rCanvas.width = size;
  bCanvas.height = rCanvas.height = size;
  const bCtx = bCanvas.getContext('2d')!;
  const rCtx = rCanvas.getContext('2d')!;
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);
  const rng = createRng(551);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Blend smooth periodic macro grain with subtle stone aggregate (eliminates shimmering!)
      const macro = periodicFbm(u, v, 8, 507);
      const grit = (rng() - 0.5) * 0.28;
      const g = Math.max(0, Math.min(1, 0.5 + macro * 0.28 + grit));

      // Slightly smoother roughness along wheel tracks for subtle sunlit realism
      const laneDist = Math.min(Math.abs(u - 0.28), Math.abs(u - 0.72));
      const tirePolish = Math.max(0, 1 - laneDist / 0.14) * 24;

      const bv = Math.round(g * 255);
      const rv = Math.round(Math.max(150, Math.min(242, 210 + (0.5 - g) * 44 - tirePolish)));
      const idx = (y * size + x) * 4;
      bImg.data[idx] = bv;
      bImg.data[idx + 1] = bv;
      bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;

      rImg.data[idx] = rv;
      rImg.data[idx + 1] = rv;
      rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    asphaltBump: configureTexture(bCanvas, false, anisotropy, 1, 1),
    asphaltRoughness: configureTexture(rCanvas, false, anisotropy, 1, 1),
  };
}

function buildConcreteMaps(size: number, anisotropy: number) {
  const cCanvas = document.createElement('canvas');
  const bCanvas = document.createElement('canvas');
  cCanvas.width = bCanvas.width = size;
  cCanvas.height = bCanvas.height = size;
  const cCtx = cCanvas.getContext('2d')!;
  const bCtx = bCanvas.getContext('2d')!;
  const rng = createRng(777);

  cCtx.fillStyle = '#aba69c';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 4200; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const v = 135 + Math.round(rng() * 55);
    cCtx.fillStyle = `rgba(${v},${v - 2},${v - 6},0.22)`;
    cCtx.fillRect(px, py, 2, 2);

    const bv = 100 + Math.round(rng() * 60);
    bCtx.fillStyle = `rgba(${bv},${bv},${bv},0.35)`;
    bCtx.fillRect(px, py, 2, 2);
  }

  // Subtle architectural expansion joint lines
  cCtx.strokeStyle = 'rgba(72, 70, 66, 0.35)';
  cCtx.lineWidth = 2;
  bCtx.strokeStyle = 'rgba(40, 40, 40, 0.55)';
  bCtx.lineWidth = 2;
  for (let p = 0; p < size; p += size / 4) {
    cCtx.beginPath();
    cCtx.moveTo(p, 0);
    cCtx.lineTo(p, size);
    cCtx.moveTo(0, p);
    cCtx.lineTo(size, p);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(p, 0);
    bCtx.lineTo(p, size);
    bCtx.moveTo(0, p);
    bCtx.lineTo(size, p);
    bCtx.stroke();
  }

  return {
    concreteAlbedo: configureTexture(cCanvas, true, anisotropy, 6, 6),
    concreteBump: configureTexture(bCanvas, false, anisotropy, 6, 6),
  };
}

function buildIntersectionCanvas(
  baseColor: string,
  withCrosswalks: boolean,
  size = 256,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rng = createRng(withCrosswalks ? 911 : baseColor === '#434549' ? 912 : 909);

  // Exact matching aggregate asphalt base so junctions blend seamlessly with connecting roads!
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);

  // Subtle macro patch tonal variation
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = rng() > 0.5 ? 'rgba(20,22,26,0.08)' : 'rgba(92,95,102,0.06)';
    ctx.beginPath();
    ctx.ellipse(
      rng() * size,
      rng() * size,
      18 + rng() * 34,
      18 + rng() * 34,
      0,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  for (let i = 0; i < 4200; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const bright = rng() > 0.5 ? 74 + rng() * 28 : 30 + rng() * 18;
    ctx.fillStyle = `rgba(${bright}, ${bright}, ${bright + 2}, ${0.15 + rng() * 0.16})`;
    ctx.fillRect(px, py, 1.5, 1.5);
  }

  if (withCrosswalks) {
    // Crisp GTA-5-style weathered white zebra crosswalk bars + stop bars on all 4 edges
    ctx.fillStyle = 'rgba(226, 226, 218, 0.8)';
    const barThick = 11;
    const barLen = 24;
    const edgeInset = 2;
    const count = 7;
    const start = size * 0.14;
    const span = size * 0.72;
    const step = span / (count - 1);

    for (let i = 0; i < count; i++) {
      const p = start + i * step - barThick * 0.5;
      // Top & bottom crosswalks
      ctx.fillRect(p, edgeInset, barThick, barLen);
      ctx.fillRect(p, size - edgeInset - barLen, barThick, barLen);
      // Left & right crosswalks
      ctx.fillRect(edgeInset, p, barLen, barThick);
      ctx.fillRect(size - edgeInset - barLen, p, barLen, barThick);
    }

    // Solid inner stop bars keeping intersection center crisp and clean
    ctx.fillStyle = 'rgba(224, 224, 216, 0.65)';
    ctx.fillRect(size * 0.12, edgeInset + barLen + 6, size * 0.76, 4);
    ctx.fillRect(size * 0.12, size - edgeInset - barLen - 10, size * 0.76, 4);
    ctx.fillRect(edgeInset + barLen + 6, size * 0.12, 4, size * 0.76);
    ctx.fillRect(size - edgeInset - barLen - 10, size * 0.12, 4, size * 0.76);

    // Subtle dark rubber sheen in the center turning zone
    const centerGrad = ctx.createRadialGradient(
      size * 0.5,
      size * 0.5,
      size * 0.06,
      size * 0.5,
      size * 0.5,
      size * 0.34,
    );
    centerGrad.addColorStop(0, 'rgba(18, 20, 22, 0.22)');
    centerGrad.addColorStop(1, 'rgba(18, 20, 22, 0)');
    ctx.fillStyle = centerGrad;
    ctx.fillRect(0, 0, size, size);
  }

  return canvas;
}

export function createProceduralTextures(renderer: THREE.WebGLRenderer): ProceduralTextureSet {
  const anisotropy = renderer.capabilities.getMaxAnisotropy();

  const terrain = buildTerrainMaps(512, anisotropy);
  const asphaltData = buildAsphaltDataMaps(256, anisotropy);
  const concrete = buildConcreteMaps(256, anisotropy);

  const highwayAlbedo = configureTexture(buildAsphaltCanvas('highway', 512, 512), true, anisotropy, 1, 1);
  const streetAlbedo = configureTexture(buildAsphaltCanvas('street', 256, 256), true, anisotropy, 1, 1);
  const mountainAlbedo = configureTexture(buildAsphaltCanvas('mountain', 256, 256), true, anisotropy, 1, 1);
  const intersectionAlbedo = configureTexture(buildIntersectionCanvas('#3a3d42', false, 256), true, anisotropy, 1, 1);
  const crosswalkIntersectionAlbedo = configureTexture(buildIntersectionCanvas('#3a3d42', true, 256), true, anisotropy, 1, 1);
  const mountainIntersectionAlbedo = configureTexture(buildIntersectionCanvas('#434549', false, 256), true, anisotropy, 1, 1);

  const all: THREE.Texture[] = [
    terrain.terrainDetail,
    terrain.terrainBump,
    terrain.terrainRoughness,
    highwayAlbedo,
    streetAlbedo,
    mountainAlbedo,
    intersectionAlbedo,
    crosswalkIntersectionAlbedo,
    mountainIntersectionAlbedo,
    asphaltData.asphaltBump,
    asphaltData.asphaltRoughness,
    concrete.concreteAlbedo,
    concrete.concreteBump,
  ];

  return {
    ...terrain,
    highwayAlbedo,
    streetAlbedo,
    mountainAlbedo,
    intersectionAlbedo,
    crosswalkIntersectionAlbedo,
    mountainIntersectionAlbedo,
    ...asphaltData,
    ...concrete,
    dispose() {
      for (const t of all) t.dispose();
    },
  };
}
