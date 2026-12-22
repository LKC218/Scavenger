/**
 * Scavenger 6 机型空运投送动画审核台（/dev/airdrop-lab）：
 *
 * - 严格锁定 540p + A1 冷硬微缩沙盘渲染基线（stylized-540p-v1 / a1-tactical-diorama-v2）；
 * - 100% 挂载真实 Airbase 9km 地图底座（`真实机场地图底座.mjs`：2m 精高程、12 层生态、道面与标线、建筑机库、3D 树林与草丛）
 *   并补全 WebGL2 单采样 `depthCopyTarget` 深度拷贝、完整 `TacticalDioramaGradePass`、按需 `TiltShiftDofPass` 与 A1 晴空渐变球；
 * - 100% 复用正式空投、旋翼吊运、彩色信标、载具动效与可选挂载空间音效模块，零代码拷贝；
 * - 提供 4 处真实测试地点、Alt+左键 / 快捷选落点、默认隐藏标尺杆与轨迹线（可一键开启）、建筑/植被净空隐藏开关、
 *   6 档审核镜头（含 `tandem_front` 双机重吊居中）、三段快进与 F8 开发者测试面板 3 个专属调优分页。
 */

import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createEscStack } from '@ui/controls';
import {
  RENDER_STYLE_BASELINE,
  applyStylized540pCanvas,
  layoutAspectFrameBox,
} from './渲染基线.mjs';
import { TacticalDioramaGradePass } from './微缩沙盘调色.mjs';
import {
  AIRDROP_LAB_TEST_SITES,
  AIRDROP_LAB_SITE_ORDER,
  DEFAULT_AIRBASE_BOUNDS,
  SCV_HDR_SANITIZE_GLSL,
  computeLabBoundsForDropPoint,
  patchThreeZeroNormalGuard,
  createA1GradientSkyDome,
  createTiltShiftDofPass,
  createRealAirbaseMapStage,
} from './真实机场地图底座.mjs';
import { ProceduralVehicleLoader } from '../程序化载具/载具流式加载器.mjs';
import { createStylizedVehicleEnvMaps } from '../程序化载具/载具风格化材质.mjs';
import {
  TransportAirdropController,
  DEFAULT_AIRDROP_ANIMATION_TUNING,
  AIRDROP_ANIMATION_PROFILE_KEYS,
} from './运输机空投.mjs';
import {
  MAX_TOTAL_AIRDROP_FLIGHTS,
  sampleEgressPolyline,
} from './空投编组规则.mjs';
import {
  VehicleSpatialAudioController,
  AirEventAudioEngine,
} from './载具空间音效.mjs';
import { mountDevPanelEntry } from '../调试面板/引导入口.mjs';

patchThreeZeroNormalGuard(THREE);

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

const TEMPLATE_SLUGS = Object.freeze([
  'US_C17_GLOBEMASTER',
  'US_C130_SuperHercules',
  'US_MV-22_b',
  'US_CV-22_b',
  'US_CH53K',
  'US_CH53',
  'US_Ch47',
  'US_MH47',
  'US_M1A2SEP2',
  'US_STRYKER_ICV',
  'US_LAV25',
  'US_LMTV',
  'US_HMMWV_gmv',
  'US_HMMWV_BASE',
  'US_IFAV',
]);

export const CAMERA_PRESET_LABELS = Object.freeze({
  free: '自由视角',
  rts_540p: '实战 RTS 540p',
  follow_34: '侧 3/4 特写',
  belly_sling: '机腹吊索特写',
  ramp_rear: '尾跳板低位特写',
  tandem_front: '双机重吊居中',
  egress_top: '顶部折返轨迹',
});

const PROFILE_LABELS = Object.freeze({
  c17: 'C-17 重型伞降',
  c130: 'C-130 战术伞降',
  v22: 'V-22 鱼鹰倾转',
  ch53: 'CH-53 长索重吊',
  ch47: 'CH-47F 双钩外挂',
  mh47: 'MH-47G 特战机降',
});

const $ = id => document.getElementById(id);
const viewportEl = $('airdrop-lab-viewport');
const stageEl = $('airdrop-lab-stage');
const loadingEl = $('airdrop-lab-loading');
const loadingPctEl = $('airdrop-lab-loading-pct');
const loadingStageEl = $('airdrop-lab-loading-stage');
const loadingFillEl = $('airdrop-lab-loading-fill');
const focusBadgeEl = $('airdrop-lab-focus-badge');
const phaseBadgeEl = $('airdrop-lab-phase-badge');
const metricsEl = $('airdrop-lab-metrics');
const camBadgeEl = $('airdrop-lab-cam-badge');
const topbarHostEl = $('airdrop-lab-topbar-host');

const escStack = createEscStack();

const defaultSite = AIRDROP_LAB_TEST_SITES.apron_hangar;
const labState = {
  ready: false,
  mapFullPrecisionReady: false,
  paused: false,
  timeScale: 1.0,
  autoLoop: false,
  autoLoopIdleSec: 0,
  spawnRangeM: 350,
  cameraPreset: 'free',
  cameraFollow: false,
  aspect: 'full',
  focusedProfile: 'ch53',
  selectedVariantByProfile: {
    c17: 'US_C17_GLOBEMASTER',
    c130: 'US_C130_SuperHercules',
    v22: 'US_MV-22_b',
    ch53: 'US_CH53K',
    ch47: 'US_Ch47',
    mh47: 'US_MH47',
  },
  siteId: defaultSite.id,
  dropPoint: { x: defaultSite.x, z: defaultSite.z },
  pickDropPointMode: false,
  showTrajectories: false,
  showRulers: false,
  showBuildings: true,
  showFoliage: true,
  dofMode: 'off',
  audioEnabled: false,
  lastScenario: null,
  simClock: 0,
  unitSeq: 0,
  runtimeFrameErrors: 0,
  lastFrameError: null,
  fps: 0,
  drawCalls: 0,
};

function setLoadingProgress(stageText, pct) {
  const clamped = Math.max(2, Math.min(100, Math.round(Number(pct) || 0)));
  if (loadingStageEl && stageText) loadingStageEl.textContent = stageText;
  if (loadingPctEl) loadingPctEl.textContent = `${clamped}%`;
  if (loadingFillEl) loadingFillEl.style.width = `${clamped}%`;
}

// ==================== 1. 540p A1 WebGL2 深度拷贝 + 微缩沙盘后处理管线 ====================
const ppCfg = RENDER_STYLE_BASELINE.postprocess;
const lightCfg = RENDER_STYLE_BASELINE.lighting;
const gradeCfg = ppCfg.dioramaGrade;

const renderer = new THREE.WebGLRenderer({
  antialias: RENDER_STYLE_BASELINE.webgl.antialias,
  powerPreference: 'high-performance',
  preserveDrawingBuffer: true,
});
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = RENDER_STYLE_BASELINE.webgl.exposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stageEl.appendChild(renderer.domElement);

const initSpec = applyStylized540pCanvas(
  renderer,
  labState.aspect,
  viewportEl.clientWidth || window.innerWidth,
  viewportEl.clientHeight || window.innerHeight,
);

const isWebGL2 = Boolean(renderer.capabilities.isWebGL2);
const msaaSamples = isWebGL2 ? (ppCfg.msaaSamples ?? 2) : 0;
const envMaps = createStylizedVehicleEnvMaps(renderer);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x86a1bb);
if (envMaps?.envMap) {
  scene.environment = envMaps.envMap;
  scene.environmentIntensity = 0.44;
}

const skyDome = createA1GradientSkyDome({ THREE });
scene.add(skyDome.mesh);

const camera = new THREE.OrthographicCamera(-45, 45, 25.3125, -25.3125, 1.0, 16000);
const sunDirVec = new THREE.Vector3(...lightCfg.sunDir).normalize();

const hemiLight = new THREE.HemisphereLight(lightCfg.hemiSky, lightCfg.hemiGround, lightCfg.hemiIntensity);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(lightCfg.sunColor, lightCfg.sunIntensity);
sunLight.position.copy(sunDirVec).multiplyScalar(260);
sunLight.castShadow = true;
const shadowMapDim = Math.max(512, Number(ppCfg.shadowMapSize) || 1024);
sunLight.shadow.mapSize.set(shadowMapDim, shadowMapDim);
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 900;
sunLight.shadow.camera.left = -90;
sunLight.shadow.camera.right = 90;
sunLight.shadow.camera.top = 90;
sunLight.shadow.camera.bottom = -90;
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.04;
scene.add(sunLight, sunLight.target);

function createSceneDepthTexture(w, h) {
  const dt = new THREE.DepthTexture(Math.max(1, w), Math.max(1, h), THREE.UnsignedIntType);
  dt.format = THREE.DepthFormat;
  dt.minFilter = THREE.NearestFilter;
  dt.magFilter = THREE.NearestFilter;
  dt.generateMipmaps = false;
  return dt;
}

let currentDrawSpec = initSpec;
const mainRenderTarget = new THREE.WebGLRenderTarget(
  currentDrawSpec.width,
  currentDrawSpec.height,
  {
    type: THREE.HalfFloatType,
    samples: msaaSamples,
    depthBuffer: true,
    stencilBuffer: false,
    resolveDepthBuffer: true,
    depthTexture: isWebGL2 ? createSceneDepthTexture(currentDrawSpec.width, currentDrawSpec.height) : null,
  },
);
mainRenderTarget.texture.name = 'AirdropLab540pHdrRT';

const depthCopyTarget = isWebGL2
  ? new THREE.WebGLRenderTarget(currentDrawSpec.width, currentDrawSpec.height, {
      type: THREE.UnsignedByteType,
      samples: 0,
      depthBuffer: true,
      stencilBuffer: false,
      depthTexture: createSceneDepthTexture(currentDrawSpec.width, currentDrawSpec.height),
    })
  : null;

const composer = new EffectComposer(renderer, mainRenderTarget);
composer.setPixelRatio(1);
if (isWebGL2 && composer.renderTarget2) {
  composer.renderTarget2.samples = 0;
  composer.renderTarget2.depthBuffer = true;
  composer.renderTarget2.stencilBuffer = false;
  composer.renderTarget2.depthTexture = createSceneDepthTexture(currentDrawSpec.width, currentDrawSpec.height);
}

let depthTargetsInitialized = false;
let lastSceneDrawCalls = 0;

class OpaqueWithDepthCopyPass extends Pass {
  constructor() {
    super();
    this.clear = true;
    this.needsSwap = false;
  }

