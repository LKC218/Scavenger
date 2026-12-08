import * as THREE from 'three';
import {bindAllUiSelects, createEscStack} from '@ui/controls';
import {createHazardIconSvg, createHudIconSvg} from '@ui/icons';
import {applyStylized680pCanvas, RENDER_STYLE_BASELINE} from '../程序化地图/渲染基线.mjs';
import {ZombieArchiveLoader} from './丧尸流式加载器.mjs';
import {ZombieInstancedRenderer} from './丧尸实例化渲染器.mjs';
import {
  createZombieEnvironment,
  getZombieMaterialPreset,
  setZombieMaterialPreset,
  ZOMBIE_MATERIAL_PRESET_LIST,
} from './丧尸风格化材质.mjs';

const VIEWS = Object.freeze({
  front: [0, 1],
  back: [0, -1],
  side: [1, 0],
  iso: [0.74, 1],
});
const MAX_COUNT = 1000;
const $ = id => document.getElementById(id);
const canvasFrame = $('lab-frame');
const status = $('lab-status');
const controls = $('lab-controls');
const countInput = $('lab-count');
const roleSelect = $('lab-role');
const detailButton = $('lab-detail');
const esc = createEscStack();
const lifecycle = new AbortController();
const signal = lifecycle.signal;

let count = 14;
let weights = {};
let aspect = '16:9';
let spec = RENDER_STYLE_BASELINE.aspects[aspect];
let clip = 'idle';
let view = 'iso';
let assetSource = null;
let footprint = {width: 0, depth: 0};
let ready = false;
let frame;
let gpu;
let loader;
let environment;
let zombies;
let roleMenu;
let detailRole = null;
let pendingDetail = null;
let detailVersion = 0;
const scene = new THREE.Scene();
const camera = new THREE.OrthographicCamera();

function snapshot() {
  return {
    renderBaseline: RENDER_STYLE_BASELINE.id, aspect, drawW: spec.width, drawH: spec.height, assetSource,
    ...(zombies?.snapshot() ?? {activeBatches: 0, lodCounts: {lod1: 0, lod2: 0}}),
    bytesFetched: loader?.bytesFetched ?? 0, clip, view, materialPreset: getZombieMaterialPreset(),
  };
}

function telemetry() {
  const state = snapshot();
  $('metric-source').textContent = state.assetSource === 'local' ? '本地' : state.assetSource === 'public' ? '仓内' : '—';
  $('metric-batches').textContent = state.activeBatches;
  $('metric-lod1').textContent = state.lodCounts.lod1;
  $('metric-lod2').textContent = state.lodCounts.lod2;
  $('metric-bytes').textContent = `${(state.bytesFetched / 1024 ** 2).toFixed(2)} MiB`;
  $('metric-size').textContent = `${state.drawW} × ${state.drawH}`;
}

function reflectButtons(group, value) {
  for (const button of controls.querySelectorAll(`[data-${group}]`)) {
    button.setAttribute('aria-pressed', String(button.dataset[group] === String(value)));
  }
}

function updateCamera() {
  const {width, depth} = footprint;
  const [x, z] = VIEWS[view];
  // 依据 16:9 拟合画面，超宽画幅沿用同一垂直视锥。
  const planSize = Math.hypot(width, depth);
  const rise = Math.min(0.68, (view === 'iso' ? 0.40 : 0.11) + planSize / 230);
  const horizontal = (width * Math.abs(z) + depth * Math.abs(x)) / Math.hypot(x, z);
  const along = (width * Math.abs(x) + depth * Math.abs(z)) / Math.hypot(x, z);
  const height = Math.max(6.2, (horizontal + 7) / RENDER_STYLE_BASELINE.aspects['16:9'].ratio, along * rise + 7);
  const distance = planSize + 28;
  const halfH = height / 2;
  const halfW = halfH * (spec.width / spec.height);
  camera.left = -halfW;
  camera.right = halfW;
  camera.top = halfH;
  camera.bottom = -halfH;
  camera.near = 0.1;
  camera.far = distance * 3;
  camera.position.set(x * distance, distance * rise + 1.9, z * distance);
  camera.lookAt(0, 1.9, 0);
  camera.updateProjectionMatrix();
}

