/**
 * Scavenger `/dev/airdrop-lab` 真实 Airbase 9km 地图底座装配器（SCAV-115）：
 *
 * - 纯规则层（`AIRDROP_LAB_TEST_SITES`、`DEFAULT_AIRBASE_BOUNDS`、`computeLabBoundsForDropPoint`）
 *   零 Three.js / DOM 依赖，可直接被 Node ESM 规则单测导入验证；
 * - 浏览器渲染层动态导入并 100% 复用 `/b4/` 真实 Airbase 9km 地形（2m SCVH + 12 层 SCVS）、
 *   `道面与标线.glb`、`水面.glb`、`ThreeTierFoliageSystem`、`ModularBuildingSystem` 与 `Outskirts`；
 * - 提供正交相机专用晴日天空渐变球（`createA1GradientSkyDome`，不写深度以自动豁免 `TacticalDioramaGradePass`）
 *   与同源 `TiltShiftDofPass`（按需懒分配 RT，默认 `'off'` 零额外显存）。
 */

import { RENDER_STYLE_BASELINE } from './渲染基线.mjs';

export const DEFAULT_AIRBASE_BOUNDS = Object.freeze({
  minX: -4425,
  maxX: 4575,
  minZ: -4150,
  maxZ: 4850,
  minH: -40,
  maxH: 120,
});

export const AIRDROP_LAB_TEST_SITES = Object.freeze({
  apron_hangar: Object.freeze({
    id: 'apron_hangar',
    label: '中央停机坪 · 机库群',
    x: -100,
    z: 40,
    defaultYaw: 1.57,
    desc: '开阔混凝土停机坪，机库与补给堆环绕无近树遮挡，适合全旋翼吊运与 MH-47G 快卸',
  }),
  main_runway: Object.freeze({
    id: 'main_runway',
    label: '主跑道 · 开阔跑道段',
    x: 140,
    z: 38,
    defaultYaw: 1.57,
    desc: '东西向宽阔混凝土主跑道中轴段，专审 C-130 LAPES 贴地拉投、双机反向折返与 5 机齐飞',
  }),
  urban_plaza: Object.freeze({
    id: 'urban_plaza',
    label: '北侧城区广场 · 高层街区',
    x: -400,
    z: -820,
    defaultYaw: 1.25,
    desc: '周边 23 座高层板楼与城区建筑环绕的硬化广场（含 34m 住宅楼），校验城建尺度与低空悬停',
  }),
  forest_slope: Object.freeze({
    id: 'forest_slope',
    label: '西南林缘缓坡 · 11°山地',
    x: -727,
    z: 1467,
    defaultYaw: 1.20,
    desc: '约 18.6m 海拔与 10.9° 真实林缘缓坡，校验非平地贴地净空与下洗尘环表现',
  }),
});

export const AIRDROP_LAB_SITE_ORDER = Object.freeze([
  'apron_hangar',
  'main_runway',
  'urban_plaza',
  'forest_slope',
]);

/**
 * 基于当前落点坐标与出生边界半径计算合法的进出界 Box（纯函数）。
 * - `spawnRangeM >= 4500` 时直接返回完整 9km `mapBounds`；
 * - 否则以 `(dropX, dropZ)` 为中心截取 `±spawnRangeM` 并钳位至 `mapBounds` 内部（每轴保证至少 360m 跨度）。
 */
export function computeLabBoundsForDropPoint(dropX, dropZ, spawnRangeM = 350, mapBounds = DEFAULT_AIRBASE_BOUNDS) {
  const b = mapBounds || DEFAULT_AIRBASE_BOUNDS;
  const minX = Number.isFinite(b.minX) ? b.minX : DEFAULT_AIRBASE_BOUNDS.minX;
  const maxX = Number.isFinite(b.maxX) ? b.maxX : DEFAULT_AIRBASE_BOUNDS.maxX;
  const minZ = Number.isFinite(b.minZ) ? b.minZ : DEFAULT_AIRBASE_BOUNDS.minZ;
  const maxZ = Number.isFinite(b.maxZ) ? b.maxZ : DEFAULT_AIRBASE_BOUNDS.maxZ;
  const minH = Number.isFinite(b.minH) ? b.minH : DEFAULT_AIRBASE_BOUNDS.minH;
  const maxH = Number.isFinite(b.maxH) ? b.maxH : DEFAULT_AIRBASE_BOUNDS.maxH;

  const rangeNum = Number(spawnRangeM);
  if (Number.isFinite(rangeNum) && rangeNum >= 4500) {
    return { minX, maxX, minZ, maxZ, minH, maxH };
  }

  const half = Math.max(180, Math.min(4500, Number.isFinite(rangeNum) ? rangeNum : 350));
  const cx = Math.max(minX + 180, Math.min(maxX - 180, Number.isFinite(Number(dropX)) ? Number(dropX) : 0));
  const cz = Math.max(minZ + 180, Math.min(maxZ - 180, Number.isFinite(Number(dropZ)) ? Number(dropZ) : 85));

  const outMinX = Math.max(minX, Math.min(maxX - 360, cx - half));
  const outMaxX = Math.min(maxX, Math.max(outMinX + 360, cx + half));
  const outMinZ = Math.max(minZ, Math.min(maxZ - 360, cz - half));
  const outMaxZ = Math.min(maxZ, Math.max(outMinZ + 360, cz + half));

  return {
    minX: outMinX,
    maxX: outMaxX,
    minZ: outMinZ,
    maxZ: outMaxZ,
    minH,
    maxH,
  };
}

/**
 * 与主战场同源的 IEEE-754 有限值净化 GLSL 片段（防止 Bloom / DoF 放大单像素 NaN/Inf）。
 */
export const SCV_HDR_SANITIZE_GLSL = /* glsl */ `
  float scvSanitizeChannel(float v, float fallback, float maxVal) {
  #if __VERSION__ >= 300
    if ((floatBitsToUint(v) & 0x7f800000u) == 0x7f800000u) return fallback;
  #endif
    return clamp(v, 0.0, maxVal);
  }
  vec3 scvSanitizeHdr3(vec3 c) {
    return vec3(
      scvSanitizeChannel(c.r, 0.0, 64.0),
      scvSanitizeChannel(c.g, 0.0, 64.0),
      scvSanitizeChannel(c.b, 0.0, 64.0)
    );
  }
  vec4 scvSanitizeHdr4(vec4 c) {
    return vec4(scvSanitizeHdr3(c.rgb), scvSanitizeChannel(c.a, 1.0, 1.0));
  }
`;

