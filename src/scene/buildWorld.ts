import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clamp } from '../world/math';
import { type RoadSegment } from '../world/roadNetwork';
import {
  HALF_WORLD,
  WATER_LEVEL,
  WORLD_SIZE,
  computeBiomeColor,
  createWorldData,
  type WorldData,
} from '../world/terrain';
import { GEO } from '../world/worldLayout';
import { TIME_PRESETS, createSkyLightingRig, type TimeOfDay } from './lighting';
import { buildWorldProps } from './props';
import { createProceduralTextures } from './textures';

export type { TimeOfDay };
export type CameraMode = 'orbit' | 'fly' | 'walk';
export type CameraPresetId = 'overview' | 'city' | 'lake' | 'mountain' | 'beach' | 'bridge';

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export const CAMERA_PRESETS: CameraPreset[] = [
  {
    id: 'overview',
    label: 'Ringkasan',
    position: [-560, 320, 620],
    target: [0, 18, -30],
  },
  {
    id: 'city',
    label: 'Kota Grid',
    position: [-230, 130, 560],
    target: [-40, 8, 320],
  },
  {
    id: 'lake',
    label: 'Danau',
    position: [-220, 82, 165],
    target: [-10, 4, -45],
  },
  {
    id: 'mountain',
    label: 'Gunung',
    position: [-265, 168, -115],
    target: [-20, 70, -345],
  },
  {
    id: 'beach',
    label: 'Pantai',
    position: [-530, 58, 430],
    target: [-320, 8, 320],
  },
  {
    id: 'bridge',
    label: 'Jembatan',
    position: [520, 68, 175],
    target: [340, 12, 20],
  },
];

export interface HudSnapshot {
  zone: string;
  x: number;
  y: number;
  z: number;
  headingDeg: number;
  groundElevation: number;
  roadLengthKm: number;
  crouched: boolean;
  sprinting: boolean;
  grounded: boolean;
}

export interface WorldController {
  world: WorldData;
  setPreset(id: CameraPresetId): void;
  setTimeOfDay(tod: TimeOfDay): void;
  setCameraMode(mode: CameraMode): void;
  flyToPoint(x: number, z: number): void;
  setMoveInput(x: number, y: number): void;
  setSprint(active: boolean): void;
  setCrouch(active: boolean): void;
  jump(): void;
  dispose(): void;
}

