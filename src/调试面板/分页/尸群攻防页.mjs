/**
 * 首批核心分页 1：尸群攻防（SCAV-3 / SCAV-4 / SCAV-5）。
 * 仅调用公开句柄 window.__SCV_HORDE__ 与 window.__SCV_MAP__，绝不侵入内部引擎实现。
 */

import {
  createSection,
  createScenarioGrid,
  createToggleRow,
  createRangeRow,
  createStepperRow,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';

function getHorde() {
  return typeof window !== 'undefined' ? window.__SCV_HORDE__ || null : null;
}

function getMap() {
  return typeof window !== 'undefined' ? window.__SCV_MAP__ || null : null;
}

export const HORDE_DEV_TAB = Object.freeze({
  id: 'horde-combat',
  title: '尸群攻防',
  shortTitle: '尸群攻防',
  description: 'SCAV-3/4/5 尸潮预设、声源引怪、攻防爆破、迷雾透视与 4Hz 分级遥测',
  order: 10,
  routes: ['play', 'editor'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-40',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const horde = getHorde();
    if (!horde) {
      frag.appendChild(createInfoNote('当前页面未挂载 window.__SCV_HORDE__（仅 9km 实战页可用）。', 'warn'));
      return { el: frag };
    }

    const snap0 = horde.getSnapshot?.() || {};
    const cs0 = horde.getCombatStats?.() || {};

    // 1. 场景一键卡
    const secScen = createSection('尸潮与攻防场景', 'SCAV-3/4/5', 'ground');
    secScen.appendChild(createScenarioGrid([
      {
        id: 'horde-spawn-200',
        label: '刷 200 尸潮',
        hint: '轻载近战验证',
        run: async () => {
          await horde.spawnPreset?.({ population: 200 });
          return '已刷新 200 尸潮预设';
        },
      },
      {
        id: 'horde-spawn-500',
        label: '刷 500 尸潮',
        hint: '标准交战规模',
        run: async () => {
          await horde.spawnPreset?.({ population: 500 });
          return '已刷新 500 尸潮预设';
        },
      },
      {
        id: 'horde-spawn-1000',
        label: '刷 1000 尸潮',
        hint: '高密压测规模',
        tone: 'warn',
        run: async () => {
          await horde.spawnPreset?.({ population: 1000 });
          return '已刷新 1000 尸潮压测预设';
        },
      },
      {
        id: 'horde-sound-lure',
        label: '镜头处炮击引怪',
        hint: '300m 声源诱导',
        run: () => {
          const cam = getMap()?.getCameraState?.() || { x: 0, z: 0 };
          horde.triggerSoundEvent?.(cam.x, cam.z, 300, 1.0, 'explosion');
          return `已于 (${Math.round(cam.x)}, ${Math.round(cam.z)}) 触发 300m 炮击声源`;
        },
      },
      {
        id: 'horde-debug-impact',
        label: '定点试爆结算',
        hint: '检验击杀/尸体池',
        tone: 'danger',
        run: () => {
          const sample = horde.getSampleZombiePos?.() || null;
          const cam = getMap()?.getCameraState?.() || { x: 0, z: 0 };
          const x = Number.isFinite(sample?.x) ? sample.x : cam.x;
          const z = Number.isFinite(sample?.z) ? sample.z : cam.z;
          horde.triggerDebugImpact?.({
            x,
            z,
            radiusM: 22,
            innerRadiusM: 8,
            damage: 240,
            source: 'fixed_wing',
            tier: 'medium',
          });
          return `已于 (${Math.round(x)}, ${Math.round(z)}) 执行试爆结算`;
        },
      },
      {
        id: 'horde-reset-span',
        label: '解除视距锁定',
        hint: 'spanDebug → auto',
        run: () => {
          horde.setSpanDebug?.(null);
          spanRange.setValue(0);
          return '已恢复真实相机视距分级';
        },
      },
    ], ctx));
    frag.appendChild(secScen);

    // 2. 开关与参数调谐
    const secTune = createSection('渲染与结算参数', '实时调谐');
    const fogToggle = createToggleRow({
      id: 'horde-fog-reveal',
      label: '迷雾透视覆盖',
      desc: '忽略战争迷雾强制显示全部尸群（仅调测）',
      checked: Boolean(snap0.fogRevealOverride),
      onChange: next => horde.setFogRevealOverride?.(next),
    }, ctx);
    secTune.appendChild(fogToggle.el);

    const nearRange = createRangeRow({
      id: 'horde-near-budget',
      label: '近景个体预算 (nearBudget)',
      min: 32,
      max: 400,
      step: 16,
      value: Number(snap0.nearBudget || 320),
      format: v => `${v} 只`,
      onChange: v => horde.setNearBudget?.(v),
    }, ctx);
    secTune.appendChild(nearRange.el);

    const spanRange = createRangeRow({
      id: 'horde-span-debug',
      label: '强制视距分级 (0=自动)',
      min: 0,
      max: 900,
      step: 25,
      value: Number(snap0.spanDebugOverride || 0),
      format: v => (v <= 0 ? '自动' : `${v} m`),
      onChange: v => horde.setSpanDebug?.(v <= 0 ? null : v),
    }, ctx);
    secTune.appendChild(spanRange.el);

    const corpseStepper = createStepperRow({
      id: 'horde-max-corpses',
      label: '尸体池上限 (maxCorpses)',
      min: 32,
      max: 512,
      step: 32,
      value: Number(cs0.maxCorpses || 160),
      format: v => `${v} 具`,
      onChange: v => horde.setCorpsePolicy?.({ maxCorpses: v }),
    }, ctx);
    secTune.appendChild(corpseStepper.el);

    const wreckStepper = createStepperRow({
      id: 'horde-wreck-ttl',
      label: '载具残骸保留时长',
      min: 5,
      max: 120,
      step: 5,
      value: 30,
      format: v => `${v} s`,
      onChange: v => horde.setWreckTtlSec?.(v),
    }, ctx);
    secTune.appendChild(wreckStepper.el);
    frag.appendChild(secTune);

    // 3. 4Hz 遥测卡
    const secTele = createSection('4Hz 尸群只读遥测', 'LIVE', 'select');
    const tele = createTelemetryGrid([
      { key: 'pop', label: '存活 / 濒死 / 总数' },
      { key: 'kills', label: '累计击杀 / 尸体' },
      { key: 'lod', label: 'LOD1 / LOD2 / 远替' },
      { key: 'dc', label: '尸群 DC / Sim+Sync' },
      { key: 'wrecks', label: '残骸 / 血雾脉冲' },
      { key: 'audio', label: '群声槽位 (SCAV-5)' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    return {
      el: frag,
      refresh() {
        const h = getHorde();
        if (!h) return;
        const s = h.getSnapshot?.() || {};
        const c = h.getCombatStats?.() || {};
        const a = typeof h.getAudioStats === 'function' ? h.getAudioStats() : null;
        fogToggle.setChecked(Boolean(s.fogRevealOverride));
        tele.update({
          pop: `${s.aliveCount ?? 0} / ${c.dyingCount ?? 0} / ${s.populationCount ?? 0}`,
          kills: `${c.totalKills ?? 0} / ${c.activeCorpses ?? 0}`,
          lod: `${s.nearLod1Count ?? 0} / ${s.nearLod2Count ?? 0} / ${s.farImpostorCount ?? 0}`,
          dc: `${s.estimatedTotalDrawCalls ?? 0} DC · ${((s.lastSimMs || 0) + (s.lastSyncMs || 0)).toFixed(2)}ms`,
          wrecks: `${c.activeWrecks ?? 0} 辆 / ${c.bloodBurstsEmitted ?? 0}`,
          audio: a ? `${a.activeVoices ?? a.activeClusterSlots ?? 0} 路 · ${a.enabled === false ? '静音' : '就绪'}` : '待 SCAV-5 接入',
        });
      },
    };
  },
  getDiagnostics() {
    const h = getHorde();
    if (!h) return { available: false };
    return {
      available: true,
      snapshot: h.getSnapshot?.() || null,
      combat: h.getCombatStats?.() || null,
      audio: typeof h.getAudioStats === 'function' ? h.getAudioStats() : null,
    };
  },
});
