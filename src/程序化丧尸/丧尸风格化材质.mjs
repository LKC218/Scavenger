import {Mesh} from 'three';
import {applyVehicleStyleToObject, createStylizedVehicleEnvMaps} from '../程序化载具/载具风格化材质.mjs';

const SKINNING_DECLARATIONS = /* glsl */ `
  uniform highp sampler2D uZombiePose;
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  attribute vec3 aPoseRows;
  attribute float aHitFlash;
  varying float vZombieHitFlash;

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
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;
  attribute vec3 aPoseRows;
  attribute vec4 aPrevPoseRows;
  attribute float aHitFlash;
  varying float vZombieHitFlash;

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

export function createZombieEnvironment(renderer) {
  const maps = createStylizedVehicleEnvMaps(renderer);
  return {envMap: maps.sandboxEnv, dispose: maps.dispose};
}

export function createZombieMaterial(asset, envMap, {clipBlend = false} = {}) {
  const original = asset.material.clone();
  // 让角色统一走共享 PBR 提亮逻辑，随后还原透明状态及法线 Y 轴方向。
  original.transparent = false;
  original.name = 'zombie_surface';
  const template = new Mesh(asset.geometry, original);
  const style = applyVehicleStyleToObject(template, {
    envMap,
    outlineEnabled: false,
    castShadow: false,
    receiveShadow: false,
  });
  const material = template.material;
  material.transparent = asset.material.transparent;
  if (material.normalMap) material.normalScale.y *= Math.sign(asset.material.normalScale.y);
  material.forceSinglePass = true;
  const styleCompile = material.onBeforeCompile;
  const styleKey = material.customProgramCacheKey();
  const pose = {value: asset.pose};
  const useBlend = Boolean(clipBlend);
  const decls = useBlend ? SKINNING_DECLARATIONS_BLENDED : SKINNING_DECLARATIONS;
  material.customProgramCacheKey = () => `${styleKey}/scv-zombie-dq-time-lbs4-${useBlend ? 'v2' : 'v1'}`;
  material.onBeforeCompile = (shader, renderer) => {
    styleCompile.call(material, shader, renderer);
    shader.uniforms.uZombiePose = pose;
    shader.vertexShader = decls + shader.vertexShader
      .replace('#include <skinnormal_vertex>', SKINNING_NORMAL)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        transformed = zombieSkinRotation * transformed + zombieSkinTranslation;
        vZombieHitFlash = aHitFlash;
      `);
    shader.fragmentShader = `varying float vZombieHitFlash;\n` + shader.fragmentShader
      .replace('#include <opaque_fragment>', `
        outgoingLight = max(outgoingLight, vec3(0.012));
        outgoingLight += vec3(0.65, 0.26, 0.12) * clamp(vZombieHitFlash, 0.0, 1.0);
        #include <opaque_fragment>
      `);
  };
  return {material, dispose: style.dispose};
}
