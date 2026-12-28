import * as THREE from 'three';
import {createStylizedVehicleEnvMaps} from '../程序化载具/载具风格化材质.mjs';

/**
 * 丧尸独立写实压暗材质配方表（SCAV-48 · M1）。
 * 与 129 辆载具的 `miniature_sand` 暗装甲强提亮完全解耦：
 * - 取消载具暗部暴拉与泛白背光自发光，恢复晴日强主光（sunIntensity=3.20）下的真实明暗交界线与衣褶/腐肉雕刻感；
 * - 同步导出 `farToneScale / farEnvIntensity` 供远替身同色阶联动，消除近暗远亮断层；
 * - 保留 `legacy` 对照档用于前后对比验收，默认采用 `standard`（写实污浊立体）。
 */
export const DEFAULT_ZOMBIE_MATERIAL_PRESET = 'standard';

export const ZOMBIE_MATERIAL_PRESETS = Object.freeze({
  light: Object.freeze({
    key: 'light',
    label: '轻压暗 · 清透写实',
    darkLiftMode: 0,
    albedoScale: 0.72,
    albedoPow: 1.06,
    albedoLift: 0.0,
    saturation: 0.94,
    tint: Object.freeze([0.98, 0.98, 0.98]),
    metalnessScale: 0.30,
    metalnessMax: 0.10,
    roughnessMin: 0.76,
    roughnessMax: 0.92,
    aoMapIntensity: 1.25,
    normalScale: 1.38,
    envIntensity: 0.26,
    heightGradLow: 0.70,
    heightGradHigh: 0.96,
    shadowFloor: 0.014,
    rimStrength: 0.024,
    rimColor: Object.freeze([0.82, 0.84, 0.86]),
    shadeJitter: 0.09,
    farToneScale: 0.74,
    farEnvIntensity: 0.34,
  }),
  standard: Object.freeze({
    key: 'standard',
    label: '标准写实 · 污浊立体（默认）',
    darkLiftMode: 0,
    albedoScale: 0.65,
    albedoPow: 1.10,
    albedoLift: 0.0,
    saturation: 0.90,
    tint: Object.freeze([0.96, 0.97, 0.99]),
    metalnessScale: 0.26,
    metalnessMax: 0.08,
    roughnessMin: 0.80,
    roughnessMax: 0.94,
    aoMapIntensity: 1.32,
    normalScale: 1.48,
    envIntensity: 0.24,
    heightGradLow: 0.62,
    heightGradHigh: 1.12,
    shadowFloor: 0.012,
    rimStrength: 0.036,
    rimColor: Object.freeze([0.84, 0.87, 0.90]),
    shadeJitter: 0.16,
    farToneScale: 0.66,
    farEnvIntensity: 0.30,
  }),
  heavy: Object.freeze({
    key: 'heavy',
    label: '重度黑潮 · RESTAND 暗影',
    darkLiftMode: 0,
    albedoScale: 0.38,
    albedoPow: 1.26,
    albedoLift: 0.0,
    saturation: 0.74,
    tint: Object.freeze([0.92, 0.94, 0.98]),
    metalnessScale: 0.22,
    metalnessMax: 0.06,
    roughnessMin: 0.85,
    roughnessMax: 0.96,
    aoMapIntensity: 1.55,
    normalScale: 1.55,
    envIntensity: 0.13,
    heightGradLow: 0.46,
    heightGradHigh: 0.86,
    shadowFloor: 0.003,
    rimStrength: 0.022,
    rimColor: Object.freeze([0.72, 0.78, 0.84]),
    shadeJitter: 0.12,
    farToneScale: 0.40,
    farEnvIntensity: 0.16,
  }),
  legacy: Object.freeze({
    key: 'legacy',
    label: '旧版基线 · 载具提亮对照',
    darkLiftMode: 1,
    albedoScale: 1.0,
    albedoPow: 0.72,
    albedoLift: 0.032,
    saturation: 1.22,
    tint: Object.freeze([1.03, 1.01, 0.94]),
    metalnessScale: 0.36,
    metalnessMax: 0.12,
    roughnessMin: 0.66,
    roughnessMax: 0.88,
    aoMapIntensity: 1.0,
    normalScale: 1.28,
    envIntensity: 0.45,
    heightGradLow: 0.86,
    heightGradHigh: 1.04,
    shadowFloor: 0.055,
    rimStrength: 0.12,
    rimColor: Object.freeze([1.0, 0.96, 0.86]),
    shadeJitter: 0.0,
    farToneScale: 1.0,
    farEnvIntensity: 0.78,
  }),
});