// Reusable math scratch objects (zero GC in animation loop)
const _vForward = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vMove = new THREE.Vector3();
const _vTargetPos = new THREE.Vector3();
const _vTargetLook = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function detectSoftwareWebGL(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2') || probe.getContext('webgl');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param) || '');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

/**
 * Build seamless road ribbon BufferGeometry using EXACT locked spline heights
 * so every road meets its shared RoadNode at 0.000m vertical gap!
 */
function buildRoadRibbonGeometry(
  seg: RoadSegment,
  yLift = 0.26,
): THREE.BufferGeometry {
  const pts = seg.points;
  const count = pts.length;
  const halfW = seg.width * 0.5;
  const positions = new Float32Array(count * 2 * 3);
  const uvs = new Float32Array(count * 2 * 2);
  const indices: number[] = [];

  let accumLen = 0;
  const texTileLen = seg.type === 'highway' ? 28 : 22;

  for (let i = 0; i < count; i++) {
    const p = pts[i];
    if (i > 0) {
      accumLen += Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z);
    }

    // Smooth horizontal tangent
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(count - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;

    // Perpendicular right vector
    const rx = -tz;
    const rz = tx;

    const lx = p.x - rx * halfW;
    const lz = p.z - rz * halfW;
    const rxx = p.x + rx * halfW;
    const rzz = p.z + rz * halfW;

    // EXACT node-locked elevation — never override independently per segment!
    const roadY = p.y + yLift;

    const vBase = i * 2;
    positions[vBase * 3] = lx;
    positions[vBase * 3 + 1] = roadY;
    positions[vBase * 3 + 2] = lz;

    positions[(vBase + 1) * 3] = rxx;
    positions[(vBase + 1) * 3 + 1] = roadY;
    positions[(vBase + 1) * 3 + 2] = rzz;

    const vCoord = accumLen / texTileLen;
    uvs[vBase * 2] = 0;
    uvs[vBase * 2 + 1] = vCoord;
    uvs[(vBase + 1) * 2] = 1;
    uvs[(vBase + 1) * 2 + 1] = vCoord;

    if (i < count - 1) {
      const a = vBase;
      const b = vBase + 1;
      const c = vBase + 2;
      const d = vBase + 3;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Solid sloped earth/concrete shoulder embankments dropping from road edges
 * deep into the terrain below — completely eliminates floating paper-thin roads on hills!
 */
function buildRoadEmbankmentGeometry(
  seg: RoadSegment,
  yLift = 0.24,
  dropDepth = 8.5,
  flareOut = 3.2,
): THREE.BufferGeometry {
  const pts = seg.points;
  const count = pts.length;
  const halfW = seg.width * 0.5;
  // 4 verts per slice: leftBottom, leftTop, rightTop, rightBottom
  const positions = new Float32Array(count * 4 * 3);
  const indices: number[] = [];

  for (let i = 0; i < count; i++) {
    const p = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(count - 1, i + 1)];
    let tx = next.x - prev.x;
    let tz = next.z - prev.z;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;
    const rx = -tz;
    const rz = tx;

    const roadY = p.y + yLift - 0.04;
    const botY = roadY - dropDepth;

    const v = i * 4;
    // Left bottom (flared outward)
    positions[v * 3] = p.x - rx * (halfW + flareOut);
    positions[v * 3 + 1] = botY;
    positions[v * 3 + 2] = p.z - rz * (halfW + flareOut);
    // Left top (flush with road curb)
    positions[(v + 1) * 3] = p.x - rx * (halfW + 0.15);
    positions[(v + 1) * 3 + 1] = roadY;
    positions[(v + 1) * 3 + 2] = p.z - rz * (halfW + 0.15);
    // Right top (flush with road curb)
    positions[(v + 2) * 3] = p.x + rx * (halfW + 0.15);
    positions[(v + 2) * 3 + 1] = roadY;
    positions[(v + 2) * 3 + 2] = p.z + rz * (halfW + 0.15);
    // Right bottom (flared outward)
    positions[(v + 3) * 3] = p.x + rx * (halfW + flareOut);
    positions[(v + 3) * 3 + 1] = botY;
    positions[(v + 3) * 3 + 2] = p.z + rz * (halfW + flareOut);

    if (i < count - 1) {
      const n = v + 4;
      // Left sloped bank
      indices.push(v, v + 1, n, v + 1, n + 1, n);
      // Right sloped bank
      indices.push(v + 2, v + 3, n + 2, v + 3, n + 3, n + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build grounded concrete bridges with piers, lights, and shoreline abutments */
function buildBridgeStructure(
  seg: RoadSegment,
  concreteMat: THREE.MeshStandardMaterial,
  darkConcreteMat: THREE.MeshStandardMaterial,
  lampPoleMat: THREE.MeshStandardMaterial,
  lampBulbMat: THREE.MeshStandardMaterial,
  disposables: THREE.BufferGeometry[],
): THREE.Group {
  const group = new THREE.Group();
  const pts = seg.points;
  const halfW = seg.width * 0.5 + 1.1;
  const deckThickness = 2.0;

  const mastGeo = new THREE.CylinderGeometry(0.14, 0.2, 7.5, 6);
  const armGeo = new THREE.BoxGeometry(2.1, 0.16, 0.18);
  const headGeo = new THREE.BoxGeometry(0.85, 0.18, 0.42);
  disposables.push(mastGeo, armGeo, headGeo);

  // Under-deck girder box segments + raised side parapets
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.1) continue;

    const midX = (a.x + b.x) * 0.5;
    const midY = (a.y + b.y) * 0.5;
    const midZ = (a.z + b.z) * 0.5;

    const yaw = Math.atan2(dx, dz);
    const pitch = -Math.asin(clamp(dy / len, -1, 1));

    const spanGroup = new THREE.Group();
    spanGroup.position.set(midX, midY, midZ);
    spanGroup.rotation.order = 'YXZ';
    spanGroup.rotation.y = yaw;
    spanGroup.rotation.x = pitch;

    // Structural concrete deck underside
    const slabGeo = new THREE.BoxGeometry(halfW * 2, deckThickness, len + 0.6);
    disposables.push(slabGeo);
    const slab = new THREE.Mesh(slabGeo, concreteMat);
    slab.position.y = -deckThickness * 0.5 + 0.1;
    slab.receiveShadow = true;
    slab.castShadow = true;
    spanGroup.add(slab);

    // Side parapet barriers (left & right)
    const railGeo = new THREE.BoxGeometry(0.9, 1.35, len + 0.5);
    disposables.push(railGeo);
    const railL = new THREE.Mesh(railGeo, darkConcreteMat);
    railL.position.set(-halfW + 0.45, 0.72, 0);
    spanGroup.add(railL);

    const railR = new THREE.Mesh(railGeo, darkConcreteMat);
    railR.position.set(halfW - 0.45, 0.72, 0);
    spanGroup.add(railR);

    group.add(spanGroup);

    // Grounded concrete bridge piers extending deeply into riverbed/seabed every 2 spans
    if (i > 0 && i % 2 === 0 && i < pts.length - 1) {
      const pierH = a.y + 18;
      const pierGeo = new THREE.CylinderGeometry(1.65, 2.2, pierH, 10);
      disposables.push(pierGeo);
      const px = -(dz / Math.hypot(dx, dz || 1));
      const pz = dx / Math.hypot(dx, dz || 1);

      for (const side of [-1, 1]) {
        const pier = new THREE.Mesh(pierGeo, darkConcreteMat);
        pier.position.set(
          a.x + px * side * (halfW - 2.6),
          a.y - pierH * 0.5 - 0.8,
          a.z + pz * side * (halfW - 2.6),
        );
        pier.castShadow = true;
        pier.receiveShadow = true;
        group.add(pier);
      }

      // Crossbeam cap tying the twin piers
      const capGeo = new THREE.BoxGeometry(halfW * 2 - 2.0, 1.8, 3.0);
      disposables.push(capGeo);
      const cap = new THREE.Mesh(capGeo, concreteMat);
      cap.position.set(a.x, a.y - 2.2, a.z);
      cap.rotation.y = yaw;
      group.add(cap);

      // Highway bridge streetlights (composite pole + arm + luminaire)
      if (i % 4 === 0) {
        for (const side of [-1, 1]) {
          const pole = new THREE.Group();
          pole.position.set(a.x + px * side * (halfW - 0.4), a.y + 1.2, a.z + pz * side * (halfW - 0.4));
          pole.rotation.y = yaw;

          const mast = new THREE.Mesh(mastGeo, lampPoleMat);
          mast.position.y = 3.75;
          pole.add(mast);

          const arm = new THREE.Mesh(armGeo, lampPoleMat);
          arm.position.set(-side * 1.0, 7.4, 0);
          pole.add(arm);

          const head = new THREE.Mesh(headGeo, lampBulbMat);
          head.position.set(-side * 1.85, 7.25, 0);
          pole.add(head);

          group.add(pole);
        }
      }
    }
  }

  // Solid concrete abutment wing-walls at BOTH bridge endpoints sinking firmly into shoreline
  const endPairs: Array<[number, number]> = [
    [0, 1],
    [pts.length - 1, pts.length - 2],
  ];
  const abH = 16;
  const abutGeo = new THREE.BoxGeometry(halfW * 2 + 1.2, abH, 10.5);
  disposables.push(abutGeo);
  for (const [endIdx, adjIdx] of endPairs) {
    const ep = pts[endIdx];
    const ap = pts[adjIdx];
    const yaw = Math.atan2(ap.x - ep.x, ap.z - ep.z);
    const abut = new THREE.Mesh(abutGeo, darkConcreteMat);
    abut.position.set(ep.x, ep.y - abH * 0.5 + 0.05, ep.z);
    abut.rotation.y = yaw;
    abut.receiveShadow = true;
    abut.castShadow = true;
    group.add(abut);
  }

  return group;
}

/** Bake a compact 1-channel height texture for GPU-accurate shoreline foam & water depth */
function createHeightDataTexture(world: WorldData): THREE.DataTexture {
  const n = world.gridRes + 1;
  const data = new Uint8Array(n * n * 4);
  for (let i = 0; i < n * n; i++) {
    // Encode height range [-28m, +20m] into [0, 255]
    const h = world.heights[i];
    const encoded = Math.round(clamp((h + 28) / 48, 0, 1) * 255);
    data[i * 4] = encoded;
    data[i * 4 + 1] = encoded;
    data[i * 4 + 2] = encoded;
    data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.flipY = false;
  tex.needsUpdate = true;
  return tex;
}

/** Create animated Fresnel + depth-aware + shoreline-foam water shader material */
function createWaterMaterial(heightTex: THREE.DataTexture) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uHeightMap: { value: heightTex },
      uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.5).normalize() },
      uSunColor: { value: new THREE.Color(0xfff4e0) },
      uDeepColor: { value: new THREE.Color(0x073b5c) },
      uShallowColor: { value: new THREE.Color(0x198ca3) },
      uLakeColor: { value: new THREE.Color(0x167872) },
      uSkyColor: { value: new THREE.Color(0xaed1f2) },
      uFogColor: { value: new THREE.Color(0xc8d9ea) },
      uFogDensity: { value: 0.00042 },
      uHalfWorld: { value: HALF_WORLD },
      uWorldSize: { value: WORLD_SIZE },
      uLakeCenter: { value: new THREE.Vector2(GEO.lakeCenter.x, GEO.lakeCenter.z) },
      uLakeRadii: { value: new THREE.Vector2(GEO.lakeRadiusX + 20, GEO.lakeRadiusZ + 20) },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      uniform float uTime;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        // Very gentle ocean swell far from shore
        float swell = sin(worldPos.x * 0.018 + uTime * 0.85) * 0.14
                    + cos(worldPos.z * 0.021 - uTime * 0.72) * 0.12;
        worldPos.y += swell;
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform sampler2D uHeightMap;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uLakeColor;
      uniform vec3 uSkyColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uHalfWorld;
      uniform float uWorldSize;
      uniform vec2 uLakeCenter;
      uniform vec2 uLakeRadii;

      float waveHeight(vec2 p, float t) {
        float w = 0.0;
        w += sin(p.x * 0.085 + p.y * 0.042 + t * 1.15) * 0.35;
        w += sin(p.x * -0.062 + p.y * 0.095 + t * 0.92) * 0.28;
        w += sin(p.x * 0.17 - p.y * 0.14 + t * 1.6) * 0.16;
        w += sin(p.x * 0.31 + p.y * 0.27 - t * 2.1) * 0.08;
        return w;
      }

      void main() {
        vec2 uvMap = (vWorldPos.xz + uHalfWorld) / uWorldSize;
        float terrainH = -28.0;
        if (uvMap.x >= 0.0 && uvMap.x <= 1.0 && uvMap.y >= 0.0 && uvMap.y <= 1.0) {
          float encoded = texture2D(uHeightMap, uvMap).r;
          terrainH = encoded * 48.0 - 28.0;
        }

        float depth = max(0.0, -terrainH);

        // Animated multi-octave water normal via finite differences
        float e = 0.85;
        float hc = waveHeight(vWorldPos.xz, uTime);
        float hx = waveHeight(vWorldPos.xz + vec2(e, 0.0), uTime);
        float hz = waveHeight(vWorldPos.xz + vec2(0.0, e), uTime);
        vec3 N = normalize(vec3((hc - hx) * 0.24, 1.0, (hc - hz) * 0.24));

        vec3 V = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
        fresnel = clamp(fresnel * 0.85 + 0.06, 0.0, 0.92);

        // Lake vs Ocean subtle color shift (emerald-teal inland Danau Verdia)
        vec2 lNorm = (vWorldPos.xz - uLakeCenter) / uLakeRadii;
        float lakeMask = 1.0 - smoothstep(0.6, 1.15, length(lNorm));

        float shallowFactor = 1.0 - smoothstep(0.2, 11.0, depth);
        vec3 oceanCol = mix(uDeepColor, uShallowColor, shallowFactor);
        vec3 baseWater = mix(oceanCol, mix(uLakeColor, uShallowColor * 0.95, shallowFactor * 0.65), lakeMask * 0.85);

        // Sky Fresnel reflection (kept balanced so lakes retain natural teal-blue depth)
        vec3 col = mix(baseWater, uSkyColor, fresnel * 0.46);

        // Crisp sun specular sparkle
        vec3 H = normalize(uSunDir + V);
        float spec = pow(max(dot(N, H), 0.0), 190.0);
        float broadSpec = pow(max(dot(N, H), 0.0), 28.0);
        col += uSunColor * (spec * 1.45 + broadSpec * 0.16);

        // Animated shoreline foam hugging coast, riverbanks, and lake islet
        float foamWave = sin(depth * 3.1 - uTime * 2.1 + hc * 1.6) * 0.5 + 0.5;
        float shoreLine = (1.0 - smoothstep(0.0, 2.2, depth)) * 0.82;
        float surfBand = (1.0 - smoothstep(0.3, 4.4, depth)) * smoothstep(0.65, 0.92, foamWave) * (1.0 - lakeMask * 0.45);
        float foam = clamp(shoreLine + surfBand * 0.52, 0.0, 0.88);
        col = mix(col, vec3(0.92, 0.95, 0.96), foam);

        // Distance exponential fog matching scene.fog
        float dist = length(cameraPosition - vWorldPos);
        float fogFactor = 1.0 - exp(-pow(dist * uFogDensity, 2.0));
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        // Soft edge alpha right on dry sand so water never shows jagged staircase
        float alpha = mix(0.62, 0.96, smoothstep(0.0, 3.2, depth));
        alpha = max(alpha, lakeMask * 0.15 + 0.72 * smoothstep(0.0, 1.6, depth));
        if (terrainH > 0.28) discard;

        gl_FragColor = vec4(col, clamp(max(alpha, fogFactor), 0.0, 1.0));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}



/**
 * Mounts the complete, optimized, GTA-5-inspired San Verdia open world into `container`.
 */
export function mountSanVerdiaWorld(
  container: HTMLElement,
  initialTime: TimeOfDay,
  onHudUpdate: (snapshot: HudSnapshot) => void,
  onReady?: (world: WorldData) => void,
): WorldController {
  const isSoftwareGl = detectSoftwareWebGL();
  const world = createWorldData(224);
  onReady?.(world);

  // Renderer setup (ACES Filmic + software-WebGL guard)
  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = TIME_PRESETS[initialTime].exposure;
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);
  renderer.domElement.setAttribute('data-testid', 'world-canvas');
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();

  // Camera
  const camera = new THREE.PerspectiveCamera(
    52,
    (container.clientWidth || window.innerWidth) / (container.clientHeight || window.innerHeight),
    1.2,
    12000,
  );
  camera.position.set(...CAMERA_PRESETS[0].position);

  // OrbitControls
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...CAMERA_PRESETS[0].target);
  controls.enableDamping = !isSoftwareGl;
  controls.dampingFactor = 0.065;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minDistance = 18;
  controls.maxDistance = 1450;
  controls.update();

  // GTA-5-inspired Rayleigh/Mie sky dome, procedural clouds, night stars, baked outdoor PMREM & sharp shadows
  const lightingRig = createSkyLightingRig(renderer, scene, isSoftwareGl);

  // Procedural PBR textures
  const textures = createProceduralTextures(renderer);

  // =========================================================================
  // 1. UNIFIED REALISTIC TERRAIN MESH (7 Biomes + Micro-Detail PBR)
  // =========================================================================
  const gridRes = world.gridRes;
  const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, gridRes, gridRes);
  terrainGeo.rotateX(-Math.PI / 2);

  const posAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(posAttr.count * 3);

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const h = world.heightAt(x, z);
    posAttr.setY(i, h);
  }
  terrainGeo.computeVertexNormals();

  const normAttr = terrainGeo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const h = posAttr.getY(i);
    const ny = normAttr.getY(i);
    const slope = clamp(1 - ny, 0, 1);
    const nearRoad = world.roadIndex.query(x, z, false);
    const [r, g, b] = computeBiomeColor(x, z, h, slope, nearRoad ? nearRoad.dist : null);
    // CRITICAL: Convert sRGB palette colors to linear space so terrain isn't washed out!
    _color.setRGB(r, g, b, THREE.SRGBColorSpace);
    colors[i * 3] = _color.r;
    colors[i * 3 + 1] = _color.g;
    colors[i * 3 + 2] = _color.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    map: textures.terrainDetail,
    bumpMap: textures.terrainBump,
    bumpScale: 2.25,
    roughnessMap: textures.terrainRoughness,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.22,
  });

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  scene.add(terrainMesh);

  // Seamless circular deep seabed & ocean horizon fading smoothly into fog (zero square corners!)
  const deepFloorGeo = new THREE.CircleGeometry(6800, 64);
  deepFloorGeo.rotateX(-Math.PI / 2);
  const deepFloorMat = new THREE.MeshBasicMaterial({ color: 0x092438 });
  const deepFloor = new THREE.Mesh(deepFloorGeo, deepFloorMat);
  deepFloor.position.y = -27;
  scene.add(deepFloor);

  // =========================================================================
  // 2. ANIMATED FRESNEL OCEAN, RIVER & INLAND LAKE WATER
  // =========================================================================
  const heightTex = createHeightDataTexture(world);
  const waterMat = createWaterMaterial(heightTex);
  const waterGeo = new THREE.CircleGeometry(6600, 72);
  waterGeo.rotateX(-Math.PI / 2);
  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = WATER_LEVEL;
  scene.add(waterMesh);

  // =========================================================================
  // 3. CONNECTED ROAD NETWORK, INTERSECTION PADS & CONCRETE ARCH BRIDGES
  // =========================================================================
  const highwayMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.highwayAlbedo,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.3,
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.84,
    metalness: 0.04,
    envMapIntensity: 0.36,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const streetMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.streetAlbedo,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.28,
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.86,
    metalness: 0.03,
    envMapIntensity: 0.34,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const mountainRoadMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.mountainAlbedo,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.34,
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.9,
    metalness: 0.02,
    envMapIntensity: 0.28,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const intersectionMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.intersectionAlbedo,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.26,
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.85,
    metalness: 0.03,
    envMapIntensity: 0.34,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const crosswalkIntersectionMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.crosswalkIntersectionAlbedo,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.26,
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.85,
    metalness: 0.03,
    envMapIntensity: 0.34,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const mountainIntersectionMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.mountainIntersectionAlbedo,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.3,
    roughnessMap: textures.asphaltRoughness,
    roughness: 0.9,
    metalness: 0.02,
    envMapIntensity: 0.28,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const embankmentMat = new THREE.MeshStandardMaterial({
    color: 0x5c5b49,
    bumpMap: textures.concreteBump,
    bumpScale: 0.35,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.18,
    side: THREE.DoubleSide,
  });

  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0xbcb7ac,
    map: textures.concreteAlbedo,
    bumpMap: textures.concreteBump,
    bumpScale: 0.25,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.18,
  });

  const darkConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x7d7972,
    bumpMap: textures.concreteBump,
    bumpScale: 0.25,
    roughness: 0.94,
    metalness: 0.02,
    envMapIntensity: 0.16,
  });

  const lampPoleMat = new THREE.MeshStandardMaterial({
    color: 0x676f78,
    roughness: 0.45,
    metalness: 0.72,
  });

  const lampBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d1,
    emissive: 0xffd585,
    emissiveIntensity: 0.15,
    roughness: 0.25,
  });

  const roadDisposables: THREE.BufferGeometry[] = [];
  const roadGroup = new THREE.Group();

  // Track exact perpendicular road widths & node degrees for zero-overhang intersection pads!
  const nodeMaxWidth = new Map<string, number>();
  const nodeWidthEW = new Map<string, number>(); // EW road width -> pad Z depth
  const nodeWidthNS = new Map<string, number>(); // NS road width -> pad X width
  const nodeDegree = new Map<string, number>();
  const nodeAllMountain = new Map<string, boolean>();
  for (const seg of world.network.segments) {
    const p0 = seg.points[0];
    const p1 = seg.points[seg.points.length - 1];
    const isMoreEW = Math.abs(p1.x - p0.x) >= Math.abs(p1.z - p0.z);
    const isUrbanSeg = seg.id.startsWith('u_ew_') || seg.id.startsWith('u_ns_');
    for (const id of [seg.from, seg.to]) {
      nodeMaxWidth.set(id, Math.max(nodeMaxWidth.get(id) ?? 0, seg.width));
      if (!id.startsWith('U_') || isUrbanSeg) {
        if (isMoreEW) {
          nodeWidthEW.set(id, Math.max(nodeWidthEW.get(id) ?? 0, seg.width));
        } else {
          nodeWidthNS.set(id, Math.max(nodeWidthNS.get(id) ?? 0, seg.width));
        }
      }
      nodeDegree.set(id, (nodeDegree.get(id) ?? 0) + 1);
      const prevAllMtn = nodeAllMountain.get(id);
      const isMtn = seg.type === 'mountain';
      nodeAllMountain.set(id, prevAllMtn === undefined ? isMtn : prevAllMtn && isMtn);
    }
  }

  // Uniform road elevation lift strictly above terrain ceiling -> ZERO vertical steps & ZERO poking terrain!
  const UNIFORM_ROAD_LIFT = 0.36;

  for (const seg of world.network.segments) {
    const geo = buildRoadRibbonGeometry(seg, UNIFORM_ROAD_LIFT);
    roadDisposables.push(geo);

    const mat =
      seg.type === 'highway' || seg.type === 'bridge'
        ? highwayMat
        : seg.type === 'mountain'
          ? mountainRoadMat
          : streetMat;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    roadGroup.add(mesh);

    if (seg.type === 'bridge') {
      roadGroup.add(
        buildBridgeStructure(
          seg,
          concreteMat,
          darkConcreteMat,
          lampPoleMat,
          lampBulbMat,
          roadDisposables,
        ),
      );
    } else {
      // Solid sloped earth/concrete embankment beneath every land & mountain road!
      const embGeo = buildRoadEmbankmentGeometry(
        seg,
        UNIFORM_ROAD_LIFT,
        seg.type === 'mountain' ? 14.0 : 8.0,
        seg.type === 'mountain' ? 5.2 : 3.2,
      );
      roadDisposables.push(embGeo);
      const embMesh = new THREE.Mesh(embGeo, embankmentMat);
      embMesh.receiveShadow = true;
      roadGroup.add(embMesh);
    }
  }

  // Crisp, road-matched asphalt intersection pads (ZERO overhang, ZERO floating caps on 2-way slopes!)
  const squarePadGeo = new THREE.PlaneGeometry(1, 1);
  squarePadGeo.rotateX(-Math.PI / 2);
  const octPadGeo = new THREE.CircleGeometry(0.49, 10);
  octPadGeo.rotateX(-Math.PI / 2);
  roadDisposables.push(squarePadGeo, octPadGeo);

  for (const node of world.network.nodes) {
    const deg = nodeDegree.get(node.id) ?? 2;
    const isUrbanGrid = node.id.startsWith('U_');
    // Skip redundant horizontal pads on simple 2-way sloped curve transitions (prevents sticking out!)
    if (!isUrbanGrid && deg <= 2) continue;

    const maxW = nodeMaxWidth.get(node.id) ?? 12;
    const isInteriorCrosswalk = isUrbanGrid && deg === 4;
    const isMountainNode = node.id.startsWith('MTN_') || nodeAllMountain.get(node.id) === true;

    const padMat = isInteriorCrosswalk
      ? crosswalkIntersectionMat
      : isMountainNode
        ? mountainIntersectionMat
        : intersectionMat;
    const pad = new THREE.Mesh(isUrbanGrid ? squarePadGeo : octPadGeo, padMat);
    pad.position.set(node.x, node.y + UNIFORM_ROAD_LIFT + 0.02, node.z);
    if (isUrbanGrid) {
      // Exact perpendicular incoming road width -> ZERO sidewalk overhang at corners/T-junctions!
      const wX = nodeWidthNS.get(node.id) ?? maxW;
      const wZ = nodeWidthEW.get(node.id) ?? maxW;
      pad.scale.set(wX, 1, wZ);
    } else {
      pad.scale.set(maxW * 0.96, 1, maxW * 0.96);
    }
    pad.receiveShadow = true;
    roadGroup.add(pad);
  }

  scene.add(roadGroup);

  // =========================================================================
  // 4. CLEAN "POLOSAN" URBAN CITY BLOCK PADS (Ready for future GTA buildings)
  // =========================================================================
  const plotPadMat = new THREE.MeshStandardMaterial({
    color: 0xbcb7ac,
    map: textures.concreteAlbedo,
    bumpMap: textures.concreteBump,
    bumpScale: 0.22,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.16,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const urbanGroup = new THREE.Group();
  for (const blk of world.network.urbanBlocks) {
    const w = blk.maxX - blk.minX;
    const d = blk.maxZ - blk.minZ;
    const cx = (blk.minX + blk.maxX) * 0.5;
    const cz = (blk.minZ + blk.maxZ) * 0.5;
    const blkGeo = new THREE.BoxGeometry(w, 0.38, d);
    roadDisposables.push(blkGeo);
    const pad = new THREE.Mesh(blkGeo, plotPadMat);
    pad.position.set(cx, blk.elevation + 0.06, cz);
    pad.receiveShadow = true;
    urbanGroup.add(pad);
  }
  scene.add(urbanGroup);

  // 5. Realistic Multi-Biome Trees, Swaying Instanced Grass & Street Lamps with Concrete Bases
  const propsRig = buildWorldProps(scene, world, UNIFORM_ROAD_LIFT, isSoftwareGl);

  // =========================================================================
  // TIME OF DAY LIGHTING APPLICATION
  // =========================================================================
  let lampGlowFactor = 0;
  let lampPoolStrength = 0;
  const asphaltMats = [
    highwayMat,
    streetMat,
    mountainRoadMat,
    intersectionMat,
    crosswalkIntersectionMat,
    mountainIntersectionMat,
  ];
  const applyTimeOfDay = (tod: TimeOfDay) => {
    lightingRig.applyTimeOfDay(tod, waterMat, lampBulbMat, asphaltMats);
    lampGlowFactor = tod === 'night' ? 1.0 : tod === 'sunset' ? 0.56 : tod === 'morning' ? 0.04 : 0.0;
    lampPoolStrength = tod === 'night' ? 0.52 : tod === 'sunset' ? 0.28 : 0.0;
    propsRig.update(waterMat.uniforms.uTime.value, lampGlowFactor, lampPoolStrength);
  };
  applyTimeOfDay(initialTime);

  // =========================================================================
  // CAMERA MODES (Orbit / Fly / Ground Walk) & SMOOTH PLAYER PHYSICS
  // =========================================================================
  const STAND_EYE_HEIGHT = 2.35;
  const CROUCH_EYE_HEIGHT = 1.28;
  const GRAVITY = 28.0;
  const JUMP_SPEED = 11.2;

  let cameraMode: CameraMode = 'orbit';
  let transitionActive = false;
  let yaw = 0;
  let pitch = 0;
  let activeLookPointerId: number | null = null;
  let lastPointerX = 0;
  let lastPointerY = 0;
  const keys = new Set<string>();

  // Virtual touch/analog movement state
  let analogX = 0;
  let analogY = 0;
  let sprintToggle = false;
  let crouchToggle = false;
  let jumpQueued = false;

  // Walk physics state
  let walkFootY = world.surfaceAt(-110, 325);
  let walkEyeOffset = STAND_EYE_HEIGHT;
  let velY = 0;
  let grounded = true;
  let bobPhase = 0;

  const cancelTransition = () => {
    transitionActive = false;
  };
  controls.addEventListener('start', cancelTransition);

  const syncAnglesFromCamera = () => {
    camera.getWorldDirection(_vForward);
    yaw = Math.atan2(_vForward.x, _vForward.z);
    pitch = Math.asin(clamp(_vForward.y, -0.95, 0.95));
  };

  const setPreset = (id: CameraPresetId) => {
    const preset = CAMERA_PRESETS.find((p) => p.id === id) ?? CAMERA_PRESETS[0];
    cameraMode = 'orbit';
    controls.enabled = true;
    sprintToggle = false;
    crouchToggle = false;
    _vTargetPos.set(...preset.position);
    _vTargetLook.set(...preset.target);
    transitionActive = true;
  };

  const flyToPoint = (x: number, z: number) => {
    const groundY = Math.max(world.surfaceAt(x, z), WATER_LEVEL + 4);
    cameraMode = 'orbit';
    controls.enabled = true;
    sprintToggle = false;
    crouchToggle = false;
    _vTargetLook.set(x, groundY + 4, z);
    _vTargetPos.set(x - 130, groundY + 125, z + 150);
    transitionActive = true;
  };

  const setMoveInput = (x: number, y: number) => {
    analogX = clamp(x, -1, 1);
    analogY = clamp(y, -1, 1);
  };

  const setSprint = (active: boolean) => {
    sprintToggle = active;
    if (active) crouchToggle = false;
  };

  const setCrouch = (active: boolean) => {
    crouchToggle = active;
    if (active) sprintToggle = false;
  };

  const jump = () => {
    if (cameraMode === 'walk' && grounded) {
      jumpQueued = true;
    }
  };

  const setCameraMode = (mode: CameraMode) => {
    cameraMode = mode;
    transitionActive = false;
    activeLookPointerId = null;
    if (mode === 'orbit') {
      controls.enabled = true;
      camera.getWorldDirection(_vForward);
      controls.target.copy(camera.position).addScaledVector(_vForward, 140);
      controls.update();
    } else if (mode === 'fly') {
      controls.enabled = false;
      syncAnglesFromCamera();
    } else {
      // Ground walk: drop cleanly onto clear Kota Bawah arterial facing Lake & Mount Verdia
      controls.enabled = false;
      const sx = -110;
      const sz = 325;
      walkFootY = world.surfaceAt(sx, sz);
      walkEyeOffset = STAND_EYE_HEIGHT;
      velY = 0;
      grounded = true;
      crouchToggle = false;
      sprintToggle = false;
      bobPhase = 0;
      camera.position.set(sx, walkFootY + walkEyeOffset, sz);
      yaw = Math.PI; // looking north toward lake & mountains
      pitch = -0.02;
      syncHudNow();
    }
  };

  const isTypingTarget = (target: EventTarget | null) =>
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement;

  const onKeyDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target)) return;
    const code = e.code;
    keys.add(code);
    if (cameraMode === 'walk' && code === 'Space') {
      e.preventDefault();
      if (!e.repeat && grounded) jumpQueued = true;
    }
    if (cameraMode === 'walk' && code === 'KeyC' && !e.repeat) {
      crouchToggle = !crouchToggle;
      if (crouchToggle) sprintToggle = false;
    }
    if (
      cameraMode !== 'orbit' &&
      (code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight')
    ) {
      e.preventDefault();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => keys.delete(e.code);
  const onWindowBlur = () => {
    keys.clear();
    analogX = 0;
    analogY = 0;
    activeLookPointerId = null;
  };
  const onVisibilityChange = () => {
    if (document.hidden) onWindowBlur();
  };

  const onPointerDown = (e: PointerEvent) => {
    if (cameraMode === 'orbit') return;
    if (activeLookPointerId !== null) return;
    activeLookPointerId = e.pointerId;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    try {
      renderer.domElement.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors on unsupported synthetic events
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    if (cameraMode === 'orbit' || e.pointerId !== activeLookPointerId) return;
    const dx = e.clientX - lastPointerX;
    const dy = e.clientY - lastPointerY;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    const sens = e.pointerType === 'touch' ? 0.0056 : 0.0044;
    yaw -= dx * sens;
    pitch = clamp(pitch - dy * sens, -1.32, 1.32);
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== activeLookPointerId) return;
    try {
      renderer.domElement.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if already released
    }
    activeLookPointerId = null;
  };

  renderer.domElement.style.touchAction = 'none';
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  document.addEventListener('visibilitychange', onVisibilityChange);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointercancel', onPointerUp);

  // ResizeObserver for crisp full-viewport fit
  const handleResize = () => {
    const w = container.clientWidth || window.innerWidth;
    const h = container.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  };
  const resizeObserver = new ResizeObserver(handleResize);
  resizeObserver.observe(container);

  // WebGL context safety
  const onContextLost = (e: Event) => e.preventDefault();
  renderer.domElement.addEventListener('webglcontextlost', onContextLost);

  // Pre-warm shaders on real GPUs
  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  // =========================================================================
  // ANIMATION LOOP (Software-WebGL safe `afterDraw` pacing!)
  // =========================================================================
  let disposed = false;
  let frameId = 0;
  let lastTime = performance.now();
  let hudTimer = 0;
  const roadLengthKm = world.network.totalLengthMeters / 1000;

  function afterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!gl.fenceSync) {
      frameId = window.setTimeout(cb, 90);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 8);
      } else {
        if (sync) gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 85);
      }
    };
    frameId = window.setTimeout(poll, 8);
  }

  const updateHud = () => {
    camera.getWorldDirection(_vForward);
    const headingRad = Math.atan2(_vForward.x, -_vForward.z);
    const headingDeg = ((THREE.MathUtils.radToDeg(headingRad) % 360) + 360) % 360;
    const focusX = cameraMode === 'orbit' ? controls.target.x : camera.position.x;
    const focusZ = cameraMode === 'orbit' ? controls.target.z : camera.position.z;
    const groundY = world.heightAt(focusX, focusZ);
    const isSprintingNow =
      sprintToggle || keys.has('ShiftLeft') || keys.has('ShiftRight');
    const isCrouchedNow = crouchToggle || keys.has('ControlLeft');
    onHudUpdate({
      zone: world.zoneAt(focusX, focusZ),
      x: Math.round(camera.position.x),
      y: Math.round(camera.position.y),
      z: Math.round(camera.position.z),
      headingDeg: Math.round(headingDeg),
      groundElevation: Math.round(Math.max(groundY, 0)),
      roadLengthKm,
      crouched: cameraMode === 'walk' && isCrouchedNow,
      sprinting: cameraMode === 'walk' && isSprintingNow && !isCrouchedNow,
      grounded,
    });
  };
  const syncHudNow = () => {
    hudTimer = 0;
    updateHud();
  };

  function tick() {
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - lastTime) * 0.001);
    lastTime = now;

    // Gentle animated ocean, drifting procedural sky clouds & snapped sharp sun shadows
    waterMat.uniforms.uTime.value += dt;
    const focusX = cameraMode === 'orbit' ? controls.target.x : camera.position.x;
    const focusZ = cameraMode === 'orbit' ? controls.target.z : camera.position.z;
    lightingRig.update(waterMat.uniforms.uTime.value, focusX, focusZ);
    propsRig.update(waterMat.uniforms.uTime.value, lampGlowFactor, lampPoolStrength);

    if (cameraMode === 'orbit') {
      if (transitionActive) {
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _vTargetPos.x, 4.2, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _vTargetPos.y, 4.2, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _vTargetPos.z, 4.2, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _vTargetLook.x, 4.8, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _vTargetLook.y, 4.8, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _vTargetLook.z, 4.8, dt);

        if (camera.position.distanceTo(_vTargetPos) < 1.2) {
          transitionActive = false;
        }
      }
      // Keyboard + optional analog pan in orbit mode so controls always feel responsive
      const keyFwd =
        (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const keyRight =
        (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      const pFwd = clamp(keyFwd + analogY, -1, 1);
      const pRight = clamp(keyRight + analogX, -1, 1);
      if (Math.abs(pFwd) > 0.02 || Math.abs(pRight) > 0.02) {
        const panSpeed = (sprintToggle || keys.has('ShiftLeft') || keys.has('ShiftRight') ? 280 : 140) * dt;
        transitionActive = false;
        camera.getWorldDirection(_vForward);
        _vForward.y = 0;
        _vForward.normalize();
        _vRight.crossVectors(_vForward, _vUp).normalize();
        _vMove
          .set(0, 0, 0)
          .addScaledVector(_vForward, pFwd * panSpeed)
          .addScaledVector(_vRight, pRight * panSpeed);
        camera.position.add(_vMove);
        controls.target.add(_vMove);
      }
      controls.update();
    } else {
      // Combine keyboard + analog stick smoothly
      const keyFwd =
        (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) -
        (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
      const keySide =
        (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) -
        (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      let fwd = clamp(keyFwd + analogY, -1, 1);
      let side = clamp(keySide + analogX, -1, 1);
      const mag = Math.hypot(fwd, side);
      if (mag > 1) {
        fwd /= mag;
        side /= mag;
      }

      const up = (keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0);
      const isCrouched = crouchToggle || keys.has('ControlLeft');
      const isSprinting = (sprintToggle || keys.has('ShiftLeft') || keys.has('ShiftRight')) && !isCrouched;
      const moveScale = isCrouched ? 0.48 : isSprinting ? 2.15 : 1.0;

      _vForward.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
      _vRight.set(Math.cos(yaw), 0, -Math.sin(yaw));

      if (cameraMode === 'walk') {
        const walkSpeed = 24 * moveScale;
        _vMove
          .set(Math.sin(yaw) * fwd, 0, Math.cos(yaw) * fwd)
          .addScaledVector(_vRight, -side)
          .multiplyScalar(walkSpeed * dt);
        camera.position.add(_vMove);
        camera.position.x = clamp(camera.position.x, -HALF_WORLD + 80, HALF_WORLD - 80);
        camera.position.z = clamp(camera.position.z, -HALF_WORLD + 80, HALF_WORLD - 80);

        const surfY = world.surfaceAt(camera.position.x, camera.position.z);

        // Execute queued jump impulse safely on grounded frames
        if (jumpQueued && grounded) {
          velY = isCrouched ? JUMP_SPEED * 0.85 : JUMP_SPEED;
          grounded = false;
          crouchToggle = false;
        }
        jumpQueued = false;

        if (!grounded || walkFootY > surfY + 0.08) {
          velY -= GRAVITY * dt;
          walkFootY += velY * dt;
          if (walkFootY <= surfY) {
            walkFootY = surfY;
            velY = 0;
            grounded = true;
          }
        } else {
          // Smoothly track hills, ramps, and bridges underfoot
          walkFootY = THREE.MathUtils.damp(walkFootY, surfY, 16, dt);
          velY = 0;
          grounded = true;
        }

        // Smooth crouch eye height + gentle walk/run head-bob
        const targetEye = isCrouched ? CROUCH_EYE_HEIGHT : STAND_EYE_HEIGHT;
        walkEyeOffset = THREE.MathUtils.damp(walkEyeOffset, targetEye, 12, dt);

        let bobOffset = 0;
        if (grounded && mag > 0.12) {
          bobPhase += dt * (isSprinting ? 14 : isCrouched ? 6.5 : 9.5);
          bobOffset = Math.sin(bobPhase) * (isSprinting ? 0.12 : isCrouched ? 0.04 : 0.07) * Math.min(mag, 1);
        }

        camera.position.y = walkFootY + walkEyeOffset + bobOffset;
      } else {
        const flySpeed = 120 * (isSprinting ? 2.2 : 1.0) * dt;
        camera.position.addScaledVector(_vForward, fwd * flySpeed);
        camera.position.addScaledVector(_vRight, -side * flySpeed);
        camera.position.y += up * flySpeed * 0.75;
        const minGround = world.surfaceAt(camera.position.x, camera.position.z) + 3.0;
        camera.position.y = clamp(camera.position.y, minGround, 480);
      }

      _vTargetLook.copy(camera.position).add(_vForward);
      camera.lookAt(_vTargetLook);
    }

    renderer.render(scene, camera);

    hudTimer += dt;
    if (hudTimer >= 0.12) {
      hudTimer = 0;
      updateHud();
    }

    if (isSoftwareGl) {
      afterDraw(tick);
    } else {
      frameId = requestAnimationFrame(tick);
    }
  }

  updateHud();
  tick();

  return {
    world,
    setPreset,
    setTimeOfDay: applyTimeOfDay,
    setCameraMode,
    flyToPoint,
    setMoveInput,
    setSprint,
    setCrouch,
    jump,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      controls.dispose();
      textures.dispose();
      terrainGeo.dispose();
      terrainMat.dispose();
      deepFloorGeo.dispose();
      deepFloorMat.dispose();
      waterGeo.dispose();
      waterMat.dispose();
      lightingRig.dispose();
      heightTex.dispose();
      highwayMat.dispose();
      streetMat.dispose();
      mountainRoadMat.dispose();
      intersectionMat.dispose();
      crosswalkIntersectionMat.dispose();
      mountainIntersectionMat.dispose();
      embankmentMat.dispose();
      concreteMat.dispose();
      darkConcreteMat.dispose();
      plotPadMat.dispose();
      lampPoleMat.dispose();
      lampBulbMat.dispose();
      for (const g of roadDisposables) g.dispose();
      propsRig.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    },
  };
}