/**
 * 幂等注入 Three.js `normal_fragment_begin` 防零长度法线 NaN 补丁（与 `预览入口.html` 同源）。
 */
export function patchThreeZeroNormalGuard(THREE) {
  if (THREE?.ShaderChunk?.normal_fragment_begin && !THREE.ShaderChunk.normal_fragment_begin.includes('scvSafeNLenSq')) {
    THREE.ShaderChunk.normal_fragment_begin = THREE.ShaderChunk.normal_fragment_begin
      .replace(
        'vec3 normal = normalize( cross( fdx, fdy ) );',
        'vec3 scvFlatCross = cross( fdx, fdy );\n\tfloat scvFlatLenSq = dot( scvFlatCross, scvFlatCross );\n\tvec3 normal = scvFlatLenSq > 1e-10 ? scvFlatCross * inversesqrt( scvFlatLenSq ) : vec3( 0.0, 0.0, 1.0 );',
      )
      .replace(
        'vec3 normal = normalize( vNormal );',
        'float scvSafeNLenSq = dot( vNormal, vNormal );\n\tvec3 normal = scvSafeNLenSq > 1e-10 ? vNormal * inversesqrt( scvSafeNLenSq ) : vec3( 0.0, 0.0, 1.0 );',
      );
  }
}

/**
 * 为 `道面与标线.glb` 注入防 Z-fighting 偏移与 9km 作战区硬裁剪。
 */
export function applyRoadClipMaterialPatch(m) {
  if (!m) return;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -2;
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = 'varying vec3 vRoadClipWPos;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvRoadClipWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
    );
    shader.fragmentShader = 'varying vec3 vRoadClipWPos;\n' + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>',
      '#include <clipping_planes_fragment>\nif (vRoadClipWPos.x < -4425.0 || vRoadClipWPos.x > 4575.0 || vRoadClipWPos.z < -4150.0 || vRoadClipWPos.z > 4850.0) discard;',
    );
  };
  m.customProgramCacheKey = () => 'scavenger-road-clip-9km-v1';
}

/**
 * 创建正交相机专用的 A1 晴日天空渐变穹顶：
 * - 使用屏幕 NDC 纵坐标与相机俯仰角正弦合成天顶→地平线渐变，避免正交近景下全屏只采样单色；
 * - 强制 `depthTest: false, depthWrite: false, renderOrder: -1000`，确保深度保持 `1.0` 从而自动豁免 `TacticalDioramaGradePass` 后处理轮廓与 AO。
 */
