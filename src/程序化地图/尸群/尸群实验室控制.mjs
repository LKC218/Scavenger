/**
 * Scavenger 9km 尸群模拟实验室控制器（SCAV-42 · 仅 mode=horde-lab 激活）。
 *
 * 设计红线：
 * 1. 严格隔离于 `/play?mode=horde-lab`（`/horde-lab`），正常 `/play`、`/editor`、`/air-lab` 零加载、零 DOM、零 DrawCall；
 * 2. 100% 复用正式 9km 大地图引擎、流场/攻防/分级渲染/3D 群声与 `window.__SCV_HORDE__` 公开能力；
 * 3. 默认 0 载具、全图透视并在建筑街区直视 500 只尸群，保留 129 车抽屉按需招车与一键清空；
 * 4. 沙盘工具（声源诱饵/静态诱敌桩/定点刷群/定点清爆）、时间倍率、模拟镜头侦察迷雾与团簇/状态叠层全部按需显隐、热路径零堆分配。
 */

import { HORDE_ENTITY_FLAGS, HORDE_STATES, MAX_CLUSTERS, MAX_ZOMBIES } from './尸群契约.mjs';

export const HORDE_LAB_DEFAULT_POPULATION = 800;
export const HORDE_LAB_DEFAULT_CENTER = Object.freeze({ x: 0, z: 85, radiusM: 74, span: 135 });

export const HORDE_LAB_SCENARIOS = Object.freeze({
  airbase_hangar: Object.freeze({
    id: 'airbase_hangar',
    label: '机场高密黑潮 (800)',
    population: 800,
    preset: 'airbase_default',
    focusCenter: Object.freeze({ x: 0, z: 85, radiusM: 74 }),
    camera: Object.freeze({ x: 0, z: 85, span: 135 }),
  }),
  town_east: Object.freeze({
    id: 'town_east',
    label: '东侧街区黑潮 (1500)',
    population: 1500,
    preset: 'stress_1500',
    focusCenter: Object.freeze({ x: 500, z: 700, radiusM: 88 }),
    camera: Object.freeze({ x: 500, z: 700, span: 165 }),
  }),
  airbase_tide_5000: Object.freeze({
    id: 'airbase_tide_5000',
    label: '机场 5000 黑潮洪峰',
    population: 5000,
    preset: 'stress_5000',
    focusCenter: Object.freeze({ x: 0, z: 85, radiusM: 125 }),
    camera: Object.freeze({ x: 0, z: 85, span: 240 }),
  }),
  city_tide_8000: Object.freeze({
    id: 'city_tide_8000',
    label: '8000 全城密潮压测',
    population: 8000,
    preset: 'stress_8000',
    focusCenter: Object.freeze({ x: 0, z: 85, radiusM: 175 }),
    camera: Object.freeze({ x: 0, z: 85, span: 360 }),
  }),
  street_tide_15000: Object.freeze({
    id: 'street_tide_15000',
    label: '15000 街道黑潮洪峰',
    population: 15000,
    preset: 'stress_15000',
    focusCenter: Object.freeze({ x: 0, z: 85, radiusM: 195 }),
    camera: Object.freeze({ x: 0, z: 85, span: 320 }),
  }),
  epic_tide_20000: Object.freeze({
    id: 'epic_tide_20000',
    label: '20000 极限尸海压测',
    population: 20000,
    preset: 'stress_20000',
    focusCenter: Object.freeze({ x: 0, z: 85, radiusM: 235 }),
    camera: Object.freeze({ x: 0, z: 85, span: 420 }),
  }),
  macro_3zones: Object.freeze({
    id: 'macro_3zones',
    label: '三区黑潮压测 (2500)',
    population: 2500,
    preset: 'stress_2500',
    focusCenter: null,
    camera: Object.freeze({ x: 75, z: 350, span: 720 }),
  }),
});