  render(r, writeBuffer, readBuffer) {
    const canSplit = Boolean(isWebGL2 && depthCopyTarget && readBuffer?.depthTexture && writeBuffer?.depthTexture);
    this.needsSwap = canSplit;
    r.setRenderTarget(this.renderToScreen ? null : readBuffer);
    if (this.clear) r.clear(r.autoClearColor, r.autoClearDepth, r.autoClearStencil);
    r.render(scene, camera);
    lastSceneDrawCalls = r.info.render.calls;
    if (canSplit) {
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
      r.setRenderTarget(null);
    }
  }
}

const opaquePass = new OpaqueWithDepthCopyPass();
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(currentDrawSpec.width, currentDrawSpec.height),
  ppCfg.bloomStrength ?? 0.46,
  ppCfg.bloomRadius ?? 0.36,
  ppCfg.bloomThreshold ?? 1.35,
);
if (bloomPass.materialHighPassFilter?.fragmentShader && !bloomPass.materialHighPassFilter.fragmentShader.includes('scvSanitizeHdr4')) {
  bloomPass.materialHighPassFilter.fragmentShader = bloomPass.materialHighPassFilter.fragmentShader
    .replace('void main() {', `${SCV_HDR_SANITIZE_GLSL}\nvoid main() {`)
    .replace(
      'vec4 texel = texture2D( tDiffuse, vUv );',
      'vec4 texel = scvSanitizeHdr4( texture2D( tDiffuse, vUv ) );',
    );
  bloomPass.materialHighPassFilter.needsUpdate = true;
}

const tiltShiftDofPass = createTiltShiftDofPass({
  THREE,
  Pass,
  FullScreenQuad,
  width: currentDrawSpec.width,
  height: currentDrawSpec.height,
  depthTexture: depthCopyTarget ? depthCopyTarget.depthTexture : null,
  camera,
});
const outputPass = new OutputPass();
const gradePass = new TacticalDioramaGradePass(
  currentDrawSpec.width,
  currentDrawSpec.height,
  depthCopyTarget ? depthCopyTarget.depthTexture : null,
  gradeCfg,
);

composer.addPass(opaquePass);
composer.addPass(bloomPass);
composer.addPass(tiltShiftDofPass);
composer.addPass(outputPass);
composer.addPass(gradePass);

function resizeDepthTargets(w, h) {
  if (!isWebGL2) return;
  const rw = Math.max(1, Math.round(w));
  const rh = Math.max(1, Math.round(h));
  const oldSet = new Set([
    composer.renderTarget1?.depthTexture,
    composer.renderTarget2?.depthTexture,
    depthCopyTarget?.depthTexture,
  ]);
  for (const dt of oldSet) {
    dt?.dispose?.();
  }
  if (composer.renderTarget1) composer.renderTarget1.depthTexture = createSceneDepthTexture(rw, rh);
  if (composer.renderTarget2) {
    composer.renderTarget2.samples = 0;
    composer.renderTarget2.depthTexture = createSceneDepthTexture(rw, rh);
  }
  if (depthCopyTarget) {
    depthCopyTarget.depthTexture = createSceneDepthTexture(rw, rh);
    depthCopyTarget.setSize(rw, rh);
  }
  depthTargetsInitialized = false;
}

function syncStageSize() {
  const vw = viewportEl.clientWidth || window.innerWidth;
  const vh = viewportEl.clientHeight || Math.max(240, window.innerHeight - 46);
  const spec = applyStylized540pCanvas(renderer, labState.aspect, vw, vh);
  const changed = spec.width !== currentDrawSpec.width || spec.height !== currentDrawSpec.height;
  currentDrawSpec = spec;
  viewportEl.dataset.aspect = labState.aspect;

  if (labState.aspect === 'full') {
    stageEl.style.width = `${vw}px`;
    stageEl.style.height = `${vh}px`;
  } else {
    const box = layoutAspectFrameBox(spec.ratio, vw, vh);
    stageEl.style.width = `${box.width}px`;
    stageEl.style.height = `${box.height}px`;
  }

  if (changed) {
    resizeDepthTargets(spec.width, spec.height);
    composer.setSize(spec.width, spec.height);
    bloomPass.setSize?.(spec.width, spec.height);
    tiltShiftDofPass.setSize?.(spec.width, spec.height);
    gradePass.setSize?.(spec.width, spec.height);
  }
}

// ==================== 2. 真实地图底座代理、高度标尺、落点脉冲环与 3D 轨迹叠加 ====================
let mapStage = null;

function safeTerrainYAt(x, z) {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
  if (mapStage?.support) {
    const y = mapStage.support.safeHeightAt(x, z);
    return Number.isFinite(y) ? y : 0;
  }
  return 0;
}

const terrainSupport = {
  safeHeightAt: safeTerrainYAt,
  heightAt: safeTerrainYAt,
};

// 高度标尺杆组（随当前测试落点自动重定位并贴合真实地形高程，默认隐藏）
const heightRulerGroup = new THREE.Group();
heightRulerGroup.name = 'airdrop_lab_height_rulers';
scene.add(heightRulerGroup);

function buildHeightRulers() {
  const mastH = 84;
  const mastMat = new THREE.MeshStandardMaterial({ color: 0x45505c, roughness: 0.65, metalness: 0.35 });
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, mastH, 8), mastMat);
  mast.position.set(0, mastH * 0.5, 0);
  heightRulerGroup.add(mast);

  const ticks = [
    { h: 1.75, label: '1.75m MH-47G', color: 0xe2a83a },
    { h: 9.0, label: '9.0m CH-47索', color: 0x4cc9a6 },
    { h: 13.5, label: '13.5m CH-53索', color: 0x62b4eb },
    { h: 22.0, label: '22m CH-47悬停', color: 0x4cc9a6 },
    { h: 28.0, label: '28m CH-53悬停', color: 0x62b4eb },
    { h: 80.0, label: '80m C-130投高', color: 0xa28ce2 },
  ];

  for (const tk of ticks) {
    const barMat = new THREE.MeshBasicMaterial({ color: tk.color });
    const bar = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.14, 0.14), barMat);
    bar.position.set(-1.9, tk.h, 0);
    heightRulerGroup.add(bar);

    const lblCv = document.createElement('canvas');
    lblCv.width = 256;
    lblCv.height = 48;
    const lctx = lblCv.getContext('2d');
    lctx.fillStyle = 'rgba(13, 15, 22, 0.86)';
    lctx.fillRect(0, 4, 256, 40);
    lctx.strokeStyle = '#' + tk.color.toString(16).padStart(6, '0');
    lctx.lineWidth = 2;
    lctx.strokeRect(2, 6, 252, 36);
    lctx.fillStyle = '#e8ecf2';
    lctx.font = 'bold 21px "Cascadia Mono", Consolas, monospace';
    lctx.textAlign = 'center';
    lctx.textBaseline = 'middle';
    lctx.fillText(tk.label, 128, 25);

    const lblTex = new THREE.CanvasTexture(lblCv);
    lblTex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({
      map: lblTex,
      transparent: true,
      depthWrite: false,
      color: 0xd8dde4,
    }));
    sp.position.set(-4.2, tk.h, 0);
    sp.scale.set(6.4, 1.2, 1);
    heightRulerGroup.add(sp);
  }
}

function syncHeightRulerPosition(dx, dz) {
  const rx = dx - 32;
  const rz = dz - 12;
  const ry = safeTerrainYAt(rx, rz);
  heightRulerGroup.position.set(rx, ry, rz);
}

buildHeightRulers();
syncHeightRulerPosition(labState.dropPoint.x, labState.dropPoint.z);

// 2.2s 脉冲落点指示环（切换地点或 Alt+左键选点时瞬时闪现提示，之后自动消隐保持纯净画面）
const dropPingGroup = new THREE.Group();
dropPingGroup.name = 'airdrop_lab_drop_ping';
dropPingGroup.visible = false;
const dropRingMat = new THREE.MeshBasicMaterial({
  color: 0xf0d372,
  transparent: true,
  opacity: 0.85,
  side: THREE.DoubleSide,
  depthWrite: false,
});
const dropRingMesh = new THREE.Mesh(new THREE.RingGeometry(3.4, 4.3, 36).rotateX(-Math.PI / 2), dropRingMat);
const dropCoreMesh = new THREE.Mesh(new THREE.RingGeometry(0.45, 0.95, 20).rotateX(-Math.PI / 2), dropRingMat);
dropPingGroup.add(dropRingMesh, dropCoreMesh);
scene.add(dropPingGroup);

let dropPingUntilMs = 0;
function triggerDropPing(x, z) {
  const gy = safeTerrainYAt(x, z);
  dropPingGroup.position.set(x, gy + 0.18, z);
  dropPingUntilMs = performance.now() + 2200;
  dropPingGroup.visible = true;
}

function updateDropPingVisual(nowMs) {
  if (!dropPingGroup.visible) return;
  const remainMs = dropPingUntilMs - nowMs;
  if (remainMs <= 0) {
    dropPingGroup.visible = false;
    return;
  }
  const t = 1 - remainMs / 2200;
  const pulse = 1 + 0.16 * Math.sin(t * Math.PI * 5);
  dropRingMesh.scale.set(pulse, 1, pulse);
  dropRingMat.opacity = 0.85 * Math.max(0, 1 - t * t);
}

// 3D 轨迹 / 折返样条叠加层（严格预分配池，热路径零分配，默认隐藏）
const trajectoryOverlayGroup = new THREE.Group();
trajectoryOverlayGroup.name = 'airdrop_lab_trajectory_overlay';
scene.add(trajectoryOverlayGroup);

const MAX_POLYLINE_PTS = 280;
const trajectorySlots = [];
for (let i = 0; i < MAX_TOTAL_AIRDROP_FLIGHTS; i += 1) {
  const approachArr = new Float32Array(4 * 3);
  const approachGeo = new THREE.BufferGeometry();
  const approachAttr = new THREE.BufferAttribute(approachArr, 3);
  approachAttr.setUsage(THREE.DynamicDrawUsage);
  approachGeo.setAttribute('position', approachAttr);
  approachGeo.setDrawRange(0, 0);
  const approachLine = new THREE.Line(
    approachGeo,
    new THREE.LineBasicMaterial({ color: 0xd6a642, transparent: true, opacity: 0.78 }),
  );
  approachLine.frustumCulled = false;

  const egressArr = new Float32Array(MAX_POLYLINE_PTS * 3);
  const egressGeo = new THREE.BufferGeometry();
  const egressAttr = new THREE.BufferAttribute(egressArr, 3);
  egressAttr.setUsage(THREE.DynamicDrawUsage);
  egressGeo.setAttribute('position', egressAttr);
  egressGeo.setDrawRange(0, 0);
  const egressMat = new THREE.LineBasicMaterial({ color: 0x3ec4a8, transparent: true, opacity: 0.88 });
  const egressLine = new THREE.Line(egressGeo, egressMat);
  egressLine.frustumCulled = false;

  trajectoryOverlayGroup.add(approachLine, egressLine);
  trajectorySlots.push({
    approachLine,
    approachAttr,
    approachArr,
    egressLine,
    egressAttr,
    egressArr,
    egressMat,
    lastPlanRef: null,
    lastEgressPtCount: 0,
  });
}

