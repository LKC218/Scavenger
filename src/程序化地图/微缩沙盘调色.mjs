/**
 * Scavenger A1 冷硬微缩军事沙盘正式后期调色与深度立体增强 Pass（TacticalDioramaGradePass）。
 *
 * 唯一配置源：src/程序化地图/渲染基线.mjs (RENDER_STYLE_BASELINE.postprocess.dioramaGrade)。
 * 挂载于 EffectComposer 末端（OutputPass 之后，sRGB 感知空间），零额外 3D 重绘：
 * 1. 正交二阶深度差分（平地斜坡二阶导数恒为 0）：精准补充墙根接地 AO、屋檐凸棱微亮边与极克制微轮廓；
 * 2. 与 TiltShiftDofPass 同源的 CoC 远景散焦衰减：焦平面战区 100% 锐利，远景奶油虚焦区自动退场杜绝硬边穿帮；
 * 3. 军武色彩治理：高饱和彩桶软抑艳（自动豁免炮火爆炸高光）、草地去荧光绿、柏油暗灰微压沉、冷影暖阳分离与极轻暗角；
 * 4. 关闭移轴景深时自动补入单层极轻冷空气透视，开启移轴景深时由 TiltShiftDofPass 统一承载远景雾，杜绝双重叠雾。
 */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { RENDER_STYLE_BASELINE } from './渲染基线.mjs';

const DEFAULT_GRADE = RENDER_STYLE_BASELINE.postprocess.dioramaGrade;