function setAspect(value) {
  if (value !== '16:9' && value !== '21:9') throw new RangeError('画幅须为 16:9 或 21:9');
  aspect = value;
  spec = gpu && !signal.aborted ? applyStylized680pCanvas(gpu, aspect) : RENDER_STYLE_BASELINE.aspects[aspect];
  canvasFrame.style.setProperty('--frame-aspect', String(spec.width / spec.height));
  canvasFrame.style.setProperty('--frame-draw-height', `${spec.height}px`);
  reflectButtons('aspect', aspect);
  updateCamera();
  telemetry();
}

function setView(value) {
  if (!Object.hasOwn(VIEWS, value)) throw new RangeError('无效的丧尸检视视角');
  view = value;
  reflectButtons('view', view);
  updateCamera();
}

function refreshPopulation() {
  if (zombies?.roles.length) {
    const layout = zombies.setPopulation(count, weights);
    if (count > 0) footprint = layout;
  }
  updateCamera();
  telemetry();
}

function setCount(value) {
  if (!Number.isInteger(value) || value < 0 || value > MAX_COUNT) throw new RangeError('丧尸数量须为 0 至 1000 的整数');
  count = value;
  countInput.value = count;
  reflectButtons('count', count);
  refreshPopulation();
}

function selectedRole() {
  const positive = zombies?.roles.filter(({role}) => Number.isFinite(weights[role.id]) && weights[role.id] > 0);
  return positive?.length === 1 ? positive[0].role.id : null;
}

function reflectDetail() {
  const selected = selectedRole();
  detailButton.disabled = !selected || pendingDetail === selected;
  detailButton.setAttribute('aria-pressed', String(selected !== null && detailRole === selected));
}

function setMix(newWeights) {
  weights = {...newWeights};
  const role = selectedRole();
  if (detailRole && detailRole !== role) {
    void zombies.setRoleDetail(detailRole, false);
    detailRole = null;
  }
  if (pendingDetail && pendingDetail !== role) {
    void zombies.setRoleDetail(pendingDetail, false);
    pendingDetail = null;
    detailVersion++;
    status.textContent = '检视就绪';
  }
  if (roleMenu) roleSelect.value = role || 'all';
  reflectDetail();
  refreshPopulation();
}

function setClip(value) {
  const exists = zombies?.roles.some(({role, clips}) => clips.has(value) || Object.hasOwn(role.aliases, value));
  // 初始化前可接收指令。就绪后对全库缺失的动作回退到待机。
  clip = typeof value === 'string' && value.length && (exists || !zombies?.roles.length) ? value : 'idle';
  zombies?.setClip(clip, performance.now() / 1000);
  reflectButtons('clip', clip);
}

async function setRoleDetail(roleId, enabled) {
  if (!ready) return false;
  const result = await zombies.setRoleDetail(roleId, enabled);
  if (!signal.aborted) telemetry();
  return result;
}

function dispose() {
  if (signal.aborted) return;
  ready = false;
  lifecycle.abort();
  if (frame !== undefined) cancelAnimationFrame(frame);
  roleMenu?.closeAll();
  roleMenu?.destroy();
  zombies?.dispose();
  loader?.dispose();
  scene.environment = null;
  environment?.dispose();
  gpu?.dispose();
  controls.disabled = true;
  status.textContent = '检视已停止';
}

window.zombieLab = Object.freeze({
  get ready() { return ready; },
  dispose, snapshot, setAspect, setView, setCount, setMix, setClip, setRoleDetail,
  getMaterialPreset: getZombieMaterialPreset,
  setMaterialPreset: setZombieMaterialPreset,
  getMaterialPresets: () => ZOMBIE_MATERIAL_PRESET_LIST,
});