function updateTrajectoryOverlay(flights) {
  trajectoryOverlayGroup.visible = Boolean(labState.showTrajectories);
  if (!labState.showTrajectories) return;

  for (let i = 0; i < trajectorySlots.length; i += 1) {
    const slot = trajectorySlots[i];
    const fl = flights[i];
    if (!fl) {
      slot.approachLine.visible = false;
      slot.egressLine.visible = false;
      slot.lastPlanRef = null;
      continue;
    }

    const firstDrop = fl.drops?.find(d => !d.released) || fl.drops?.[0] || null;
    if (firstDrop && !fl.isEgressing) {
      const a = slot.approachArr;
      const gy = safeTerrainYAt(firstDrop.targetPos.x, firstDrop.targetPos.z);
      a[0] = fl.pos.x; a[1] = fl.pos.y; a[2] = fl.pos.z;
      a[3] = firstDrop.targetPos.x; a[4] = fl.pos.y; a[5] = firstDrop.targetPos.z;
      a[6] = firstDrop.targetPos.x; a[7] = gy + 0.25; a[8] = firstDrop.targetPos.z;
      slot.approachAttr.needsUpdate = true;
      slot.approachLine.geometry.setDrawRange(0, 3);
      slot.approachLine.visible = true;
    } else {
      slot.approachLine.visible = false;
    }

    if (fl.isEgressing && fl.egressPlan) {
      if (slot.lastPlanRef !== fl.egressPlan) {
        slot.lastPlanRef = fl.egressPlan;
        const stepSec = Math.max(0.18, (fl.egressPlan.totalDurationSec || 12) / (MAX_POLYLINE_PTS - 4));
        const pts = sampleEgressPolyline(fl.egressPlan, stepSec);
        const count = Math.min(MAX_POLYLINE_PTS, pts.length);
        const arr = slot.egressArr;
        for (let k = 0; k < count; k += 1) {
          const p = pts[k];
          arr[k * 3] = p.x;
          arr[k * 3 + 1] = Math.max(safeTerrainYAt(p.x, p.z) + 2, p.y);
          arr[k * 3 + 2] = p.z;
        }
        slot.lastEgressPtCount = count;
        slot.egressAttr.needsUpdate = true;
        slot.egressMat.color.setHex(fl.aircraftClass === 'fixed_wing' ? 0x67b6e8 : 0x45c8a2);
      }
      slot.egressLine.geometry.setDrawRange(0, slot.lastEgressPtCount);
      slot.egressLine.visible = slot.lastEgressPtCount > 1;
    } else {
      slot.egressLine.visible = false;
      slot.lastPlanRef = null;
    }
  }
}

// ==================== 3. 资产/真图全精度一次预载与空运/音效控制器 ====================
const vehLoader = new ProceduralVehicleLoader(renderer, {
  mode: 'archive',
  archiveBaseUrl: '/v3',
  baseUrl: '/v2',
  stylePreset: 'miniature_sand',
  envMap: envMaps?.envMap || null,
  width: currentDrawSpec.width,
  height: currentDrawSpec.height,
});

const assetCache = new Map();
const airdropRoot = new THREE.Group();
airdropRoot.name = 'airdrop_lab_world_root';
scene.add(airdropRoot);

const unitNodes = new Map();

const spatialAudio = new VehicleSpatialAudioController({
  THREE,
  scene,
  camera,
  enabled: false,
  volume: 0.72,
});
const airAudio = new AirEventAudioEngine(spatialAudio);
const audioCombatStub = { heroUnits: [], selectedIds: new Set() };

const transportAirdrop = new TransportAirdropController({
  THREE,
  root: airdropRoot,
  support: terrainSupport,
  linearOutput: true,
  sunDir: sunDirVec,
  windConfig: { speedMps: 6.5, dirDeg: 35.4, gustStrength: 0.70, flutterGain: 1.0 },
  getBounds: () => computeLabBoundsForDropPoint(
    labState.dropPoint.x,
    labState.dropPoint.z,
    labState.spawnRangeM,
    mapStage?.bounds || DEFAULT_AIRBASE_BOUNDS,
  ),
  loadVehicleTemplate: (slug) => assetCache.get(slug) || null,
  getUnitWorldPos: (uid) => unitNodes.get(uid)?.node?.position || null,
  onPayloadRelease: (uid) => {
    const rec = unitNodes.get(uid);
    if (!rec) return null;
    rec.node.visible = true;
    return { unit: { id: uid, meta: rec.meta }, node: rec.node };
  },
  onPayloadTouchdown: (uid, pos, yaw) => {
    const rec = unitNodes.get(uid);
    if (rec?.node) {
      rec.node.position.set(pos.x, pos.y, pos.z);
      rec.node.rotation.set(0, yaw, 0);
      rec.node.visible = true;
    }
  },
  onAirdropEvent: (evtType, spec, pos, meta = {}) => {
    if (!labState.audioEnabled) return;
    try {
      if (evtType === 'scheduled') airAudio?.preloadAirdropAudio?.()?.catch?.(() => {});
      else if (evtType === 'drogue_release' || evtType === 'lapes_extract_release') airAudio?.triggerAirdropRelease?.(pos, spec);
      else if (evtType === 'disreef') airAudio?.triggerAirdropDisreef?.(pos, spec, meta);
      else if (evtType === 'retro_ignite') airAudio?.triggerAirdropRetroIgnite?.(pos, spec, meta);
      else if (evtType === 'touchdown' || evtType === 'cutaway_touchdown') airAudio?.triggerAirdropTouchdown?.(pos, spec, { retroEnabled: meta?.retroEnabled !== false });
      else if (evtType === 'cargo_touchdown') airAudio?.triggerCargoTouchdown?.(pos, spec, meta);
      else if (evtType === 'sling_unhook') airAudio?.triggerSlingUnhook?.(pos, spec, meta);
      else if (evtType === 'heli_ramp_deploy') airAudio?.triggerHeliRampDeploy?.(pos, spec, meta);
      else if (evtType === 'tiltrotor_convert') airAudio?.triggerTiltrotorConvert?.(pos, spec, meta);
      else if (evtType === 'airdrop_egress_climb') airAudio?.triggerAirdropClimb?.(pos, spec, meta);
    } catch {
      // 音效不阻断动画审核主循环
    }
  },
});

spatialAudio.setExtraAudioUnitsProvider(() => transportAirdrop.getAudioEntities());

const tryUnlockLabAudio = () => {
  if (labState.audioEnabled && !spatialAudio.runtime?.unlocked) {
    spatialAudio.unlockByGesture?.();
  }
};
window.addEventListener('pointerdown', tryUnlockLabAudio, { capture: true, passive: true });
window.addEventListener('keydown', tryUnlockLabAudio, { capture: true, passive: true });

let mapPct = 4;
let vehDone = 0;
const syncCombinedProgress = (label) => {
  const vehPct = (vehDone / TEMPLATE_SLUGS.length) * 28;
  const totalPct = Math.min(99, mapPct * 0.72 + vehPct);
  setLoadingProgress(label, totalPct);
};

const assetsReadyPromise = (async () => {
  try {
    const mapPromise = createRealAirbaseMapStage({
      THREE,
      renderer,
      scene,
      camera,
      onProgress: (code, label, pct) => {
        mapPct = pct;
        syncCombinedProgress(`${code} · ${label}`);
      },
    }).then((stage) => {
      mapStage = stage;
      labState.mapFullPrecisionReady = true;
      focusDropPoint({ span: 96, angleDeg: 32, tiltDeg: 30, render: false });
      syncHeightRulerPosition(labState.dropPoint.x, labState.dropPoint.z);
    });

    const vehPromise = (async () => {
      await vehLoader.loadIndex();
      await vehLoader.ensureFarBase();
      await Promise.all(TEMPLATE_SLUGS.map(async (slug) => {
        const [parsed, meta] = await Promise.all([
          vehLoader.loadVehicleLod(slug, 0).catch(() => vehLoader.loadVehicleLod(slug, 1)),
          vehLoader.loadVehicleMeta(slug).catch(() => null),
        ]);
        if (parsed?.scene) {
          assetCache.set(slug, { parsed, meta });
        }
        vehDone += 1;
        syncCombinedProgress(`载具装配 ${vehDone}/${TEMPLATE_SLUGS.length}（${slug}）`);
      }));
    })();

    await Promise.all([mapPromise, vehPromise]);
    setLoadingProgress('04/04 · 预编译首帧着色器并揭幕…', 100);
    labState.ready = true;
    renderNow();
  } finally {
    labState.ready = true;
    if (loadingEl) loadingEl.hidden = true;
  }
})();

function spawnUnitRecord(uid, slug) {
  const asset = assetCache.get(slug);
  const wrap = new THREE.Group();
  wrap.name = `lab_unit_${uid}`;
  wrap.rotation.order = 'YXZ';
  if (asset?.parsed?.scene) {
    const align = new THREE.Group();
    align.rotation.y = Math.PI;
    align.add(asset.parsed.scene.clone(true));
    wrap.add(align);
  }
  wrap.visible = false;
  airdropRoot.add(wrap);
  unitNodes.set(uid, { node: wrap, meta: asset?.meta || null });
  return uid;
}

function disposeUnitRecord(uid) {
  const rec = unitNodes.get(uid);
  if (!rec) return;
  rec.node?.removeFromParent?.();
  rec.node?.traverse?.(obj => {
    if (!obj?.isMesh) return;
    obj.geometry?.dispose?.();
    if (Array.isArray(obj.material)) obj.material.forEach(m => m?.dispose?.());
    else obj.material?.dispose?.();
  });
  unitNodes.delete(uid);
}

function clearAll() {
  transportAirdrop.clearAllFlights();
  for (const uid of Array.from(unitNodes.keys())) {
    disposeUnitRecord(uid);
  }
  labState.autoLoopIdleSec = 0;
  updateTrajectoryOverlay([]);
  updateTelemetryBadges();
}