export class TacticalDioramaGradePass extends Pass {
  constructor(width, height, depthTexture = null, config = DEFAULT_GRADE) {
    super();
    const cfg = config || DEFAULT_GRADE;
    this.enabled = cfg.enabled !== false;
    this.needsSwap = true;

    const shadowTint = cfg.shadowTint || [-0.018, 0.002, 0.032];
    const highlightTint = cfg.highlightTint || [1.03, 1.00, 0.95];

    this.uniforms = {
      tDiffuse: { value: null },
      tSceneDepth: { value: depthTexture || null },
      uInvResolution: { value: new THREE.Vector2(1 / Math.max(1, width), 1 / Math.max(1, height)) },
      uCameraNear: { value: 0.1 },
      uCameraFar: { value: 30000.0 },
      uFocusDist: { value: 380.0 },
      uWorldPerPxY: { value: 0.15 },
      uFarSpanDepth: { value: 65.0 },
      uDofFadeActive: { value: 1.0 },
      uDofFarStartM: { value: 18.0 },
      uDofFarEndM: { value: 70.0 },
      uDofHeightAtten: { value: 1.0 },
      uOutlineStrength: { value: cfg.outlineStrength ?? 0.13 },
      uCreaseHighlight: { value: cfg.creaseHighlight ?? 0.16 },
      uGroundAo: { value: cfg.groundAo ?? 0.36 },
      uGreenTame: { value: cfg.greenTame ?? 0.48 },
      uAutumnShift: { value: cfg.autumnShift ?? 0.12 },
      uVibranceCap: { value: cfg.vibranceCap ?? 0.56 },
      uAsphaltDarken: { value: cfg.asphaltDarken ?? 0.22 },
      uContrast: { value: cfg.contrast ?? 1.08 },
      uSaturation: { value: cfg.saturation ?? 0.93 },
      uVignette: { value: cfg.vignette ?? 0.08 },
      uFarHazeWhenNoDof: { value: cfg.farHazeWhenNoDof ?? 0.10 },
      uShadowTint: { value: new THREE.Vector3(shadowTint[0], shadowTint[1], shadowTint[2]) },
      uHighlightTint: { value: new THREE.Vector3(highlightTint[0], highlightTint[1], highlightTint[2]) },
      uOutlineColor: { value: new THREE.Color(cfg.outlineColor ?? 0x1c2126) },
      uHazeColor: { value: new THREE.Color(cfg.hazeColor ?? 0x86a1bb) },
    };

    this.material = new THREE.ShaderMaterial({
      name: 'ScavengerTacticalDioramaGradeShader',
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
        uniform vec2 uInvResolution;
        uniform float uCameraNear;
        uniform float uCameraFar;
        uniform float uFocusDist;
        uniform float uWorldPerPxY;
        uniform float uFarSpanDepth;
        uniform float uDofFadeActive;
        uniform float uDofFarStartM;
        uniform float uDofFarEndM;
        uniform float uDofHeightAtten;
        uniform float uOutlineStrength;
        uniform float uCreaseHighlight;
        uniform float uGroundAo;
        uniform float uGreenTame;
        uniform float uAutumnShift;
        uniform float uVibranceCap;
        uniform float uAsphaltDarken;
        uniform float uContrast;
        uniform float uSaturation;
        uniform float uVignette;
        uniform float uFarHazeWhenNoDof;
        uniform vec3 uShadowTint;
        uniform vec3 uHighlightTint;
        uniform vec3 uOutlineColor;
        uniform vec3 uHazeColor;
        varying vec2 vUv;

        float linearDepthAt(vec2 uv) {
          float rawD = texture2D(tSceneDepth, clamp(uv, vec2(0.0005), vec2(0.9995))).r;
          return mix(uCameraNear, uCameraFar, rawD);
        }

        void main() {
          vec4 baseTex = texture2D(tDiffuse, vUv);
          vec3 col = baseTex.rgb;
          float rawC = texture2D(tSceneDepth, clamp(vUv, vec2(0.0005), vec2(0.9995))).r;

          // 1) 正交线性深度接地 AO + 屋檐微棱 + 极克制轮廓（随移轴 CoC 平滑退场，杜绝虚焦区硬边穿帮）
          if (rawC < 0.9998) {
            float dC = mix(uCameraNear, uCameraFar, rawC);
            float dL = linearDepthAt(vUv + vec2(-uInvResolution.x, 0.0));
            float dR = linearDepthAt(vUv + vec2(uInvResolution.x, 0.0));
            float dU = linearDepthAt(vUv + vec2(0.0, uInvResolution.y));
            float dD = linearDepthAt(vUv + vec2(0.0, -uInvResolution.y));

            float lap = (0.5 * (dL + dR) - dC) + (0.5 * (dU + dD) - dC);
            float unitScale = max(0.45, uWorldPerPxY * 1.15);

            float silMetric = max(lap, 0.0);
            float silMask = smoothstep(unitScale * 0.95, unitScale * 2.85, silMetric);
            float outerDrop = max(-lap, 0.0);
            float outerOutline = smoothstep(unitScale * 0.90, unitScale * 2.50, outerDrop);
            float creaseMask = smoothstep(unitScale * 0.28, unitScale * 1.15, silMetric) * (1.0 - silMask * 0.55);
            float aoMask = smoothstep(unitScale * 0.16, unitScale * 0.95, outerDrop) * (1.0 - outerOutline * 0.35);

            float baseLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
            float emissiveProtect = 1.0 - smoothstep(0.82, 0.98, baseLuma);

            float dofEdgeFade = 1.0;
            if (uDofFadeActive > 0.5) {
              float dofCoc = smoothstep(uDofFarStartM, uDofFarEndM, dC - uFocusDist) * uDofHeightAtten;
              dofEdgeFade = 1.0 - smoothstep(0.06, 0.62, dofCoc);
            }
            float edgeWeight = emissiveProtect * dofEdgeFade;

            col += mix(vec3(0.16, 0.17, 0.18), col * 0.35 + vec3(0.08), 0.5) * (creaseMask * uCreaseHighlight * edgeWeight);
            col *= (1.0 - aoMask * uGroundAo * 0.44 * edgeWeight);
            float edgeMix = clamp(outerOutline * uOutlineStrength * 0.82 + silMask * uOutlineStrength * 0.16, 0.0, 0.84);
            col = mix(col, uOutlineColor, edgeMix * edgeWeight);

            // 仅在关闭移轴景深时补一层极轻冷空气薄雾；开启移轴时由 TiltShiftDofPass 统一承载，杜绝双重叠雾
            if (uDofFadeActive < 0.5 && uFarHazeWhenNoDof > 0.001) {
              float farT = smoothstep(uFarSpanDepth * 0.14, uFarSpanDepth * 1.15, dC - uFocusDist);
              col = mix(col, uHazeColor, clamp(farT * uFarHazeWhenNoDof, 0.0, 0.24) * emissiveProtect);
            }
          }

          // 2) 高饱和玩具杂物软抑艳（治好彩色油桶塑料感，同时豁免炮火/爆炸高光）
          float luma0 = dot(col, vec3(0.2126, 0.7152, 0.0722));
          float maxC = max(col.r, max(col.g, col.b));
          float minC = min(col.r, min(col.g, col.b));
          float sat = (maxC - minC) / max(0.001, maxC);
          float excessSat = smoothstep(0.42, 0.82, sat) * (1.0 - smoothstep(0.76, 0.95, luma0));
          col = mix(col, vec3(luma0) * 0.92 + col * 0.08, excessSat * uVibranceCap * 0.65);

          // 3) 生态草地去荧光绿 + 极轻秋意移色
          float greenDom = clamp((col.g - max(col.r, col.b) * 0.90) * 3.4, 0.0, 1.0);
          float warmGreen = clamp((col.g + col.r * 0.45 - col.b * 1.35) * 1.4, 0.0, 1.0) * greenDom;
          vec3 militaryOlive = vec3(col.r * 0.86 + col.g * 0.07, col.g * 0.82, col.b * 0.94 + col.g * 0.09);
          col = mix(col, militaryOlive, warmGreen * uGreenTame);
          vec3 autumnDry = vec3(col.r * 1.06 + col.g * 0.14, col.g * 0.84 + col.r * 0.04, col.b * 0.90 + col.g * 0.05);
          col = mix(col, autumnDry, greenDom * uAutumnShift * 0.78);

          // 4) 柏油/灰面微压沉（提升沙色与军绿载具在停机坪/道路上的清晰跳脱度）
          float maxC2 = max(col.r, max(col.g, col.b));
          float minC2 = min(col.r, min(col.g, col.b));
          float chroma = maxC2 - minC2;
          float neutralMask = (1.0 - smoothstep(0.04, 0.16, chroma)) * smoothstep(0.18, 0.62, luma0) * (1.0 - smoothstep(0.76, 0.92, luma0));
          col *= (1.0 - neutralMask * uAsphaltDarken * 0.32);

          // 5) 冷暖分离影调与极克制收边暗角
          float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = mix(vec3(luma), col, uSaturation);
          col = (col - 0.5) * uContrast + 0.5;
          col += uShadowTint * (1.0 - smoothstep(0.05, 0.58, luma));
          col *= mix(vec3(1.0), uHighlightTint, smoothstep(0.45, 0.95, luma));
          vec2 dv = (vUv - 0.5) * vec2(1.15, 1.0);
          col *= (1.0 - smoothstep(0.32, 0.86, length(dv)) * uVignette * 0.52);

          gl_FragColor = vec4(clamp(col, 0.0, 1.0), baseTex.a);
        }
      `,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  setDepthTexture(depthTexture) {
    this.uniforms.tSceneDepth.value = depthTexture || null;
  }

  setSize(width, height) {
    this.uniforms.uInvResolution.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
  }

  syncFrameParams({ camera, focusCenter, internalHeight, dofActive, dofModeSpec, dofAtten, tiltRad = (48 * Math.PI) / 180 }) {
    const u = this.uniforms;
    const h = Math.max(1, internalHeight || 680);
    const halfH = Math.max(10, Math.abs(camera.top - camera.bottom) * 0.5);
    const farSpanDepth = halfH / Math.tan(tiltRad);
    u.uCameraNear.value = camera.near;
    u.uCameraFar.value = camera.far;
    u.uFocusDist.value = camera.position.distanceTo(focusCenter);
    u.uWorldPerPxY.value = (halfH * 2.0) / h;
    u.uFarSpanDepth.value = farSpanDepth;

    const dofOn = Boolean(dofActive);
    u.uDofFadeActive.value = dofOn ? 1.0 : 0.0;
    if (dofOn) {
      const fStart = farSpanDepth * (dofModeSpec?.farStartRatio ?? 0.28);
      const fEnd = Math.max(fStart + 6.0, farSpanDepth * (dofModeSpec?.farEndRatio ?? 1.08));
      u.uDofFarStartM.value = fStart;
      u.uDofFarEndM.value = fEnd;
      u.uDofHeightAtten.value = Number.isFinite(dofAtten) ? dofAtten : 1.0;
    } else {
      u.uDofHeightAtten.value = 0.0;
    }
  }

  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tDiffuse.value = readBuffer.texture;
    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this.fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear(renderer.autoClearColor, renderer.autoClearDepth, renderer.autoClearStencil);
      this.fsQuad.render(renderer);
    }
  }

  dispose() {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