export function createA1GradientSkyDome({ THREE } = {}) {
  if (!THREE) throw new Error('createA1GradientSkyDome 需要传入 THREE');
  const geo = new THREE.SphereGeometry(2800, 28, 16);
  const mat = new THREE.ShaderMaterial({
    name: 'AirdropLabA1SkyDome',
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTop: { value: new THREE.Color(0x6e9bc8) },
      uMid: { value: new THREE.Color(0xb4cadb) },
      uBot: { value: new THREE.Color(0xd6d3c8) },
      uCamTiltSin: { value: 0.34 },
    },
    vertexShader: /* glsl */ `
      varying float vScreenY;
      varying float vWorldDirY;
      void main() {
        vec4 clipPos = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        vScreenY = clipPos.y / max(0.0001, clipPos.w);
        vWorldDirY = normalize(position).y;
        gl_Position = clipPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uTop;
      uniform vec3 uMid;
      uniform vec3 uBot;
      uniform float uCamTiltSin;
      varying float vScreenY;
      varying float vWorldDirY;
      void main() {
        float elev = clamp(uCamTiltSin * 0.35 + vScreenY * 0.48 + vWorldDirY * 0.06 + 0.14, -1.0, 1.0);
        vec3 col = elev >= 0.0
          ? mix(uMid, uTop, pow(elev, 0.58))
          : mix(uMid, uBot, pow(-elev, 0.44));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'airdrop_lab_sky_dome';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  return {
    mesh,
    syncCamera(camera, tiltDeg = 20) {
      if (camera?.position) {
        mesh.position.copy(camera.position);
      }
      const sinT = Math.sin((Number(tiltDeg) || 20) * (Math.PI / 180));
      mat.uniforms.uCamTiltSin.value = Math.max(0.05, Math.min(1.0, sinT));
    },
    dispose() {
      mesh.removeFromParent();
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * 构造与 `预览入口.html` 同源的 3-Pass 远景 3D 深度移轴景深通道（按需懒分配半分辨率 RT，`'off'` 时零显存占用）。
 */
export function createTiltShiftDofPass({ THREE, Pass, FullScreenQuad, width, height, depthTexture = null, camera }) {
  const dofCfg = RENDER_STYLE_BASELINE.postprocess?.tiltShiftDof || {
    modes: {
      off: { maxBlurPx: 0, blurSpread: 0, farStartRatio: 1.0, farEndRatio: 1.0, farHazeStrength: 0.0, farHazeColor: 0x86a1bb },
      soft: { maxBlurPx: 3.2, blurSpread: 0.48, farStartRatio: 0.28, farEndRatio: 1.08, farHazeStrength: 0.055, farHazeColor: 0x86a1bb },
      standard: { maxBlurPx: 5.8, blurSpread: 0.84, farStartRatio: 0.16, farEndRatio: 0.88, farHazeStrength: 0.065, farHazeColor: 0x86a1bb },
    },
    spanFadeStartM: 360,
    spanFadeEndM: 1200,
  };

  const sharedVert = /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const blurFragH = /* glsl */ `
    uniform sampler2D tInput;
    uniform sampler2D tSceneDepth;
    uniform vec2 uTexelStep;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uFocusDist;
    uniform float uFarStartM;
    uniform float uFarEndM;
    varying vec2 vUv;
    ${SCV_HDR_SANITIZE_GLSL}

    float calcFarCoC(vec2 uv) {
      float rawD = texture2D(tSceneDepth, uv).r;
      float linD = mix(uCameraNear, uCameraFar, rawD);
      return smoothstep(uFarStartM, uFarEndM, linD - uFocusDist);
    }

    void accumTap(vec2 uv, float baseW, inout vec3 colorSum, inout float weightSum, inout float cocSum) {
      vec2 cuv = clamp(uv, vec2(0.001), vec2(0.999));
      vec3 c = scvSanitizeHdr3(texture2D(tInput, cuv).rgb);
      float sc = calcFarCoC(cuv);
      float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
      float hdrBoost = 1.0 + clamp(luma - 0.95, 0.0, 2.5) * 0.25;
      float w = baseW * (0.015 + sc) * hdrBoost;
      colorSum += c * w;
      weightSum += w;
      cocSum += baseW * sc;
    }

    void main() {
      vec3 colorSum = vec3(0.0);
      float weightSum = 0.0;
      float cocSum = 0.0;
      accumTap(vUv, 0.204164, colorSum, weightSum, cocSum);
      accumTap(vUv + uTexelStep * 1.407333, 0.152082, colorSum, weightSum, cocSum);
      accumTap(vUv - uTexelStep * 1.407333, 0.152082, colorSum, weightSum, cocSum);
      accumTap(vUv + uTexelStep * 3.294215, 0.114500, colorSum, weightSum, cocSum);
      accumTap(vUv - uTexelStep * 3.294215, 0.114500, colorSum, weightSum, cocSum);
      accumTap(vUv + uTexelStep * 5.211640, 0.076250, colorSum, weightSum, cocSum);
      accumTap(vUv - uTexelStep * 5.211640, 0.076250, colorSum, weightSum, cocSum);
      accumTap(vUv + uTexelStep * 7.152830, 0.045086, colorSum, weightSum, cocSum);
      accumTap(vUv - uTexelStep * 7.152830, 0.045086, colorSum, weightSum, cocSum);
      gl_FragColor = vec4(colorSum / max(0.0001, weightSum), clamp(cocSum, 0.0, 1.0));
    }
  `;

  const blurFragV = /* glsl */ `
    uniform sampler2D tInput;
    uniform vec2 uTexelStep;
    varying vec2 vUv;
    ${SCV_HDR_SANITIZE_GLSL}

    void accumTap(vec2 uv, float baseW, inout vec3 colorSum, inout float weightSum) {
      vec4 s = scvSanitizeHdr4(texture2D(tInput, clamp(uv, vec2(0.001), vec2(0.999))));
      float luma = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));
      float hdrBoost = 1.0 + clamp(luma - 0.95, 0.0, 2.5) * 0.25;
      float w = baseW * (0.015 + s.a) * hdrBoost;
      colorSum += s.rgb * w;
      weightSum += w;
    }

    void main() {
      vec3 colorSum = vec3(0.0);
      float weightSum = 0.0;
      accumTap(vUv, 0.204164, colorSum, weightSum);
      accumTap(vUv + uTexelStep * 1.407333, 0.152082, colorSum, weightSum);
      accumTap(vUv - uTexelStep * 1.407333, 0.152082, colorSum, weightSum);
      accumTap(vUv + uTexelStep * 3.294215, 0.114500, colorSum, weightSum);
      accumTap(vUv - uTexelStep * 3.294215, 0.114500, colorSum, weightSum);
      accumTap(vUv + uTexelStep * 5.211640, 0.076250, colorSum, weightSum);
      accumTap(vUv - uTexelStep * 5.211640, 0.076250, colorSum, weightSum);
      accumTap(vUv + uTexelStep * 7.152830, 0.045086, colorSum, weightSum);
      accumTap(vUv - uTexelStep * 7.152830, 0.045086, colorSum, weightSum);
      gl_FragColor = vec4(colorSum / max(0.0001, weightSum), 1.0);
    }
  `;

  const compFrag = /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tBlur;
    uniform sampler2D tSceneDepth;
    uniform vec2 uInvResolution;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uFocusDist;
    uniform float uFarStartM;
    uniform float uFarEndM;
    uniform float uHeightAtten;
    uniform float uFarHazeStrength;
    uniform vec3 uFarHazeColor;
    varying vec2 vUv;
    ${SCV_HDR_SANITIZE_GLSL}

    float calcFarCoCLod0(vec2 uv) {
    #if __VERSION__ >= 300
      float rawD = textureLod(tSceneDepth, uv, 0.0).r;
    #else
      float rawD = texture2D(tSceneDepth, uv).r;
    #endif
      float linD = mix(uCameraNear, uCameraFar, rawD);
      return smoothstep(uFarStartM, uFarEndM, linD - uFocusDist);
    }

    void main() {
      vec4 sharpTex = scvSanitizeHdr4(texture2D(tDiffuse, vUv));
      float coc = calcFarCoCLod0(vUv) * uHeightAtten;
      if (coc <= 0.004) {
        gl_FragColor = sharpTex;
        return;
      }

      vec3 color = sharpTex.rgb;
      vec3 wideBlur = scvSanitizeHdr3(texture2D(tBlur, vUv).rgb);

      if (coc < 0.78) {
        vec2 d = uInvResolution * 1.85;
        vec3 midSum = color * 0.28;
        float midW = 0.28;
        vec2 offs[4];
        offs[0] = vec2(d.x, d.y);
        offs[1] = vec2(-d.x, d.y);
        offs[2] = vec2(d.x, -d.y);
        offs[3] = vec2(-d.x, -d.y);
        for (int i = 0; i < 4; i++) {
          vec2 suv = clamp(vUv + offs[i], vec2(0.001), vec2(0.999));
          float sc = calcFarCoCLod0(suv);
          float w = 0.18 * smoothstep(0.02, 0.18, sc);
        #if __VERSION__ >= 300
          vec3 tapCol = scvSanitizeHdr3(textureLod(tDiffuse, suv, 0.0).rgb);
        #else
          vec3 tapCol = scvSanitizeHdr3(texture2D(tDiffuse, suv).rgb);
        #endif
          midSum += tapCol * w;
          midW += w;
        }
        vec3 midBlur = midSum / max(0.0001, midW);
        vec3 stage1 = mix(color, midBlur, smoothstep(0.0, 0.45, coc));
        color = mix(stage1, wideBlur, smoothstep(0.22, 0.94, coc));
      } else {
        color = mix(color, wideBlur, smoothstep(0.22, 0.94, coc));
      }

      if (uFarHazeStrength > 0.001) {
        color = mix(color, uFarHazeColor, clamp(coc * uFarHazeStrength, 0.0, 0.12));
      }

      gl_FragColor = vec4(color, sharpTex.a);
    }
  `;

  class TiltShiftDofPass extends Pass {
    constructor(w, h) {
      super();
      this.needsSwap = false;
      this.mode = 'off';
      this._halfW = Math.max(1, Math.round(w * 0.5));
      this._halfH = Math.max(1, Math.round(h * 0.5));
      this._fullW = Math.max(1, Math.round(w));
      this._fullH = Math.max(1, Math.round(h));
      this._span = 42;
      this._tiltRad = (22 * Math.PI) / 180;
      this._focusCenter = new THREE.Vector3();
      this._camera = camera;
      this._depthTexture = depthTexture;
      this._rtOpts = {
        type: THREE.HalfFloatType,
        samples: 0,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      };
      this.halfRtA = null;
      this.halfRtB = null;

      this.blurUniformsH = {
        tInput: { value: null },
        tSceneDepth: { value: depthTexture || null },
        uTexelStep: { value: new THREE.Vector2(1 / this._halfW, 0) },
        uCameraNear: { value: camera?.near ?? 1 },
        uCameraFar: { value: camera?.far ?? 16000 },
        uFocusDist: { value: 380.0 },
        uFarStartM: { value: 12.0 },
        uFarEndM: { value: 55.0 },
      };
      this.blurUniformsV = {
        tInput: { value: null },
        uTexelStep: { value: new THREE.Vector2(0, 1 / this._halfH) },
      };
      this.compUniforms = {
        tDiffuse: { value: null },
        tBlur: { value: null },
        tSceneDepth: { value: depthTexture || null },
        uInvResolution: { value: new THREE.Vector2(1 / this._fullW, 1 / this._fullH) },
        uCameraNear: { value: camera?.near ?? 1 },
        uCameraFar: { value: camera?.far ?? 16000 },
        uFocusDist: { value: 380.0 },
        uFarStartM: { value: 12.0 },
        uFarEndM: { value: 55.0 },
        uHeightAtten: { value: 1.0 },
        uFarHazeStrength: { value: 0.055 },
        uFarHazeColor: { value: new THREE.Color(0x86a1bb) },
      };

      this.blurMatH = new THREE.ShaderMaterial({ uniforms: this.blurUniformsH, depthTest: false, depthWrite: false, vertexShader: sharedVert, fragmentShader: blurFragH });
      this.blurMatV = new THREE.ShaderMaterial({ uniforms: this.blurUniformsV, depthTest: false, depthWrite: false, vertexShader: sharedVert, fragmentShader: blurFragV });
      this.compMat = new THREE.ShaderMaterial({ uniforms: this.compUniforms, depthTest: false, depthWrite: false, vertexShader: sharedVert, fragmentShader: compFrag });
      this.blurQuadH = new FullScreenQuad(this.blurMatH);
      this.blurQuadV = new FullScreenQuad(this.blurMatV);
      this.compQuad = new FullScreenQuad(this.compMat);
    }

    setMode(nextMode) {
      if (nextMode === 'off' || nextMode === 'soft' || nextMode === 'standard') {
        this.mode = nextMode;
        if (nextMode === 'off') {
          this._releaseHalfTargets();
        }
      }
      return this.mode;
    }

    setDepthTexture(dt) {
      this._depthTexture = dt || null;
      this.blurUniformsH.tSceneDepth.value = this._depthTexture;
      this.compUniforms.tSceneDepth.value = this._depthTexture;
    }

    computeAtten() {
      if (this.mode === 'off') return 0;
      const startM = dofCfg.spanFadeStartM ?? 360;
      const endM = dofCfg.spanFadeEndM ?? 1200;
      const t = Math.max(0, Math.min(1, (this._span - startM) / Math.max(1, endM - startM)));
      const smooth = t * t * (3 - 2 * t);
      return 1.0 - smooth;
    }

    isActive() {
      return Boolean(this._depthTexture && this.mode !== 'off' && this.computeAtten() >= 0.01);
    }

    getModeSpec() {
      return dofCfg.modes?.[this.mode] || dofCfg.modes?.soft || {
        blurSpread: 0.48,
        farStartRatio: 0.28,
        farEndRatio: 1.08,
        farHazeStrength: 0.055,
        farHazeColor: 0x86a1bb,
      };
    }

    syncParams({ camera: cam, focusCenter, span, tiltRad, internalWidth, internalHeight }) {
      if (cam) this._camera = cam;
      if (focusCenter) this._focusCenter.set(focusCenter.x, focusCenter.y ?? 0, focusCenter.z);
      if (Number.isFinite(span)) this._span = span;
      if (Number.isFinite(tiltRad)) this._tiltRad = Math.max(0.08, tiltRad);
      if (Number.isFinite(internalWidth) && internalWidth > 0) this._fullW = Math.round(internalWidth);
      if (Number.isFinite(internalHeight) && internalHeight > 0) this._fullH = Math.round(internalHeight);
    }

    _ensureHalfTargets() {
      if (!this.halfRtA) {
        this.halfRtA = new THREE.WebGLRenderTarget(this._halfW, this._halfH, this._rtOpts);
      } else if (this.halfRtA.width !== this._halfW || this.halfRtA.height !== this._halfH) {
        this.halfRtA.setSize(this._halfW, this._halfH);
      }
      if (!this.halfRtB) {
        this.halfRtB = new THREE.WebGLRenderTarget(this._halfW, this._halfH, this._rtOpts);
      } else if (this.halfRtB.width !== this._halfW || this.halfRtB.height !== this._halfH) {
        this.halfRtB.setSize(this._halfW, this._halfH);
      }
    }

    _releaseHalfTargets() {
      if (this.halfRtA) { this.halfRtA.dispose(); this.halfRtA = null; }
      if (this.halfRtB) { this.halfRtB.dispose(); this.halfRtB = null; }
    }

    setSize(w, h) {
      this._fullW = Math.max(1, Math.round(w));
      this._fullH = Math.max(1, Math.round(h));
      this._halfW = Math.max(1, Math.round(this._fullW * 0.5));
      this._halfH = Math.max(1, Math.round(this._fullH * 0.5));
      if (this.halfRtA) this.halfRtA.setSize(this._halfW, this._halfH);
      if (this.halfRtB) this.halfRtB.setSize(this._halfW, this._halfH);
      this.compUniforms.uInvResolution.value.set(1 / this._fullW, 1 / this._fullH);
    }

    render(r, writeBuffer, readBuffer) {
      const active = this.isActive();
      this.needsSwap = active;
      if (!active) {
        if (this.mode === 'off' && (this.halfRtA || this.halfRtB)) {
          this._releaseHalfTargets();
        }
        return;
      }
      this._ensureHalfTargets();
      const modeSpec = this.getModeSpec();
      const atten = this.computeAtten();
      const spread = (modeSpec.blurSpread ?? 0.48) * (0.5 + 0.5 * atten);
      const hw = Math.max(1, this.halfRtA.width);
      const hh = Math.max(1, this.halfRtA.height);
      const cam = this._camera;
      const focusDist = cam ? cam.position.distanceTo(this._focusCenter) : 380;
      const halfH = cam ? Math.max(10, Math.abs(cam.top - cam.bottom) * 0.5) : 30;
      const farSpanDepth = halfH / Math.tan(Math.max(0.08, this._tiltRad));
      const farStartM = farSpanDepth * (modeSpec.farStartRatio ?? 0.28);
      const farEndM = Math.max(farStartM + 6.0, farSpanDepth * (modeSpec.farEndRatio ?? 1.08));

      this.blurUniformsH.tInput.value = readBuffer.texture;
      this.blurUniformsH.tSceneDepth.value = this._depthTexture;
      this.blurUniformsH.uTexelStep.value.set(spread / hw, 0);
      this.blurUniformsH.uCameraNear.value = cam?.near ?? 1;
      this.blurUniformsH.uCameraFar.value = cam?.far ?? 16000;
      this.blurUniformsH.uFocusDist.value = focusDist;
      this.blurUniformsH.uFarStartM.value = farStartM;
      this.blurUniformsH.uFarEndM.value = farEndM;
      r.setRenderTarget(this.halfRtA);
      this.blurQuadH.render(r);

      this.blurUniformsV.tInput.value = this.halfRtA.texture;
      this.blurUniformsV.uTexelStep.value.set(0, spread / hh);
      r.setRenderTarget(this.halfRtB);
      this.blurQuadV.render(r);

      this.compUniforms.tDiffuse.value = readBuffer.texture;
      this.compUniforms.tBlur.value = this.halfRtB.texture;
      this.compUniforms.tSceneDepth.value = this._depthTexture;
      this.compUniforms.uInvResolution.value.set(1 / Math.max(1, this._fullW), 1 / Math.max(1, this._fullH));
      this.compUniforms.uCameraNear.value = cam?.near ?? 1;
      this.compUniforms.uCameraFar.value = cam?.far ?? 16000;
      this.compUniforms.uFocusDist.value = focusDist;
      this.compUniforms.uFarStartM.value = farStartM;
      this.compUniforms.uFarEndM.value = farEndM;
      this.compUniforms.uHeightAtten.value = atten;
      this.compUniforms.uFarHazeStrength.value = modeSpec.farHazeStrength ?? 0.055;
      if (Number.isFinite(modeSpec.farHazeColor)) {
        this.compUniforms.uFarHazeColor.value.setHex(modeSpec.farHazeColor);
      }
      r.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.compQuad.render(r);
      if (!this.renderToScreen && writeBuffer.samples > 0) {
        r.setRenderTarget(null);
      }
    }

    dispose() {
      this._releaseHalfTargets();
      this.blurMatH.dispose();
      this.blurMatV.dispose();
      this.compMat.dispose();
      this.blurQuadH.dispose();
      this.blurQuadV.dispose();
      this.compQuad.dispose();
    }
  }

  return new TiltShiftDofPass(width, height);
}