// ==================== 4. 6 机型与全特种/双机/双车导演编排 ====================
const SCENARIO_PRESETS = Object.freeze({
  c17: { slug: 'US_M1A2SEP2', iconKind: 'mbt', deployCategory: 'armor', preferredTier: 'c17', focusProfile: 'c17', defaultYaw: 1.15 },
  c130: { slug: 'US_STRYKER_ICV', iconKind: 'ifv', deployCategory: 'recon_ifv', preferredTier: 'c130', focusProfile: 'c130', defaultYaw: 1.15 },
  v22: { slug: 'US_IFAV', iconKind: 'recon', deployCategory: 'recon_ifv', preferredTier: 'v22', focusProfile: 'v22', defaultYaw: 1.25 },
  ch53: { slug: 'US_LAV25', iconKind: 'ifv', deployCategory: 'recon_ifv', preferredTier: 'ch53', focusProfile: 'ch53', defaultYaw: 1.20 },
  ch47: { slug: 'US_LMTV', iconKind: 'supply', deployCategory: 'supply', preferredTier: 'ch47', focusProfile: 'ch47', defaultYaw: 1.20 },
  mh47: { slug: 'US_HMMWV_gmv', iconKind: 'recon', deployCategory: 'recon_ifv', preferredTier: 'ch47', focusProfile: 'mh47', forceModelSlug: 'US_MH47', defaultYaw: 1.20 },
  c130_lapes: { slug: 'US_M1A2SEP2', iconKind: 'mbt', deployCategory: 'armor', preferredTier: 'c130', focusProfile: 'c130', defaultYaw: 1.15 },
  v22_tandem: { slug: 'US_STRYKER_ICV', iconKind: 'ifv', deployCategory: 'recon_ifv', preferredTier: 'v22', focusProfile: 'v22', defaultYaw: 1.25 },
  ch53_tandem: { slug: 'US_M1A2SEP2', iconKind: 'mbt', deployCategory: 'armor', preferredTier: 'ch53', focusProfile: 'ch53', defaultYaw: 1.20 },
  ch47_tandem: { slug: 'US_M1A2SEP2', iconKind: 'mbt', deployCategory: 'armor', preferredTier: 'ch47', focusProfile: 'ch47', defaultYaw: 1.20 },
  ch53_twin: { slug: 'US_IFAV', iconKind: 'recon', deployCategory: 'recon_ifv', preferredTier: 'ch53', focusProfile: 'ch53', count: 2, defaultYaw: 1.20 },
  ch47_twin: { slug: 'US_IFAV', iconKind: 'recon', deployCategory: 'recon_ifv', preferredTier: 'ch47', focusProfile: 'ch47', count: 2, defaultYaw: 1.20 },
});

function nextUnitId(tag) {
  labState.unitSeq += 1;
  return `lab_${tag}_${labState.unitSeq}`;
}

async function launchScenario(profileOrMode, options = {}) {
  await assetsReadyPromise;
  const keepExisting = Boolean(options.keepExisting);
  if (!keepExisting) {
    clearAll();
  }
  labState.autoLoopIdleSec = 0;
  const modeKey = String(profileOrMode || 'ch53').trim().toLowerCase();
  const recOpts = { ...options };
  labState.lastScenario = { mode: modeKey, options: recOpts };

  const cx = Number.isFinite(Number(options.x)) ? Number(options.x) : labState.dropPoint.x;
  const cz = Number.isFinite(Number(options.z)) ? Number(options.z) : labState.dropPoint.z;

  if (modeKey === 'five_mix') {
    const yaw = Number.isFinite(Number(options.customYaw)) ? Number(options.customYaw) : Math.PI * 0.5;
    const scale = Math.max(0.32, labState.spawnRangeM / 900);
    const results = [];
    const spawnOne = (profile, dx, dz) => {
      const cfg = SCENARIO_PRESETS[profile];
      const tx = cx + dx;
      const tz = cz + dz;
      const uid = nextUnitId(profile);
      spawnUnitRecord(uid, cfg.slug);
      const res = transportAirdrop.scheduleAirdrop({
        unitId: uid,
        slug: cfg.slug,
        iconKind: cfg.iconKind,
        deployCategory: cfg.deployCategory,
        preferredTier: cfg.preferredTier,
        forceModelSlug: labState.selectedVariantByProfile[profile] || null,
        targetPos: { x: tx, y: safeTerrainYAt(tx, tz), z: tz },
        customYaw: yaw,
        facingYaw: yaw,
        allowMerge: false,
        nowSec: labState.simClock,
      });
      results.push(res);
      return res;
    };
    const advanceSec = (sec) => {
      const steps = Math.max(1, Math.round(sec / 0.05));
      for (let i = 0; i < steps; i += 1) {
        stepSim(0.05, { syncAudio: false });
      }
    };
    spawnOne('ch53', -34, 48);
    spawnOne('ch47', 32, 56);
    advanceSec(4.8 * scale);
    spawnOne('v22', 4, 12);
    advanceSec(1.25 * scale);
    spawnOne('c130', -30, -26);
    advanceSec(0.70 * scale);
    spawnOne('c17', 38, -48);
    labState.focusedProfile = 'v22';
    updateTelemetryBadges();
    return results;
  }

  if (modeKey === 'c130_dual_reverse') {
    labState.focusedProfile = 'c130';
    if (labState.spawnRangeM < 950) {
      labState.spawnRangeM = 950;
    }
    const yaw = Number.isFinite(Number(options.customYaw)) ? Number(options.customYaw) : Math.PI * 0.5;
    const cfg = SCENARIO_PRESETS.c130;
    const u1 = nextUnitId('c130l');
    const u2 = nextUnitId('c130r');
    spawnUnitRecord(u1, cfg.slug);
    spawnUnitRecord(u2, cfg.slug);
    const tx1 = cx - 16;
    const tz1 = cz - 28;
    const tx2 = cx + 16;
    const tz2 = cz + 28;
    const r1 = transportAirdrop.scheduleAirdrop({
      unitId: u1,
      slug: cfg.slug,
      iconKind: cfg.iconKind,
      deployCategory: cfg.deployCategory,
      preferredTier: 'c130',
      forceModelSlug: 'US_C130_SuperHercules',
      targetPos: { x: tx1, y: safeTerrainYAt(tx1, tz1), z: tz1 },
      customYaw: yaw,
      facingYaw: yaw,
      allowMerge: false,
      nowSec: labState.simClock,
    });
    const r2 = transportAirdrop.scheduleAirdrop({
      unitId: u2,
      slug: cfg.slug,
      iconKind: cfg.iconKind,
      deployCategory: cfg.deployCategory,
      preferredTier: 'c130',
      forceModelSlug: 'US_C130_SuperHercules',
      targetPos: { x: tx2, y: safeTerrainYAt(tx2, tz2), z: tz2 },
      customYaw: yaw,
      facingYaw: yaw,
      allowMerge: false,
      nowSec: labState.simClock,
    });
    updateTelemetryBadges();
    return [r1, r2];
  }

  const preset = SCENARIO_PRESETS[modeKey] || SCENARIO_PRESETS.ch53;
  const focusKey = preset.focusProfile || preset.preferredTier || modeKey;
  labState.focusedProfile = focusKey;
  const rawCount = Number.isFinite(Number(options.count)) ? Number(options.count) : (preset.count ?? 1);
  const count = Math.max(1, Math.min(3, Math.floor(rawCount)));
  let vehicleSlug = options.vehicleSlug || preset.slug;
  let iconKind = preset.iconKind;
  let deployCategory = preset.deployCategory;
  if (!options.vehicleSlug) {
    if (modeKey === 'ch47' && count >= 2) {
      vehicleSlug = 'US_IFAV';
      iconKind = 'recon';
      deployCategory = 'recon_ifv';
    } else if (modeKey === 'c130' && count >= 3) {
      vehicleSlug = 'US_LMTV';
      iconKind = 'supply';
      deployCategory = 'supply';
    }
  }
  const forceModelSlug = options.forceModelSlug || preset.forceModelSlug || labState.selectedVariantByProfile[focusKey] || null;
  const siteYaw = modeKey === 'c130_lapes' ? AIRDROP_LAB_TEST_SITES[labState.siteId]?.defaultYaw : null;
  const yaw = Number.isFinite(Number(options.customYaw))
    ? Number(options.customYaw)
    : (Number.isFinite(siteYaw) ? siteYaw : preset.defaultYaw);

  let res;
  if (count > 1) {
    const items = [];
    const dirX = Math.sin(yaw);
    const dirZ = Math.cos(yaw);
    const spacing = (modeKey === 'ch47' || modeKey === 'ch47_twin' || modeKey === 'ch53_twin') ? 16 : 24;
    const half = (count - 1) * 0.5;
    for (let i = 0; i < count; i += 1) {
      const off = (i - half) * spacing;
      const tx = cx + dirX * off;
      const tz = cz + dirZ * off;
      const uid = nextUnitId(modeKey);
      spawnUnitRecord(uid, vehicleSlug);
      items.push({
        unitId: uid,
        slug: vehicleSlug,
        iconKind,
        deployCategory,
        targetPos: { x: tx, y: safeTerrainYAt(tx, tz), z: tz },
        facingYaw: yaw,
      });
    }
    res = transportAirdrop.scheduleAirdropBatch({
      items,
      preferredTier: preset.preferredTier,
      forceModelSlug,
      customYaw: yaw,
      nowSec: labState.simClock,
    });
  } else {
    const uid = nextUnitId(modeKey);
    spawnUnitRecord(uid, vehicleSlug);
    res = transportAirdrop.scheduleAirdrop({
      unitId: uid,
      slug: vehicleSlug,
      iconKind,
      deployCategory,
      preferredTier: preset.preferredTier,
      forceModelSlug,
      targetPos: { x: cx, y: safeTerrainYAt(cx, cz), z: cz },
      facingYaw: yaw,
      customYaw: yaw,
      allowMerge: false,
      nowSec: labState.simClock,
    });
  }
  updateTelemetryBadges();
  return res;
}

async function replayLast() {
  if (!labState.lastScenario) {
    return launchScenario(labState.focusedProfile || 'ch53');
  }
  return launchScenario(labState.lastScenario.mode, labState.lastScenario.options);
}

function stepSim(dtSec, { syncAudio = true } = {}) {
  labState.simClock += dtSec;
  transportAirdrop.update(dtSec, labState.simClock, { camera });
  if (syncAudio && labState.audioEnabled) {
    airAudio.updateAirdropAmbience(
      transportAirdrop.getActiveAirdrops(),
      transportAirdrop.getWindConfig(),
      transportAirdrop.getActiveDownwashSources(),
    );
    airAudio.step(camera.position, camState.span, dtSec, { camera, groundCenter: camCenterTmp });
  }
}

