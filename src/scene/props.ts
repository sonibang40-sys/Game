import * as THREE from 'three';
import { clamp, createRng, fbm2D } from '../world/math';
import { isPointNearRoad, type RoadSegment } from '../world/roadNetwork';
import type { WorldData } from '../world/terrain';
import {
  sampleLakeMask,
  sampleMountainPlateauMask,
  sampleRiverMask,
  sampleUrbanMask,
} from '../world/worldLayout';

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _tangent = new THREE.Vector3();
const _right = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _matBasis = new THREE.Matrix4();
const _quat = new THREE.Quaternion();

/**
 * Generates a high-smoothness, blue-noise-dithered radial Gaussian texture
 * so streetlamp ground pools and glow halos NEVER show 8-bit color banding ("garis-garis").
 */
function createSmoothDitheredGlowTexture(
  size: number,
  innerColor: [number, number, number],
  outerFalloffPower: number,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;
  const rng = createRng(99173);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const r = Math.hypot(dx, dy);

      // Ultra-smooth Gaussian + soft circular cutoff to zero at edge (prevents square seams)
      const gauss = Math.exp(-r * r * outerFalloffPower);
      const edgeWindow = r >= 1 ? 0 : Math.pow(Math.max(0, 1 - r * r), 1.85);
      // Sub-LSB triangular dithering eliminates visible gradient rings on mobile screens
      const dither = (rng() + rng() - 1) * (1.2 / 255);
      const intensity = clamp(gauss * edgeWindow + dither, 0, 1);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(innerColor[0] * intensity);
      data[idx + 1] = Math.round(innerColor[1] * intensity);
      data[idx + 2] = Math.round(innerColor[2] * intensity);
      data[idx + 3] = Math.round(intensity * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** Checks if (x, z) lies inside or near any urban concrete block pad */
function isNearUrbanBlock(world: WorldData, x: number, z: number, pad = 1.2): boolean {
  for (const blk of world.network.urbanBlocks) {
    if (
      x >= blk.minX - pad &&
      x <= blk.maxX + pad &&
      z >= blk.minZ - pad &&
      z <= blk.maxZ + pad
    ) {
      return true;
    }
  }
  return false;
}

/** Checks if (x, z) is too close to any multi-way junction node (keeps intersections clean) */
function isNearJunction(world: WorldData, x: number, z: number, nodeDegree: Map<string, number>, minClear = 15): boolean {
  for (const node of world.network.nodes) {
    const deg = nodeDegree.get(node.id) ?? 2;
    if (deg <= 2 && !node.id.startsWith('U_')) continue;
    const dx = x - node.x;
    const dz = z - node.z;
    if (dx * dx + dz * dz < minClear * minClear) return true;
  }
  return false;
}

/** Builds tapered 3-blade crossed grass tuft geometry (only 9 triangles per tuft!) */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const blades = 3;
  let vBase = 0;

  for (let b = 0; b < blades; b++) {
    const angle = (b / blades) * Math.PI + (b === 1 ? 0.14 : -0.09);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const wBot = 0.24;
    const wMid = 0.14;
    const hMid = 0.44;
    const hTop = 0.88 + (b % 2) * 0.18;
    const lean = 0.12 + b * 0.04;

    // Right axis along blade width, outward lean perpendicular to blade face
    const rx = cos;
    const rz = sin;
    const fx = -sin * lean;
    const fz = cos * lean;

    // 5 verts per curved tapered blade: bottom L/R, mid L/R, sharp tip
    positions.push(
      -rx * wBot, 0, -rz * wBot,
      rx * wBot, 0, rz * wBot,
      -rx * wMid + fx * 0.4, hMid, -rz * wMid + fz * 0.4,
      rx * wMid + fx * 0.4, hMid, rz * wMid + fz * 0.4,
      fx, hTop, fz,
    );
    uvs.push(0, 0, 1, 0, 0.15, 0.55, 0.85, 0.55, 0.5, 1);
    indices.push(
      vBase, vBase + 1, vBase + 2,
      vBase + 1, vBase + 3, vBase + 2,
      vBase + 2, vBase + 3, vBase + 4,
    );
    vBase += 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Builds clean composite concrete base + steel flange + tapered pole + curved arm + LED head */
interface LampPlacement {
  x: number;
  baseY: number;
  z: number;
  inwardYaw: number; // rotation.y so local +X points straight over road center
  poolX: number;
  poolY: number;
  poolZ: number;
  slopeX: number;
  slopeZ: number;
}

function collectStreetLampPlacements(
  world: WorldData,
  roadLift: number,
): LampPlacement[] {
  const nodeDegree = new Map<string, number>();
  for (const seg of world.network.segments) {
    nodeDegree.set(seg.from, (nodeDegree.get(seg.from) ?? 0) + 1);
    nodeDegree.set(seg.to, (nodeDegree.get(seg.to) ?? 0) + 1);
  }

  const placements: LampPlacement[] = [];
  const minLampDistSq = 24 * 24;

  const isTooCloseToOtherLamp = (x: number, z: number) => {
    for (const lp of placements) {
      const dx = x - lp.x;
      const dz = z - lp.z;
      if (dx * dx + dz * dz < minLampDistSq) return true;
    }
    return false;
  };

  for (const seg of world.network.segments) {
    if (seg.type === 'bridge') continue; // bridges already have their own integrated lamps

    const isUrban = seg.id.startsWith('u_ew_') || seg.id.startsWith('u_ns_');
    const isHighway = seg.type === 'highway';
    const isMountain = seg.type === 'mountain';
    // Realistic real-world spacing: tight on city avenues, scenic spaced on highways, minimal on mountain passes
    const spacing = isUrban ? 48 : isHighway ? 72 : 115;
    if (seg.length < spacing * 0.72) continue;

    const pts = seg.points;
    const halfW = seg.width * 0.5;
    const curbOffset = halfW + (isUrban ? 1.55 : isHighway ? 1.8 : 1.5);
    const armReach = 2.6;

    let distAccum = spacing * 0.42;
    let lampIdx = 0;

    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const segLen = Math.hypot(curr.x - prev.x, curr.z - prev.z);
      if (segLen < 0.01) continue;

      let remaining = segLen;
      let startDist = 0;
      while (distAccum + remaining >= spacing) {
        const step = spacing - distAccum;
        const t = clamp((startDist + step) / segLen, 0, 1);
        startDist += step;
        remaining -= step;
        distAccum = 0;

        const px = prev.x + (curr.x - prev.x) * t;
        const py = prev.y + (curr.y - prev.y) * t;
        const pz = prev.z + (curr.z - prev.z) * t;

        const tx = (curr.x - prev.x) / segLen;
        const tz = (curr.z - prev.z) / segLen;
        const ty = (curr.y - prev.y) / segLen;

        // Alternate left/right cleanly along highways & mountain roads; crisp alternating sides on city streets
        const side = (lampIdx + seg.id.length) % 2 === 0 ? 1 : -1;
        lampIdx++;

        // Right perpendicular vector
        const rx = -tz * side;
        const rz = tx * side;

        const lx = px + rx * curbOffset;
        const lz = pz + rz * curbOffset;

        // Skip junctions, water, and colliding road widths
        if (isNearJunction(world, lx, lz, nodeDegree, isUrban ? 14.5 : 19)) continue;
        if (world.heightAt(lx, lz) < 1.2) continue;
        if (isTooCloseToOtherLamp(lx, lz)) continue;
        if (isMountain && sampleMountainPlateauMask(lx, lz) < 0.2 && lampIdx % 2 === 0) continue;

        // Ensure concrete base sits flush on the higher of terrain or sidewalk/road shoulder level
        const terrainY = world.heightAt(lx, lz);
        const roadEdgeY = py + roadLift;
        const baseY = isUrban ? Math.max(terrainY, roadEdgeY - 0.02) : Math.max(terrainY, roadEdgeY - 0.14);

        // Direction pointing from pole INWARD straight over the road lane
        const inX = -rx;
        const inZ = -rz;
        const inwardYaw = Math.atan2(-inZ, inX); // local +X maps to (cos yaw, 0, -sin yaw)

        // Exact road light pool center right beneath luminaire head
        const poolX = lx + inX * armReach;
        const poolZ = lz + inZ * armReach;
        const poolY = py + roadLift + 0.07;

        placements.push({
          x: lx,
          baseY,
          z: lz,
          inwardYaw,
          poolX,
          poolY,
          poolZ,
          slopeX: tx * ty,
          slopeZ: tz * ty,
        });
      }
      distAccum += remaining;
    }
  }

  return placements;
}

export interface WorldPropsRig {
  update(timeSec: number, lampGlowFactor: number, poolStrength: number): void;
  dispose(): void;
}

/**
 * Builds all optimized, naturally grounded GTA-5-inspired world props:
 * - Realistic multi-biome trees (highland pines, valley oaks, coastal palms, shrubs)
 * - 1-draw-call swaying instanced grass tufts
 * - Composite streetlamps with clean chamfered concrete foundations ("coran beton")
 * - Band-free dithered ground light pools & soft night halos
 */
export function buildWorldProps(
  scene: THREE.Scene,
  world: WorldData,
  roadLift: number,
  isSoftwareGl: boolean,
): WorldPropsRig {
  const rng = createRng(202607);
  const disposables: Array<{ dispose(): void }> = [];

  const nodeDegree = new Map<string, number>();
  for (const seg of world.network.segments) {
    nodeDegree.set(seg.from, (nodeDegree.get(seg.from) ?? 0) + 1);
    nodeDegree.set(seg.to, (nodeDegree.get(seg.to) ?? 0) + 1);
  }

  // Shared organic forest clumping factor so groves feel realistic with open scenic clearings
  const forestNoise = (x: number, z: number) =>
    fbm2D(x * 0.0055, z * 0.0055, 3, 2.0, 0.5, 913);

  // =========================================================================
  // 1. HIGHLAND PINES & DOUGLAS FIRS (Mountains, ridges, & cooler upper slopes)
  // =========================================================================
  const pineList: Array<{ x: number; y: number; z: number; s: number; sy: number; rot: number; tint: number }> = [];
  for (let i = 0; i < 2400; i++) {
    const x = (rng() * 2 - 1) * 580;
    const z = (rng() * 2 - 1) * 560;
    const h = world.heightAt(x, z);
    const slope = world.slopeAt(x, z);
    if (h < 15 || h > 98 || slope > 0.44) continue;
    if (sampleUrbanMask(x, z) > 0.1 || isNearUrbanBlock(world, x, z, 3)) continue;
    // Keep the center of Mount Verdia village plateau open, framing its rim naturally
    if (sampleMountainPlateauMask(x, z) > 0.52) continue;
    if (sampleLakeMask(x, z) > 0.04 || sampleRiverMask(x, z) > 0.06) continue;
    if (isPointNearRoad(world.roadIndex, x, z, 7.2)) continue;

    const cluster = forestNoise(x, z);
    const elevationBoost = clamp((h - 16) / 36, 0, 1);
    if (rng() > 0.28 + cluster * 0.55 + elevationBoost * 0.25) continue;

    pineList.push({
      x,
      // Sink base firmly into hillside so sloped trunks never reveal an underside gap
      y: h - (0.55 + slope * 1.1),
      z,
      s: 0.78 + rng() * 0.68,
      sy: 0.9 + rng() * 0.34,
      rot: rng() * Math.PI * 2,
      tint: rng(),
    });
    if (pineList.length >= 440) break;
  }

  if (pineList.length > 0) {
    const count = pineList.length;
    const pTrunkGeo = new THREE.CylinderGeometry(0.28, 0.58, 5.2, 7);
    pTrunkGeo.translate(0, 2.6, 0);
    const tier1Geo = new THREE.ConeGeometry(3.8, 6.2, 8);
    tier1Geo.translate(0, 5.6, 0);
    const tier2Geo = new THREE.ConeGeometry(2.95, 5.8, 8);
    tier2Geo.translate(0, 8.8, 0);
    const tier3Geo = new THREE.ConeGeometry(1.9, 5.1, 7);
    tier3Geo.translate(0, 11.7, 0);

    const pTrunkMat = new THREE.MeshStandardMaterial({ color: 0x473527, roughness: 0.95, metalness: 0.0, envMapIntensity: 0.16 });
    const pLeafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.18 });

    const trunks = new THREE.InstancedMesh(pTrunkGeo, pTrunkMat, count);
    const t1 = new THREE.InstancedMesh(tier1Geo, pLeafMat, count);
    const t2 = new THREE.InstancedMesh(tier2Geo, pLeafMat, count);
    const t3 = new THREE.InstancedMesh(tier3Geo, pLeafMat, count);

    trunks.castShadow = !isSoftwareGl;
    t1.castShadow = !isSoftwareGl;
    t2.castShadow = !isSoftwareGl;
    t3.castShadow = !isSoftwareGl;
    t1.receiveShadow = true;
    t2.receiveShadow = true;

    for (let i = 0; i < count; i++) {
      const p = pineList[i];
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set((p.tint - 0.5) * 0.05, p.rot, (p.tint - 0.5) * 0.04);
      _dummy.scale.set(p.s, p.s * p.sy, p.s);
      _dummy.updateMatrix();
      trunks.setMatrixAt(i, _dummy.matrix);
      t1.setMatrixAt(i, _dummy.matrix);
      t2.setMatrixAt(i, _dummy.matrix);
      t3.setMatrixAt(i, _dummy.matrix);

      _color.setHSL(0.28 + (p.tint - 0.5) * 0.04, 0.36, 0.18 + p.tint * 0.06, THREE.SRGBColorSpace);
      t1.setColorAt(i, _color);
      _color.setHSL(0.29 + (p.tint - 0.5) * 0.04, 0.35, 0.22 + p.tint * 0.06, THREE.SRGBColorSpace);
      t2.setColorAt(i, _color);
      _color.setHSL(0.29 + (p.tint - 0.5) * 0.04, 0.34, 0.26 + p.tint * 0.07, THREE.SRGBColorSpace);
      t3.setColorAt(i, _color);
    }
    t1.instanceColor!.needsUpdate = true;
    t2.instanceColor!.needsUpdate = true;
    t3.instanceColor!.needsUpdate = true;
    trunks.computeBoundingSphere();
    t1.computeBoundingSphere();
    t2.computeBoundingSphere();
    t3.computeBoundingSphere();
    scene.add(trunks, t1, t2, t3);
    disposables.push(pTrunkGeo, tier1Geo, tier2Geo, tier3Geo, pTrunkMat, pLeafMat);
  }

  // =========================================================================
  // 2. LOWLAND OAKS & BROADLEAF TREES (Valleys, lake banks, & urban fringe)
  // =========================================================================
  const oakList: Array<{ x: number; y: number; z: number; s: number; rot: number; tint: number }> = [];
  for (let i = 0; i < 1600; i++) {
    const x = (rng() * 2 - 1) * 520;
    const z = (rng() * 2 - 1) * 500;
    const h = world.heightAt(x, z);
    const slope = world.slopeAt(x, z);
    if (h < 6.5 || h > 36 || slope > 0.32) continue;
    if (sampleUrbanMask(x, z) > 0.45 || isNearUrbanBlock(world, x, z, 2.5)) continue;
    if (sampleLakeMask(x, z) > 0.03 || sampleRiverMask(x, z) > 0.05) continue;
    if (isPointNearRoad(world.roadIndex, x, z, 7.2)) continue;

    const cluster = forestNoise(x + 210, z - 140);
    if (rng() > 0.24 + cluster * 0.58) continue;

    oakList.push({
      x,
      y: h - (0.45 + slope * 0.9),
      z,
      s: 0.78 + rng() * 0.56,
      rot: rng() * Math.PI * 2,
      tint: rng(),
    });
    if (oakList.length >= 165) break;
  }

  if (oakList.length > 0) {
    const count = oakList.length;
    const oTrunkGeo = new THREE.CylinderGeometry(0.32, 0.56, 4.4, 7);
    oTrunkGeo.translate(0, 2.2, 0);
    const crownMainGeo = new THREE.DodecahedronGeometry(3.5, 1);
    crownMainGeo.scale(1.15, 0.78, 1.05);
    crownMainGeo.translate(0, 6.2, 0);
    const crownSideGeo = new THREE.DodecahedronGeometry(2.5, 1);
    crownSideGeo.scale(1.08, 0.72, 1.0);

    const oTrunkMat = new THREE.MeshStandardMaterial({ color: 0x524030, roughness: 0.94, envMapIntensity: 0.16 });
    const oLeafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      envMapIntensity: 0.2,
      flatShading: true,
    });

    const oTrunks = new THREE.InstancedMesh(oTrunkGeo, oTrunkMat, count);
    const oMain = new THREE.InstancedMesh(crownMainGeo, oLeafMat, count);
    const oSubA = new THREE.InstancedMesh(crownSideGeo, oLeafMat, count);
    const oSubB = new THREE.InstancedMesh(crownSideGeo, oLeafMat, count);

    oTrunks.castShadow = !isSoftwareGl;
    oMain.castShadow = !isSoftwareGl;
    oSubA.castShadow = !isSoftwareGl;
    oMain.receiveShadow = true;

    const _off = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const p = oakList[i];
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(0, p.rot, 0);
      _dummy.scale.setScalar(p.s);
      _dummy.updateMatrix();
      oTrunks.setMatrixAt(i, _dummy.matrix);
      oMain.setMatrixAt(i, _dummy.matrix);

      _off.set(2.15 * p.s, 5.1 * p.s, 0.75 * p.s).applyAxisAngle(_up, p.rot);
      _dummy.position.set(p.x + _off.x, p.y + _off.y, p.z + _off.z);
      _dummy.scale.setScalar(p.s * 0.95);
      _dummy.updateMatrix();
      oSubA.setMatrixAt(i, _dummy.matrix);

      _off.set(-1.95 * p.s, 5.3 * p.s, -1.05 * p.s).applyAxisAngle(_up, p.rot);
      _dummy.position.set(p.x + _off.x, p.y + _off.y, p.z + _off.z);
      _dummy.scale.setScalar(p.s * 0.88);
      _dummy.updateMatrix();
      oSubB.setMatrixAt(i, _dummy.matrix);

      // Rich California sage-olive & warm oak greens
      _color.setHSL(0.24 + (p.tint - 0.5) * 0.055, 0.36, 0.24 + p.tint * 0.08, THREE.SRGBColorSpace);
      oMain.setColorAt(i, _color);
      _color.setHSL(0.25 + (p.tint - 0.5) * 0.05, 0.35, 0.21 + p.tint * 0.07, THREE.SRGBColorSpace);
      oSubA.setColorAt(i, _color);
      _color.setHSL(0.23 + (p.tint - 0.5) * 0.05, 0.37, 0.27 + p.tint * 0.07, THREE.SRGBColorSpace);
      oSubB.setColorAt(i, _color);
    }
    oMain.instanceColor!.needsUpdate = true;
    oSubA.instanceColor!.needsUpdate = true;
    oSubB.instanceColor!.needsUpdate = true;
    oTrunks.computeBoundingSphere();
    oMain.computeBoundingSphere();
    oSubA.computeBoundingSphere();
    oSubB.computeBoundingSphere();
    scene.add(oTrunks, oMain, oSubA, oSubB);
    disposables.push(oTrunkGeo, crownMainGeo, crownSideGeo, oTrunkMat, oLeafMat);
  }

  // =========================================================================
  // 3. COASTAL PALM TREES (Sandy coastline & low sunny bays)
  // =========================================================================
  const palmList: Array<{ x: number; y: number; z: number; s: number; rot: number; lean: number }> = [];
  for (let i = 0; i < 420; i++) {
    const x = -540 + rng() * 1020;
    const z = 140 + rng() * 410;
    const h = world.heightAt(x, z);
    const slope = world.slopeAt(x, z);
    if (h < 2.1 || h > 8.6 || slope > 0.26) continue;
    if (sampleUrbanMask(x, z) > 0.65 || isNearUrbanBlock(world, x, z, 2.2)) continue;
    if (isPointNearRoad(world.roadIndex, x, z, 6.2)) continue;

    palmList.push({
      x,
      y: h - 0.45,
      z,
      s: 0.78 + rng() * 0.48,
      rot: rng() * Math.PI * 2,
      lean: 0.07 + rng() * 0.14,
    });
    if (palmList.length >= 60) break;
  }

  if (palmList.length > 0) {
    const count = palmList.length;
    const pTrunkGeo = new THREE.CylinderGeometry(0.19, 0.46, 12.2, 7);
    pTrunkGeo.translate(0, 6.1, 0);
    const hubGeo = new THREE.SphereGeometry(0.56, 7, 5);

    const frondCount = 7;
    const fShape = new THREE.Shape();
    fShape.moveTo(0, 0);
    fShape.quadraticCurveTo(0.86, 1.4, 0.65, 3.6);
    fShape.quadraticCurveTo(0.25, 5.1, 0, 5.85);
    fShape.quadraticCurveTo(-0.25, 5.1, -0.65, 3.6);
    fShape.quadraticCurveTo(-0.86, 1.4, 0, 0);
    const frondGeo = new THREE.ShapeGeometry(fShape, 6);
    const fPos = frondGeo.attributes.position as THREE.BufferAttribute;
    for (let v = 0; v < fPos.count; v++) {
      const fy = fPos.getY(v);
      const t = fy / 5.85;
      fPos.setZ(v, -t * t * 2.2);
      fPos.setY(v, fy * 0.88);
    }
    frondGeo.rotateX(Math.PI * 0.36);
    frondGeo.computeVertexNormals();

    const pTrunkMat = new THREE.MeshStandardMaterial({ color: 0x6b5640, roughness: 0.94, envMapIntensity: 0.16 });
    const hubMat = new THREE.MeshStandardMaterial({ color: 0x4f3d28, roughness: 0.9, envMapIntensity: 0.14 });
    const pLeafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      envMapIntensity: 0.2,
      side: THREE.DoubleSide,
    });

    const pTrunks = new THREE.InstancedMesh(pTrunkGeo, pTrunkMat, count);
    const pHubs = new THREE.InstancedMesh(hubGeo, hubMat, count);
    const pFronds = new THREE.InstancedMesh(frondGeo, pLeafMat, count * frondCount);
    pTrunks.castShadow = !isSoftwareGl;

    const _palmTop = new THREE.Vector3();
    const _palmQuat = new THREE.Quaternion();
    const _palmEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    let fi = 0;
    for (let i = 0; i < count; i++) {
      const p = palmList[i];
      _dummy.position.set(p.x, p.y, p.z);
      _dummy.rotation.set(p.lean, p.rot, 0);
      _dummy.scale.setScalar(p.s);
      _dummy.updateMatrix();
      pTrunks.setMatrixAt(i, _dummy.matrix);

      _palmTop.set(0, 11.95 * p.s, 0).applyEuler(_dummy.rotation).add(_dummy.position);
      _dummy.position.copy(_palmTop);
      _dummy.rotation.set(0, p.rot, 0);
      _dummy.scale.setScalar(p.s);
      _dummy.updateMatrix();
      pHubs.setMatrixAt(i, _dummy.matrix);

      for (let f = 0; f < frondCount; f++) {
        const azimuth = p.rot + (f / frondCount) * Math.PI * 2 + (i % 3) * 0.18;
        const droop = 0.18 + (f % 2) * 0.14;
        _palmEuler.set(droop, azimuth, 0, 'YXZ');
        _palmQuat.setFromEuler(_palmEuler);
        _dummy.position.copy(_palmTop);
        _dummy.quaternion.copy(_palmQuat);
        _dummy.scale.set(p.s * 0.96, p.s * (0.9 + (f % 3) * 0.08), p.s * 0.96);
        _dummy.updateMatrix();
        pFronds.setMatrixAt(fi, _dummy.matrix);
        _color.setHSL(0.26 + ((i + f) % 5) * 0.012, 0.42, 0.25 + ((i + f) % 3) * 0.04, THREE.SRGBColorSpace);
        pFronds.setColorAt(fi, _color);
        fi++;
      }
    }
    pFronds.instanceColor!.needsUpdate = true;
    pTrunks.computeBoundingSphere();
    pHubs.computeBoundingSphere();
    pFronds.computeBoundingSphere();
    scene.add(pTrunks, pHubs, pFronds);
    disposables.push(pTrunkGeo, hubGeo, frondGeo, pTrunkMat, hubMat, pLeafMat);
  }

  // =========================================================================
  // 4. NATURAL SHRUBS & GRANITE BOULDERS (Ground transitions & cliffs)
  // =========================================================================
  const shrubList: Array<{ x: number; y: number; z: number; s: number; rot: number; tint: number }> = [];
  for (let i = 0; i < 1200; i++) {
    const x = (rng() * 2 - 1) * 560;
    const z = (rng() * 2 - 1) * 540;
    const h = world.heightAt(x, z);
    const slope = world.slopeAt(x, z);
    if (h < 5.0 || h > 72 || slope > 0.42) continue;
    if (sampleUrbanMask(x, z) > 0.25 || isNearUrbanBlock(world, x, z, 2)) continue;
    if (sampleMountainPlateauMask(x, z) > 0.65) continue;
    if (sampleLakeMask(x, z) > 0.03 || sampleRiverMask(x, z) > 0.05) continue;
    if (isPointNearRoad(world.roadIndex, x, z, 5.2)) continue;

    shrubList.push({
      x,
      y: h - 0.3,
      z,
      s: 0.65 + rng() * 0.9,
      rot: rng() * Math.PI * 2,
      tint: rng(),
    });
    if (shrubList.length >= 240) break;
  }

  if (shrubList.length > 0) {
    const shrubGeo = new THREE.DodecahedronGeometry(1.15, 0);
    shrubGeo.scale(1.25, 0.62, 1.12);
    shrubGeo.translate(0, 0.42, 0);
    const shrubMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      envMapIntensity: 0.16,
      flatShading: true,
    });
    const shrubs = new THREE.InstancedMesh(shrubGeo, shrubMat, shrubList.length);
    shrubs.receiveShadow = true;
    for (let i = 0; i < shrubList.length; i++) {
      const s = shrubList[i];
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.rotation.set(0, s.rot, 0);
      _dummy.scale.set(s.s, s.s * (0.75 + s.tint * 0.45), s.s);
      _dummy.updateMatrix();
      shrubs.setMatrixAt(i, _dummy.matrix);
      _color.setHSL(0.25 + (s.tint - 0.5) * 0.06, 0.34, 0.21 + s.tint * 0.09, THREE.SRGBColorSpace);
      shrubs.setColorAt(i, _color);
    }
    shrubs.instanceColor!.needsUpdate = true;
    shrubs.computeBoundingSphere();
    scene.add(shrubs);
    disposables.push(shrubGeo, shrubMat);
  }

  const rockPositions: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; rot: number }> = [];
  for (let i = 0; i < 420; i++) {
    const x = (rng() * 2 - 1) * 560;
    const z = (rng() * 2 - 1) * 540;
    const h = world.heightAt(x, z);
    const slope = world.slopeAt(x, z);
    if (h < 0.8 || sampleUrbanMask(x, z) > 0.25 || sampleMountainPlateauMask(x, z) > 0.35) continue;
    if (isPointNearRoad(world.roadIndex, x, z, 6.2)) continue;
    const rockZone = slope > 0.24 || h > 55 || (h < 5.2 && Math.abs(z) > 100);
    if (!rockZone && rng() > 0.12) continue;

    rockPositions.push({
      x,
      y: h - 0.8,
      z,
      sx: 2.2 + rng() * 5.2,
      sy: 1.4 + rng() * 3.8,
      sz: 2.2 + rng() * 4.8,
      rot: rng() * Math.PI * 2,
    });
    if (rockPositions.length >= 130) break;
  }

  if (rockPositions.length > 0) {
    const rockGeo = new THREE.IcosahedronGeometry(1.0, 1);
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.96,
      metalness: 0.02,
      envMapIntensity: 0.16,
      flatShading: true,
    });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockPositions.length);
    for (let i = 0; i < rockPositions.length; i++) {
      const r = rockPositions[i];
      _dummy.position.set(r.x, r.y - 0.35, r.z);
      _dummy.rotation.set(rng() * 0.4, r.rot, rng() * 0.4);
      _dummy.scale.set(r.sx, r.sy * 0.85, r.sz);
      _dummy.updateMatrix();
      rocks.setMatrixAt(i, _dummy.matrix);
      const shade = 0.34 + rng() * 0.16;
      _color.setRGB(shade * 1.03, shade, shade * 0.94, THREE.SRGBColorSpace);
      rocks.setColorAt(i, _color);
    }
    rocks.instanceColor!.needsUpdate = true;
    rocks.computeBoundingSphere();
    rocks.receiveShadow = true;
    scene.add(rocks);
    disposables.push(rockGeo, rockMat);
  }

  // =========================================================================
  // 5. OPTIMIZED INSTANCED SWAYING GRASS (1 draw call for ~3,600 tufts!)
  // =========================================================================
  const grassList: Array<{ x: number; y: number; z: number; sx: number; sy: number; rot: number; tint: number }> = [];
  for (let i = 0; i < 8200; i++) {
    // Bias grass sampling naturally along playable valleys, road edges, lake banks & highland meadow
    const focus = rng();
    let x: number;
    let z: number;
    if (focus < 0.34) {
      // Around scenic road shoulders & urban outskirts
      x = -340 + rng() * 680;
      z = -140 + rng() * 620;
    } else if (focus < 0.56) {
      // Danau Verdia & Sungai Timur grassy perimeter
      x = -240 + rng() * 580;
      z = -190 + rng() * 320;
    } else if (focus < 0.78) {
      // Dataran Tinggi Verdia meadow (lush highland village grass)
      x = -170 + rng() * 300;
      z = -460 + rng() * 210;
    } else {
      // General rolling hills across island
      x = (rng() * 2 - 1) * 530;
      z = (rng() * 2 - 1) * 510;
    }

    const h = world.heightAt(x, z);
    const slope = world.slopeAt(x, z);
    if (h < 5.4 || h > 82 || slope > 0.34) continue;
    if (sampleUrbanMask(x, z) > 0.65 || isNearUrbanBlock(world, x, z, 0.8)) continue;
    if (sampleLakeMask(x, z) > 0.02 || sampleRiverMask(x, z) > 0.04) continue;
    if (isPointNearRoad(world.roadIndex, x, z, 2.2)) continue;

    // Clump naturally using noise so grass forms lush patches rather than uniform wallpaper
    if (forestNoise(x * 1.4, z * 1.4) < 0.32 && rng() > 0.25) continue;

    grassList.push({
      x,
      y: h - 0.06,
      z,
      sx: 0.9 + rng() * 1.05,
      sy: 0.75 + rng() * 1.15,
      rot: rng() * Math.PI * 2,
      tint: rng(),
    });
    if (grassList.length >= 3600) break;
  }

  const grassWindUniform = { value: 0 };
  if (grassList.length > 0) {
    const grassGeo = createGrassTuftGeometry();
    const grassMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.16,
      side: THREE.DoubleSide,
    });
    // Single-pass GPU wind sway keeping full PBR lighting, shadows & fog
    grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWindTime = grassWindUniform;
      shader.vertexShader = `uniform float uWindTime;\n` + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `
        #include <begin_vertex>
        float gTip = clamp(position.y, 0.0, 1.0);
        #ifdef USE_INSTANCING
          float gPhase = instanceMatrix[3][0] * 0.07 + instanceMatrix[3][2] * 0.09;
        #else
          float gPhase = 0.0;
        #endif
        transformed.x += sin(uWindTime * 1.7 + gPhase) * 0.16 * gTip * gTip;
        transformed.z += cos(uWindTime * 1.3 + gPhase * 1.2) * 0.11 * gTip * gTip;
        `,
      );
    };

    const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassList.length);
    grassMesh.receiveShadow = true;
    for (let i = 0; i < grassList.length; i++) {
      const g = grassList[i];
      _dummy.position.set(g.x, g.y, g.z);
      _dummy.rotation.set(0, g.rot, 0);
      _dummy.scale.set(g.sx, g.sy, g.sx);
      _dummy.updateMatrix();
      grassMesh.setMatrixAt(i, _dummy.matrix);

      // Rich natural grass variation from warm golden sage to emerald highland meadow
      const isHighland = g.y > 58;
      _color.setHSL(
        (isHighland ? 0.25 : 0.23) + (g.tint - 0.5) * 0.06,
        isHighland ? 0.36 : 0.34,
        (isHighland ? 0.28 : 0.25) + g.tint * 0.12,
        THREE.SRGBColorSpace,
      );
      grassMesh.setColorAt(i, _color);
    }
    grassMesh.instanceColor!.needsUpdate = true;
    grassMesh.computeBoundingSphere();
    scene.add(grassMesh);
    disposables.push(grassGeo, grassMat);
  }

  // =========================================================================
  // 6. STREET LAMPS WITH CLEAN CONCRETE FOUNDATIONS ("CORAN BETON")
  //    & SMOOTH BAND-FREE WARM LIGHT POOLS
  // =========================================================================
  const lamps = collectStreetLampPlacements(world, roadLift);
  const glowTex = createSmoothDitheredGlowTexture(256, [255, 206, 138], 4.2);
  const haloTex = createSmoothDitheredGlowTexture(128, [255, 214, 150], 5.4);
  disposables.push(glowTex, haloTex);

  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff5dc,
    emissive: 0xffc975,
    emissiveIntensity: 0.08,
    roughness: 0.22,
    metalness: 0.1,
  });

  const poolMat = new THREE.MeshBasicMaterial({
    map: glowTex,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });

  const haloMat = new THREE.SpriteMaterial({
    map: haloTex,
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  if (lamps.length > 0) {
    const count = lamps.length;

    // 6a. Deep chamfered concrete foundation plinth ("coran beton") — zero gap on slopes!
    const plinthGeo = new THREE.CylinderGeometry(0.42, 0.52, 1.05, 8);
    plinthGeo.translate(0, -0.24, 0); // top cleanly at +0.285m, bottom buried -0.76m!
    // 6b. Steel anchor flange plate resting flush atop concrete plinth
    const flangeGeo = new THREE.CylinderGeometry(0.28, 0.31, 0.09, 8);
    flangeGeo.translate(0, 0.32, 0);
    // 6c. Heavy lower base collar
    const collarGeo = new THREE.CylinderGeometry(0.16, 0.23, 1.05, 8);
    collarGeo.translate(0, 0.88, 0);
    // 6d. Sleek tapered galvanized steel shaft
    const shaftGeo = new THREE.CylinderGeometry(0.1, 0.15, 6.8, 7);
    shaftGeo.translate(0, 4.78, 0);
    // 6e. Curved cantilever outreach arm extending inward (+X) over road lane
    const armGeo = new THREE.BoxGeometry(2.6, 0.16, 0.16);
    armGeo.translate(1.25, 8.15, 0);
    // 6f. Die-cast luminaire head housing
    const headGeo = new THREE.BoxGeometry(0.95, 0.18, 0.44);
    headGeo.translate(2.55, 8.08, 0);
    // 6g. Warm LED diffuser lens underneath luminaire head
    const bulbGeo = new THREE.PlaneGeometry(0.76, 0.32);
    bulbGeo.rotateX(Math.PI / 2);
    bulbGeo.translate(2.55, 7.98, 0);

    // Band-free smooth road illumination pool quad
    const poolGeo = new THREE.PlaneGeometry(18.5, 18.5);
    poolGeo.rotateX(-Math.PI / 2);

    const concreteBaseMat = new THREE.MeshStandardMaterial({
      color: 0xb7b3a8,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.2,
    });
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x3b424b,
      roughness: 0.46,
      metalness: 0.72,
      envMapIntensity: 0.45,
    });
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x5c6570,
      roughness: 0.48,
      metalness: 0.68,
      envMapIntensity: 0.42,
    });

    const plinths = new THREE.InstancedMesh(plinthGeo, concreteBaseMat, count);
    const flanges = new THREE.InstancedMesh(flangeGeo, steelMat, count);
    const collars = new THREE.InstancedMesh(collarGeo, steelMat, count);
    const shafts = new THREE.InstancedMesh(shaftGeo, poleMat, count);
    const arms = new THREE.InstancedMesh(armGeo, poleMat, count);
    const heads = new THREE.InstancedMesh(headGeo, steelMat, count);
    const bulbs = new THREE.InstancedMesh(bulbGeo, lampBulbMat, count);
    const pools = new THREE.InstancedMesh(poolGeo, poolMat, count);

    shafts.castShadow = !isSoftwareGl;
    plinths.receiveShadow = true;

    const haloGroup = new THREE.Group();
    const _localHead = new THREE.Vector3();

    for (let i = 0; i < count; i++) {
      const lp = lamps[i];
      _dummy.position.set(lp.x, lp.baseY, lp.z);
      _dummy.rotation.set(0, lp.inwardYaw, 0);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();

      plinths.setMatrixAt(i, _dummy.matrix);
      flanges.setMatrixAt(i, _dummy.matrix);
      collars.setMatrixAt(i, _dummy.matrix);
      shafts.setMatrixAt(i, _dummy.matrix);
      arms.setMatrixAt(i, _dummy.matrix);
      heads.setMatrixAt(i, _dummy.matrix);
      bulbs.setMatrixAt(i, _dummy.matrix);

      // Align smooth ground light pool cleanly flush with road slope underneath luminaire
      _normal.set(-lp.slopeX, 1, -lp.slopeZ).normalize();
      _right.set(1, 0, 0).cross(_normal).normalize();
      _tangent.crossVectors(_normal, _right).normalize();
      _matBasis.makeBasis(_tangent, _normal, _right);
      _quat.setFromRotationMatrix(_matBasis);
      _dummy.position.set(lp.poolX, lp.poolY, lp.poolZ);
      _dummy.quaternion.copy(_quat);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      pools.setMatrixAt(i, _dummy.matrix);

      // Soft dithered halo sprite right under LED lens (visible dusk/night, zero banding)
      _localHead.set(2.55, 7.82, 0).applyAxisAngle(_up, lp.inwardYaw);
      const sprite = new THREE.Sprite(haloMat);
      sprite.position.set(lp.x + _localHead.x, lp.baseY + _localHead.y, lp.z + _localHead.z);
      sprite.scale.set(5.6, 5.6, 1);
      haloGroup.add(sprite);
    }

    plinths.computeBoundingSphere();
    flanges.computeBoundingSphere();
    collars.computeBoundingSphere();
    shafts.computeBoundingSphere();
    arms.computeBoundingSphere();
    heads.computeBoundingSphere();
    bulbs.computeBoundingSphere();
    pools.computeBoundingSphere();

    scene.add(plinths, flanges, collars, shafts, arms, heads, bulbs, pools, haloGroup);
    disposables.push(
      plinthGeo, flangeGeo, collarGeo, shaftGeo, armGeo, headGeo, bulbGeo, poolGeo,
      concreteBaseMat, steelMat, poleMat, lampBulbMat, poolMat, haloMat,
    );
  } else {
    disposables.push(lampBulbMat, poolMat, haloMat);
  }

  return {
    update(timeSec: number, lampGlowFactor: number, poolStrength: number) {
      grassWindUniform.value = timeSec;
      lampBulbMat.emissiveIntensity = 0.08 + lampGlowFactor * 3.8;
      haloMat.opacity = clamp(lampGlowFactor * 0.68, 0, 0.72);
      poolMat.opacity = clamp(poolStrength, 0, 0.56);
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