function bindControls() {
  const menu = $('lab-role-menu');
  for (const id of ['all', ...zombies.roles.map(({role}) => role.id)]) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'ui-select-option';
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', String(id === 'all'));
    option.dataset.val = id;
    option.textContent = id === 'all' ? '全部角色' : id.replace(/^ZOM_/, '');
    menu.append(option);
  }
  roleMenu = bindAllUiSelects(controls, {escStack: esc, onChange: id => {
    setMix(id === 'all' ? {} : {[id]: 1});
    setCount(id === 'all' ? 14 : 1);
  }});
  document.addEventListener('keydown', esc.handleKeydown, {signal});
  countInput.addEventListener('change', () => {
    if (countInput.value === '' || !countInput.checkValidity()) countInput.value = count;
    else setCount(countInput.valueAsNumber);
  }, {signal});
  controls.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button?.dataset.aspect) setAspect(button.dataset.aspect);
    if (button?.dataset.view) setView(button.dataset.view);
    if (button?.dataset.clip) setClip(button.dataset.clip);
    if (button?.dataset.count) setCount(Number(button.dataset.count));
  }, {signal});
  detailButton.addEventListener('click', async () => {
    const role = selectedRole();
    if (!role) return;
    const version = ++detailVersion;
    const enabled = detailRole !== role;
    pendingDetail = role;
    reflectDetail();
    status.textContent = enabled ? '正在加载精细归档…' : '正在切回核心档…';
    delete status.dataset.error;
    try {
      if (await setRoleDetail(role, enabled) && version === detailVersion && !signal.aborted) {
        detailRole = enabled ? role : null;
        status.textContent = '检视就绪';
      }
    } catch (error) {
      if (version !== detailVersion || signal.aborted) return;
      status.textContent = `精细档加载失败：${error.message}`;
      status.dataset.error = '';
    } finally {
      if (version === detailVersion && !signal.aborted) {
        pendingDetail = null;
        reflectDetail();
      }
    }
  }, {signal});
}

async function getAssetSource() {
  try {
    const response = await fetch('/healthz', {cache: 'no-store', signal});
    if (!response.ok) return null;
    const health = await response.json();
    const source = health.effective_assets?.zombies_v1 ?? health.effective_assets?.zombies ?? health.zombies?.source ?? health.zombies_source;
    return source === 'local' || source === 'public' ? source : null;
  } catch {
    return null;
  }
}

function render(time) {
  zombies.update(time / 1000);
  gpu.render(scene, camera);
  frame = requestAnimationFrame(render);
}

async function boot() {
  $('lab-icon').append(createHazardIconSvg('horde', {size: 24}));
  detailButton.prepend(createHudIconSvg('layers', {size: 14}));
  const {antialias, exposure} = RENDER_STYLE_BASELINE.webgl;
  gpu = new THREE.WebGLRenderer({antialias});
  gpu.toneMapping = THREE.ACESFilmicToneMapping;
  gpu.toneMappingExposure = exposure;
  gpu.shadowMap.enabled = false;
  gpu.domElement.setAttribute('aria-label', '丧尸三维检视');
  canvasFrame.append(gpu.domElement);
  setAspect(aspect);
  environment = createZombieEnvironment(gpu);
  scene.background = new THREE.Color(0x34373a);
  scene.add(new THREE.HemisphereLight(0xe0ecff, 0xb4a283, 1.36));
  const sun = new THREE.DirectionalLight(0xffecce, 2.15);
  sun.position.set(-5, 12, 8);
  scene.add(sun);
  loader = new ZombieArchiveLoader(gpu);
  zombies = new ZombieInstancedRenderer(scene, loader, {envMap: environment.envMap});
  const [source] = await Promise.all([getAssetSource(), zombies.initialize()]);
  if (signal.aborted) return;
  assetSource = source;
  bindControls();
  setMix(weights);
  setClip(clip);
  render(performance.now());
  ready = true;
  controls.disabled = false;
  status.textContent = '检视就绪';
}

window.addEventListener('pagehide', event => { if (!event.persisted) dispose(); }, {signal});
boot().catch(error => {
  if (signal.aborted) return;
  dispose();
  status.textContent = `检视初始化失败：${error.message}`;
  status.dataset.error = '';
});