async function fastForwardToStage(stageName, { pauseAfter = false } = {}) {
  await assetsReadyPromise;
  const curFlights = transportAirdrop.getFlightTelemetryList();
  const curDrops = transportAirdrop.getActiveAirdrops();
  if (curFlights.length === 0 && curDrops.length === 0) {
    await replayLast();
  } else if (stageName === 'transition' && curFlights.some(f => f.flightPhase === 'hover_deliver' || f.isEgressing)) {
    await replayLast();
  } else if (stageName === 'deliver' && curFlights.length > 0 && curFlights.every(f => f.isEgressing)) {
    await replayLast();
  }
  const maxSteps = 2400;
  const stepDt = 0.05;
  let reached = false;
  for (let i = 0; i < maxSteps; i += 1) {
    const flights = transportAirdrop.getFlightTelemetryList();
    const drops = transportAirdrop.getActiveAirdrops();
    if (flights.length === 0 && drops.length === 0) break;

    if (stageName === 'transition') {
      const hit = flights.some(f =>
        f.flightPhase === 'transition'
        || f.flightPhase === 'flare'
        || f.flightPhase === 'hover_deliver'
        || f.isEgressing
        || (f.aircraftClass === 'fixed_wing' && f.drops.some(d => !d.released && Math.hypot(d.targetPos.x - f.pos.x, d.targetPos.z - f.pos.z) < 200))
      );
      if (hit) { reached = true; break; }
    } else if (stageName === 'deliver') {
      const hit = flights.some(f => f.flightPhase === 'hover_deliver' && (f.deliveryMode !== 'specops_ramp' || f.rampOpen01 > 0.42))
        || drops.some(d => d.phase === 'inflate' || d.phase === 'descent' || d.phase === 'retro' || d.phase === 'lapes_slide');
      if (hit) { reached = true; break; }
    } else if (stageName === 'egress') {
      const hit = flights.length > 0
        && flights.every(f => f.isEgressing)
        && flights.some(f => (f.flightPhase === 'egress_turn' && f.egressTimeSec >= 2.8) || f.egressTimeSec >= 3.6);
      if (hit) { reached = true; break; }
    }
    stepSim(stepDt, { syncAudio: false });
  }
  if (pauseAfter) {
    setPaused(true);
  }
  updateTelemetryBadges();
  renderNow();
  return reached;
}

// ==================== 5. 自由视角为主、单次对焦构图与可选位置跟随 ====================
const camState = {
  cx: defaultSite.x,
  cy: 3.5,
  cz: defaultSite.z,
  span: 96,
  angleDeg: 32,
  tiltDeg: 30,
};
let lastFollowFlightId = null;
let lastFollowPos = null;
const camCenterTmp = { x: defaultSite.x, y: 0, z: defaultSite.z };

function clampToMapBounds(x, z) {
  const b = mapStage?.bounds || DEFAULT_AIRBASE_BOUNDS;
  const minX = (Number.isFinite(b.minX) ? b.minX : DEFAULT_AIRBASE_BOUNDS.minX) + 40;
  const maxX = (Number.isFinite(b.maxX) ? b.maxX : DEFAULT_AIRBASE_BOUNDS.maxX) - 40;
  const minZ = (Number.isFinite(b.minZ) ? b.minZ : DEFAULT_AIRBASE_BOUNDS.minZ) + 40;
  const maxZ = (Number.isFinite(b.maxZ) ? b.maxZ : DEFAULT_AIRBASE_BOUNDS.maxZ) - 40;
  return {
    x: THREE.MathUtils.clamp(Number.isFinite(x) ? x : camState.cx, minX, maxX),
    z: THREE.MathUtils.clamp(Number.isFinite(z) ? z : camState.cz, minZ, maxZ),
  };
}

function applyCameraPose(pose = {}) {
  const clamped = clampToMapBounds(
    Number.isFinite(Number(pose.cx)) ? Number(pose.cx) : camState.cx,
    Number.isFinite(Number(pose.cz)) ? Number(pose.cz) : camState.cz,
  );
  const groundY = safeTerrainYAt(clamped.x, clamped.z);
  camState.cx = clamped.x;
  camState.cz = clamped.z;
  camState.cy = Math.max(groundY - 2, Number.isFinite(Number(pose.cy)) ? Number(pose.cy) : groundY + 3.5);
  if (Number.isFinite(Number(pose.span))) {
    camState.span = THREE.MathUtils.clamp(Number(pose.span), 10, 1400);
  }
  if (Number.isFinite(Number(pose.angleDeg))) {
    camState.angleDeg = Number(pose.angleDeg);
  }
  if (Number.isFinite(Number(pose.tiltDeg))) {
    camState.tiltDeg = THREE.MathUtils.clamp(Number(pose.tiltDeg), 0, 86);
  }
}

function panCameraHorizontal(dx, dz) {
  const oldGround = safeTerrainYAt(camState.cx, camState.cz);
  const nextPos = clampToMapBounds(camState.cx + dx, camState.cz + dz);
  const newGround = safeTerrainYAt(nextPos.x, nextPos.z);
  camState.cx = nextPos.x;
  camState.cz = nextPos.z;
  camState.cy = Math.max(newGround - 2, camState.cy + (newGround - oldGround));
}

function releaseCameraFollowOnUserMove({ markFree = true, keepFollow = false } = {}) {
  let changed = false;
  if (!keepFollow && labState.cameraFollow) {
    labState.cameraFollow = false;
    lastFollowFlightId = null;
    lastFollowPos = null;
    changed = true;
  }
  if (markFree && labState.cameraPreset !== 'free') {
    labState.cameraPreset = 'free';
    changed = true;
  }
  if (changed) updateTelemetryBadges();
}

function pickTrackedFlight(flights) {
  if (!Array.isArray(flights) || flights.length === 0) return null;
  const focused = flights.find(f => f.profileKey === labState.focusedProfile);
  return focused || flights[0];
}

function computeCameraPresetPose(preset) {
  if (preset === 'free') {
    return { ...camState };
  }
  const flights = transportAirdrop.getFlightTelemetryList();
  const tracked = pickTrackedFlight(flights);
  const dp = labState.dropPoint;
  const dpGroundY = safeTerrainYAt(dp.x, dp.z);

  let baseCx = dp.x;
  let baseCy = dpGroundY + 3.5;
  let baseCz = dp.z;
  let baseSpan = 72;
  let baseAngleDeg = 32;
  let baseTiltDeg = 24;

  if (preset === 'rts_540p') {
    if (flights.length >= 3) {
      let sx = 0; let sy = 0; let sz = 0;
      let minX = Infinity; let maxX = -Infinity;
      let minZ = Infinity; let maxZ = -Infinity;
      for (const fl of flights) {
        sx += fl.pos.x; sy += fl.pos.y; sz += fl.pos.z;
        minX = Math.min(minX, fl.pos.x); maxX = Math.max(maxX, fl.pos.x);
        minZ = Math.min(minZ, fl.pos.z); maxZ = Math.max(maxZ, fl.pos.z);
      }
      const n = flights.length;
      baseCx = sx / n;
      baseCy = Math.max(dpGroundY + 12, Math.min(dpGroundY + 68, (sy / n) * 0.68));
      baseCz = sz / n;
      const spread = Math.max(maxX - minX, maxZ - minZ);
      baseSpan = THREE.MathUtils.clamp(spread * 1.25 + 135, 225, 310);
      baseAngleDeg = 22;
      baseTiltDeg = 24;
    } else if (tracked) {
      baseCx = dp.x + (tracked.pos.x - dp.x) * 0.35;
      baseCy = dpGroundY + 4;
      baseCz = dp.z + (tracked.pos.z - dp.z) * 0.35;
      baseSpan = flights.length > 1 ? 156 : 86;
      baseAngleDeg = 28;
      baseTiltDeg = 38;
    } else {
      baseCx = dp.x;
      baseCy = dpGroundY + 3.5;
      baseCz = dp.z;
      baseSpan = 108;
      baseAngleDeg = 28;
      baseTiltDeg = 42;
    }
  } else if (preset === 'follow_34') {
    if (tracked) {
      baseCx = tracked.pos.x;
      baseCy = Math.max(dpGroundY + 2.5, tracked.pos.y - (tracked.deliveryMode === 'long_sling' ? 5.5 : 2.5));
      baseCz = tracked.pos.z;
      baseSpan = tracked.aircraftClass === 'fixed_wing' ? 76 : 42;
      baseAngleDeg = tracked.yaw * RAD2DEG + 52;
      baseTiltDeg = 20;
    } else {
      baseCx = dp.x;
      baseCy = dpGroundY + 3.5;
      baseCz = dp.z;
      baseSpan = 72;
      baseAngleDeg = 38;
      baseTiltDeg = 24;
    }
  } else if (preset === 'belly_sling') {
    if (tracked) {
      const dropY = tracked.deliveryMode === 'long_sling' ? 9.5 : (tracked.deliveryMode === 'dual_hook_sling' ? 6.0 : 3.2);
      baseCx = tracked.pos.x;
      baseCy = Math.max(dpGroundY + 3.0, tracked.pos.y - dropY);
      baseCz = tracked.pos.z;
      baseSpan = 28;
      baseAngleDeg = tracked.yaw * RAD2DEG + 82;
      baseTiltDeg = 9;
    } else {
      baseCx = dp.x;
      baseCy = dpGroundY + 4.5;
      baseCz = dp.z;
      baseSpan = 34;
      baseAngleDeg = 60;
      baseTiltDeg = 10;
    }
  } else if (preset === 'ramp_rear') {
    if (tracked) {
      const fwdX = Math.sin(tracked.yaw);
      const fwdZ = Math.cos(tracked.yaw);
      baseCx = tracked.pos.x - fwdX * 5.2;
      baseCy = Math.max(dpGroundY + 1.5, tracked.pos.y - 0.6);
      baseCz = tracked.pos.z - fwdZ * 5.2;
      baseSpan = 22;
      baseAngleDeg = tracked.yaw * RAD2DEG + 148;
      baseTiltDeg = 10;
    } else {
      baseCx = dp.x - 5;
      baseCy = dpGroundY + 2.2;
      baseCz = dp.z;
      baseSpan = 28;
      baseAngleDeg = 148;
      baseTiltDeg = 12;
    }
  } else if (preset === 'tandem_front') {
    if (flights.length >= 2) {
      const f0 = flights[0];
      const f1 = flights[1];
      baseCx = (f0.pos.x + f1.pos.x) * 0.5;
      baseCz = (f0.pos.z + f1.pos.z) * 0.5;
      const avgY = (f0.pos.y + f1.pos.y) * 0.5;
      baseCy = Math.max(dpGroundY + 3.5, avgY - 6.5);
      const pairDist = Math.hypot(f1.pos.x - f0.pos.x, f1.pos.z - f0.pos.z);
      baseSpan = THREE.MathUtils.clamp(pairDist * 1.85 + 24, 54, 118);
      baseAngleDeg = f0.yaw * RAD2DEG + 26;
      baseTiltDeg = 16;
    } else if (tracked) {
      baseCx = tracked.pos.x;
      baseCy = Math.max(dpGroundY + 3.0, tracked.pos.y - 4.0);
      baseCz = tracked.pos.z;
      baseSpan = 56;
      baseAngleDeg = tracked.yaw * RAD2DEG + 26;
      baseTiltDeg = 18;
    } else {
      baseCx = dp.x;
      baseCy = dpGroundY + 4.0;
      baseCz = dp.z;
      baseSpan = 64;
      baseAngleDeg = 28;
      baseTiltDeg = 20;
    }
  } else if (preset === 'egress_top') {
    let minX = dp.x - 90; let maxX = dp.x + 90;
    let minZ = dp.z - 90; let maxZ = dp.z + 90;
    for (const fl of flights) {
      minX = Math.min(minX, fl.pos.x); maxX = Math.max(maxX, fl.pos.x);
      minZ = Math.min(minZ, fl.pos.z); maxZ = Math.max(maxZ, fl.pos.z);
      if (fl.egressPlan) {
        minX = Math.min(minX, fl.egressPlan.turnStartX, fl.egressPlan.turnEndX);
        maxX = Math.max(maxX, fl.egressPlan.turnStartX, fl.egressPlan.turnEndX);
        minZ = Math.min(minZ, fl.egressPlan.turnStartZ, fl.egressPlan.turnEndZ);
        maxZ = Math.max(maxZ, fl.egressPlan.turnStartZ, fl.egressPlan.turnEndZ);
      }
    }
    baseCx = (minX + maxX) * 0.5;
    baseCz = (minZ + maxZ) * 0.5;
    baseCy = dpGroundY + 24;
    baseSpan = Math.max(220, Math.min(1150, Math.max(maxX - minX, maxZ - minZ) * 0.92 + 120));
    baseAngleDeg = 18;
    baseTiltDeg = 64;
  }

  return {
    cx: baseCx,
    cy: Math.max(dpGroundY - 2, baseCy),
    cz: baseCz,
    span: THREE.MathUtils.clamp(baseSpan, 10, 1400),
    angleDeg: baseAngleDeg,
    tiltDeg: THREE.MathUtils.clamp(baseTiltDeg, 0, 86),
  };
}

