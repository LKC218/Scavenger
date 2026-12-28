// 实战 WebGL2 MSAA + Stylized 540p 后处理合成管线（SCAV-119 拆解自 预览入口.html）
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import {
  Pass,
  FullScreenQuad,
} from 'three/addons/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RENDER_STYLE_BASELINE } from '/src/程序化地图/渲染基线.mjs';
import { TacticalDioramaGradePass } from '/src/程序化地图/微缩沙盘调色.mjs';
// SCAV-13：全局零法线安全归一化补丁（防止 97 个反向法线 GLB 建筑/道路在镜头缩放过零插值时经 normalize(0) 产出单像素 NaN）
if (THREE.ShaderChunk?.normal_fragment_begin && !THREE.ShaderChunk.normal_fragment_begin.includes('scvSafeNLenSq')) {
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

// SCAV-13：后期管线 IEEE-754 有限值净化片段（使用 floatBitsToUint 按位检测指数全1，避免 ANGLE D3D11 FXC 优化裁掉 isnan() 并消除 warning X3577）
const SCV_HDR_SANITIZE_GLSL = /* glsl */ `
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

export function initPostPipeline(rt) {
  const {
    TILT,
    camera,
    dofCfg,
    hordeLabInitSimFog,
    isAirLabMode,
    isHordeLabMode,
    ppCfg,
    renderer,
    scene,
    state,
    sun,
  } = rt;

  const isWebGL2 = Boolean(renderer.capabilities.isWebGL2);
  const msaaSampleCount = isWebGL2 ? (ppCfg.msaaSamples ?? 2) : 0;

  function createSceneDepthTexture(w, h) {
    const dt = new THREE.DepthTexture(Math.max(1, w), Math.max(1, h), THREE.UnsignedIntType);
    dt.format = THREE.DepthFormat;
    dt.minFilter = THREE.NearestFilter;
    dt.magFilter = THREE.NearestFilter;
    dt.generateMipmaps = false;
    return dt;
  }

  const mainRenderTarget = new THREE.WebGLRenderTarget(
    state.internalWidth,
    state.internalHeight,
    {
      type: THREE.HalfFloatType,
      samples: msaaSampleCount,
      depthBuffer: true,
      stencilBuffer: false,
      resolveDepthBuffer: true,
      depthTexture: isWebGL2 ? createSceneDepthTexture(state.internalWidth, state.internalHeight) : null,
    },
  );
  mainRenderTarget.texture.name = 'Scavenger540pHdrRT';

  // 单采样只读深度镜像目标（供 Soft Particles、Heat Shimmer 与 Tilt-Shift Macro DoF 共享采样，杜绝 Feedback Loop）
  const depthCopyTarget = isWebGL2
    ? new THREE.WebGLRenderTarget(state.internalWidth, state.internalHeight, {
        type: THREE.UnsignedByteType,
        samples: 0,
        depthBuffer: true,
        stencilBuffer: false,
        depthTexture: createSceneDepthTexture(state.internalWidth, state.internalHeight),
      })
    : null;

  // 固定翼喷口热浪屏幕空间折射掩码目标（SCAV-54：改为半分辨率按需懒创建，无活跃固定翼热浪时零显存占用）
  rt.v.shimmerMaskTarget = null;
  function getShimmerMaskDims(w, h) {
    const scale = ppCfg.shimmerHalfResLazy === false ? 1.0 : 0.5;
    return [
      Math.max(1, Math.round(Math.max(1, w) * scale)),
      Math.max(1, Math.round(Math.max(1, h) * scale)),
    ];
  }
  function ensureShimmerMaskTarget() {
    if (!isWebGL2) return null;
    const [sw, sh] = getShimmerMaskDims(state.internalWidth, state.internalHeight);
    if (!rt.v.shimmerMaskTarget) {
      rt.v.shimmerMaskTarget = new THREE.WebGLRenderTarget(sw, sh, {
        type: THREE.HalfFloatType,
        samples: 0,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      });
    } else if (rt.v.shimmerMaskTarget.width !== sw || rt.v.shimmerMaskTarget.height !== sh) {
      rt.v.shimmerMaskTarget.setSize(sw, sh);
    }
    return rt.v.shimmerMaskTarget;
  }

  const composer = new EffectComposer(renderer, mainRenderTarget);
  // 将 renderTarget2 独立配置为单采样 HalfFloat + 独立 DepthTexture，承接 MSAA Resolve 后的不透明画面与 VFX 叠加
  if (isWebGL2 && composer.renderTarget2) {
    composer.renderTarget2.samples = 0;
    composer.renderTarget2.depthBuffer = true;
    composer.renderTarget2.stencilBuffer = false;
    composer.renderTarget2.depthTexture = createSceneDepthTexture(state.internalWidth, state.internalHeight);
  }

  let depthTargetsInitialized = false;
  rt.v.activeVfxEngineRef = null;
  rt.v.activeCombatSystemRef = null;
  rt.v.activeTransportAirdropRef = null;
  rt.v.activeInteractionRef = null;
  let lastLinearPipelineState = null;
  const _vfxSunDirTmp = new THREE.Vector3(-0.85, 1.45, 0.55).normalize();
  const _vfxSavedVisibility = [];
  const _shimmerClearColor = new THREE.Color(0.5, 0.5, 0.0);
  const _savedClearColor = new THREE.Color();

  function syncVfxSunDirection() {
    if (!rt.v.activeVfxEngineRef?.setSunDirection && !rt.v.activeCombatSystemRef?.setSunDirection && !rt.v.activeTransportAirdropRef?.setSunDirection) return;
    _vfxSunDirTmp.copy(sun.position).sub(sun.target.position);
    if (_vfxSunDirTmp.lengthSq() > 1e-4) {
      _vfxSunDirTmp.normalize();
      rt.v.activeVfxEngineRef?.setSunDirection?.(_vfxSunDirTmp);
      rt.v.activeCombatSystemRef?.setSunDirection?.(_vfxSunDirTmp);
      rt.v.activeTransportAirdropRef?.setSunDirection?.(_vfxSunDirTmp);
    }
  }

  function hasActiveVfxToOverlay() {
    const ve = rt.v.activeVfxEngineRef;
    if (!ve || !ve.vfxRoot || !ve.vfxRoot.visible) return false;
    return Boolean(ve.hasActiveVfx ? ve.hasActiveVfx() : ve.getStats?.(false)?.poolDrawCalls > 0);
  }

  function hasActiveHeatShimmer() {
    const ve = rt.v.activeVfxEngineRef;
    if (!isWebGL2 || !depthCopyTarget || !ve?.heatShimmerScene) return false;
    return Boolean(ve.hasActiveHeatShimmer?.());
  }

  function computeDofHeightAtten() {
    if (state.dofMode === 'off') return 0;
    const startM = dofCfg.spanFadeStartM ?? 360;
    const endM = dofCfg.spanFadeEndM ?? 1200;
    const t = Math.max(0, Math.min(1, (state.span - startM) / Math.max(1, endM - startM)));
    const smooth = t * t * (3 - 2 * t);
    return 1.0 - smooth;
  }

  const dioramaGradeCfg = ppCfg.dioramaGrade || { enabled: true };

  function isDioramaGradeActive() {
    return Boolean(isWebGL2 && depthCopyTarget && dioramaGradeCfg.enabled !== false);
  }

  function isDofActive() {
    return Boolean(!rt.v.sensorRendering && isWebGL2 && depthCopyTarget && state.dofMode !== 'off' && computeDofHeightAtten() >= 0.01);
  }

  function isFogPassActive() {
    if (!isWebGL2 || !depthCopyTarget) return false;
    if (!state.fogEnabled || state.editorMode || isAirLabMode) return false;
    const snap = rt.v.activeCombatSystemRef?.getFogSnapshot?.();
    return Boolean(snap && snap.enabled && snap.currRGBA && snap.width > 0);
  }

  function shouldUseComposer() {
    return Boolean(state.bloomEnabled || hasActiveHeatShimmer() || isDofActive() || isFogPassActive() || isDioramaGradeActive());
  }

  rt.v.activePackedHeightRef = null;
  rt.v.activeFogBoundsRef = null;
  rt.v.activeTerrainUniformsRef = null;

  class OpaqueScenePass extends Pass {
    constructor() {
      super();
      this.clear = true;
      this.needsSwap = false;
    }
    render(r, writeBuffer, readBuffer) {
      syncVfxSunDirection();
      const ve = rt.v.activeVfxEngineRef;
      const needVfxOverlay = hasActiveVfxToOverlay();
      const needSplitBuffers = Boolean(
        isWebGL2 && depthCopyTarget && readBuffer?.depthTexture && writeBuffer?.depthTexture
        && (needVfxOverlay || hasActiveHeatShimmer() || isDofActive() || isFogPassActive() || isDioramaGradeActive())
      );
      const prevVfxVis = ve?.vfxRoot ? ve.vfxRoot.visible : true;
      if (needVfxOverlay && needSplitBuffers && ve?.vfxRoot) {
        ve.vfxRoot.visible = false;
      }
      try {
        r.setRenderTarget(this.renderToScreen ? null : readBuffer);
        if (this.clear) r.clear(r.autoClearColor, r.autoClearDepth, r.autoClearStencil);
        r.render(scene, camera);
        state.lastOpaqueDrawCalls = r.info.render.calls;
        if (needSplitBuffers) {
          // 首次绑定单采样目标以初始化 FBO；离开 readBuffer 自动触发 WebGL2 MSAA Color + Depth Resolve
          if (!depthTargetsInitialized) {
            r.setRenderTarget(depthCopyTarget);
            r.setRenderTarget(writeBuffer);
            depthTargetsInitialized = true;
          } else {
            r.setRenderTarget(writeBuffer);
          }
          r.copyTextureToTexture(readBuffer.texture, writeBuffer.texture);
          r.copyTextureToTexture(readBuffer.depthTexture, writeBuffer.depthTexture);
          r.copyTextureToTexture(readBuffer.depthTexture, depthCopyTarget.depthTexture);
          // copyTextureToTexture 会解绑 GL framebuffer 但不更新 Three.js _currentRenderTarget 缓存
          r.setRenderTarget(null);
        }
      } finally {
        if (needVfxOverlay && needSplitBuffers && ve?.vfxRoot) {
          ve.vfxRoot.visible = prevVfxVis;
        }
      }
    }
  }

  class VfxOverlayPass extends Pass {
    constructor() {
      super();
      this.clear = false;
      this.needsSwap = false;
    }
    render(r, writeBuffer, readBuffer) {
      const ve = rt.v.activeVfxEngineRef;
      const canOverlay = Boolean(isWebGL2 && depthCopyTarget && readBuffer?.depthTexture && writeBuffer?.depthTexture && hasActiveVfxToOverlay());
      const canForwardSingleSample = Boolean(
        !canOverlay && isWebGL2 && depthCopyTarget && readBuffer?.depthTexture && writeBuffer?.depthTexture
        && (hasActiveHeatShimmer() || isDofActive() || isFogPassActive() || isDioramaGradeActive())
      );
      this.needsSwap = canOverlay || canForwardSingleSample;
      if (!canOverlay) {
        state.lastVfxOverlayDrawCalls = 0;
        return;
      }
      const prevAutoClear = r.autoClear;
      const prevShadowEnabled = r.shadowMap.enabled;
      const prevBackground = scene.background;
      _vfxSavedVisibility.length = 0;
      for (let i = 0; i < scene.children.length; i += 1) {
        const ch = scene.children[i];
        if (ch === ve.vfxRoot || ch.isLight || ch === sun.target) continue;
        if (ch.visible) {
          _vfxSavedVisibility.push(ch);
          ch.visible = false;
        }
      }
      try {
        ve.setSceneDepth(depthCopyTarget.depthTexture, camera, state.internalWidth, state.internalHeight);
        scene.background = null;
        r.shadowMap.enabled = false;
        r.autoClear = false;
        r.setRenderTarget(null);
        r.setRenderTarget(writeBuffer);
        r.render(scene, camera);
        state.lastVfxOverlayDrawCalls = r.info.render.calls;
      } finally {
        ve.setSceneDepth(null);
        scene.background = prevBackground;
        r.shadowMap.enabled = prevShadowEnabled;
        r.autoClear = prevAutoClear;
        for (let i = 0; i < _vfxSavedVisibility.length; i += 1) {
          _vfxSavedVisibility[i].visible = true;
        }
        _vfxSavedVisibility.length = 0;
      }
    }
  }

  class FogOfWarPass extends Pass {
    constructor() {
      super();
      this.needsSwap = false;
      this._fogW = 0;
      this._fogH = 0;
      this._lastGridVersion = -1;
      this._invViewProj = new THREE.Matrix4();
      this._fallbackHeightTex = new THREE.DataTexture(new Uint8Array([0, 128, 255, 1, 0, 128, 255, 1, 0, 128, 255, 1, 0, 128, 255, 1]), 2, 2, THREE.RGBAFormat);
      this._fallbackHeightTex.colorSpace = THREE.NoColorSpace;
      this._fallbackHeightTex.needsUpdate = true;

      const initFogData = new Uint8Array(4 * 4).fill(255);
      this.fogPrevTex = new THREE.DataTexture(new Uint8Array(initFogData), 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
      this.fogCurrTex = new THREE.DataTexture(new Uint8Array(initFogData), 2, 2, THREE.RGBAFormat, THREE.UnsignedByteType);
      for (const t of [this.fogPrevTex, this.fogCurrTex]) {
        t.colorSpace = THREE.NoColorSpace;
        t.wrapS = THREE.ClampToEdgeWrapping;
        t.wrapT = THREE.ClampToEdgeWrapping;
        t.minFilter = THREE.LinearFilter;
        t.magFilter = THREE.LinearFilter;
        t.generateMipmaps = false;
        t.flipY = false;
        t.needsUpdate = true;
      }

      this.uniforms = {
        tDiffuse: { value: null },
        tSceneDepth: { value: depthCopyTarget ? depthCopyTarget.depthTexture : null },
        uFogPrevTex: { value: this.fogPrevTex },
        uFogCurrTex: { value: this.fogCurrTex },
        uFogBlendT: { value: 1.0 },
        uInvViewProj: { value: this._invViewProj },
        uMapBounds: { value: new THREE.Vector4(-4425, -4150, 9000, 9000) },
        uHeightMap: { value: this._fallbackHeightTex },
        uHeightTexSize: { value: new THREE.Vector2(2, 2) },
        uHeightRange: { value: new THREE.Vector2(-40, 160) },
        uHasHeightTex: { value: 0.0 },
        uTime: { value: 0.0 },
      };

      this.material = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D tDiffuse;
          uniform sampler2D tSceneDepth;
          uniform sampler2D uFogPrevTex;
          uniform sampler2D uFogCurrTex;
          uniform float uFogBlendT;
          uniform mat4 uInvViewProj;
          uniform vec4 uMapBounds;
          uniform sampler2D uHeightMap;
          uniform vec2 uHeightTexSize;
          uniform vec2 uHeightRange;
          uniform float uHasHeightTex;
          uniform float uTime;
          varying vec2 vUv;
          ${SCV_HDR_SANITIZE_GLSL}

          float decodeFogGroundY(vec2 mapUV) {
            if (uHasHeightTex < 0.5) return 0.0;
            vec2 uv = clamp(mapUV, 0.0, 1.0);
            vec2 texel = uv * (uHeightTexSize - 1.0);
            vec2 i0 = floor(texel);
            vec2 f = texel - i0;
            vec2 i1 = min(i0 + 1.0, uHeightTexSize - 1.0);
            vec4 s00 = texture2D(uHeightMap, (i0 + 0.5) / uHeightTexSize);
            vec4 s10 = texture2D(uHeightMap, (vec2(i1.x, i0.y) + 0.5) / uHeightTexSize);
            vec4 s01 = texture2D(uHeightMap, (vec2(i0.x, i1.y) + 0.5) / uHeightTexSize);
            vec4 s11 = texture2D(uHeightMap, (i1 + 0.5) / uHeightTexSize);
            float q00 = floor(s00.r * 255.0 + 0.5) + floor(s00.g * 255.0 + 0.5) * 256.0;
            float q10 = floor(s10.r * 255.0 + 0.5) + floor(s10.g * 255.0 + 0.5) * 256.0;
            float q01 = floor(s01.r * 255.0 + 0.5) + floor(s01.g * 255.0 + 0.5) * 256.0;
            float q11 = floor(s11.r * 255.0 + 0.5) + floor(s11.g * 255.0 + 0.5) * 256.0;
            float q = mix(mix(q00, q10, f.x), mix(q01, q11, f.x), f.y);
            return uHeightRange.x + (min(q, 65534.0) / 65534.0) * uHeightRange.y;
          }

          void main() {
            vec4 sceneColor = scvSanitizeHdr4(texture2D(tDiffuse, vUv));
            float rawD = texture2D(tSceneDepth, vUv).r;
            // 远裁面天空像素直接放行
            if (rawD >= 0.9999) {
              gl_FragColor = sceneColor;
              return;
            }

            // 正交深度重建精确世界坐标 (wx, wy, wz)，统一覆盖地形/道路/建筑/树木/草丛
            vec4 clipPos = vec4(vUv * 2.0 - 1.0, rawD * 2.0 - 1.0, 1.0);
            vec4 worldH = uInvViewProj * clipPos;
            vec3 worldPos = worldH.xyz / max(1e-5, worldH.w);

            vec2 mapUV = (worldPos.xz - uMapBounds.xy) / max(uMapBounds.zw, vec2(1.0));
            // 只在外框内侧 4m 过渡。战区内保持完整雾色，避免沿地图泄出黄绿地表。
            vec2 edgeDist = min(mapUV, 1.0 - mapUV) * uMapBounds.zw;
            float insideMap = smoothstep(-4.0, 0.0, min(edgeDist.x, edgeDist.y));
            if (insideMap <= 0.002) {
              gl_FragColor = sceneColor;
              return;
            }

            // 双缓冲 60fps 帧间平滑插值 + 硬件双线性柔边采样（零格子跳闪）
            vec2 clampedUV = clamp(mapUV, 0.0, 1.0);
            vec4 prevSample = texture2D(uFogPrevTex, clampedUV);
            vec4 currSample = texture2D(uFogCurrTex, clampedUV);
            float tSmooth = smoothstep(0.0, 1.0, clamp(uFogBlendT, 0.0, 1.0));
            vec2 fogRG = mix(prevSample.rg, currSample.rg, tSmooth);

            float liveVis = smoothstep(0.05, 0.90, fogRG.r);
            if (liveVis >= 0.996) {
              gl_FragColor = sceneColor;
              return;
            }
            float exploredVis = smoothstep(0.04, 0.85, fogRG.g);

            // 高空友方固定翼 / 无人机机身豁免（全部固定翼/UAV 巡航高度 135–440m，125–145m 阈值彻底隔离全部超高层建筑与塔台）
            float groundY = decodeFogGroundY(clampedUV);
            float airExempt = smoothstep(125.0, 145.0, worldPos.y - groundY);

            // HDR 高能爆炸核 / 曳光弹自发光豁免（对齐 bloomThreshold=1.35，避免普通白色屋顶反光穿透迷雾）
            float luma = dot(sceneColor.rgb, vec3(0.2126, 0.7152, 0.0722));
            float hdrExempt = smoothstep(1.38, 2.20, luma);

            float fogStrength = (1.0 - liveVis) * insideMap * (1.0 - max(airExempt, hdrExempt));
            if (fogStrength <= 0.002) {
              gl_FragColor = sceneColor;
              return;
            }

            // 兼容 680p 复古微缩暖调的三层迷雾色调：
            // 1) 已探索灰雾：降饱和冷战沙盘蓝灰暗调，保留建筑/路网可读性
            vec3 exploredColor = mix(sceneColor.rgb, vec3(luma), 0.44) * 0.44 + vec3(0.024, 0.035, 0.052);
            // 2) 未探索暗影：低频柔雾微动 + 极微弱地形剪影，杜绝死黑刺眼
            float drift = 0.5 + 0.5 * sin(worldPos.x * 0.0045 + uTime * 0.18 + sin(worldPos.z * 0.0040 - uTime * 0.12));
            vec3 unexploredColor = vec3(luma) * 0.08 + mix(vec3(0.011, 0.017, 0.027), vec3(0.018, 0.026, 0.039), drift);
            vec3 targetFogged = mix(unexploredColor, exploredColor, exploredVis);

            vec3 outRgb = mix(sceneColor.rgb, targetFogged, fogStrength);
            gl_FragColor = vec4(outRgb, sceneColor.a);
          }
        `,
      });
      this.fsQuad = new FullScreenQuad(this.material);
    }

    syncTexturesFromSnapshot(snap) {
      if (!snap || !snap.currRGBA || snap.width <= 0 || snap.height <= 0) return false;
      const w = snap.width;
      const h = snap.height;
      if (this._fogW !== w || this._fogH !== h) {
        this.fogPrevTex.dispose();
        this.fogCurrTex.dispose();
        this.fogPrevTex = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
        this.fogCurrTex = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
        for (const t of [this.fogPrevTex, this.fogCurrTex]) {
          t.colorSpace = THREE.NoColorSpace;
          t.wrapS = THREE.ClampToEdgeWrapping;
          t.wrapT = THREE.ClampToEdgeWrapping;
          t.minFilter = THREE.LinearFilter;
          t.magFilter = THREE.LinearFilter;
          t.generateMipmaps = false;
          t.flipY = false;
        }
        this.uniforms.uFogPrevTex.value = this.fogPrevTex;
        this.uniforms.uFogCurrTex.value = this.fogCurrTex;
        this._fogW = w;
        this._fogH = h;
        this._lastGridVersion = -1;
      }
      if (this._lastGridVersion !== snap.gridVersion) {
        this.fogPrevTex.image.data.set(snap.prevRGBA);
        this.fogCurrTex.image.data.set(snap.currRGBA);
        this.fogPrevTex.needsUpdate = true;
        this.fogCurrTex.needsUpdate = true;
        this._lastGridVersion = snap.gridVersion;
      }
      this.uniforms.uFogBlendT.value = Number.isFinite(snap.blendT) ? snap.blendT : 1.0;
      return true;
    }

    render(r, writeBuffer, readBuffer) {
      const active = isFogPassActive();
      this.needsSwap = active;
      if (!active) return;
      const snap = rt.v.activeCombatSystemRef?.getFogSnapshot?.();
      if (!this.syncTexturesFromSnapshot(snap)) {
        this.needsSwap = false;
        return;
      }

      camera.updateMatrixWorld();
      this._invViewProj.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
      const b = snap.bounds || rt.v.activeFogBoundsRef || { minX: -4425, maxX: 4575, minZ: -4150, maxZ: 4850, minH: -40, maxH: 120 };
      this.uniforms.tDiffuse.value = readBuffer.texture;
      this.uniforms.tSceneDepth.value = depthCopyTarget.depthTexture;
      this.uniforms.uMapBounds.value.set(b.minX, b.minZ, b.maxX - b.minX, b.maxZ - b.minZ);
      this.uniforms.uTime.value = performance.now() * 0.001;

      if (rt.v.activePackedHeightRef?.texture) {
        this.uniforms.uHeightMap.value = rt.v.activePackedHeightRef.texture;
        this.uniforms.uHeightTexSize.value.set(rt.v.activePackedHeightRef.width, rt.v.activePackedHeightRef.height);
        const minH = b.minH ?? -40.0;
        const maxH = b.maxH ?? 120.0;
        this.uniforms.uHeightRange.value.set(minH, maxH - minH);
        this.uniforms.uHasHeightTex.value = 1.0;
      } else {
        this.uniforms.uHasHeightTex.value = 0.0;
      }

      r.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.fsQuad.render(r);
      if (!this.renderToScreen && writeBuffer.samples > 0) {
        r.setRenderTarget(null);
      }
    }

    dispose() {
      this.fogPrevTex?.dispose();
      this.fogCurrTex?.dispose();
      this._fallbackHeightTex?.dispose();
      this.material?.dispose();
      this.fsQuad?.dispose();
    }
  }

  class HeatShimmerPass extends Pass {
    constructor() {
      super();
      this.needsSwap = false;
      this.uniforms = {
        tDiffuse: { value: null },
        tShimmerMask: { value: rt.v.shimmerMaskTarget ? rt.v.shimmerMaskTarget.texture : null },
        tSceneDepth: { value: depthCopyTarget ? depthCopyTarget.depthTexture : null },
        uInvResolution: { value: new THREE.Vector2(1 / Math.max(1, state.internalWidth), 1 / Math.max(1, state.internalHeight)) },
        uCamNear: { value: 0.1 },
        uCamFar: { value: 30000.0 },
      };
      this.material = new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = vec4(position.xy, 0.0, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D tDiffuse;
          uniform sampler2D tShimmerMask;
          uniform sampler2D tSceneDepth;
          uniform vec2 uInvResolution;
          uniform float uCamNear;
          uniform float uCamFar;
          varying vec2 vUv;
          ${SCV_HDR_SANITIZE_GLSL}
          void main() {
            vec4 mask = texture2D(tShimmerMask, vUv);
            if (mask.b <= 0.004) {
              gl_FragColor = scvSanitizeHdr4(texture2D(tDiffuse, vUv));
              return;
            }
            float depthRange = max(1.0, uCamFar - uCamNear);
            float shimmerDepth = mask.a;
            // 物理光学杠杆：仅折射位于热流之后足够远（>3m）的远背景，避免紧贴喷口的机身/平尾描边被锯齿拖花
            float centerDepth = texture2D(tSceneDepth, vUv).r;
            float centerBehindM = (centerDepth - shimmerDepth) * depthRange;
            float opticalLever = smoothstep(3.0, 16.0, centerBehindM);
            if (opticalLever <= 0.01) {
              gl_FragColor = scvSanitizeHdr4(texture2D(tDiffuse, vUv));
              return;
            }
            vec2 dir = (mask.rg - 0.5) * 2.0;
            // 偏移最大 10px（已在 Mask Pass 按机型与视距缩放进 dir 长度），能量守恒不增亮 RGB，绝不误触 Bloom 1.35
            vec2 offsetUv = dir * (10.0 * opticalLever * uInvResolution);
            vec2 sampleUv = clamp(vUv + offsetUv, vec2(0.001), vec2(0.999));
            // 前景防拉丝校验：若偏移采样点命中前景机身/垂尾/山体或距热流 <3m 的机体自身，回退原 UV 防边缘拖影
            float targetDepth = texture2D(tSceneDepth, sampleUv).r;
            float targetBehindM = (targetDepth - shimmerDepth) * depthRange;
            if (targetBehindM < 3.0) {
              sampleUv = vUv;
            }
            gl_FragColor = scvSanitizeHdr4(texture2D(tDiffuse, sampleUv));
          }
        `,
      });
      this.fsQuad = new FullScreenQuad(this.material);
    }
    render(r, writeBuffer, readBuffer) {
      const active = hasActiveHeatShimmer();
      this.needsSwap = active;
      if (!active) return;
      const shimmerTarget = ensureShimmerMaskTarget();
      if (!shimmerTarget) {
        this.needsSwap = false;
        return;
      }
      const ve = rt.v.activeVfxEngineRef;
      const prevAutoClear = r.autoClear;
      const prevClearAlpha = r.getClearAlpha();
      r.getClearColor(_savedClearColor);
      try {
        // 步骤 1：渲染池 7 喷口热流锥到单采样半分辨率 shimmerTarget（1 DrawCall，按需懒分配）
        ve.setSceneDepth(depthCopyTarget.depthTexture, camera, shimmerTarget.width, shimmerTarget.height);
        r.autoClear = false;
        r.setRenderTarget(shimmerTarget);
        r.setClearColor(_shimmerClearColor, 1.0);
        r.clear(true, false, false);
        r.render(ve.heatShimmerScene, camera);
      } finally {
        ve.setSceneDepth(null);
        r.setClearColor(_savedClearColor, prevClearAlpha);
        r.autoClear = prevAutoClear;
      }
      // 步骤 2：全屏局部折射合成（仅对 mask.b > 0.004 区域偏移采样）
      this.uniforms.tDiffuse.value = readBuffer.texture;
      this.uniforms.tShimmerMask.value = shimmerTarget.texture;
      this.uniforms.tSceneDepth.value = depthCopyTarget.depthTexture;
      this.uniforms.uInvResolution.value.set(1 / Math.max(1, state.internalWidth), 1 / Math.max(1, state.internalHeight));
      this.uniforms.uCamNear.value = Number.isFinite(camera?.near) ? camera.near : 0.1;
      this.uniforms.uCamFar.value = Number.isFinite(camera?.far) ? camera.far : 30000.0;
      r.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.fsQuad.render(r);
      if (!this.renderToScreen && writeBuffer.samples > 0) {
        r.setRenderTarget(null);
      }
    }
    dispose() {
      this.material.dispose();
      this.fsQuad.dispose();
    }
  }

  class TiltShiftDofPass extends Pass {
    constructor(width, height) {
      super();
      this.needsSwap = false;
      this._halfW = Math.max(1, Math.round(width * 0.5));
      this._halfH = Math.max(1, Math.round(height * 0.5));
      this._rtOpts = {
        type: THREE.HalfFloatType,
        samples: 0,
        depthBuffer: false,
        stencilBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
      };
      // SCAV-54：移轴景深默认关闭且按需懒分配 RT，关闭态零显存占用
      this.halfRtA = null;
      this.halfRtB = null;

      const sharedVert = /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = vec4(position.xy, 0.0, 1.0);
        }
      `;

      // Pass 1：半分辨率水平远景散焦 + 3D 线性深度前景隔离加权（杜绝清晰高楼/215m高空战机向后景渗色）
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
          // 前景像素(sc≈0)权重压至 0.015，彻底阻断清晰建筑与高空固定翼向背景溢晕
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

      // Pass 2：半分辨率垂直远景散焦（沿用 Pass 1 编码在 alpha 中的远景 CoC 继续保持前景隔离）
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

      this.blurUniformsH = {
        tInput: { value: null },
        tSceneDepth: { value: depthCopyTarget ? depthCopyTarget.depthTexture : null },
        uTexelStep: { value: new THREE.Vector2(1 / this._halfW, 0) },
        uCameraNear: { value: camera.near },
        uCameraFar: { value: camera.far },
        uFocusDist: { value: 380.0 },
        uFarStartM: { value: 12.0 },
        uFarEndM: { value: 55.0 },
      };
      this.blurUniformsV = {
        tInput: { value: null },
        uTexelStep: { value: new THREE.Vector2(0, 1 / this._halfH) },
      };
      this.blurMatH = new THREE.ShaderMaterial({
        uniforms: this.blurUniformsH,
        depthTest: false,
        depthWrite: false,
        vertexShader: sharedVert,
        fragmentShader: blurFragH,
      });
      this.blurMatV = new THREE.ShaderMaterial({
        uniforms: this.blurUniformsV,
        depthTest: false,
        depthWrite: false,
        vertexShader: sharedVert,
        fragmentShader: blurFragV,
      });
      this.blurQuadH = new FullScreenQuad(this.blurMatH);
      this.blurQuadV = new FullScreenQuad(this.blurMatV);

      // Pass 3：全屏仅远景 3D 深度自然合成（前景/中景/底部/高空飞机 CoC=0 零损耗直出，远景深度保护三段过渡 + 极轻空气透视薄雾）
      this.compUniforms = {
        tDiffuse: { value: null },
        tBlur: { value: null },
        tSceneDepth: { value: depthCopyTarget ? depthCopyTarget.depthTexture : null },
        uInvResolution: { value: new THREE.Vector2(1 / Math.max(1, width), 1 / Math.max(1, height)) },
        uCameraNear: { value: camera.near },
        uCameraFar: { value: camera.far },
        uFocusDist: { value: 380.0 },
        uFarStartM: { value: 12.0 },
        uFarEndM: { value: 55.0 },
        uHeightAtten: { value: 1.0 },
        uFarHazeStrength: { value: 0.035 },
        uFarHazeColor: { value: new THREE.Color(0.68, 0.76, 0.84) },
      };
      this.compMat = new THREE.ShaderMaterial({
        uniforms: this.compUniforms,
        depthTest: false,
        depthWrite: false,
        vertexShader: sharedVert,
        fragmentShader: /* glsl */ `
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
            // 所有前景、中景、底部战场及高空固定翼(linearDepth <= focusDist + farStartM)直接 100% 锐利直出
            if (coc <= 0.004) {
              gl_FragColor = sharpTex;
              return;
            }

            vec3 color = sharpTex.rgb;
            vec3 wideBlur = scvSanitizeHdr3(texture2D(tBlur, vUv).rgb);

            // 深度保护 5-tap 中景微柔过渡，避免远景边缘拉扯到清晰高楼/飞机轮廓（使用 textureLod 消除 D3D11 warning X3595）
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

            // 极轻微远景空气透视薄雾（仅随真实远景深度渐显，让散焦与自然大气空间融为一体）
            if (uFarHazeStrength > 0.001) {
              color = mix(color, uFarHazeColor, clamp(coc * uFarHazeStrength, 0.0, 0.12));
            }

            gl_FragColor = vec4(color, sharpTex.a);
          }
        `,
      });
      this.compQuad = new FullScreenQuad(this.compMat);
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
      if (this.halfRtA) {
        this.halfRtA.dispose();
        this.halfRtA = null;
      }
      if (this.halfRtB) {
        this.halfRtB.dispose();
        this.halfRtB = null;
      }
    }
    setSize(width, height) {
      this._halfW = Math.max(1, Math.round(width * 0.5));
      this._halfH = Math.max(1, Math.round(height * 0.5));
      if (this.halfRtA) this.halfRtA.setSize(this._halfW, this._halfH);
      if (this.halfRtB) this.halfRtB.setSize(this._halfW, this._halfH);
    }
    render(r, writeBuffer, readBuffer) {
      const active = isDofActive();
      this.needsSwap = active;
      if (!active) {
        if (state.dofMode === 'off' && (this.halfRtA || this.halfRtB)) {
          this._releaseHalfTargets();
        }
        return;
      }
      this._ensureHalfTargets();
      const modeSpec = dofCfg.modes?.[state.dofMode] || dofCfg.modes?.soft || {
        blurSpread: 0.48,
        farStartRatio: 0.28,
        farEndRatio: 1.08,
        farHazeStrength: 0.055,
        farHazeColor: 0x86a1bb,
      };
      const atten = computeDofHeightAtten();
      const spread = (modeSpec.blurSpread ?? 0.58) * (0.5 + 0.5 * atten);
      const hw = Math.max(1, this.halfRtA.width);
      const hh = Math.max(1, this.halfRtA.height);
      const focusDist = camera.position.distanceTo(state.center);
      const halfH = Math.max(10, Math.abs(camera.top - camera.bottom) * 0.5);
      // 48° 正交俯角下，屏幕顶边缘地面相对屏幕中心地面的视线深度增量 = halfH / tan(TILT)
      const farSpanDepth = halfH / Math.tan(TILT);
      const farStartM = farSpanDepth * (modeSpec.farStartRatio ?? 0.22);
      const farEndM = Math.max(farStartM + 6.0, farSpanDepth * (modeSpec.farEndRatio ?? 1.08));

      // Pass 1：半分辨率水平远景散焦（附带深度隔离防前景溢晕）
      this.blurUniformsH.tInput.value = readBuffer.texture;
      this.blurUniformsH.tSceneDepth.value = depthCopyTarget.depthTexture;
      this.blurUniformsH.uTexelStep.value.set(spread / hw, 0);
      this.blurUniformsH.uCameraNear.value = camera.near;
      this.blurUniformsH.uCameraFar.value = camera.far;
      this.blurUniformsH.uFocusDist.value = focusDist;
      this.blurUniformsH.uFarStartM.value = farStartM;
      this.blurUniformsH.uFarEndM.value = farEndM;
      r.setRenderTarget(this.halfRtA);
      this.blurQuadH.render(r);

      // Pass 2：半分辨率垂直远景散焦
      this.blurUniformsV.tInput.value = this.halfRtA.texture;
      this.blurUniformsV.uTexelStep.value.set(0, spread / hh);
      r.setRenderTarget(this.halfRtB);
      this.blurQuadV.render(r);

      // Pass 3：全屏仅远景 3D 深度自然合成
      this.compUniforms.tDiffuse.value = readBuffer.texture;
      this.compUniforms.tBlur.value = this.halfRtB.texture;
      this.compUniforms.tSceneDepth.value = depthCopyTarget.depthTexture;
      this.compUniforms.uInvResolution.value.set(1 / Math.max(1, state.internalWidth), 1 / Math.max(1, state.internalHeight));
      this.compUniforms.uCameraNear.value = camera.near;
      this.compUniforms.uCameraFar.value = camera.far;
      this.compUniforms.uFocusDist.value = focusDist;
      this.compUniforms.uFarStartM.value = farStartM;
      this.compUniforms.uFarEndM.value = farEndM;
      this.compUniforms.uHeightAtten.value = atten;
      this.compUniforms.uFarHazeStrength.value = modeSpec.farHazeStrength ?? 0.035;
      if (Number.isFinite(modeSpec.farHazeColor)) {
        this.compUniforms.uFarHazeColor.value.setHex(modeSpec.farHazeColor);
      } else {
        this.compUniforms.uFarHazeColor.value.setRGB(0.68, 0.76, 0.84);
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

  const opaqueScenePass = new OpaqueScenePass();
  const vfxOverlayPass = new VfxOverlayPass();
  const fogOfWarPass = new FogOfWarPass();
  const heatShimmerPass = new HeatShimmerPass();
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(state.internalWidth, state.internalHeight),
    ppCfg.bloomStrength ?? 0.46,
    ppCfg.bloomRadius ?? 0.36,
    ppCfg.bloomThreshold ?? 1.35,
  );
  // SCAV-13：在 Bloom 高亮提取入口注入 NaN/Inf 熔断，杜绝单像素异常经 5 级降采样高斯模糊雪崩染黑整屏
  if (bloomPass.materialHighPassFilter?.fragmentShader && !bloomPass.materialHighPassFilter.fragmentShader.includes('scvSanitizeHdr4')) {
    bloomPass.materialHighPassFilter.fragmentShader = bloomPass.materialHighPassFilter.fragmentShader
      .replace('void main() {', `${SCV_HDR_SANITIZE_GLSL}\nvoid main() {`)
      .replace(
        'vec4 texel = texture2D( tDiffuse, vUv );',
        'vec4 texel = scvSanitizeHdr4( texture2D( tDiffuse, vUv ) );',
      );
    bloomPass.materialHighPassFilter.needsUpdate = true;
  }
  const tiltShiftDofPass = new TiltShiftDofPass(state.internalWidth, state.internalHeight);
  const outputPass = new OutputPass();
  const dioramaGradePass = new TacticalDioramaGradePass(
    state.internalWidth,
    state.internalHeight,
    depthCopyTarget ? depthCopyTarget.depthTexture : null,
    dioramaGradeCfg,
  );
  composer.addPass(opaqueScenePass);
  composer.addPass(vfxOverlayPass);
  composer.addPass(fogOfWarPass);
  composer.addPass(heatShimmerPass);
  composer.addPass(bloomPass);
  composer.addPass(tiltShiftDofPass);
  composer.addPass(outputPass);
  composer.addPass(dioramaGradePass);

  let lastComposerWidth = Math.max(1, Math.round(state.internalWidth));
  let lastComposerHeight = Math.max(1, Math.round(state.internalHeight));
  if (composer._pixelRatio !== RENDER_STYLE_BASELINE.webgl.pixelRatio) {
    composer.setPixelRatio(RENDER_STYLE_BASELINE.webgl.pixelRatio);
  }

  function resizeDepthTargets(rw, rh) {
    if (!isWebGL2) return;
    const w = Math.max(1, rw);
    const h = Math.max(1, rh);
    const oldDepths = new Set([
      composer.renderTarget1?.depthTexture,
      composer.renderTarget2?.depthTexture,
      depthCopyTarget?.depthTexture,
    ]);
    for (const dt of oldDepths) {
      if (dt) dt.dispose();
    }
    if (composer.renderTarget1) composer.renderTarget1.depthTexture = createSceneDepthTexture(w, h);
    if (composer.renderTarget2) {
      composer.renderTarget2.samples = 0;
      composer.renderTarget2.depthTexture = createSceneDepthTexture(w, h);
    }
    if (depthCopyTarget) {
      depthCopyTarget.depthTexture = createSceneDepthTexture(w, h);
      depthCopyTarget.setSize(w, h);
    }
    if (rt.v.shimmerMaskTarget) {
      const [sw, sh] = getShimmerMaskDims(w, h);
      rt.v.shimmerMaskTarget.setSize(sw, sh);
    }
    depthTargetsInitialized = false;
  }

  function resizeComposer(w, h) {
    const rw = Math.max(1, Math.round(w));
    const rh = Math.max(1, Math.round(h));
    if (rw === lastComposerWidth && rh === lastComposerHeight) return false;
    lastComposerWidth = rw;
    lastComposerHeight = rh;
    resizeDepthTargets(rw, rh);
    // EffectComposer.setSize 内部已按当前 pixelRatio(1) 统一分发至所有 pass（含 bloomPass / tiltShiftDofPass），无需 3 次重复重建
    composer.setSize(rw, rh);
    return true;
  }

  function syncLinearOutputMode(useLinear) {
    if (lastLinearPipelineState === useLinear) return;
    lastLinearPipelineState = useLinear;
    rt.v.activeVfxEngineRef?.setBloomLinearMode?.(useLinear);
    rt.v.activeTransportAirdropRef?.setLinearOutput?.(useLinear);
    rt.outskirtsSkirt?.userData?.outskirtsController?.setLinearOutput?.(useLinear);
    if (typeof rt.foliageSystem !== 'undefined') {
      rt.foliageSystem?.setLinearOutput?.(useLinear);
    }
  }

  function renderMainScene() {
    if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
    // 正常帧、手动单步及画幅切换都按本次主相机与共享动画时钟更新外围。
    rt.outskirtsSkirt?.userData?.outskirtsController?.updateFrame({
      camera, center: state.center, span: state.span, internalHeight: state.internalHeight,
      nowSec: rt.sharedTransitionUniforms?.uWindTime.value ?? 0,
      heroUnits: rt.v.activeCombatSystemRef?.heroUnits,
      transportAirdrop: rt.v.activeTransportAirdropRef,
    });
    syncVfxSunDirection();
    renderer.setRenderTarget(null);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, state.internalWidth, state.internalHeight);
    const useComposer = shouldUseComposer();
    syncLinearOutputMode(useComposer);
    const fogSnapForFrame = (state.fogEnabled && !state.editorMode && !isAirLabMode)
      ? rt.v.activeCombatSystemRef?.getFogSnapshot?.()
      : null;
    if (rt.v.activeTerrainUniformsRef) {
      if (useComposer) {
        rt.v.activeTerrainUniformsRef.uFogEnabled.value = 0.0;
      } else if (fogSnapForFrame && fogSnapForFrame.enabled && fogOfWarPass.syncTexturesFromSnapshot(fogSnapForFrame)) {
        rt.v.activeTerrainUniformsRef.uFogPrevTex.value = fogOfWarPass.fogPrevTex;
        rt.v.activeTerrainUniformsRef.uFogCurrTex.value = fogOfWarPass.fogCurrTex;
        rt.v.activeTerrainUniformsRef.uFogBlendT.value = fogSnapForFrame.blendT;
        rt.v.activeTerrainUniformsRef.uFogEnabled.value = 1.0;
      } else {
        rt.v.activeTerrainUniformsRef.uFogEnabled.value = 0.0;
      }
    }
    if (rt.v.activeVfxEngineRef?.craterSystem) {
      const craterFogReveal = !state.fogEnabled || state.editorMode || isAirLabMode || Boolean(isHordeLabMode && !hordeLabInitSimFog);
      rt.v.activeVfxEngineRef.craterSystem.syncFogSnapshot(fogSnapForFrame, craterFogReveal, Boolean(useComposer && isFogPassActive()));
      if (typeof rt.foliageSystem !== 'undefined') {
        rt.foliageSystem?.grassField?.syncCraterZonesFromSystem?.(rt.v.activeVfxEngineRef.craterSystem, state.center);
      }
    }
    if (useComposer) {
      bloomPass.enabled = Boolean(state.bloomEnabled && !rt.v.sensorRendering);
      const gradeOn = isDioramaGradeActive();
      dioramaGradePass.enabled = gradeOn;
      if (gradeOn) {
        if (depthCopyTarget?.depthTexture) {
          dioramaGradePass.setDepthTexture(depthCopyTarget.depthTexture);
        }
        dioramaGradePass.syncFrameParams({
          camera,
          focusCenter: state.center,
          internalHeight: state.internalHeight,
          dofActive: isDofActive(),
          dofModeSpec: dofCfg.modes?.[state.dofMode] || dofCfg.modes?.soft,
          dofAtten: computeDofHeightAtten(),
          tiltRad: TILT,
        });
      }
      // 锁定每帧入口缓冲职责：renderTarget1(4x MSAA) 专用于 OpaqueScenePass，renderTarget2(单采样) 专用于 VFX/HeatShimmer/Bloom/DoF/DioramaGrade
      composer.readBuffer = composer.renderTarget1;
      composer.writeBuffer = composer.renderTarget2;
      composer.render();
    } else {
      bloomPass.enabled = false;
      const ve = rt.v.activeVfxEngineRef;
      if (isWebGL2 && depthCopyTarget && hasActiveVfxToOverlay()) {
        const prevVfxVis = ve.vfxRoot.visible;
        const prevShadowAuto = renderer.shadowMap.autoUpdate;
        try {
          ve.vfxRoot.visible = false;
          renderer.setRenderTarget(depthCopyTarget);
          renderer.render(scene, camera);
          const opaqueDc = renderer.info.render.calls;
          ve.vfxRoot.visible = prevVfxVis;
          ve.setSceneDepth(depthCopyTarget.depthTexture, camera, state.internalWidth, state.internalHeight);
          renderer.shadowMap.autoUpdate = false;
          renderer.setRenderTarget(null);
          renderer.render(scene, camera);
          const totalDc = renderer.info.render.calls;
          state.lastOpaqueDrawCalls = opaqueDc;
          state.lastVfxOverlayDrawCalls = Math.max(0, totalDc - opaqueDc);
        } finally {
          renderer.shadowMap.autoUpdate = prevShadowAuto;
          ve.vfxRoot.visible = prevVfxVis;
          ve.setSceneDepth(null);
          renderer.setRenderTarget(null);
        }
      } else {
        renderer.render(scene, camera);
        state.lastOpaqueDrawCalls = renderer.info.render.calls;
        state.lastVfxOverlayDrawCalls = 0;
      }
    }
  }

  rt._vfxSunDirTmp = _vfxSunDirTmp;
  rt.bloomPass = bloomPass;
  rt.composer = composer;
  rt.depthCopyTarget = depthCopyTarget;
  rt.dioramaGradePass = dioramaGradePass;
  rt.fogOfWarPass = fogOfWarPass;
  rt.heatShimmerPass = heatShimmerPass;
  rt.isWebGL2 = isWebGL2;
  rt.mainRenderTarget = mainRenderTarget;
  rt.tiltShiftDofPass = tiltShiftDofPass;
  rt.fn.computeDofHeightAtten = computeDofHeightAtten;
  rt.fn.hasActiveHeatShimmer = hasActiveHeatShimmer;
  rt.fn.isDioramaGradeActive = isDioramaGradeActive;
  rt.fn.isDofActive = isDofActive;
  rt.fn.isFogPassActive = isFogPassActive;
  rt.fn.renderMainScene = renderMainScene;
  rt.fn.resizeComposer = resizeComposer;
  rt.fn.shouldUseComposer = shouldUseComposer;
  rt.fn.syncLinearOutputMode = syncLinearOutputMode;
  rt.fn.syncVfxSunDirection = syncVfxSunDirection;
}