export const ZOMBIE_MATERIAL_PRESET_LIST = Object.freeze([
  ZOMBIE_MATERIAL_PRESETS.light,
  ZOMBIE_MATERIAL_PRESETS.standard,
  ZOMBIE_MATERIAL_PRESETS.heavy,
]);

let _activePresetKey = DEFAULT_ZOMBIE_MATERIAL_PRESET;
const _activeMaterialRecords = new Set();
const _presetListeners = new Set();

function resolvePreset(key) {
  return Object.hasOwn(ZOMBIE_MATERIAL_PRESETS, key)
    ? ZOMBIE_MATERIAL_PRESETS[key]
    : ZOMBIE_MATERIAL_PRESETS[DEFAULT_ZOMBIE_MATERIAL_PRESET];
}

const _sharedPresetUniforms = (() => {
  const p = resolvePreset(_activePresetKey);
  return {
    uDarkLiftMode: {value: p.darkLiftMode},
    uAlbedoScale: {value: p.albedoScale},
    uAlbedoPow: {value: p.albedoPow},
    uAlbedoLift: {value: p.albedoLift},
    uSaturation: {value: p.saturation},
    uZombieTint: {value: new THREE.Vector3(...p.tint)},
    uShadowFloor: {value: p.shadowFloor},
    uHeightLow: {value: p.heightGradLow},
    uHeightHigh: {value: p.heightGradHigh},
    uRimStrength: {value: p.rimStrength},
    uRimColor: {value: new THREE.Color(...p.rimColor)},
    uShadeJitter: {value: p.shadeJitter},
    uZombieTime: {value: 0},
  };
})();

export function setZombieShaderTime(timeSec) {
  if (Number.isFinite(timeSec)) _sharedPresetUniforms.uZombieTime.value = timeSec;
}

function applyPresetToMaterialRecord(rec, preset) {
  const {material, origMetal, origRough, normalSignY} = rec;
  material.metalness = Math.min(preset.metalnessMax, origMetal * preset.metalnessScale);
  material.roughness = Math.max(preset.roughnessMin, Math.min(preset.roughnessMax, origRough));
  material.envMapIntensity = preset.envIntensity;
  if (material.aoMap) {
    material.aoMapIntensity = preset.aoMapIntensity;
  }
  if (material.normalMap) {
    material.normalScale.set(preset.normalScale, preset.normalScale * normalSignY);
  }
}

export function getZombieMaterialPreset() {
  return _activePresetKey;
}

export function getZombieMaterialPresetConfig(key = _activePresetKey) {
  return resolvePreset(key);
}

export function subscribeZombieMaterialPreset(listener) {
  if (typeof listener !== 'function') return () => {};
  _presetListeners.add(listener);
  return () => {
    _presetListeners.delete(listener);
  };
}

export function setZombieMaterialPreset(presetKey) {
  const preset = resolvePreset(presetKey);
  _activePresetKey = preset.key;
  _sharedPresetUniforms.uDarkLiftMode.value = preset.darkLiftMode;
  _sharedPresetUniforms.uAlbedoScale.value = preset.albedoScale;
  _sharedPresetUniforms.uAlbedoPow.value = preset.albedoPow;
  _sharedPresetUniforms.uAlbedoLift.value = preset.albedoLift;
  _sharedPresetUniforms.uSaturation.value = preset.saturation;
  _sharedPresetUniforms.uZombieTint.value.set(...preset.tint);
  _sharedPresetUniforms.uShadowFloor.value = preset.shadowFloor;
  _sharedPresetUniforms.uHeightLow.value = preset.heightGradLow;
  _sharedPresetUniforms.uHeightHigh.value = preset.heightGradHigh;
  _sharedPresetUniforms.uRimStrength.value = preset.rimStrength;
  _sharedPresetUniforms.uRimColor.value.setRGB(...preset.rimColor);
  _sharedPresetUniforms.uShadeJitter.value = preset.shadeJitter;
  for (const rec of _activeMaterialRecords) {
    applyPresetToMaterialRecord(rec, preset);
  }
  for (const fn of _presetListeners) {
    try {
      fn(preset.key, preset);
    } catch {
      // 忽略单听者异常，避免中断其他材质联动
    }
  }
  return preset.key;
}