function focusDropPoint({ span = null, angleDeg = null, tiltDeg = null, render = true } = {}) {
  const dp = labState.dropPoint;
  const groundY = safeTerrainYAt(dp.x, dp.z);
  labState.cameraFollow = false;
  labState.cameraPreset = 'free';
  lastFollowFlightId = null;
  lastFollowPos = null;
  applyCameraPose({
    cx: dp.x,
    cy: groundY + 3.5,
    cz: dp.z,
    span: Number.isFinite(Number(span)) ? Number(span) : camState.span,
    angleDeg: Number.isFinite(Number(angleDeg)) ? Number(angleDeg) : camState.angleDeg,
    tiltDeg: Number.isFinite(Number(tiltDeg)) ? Number(tiltDeg) : camState.tiltDeg,
  });
  updateTelemetryBadges();
  if (render) renderNow();
  return { ...camState };
}

function focusTrackedAircraft(preset = 'follow_34') {
  const targetPreset = (preset && preset !== 'free' && Object.hasOwn(CAMERA_PRESET_LABELS, preset))
    ? preset
    : 'follow_34';
  const flights = transportAirdrop.getFlightTelemetryList();
  const tracked = pickTrackedFlight(flights);
  if (!tracked) {
    return focusDropPoint({ span: 72, angleDeg: 38, tiltDeg: 24, render: true });
  }
  labState.cameraFollow = false;
  labState.cameraPreset = targetPreset;
  lastFollowFlightId = null;
  lastFollowPos = null;
  applyCameraPose(computeCameraPresetPose(targetPreset));
  updateTelemetryBadges();
  renderNow();
  return { ...camState };
}

function resetCameraOffsets() {
  return focusDropPoint();
}

function setCameraPreset(preset) {
  if (!Object.hasOwn(CAMERA_PRESET_LABELS, preset)) return labState.cameraPreset;
  if (preset === 'free') {
    releaseCameraFollowOnUserMove({ markFree: true, keepFollow: false });
    renderNow();
    return 'free';
  }
  labState.cameraPreset = preset;
  applyCameraPose(computeCameraPresetPose(preset));
  const tracked = pickTrackedFlight(transportAirdrop.getFlightTelemetryList());
  if (labState.cameraFollow && tracked) {
    lastFollowFlightId = tracked.flightId || tracked.unitId || null;
    lastFollowPos = { x: tracked.pos.x, y: tracked.pos.y, z: tracked.pos.z };
  } else {
    lastFollowFlightId = null;
    lastFollowPos = null;
  }
  updateTelemetryBadges();
  renderNow();
  return preset;
}

function setCameraFollow(flag) {
  const next = Boolean(flag);
  labState.cameraFollow = next;
  if (!next) {
    lastFollowFlightId = null;
    lastFollowPos = null;
  } else {
    const tracked = pickTrackedFlight(transportAirdrop.getFlightTelemetryList());
    if (tracked) {
      const distToTarget = Math.hypot(tracked.pos.x - camState.cx, tracked.pos.z - camState.cz);
      if (distToTarget > camState.span * 0.6) {
        const dpGroundY = safeTerrainYAt(tracked.pos.x, tracked.pos.z);
        applyCameraPose({
          cx: tracked.pos.x,
          cy: Math.max(dpGroundY + 2.5, tracked.pos.y - 3.0),
          cz: tracked.pos.z,
        });
      }
      lastFollowFlightId = tracked.flightId || tracked.unitId || null;
      lastFollowPos = { x: tracked.pos.x, y: tracked.pos.y, z: tracked.pos.z };
    } else {
      lastFollowFlightId = null;
      lastFollowPos = null;
    }
  }
  updateTelemetryBadges();
  renderNow();
  return labState.cameraFollow;
}

function updateCamera() {
  if (labState.cameraFollow) {
    const tracked = pickTrackedFlight(transportAirdrop.getFlightTelemetryList());
    const trackedKey = tracked ? (tracked.flightId || tracked.unitId || tracked.modelSlug) : null;
    if (tracked && trackedKey) {
      if (lastFollowFlightId === trackedKey && lastFollowPos) {
        const dx = tracked.pos.x - lastFollowPos.x;
        const dy = tracked.pos.y - lastFollowPos.y;
        const dz = tracked.pos.z - lastFollowPos.z;
        if (Number.isFinite(dx) && Number.isFinite(dy) && Number.isFinite(dz)) {
          const next = clampToMapBounds(camState.cx + dx, camState.cz + dz);
          const groundY = safeTerrainYAt(next.x, next.z);
          camState.cx = next.x;
          camState.cz = next.z;
          camState.cy = Math.max(groundY - 2, camState.cy + dy);
        }
      }
      lastFollowFlightId = trackedKey;
      lastFollowPos = { x: tracked.pos.x, y: tracked.pos.y, z: tracked.pos.z };
    } else {
      lastFollowFlightId = null;
      lastFollowPos = null;
    }
  }

  const aspect = currentDrawSpec.width / Math.max(1, currentDrawSpec.height);
  const halfH = camState.span * 0.5;
  const halfW = halfH * aspect;
  camera.left = -halfW;
  camera.right = halfW;
  camera.top = halfH;
  camera.bottom = -halfH;
  camera.updateProjectionMatrix();

  const dist = camState.span < 80
    ? Math.max(240, camState.span * 4.5)
    : Math.max(680, camState.span * 1.8);
  const tilt = camState.tiltDeg * DEG2RAD;
  const az = camState.angleDeg * DEG2RAD;
  const horiz = Math.cos(tilt) * dist;
  camera.position.set(
    camState.cx + Math.sin(az) * horiz,
    camState.cy + Math.sin(tilt) * dist,
    camState.cz + Math.cos(az) * horiz,
  );
  camera.lookAt(camState.cx, camState.cy, camState.cz);
  camera.updateMatrixWorld();

  camCenterTmp.x = camState.cx;
  camCenterTmp.y = safeTerrainYAt(camState.cx, camState.cz);
  camCenterTmp.z = camState.cz;

  // 动态收紧 + 纹素对齐太阳阴影视锥，消除近景粗黑影与平移抖影
  const shadowHalf = THREE.MathUtils.clamp(camState.span * 0.95 + 18, 42, 185);
  const texelWorld = (shadowHalf * 2) / shadowMapDim;
  const sx = Math.round(camState.cx / texelWorld) * texelWorld;
  const sz = Math.round(camState.cz / texelWorld) * texelWorld;
  const sy = safeTerrainYAt(sx, sz);
  if (Math.abs(sunLight.shadow.camera.right - shadowHalf) > 0.25) {
    sunLight.shadow.camera.left = -shadowHalf;
    sunLight.shadow.camera.right = shadowHalf;
    sunLight.shadow.camera.top = shadowHalf;
    sunLight.shadow.camera.bottom = -shadowHalf;
    sunLight.shadow.camera.updateProjectionMatrix();
  }
  sunLight.position.set(sx + sunDirVec.x * 260, sy + sunDirVec.y * 260, sz + sunDirVec.z * 260);
  sunLight.target.position.set(sx, sy, sz);
  sunLight.target.updateMatrixWorld();
}

const pickRaycaster = new THREE.Raycaster();
const pickNdc = new THREE.Vector2();
function pickGroundFromClient(clientX, clientY) {
  const rect = renderer.domElement.getBoundingClientRect();
  if (!(rect.width > 0 && rect.height > 0)) return null;
  pickNdc.set(
    ((clientX - rect.left) / rect.width) * 2 - 1,
    -(((clientY - rect.top) / rect.height) * 2 - 1),
  );
  pickRaycaster.setFromCamera(pickNdc, camera);
  const orig = pickRaycaster.ray.origin;
  const dir = pickRaycaster.ray.direction;
  if (!Number.isFinite(dir.y) || Math.abs(dir.y) < 1e-4) return null;
  let hitY = safeTerrainYAt(camState.cx, camState.cz);
  let wx = camState.cx;
  let wz = camState.cz;
  for (let i = 0; i < 4; i += 1) {
    const t = (hitY - orig.y) / dir.y;
    if (!Number.isFinite(t) || t <= 0) return null;
    wx = orig.x + dir.x * t;
    wz = orig.z + dir.z * t;
    hitY = safeTerrainYAt(wx, wz);
  }
  return { x: wx, y: hitY, z: wz };
}

