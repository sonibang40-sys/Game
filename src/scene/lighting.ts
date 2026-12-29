import * as THREE from 'three';

export type TimeOfDay = 'morning' | 'midday' | 'sunset' | 'night';

export interface TimeLightingConfig {
  elevationDeg: number;
  azimuthDeg: number;
  skyTop: number;
  skyMid: number;
  skyHorizon: number;
  skyGlow: number;
  sunColor: number;
  sunDiskColor: number;
  sunIntensity: number;
  sunHaloPower: number;
  sunHaloStrength: number;
  sunDiskStrength: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  rimColor: number;
  rimIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  envIntensity: number;
  cloudTint: number;
  cloudShadow: number;
  cloudDensity: number;
  starStrength: number;
  waterDeep: number;
  waterShallow: number;
  lakeTint: number;
  skyReflect: number;
  lampEmissive: number;
  asphaltEnv: number;
}

/**
 * GTA-5-inspired Los Santos lighting presets.
 * Balanced for ACES Filmic tone mapping with crisp warm-key vs. cool-sky shadow contrast,
 * golden-hour Mie scattering, realistic nighttime moonlight, and lightweight mobile cost.
 */
export const TIME_PRESETS: Record<TimeOfDay, TimeLightingConfig> = {
  morning: {
    elevationDeg: 19,
    azimuthDeg: 64,
    skyTop: 0x20599c,
    skyMid: 0x6ea6dc,
    skyHorizon: 0xd6d9da,
    skyGlow: 0xffd2a0,
    sunColor: 0xffe0b2,
    sunDiskColor: 0xfff7e6,
    sunIntensity: 2.35,
    sunHaloPower: 14,
    sunHaloStrength: 0.42,
    sunDiskStrength: 1.5,
    hemiSky: 0x94c8f5,
    hemiGround: 0x635746,
    hemiIntensity: 0.84,
    rimColor: 0x82b4e6,
    rimIntensity: 0.48,
    fogColor: 0xc2d1db,
    fogDensity: 0.00052,
    exposure: 0.99,
    envIntensity: 0.38,
    cloudTint: 0xfff1dc,
    cloudShadow: 0x8fa8c4,
    cloudDensity: 0.44,
    starStrength: 0.0,
    waterDeep: 0x093554,
    waterShallow: 0x1a879e,
    lakeTint: 0x136f6c,
    skyReflect: 0x9ac4e3,
    lampEmissive: 0.08,
    asphaltEnv: 0.4,
  },
  midday: {
    elevationDeg: 48,
    azimuthDeg: 136,
    skyTop: 0x17519c,
    skyMid: 0x5396d6,
    skyHorizon: 0xb7d2e8,
    skyGlow: 0xfff1d8,
    sunColor: 0xfff6e5,
    sunDiskColor: 0xffffff,
    sunIntensity: 2.55,
    sunHaloPower: 22,
    sunHaloStrength: 0.28,
    sunDiskStrength: 1.35,
    hemiSky: 0x84c1f7,
    hemiGround: 0x645845,
    hemiIntensity: 0.84,
    rimColor: 0x86b9ed,
    rimIntensity: 0.44,
    fogColor: 0xa4c3de,
    fogDensity: 0.00044,
    exposure: 0.96,
    envIntensity: 0.36,
    cloudTint: 0xffffff,
    cloudShadow: 0x8aa8c7,
    cloudDensity: 0.4,
    starStrength: 0.0,
    waterDeep: 0x073252,
    waterShallow: 0x148299,
    lakeTint: 0x106a66,
    skyReflect: 0x7eb4e6,
    lampEmissive: 0.04,
    asphaltEnv: 0.38,
  },
  sunset: {
    elevationDeg: 10.5,
    azimuthDeg: -106,
    skyTop: 0x2a3f78,
    skyMid: 0x9c6d82,
    skyHorizon: 0xe8a474,
    skyGlow: 0xff944a,
    sunColor: 0xffa459,
    sunDiskColor: 0xffe8bd,
    sunIntensity: 2.6,
    sunHaloPower: 8,
    sunHaloStrength: 0.72,
    sunDiskStrength: 1.85,
    hemiSky: 0xc99aa6,
    hemiGround: 0x544237,
    hemiIntensity: 0.92,
    rimColor: 0x7a99d1,
    rimIntensity: 0.56,
    fogColor: 0xd19875,
    fogDensity: 0.00056,
    exposure: 1.08,
    envIntensity: 0.44,
    cloudTint: 0xffcba0,
    cloudShadow: 0x6e566e,
    cloudDensity: 0.52,
    starStrength: 0.05,
    waterDeep: 0x0a2947,
    waterShallow: 0x1f6e82,
    lakeTint: 0x13535f,
    skyReflect: 0xc4a4ad,
    lampEmissive: 1.55,
    asphaltEnv: 0.46,
  },
  night: {
    elevationDeg: 28,
    azimuthDeg: -42,
    skyTop: 0x050b18,
    skyMid: 0x11223d,
    skyHorizon: 0x213654,
    skyGlow: 0x567aa8,
    sunColor: 0xaacbf7,
    sunDiskColor: 0xe6effc,
    sunIntensity: 1.12,
    sunHaloPower: 26,
    sunHaloStrength: 0.28,
    sunDiskStrength: 0.95,
    hemiSky: 0x314e78,
    hemiGround: 0x1d232e,
    hemiIntensity: 0.86,
    rimColor: 0x466694,
    rimIntensity: 0.46,
    fogColor: 0x172740,
    fogDensity: 0.00062,
    exposure: 1.12,
    envIntensity: 0.36,
    cloudTint: 0x4a6285,
    cloudShadow: 0x172438,
    cloudDensity: 0.26,
    starStrength: 0.95,
    waterDeep: 0x051629,
    waterShallow: 0x103a4f,
    lakeTint: 0x0d333b,
    skyReflect: 0x2e4c75,
    lampEmissive: 3.3,
    asphaltEnv: 0.38,
  },
};