const SKINNING_DECLARATIONS = /* glsl */ `
  uniform highp sampler2D uZombiePose;
  uniform vec2 uZombieBoundsY;
  uniform float uZombieTime;
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  attribute vec3 aPoseRows;
  attribute float aHitFlash;
  attribute float aZombieShade;
  varying float vZombieHitFlash;
  varying float vZombieHeightFrac;
  varying float vZombieShade;
  varying vec3 vZombieLocalPos;

  mat3 zombieRotation(vec4 q) {
    vec3 t = 2.0 * q.xyz;
    float xx = q.x * t.x, yy = q.y * t.y, zz = q.z * t.z;
    float xy = q.x * t.y, xz = q.x * t.z, yz = q.y * t.z;
    float wx = q.w * t.x, wy = q.w * t.y, wz = q.w * t.z;
    return mat3(1.0 - yy - zz, xy + wz, xz - wy,
                xy - wz, 1.0 - xx - zz, yz + wx,
                xz + wy, yz - wx, 1.0 - xx - yy);
  }

  void zombieSamplePosePair(int x, vec3 rows, out vec4 qr, out vec4 qd) {
    int row0 = int(rows.x);
    int row1 = int(rows.y);
    vec4 qr0 = texelFetch(uZombiePose, ivec2(x, row0), 0);
    vec4 qd0 = texelFetch(uZombiePose, ivec2(x + 1, row0), 0);
    vec4 qr1 = texelFetch(uZombiePose, ivec2(x, row1), 0);
    vec4 qd1 = texelFetch(uZombiePose, ivec2(x + 1, row1), 0);
    if (dot(qr0, qr1) < 0.0) {
      qr1 = -qr1;
      qd1 = -qd1;
    }
    qr = mix(qr0, qr1, rows.z);
    qd = mix(qd0, qd1, rows.z);
  }

  void zombieAccumulate(float joint, float weight, inout mat3 rotation, inout vec3 translation) {
    if (weight <= 0.0) return;
    int x = int(joint) * 2;
    vec4 qr;
    vec4 qd;
    zombieSamplePosePair(x, aPoseRows, qr, qd);
    float invLen = 1.0 / max(1e-6, length(qr));
    qr *= invLen;
    qd *= invLen;
    qd -= dot(qr, qd) * qr;
    vec3 t = 2.0 * (qr.w * qd.xyz - qd.w * qr.xyz - cross(qd.xyz, qr.xyz));
    rotation += weight * zombieRotation(qr);
    translation += weight * t;
  }
`;