async function setDropPoint(x, z, { siteId = 'custom', focusCamera = true } = {}) {
  await assetsReadyPromise;
  const b = mapStage?.bounds || DEFAULT_AIRBASE_BOUNDS;
  const cx = THREE.MathUtils.clamp(Number(x) || 0, b.minX + 180, b.maxX - 180);
  const cz = THREE.MathUtils.clamp(Number(z) || 0, b.minZ + 180, b.maxZ - 180);
  labState.dropPoint = { x: Number(cx.toFixed(1)), z: Number(cz.toFixed(1)) };
  labState.siteId = siteId;
  syncHeightRulerPosition(labState.dropPoint.x, labState.dropPoint.z);
  triggerDropPing(labState.dropPoint.x, labState.dropPoint.z);
  if (focusCamera) {
    focusDropPoint({
      span: THREE.MathUtils.clamp(camState.span, 48, 220),
      angleDeg: camState.angleDeg,
      tiltDeg: camState.tiltDeg,
      render: false,
    });
  }
  await mapStage?.prepareLocation?.(labState.dropPoint.x, labState.dropPoint.z, Math.max(96, camState.span));
  updateTelemetryBadges();
  renderNow();
  return { ...labState.dropPoint };
}

async function setTestSite(siteId) {
  const site = AIRDROP_LAB_TEST_SITES[siteId];
  if (!site) return null;
  await setDropPoint(site.x, site.z, { siteId: site.id, focusCamera: true });
  return site;
}

function setPickDropPointMode(flag) {
  labState.pickDropPointMode = Boolean(flag);
  if (viewportEl) {
    viewportEl.dataset.pickMode = labState.pickDropPointMode ? 'true' : 'false';
  }
  updateTelemetryBadges();
  return labState.pickDropPointMode;
}

escStack.register(
  'airdrop-lab-pick-drop',
  () => labState.pickDropPointMode,
  () => setPickDropPointMode(false),
);

// 鼠标自由轨道旋转 / 平移 / 滚轮缩放 + Alt+左键 / 选点模式点击选落点
let dragMode = null;
let dragStartX = 0;
let dragStartY = 0;
let pointerDownPos = null;
let pointerDownAlt = false;

renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());
renderer.domElement.addEventListener('pointerdown', e => {
  if (e.button === 0 && (e.altKey || labState.pickDropPointMode)) {
    pointerDownPos = { x: e.clientX, y: e.clientY };
    pointerDownAlt = Boolean(e.altKey || labState.pickDropPointMode);
    return;
  }
  if (e.button === 0) dragMode = 'orbit';
  else if (e.button === 2 || e.button === 1) dragMode = 'pan';
  else return;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  try { renderer.domElement.setPointerCapture(e.pointerId); } catch { /* ignore */ }
});
renderer.domElement.addEventListener('pointermove', e => {
  if (!dragMode) return;
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  if (dragMode === 'orbit') {
    releaseCameraFollowOnUserMove({ markFree: true, keepFollow: true });
    camState.angleDeg -= dx * 0.35;
    camState.tiltDeg = THREE.MathUtils.clamp(camState.tiltDeg + dy * 0.28, 0, 86);
  } else if (dragMode === 'pan') {
    releaseCameraFollowOnUserMove({ markFree: true, keepFollow: false });
    const scale = camState.span / Math.max(200, stageEl.clientHeight || 540);
    const az = camState.angleDeg * DEG2RAD;
    const rightX = Math.cos(az);
    const rightZ = -Math.sin(az);
    const fwdX = -Math.sin(az);
    const fwdZ = -Math.cos(az);
    panCameraHorizontal(-(rightX * dx - fwdX * dy) * scale, -(rightZ * dx - fwdZ * dy) * scale);
  }
});
const endDrag = e => {
  if (pointerDownPos && pointerDownAlt && e.button === 0) {
    const distPx = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    const wasPickMode = labState.pickDropPointMode;
    pointerDownPos = null;
    pointerDownAlt = false;
    if (distPx <= 6) {
      const hit = pickGroundFromClient(e.clientX, e.clientY);
      if (hit) {
        if (wasPickMode) setPickDropPointMode(false);
        void setDropPoint(hit.x, hit.z, { siteId: 'custom', focusCamera: false });
      }
      return;
    }
  }
  pointerDownPos = null;
  pointerDownAlt = false;
  if (!dragMode) return;
  dragMode = null;
  try {
    if (renderer.domElement.hasPointerCapture?.(e.pointerId)) {
      renderer.domElement.releasePointerCapture(e.pointerId);
    }
  } catch { /* ignore */ }
};
renderer.domElement.addEventListener('pointerup', endDrag);
renderer.domElement.addEventListener('pointercancel', endDrag);
renderer.domElement.addEventListener('wheel', e => {
  e.preventDefault();
  const factor = e.deltaY > 0 ? 1.12 : 0.89;
  camState.span = THREE.MathUtils.clamp(camState.span * factor, 10, 1400);
}, { passive: false });

// ==================== 6. 状态控制、空间音效与公开句柄 ====================
function setPaused(flag) {
  labState.paused = Boolean(flag);
  spatialAudio.setPaused(labState.paused);
  updateTelemetryBadges();
  return labState.paused;
}

function setTimeScale(scale) {
  const num = Number(scale);
  if (Number.isFinite(num) && num > 0) {
    labState.timeScale = THREE.MathUtils.clamp(num, 0.05, 4.0);
  }
  updateTelemetryBadges();
  return labState.timeScale;
}

function stepFrames(count = 1) {
  const n = Math.max(1, Math.min(60, Math.floor(Number(count) || 1)));
  setPaused(true);
  const dt = (1 / 60) * labState.timeScale;
  for (let i = 0; i < n; i += 1) {
    stepSim(dt, { syncAudio: false });
  }
  updateTelemetryBadges();
  renderNow();
  return true;
}

function setAudioEnabled(flag, { fromGesture = false } = {}) {
  labState.audioEnabled = Boolean(flag);
  spatialAudio.setEnabled(labState.audioEnabled, { fromGesture });
  if (labState.audioEnabled && fromGesture && !spatialAudio.runtime?.unlocked) {
    spatialAudio.unlockByGesture?.();
  }
  if (labState.audioEnabled) {
    airAudio.preloadAirdropAudio?.()?.catch?.(() => {});
  }
  return labState.audioEnabled;
}

function setShowBuildings(flag) {
  labState.showBuildings = Boolean(flag);
  mapStage?.setShowBuildings?.(labState.showBuildings);
  renderNow();
  return labState.showBuildings;
}

function setShowFoliage(flag) {
  labState.showFoliage = Boolean(flag);
  mapStage?.setShowFoliage?.(labState.showFoliage);
  renderNow();
  return labState.showFoliage;
}

function setDofMode(mode) {
  if (mode === 'off' || mode === 'soft' || mode === 'standard') {
    labState.dofMode = mode;
    tiltShiftDofPass.setMode(mode);
    renderNow();
  }
  return labState.dofMode;
}

function updateTelemetryBadges() {
  const flights = transportAirdrop.getFlightTelemetryList();
  const tracked = pickTrackedFlight(flights);
  if (focusBadgeEl) {
    if (labState.pickDropPointMode) {
      focusBadgeEl.textContent = '请点击真实地图选取投送落点（Esc 取消）';
    } else if (tracked) {
      focusBadgeEl.textContent = `${tracked.label} · ${tracked.flightPhase}`;
    } else {
      focusBadgeEl.textContent = `${PROFILE_LABELS[labState.focusedProfile] || labState.focusedProfile} · 待命`;
    }
  }
  if (phaseBadgeEl) {
    phaseBadgeEl.textContent = `${labState.timeScale.toFixed(2)}× · ${labState.paused ? '已暂停' : '运行中'}`;
    phaseBadgeEl.dataset.tone = labState.paused ? 'warn' : 'safe';
  }
  if (camBadgeEl) {
    const siteName = AIRDROP_LAB_TEST_SITES[labState.siteId]?.label.split(' · ')[0] || `自定义(${Math.round(labState.dropPoint.x)},${Math.round(labState.dropPoint.z)})`;
    const camLabel = labState.cameraFollow
      ? '位置跟随(右键/WASD解锁)'
      : (CAMERA_PRESET_LABELS[labState.cameraPreset] || '自由视角');
    camBadgeEl.textContent = `地点: ${siteName} · 镜头: ${camLabel} · 出生距: ${labState.spawnRangeM}m`;
  }
  if (metricsEl) {
    metricsEl.textContent = `${Math.round(labState.fps)} FPS · ${labState.drawCalls} DC`;
  }
}

function renderNow() {
  heightRulerGroup.visible = Boolean(labState.showRulers);
  updateDropPingVisual(performance.now());
  updateCamera();
  skyDome.syncCamera(camera, camState.tiltDeg);
  mapStage?.syncFrame?.(camCenterTmp, Math.max(96, camState.span), 0.016, performance.now() * 0.001);
  updateTrajectoryOverlay(transportAirdrop.getFlightTelemetryList());

  const safeTiltRad = Math.max(8, camState.tiltDeg) * DEG2RAD;
  tiltShiftDofPass.setMode(labState.dofMode);
  tiltShiftDofPass.setDepthTexture(depthCopyTarget ? depthCopyTarget.depthTexture : null);
  tiltShiftDofPass.syncParams({
    camera,
    focusCenter: camCenterTmp,
    span: camState.span,
    tiltRad: safeTiltRad,
    internalWidth: currentDrawSpec.width,
    internalHeight: currentDrawSpec.height,
  });

  gradePass.enabled = Boolean(isWebGL2 && depthCopyTarget && gradeCfg.enabled !== false);
  if (gradePass.enabled) {
    gradePass.setDepthTexture(depthCopyTarget.depthTexture);
    gradePass.syncFrameParams({
      camera,
      focusCenter: camCenterTmp,
      internalHeight: currentDrawSpec.height,
      dofActive: tiltShiftDofPass.isActive(),
      dofModeSpec: tiltShiftDofPass.getModeSpec(),
      dofAtten: tiltShiftDofPass.computeAtten(),
      tiltRad: safeTiltRad,
    });
  }

  composer.readBuffer = composer.renderTarget1;
  composer.writeBuffer = composer.renderTarget2;
  renderer.info.reset();
  composer.render();
  labState.drawCalls = lastSceneDrawCalls;
}

window.addEventListener('resize', () => {
  syncStageSize();
  renderNow();
});

const heldCamKeys = new Set();
const CAM_MOVE_KEY_CODES = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftLeft', 'ShiftRight',
]);

window.addEventListener('keydown', e => {
  // 滑杆获得焦点时也允许逐层退出。下拉菜单已处理的按键不再转发。
  if (e.defaultPrevented || (!e.repeat && escStack.handleKeydown(e))) return;
  const tag = String(e.target?.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target?.isContentEditable) return;
  if (CAM_MOVE_KEY_CODES.has(e.code) && !e.ctrlKey && !e.metaKey && !e.altKey) {
    heldCamKeys.add(e.code);
  }
  if (e.code === 'Space') {
    e.preventDefault();
    setPaused(!labState.paused);
  } else if (e.code === 'KeyR' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    void replayLast();
  } else if (e.code === 'Period') {
    e.preventDefault();
    stepFrames(1);
  } else if (e.code === 'KeyC' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    focusTrackedAircraft('follow_34');
  } else if ((e.code === 'KeyH' || e.code === 'Home') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    focusDropPoint();
  } else if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    setCameraFollow(!labState.cameraFollow);
  }
});
window.addEventListener('keyup', e => {
  heldCamKeys.delete(e.code);
});
window.addEventListener('blur', () => {
  heldCamKeys.clear();
});