export const HORDE_LAB_TOOLS = Object.freeze([
  { id: 'observe', label: '自由观察（默认）', hint: '不拦截左键，保留正常点选与镜头操作' },
  { id: 'sound_decoy', label: '投掷诱饵声源 (360m)', hint: '最高优先级诱饵，持续 24s，测试跨建筑绕障' },
  { id: 'sound_gunfire', label: '点地枪声引怪 (240m)', hint: '次高优先级枪声，持续 4s' },
  { id: 'sound_explosion', label: '点地爆炸引怪 (300m)', hint: '中优先级炮击声源，持续 6s' },
  { id: 'sound_engine', label: '点地引擎低噪 (120m)', hint: '低优先级载具声源，测试声源抢占' },
  { id: 'dummy_target', label: '放置/移除静态诱敌桩', hint: '左键放置虚拟地面目标（点中已有桩附近则移除）' },
  { id: 'spawn_patch', label: '定点追加 50 只尸群', hint: '在窄巷/斜楼/坡道等任意合法点局部追加 50 只' },
  { id: 'blast', label: '定点试爆清群 (22m)', hint: '在点击位置触发爆炸、血雾、倒地与尸体池回收' },
]);

const SOUND_TOOL_META = Object.freeze({
  sound_decoy: { kind: 'decoy', radiusM: 360, durationSec: 24, color: 0x38e5c0 },
  sound_gunfire: { kind: 'gunfire', radiusM: 240, durationSec: 4, color: 0xf0d372 },
  sound_explosion: { kind: 'explosion', radiusM: 300, durationSec: 6, color: 0xff8c42 },
  sound_engine: { kind: 'engine', radiusM: 120, durationSec: 2.5, color: 0x68c8ff },
});

const STATE_RGB = Object.freeze([
  [0.54, 0.72, 0.54], // 0 ROAM
  [0.95, 0.82, 0.32], // 1 INVESTIGATE_SOUND
  [0.98, 0.28, 0.28], // 2 CHASE
  [0.96, 0.56, 0.20], // 3 SEARCH
  [0.36, 0.80, 0.96], // 4 RETURN_ZONE
  [0.35, 0.35, 0.38], // 5 DEAD
]);

const CIRCLE_SEGMENTS = 32;
const MAX_RIPPLES = 16;
const MAX_DUMMIES = 12;

export class HordeLabController {
  constructor({
    THREE,
    scene,
    combatSystem,
    terrainSupport,
    setCameraView = null,
    getCameraCenter = null,
    onStateChange = null,
    initialPopulation = HORDE_LAB_DEFAULT_POPULATION,
    initialSimFog = false,
  }) {
    this.THREE = THREE;
    this.scene = scene;
    this.combatSystem = combatSystem;
    this.terrainSupport = terrainSupport;
    this._setCameraView = typeof setCameraView === 'function' ? setCameraView : null;
    this._getCameraCenter = typeof getCameraCenter === 'function' ? getCameraCenter : null;
    this._onStateChange = typeof onStateChange === 'function' ? onStateChange : null;

    this.disposed = false;
    this.timeScale = 1.0;
    this.toolMode = 'observe';
    this.activeScenario = 'airbase_hangar';
    this.initialPopulation = initialPopulation;
    this.simFogEnabled = Boolean(initialSimFog);
    this.simFogRadiusM = 220;
    this.showClusterOverlay = false;
    this.showStateDots = false;

    this.dummies = [];
    this._dummySeq = 0;
    this._ripples = [];
    this._rippleSeq = 0;
    this._lastProbeX = NaN;
    this._lastProbeZ = NaN;
    this._stateHistogram = { roam: 0, investigate: 0, chase: 0, search: 0, returnZone: 0, dead: 0 };

    // 实验室专属 3D 视觉层（仅在 horde-lab 存在）
    this.root = new THREE.Group();
    this.root.name = 'ScavengerHordeLabRoot';
    this.scene.add(this.root);

    this._dummyGroup = new THREE.Group();
    this._dummyGroup.name = 'HordeLabDummies';
    this.root.add(this._dummyGroup);

    this._rippleGroup = new THREE.Group();
    this._rippleGroup.name = 'HordeLabSoundRipples';
    this.root.add(this._rippleGroup);

    this._clusterLines = null;
    this._clusterLinePos = null;
    this._stateDotMesh = null;
    this._tmpMat4 = new THREE.Matrix4();
    this._tmpColor = new THREE.Color();

    this._buildOverlays();
    this._applyFogSimulationState(true);
    this._installGlobalHandle();
  }

