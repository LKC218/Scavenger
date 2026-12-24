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
  createSelectRow,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';

function getHorde() {
  return typeof window !== 'undefined' ? window.__SCV_HORDE__ || null : null;
}

function getHordeLab() {
  return typeof window !== 'undefined' ? window.__SCV_HORDE_LAB__ || null : null;
}

function getMap() {
  return typeof window !== 'undefined' ? window.__SCV_MAP__ || null : null;
}

export const HORDE_DEV_TAB = Object.freeze({
  id: 'horde-combat',
  title: '尸群攻防',
  shortTitle: '尸群攻防',
  description: 'SCAV-3/4/5/42 尸群实验室沙盘、声源引怪、攻防爆破、迷雾透视与 4Hz 分级遥测',
  order: 10,
  routes: ['play', 'horde-lab', 'editor'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-40',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const horde = getHorde();
    const lab = getHordeLab();
    if (!horde) {
      frag.appendChild(createInfoNote('当前页面未挂载 window.__SCV_HORDE__（仅 9km 实战/尸群实验室可用）。', 'warn'));
      return { el: frag };
    }

    const snap0 = horde.getSnapshot?.() || {};
    const cs0 = horde.getCombatStats?.() || {};
    const lab0 = lab?.getSnapshot?.() || null;

    let toolSel = null;
    let speedSel = null;
    let simFogToggle = null;
    let simFogRadiusRange = null;
    let clusterToggle = null;
    let stateDotsToggle = null;

    // 0. 仅 /horde-lab 激活：独立尸群实验室沙盘控制区（SCAV-42）
    if (lab && lab0) {
      const secLab = createSection('9km 尸群实验室（0 载具沙盘）', 'HORDE LAB', 'warn');
      secLab.appendChild(createInfoNote(
        '默认 0 载具冷启动、全图透视；可随时从左上角 129 车抽屉按需招车测攻防，测完点下方「清空临时载具」回归纯净观察。',
        'select',
      ));
      secLab.appendChild(createScenarioGrid([
        {
          id: 'horde-lab-scen-hangar',
          label: '机场高密黑潮',
          hint: '(0, 85) · 800 只',
          run: async () => {
            await lab.applyScenario('airbase_hangar');
            return '已切换至机场高密黑潮（800 只）';
          },
        },
        {
          id: 'horde-lab-scen-town',
          label: '东侧街区黑潮',
          hint: '(500, 700) · 1500 只',
          run: async () => {
            await lab.applyScenario('town_east');
            return '已切换至东侧街区黑潮（1500 只）';
          },
        },
        {
          id: 'horde-lab-scen-tide5000',
          label: '机场 5000 洪峰',
          hint: '(0, 85) · 5000 只密潮',
          tone: 'warn',
          run: async () => {
            await lab.applyScenario('airbase_tide_5000');
            return '已切换至机场 5000 黑潮洪峰（3500 近模预算可用）';
          },
        },
        {
          id: 'horde-lab-scen-tide8000',
          label: '8000 全城密潮',
          hint: '(0, 85) · 8000 只压测',
          tone: 'warn',
          run: async () => {
            await lab.applyScenario('city_tide_8000');
            return '已切换至 8000 全城密潮压测';
          },
        },
        {
          id: 'horde-lab-scen-tide15000',
          label: '15000 街道洪峰',
          hint: '万人黑潮 + 动画广告牌',
          tone: 'danger',
          run: async () => {
            await lab.applyScenario('street_tide_15000');
            return '已切换至 15000 街道黑潮洪峰（1 DC 动画广告牌 + 持久血海）';
          },
        },
        {
          id: 'horde-lab-scen-tide20000',
          label: '20000 极限尸海',
          hint: 'RESTAND 级 2 万尸海',
          tone: 'danger',
          run: async () => {
            await lab.applyScenario('epic_tide_20000');
            return '已切换至 20000 极限尸海压测';
          },
        },
        {
          id: 'horde-lab-clear-blood',
          label: '清空地表血海',
          hint: '重置 1 DC 持久血污层',
          run: () => {
            horde.clearBloodSea?.();
            return '已清空战区持久血海画布';
          },
        },
        {
          id: 'horde-lab-scen-macro',
          label: '三区黑潮压测',
          hint: '全图 2500 只缩放',
          run: async () => {
            await lab.applyScenario('macro_3zones');
            return '已切换至三区黑潮压测分布（2500 只）';
          },
        },
        {
          id: 'horde-lab-spawn-zy04',
          label: '投放 ZHONGYA-04 机器人蜘蛛',
          hint: '镜头中心直接投放并自动烧尸',
          tone: 'warn',
          run: async () => {
            const cam = getMap()?.getCameraState?.()?.center || { x: 0, z: 85 };
            const res = await lab.spawnSpecialBotAt?.(cam.x, cam.z);
            return res?.ok ? `已投放 ZHONGYA-04 机器人蜘蛛（共 ${res.count} 台）` : (res?.reason || '投放未成功');
          },
        },
        {
          id: 'horde-lab-airdrop-zy04-ch53',
          label: 'CH-53K 单钩空运蜘蛛',
          hint: '重型单钩长索 + 落地唤醒自检',
          tone: 'select',
          run: async () => {
            const cam = getMap()?.getCameraState?.()?.center || { x: 0, z: 85 };
            const sp = typeof window !== 'undefined' ? window.__SCV_SPECIAL_UNITS__ : null;
            const res = await sp?.airdropAt?.(cam.x, cam.z, 'ch53');
            return res?.ok ? '已呼叫 CH-53K 单钩长索吊运 ZHONGYA-04 机器人蜘蛛' : (res?.reason || '空运调度未执行');
          },
        },
        {
          id: 'horde-lab-airdrop-zy04-ch47',
          label: 'CH-47F 双钩空运蜘蛛',
          hint: '纵列前后双钩吊机动画 + 唤醒',
          tone: 'select',
          run: async () => {
            const cam = getMap()?.getCameraState?.()?.center || { x: 0, z: 85 };
            const sp = typeof window !== 'undefined' ? window.__SCV_SPECIAL_UNITS__ : null;
            const res = await sp?.airdropAt?.(cam.x, cam.z, 'ch47');
            return res?.ok ? '已呼叫 CH-47F 纵列双钩吊运 ZHONGYA-04 机器人蜘蛛' : (res?.reason || '空运调度未执行');
          },
        },
        {
          id: 'horde-lab-airdrop-zy04-v22',
          label: 'V-22 短索空运蜘蛛',
          hint: '倾转双井 V 型短索吊机动画',
          tone: 'select',
          run: async () => {
            const cam = getMap()?.getCameraState?.()?.center || { x: 0, z: 85 };
            const sp = typeof window !== 'undefined' ? window.__SCV_SPECIAL_UNITS__ : null;
            const res = await sp?.airdropAt?.(cam.x, cam.z, 'v22');
            return res?.ok ? '已呼叫 V-22 倾转双井短索吊运 ZHONGYA-04 机器人蜘蛛' : (res?.reason || '空运调度未执行');
          },
        },
        {
          id: 'horde-lab-clear-vehicles',
          label: '清空临时载具',
          hint: '回归 0 载具态',
          run: () => {
            lab.clearVehicles();
            window.__SCV_SPECIAL_UNITS__?.clear?.();
            return '已清空全部场上载具与特殊战备，恢复 0 载具纯净观察';
          },
        },
        {
          id: 'horde-lab-clear-dummies',
          label: '清空诱敌桩',
          hint: '移除全部虚拟目标',
          run: () => {
            lab.clearDummies();
            return '已清空全部静态诱敌桩';
          },
        },
        {
          id: 'horde-lab-tool-reset',
          label: '退出笔刷观察',
          hint: '左键恢复默认',
          run: () => {
            lab.setToolMode('observe');
            toolSel?.setValue?.('observe');
            return '已恢复自由观察模式';
          },
        },
      ], ctx));

      toolSel = createSelectRow({
        id: 'horde-lab-tool',
        label: '左键沙盘工具',
        options: (lab.tools || []).map(t => ({ value: t.id, label: t.label })),
        value: lab0.toolMode || 'observe',
        onChange: v => lab.setToolMode(v),
      }, ctx);
      secLab.appendChild(toolSel.el);

      speedSel = createSelectRow({
        id: 'horde-lab-timescale',
        label: '仿真时间倍率',
        options: [
          { value: '0', label: '暂停 (0×)' },
          { value: '0.25', label: '慢放细节 (0.25×)' },
          { value: '0.5', label: '半速观察 (0.5×)' },
          { value: '1', label: '正常流速 (1×)' },
          { value: '2', label: '快进压测 (2×)' },
        ],
        value: String(lab0.timeScale ?? 1),
        onChange: v => lab.setTimeScale(Number(v)),
      }, ctx);
      secLab.appendChild(speedSel.el);

      simFogToggle = createToggleRow({
        id: 'horde-lab-sim-fog',
        label: '模拟镜头战争迷雾',
        desc: '以当前相机焦点为圆形侦察视野，测试迷雾裁剪与迷雾脱敏 3D 群声',
        checked: Boolean(lab0.simFogEnabled),
        onChange: next => {
          lab.setSimFog(next);
          fogToggle?.setChecked?.(!next);
        },
      }, ctx);
      secLab.appendChild(simFogToggle.el);

      simFogRadiusRange = createRangeRow({
        id: 'horde-lab-fog-radius',
        label: '模拟侦察半径',
        min: 60,
        max: 600,
        step: 20,
        value: Number(lab0.simFogRadiusM || 220),
        format: v => `${v} m`,
        onChange: v => lab.setSimFog(lab.getSnapshot().simFogEnabled, v),
      }, ctx);
      secLab.appendChild(simFogRadiusRange.el);

      clusterToggle = createToggleRow({
        id: 'horde-lab-overlay-clusters',
        label: '团簇包络圈叠层',
        desc: '1 DC 绘制 ≤64 团簇质心与真实半径包络',
        checked: Boolean(lab0.showClusterOverlay),
        onChange: next => lab.setOverlays({ clusters: next }),
      }, ctx);
      secLab.appendChild(clusterToggle.el);

      stateDotsToggle = createToggleRow({
        id: 'horde-lab-overlay-states',
        label: 'AI 行为状态色标',
        desc: '灰绿游荡 · 金黄闻声 · 猩红追击 · 橙色搜索 · 青蓝返乡',
        checked: Boolean(lab0.showStateDots),
        onChange: next => lab.setOverlays({ stateDots: next }),
      }, ctx);
      secLab.appendChild(stateDotsToggle.el);

      frag.appendChild(secLab);
    }

    // 1. 场景一键卡
    const secScen = createSection('尸潮与攻防场景', 'SCAV-3/4/5', 'ground');
    secScen.appendChild(createScenarioGrid([
      {
        id: 'horde-spawn-500',
        label: '刷 500 尸潮',
        hint: '轻载近战验证',
        run: async () => {
          await horde.spawnPreset?.({ population: 500 });
          return '已刷新 500 尸潮预设';
        },
      },
      {
        id: 'horde-spawn-1200',
        label: '刷 1200 尸潮',
        hint: '标准高密黑潮',
        run: async () => {
          await horde.spawnPreset?.({ population: 1200 });
          return '已刷新 1200 尸潮预设';
        },
      },
      {
        id: 'horde-spawn-2500',
        label: '刷 2500 尸潮',
        hint: '中大群黑潮压测',
        tone: 'warn',
        run: async () => {
          await horde.spawnPreset?.({ population: 2500 });
          return '已刷新 2500 黑潮压测预设';
        },
      },
      {
        id: 'horde-spawn-5000',
        label: '刷 5000 密潮',
        hint: '机场 5000 黑潮洪峰',
        tone: 'danger',
        run: async () => {
          await horde.spawnPreset?.({ population: 5000, focusCenter: { x: 0, z: 85, radiusM: 125 } });
          return '已刷新 5000 机场黑潮洪峰';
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
            splashOuterM: 22,
            splashInnerM: 8,
            edgeMultiplier: 0.25,
            canBlastThroughWalls: true,
            damage: 240,
            sourceKind: 'fixed_wing',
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

    const restModeToggle = createToggleRow({
      id: 'horde-rest-cluster-mode',
      label: '静默聚堆待机 (RESTAND)',
      desc: '未惊动时原地高密聚堆静止待机，受视野/声源刺激后 12m 连锁唤醒冲锋；关闭则自由游荡',
      checked: (horde.getIdleBehavior?.() || 'rest_cluster') === 'rest_cluster',
      onChange: next => horde.setIdleBehavior?.(next ? 'rest_cluster' : 'wander'),
    }, ctx);
    secTune.appendChild(restModeToggle.el);

    const materialPresetSel = createSelectRow({
      id: 'horde-material-preset',
      label: '丧尸材质压暗档位 (SCAV-48)',
      options: (horde.getMaterialPresets?.() || [
        { key: 'light', label: '轻压暗 · 清透写实' },
        { key: 'standard', label: '标准写实 · 污浊立体（默认）' },
        { key: 'heavy', label: '重度黑潮 · RESTAND 暗影' },
      ]).map(p => ({ value: p.key, label: p.label })),
      value: horde.getMaterialPreset?.() || 'standard',
      onChange: v => horde.setMaterialPreset?.(v),
    }, ctx);
    secTune.appendChild(materialPresetSel.el);

    const shakeToggle = createToggleRow({
      id: 'horde-camera-shake',
      label: '主镜头打击微震 (SCAV-61)',
      desc: '重炮/航弹/30mm 命中时按距离与视距自适应触发短促 1~3px 级微震',
      checked: horde.getCameraShakeEnabled ? Boolean(horde.getCameraShakeEnabled()) : true,
      onChange: next => horde.setCameraShakeEnabled?.(next),
    }, ctx);
    secTune.appendChild(shakeToggle.el);

    const oxidizeToggle = createToggleRow({
      id: 'horde-blood-oxidize',
      label: '地表血渍缓慢氧化 (SCAV-59)',
      desc: '开启后老血渍随战斗缓慢氧化淡化，持久战保持路面标线清晰',
      checked: Boolean(horde.getBloodSeaStats?.()?.oxidizeEnabled ?? true),
      onChange: next => horde.setBloodSeaOxidize?.(next),
    }, ctx);
    secTune.appendChild(oxidizeToggle.el);

    const nearRange = createRangeRow({
      id: 'horde-near-budget',
      label: '近景个体预算 (nearBudget)',
      min: 64,
      max: 3500,
      step: 64,
      value: Number(snap0.nearBudget || 2400),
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
    const teleItems = [
      { key: 'pop', label: '存活 / 濒死 / 总数' },
      { key: 'kills', label: '累计击杀 / 解体 / 尸体' },
      { key: 'lod', label: 'LOD1 / LOD2 / 远替' },
      { key: 'dc', label: '尸群 DC / Sim+Sync' },
      { key: 'wrecks', label: '血雾 / 血丝 / 血海印' },
      { key: 'audio', label: '群声 / 广告牌图集' },
    ];
    if (lab) {
      teleItems.push(
        { key: 'ai', label: '游荡 / 闻声 / 追击 / 搜' },
        { key: 'labMeta', label: '载具 / 诱敌桩 / 倍率' },
      );
    }
    const tele = createTelemetryGrid(teleItems);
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
        const b = typeof h.getBloodSeaStats === 'function' ? h.getBloodSeaStats() : null;
        const ls = lab?.getSnapshot?.() || null;
        fogToggle.setChecked(Boolean(s.fogRevealOverride));
        const payload = {
          pop: `${s.aliveCount ?? 0} / ${c.dyingCount ?? 0} / ${s.populationCount ?? 0}`,
          kills: `${c.totalKills ?? 0} / ${c.gibKills ?? 0} / ${c.activeCorpses ?? 0}`,
          lod: `${s.nearLod1Count ?? 0} / ${s.nearLod2Count ?? 0} / ${s.farImpostorCount ?? 0}`,
          dc: `${s.estimatedTotalDrawCalls ?? 0} DC · ${((s.lastSimMs || 0) + (s.lastSyncMs || 0)).toFixed(2)}ms`,
          wrecks: `${c.bloodBurstsEmitted ?? 0} / ${c.goreStreaksEmitted ?? 0} / ${b?.totalStamps ?? 0}印(${b?.activeTiles ?? 0}/${b?.maxTiles ?? 6}块)`,
          audio: `${a ? `${a.activeVoices ?? a.activeClusterSlots ?? 0}路` : '待接入'} · ${s.impostorAtlasReady ? '8向图集就绪' : '剪影回退'}`,
        };
        if (ls) {
          const hist = ls.stateHistogram || {};
          payload.ai = `${hist.roam ?? 0} / ${hist.investigate ?? 0} / ${hist.chase ?? 0} / ${hist.search ?? 0}`;
          payload.labMeta = `${ls.heroCount ?? 0} 车 · ${ls.dummyCount ?? 0} 桩 · ${ls.timeScale ?? 1}×`;
          simFogToggle?.setChecked?.(Boolean(ls.simFogEnabled));
          clusterToggle?.setChecked?.(Boolean(ls.showClusterOverlay));
          stateDotsToggle?.setChecked?.(Boolean(ls.showStateDots));
        }
        tele.update(payload);
      },
    };
  },
  getDiagnostics() {
    const h = getHorde();
    const lab = getHordeLab();
    if (!h) return { available: false };
    return {
      available: true,
      snapshot: h.getSnapshot?.() || null,
      combat: h.getCombatStats?.() || null,
      audio: typeof h.getAudioStats === 'function' ? h.getAudioStats() : null,
      lab: lab?.getSnapshot?.() || null,
    };
  },
});