const SKINNING_DECLARATIONS_BLENDED = /* glsl */ `
  uniform highp sampler2D uZombiePose;
  uniform vec2 uZombieBoundsY;
  uniform float uZombieTime;
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  attribute vec3 aPoseRows;
  attribute vec4 aPrevPoseRows;
  attribute float aHitFlash;
  attribute float aZombieShade;
  varying float vZombieHitFlash;
  varying float vZombieHeightFrac;
  varying float vZombieShade;
  varying vec3 vZombieLocalPos;

  mat3 zombieRotation(vec4 q) {
    vec3 t = 2.0 * q.xyz;
    float xx = q.x * t.x, yy = q.y * t.y, zz = q.z * t.z;
    float xy = q.x * t.y, xz = q.x * t.z, yz = q.y * t.z;
    float wx = q.w * t.x, wy = q.w * t.y, wz = q.w * t.z;
    return mat3(1.0 - yy - zz, xy + wz, xz - wy,
                xy - wz, 1.0 - xx - zz, yz + wx,
                xz + wy, yz - wx, 1.0 - xx - yy);
  }

  void zombieSamplePosePair(int x, vec3 rows, out vec4 qr, out vec4 qd) {
    int row0 = int(rows.x);
    int row1 = int(rows.y);
    vec4 qr0 = texelFetch(uZombiePose, ivec2(x, row0), 0);
    vec4 qd0 = texelFetch(uZombiePose, ivec2(x + 1, row0), 0);
    vec4 qr1 = texelFetch(uZombiePose, ivec2(x, row1), 0);
    vec4 qd1 = texelFetch(uZombiePose, ivec2(x + 1, row1), 0);
    if (dot(qr0, qr1) < 0.0) {
      qr1 = -qr1;
      qd1 = -qd1;
    }
    qr = mix(qr0, qr1, rows.z);
    qd = mix(qd0, qd1, rows.z);
  }

  void zombieAccumulate(float joint, float weight, inout mat3 rotation, inout vec3 translation) {
    if (weight <= 0.0) return;
    int x = int(joint) * 2;
    vec4 qr;
    vec4 qd;
    zombieSamplePosePair(x, aPoseRows, qr, qd);
    float blendW = clamp(aPrevPoseRows.w, 0.0, 1.0);
    if (blendW > 0.001) {
      vec4 pQr;
      vec4 pQd;
      zombieSamplePosePair(x, aPrevPoseRows.xyz, pQr, pQd);
      float invCur = 1.0 / max(1e-6, length(qr));
      qr *= invCur;
      qd *= invCur;
      float invPrev = 1.0 / max(1e-6, length(pQr));
      pQr *= invPrev;
      pQd *= invPrev;
      if (dot(qr, pQr) < 0.0) {
        pQr = -pQr;
        pQd = -pQd;
      }
      qr = mix(qr, pQr, blendW);
      qd = mix(qd, pQd, blendW);
    }
    float invLen = 1.0 / max(1e-6, length(qr));
    qr *= invLen;
    qd *= invLen;
    qd -= dot(qr, qd) * qr;
    vec3 t = 2.0 * (qr.w * qd.xyz - qd.w * qr.xyz - cross(qd.xyz, qr.xyz));
    rotation += weight * zombieRotation(qr);
    translation += weight * t;
  }
`;

const SKINNING_NORMAL = /* glsl */ `
  #include <skinnormal_vertex>
  mat3 zombieSkinRotation = mat3(0.0);
  vec3 zombieSkinTranslation = vec3(0.0);
  zombieAccumulate(skinIndex.x, skinWeight.x, zombieSkinRotation, zombieSkinTranslation);
  zombieAccumulate(skinIndex.y, skinWeight.y, zombieSkinRotation, zombieSkinTranslation);
  zombieAccumulate(skinIndex.z, skinWeight.z, zombieSkinRotation, zombieSkinTranslation);
  zombieAccumulate(skinIndex.w, skinWeight.w, zombieSkinRotation, zombieSkinTranslation);
  objectNormal = zombieSkinRotation * objectNormal;
  #ifdef USE_TANGENT
    objectTangent = zombieSkinRotation * objectTangent;
  #endif
`;

const FRAGMENT_UNIFORMS = /* glsl */ `
  uniform float uDarkLiftMode;
  uniform float uAlbedoScale;
  uniform float uAlbedoPow;
  uniform float uAlbedoLift;
  uniform float uSaturation;
  uniform vec3 uZombieTint;
  uniform float uShadowFloor;
  uniform float uHeightLow;
  uniform float uHeightHigh;
  uniform float uRimStrength;
  uniform vec3 uRimColor;
  uniform float uShadeJitter;
  uniform float uZombieTime;
  varying float vZombieHitFlash;
  varying float vZombieHeightFrac;
  varying float vZombieShade;
  varying vec3 vZombieLocalPos;

  float zomHash3(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }
  float zomNoise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(zomHash3(i), zomHash3(i + vec3(1.0, 0.0, 0.0)), f.x),
          mix(zomHash3(i + vec3(0.0, 1.0, 0.0)), zomHash3(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
      mix(mix(zomHash3(i + vec3(0.0, 0.0, 1.0)), zomHash3(i + vec3(1.0, 0.0, 1.0)), f.x),
          mix(zomHash3(i + vec3(0.0, 1.0, 1.0)), zomHash3(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
      f.z
    );
  }
`;

export function createZombieEnvironment(renderer) {
  const maps = createStylizedVehicleEnvMaps(renderer);
  return {envMap: maps.sandboxEnv, dispose: maps.dispose};
}