  _sampleY(x, z) {
    const h = this.terrainSupport?.heightAt?.(x, z);
    return Number.isFinite(h) ? h : 0;
  }

  _buildOverlays() {
    const { THREE } = this;

    // 1) 团簇包络线（单次 DrawCall，默认 hidden）
    const maxVerts = MAX_CLUSTERS * CIRCLE_SEGMENTS * 2;
    this._clusterLinePos = new Float32Array(maxVerts * 3);
    const lineGeo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(this._clusterLinePos, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    lineGeo.setAttribute('position', posAttr);
    lineGeo.setDrawRange(0, 0);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xf0d372,
      transparent: true,
      opacity: 0.78,
      depthTest: true,
      depthWrite: false,
    });
    const lines = new THREE.LineSegments(lineGeo, lineMat);
    lines.name = 'HordeLabClusterOverlay';
    lines.frustumCulled = false;
    lines.visible = false;
    lines.renderOrder = 4;
    this._clusterLines = lines;
    this.root.add(lines);

    // 2) AI 状态头顶色标点（1 DC InstancedMesh，默认 hidden）
    const dotGeo = new THREE.OctahedronGeometry(0.36, 0);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const dotMesh = new THREE.InstancedMesh(dotGeo, dotMat, MAX_ZOMBIES);
    dotMesh.name = 'HordeLabStateDots';
    dotMesh.count = 0;
    dotMesh.visible = false;
    dotMesh.frustumCulled = false;
    dotMesh.renderOrder = 5;
    dotMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    dotMesh.setColorAt(0, new THREE.Color(0x8ab88a));
    if (dotMesh.instanceColor) dotMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this._stateDotMesh = dotMesh;
    this.root.add(dotMesh);
  }

  _notify() {
    try {
      this._onStateChange?.(this.getSnapshot());
    } catch {
      // 忽略通知回调异常
    }
  }

  setToolMode(mode) {
    const valid = HORDE_LAB_TOOLS.some(t => t.id === mode);
    this.toolMode = valid ? mode : 'observe';
    this._notify();
    return this.toolMode;
  }

  setTimeScale(scale) {
    const n = Number(scale);
    if (!Number.isFinite(n)) return this.timeScale;
    this.timeScale = Math.max(0, Math.min(4, n));
    this._notify();
    return this.timeScale;
  }

  setOverlays({ clusters, stateDots } = {}) {
    if (clusters !== undefined) {
      this.showClusterOverlay = Boolean(clusters);
      if (!this.showClusterOverlay && this._clusterLines) this._clusterLines.visible = false;
    }
    if (stateDots !== undefined) {
      this.showStateDots = Boolean(stateDots);
      if (!this.showStateDots && this._stateDotMesh) {
        this._stateDotMesh.visible = false;
        this._stateDotMesh.count = 0;
      }
    }
    this._notify();
    return { clusters: this.showClusterOverlay, stateDots: this.showStateDots };
  }

  _applyFogSimulationState(force = false) {
    const horde = this.combatSystem?.getHordeHandle?.();
    if (!this.combatSystem) return;
    if (this.simFogEnabled) {
      const cam = this._getCameraCenter?.() || { x: 0, z: 85 };
      const cx = Number.isFinite(cam.x) ? cam.x : 0;
      const cz = Number.isFinite(cam.z) ? cam.z : 85;
      this.combatSystem.setFogEnabled?.(true);
      this.combatSystem.setFogRevealAllDebug?.(false);
      horde?.setFogRevealOverride?.(false);
      if (force || Math.hypot(cx - this._lastProbeX, cz - this._lastProbeZ) >= 4) {
        this._lastProbeX = cx;
        this._lastProbeZ = cz;
        horde?.setVirtualReconProbe?.({ enabled: true, x: cx, z: cz, radiusM: this.simFogRadiusM });
      }
    } else {
      this._lastProbeX = NaN;
      this._lastProbeZ = NaN;
      horde?.setVirtualReconProbe?.({ enabled: false });
      this.combatSystem.setFogRevealAllDebug?.(true);
      this.combatSystem.setFogEnabled?.(false);
      horde?.setFogRevealOverride?.(true);
    }
  }

  setSimFog(enabled, radiusM = null) {
    this.simFogEnabled = Boolean(enabled);
    if (Number.isFinite(Number(radiusM)) && Number(radiusM) >= 40) {
      this.simFogRadiusM = Math.max(40, Math.min(800, Number(radiusM)));
    }
    this._applyFogSimulationState(true);
    this._notify();
    return { enabled: this.simFogEnabled, radiusM: this.simFogRadiusM };
  }

  async applyScenario(scenarioId = 'airbase_hangar', { population = null } = {}) {
    const spec = HORDE_LAB_SCENARIOS[scenarioId] || HORDE_LAB_SCENARIOS.airbase_hangar;
    this.activeScenario = spec.id;
    const horde = this.combatSystem?.getHordeHandle?.();
    const pop = Number.isInteger(population) ? population : spec.population;
    if (this._setCameraView && spec.camera) {
      await this._setCameraView(spec.camera.x, spec.camera.z, spec.camera.span, 0);
    }
    const opts = { preset: spec.preset, count: pop };
    if (spec.focusCenter) opts.focusCenter = { ...spec.focusCenter };
    await horde?.spawnPreset?.(opts);
    this._applyFogSimulationState(true);
    this._notify();
    return { ok: true, scenario: spec.id, population: pop };
  }

  _spawnRippleVisual(x, z, maxRadiusM, durationSec, colorHex) {
    const { THREE } = this;
    while (this._ripples.length >= MAX_RIPPLES) {
      const old = this._ripples.shift();
      this._disposeObject(old.group);
    }
    const y = this._sampleY(x, z) + 0.35;
    const grp = new THREE.Group();
    grp.position.set(x, y, z);

    const ringGeo = new THREE.RingGeometry(0.88, 1.0, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.renderOrder = 4;
    grp.add(ring);

    const pinGeo = new THREE.CylinderGeometry(0.22, 0.42, 4.2, 8);
    pinGeo.translate(0, 2.1, 0);
    const pinMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
    });
    const pin = new THREE.Mesh(pinGeo, pinMat);
    grp.add(pin);

    this._rippleGroup.add(grp);
    this._ripples.push({
      id: ++this._rippleSeq,
      group: grp,
      ring,
      ringMat,
      pinMat,
      ageSec: 0,
      durationSec: Math.max(1.2, durationSec),
      maxRadiusM: Math.max(18, maxRadiusM),
    });
  }

  emitSoundAt(x, z, toolId = 'sound_decoy') {
    const meta = SOUND_TOOL_META[toolId] || SOUND_TOOL_META.sound_decoy;
    const horde = this.combatSystem?.getHordeHandle?.();
    horde?.triggerSoundEvent?.({
      x,
      z,
      radiusM: meta.radiusM,
      durationSec: meta.durationSec,
      intensity: 1.0,
      kind: meta.kind,
    });
    this._spawnRippleVisual(x, z, meta.radiusM, Math.min(8, meta.durationSec), meta.color);
    return { ok: true, kind: meta.kind, x: Math.round(x), z: Math.round(z), radiusM: meta.radiusM };
  }

  _syncDummiesToEngine() {
    const horde = this.combatSystem?.getHordeHandle?.();
    horde?.setExternalTargets?.(this.dummies.map(d => ({
      id: d.id,
      combatUnitId: d.combatUnitId,
      x: d.x,
      y: d.y,
      z: d.z,
      yaw: 0,
      halfWidthM: 1.2,
      halfLengthM: 1.2,
    })));
  }

  toggleDummyAt(x, z) {
    // 若点在已有诱敌桩 6m 内则移除，否则放置新桩
    const hitIdx = this.dummies.findIndex(d => Math.hypot(d.x - x, d.z - z) <= 6.0);
    if (hitIdx >= 0) {
      const [removed] = this.dummies.splice(hitIdx, 1);
      this._disposeObject(removed.group);
      this._syncDummiesToEngine();
      this._notify();
      return { action: 'removed', count: this.dummies.length, id: removed.id };
    }

    while (this.dummies.length >= MAX_DUMMIES) {
      const old = this.dummies.shift();
      this._disposeObject(old.group);
    }

    const { THREE } = this;
    const y = this._sampleY(x, z);
    const seq = ++this._dummySeq;
    const id = `lab_dummy_${seq}`;
    const combatUnitId = 910000 + seq;

    const grp = new THREE.Group();
    grp.position.set(x, y, z);

    const bodyGeo = new THREE.BoxGeometry(2.2, 2.4, 2.2);
    bodyGeo.translate(0, 1.2, 0);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xffb800,
      roughness: 0.45,
      metalness: 0.25,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    grp.add(body);

    const mastGeo = new THREE.CylinderGeometry(0.12, 0.12, 5.2, 8);
    mastGeo.translate(0, 2.6, 0);
    const mastMat = new THREE.MeshBasicMaterial({ color: 0xff5266 });
    grp.add(new THREE.Mesh(mastGeo, mastMat));

    // 30m 视觉警觉参考环
    const ringGeo = new THREE.RingGeometry(29.4, 30.2, 48);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffb800,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.25;
    ring.renderOrder = 3;
    grp.add(ring);

    this._dummyGroup.add(grp);
    this.dummies.push({ id, combatUnitId, x, y, z, group: grp });
    this._syncDummiesToEngine();
    this._notify();
    return { action: 'placed', count: this.dummies.length, id, x: Math.round(x), z: Math.round(z) };
  }

  clearDummies() {
    for (const d of this.dummies) this._disposeObject(d.group);
    this.dummies.length = 0;
    this._syncDummiesToEngine();
    this._notify();
    return { ok: true, count: 0 };
  }

  clearVehicles() {
    const res = this.combatSystem?.getHordeHandle?.()?.clearAllHeroVehicles?.() || { ok: false, heroCount: 0 };
    this._notify();
    return res;
  }

  async handleGroundClick(worldPos) {
    if (this.disposed || !worldPos || !Number.isFinite(worldPos.x) || !Number.isFinite(worldPos.z)) {
      return { handled: false };
    }
    const mode = this.toolMode;
    if (mode === 'observe') return { handled: false };

    const { x, z } = worldPos;
    if (Object.hasOwn(SOUND_TOOL_META, mode)) {
      const res = this.emitSoundAt(x, z, mode);
      return { handled: true, tool: mode, message: `已投掷 ${res.kind} 声源 (${res.x}, ${res.z}) · ${res.radiusM}m`, data: res };
    }
    if (mode === 'dummy_target') {
      const res = this.toggleDummyAt(x, z);
      const msg = res.action === 'placed'
        ? `已放置静态诱敌桩 (${res.x}, ${res.z}) · 共 ${res.count} 个`
        : `已移除静态诱敌桩 · 剩余 ${res.count} 个`;
      return { handled: true, tool: mode, message: msg, data: res };
    }
    if (mode === 'spawn_patch') {
      const res = await this.combatSystem?.getHordeHandle?.()?.spawnPatchAt?.({ x, z, count: 50, radiusM: 18 });
      return {
        handled: true,
        tool: mode,
        message: res?.ok ? `已在 (${Math.round(x)}, ${Math.round(z)}) 追加 ${res.spawned} 只尸群` : '当前位置或容量上限无法继续追加',
        data: res,
      };
    }
    if (mode === 'blast') {
      const horde = this.combatSystem?.getHordeHandle?.();
      horde?.triggerDebugImpact?.({
        x,
        z,
        splashOuterM: 22,
        splashInnerM: 8,
        edgeMultiplier: 0.25,
        canBlastThroughWalls: true,
        damage: 240,
        sourceKind: 'fixed_wing',
        tier: 'medium',
      });
      this._spawnRippleVisual(x, z, 22, 1.8, 0xff5266);
      return { handled: true, tool: mode, message: `已于 (${Math.round(x)}, ${Math.round(z)}) 执行 22m 试爆结算` };
    }
    return { handled: false };
  }

  update(rawDtSec) {
    if (this.disposed) return;
    const dt = Number.isFinite(rawDtSec) && rawDtSec > 0 ? Math.min(0.1, rawDtSec) : 0;

    // 1) 更新声源波纹环
    for (let i = this._ripples.length - 1; i >= 0; i--) {
      const rp = this._ripples[i];
      rp.ageSec += dt;
      const u = rp.ageSec / rp.durationSec;
      if (u >= 1) {
        this._disposeObject(rp.group);
        this._ripples.splice(i, 1);
        continue;
      }
      const ease = 1 - (1 - u) * (1 - u);
      const curR = Math.max(2.0, rp.maxRadiusM * ease);
      rp.ring.scale.set(curR, 1, curR);
      rp.ringMat.opacity = (1 - u) * 0.72;
      rp.pinMat.opacity = Math.max(0, 1 - u * 1.4);
    }

    // 2) 若开启模拟迷雾，跟随相机焦点平滑更新虚拟侦察视野圈
    if (this.simFogEnabled) {
      this._applyFogSimulationState(false);
    }

    // 3) 统计 AI 行为直方图并按需刷新轻量 3D 叠层
    const data = this.combatSystem?.getHordeHandle?.()?.getSoAAndClusters?.();
    const soa = data?.state || null;
    const clusters = data?.clusters || null;
    const hist = this._stateHistogram;
    hist.roam = hist.investigate = hist.chase = hist.search = hist.returnZone = hist.dead = 0;

    if (soa) {
      const n = soa.count | 0;
      const flags = soa.flags;
      const beh = soa.state;
      const sx = soa.x;
      const sy = soa.y;
      const sz = soa.z;
      const ALIVE = HORDE_ENTITY_FLAGS.ALIVE;

      const dotMesh = this._stateDotMesh;
      const drawDots = Boolean(this.showStateDots && dotMesh);
      let dotCount = 0;
      const matArr = drawDots ? dotMesh.instanceMatrix.array : null;
      const colArr = drawDots && dotMesh.instanceColor ? dotMesh.instanceColor.array : null;

      for (let i = 0; i < n; i++) {
        const alive = (flags[i] & ALIVE) !== 0;
        const st = alive ? beh[i] : HORDE_STATES.DEAD;
        if (st === HORDE_STATES.ROAM) hist.roam++;
        else if (st === HORDE_STATES.INVESTIGATE_SOUND) hist.investigate++;
        else if (st === HORDE_STATES.CHASE) hist.chase++;
        else if (st === HORDE_STATES.SEARCH) hist.search++;
        else if (st === HORDE_STATES.RETURN_ZONE) hist.returnZone++;
        else hist.dead++;

        if (drawDots && alive && dotCount < MAX_ZOMBIES) {
          const mOff = dotCount * 16;
          matArr[mOff] = 1; matArr[mOff + 1] = 0; matArr[mOff + 2] = 0; matArr[mOff + 3] = 0;
          matArr[mOff + 4] = 0; matArr[mOff + 5] = 1; matArr[mOff + 6] = 0; matArr[mOff + 7] = 0;
          matArr[mOff + 8] = 0; matArr[mOff + 9] = 0; matArr[mOff + 10] = 1; matArr[mOff + 11] = 0;
          matArr[mOff + 12] = sx[i];
          matArr[mOff + 13] = sy[i] + 3.0;
          matArr[mOff + 14] = sz[i];
          matArr[mOff + 15] = 1;
          if (colArr) {
            const rgb = STATE_RGB[st] || STATE_RGB[0];
            const cOff = dotCount * 3;
            colArr[cOff] = rgb[0];
            colArr[cOff + 1] = rgb[1];
            colArr[cOff + 2] = rgb[2];
          }
          dotCount++;
        }
      }

      if (drawDots) {
        dotMesh.count = dotCount;
        dotMesh.visible = dotCount > 0;
        if (dotCount > 0) {
          dotMesh.instanceMatrix.needsUpdate = true;
          if (dotMesh.instanceColor) dotMesh.instanceColor.needsUpdate = true;
        }
      }
    }

    if (this.showClusterOverlay && this._clusterLines && clusters) {
      const cCount = Math.min(MAX_CLUSTERS, clusters.clusterCount | 0);
      const pos = this._clusterLinePos;
      let vIdx = 0;
      for (let c = 0; c < cCount; c++) {
        if (clusters.aliveCount[c] <= 0) continue;
        const cx = clusters.centerX[c];
        const cz = clusters.centerZ[c];
        const r = Math.max(4, clusters.radiusM[c] || 12);
        const cy = this._sampleY(cx, cz) + 0.55;
        for (let s = 0; s < CIRCLE_SEGMENTS; s++) {
          const a0 = (s / CIRCLE_SEGMENTS) * Math.PI * 2;
          const a1 = ((s + 1) / CIRCLE_SEGMENTS) * Math.PI * 2;
          pos[vIdx++] = cx + Math.cos(a0) * r;
          pos[vIdx++] = cy;
          pos[vIdx++] = cz + Math.sin(a0) * r;
          pos[vIdx++] = cx + Math.cos(a1) * r;
          pos[vIdx++] = cy;
          pos[vIdx++] = cz + Math.sin(a1) * r;
        }
      }
      const vertCount = vIdx / 3;
      this._clusterLines.geometry.setDrawRange(0, vertCount);
      this._clusterLines.geometry.attributes.position.needsUpdate = true;
      this._clusterLines.visible = vertCount > 0;
    }
  }

  getSnapshot() {
    return {
      active: !this.disposed,
      mode: 'horde-lab',
      scenario: this.activeScenario,
      toolMode: this.toolMode,
      timeScale: this.timeScale,
      simFogEnabled: this.simFogEnabled,
      simFogRadiusM: this.simFogRadiusM,
      showClusterOverlay: this.showClusterOverlay,
      showStateDots: this.showStateDots,
      dummyCount: this.dummies.length,
      rippleCount: this._ripples.length,
      heroCount: this.combatSystem?.heroUnits?.length ?? 0,
      stateHistogram: { ...this._stateHistogram },
    };
  }

  _installGlobalHandle() {
    if (typeof window === 'undefined') return;
    window.__SCV_HORDE_LAB__ = Object.freeze({
      getSnapshot: () => this.getSnapshot(),
      setToolMode: mode => this.setToolMode(mode),
      setTimeScale: scale => this.setTimeScale(scale),
      setOverlays: opts => this.setOverlays(opts),
      setSimFog: (enabled, radiusM) => this.setSimFog(enabled, radiusM),
      applyScenario: (id, opts) => this.applyScenario(id, opts),
      emitSoundAt: (x, z, toolId) => this.emitSoundAt(x, z, toolId),
      toggleDummyAt: (x, z) => this.toggleDummyAt(x, z),
      clearDummies: () => this.clearDummies(),
      clearVehicles: () => this.clearVehicles(),
      handleGroundClick: pos => this.handleGroundClick(pos),
      tools: HORDE_LAB_TOOLS,
      scenarios: HORDE_LAB_SCENARIOS,
    });
  }

  _disposeObject(obj) {
    if (!obj) return;
    obj.removeFromParent();
    obj.traverse?.(node => {
      node.geometry?.dispose?.();
      if (Array.isArray(node.material)) node.material.forEach(m => m?.dispose?.());
      else node.material?.dispose?.();
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.clearDummies();
    for (const rp of this._ripples) this._disposeObject(rp.group);
    this._ripples.length = 0;
    this.combatSystem?.getHordeHandle?.()?.setVirtualReconProbe?.({ enabled: false });
    this._disposeObject(this.root);
    if (typeof window !== 'undefined' && window.__SCV_HORDE_LAB__) {
      delete window.__SCV_HORDE_LAB__;
    }
  }
}