const SKY_VERTEX_SHADER = `
  varying vec3 vWorldDir;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldDir = normalize(position);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

function createSkyFragmentShader(includeToneMapping: boolean): string {
  return `
    varying vec3 vWorldDir;
    uniform float uTime;
    uniform vec3 uTopColor;
    uniform vec3 uMidColor;
    uniform vec3 uHorizonColor;
    uniform vec3 uGlowColor;
    uniform vec3 uSunDir;
    uniform vec3 uSunDiskColor;
    uniform float uHaloPower;
    uniform float uHaloStrength;
    uniform float uDiskStrength;
    uniform vec3 uCloudTint;
    uniform vec3 uCloudShadow;
    uniform float uCloudDensity;
    uniform float uStarStrength;

    // Fast allocation-free 2D hash & smooth value noise for wispy sky clouds & stars
    float hash21(vec2 p) {
      p = fract(p * vec2(123.34, 456.21));
      p += dot(p, p + 45.32);
      return fract(p.x * p.y);
    }

    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
    }

    float fbmCloud(vec2 p) {
      float v = 0.0;
      float amp = 0.52;
      for (int i = 0; i < 4; i++) {
        v += amp * vnoise(p);
        p = p * 2.04 + vec2(13.7, 7.1);
        amp *= 0.48;
      }
      return v;
    }

    void main() {
      vec3 dir = normalize(vWorldDir);
      float h = clamp(dir.y, 0.0, 1.0);
      vec3 sunDir = normalize(uSunDir);
      float sunDot = max(dot(dir, sunDir), 0.0);

      // Rayleigh zenith -> mid -> atmospheric horizon curve
      vec3 col = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.25, h));
      col = mix(col, uTopColor, smoothstep(0.18, 0.85, h));

      // Ground hemisphere subtle bounce for PMREM bottom reflections
      float groundFade = smoothstep(-0.02, -0.35, dir.y);
      col = mix(col, uHorizonColor * 0.42, groundFade);

      // Mie forward-scatter horizon glow toward sun azimuth (classic Los Santos haze)
      float horizonBand = exp(-abs(dir.y) * 5.2);
      float sunAzGlow = pow(sunDot, 3.0) * horizonBand * 0.48;
      col = mix(col, uGlowColor, clamp(sunAzGlow, 0.0, 0.65));

      // Solar aureole & crisp sun/moon disk
      float halo = pow(sunDot, uHaloPower) * uHaloStrength;
      float disk = pow(sunDot, 520.0) * uDiskStrength;
      col += uGlowColor * halo + uSunDiskColor * disk;

      // Single-pass procedural drifting cirrus/cumulus sky clouds with sunlit rims
      if (dir.y > 0.025 && uCloudDensity > 0.01) {
        vec2 cUv = dir.xz / (dir.y + 0.17) * 1.42;
        cUv += vec2(uTime * 0.0085, uTime * 0.0032);
        float cBase = fbmCloud(cUv);
        float cDetail = fbmCloud(cUv * 2.15 + vec2(4.2, -2.7));
        float cloudShape = smoothstep(0.49, 0.80, cBase * 0.78 + cDetail * 0.28);
        float horizonFade = smoothstep(0.03, 0.22, dir.y) * (1.0 - smoothstep(0.88, 1.0, dir.y) * 0.25);
        float alpha = cloudShape * horizonFade * uCloudDensity;

        // Forward-lit silver/golden lining when cloud sits near sun
        float lit = smoothstep(0.35, 0.85, cDetail + pow(sunDot, 5.0) * 0.55);
        vec3 cloudCol = mix(uCloudShadow, uCloudTint, lit);
        cloudCol += uGlowColor * pow(sunDot, 8.0) * (1.0 - cloudShape * 0.45) * 0.35;
        col = mix(col, cloudCol, clamp(alpha, 0.0, 0.88));
      }

      // Crisp night starfield (zero texture cost)
      if (uStarStrength > 0.02 && dir.y > 0.08) {
        vec2 sUv = floor((dir.xz / (dir.y + 0.28)) * 220.0);
        float starRnd = hash21(sUv);
        float star = smoothstep(0.9945, 0.9998, starRnd) * smoothstep(0.08, 0.35, dir.y);
        float twinkle = 0.78 + 0.22 * sin(uTime * 1.6 + starRnd * 60.0);
        col += vec3(0.82, 0.90, 1.0) * star * twinkle * uStarStrength * 1.6;
      }

      gl_FragColor = vec4(col, 1.0);
      ${includeToneMapping ? '#include <tonemapping_fragment>\n#include <colorspace_fragment>' : ''}
    }
  `;
}

export interface SkyLightingRig {
  skyDome: THREE.Mesh;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  rimLight: THREE.DirectionalLight;
  applyTimeOfDay(tod: TimeOfDay, waterMat: THREE.ShaderMaterial, lampBulbMat: THREE.MeshStandardMaterial, asphaltMats: THREE.MeshStandardMaterial[]): TimeLightingConfig;
  update(timeSec: number, focusX: number, focusZ: number): void;
  dispose(): void;
}

/**
 * Creates a lightweight, zero-404, GTA-5-caliber outdoor atmospheric lighting rig
 * with dynamic Rayleigh/Mie sky dome, procedural drifting clouds, night stars,
 * baked sky PMREM environment reflections per time-of-day, and camera-tracked sharp sun shadows.
 */
export function createSkyLightingRig(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  isSoftwareGl: boolean,
): SkyLightingRig {
  const skyGeo = new THREE.SphereGeometry(9500, 36, 22);
  const makeUniforms = () => ({
    uTime: { value: 0 },
    uTopColor: { value: new THREE.Color(TIME_PRESETS.midday.skyTop) },
    uMidColor: { value: new THREE.Color(TIME_PRESETS.midday.skyMid) },
    uHorizonColor: { value: new THREE.Color(TIME_PRESETS.midday.skyHorizon) },
    uGlowColor: { value: new THREE.Color(TIME_PRESETS.midday.skyGlow) },
    uSunDir: { value: new THREE.Vector3(0.5, 0.6, 0.5).normalize() },
    uSunDiskColor: { value: new THREE.Color(TIME_PRESETS.midday.sunDiskColor) },
    uHaloPower: { value: TIME_PRESETS.midday.sunHaloPower },
    uHaloStrength: { value: TIME_PRESETS.midday.sunHaloStrength },
    uDiskStrength: { value: TIME_PRESETS.midday.sunDiskStrength },
    uCloudTint: { value: new THREE.Color(TIME_PRESETS.midday.cloudTint) },
    uCloudShadow: { value: new THREE.Color(TIME_PRESETS.midday.cloudShadow) },
    uCloudDensity: { value: TIME_PRESETS.midday.cloudDensity },
    uStarStrength: { value: TIME_PRESETS.midday.starStrength },
  });

  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: makeUniforms(),
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: createSkyFragmentShader(true),
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyDome);

  // Separate linear-output mini sky sphere for crisp outdoor PMREM environment baking (zero double-gamma!)
  const envScene = new THREE.Scene();
  const envSphereGeo = new THREE.SphereGeometry(40, 24, 14);
  const envSphereMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: makeUniforms(),
    vertexShader: SKY_VERTEX_SHADER,
    fragmentShader: createSkyFragmentShader(false),
  });
  const envSphere = new THREE.Mesh(envSphereGeo, envSphereMat);
  envScene.add(envSphere);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envCache = new Map<TimeOfDay, THREE.WebGLRenderTarget>();

  const fog = new THREE.FogExp2(TIME_PRESETS.midday.fogColor, TIME_PRESETS.midday.fogDensity);
  scene.fog = fog;
  scene.background = new THREE.Color(TIME_PRESETS.midday.fogColor);

  // 3-light outdoor rig: 1 shadow-casting Key Sun + 1 Sky/Ground Hemisphere + 1 opposite Sky Rim bounce
  const sunLight = new THREE.DirectionalLight(0xfff6e5, 2.55);
  sunLight.castShadow = !isSoftwareGl;
  const shadowHalfExtent = 340;
  if (!isSoftwareGl) {
    sunLight.shadow.mapSize.set(2048, 2048);
    sunLight.shadow.camera.left = -shadowHalfExtent;
    sunLight.shadow.camera.right = shadowHalfExtent;
    sunLight.shadow.camera.top = shadowHalfExtent;
    sunLight.shadow.camera.bottom = -shadowHalfExtent;
    sunLight.shadow.camera.near = 60;
    sunLight.shadow.camera.far = 1800;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.045;
  }
  scene.add(sunLight);
  scene.add(sunLight.target);

  const hemiLight = new THREE.HemisphereLight(0x7bbbf5, 0x594e3c, 0.74);
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0x81b3e8, 0.38);
  scene.add(rimLight);

  const sunVec = new THREE.Vector3();
  const _rimVec = new THREE.Vector3();

  const syncUniforms = (uniforms: ReturnType<typeof makeUniforms>, cfg: TimeLightingConfig) => {
    uniforms.uTopColor.value.setHex(cfg.skyTop);
    uniforms.uMidColor.value.setHex(cfg.skyMid);
    uniforms.uHorizonColor.value.setHex(cfg.skyHorizon);
    uniforms.uGlowColor.value.setHex(cfg.skyGlow);
    uniforms.uSunDir.value.copy(sunVec);
    uniforms.uSunDiskColor.value.setHex(cfg.sunDiskColor);
    uniforms.uHaloPower.value = cfg.sunHaloPower;
    uniforms.uHaloStrength.value = cfg.sunHaloStrength;
    uniforms.uDiskStrength.value = cfg.sunDiskStrength;
    uniforms.uCloudTint.value.setHex(cfg.cloudTint);
    uniforms.uCloudShadow.value.setHex(cfg.cloudShadow);
    uniforms.uCloudDensity.value = cfg.cloudDensity;
    uniforms.uStarStrength.value = cfg.starStrength;
  };

  let lastShadowSnapX = Number.NaN;
  let lastShadowSnapZ = Number.NaN;
  const updateSunAnchor = (focusX: number, focusZ: number) => {
    // Snap shadow camera center to 16m grid increments to eliminate shadow-edge swimming!
    const snapX = Math.round(focusX / 16) * 16;
    const snapZ = Math.round(focusZ / 16) * 16;
    if (snapX === lastShadowSnapX && snapZ === lastShadowSnapZ) return;
    lastShadowSnapX = snapX;
    lastShadowSnapZ = snapZ;
    sunLight.target.position.set(snapX, 0, snapZ);
    sunLight.position.set(
      snapX + sunVec.x * 780,
      sunVec.y * 780,
      snapZ + sunVec.z * 780,
    );
  };

  const applyTimeOfDay = (
    tod: TimeOfDay,
    waterMat: THREE.ShaderMaterial,
    lampBulbMat: THREE.MeshStandardMaterial,
    asphaltMats: THREE.MeshStandardMaterial[],
  ): TimeLightingConfig => {
    const cfg = TIME_PRESETS[tod];
    const phi = THREE.MathUtils.degToRad(90 - cfg.elevationDeg);
    const theta = THREE.MathUtils.degToRad(cfg.azimuthDeg);
    sunVec.setFromSphericalCoords(1, phi, theta).normalize();

    syncUniforms(skyMat.uniforms as ReturnType<typeof makeUniforms>, cfg);
    syncUniforms(envSphereMat.uniforms as ReturnType<typeof makeUniforms>, cfg);

    // Cache one crisp outdoor PMREM reflection texture per time-of-day (instant switching!)
    let envTarget = envCache.get(tod);
    if (!envTarget) {
      envTarget = pmrem.fromScene(envScene, 0.035);
      envCache.set(tod, envTarget);
    }
    scene.environment = envTarget.texture;
    scene.environmentIntensity = cfg.envIntensity;

    sunLight.color.setHex(cfg.sunColor);
    sunLight.intensity = cfg.sunIntensity;
    lastShadowSnapX = Number.NaN;
    updateSunAnchor(0, 0);

    hemiLight.color.setHex(cfg.hemiSky);
    hemiLight.groundColor.setHex(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    // Position opposite sky-fill rim light so shadowed mountain slopes stay readable & sculpted
    _rimVec.set(-sunVec.x, Math.max(0.28, sunVec.y * 0.65), -sunVec.z).normalize();
    rimLight.position.copy(_rimVec).multiplyScalar(650);
    rimLight.color.setHex(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;

    fog.color.setHex(cfg.fogColor);
    fog.density = cfg.fogDensity;
    (scene.background as THREE.Color).setHex(cfg.fogColor);
    renderer.toneMappingExposure = cfg.exposure;

    waterMat.uniforms.uSunDir.value.copy(sunVec);
    waterMat.uniforms.uSunColor.value.setHex(cfg.sunColor);
    waterMat.uniforms.uDeepColor.value.setHex(cfg.waterDeep);
    waterMat.uniforms.uShallowColor.value.setHex(cfg.waterShallow);
    waterMat.uniforms.uLakeColor.value.setHex(cfg.lakeTint);
    waterMat.uniforms.uSkyColor.value.setHex(cfg.skyReflect);
    waterMat.uniforms.uFogColor.value.setHex(cfg.fogColor);
    waterMat.uniforms.uFogDensity.value = cfg.fogDensity;

    lampBulbMat.emissiveIntensity = cfg.lampEmissive;
    for (const mat of asphaltMats) {
      mat.envMapIntensity = cfg.asphaltEnv;
    }

    return cfg;
  };

  return {
    skyDome,
    sunLight,
    hemiLight,
    rimLight,
    applyTimeOfDay,
    update(timeSec: number, focusX: number, focusZ: number) {
      skyMat.uniforms.uTime.value = timeSec;
      updateSunAnchor(focusX, focusZ);
    },
    dispose() {
      skyGeo.dispose();
      skyMat.dispose();
      envSphereGeo.dispose();
      envSphereMat.dispose();
      for (const rt of envCache.values()) rt.dispose();
      envCache.clear();
      pmrem.dispose();
    },
  };
}
