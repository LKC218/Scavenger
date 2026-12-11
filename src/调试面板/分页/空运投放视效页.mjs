/**
 * `/dev/airdrop-lab` 专属分页 3：投放与视效调优（吊索钟摆、MH-47G 尾跳板、伞降风场、下洗信标与 Diff 导出）。
 * 仅调用公开句柄 window.__SCV_AIRDROP_LAB__。
 */

import {
  createSection,
  createScenarioGrid,
  createToggleRow,
  createRangeRow,
  createSelectRow,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';
import { AIRLIFT_LIVERY_OVERRIDE_OPTIONS } from '../../程序化载具/载具涂装覆写.mjs';

function getLab() {
  return typeof window !== 'undefined' ? window.__SCV_AIRDROP_LAB__ || null : null;
}

const PROFILE_OPTIONS = Object.freeze([
  { value: 'ch53', label: 'CH-53 长索重吊' },
  { value: 'ch47', label: 'CH-47F 双钩外挂' },
  { value: 'mh47', label: 'MH-47G 特战机降' },
  { value: 'v22', label: 'V-22 鱼鹰倾转' },
  { value: 'c17', label: 'C-17 重型伞降' },
  { value: 'c130', label: 'C-130 战术伞降' },
]);

export const AIRDROP_DELIVERY_VFX_DEV_TAB = Object.freeze({
  id: 'airdrop-delivery-vfx',
  title: '投放与视效调优',
  shortTitle: '投放视效',
  description: '吊索钟摆、MH-47G 尾跳板、伞降风场、下洗信标调优及 Diff JSON 导出',
  order: 30,
  routes: ['airdrop-lab'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-107',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const lab = getLab();
    if (!lab) {
      frag.appendChild(createInfoNote('当前页面未挂载 window.__SCV_AIRDROP_LAB__。', 'warn'));
      return { el: frag };
    }

    let activeProfile = lab.getState().focusedProfile || 'ch53';
    const profileBindings = [];
    const globalBindings = [];
    let diffPreviewEl = null;

    function patchProfile(key, value) {
      lab.setAnimationTuning({ profileKey: activeProfile, patch: { [key]: value } });
    }

    function patchGlobal(key, value) {
      lab.setAnimationTuning({ global: { [key]: value } });
    }

    function syncControls() {
      const full = lab.getAnimationTuning() || {};
      const pt = full.profiles?.[activeProfile] || {};
      const gl = full.global || {};
      for (const b of profileBindings) {
        if (Object.hasOwn(pt, b.key)) b.setValue(pt[b.key]);
      }
      for (const b of globalBindings) {
        if (Object.hasOwn(gl, b.key)) b.setValue(gl[b.key]);
      }
    }

    const full0 = lab.getAnimationTuning() || {};
    const pt0 = full0.profiles?.[activeProfile] || {};
    const gl0 = full0.global || {};

    // 1. 构型选择
    const secHead = createSection('构型绑定', 'SSOT 调优', 'ground');
    const profSel = createSelectRow({
      id: 'dv-profile-select',
      label: '当前调节构型',
      value: activeProfile,
      options: PROFILE_OPTIONS,
      onChange: val => {
        activeProfile = val;
        lab.setFocusedProfile(val);
        syncControls();
      },
    }, ctx);
    secHead.appendChild(profSel.el);
    frag.appendChild(secHead);

    const addProfileRange = (parent, key, label, min, max, step, fmt) => {
      const ctrl = createRangeRow({
        id: `dv-${key}`,
        label,
        min,
        max,
        step,
        value: pt0[key] ?? min,
        format: fmt,
        onChange: v => patchProfile(key, v),
      }, ctx);
      parent.appendChild(ctrl.el);
      profileBindings.push({ key, setValue: v => ctrl.setValue(v) });
    };

    // 2. 吊索与钟摆物理
    const secSling = createSection('吊索与钟摆动力学', 'CH-53 / CH-47 / V-22');
    addProfileRange(secSling, 'slingLengthM', '主吊索长度 (m)', 0, 26, 0.5, v => `${Number(v).toFixed(1)} m`);
    addProfileRange(secSling, 'hookSpacingHalfM', 'CH-47 双钩前后半距 (m)', 0.5, 5.0, 0.1, v => `${Number(v).toFixed(1)} m`);
    addProfileRange(secSling, 'hoverDeliverSec', '悬停垂降时长 (s)', 0.5, 4.5, 0.05, v => `${Number(v).toFixed(2)} s`);
    addProfileRange(secSling, 'retractSec', '脱钩后收索时长 (s)', 0.2, 2.0, 0.05, v => `${Number(v).toFixed(2)} s`);
    addProfileRange(secSling, 'pendulumDamping', '钟摆阻尼系数', 0.2, 6.0, 0.05, v => Number(v).toFixed(2));
    addProfileRange(secSling, 'pendulumDragGain', '前飞尾拖气动增益', 0, 0.015, 0.0005, v => Number(v).toFixed(4));
    addProfileRange(secSling, 'pendulumMaxPitchDeg', '最大前后摆角 (°)', 0, 40, 1, v => `${v}°`);
    frag.appendChild(secSling);

    // 3. MH-47G 尾跳板机降
    const secRamp = createSection('MH-47G 尾跳板机降', '贴地快卸');
    addProfileRange(secRamp, 'rampAnchorLeadM', '悬停前移锚点 (m)', 0, 15, 0.5, v => `${Number(v).toFixed(1)} m`);
    addProfileRange(secRamp, 'rampDeploySec', '跳板下放时长 (s)', 0.15, 1.5, 0.05, v => `${Number(v).toFixed(2)} s`);
    addProfileRange(secRamp, 'rampUnloadSec', '特战车驶出结束 (s)', 0.6, 3.5, 0.05, v => `${Number(v).toFixed(2)} s`);
    addProfileRange(secRamp, 'rampCloseSec', '收板拉起时刻 (s)', 0.8, 4.5, 0.05, v => `${Number(v).toFixed(2)} s`);
    addProfileRange(secRamp, 'rampPropwashGain', '尾流推进尘浪增益', 0, 2.5, 0.05, v => `${Number(v).toFixed(2)}×`);
    frag.appendChild(secRamp);

    // 4. 伞降风场、下洗与信标
    const secEnv = createSection('伞降、风场、下洗与信标', '全局与视效');
    const canopySel = createSelectRow({
      id: 'dv-canopy-palette',
      label: '空投降落伞军用配色',
      value: gl0.canopyPalette || 'od',
      options: [
        { value: 'od', label: '现代橄榄绿 + 识辨瓣 (od)' },
        { value: 'desert', label: '沙漠卡其 + 深褐带 (desert)' },
      ],
      onChange: val => patchGlobal('canopyPalette', val),
    }, ctx);
    secEnv.appendChild(canopySel.el);
    globalBindings.push({ key: 'canopyPalette', setValue: v => canopySel.setValue(v) });

    const retroToggle = createToggleRow({
      id: 'dv-retro-rockets',
      label: '探杆触发低空反推火箭',
      desc: '开启 C-17 / C-130 触地 ~0.50s 暴燃与浓烟穹顶',
      checked: gl0.retroEnabled !== false,
      onChange: next => patchGlobal('retroEnabled', next),
    }, ctx);
    secEnv.appendChild(retroToggle.el);
    globalBindings.push({ key: 'retroEnabled', setValue: v => retroToggle.setChecked(Boolean(v)) });

    const addGlobalRange = (key, label, min, max, step, fmt) => {
      const ctrl = createRangeRow({
        id: `dv-${key}`,
        label,
        min,
        max,
        step,
        value: gl0[key] ?? min,
        format: fmt,
        onChange: v => patchGlobal(key, v),
      }, ctx);
      secEnv.appendChild(ctrl.el);
      globalBindings.push({ key, setValue: v => ctrl.setValue(v) });
    };
    addGlobalRange('windSpeedMps', '高空与地表风速 (m/s)', 0, 15, 0.5, v => `${Number(v).toFixed(1)} m/s`);
    addGlobalRange('windDirDeg', '风向方位角 (°)', 0, 360, 5, v => `${v}°`);
    addGlobalRange('windGustStrength', '阵风湍流强度', 0, 1.5, 0.05, v => Number(v).toFixed(2));

    addProfileRange(secEnv, 'downwashMaxAltM', '下洗贴地生效高度 (m)', 0, 80, 2, v => `${v} m`);
    addProfileRange(secEnv, 'downwashGain', '下洗强度增益', 0, 2.2, 0.05, v => `${Number(v).toFixed(2)}×`);

    const beaconSel = createSelectRow({
      id: 'dv-beacon-override',
      label: '彩色信号烟柱配色覆写',
      value: gl0.beaconPresetOverride || 'auto',
      options: [
        { value: 'auto', label: '按机型自动 (auto)' },
        { value: 'dz_green', label: 'DZ 信号绿 (dz_green)' },
        { value: 'dz_violet', label: 'DZ 信号紫 (dz_violet)' },
        { value: 'lz_orange', label: 'LZ 信号橘红 (lz_orange)' },
        { value: 'lz_amber', label: 'LZ 信号琥珀 (lz_amber)' },
      ],
      onChange: val => patchGlobal('beaconPresetOverride', val),
    }, ctx);
    secEnv.appendChild(beaconSel.el);
    globalBindings.push({ key: 'beaconPresetOverride', setValue: v => beaconSel.setValue(v || 'auto') });

    const liverySel = createSelectRow({
      id: 'dv-airlift-livery',
      label: '空运专机涂装方案 (5 机型)',
      value: gl0.airliftLiveryOverride || 'auto',
      options: AIRLIFT_LIVERY_OVERRIDE_OPTIONS,
      onChange: val => patchGlobal('airliftLiveryOverride', val),
    }, ctx);
    secEnv.appendChild(liverySel.el);
    globalBindings.push({ key: 'airliftLiveryOverride', setValue: v => liverySel.setValue(v || 'auto') });
    frag.appendChild(secEnv);

    // 5. 4Hz 投放/音效遥测与 Diff 导出
    const secOut = createSection('遥测、Diff 导出与还原', '落地闭环');
    const tele = createTelemetryGrid([
      { key: 'slingRamp', label: '索长 / 摆角 / 尾跳板' },
      { key: 'dwBeacon', label: '下洗强度 / 活跃信标' },
      { key: 'audio', label: '空运声部 / 下洗声源' },
      { key: 'diffCnt', label: '已修改参数项数' },
    ]);
    secOut.appendChild(tele.el);

    diffPreviewEl = document.createElement('pre');
    diffPreviewEl.className = 'devp-diag-preview';
    diffPreviewEl.hidden = true;

    secOut.appendChild(createScenarioGrid([
      {
        id: 'dv-copy-diff',
        label: '复制调优 Diff JSON',
        hint: '仅含相对基线改动的键',
        tone: 'safe',
        run: async () => {
          const diff = lab.getAnimationTuningDiff();
          const jsonText = JSON.stringify(diff, null, 2);
          diffPreviewEl.hidden = false;
          diffPreviewEl.textContent = jsonText;
          let copied = false;
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(jsonText);
              copied = true;
            }
          } catch {
            copied = false;
          }
          return copied
            ? `已复制调优 Diff JSON（${diff.changedCount} 项变更）`
            : `剪贴板受限，已在下方展示 Diff JSON（${diff.changedCount} 项变更）`;
        },
      },
      {
        id: 'dv-reset-all',
        label: '恢复全部默认基线',
        hint: '清空所有调优覆写',
        tone: 'danger',
        run: () => {
          lab.resetAnimationTuning();
          syncControls();
          diffPreviewEl.hidden = true;
          diffPreviewEl.textContent = '';
          return '已还原全部 6 机型与全局视效默认基线';
        },
      },
    ], ctx));
    secOut.appendChild(diffPreviewEl);
    frag.appendChild(secOut);

    return {
      el: frag,
      refresh() {
        const l = getLab();
        if (!l) return;
        const st = l.getState();
        if (st.focusedProfile && st.focusedProfile !== activeProfile) {
          activeProfile = st.focusedProfile;
          profSel.setValue(activeProfile);
          syncControls();
        }
        const flights = l.getFlightTelemetryList?.() || [];
        const tracked = flights.find(f => f.profileKey === activeProfile) || flights[0] || null;
        const diag = l.getDiagStats?.() || {};
        const aud = l.getAudioTelemetry?.() || {};
        const diff = l.getAnimationTuningDiff?.() || { changedCount: 0 };
        const tv = aud.spatial?.transportVoiceStats || {};
        const aa = aud.air?.airdropAudioStats || {};
        tele.update({
          slingRamp: tracked
            ? `${tracked.slingLenM}m · ${tracked.slingPendulumPitchDeg}° · 板${Math.round(tracked.rampOpen01 * 100)}%`
            : '--',
          dwBeacon: tracked
            ? `${tracked.downwashIntensity} · 烟${diag.beaconStats?.activeBeacons ?? 0} 索${diag.rotorSlingStats?.activeSlings ?? 0}`
            : `烟${diag.beaconStats?.activeBeacons ?? 0} 索${diag.rotorSlingStats?.activeSlings ?? 0}`,
          audio: aud.enabled
            ? `声部 ${tv.scheduledTransportCount ?? 0}/${tv.maxTransportVoices ?? 3} · 下洗 ${aa.downwashActive ? '开' : '关'}`
            : '音效未开启',
          diffCnt: `${diff.changedCount ?? 0} 项`,
        });
      },
    };
  },
  getDiagnostics() {
    const l = getLab();
    return l ? l.getAnimationTuningDiff() : { available: false };
  },
});