/**
 * 全精度一次性挂载真实 Airbase 9km 地图底座（复用 `/b4/` HTTP Range 归档，无粗层替代）。
 */
export async function createRealAirbaseMapStage({ THREE, renderer, scene, camera, onProgress = null }) {
  const report = (code, label, pct) => {
    try { onProgress?.(code, label, pct); } catch { /* ignore */ }
  };

  patchThreeZeroNormalGuard(THREE);
  report('01/04', '拉取 Airbase 9km 地图清单与宏观纹理…', 8);

  const [
    terrainMod,
    supportMod,
    foliageMod,
    physicsMod,
    editorMod,
    loadingMod,
    transitionMod,
    compressedLoaderMod,
  ] = await Promise.all([
    import('./程序化地形.mjs'),
    import('./高度支撑.mjs'),
    import('./立体植被与草丛.mjs'),
    import('./自动物理派生.mjs'),
    import('./地图编辑器.mjs'),
    import('./平滑过渡与加载.mjs'),
    import('./过渡动画管线.mjs'),
    import('../资源加载/压缩模型加载.mjs'),
  ]);

  const {
    loadTerrainArrayTexture,
    loadSCVSSplatControl,
    loadImageTextureWithData,
    createPackedHeightTexture,
    createProceduralTerrainMaterial,
    ProceduralTerrainPool,
    createMapOutskirtsSkirtMesh,
  } = terrainMod;
  const { decodeSCVHHeightfield, HybridTerrainSupport } = supportMod;
  const { decodeSCVTTreeIndex, createPrebakedGrassFieldTexture, ThreeTierFoliageSystem } = foliageMod;
  const { decodeSCVBBuildingInstances, decodeSCVCCollisions, AutoPhysicsAndNavEngine } = physicsMod;
  const { ModularBuildingSystem } = editorMod;
  const { SCVMapRangeClient, SmoothDistanceTransitionController } = loadingMod;
  const { createSharedTransitionUniforms, LODTransitionPipeline } = transitionMod;
  const { createModelLoader } = compressedLoaderMod;

  const rangeClient = new SCVMapRangeClient({ archiveBaseUrl: '/b4/', mode: 'archive' });
  const loader = createModelLoader(renderer);
  const ownedTextures = [];
  const ownedScenes = [];
  let activeWorker = null;
  let disposed = false;

  const loadGltfViaClient = async (logicalKey, opts = {}) => {
    const blobUrl = await rangeClient.fetchBlobUrl(logicalKey, 'model/gltf-binary', opts);
    try {
      return await loader.loadAsync(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  };

  const loadImageViaClient = async (logicalKey, opts) => {
    const blobUrl = await rangeClient.fetchBlobUrl(logicalKey, 'image/webp');
    try {
      return await loadImageTextureWithData(blobUrl, opts);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  };

  const loadArrayTexViaClient = async (logicalKey) => {
    const blobUrl = await rangeClient.fetchBlobUrl(logicalKey, 'image/webp');
    try {
      return await loadTerrainArrayTexture(blobUrl);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  };

  const decodeSCVHWithWorkerFallback = async (hfBuf, packSize = 2251) => {
    if (typeof Worker !== 'function' || !(hfBuf instanceof ArrayBuffer) || hfBuf.byteLength === 0) {
      const hf = await decodeSCVHHeightfield(hfBuf);
      return { hf, packedHeight: createPackedHeightTexture(hf) };
    }
    let worker = null;
    try {
      worker = new Worker('/src/程序化地图/空间索引解码Worker.mjs', { type: 'module' });
      activeWorker = worker;
      const readyOk = await new Promise((resolve) => {
        let settled = false;
        const done = (ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          worker.removeEventListener('message', onReady);
          worker.removeEventListener('error', onErr);
          resolve(ok);
        };
        const onReady = (ev) => { if (ev.data?.type === 'ready') done(true); };
        const onErr = () => done(false);
        const timer = setTimeout(() => done(false), 2500);
        worker.addEventListener('message', onReady);
        worker.addEventListener('error', onErr);
      });
      if (!readyOk || disposed) {
        worker.terminate();
        activeWorker = null;
        const hf = await decodeSCVHHeightfield(hfBuf);
        return { hf, packedHeight: createPackedHeightTexture(hf) };
      }

      const res = await new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          worker.removeEventListener('message', onMsg);
          worker.removeEventListener('error', onErr);
          resolve(val);
        };
        const onMsg = (ev) => {
          const d = ev.data;
          if (!d || d.id !== 1) return;
          if (d.type === 'decodeSCVH:ok') done({ ok: true, hf: d.hf, packedRgba: d.packedRgba });
          else if (d.type === 'decodeSCVH:err') done({ ok: false, buffer: d.buffer || null });
        };
        const onErr = () => done({ ok: false, buffer: null });
        const timer = setTimeout(() => done({ ok: false, buffer: null }), 20000);
        worker.addEventListener('message', onMsg);
        worker.addEventListener('error', onErr);
        worker.postMessage({ type: 'decodeSCVH', id: 1, buffer: hfBuf, packSize }, [hfBuf]);
      });
      worker.terminate();
      activeWorker = null;

      if (res.ok && res.hf && res.packedRgba) {
        const tex = new THREE.DataTexture(res.packedRgba, packSize, packSize, THREE.RGBAFormat, THREE.UnsignedByteType);
        tex.colorSpace = THREE.NoColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.minFilter = THREE.NearestFilter;
        tex.magFilter = THREE.NearestFilter;
        tex.generateMipmaps = false;
        tex.flipY = false;
        tex.needsUpdate = true;
        return {
          hf: res.hf,
          packedHeight: { texture: tex, data: res.packedRgba, width: packSize, height: packSize, step: 4.0 },
        };
      }
      const fallbackBuf = (res.buffer instanceof ArrayBuffer && res.buffer.byteLength > 0)
        ? res.buffer
        : await rangeClient.fetchBuffer('b1/heightfield/global-height-uint16.scvh', { cacheSlice: false });
      const hf = await decodeSCVHHeightfield(fallbackBuf);
      return { hf, packedHeight: createPackedHeightTexture(hf) };
    } catch {
      if (worker) {
        try { worker.terminate(); } catch { /* ignore */ }
      }
      activeWorker = null;
      const fallbackBuf = (hfBuf instanceof ArrayBuffer && hfBuf.byteLength > 0)
        ? hfBuf
        : await rangeClient.fetchBuffer('b1/heightfield/global-height-uint16.scvh', { cacheSlice: false });
      const hf = await decodeSCVHHeightfield(fallbackBuf);
      return { hf, packedHeight: createPackedHeightTexture(hf) };
    }
  };

  await rangeClient.preloadOverviewSegment();
  const [b1Manifest, b2Manifest, b3Manifest, macroTint] = await Promise.all([
    rangeClient.fetchJSON('b1/地形与道路清单.json'),
    rangeClient.fetchJSON('b2/植被与草丛清单.json'),
    rangeClient.fetchJSON('b3/模块化建筑与场景清单.json'),
    loadImageViaClient('b1/splatmap/macro-tint.webp', { nearest: false, srgb: false }),
  ]);
  ownedTextures.push(macroTint.texture);

  report('02/04', '拉取 2m 精高程、12 层生态、树木与建筑空间索引…', 34);
  await rangeClient.preloadCoreStartupSegment();

  const [
    hfBuf,
    scvsBuf,
    terrainArrayTex,
    canopyGlb,
    grassAtlas,
    waterGlb,
    scvcBuf,
    scvtBuf,
    scvbBuf,
    roadsGlb,
    ...treeModels
  ] = await Promise.all([
    rangeClient.fetchBuffer('b1/heightfield/global-height-uint16.scvh', { cacheSlice: false }),
    rangeClient.fetchBuffer('b1/splatmap/splat-control.scvs', { cacheSlice: false }),
    loadArrayTexViaClient('b1/splatmap/terrain-layers-12x512.webp'),
    loadGltfViaClient('b2/canopy/forest-canopy-clusters.glb'),
    loadImageViaClient('b2/grass/grass-tuft-atlas.webp', { nearest: false, srgb: true }),
    loadGltfViaClient('b1/roads/水面.glb'),
    rangeClient.fetchBuffer('b3/physics/collisions-spatial.scvc'),
    rangeClient.fetchBuffer('b2/instances/trees-spatial.scvt', { cacheSlice: false }),
    rangeClient.fetchBuffer('b3/instances/buildings-spatial.scvb', { cacheSlice: false }),
    loadGltfViaClient('b1/roads/道面与标线.glb', { cacheSlice: false }),
    ...b2Manifest.tree_prototypes.map(p => loadGltfViaClient('b2/' + p.near_file)),
    ...b2Manifest.tree_prototypes.map(p => loadGltfViaClient('b2/' + p.mid_file)),
  ]);

  ownedTextures.push(terrainArrayTex, grassAtlas.texture);

  report('03/04', '解码 2m 地形高程、9.3 万建筑与 34 万棵树索引…', 62);
  const [
    { hf: fullHf, packedHeight },
    fullSplat,
    collisionIndex,
    fullTreeIdx,
    fullBldgIdx,
  ] = await Promise.all([
    decodeSCVHWithWorkerFallback(hfBuf, 2251),
    loadSCVSSplatControl(scvsBuf),
    decodeSCVCCollisions(scvcBuf),
    decodeSCVTTreeIndex(scvtBuf),
    decodeSCVBBuildingInstances(scvbBuf),
  ]);

  ownedTextures.push(packedHeight.texture, fullSplat.indexTexture, fullSplat.weightTexture);

  const bounds = b1Manifest.bounds || DEFAULT_AIRBASE_BOUNDS;
  const support = new HybridTerrainSupport(fullHf);
  support.compactForRuntime?.();

  const sharedTransitionUniforms = createSharedTransitionUniforms();
  const sharedGrassFieldTex = createPrebakedGrassFieldTexture(256);
  ownedTextures.push(sharedGrassFieldTex);

  const { material: terrainMat, uniforms: terrainUniforms } = createProceduralTerrainMaterial({
    heightTex: packedHeight,
    terrainArrayTex,
    splatIndexTex: fullSplat.indexTexture,
    splatWeightTex: fullSplat.weightTexture,
    macroTintGrassTex: macroTint.texture,
    bounds,
    splatConfig: b1Manifest.splatmap,
    grassFieldTex: sharedGrassFieldTex,
    windTimeUniform: sharedTransitionUniforms.uWindTime,
  });

  const terrainPool = new ProceduralTerrainPool(terrainMat, bounds);
  scene.add(terrainPool.root);

  const outskirtsSkirt = createMapOutskirtsSkirtMesh(
    bounds,
    macroTint.texture,
    5500.0,
    packedHeight,
    sharedGrassFieldTex,
    sharedTransitionUniforms,
  );
  scene.add(outskirtsSkirt);

  waterGlb.scene.traverse(o => { if (o.isMesh) o.receiveShadow = true; });
  ownedScenes.push(waterGlb.scene);
  scene.add(waterGlb.scene);

  // 修复道面零法线并启用裁剪与防 Z-fight 偏移
  roadsGlb.scene.traverse((o) => {
    if (!o.isMesh) return;
    const nAttr = o.geometry?.attributes?.normal;
    if (nAttr) {
      let fixedZeroNormals = false;
      for (let i = 0; i < nAttr.count; i += 1) {
        const nx = nAttr.getX(i);
        const ny = nAttr.getY(i);
        const nz = nAttr.getZ(i);
        if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || (nx * nx + ny * ny + nz * nz) < 1e-6) {
          nAttr.setXYZ(i, 0, 1, 0);
          fixedZeroNormals = true;
        }
      }
      if (fixedZeroNormals) nAttr.needsUpdate = true;
    }
    o.receiveShadow = true;
    o.position.y += 0.04;
    for (const m of [o.material].flat()) {
      applyRoadClipMaterialPatch(m);
    }
  });
  roadsGlb.scene.updateMatrixWorld(true);
  ownedScenes.push(roadsGlb.scene);
  scene.add(roadsGlb.scene);

  const nearGlbs = treeModels.slice(0, 8);
  const midGlbs = treeModels.slice(8, 16);
  const foliageSystem = new ThreeTierFoliageSystem({
    b2Manifest,
    nearGlbs,
    midGlbs,
    canopyGlb,
    treeSpatialIndex: fullTreeIdx,
    grassAtlasTex: grassAtlas.texture,
    heightTex: packedHeight,
    splatControl: fullSplat,
    macroTintTex: macroTint.texture,
    support,
    grassFieldTex: sharedGrassFieldTex,
    terrainGrassStrengthUniform: terrainUniforms.uTerrainGrassStrength,
    sharedUniforms: sharedTransitionUniforms,
    linearOutput: true,
  });
  foliageSystem.setLinearOutput(true);
  terrainUniforms.uGrassMask.value = foliageSystem.grassMaskTex;
  scene.add(foliageSystem.root);

  // 仅用于挂载近远景模块化建筑与地面辅助支撑（不开启直升机自动避障抬升，便于审核悬停净空）
  const physicsEngine = new AutoPhysicsAndNavEngine({
    b3Manifest,
    b2Manifest,
    buildingIndex: fullBldgIdx,
    collisionIndex,
    treeIndex: fullTreeIdx,
    support,
  });

  const buildingSystem = new ModularBuildingSystem({
    b3Manifest,
    buildingIndex: fullBldgIdx,
    physicsEngine,
    loader,
    baseUrl: '/b3/',
    rangeClient,
    sharedUniforms: sharedTransitionUniforms,
  });
  await buildingSystem.macroFarKitReady;
  scene.add(buildingSystem.root);

  const transitionPipeline = new LODTransitionPipeline({
    sharedUniforms: sharedTransitionUniforms,
    terrainUniforms,
    hazeElement: null,
  });

  const transitionCtrl = new SmoothDistanceTransitionController({
    terrainPool,
    foliageSystem,
    buildingSystem,
    rangeClient,
  });

  // 释放一次性大缓冲
  rangeClient.clearSliceCache?.();
  rangeClient.coreBuffer = null;

  report('04/04', '预热停机坪与周边真实建筑植被…', 86);

  let showBuildings = true;
  let showFoliage = true;
  let lastStreamX = NaN;
  let lastStreamZ = NaN;
  let lastStreamSpan = NaN;
  let streamBusy = false;
  let pendingStreamArgs = null;
  const focusTmp = new THREE.Vector3(0, 0, 85);

  const runStreamUpdate = async (cx, cy, cz, span) => {
    if (disposed) return;
    if (streamBusy) {
      pendingStreamArgs = { cx, cy, cz, span };
      return;
    }
    streamBusy = true;
    try {
      focusTmp.set(cx, cy, cz);
      await transitionCtrl.update(focusTmp, span);
      lastStreamX = cx;
      lastStreamZ = cz;
      lastStreamSpan = span;
    } finally {
      streamBusy = false;
      if (pendingStreamArgs && !disposed) {
        const next = pendingStreamArgs;
        pendingStreamArgs = null;
        void runStreamUpdate(next.cx, next.cy, next.cz, next.span);
      }
    }
  };

  const prepareLocation = async (x, z, span = 135) => {
    const sy = support.safeHeightAt(x, z);
    const effSpan = Math.max(96, Number(span) || 135);
    focusTmp.set(x, sy, z);
    transitionPipeline.syncFrame(focusTmp, effSpan, 0.016, { immediate: true, buildingReady: true });
    terrainPool.update(focusTmp, effSpan, effSpan > 1800 ? 'macro' : 'detail');
    foliageSystem.update(focusTmp, effSpan, true);
    await buildingSystem.update(focusTmp, effSpan, true);
    transitionPipeline.syncFrame(focusTmp, effSpan, 0.016, { immediate: true, buildingReady: buildingSystem.isNearReady });
    lastStreamX = x;
    lastStreamZ = z;
    lastStreamSpan = effSpan;
  };

  const defaultSite = AIRDROP_LAB_TEST_SITES.apron_hangar;
  await prepareLocation(defaultSite.x, defaultSite.z, 135);
  report('04/04', 'Airbase 9km 真实地图底座已全精度就绪', 100);

  return {
    support,
    bounds,
    terrainPool,
    foliageSystem,
    buildingSystem,
    prepareLocation,
    syncFrame(center, span, dtSec, nowSec, { forceStream = false } = {}) {
      if (disposed) return;
      const cx = Number.isFinite(center?.x) ? center.x : 0;
      const cz = Number.isFinite(center?.z) ? center.z : 85;
      const cy = Number.isFinite(center?.y) ? center.y : support.safeHeightAt(cx, cz);
      const effSpan = Math.max(96, Number(span) || 135);

      sharedTransitionUniforms.uWindTime.value = nowSec;
      terrainUniforms.uWindTime.value = nowSec;
      foliageSystem.setWindTime(nowSec);

      focusTmp.set(cx, cy, cz);
      transitionPipeline.syncFrame(focusTmp, effSpan, dtSec, { buildingReady: buildingSystem.isNearReady });
      terrainPool.update(focusTmp, effSpan, transitionCtrl.terrainTier);
      outskirtsSkirt.userData?.outskirtsController?.updateFrame?.({
        camera,
        center: focusTmp,
        span: effSpan,
        internalHeight: 540,
        nowSec,
        linearOutput: true,
      });

      const movedDist = Number.isFinite(lastStreamX) ? Math.hypot(cx - lastStreamX, cz - lastStreamZ) : Infinity;
      const spanRatio = Number.isFinite(lastStreamSpan) && lastStreamSpan > 0
        ? Math.abs(effSpan - lastStreamSpan) / lastStreamSpan
        : Infinity;
      if (forceStream || movedDist >= 24 || spanRatio >= 0.14) {
        void runStreamUpdate(cx, cy, cz, effSpan);
      }
    },
    setShowBuildings(flag) {
      showBuildings = Boolean(flag);
      buildingSystem.root.visible = showBuildings;
      return showBuildings;
    },
    setShowFoliage(flag) {
      showFoliage = Boolean(flag);
      foliageSystem.root.visible = showFoliage;
      return showFoliage;
    },
    getShowBuildings: () => showBuildings,
    getShowFoliage: () => showFoliage,
    getStats() {
      return {
        fullPrecisionReady: true,
        bounds,
        buildingsLoaded: buildingSystem.stats?.nearBuildingInstances ?? 0,
        macroBuildings: buildingSystem.stats?.macroBuildings ?? 0,
        treesNear: foliageSystem.stats?.nearTreeInstances ?? 0,
        treesMid: foliageSystem.stats?.midProxyInstances ?? 0,
        treesCount: fullTreeIdx.totalTrees ?? 0,
        grassTufts: foliageSystem.stats?.grassTufts ?? 0,
        roadsLoaded: true,
        showBuildings,
        showFoliage,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (activeWorker) {
        try { activeWorker.terminate(); } catch { /* ignore */ }
        activeWorker = null;
      }
      const disposeObj = (obj) => {
        obj?.traverse?.((ch) => {
          if (!ch?.isMesh) return;
          ch.geometry?.dispose?.();
          const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
          for (const m of mats) {
            if (!m) continue;
            for (const tk of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
              m[tk]?.dispose?.();
            }
            m.dispose?.();
          }
        });
      };
      terrainPool.root.removeFromParent();
      terrainPool.dispose();
      terrainMat.dispose();
      outskirtsSkirt.userData?.outskirtsController?.dispose?.();
      outskirtsSkirt.removeFromParent();
      disposeObj(outskirtsSkirt);
      foliageSystem.root.removeFromParent();
      disposeObj(foliageSystem.canopyRoot);
      foliageSystem.dispose();
      buildingSystem.root.removeFromParent();
      disposeObj(buildingSystem.root);
      for (const sc of ownedScenes) {
        sc.removeFromParent();
        disposeObj(sc);
      }
      for (const tx of ownedTextures) {
        tx?.dispose?.();
      }
    },
  };
}