export function createZombieMaterial(asset, envMap, {clipBlend = false} = {}) {
  const material = asset.material.clone();
  material.name = 'zombie_surface_stylized';
  material.transparent = asset.material.transparent;
  material.forceSinglePass = true;
  if (envMap !== undefined) {
    material.envMap = envMap || null;
  }
  if (material.map) {
    material.map.anisotropy = 8;
  }
  if (material.normalMap) {
    material.normalMap.anisotropy = 8;
  }

  const origMetal = Number.isFinite(asset.material?.metalness) ? asset.material.metalness : 0.12;
  const origRough = Number.isFinite(asset.material?.roughness) ? asset.material.roughness : 0.84;
  const rawNormalY = asset.material?.normalScale?.y;
  const normalSignY = Number.isFinite(rawNormalY) && rawNormalY < 0 ? -1 : 1;

  let minY = 0;
  let spanY = 1.85;
  if (asset.geometry) {
    if (!asset.geometry.boundingBox) asset.geometry.computeBoundingBox();
    const box = asset.geometry.boundingBox;
    if (box && Number.isFinite(box.min.y) && Number.isFinite(box.max.y)) {
      minY = box.min.y;
      spanY = Math.max(0.25, box.max.y - box.min.y);
    }
  }
  const boundsY = new THREE.Vector2(minY, spanY);

  const rec = {material, origMetal, origRough, normalSignY};
  applyPresetToMaterialRecord(rec, resolvePreset(_activePresetKey));
  _activeMaterialRecords.add(rec);

  const pose = {value: asset.pose};
  const useBlend = Boolean(clipBlend);
  const decls = useBlend ? SKINNING_DECLARATIONS_BLENDED : SKINNING_DECLARATIONS;
  material.customProgramCacheKey = () => `scv-zombie-stylized-pbr-v6/scv-zombie-dq-time-lbs4-${useBlend ? 'v2' : 'v1'}`;
  material.onBeforeCompile = shader => {
    shader.uniforms.uZombiePose = pose;
    shader.uniforms.uZombieBoundsY = {value: boundsY};
    shader.uniforms.uDarkLiftMode = _sharedPresetUniforms.uDarkLiftMode;
    shader.uniforms.uAlbedoScale = _sharedPresetUniforms.uAlbedoScale;
    shader.uniforms.uAlbedoPow = _sharedPresetUniforms.uAlbedoPow;
    shader.uniforms.uAlbedoLift = _sharedPresetUniforms.uAlbedoLift;
    shader.uniforms.uSaturation = _sharedPresetUniforms.uSaturation;
    shader.uniforms.uZombieTint = _sharedPresetUniforms.uZombieTint;
    shader.uniforms.uShadowFloor = _sharedPresetUniforms.uShadowFloor;
    shader.uniforms.uHeightLow = _sharedPresetUniforms.uHeightLow;
    shader.uniforms.uHeightHigh = _sharedPresetUniforms.uHeightHigh;
    shader.uniforms.uRimStrength = _sharedPresetUniforms.uRimStrength;
    shader.uniforms.uRimColor = _sharedPresetUniforms.uRimColor;
    shader.uniforms.uShadeJitter = _sharedPresetUniforms.uShadeJitter;
    shader.uniforms.uZombieTime = _sharedPresetUniforms.uZombieTime;

    shader.vertexShader = decls + shader.vertexShader
      .replace('#include <skinnormal_vertex>', SKINNING_NORMAL)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed = zombieSkinRotation * transformed + zombieSkinTranslation;
        vZombieHeightFrac = clamp((transformed.y - uZombieBoundsY.x) / uZombieBoundsY.y, 0.0, 1.0);
        // SCAV-61：0 DC 顶点级受击弹性震颤（受击瞬间上半身微幅后缩震动，增强 540p 命中手感）
        float zomJolt = smoothstep(0.08, 1.0, clamp(aHitFlash, 0.0, 1.0));
        if (zomJolt > 0.001) {
          float upperW = smoothstep(0.22, 0.95, vZombieHeightFrac);
          float pulse = sin(zomJolt * 12.56637) * zomJolt;
          transformed.z -= upperW * zomJolt * 0.14;
          transformed.x += upperW * pulse * 0.055;
          transformed.y -= upperW * zomJolt * 0.045;
        } else if (aHitFlash < -0.001) {
          float zomBurnV = clamp(-aHitFlash, 0.0, 1.0);
          float zomMeltV = clamp(-aHitFlash - 1.0, 0.0, 1.0);
          // 活体受热轻微高频抽搐；融化阶段自上而下焦化坍缩并向脚底微摊成炭渣
          float twitch = sin(uZombieTime * 22.0 + aZombieShade * 31.0 + vZombieHeightFrac * 5.0) * 0.022 * zomBurnV * (1.0 - zomMeltV);
          transformed.x += twitch * smoothstep(0.30, 0.95, vZombieHeightFrac);
          if (zomMeltV > 0.004) {
            float collapse = smoothstep(0.06, 0.96, zomMeltV);
            float relY = transformed.y - uZombieBoundsY.x;
            transformed.y = uZombieBoundsY.x + relY * mix(1.0, 0.28, collapse);
            float spread = 1.0 + collapse * 0.24 * (1.0 - vZombieHeightFrac * 0.65);
            transformed.x *= spread;
            transformed.z *= spread;
          }
        }
        vZombieHitFlash = aHitFlash;
        vZombieShade = aZombieShade;
        vZombieLocalPos = transformed;
      `);

    shader.fragmentShader = FRAGMENT_UNIFORMS + shader.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 zomLin = max(diffuseColor.rgb, vec3(0.0));
        float zomSrcLum = dot(zomLin, vec3(0.2126, 0.7152, 0.0722));
        if (uDarkLiftMode > 0.5) {
          float zomDarkMask = 1.0 - smoothstep(0.05, 0.38, zomSrcLum);
          float zomEffPow = mix(1.0, uAlbedoPow, zomDarkMask);
          zomLin = pow(max(zomLin, vec3(1e-4)), vec3(zomEffPow)) + vec3(uAlbedoLift) * zomDarkMask;
          zomLin *= mix(vec3(1.0), uZombieTint, 0.5 + 0.5 * zomDarkMask);
        } else {
          zomLin = pow(max(zomLin, vec3(1e-4)), vec3(uAlbedoPow)) * uAlbedoScale;
          zomLin *= uZombieTint;
        }
        float zomLum2 = dot(zomLin, vec3(0.2126, 0.7152, 0.0722));
        zomLin = mix(vec3(zomLum2), zomLin, uSaturation);
        zomLin *= mix(uHeightLow, uHeightHigh, clamp(vZombieHeightFrac, 0.0, 1.0));
        zomLin *= clamp(1.0 + vZombieShade * uShadeJitter, 0.72, 1.24);
        if (vZombieHitFlash < -0.001) {
          float zomBurnAmt = clamp(-vZombieHitFlash, 0.0, 1.0);
          float zomMeltAmt = clamp(-vZombieHitFlash - 1.0, 0.0, 1.0);
          float zomCharMix = clamp(zomBurnAmt * 0.90 + zomMeltAmt * 0.40, 0.0, 0.97);
          zomLin = mix(zomLin, vec3(0.016, 0.013, 0.012), zomCharMix);
        }
        diffuseColor.rgb = clamp(zomLin, 0.0, 0.90);
      `)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        if (vZombieHitFlash < -0.001) {
          float zomRoughChar = clamp(-vZombieHitFlash, 0.0, 1.0);
          roughnessFactor = mix(roughnessFactor, 0.96, zomRoughChar * 0.92);
        }
      `)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        if (vZombieHitFlash < -0.001) {
          float zomMetalChar = clamp(-vZombieHitFlash, 0.0, 1.0);
          metalnessFactor = mix(metalnessFactor, 0.02, zomMetalChar * 0.92);
        }
      `)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        vec3 zomViewDir = normalize(vViewPosition);
        vec3 zomViewNorm = normalize(normal);
        float zomNdotV = clamp(abs(dot(zomViewNorm, zomViewDir)), 0.0, 1.0);
        float zomGrazing = 1.0 - zomNdotV;
        float zomCharDamp = 1.0 - clamp(-vZombieHitFlash, 0.0, 1.0) * 0.92;
        float zomDiffLum = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        float zomShadowMask = (1.0 - smoothstep(0.16, 0.52, zomDiffLum)) * mix(1.15, 0.65, clamp(vZombieHeightFrac, 0.0, 1.0));
        totalEmissiveRadiance += diffuseColor.rgb * (uShadowFloor * zomShadowMask * zomCharDamp);
        float zomRimMask = smoothstep(0.36, 0.78, zomGrazing) * (0.45 + 0.55 * vZombieHeightFrac);
        totalEmissiveRadiance += mix(diffuseColor.rgb, uRimColor, 0.45) * (uRimStrength * zomRimMask * zomCharDamp);
      `)
      .replace('#include <opaque_fragment>', `
        outgoingLight = max(outgoingLight, vec3(0.005));
        if (vZombieHitFlash > 0.001) {
          float zomHf = clamp(vZombieHitFlash, 0.0, 1.0);
          float zomPop = smoothstep(0.58, 1.0, zomHf);
          float zomCrimson = smoothstep(0.02, 0.72, zomHf);
          outgoingLight += vec3(0.58, 0.09, 0.06) * (zomCrimson * 0.62) + vec3(1.12, 0.84, 0.66) * (zomPop * 0.78);
        } else if (vZombieHitFlash < -0.001) {
          float zomBurn = clamp(-vZombieHitFlash, 0.0, 1.0);
          float zomMelt = clamp(-vZombieHitFlash - 1.0, 0.0, 1.0);
          // 双尺度粗犷噪声，确保 540p 俯视角下炭化裂带与 5 阶黑体灼烧边一眼可读
          float zomMacro = zomNoise3(vZombieLocalPos * 2.1 + vec3(vZombieShade * 9.3, -uZombieTime * 0.45, vZombieShade * 5.7));
          float zomFine  = zomNoise3(vZombieLocalPos * 4.8 + vec3(vZombieShade * 4.1, -uZombieTime * 1.45, vZombieShade * 7.9));
          float zomFlick = 0.80 + 0.20 * sin(uZombieTime * 11.5 + vZombieShade * 19.0 + zomFine * 6.0);
          if (zomMelt > 0.004) {
            float dn = zomMacro * 0.62 + zomFine * 0.16 + (1.0 - vZombieHeightFrac) * 0.22;
            float cut = smoothstep(0.14, 0.97, zomMelt);
            if (dn < cut) discard;
            outgoingLight *= mix(0.22, 0.05, zomMelt);
            // 宽幅高反差 5 阶黑体烧蚀前锋（哑光黑炭壳 + 暗红 -> 赤橙 -> 明黄 -> 炽白切割边）
            float edgeT = clamp(1.0 - (dn - cut) / 0.42, 0.0, 1.0) * smoothstep(0.02, 0.14, zomMelt) * (1.0 - smoothstep(0.91, 1.0, zomMelt));
            vec3 bbEdge = mix(vec3(0.65, 0.04, 0.005), vec3(1.12, 0.30, 0.015), smoothstep(0.06, 0.44, edgeT));
            bbEdge = mix(bbEdge, vec3(1.24, 0.80, 0.12), smoothstep(0.44, 0.78, edgeT));
            bbEdge = mix(bbEdge, vec3(1.32, 1.12, 0.68), smoothstep(0.78, 0.96, edgeT));
            float coalCrack = smoothstep(0.42, 0.74, zomMacro * 0.62 + zomFine * 0.38) * (1.0 - zomMelt * 0.48);
            outgoingLight += bbEdge * (edgeT * 2.15 * zomFlick) + vec3(1.12, 0.28, 0.018) * (coalCrack * 1.18 * zomFlick);
          } else {
            float vein = zomMacro * 0.62 + zomFine * 0.38;
            float emberMask = smoothstep(0.34, 0.74, vein) * mix(1.08, 0.74, vZombieHeightFrac);
            float hotCore = smoothstep(0.60, 0.84, vein);
            outgoingLight *= mix(1.0, 0.19, zomBurn);
            vec3 burnCol = mix(vec3(0.86, 0.11, 0.01), vec3(1.20, 0.52, 0.03), hotCore);
            burnCol = mix(burnCol, vec3(1.26, 0.94, 0.30), smoothstep(0.74, 0.92, vein));
            outgoingLight += burnCol * (emberMask * zomBurn * zomFlick * 1.58);
          }
        }
        #include <opaque_fragment>
      `);
  };
  material.needsUpdate = true;

  let disposed = false;
  return {
    material,
    dispose() {
      if (disposed) return;
      disposed = true;
      _activeMaterialRecords.delete(rec);
      material.dispose();
    },
  };
}