// ==================== 7. 公开句柄与 F8 面板挂载 ====================
const labApi = {
  isReady: () => labState.ready,
  whenReady: () => assetsReadyPromise,
  getState: () => ({
    ready: labState.ready,
    mapFullPrecisionReady: labState.mapFullPrecisionReady,
    paused: labState.paused,
    timeScale: labState.timeScale,
    autoLoop: labState.autoLoop,
    spawnRangeM: labState.spawnRangeM,
    cameraPreset: labState.cameraPreset,
    cameraFollow: labState.cameraFollow,
    cameraTarget: {
      cx: Number(camState.cx.toFixed(2)),
      cy: Number(camState.cy.toFixed(2)),
      cz: Number(camState.cz.toFixed(2)),
      span: Number(camState.span.toFixed(2)),
      angleDeg: Number(camState.angleDeg.toFixed(2)),
      tiltDeg: Number(camState.tiltDeg.toFixed(2)),
    },
    aspect: labState.aspect,
    focusedProfile: labState.focusedProfile,
    selectedVariantByProfile: { ...labState.selectedVariantByProfile },
    siteId: labState.siteId,
    dropPoint: { ...labState.dropPoint },
    dropGroundY: Number(safeTerrainYAt(labState.dropPoint.x, labState.dropPoint.z).toFixed(2)),
    pickDropPointMode: labState.pickDropPointMode,
    showTrajectories: labState.showTrajectories,
    showRulers: labState.showRulers,
    showBuildings: labState.showBuildings,
    showFoliage: labState.showFoliage,
    dofMode: labState.dofMode,
    audioEnabled: labState.audioEnabled,
    lastScenario: labState.lastScenario,
    simClock: Number(labState.simClock.toFixed(3)),
    runtimeFrameErrors: labState.runtimeFrameErrors,
    lastFrameError: labState.lastFrameError,
    fps: Math.round(labState.fps),
    drawCalls: labState.drawCalls,
    drawResolution: `${currentDrawSpec.width}×${currentDrawSpec.height}`,
    renderBaseline: RENDER_STYLE_BASELINE.id,
  }),
  getTestSites: () => AIRDROP_LAB_SITE_ORDER.map(id => ({ ...AIRDROP_LAB_TEST_SITES[id] })),
  setTestSite,
  setDropPoint,
  setPickDropPointMode,
  setShowBuildings,
  setShowFoliage,
  setDofMode,
  getMapStats: () => (mapStage ? mapStage.getStats() : { fullPrecisionReady: false }),
  setFocusedProfile: profileKey => {
    if (AIRDROP_ANIMATION_PROFILE_KEYS.includes(profileKey)) {
      labState.focusedProfile = profileKey;
      updateTelemetryBadges();
    }
    return labState.focusedProfile;
  },
  setVariantForProfile: (profileKey, slug) => {
    if (AIRDROP_ANIMATION_PROFILE_KEYS.includes(profileKey) && typeof slug === 'string' && slug.trim()) {
      labState.selectedVariantByProfile[profileKey] = slug.trim();
    }
    return labState.selectedVariantByProfile[profileKey];
  },
  launchScenario,
  replayLast,
  clearAll,
  setPaused,
  stepFrames,
  setTimeScale,
  setAutoLoop: flag => { labState.autoLoop = Boolean(flag); return labState.autoLoop; },
  setSpawnRange: rangeM => {
    const num = Number(rangeM);
    if (Number.isFinite(num) && num >= 180) {
      labState.spawnRangeM = THREE.MathUtils.clamp(Math.round(num), 180, 4500);
    }
    updateTelemetryBadges();
    return labState.spawnRangeM;
  },
  fastForwardToStage,
  setCameraPreset,
  setCameraFollow,
  focusDropPoint,
  focusTrackedAircraft,
  resetCameraOffsets,
  setAspect: aspectKey => {
    if (aspectKey === '16:9' || aspectKey === '21:9' || aspectKey === 'full') {
      labState.aspect = aspectKey;
      syncStageSize();
      renderNow();
    }
    return labState.aspect;
  },
  setShowTrajectories: flag => { labState.showTrajectories = Boolean(flag); renderNow(); return labState.showTrajectories; },
  setShowRulers: flag => { labState.showRulers = Boolean(flag); renderNow(); return labState.showRulers; },
  setAudioEnabled,
  getTransportController: () => transportAirdrop,
  getFlightTelemetryList: () => transportAirdrop.getFlightTelemetryList(),
  getDiagStats: () => transportAirdrop.getDiagStats(),
  getAudioTelemetry: () => ({
    enabled: labState.audioEnabled,
    spatial: spatialAudio.getTelemetry?.() || null,
    air: airAudio.getTelemetry?.() || null,
  }),
  getAnimationTuning: (profileKey = null) => transportAirdrop.getAnimationTuning(profileKey),
  setAnimationTuning: (patch = {}) => transportAirdrop.setAnimationTuning(patch),
  resetAnimationTuning: (profileKey = null) => transportAirdrop.resetAnimationTuning(profileKey),
  getAnimationTuningDiff: () => transportAirdrop.getAnimationTuningDiff(),
  getDefaultTuning: (profileKey = null) => (
    profileKey
      ? { ...(DEFAULT_AIRDROP_ANIMATION_TUNING.profiles[profileKey] || DEFAULT_AIRDROP_ANIMATION_TUNING.profiles.c130) }
      : DEFAULT_AIRDROP_ANIMATION_TUNING
  ),
  renderNow,
};

if (typeof window !== 'undefined') {
  window.__SCV_AIRDROP_LAB__ = labApi;
}

mountDevPanelEntry({
  route: 'airdrop-lab',
  routeKind: 'shell',
  escStack,
  topbarHost: topbarHostEl,
  autoOpenTabId: 'airdrop-director',
});

// ==================== 8. 主循环（finally 保活 + 资源卸载清理） ====================
let lastTickMs = performance.now();
let fpsAccFrames = 0;
let fpsAccSec = 0;
let rafHandle = 0;
let disposed = false;

function disposeLabResources() {
  if (disposed) return;
  disposed = true;
  if (rafHandle) cancelAnimationFrame(rafHandle);
  clearAll();
  transportAirdrop.dispose();
  spatialAudio.dispose?.();
  mapStage?.dispose?.();
  skyDome.dispose();
  tiltShiftDofPass.dispose?.();
  gradePass.dispose?.();
  bloomPass.dispose?.();
  outputPass.dispose?.();
  composer.dispose?.();
  depthCopyTarget?.dispose?.();
  envMaps?.dispose?.();
  renderer.dispose?.();
}
window.addEventListener('pagehide', disposeLabResources);

function stepHeldCameraKeys(rawDt) {
  if (heldCamKeys.size === 0) return;
  let moveRight = 0;
  let moveFwd = 0;
  let yawDelta = 0;
  if (heldCamKeys.has('KeyW') || heldCamKeys.has('ArrowUp')) moveFwd += 1;
  if (heldCamKeys.has('KeyS') || heldCamKeys.has('ArrowDown')) moveFwd -= 1;
  if (heldCamKeys.has('KeyD') || heldCamKeys.has('ArrowRight')) moveRight += 1;
  if (heldCamKeys.has('KeyA') || heldCamKeys.has('ArrowLeft')) moveRight -= 1;
  if (heldCamKeys.has('KeyQ')) yawDelta -= 1;
  if (heldCamKeys.has('KeyE')) yawDelta += 1;

  if (moveRight !== 0 || moveFwd !== 0) {
    releaseCameraFollowOnUserMove({ markFree: true, keepFollow: false });
    const shiftHeld = heldCamKeys.has('ShiftLeft') || heldCamKeys.has('ShiftRight');
    const moveSpeed = camState.span * 0.85 * (shiftHeld ? 2.1 : 1.0);
    const norm = Math.hypot(moveRight, moveFwd) || 1;
    const az = camState.angleDeg * DEG2RAD;
    const rightX = Math.cos(az);
    const rightZ = -Math.sin(az);
    const fwdX = -Math.sin(az);
    const fwdZ = -Math.cos(az);
    const step = (moveSpeed * rawDt) / norm;
    panCameraHorizontal(
      (rightX * moveRight + fwdX * moveFwd) * step,
      (rightZ * moveRight + fwdZ * moveFwd) * step,
    );
  }
  if (yawDelta !== 0) {
    releaseCameraFollowOnUserMove({ markFree: true, keepFollow: true });
    camState.angleDeg += yawDelta * 72 * rawDt;
  }
}

function animate(nowMs) {
  if (disposed) return;
  try {
    const rawDt = Math.min(0.08, Math.max(0.001, (nowMs - lastTickMs) / 1000));
    lastTickMs = nowMs;

    stepHeldCameraKeys(rawDt);

    fpsAccFrames += 1;
    fpsAccSec += rawDt;
    if (fpsAccSec >= 0.4) {
      labState.fps = fpsAccFrames / fpsAccSec;
      fpsAccFrames = 0;
      fpsAccSec = 0;
      updateTelemetryBadges();
    }

    if (!labState.paused && labState.ready) {
      const simDt = Math.min(0.1, rawDt * labState.timeScale);
      stepSim(simDt, { syncAudio: true });

      if (labState.autoLoop && labState.lastScenario) {
        const activeCount = transportAirdrop.getActiveFlightCount() + transportAirdrop.getActiveAirdrops().length;
        if (activeCount === 0) {
          labState.autoLoopIdleSec += rawDt;
          if (labState.autoLoopIdleSec >= 0.65) {
            labState.autoLoopIdleSec = 0;
            void replayLast();
          }
        } else {
          labState.autoLoopIdleSec = 0;
        }
      }
    }

    if (labState.audioEnabled) {
      try {
        spatialAudio.step({
          combatSystem: audioCombatStub,
          center: camCenterTmp,
          span: camState.span,
          nowMs,
        });
      } catch {
        // 音频故障不中断 3D 渲染主循环
      }
    }

    if (labState.ready) {
      renderNow();
    }
  } catch (err) {
    labState.runtimeFrameErrors += 1;
    labState.lastFrameError = err?.message || String(err);
  } finally {
    if (!disposed) {
      rafHandle = requestAnimationFrame(animate);
    }
  }
}

syncStageSize();
updateTelemetryBadges();
rafHandle = requestAnimationFrame(animate);
