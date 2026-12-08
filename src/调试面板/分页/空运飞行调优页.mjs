/**
 * `/dev/airdrop-lab` 专属分页 2：飞行与折返调优（速度、高度、俯仰姿态、旋翼/短舱与压坡甩尾折返）。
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

function getLab() {
  return typeof window !== 'undefined' ? window.__SCV_AIRDROP_LAB__ || null : null;
}

const PROFILE_OPTIONS = Object.freeze([
  { value: 'c17', label: 'C-17 重型伞降' },
  { value: 'c130', label: 'C-130 战术伞降' },
  { value: 'v22', label: 'V-22 鱼鹰倾转' },
  { value: 'ch53', label: 'CH-53 长索重吊' },
  { value: 'ch47', label: 'CH-47F 双钩外挂' },
  { value: 'mh47', label: 'MH-47G 特战机降' },
]);

export const AIRDROP_FLIGHT_TUNING_DEV_TAB = Object.freeze({
  id: 'airdrop-flight-tuning',
  title: '飞行与折返调优',
  shortTitle: '飞行调优',
  description: '实时调节 6 构型巡航/高度、俯仰姿态、旋翼模糊盘、V-22 短舱倾转与拐头返航曲线',
  order: 20,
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
    const bindings = [];

    function patchField(key, value) {
      lab.setAnimationTuning({ profileKey: activeProfile, patch: { [key]: value } });
    }

    function syncAllControls() {
      const cfg = lab.getAnimationTuning(activeProfile) || {};
      for (const b of bindings) {
        if (Object.hasOwn(cfg, b.key)) {
          b.setValue(cfg[b.key]);
        }
      }
    }

    // 1. 构型选择与即时重播
    const secProfile = createSection('目标构型与快速生效', '按机型隔离', 'plane');
    const profSel = createSelectRow({
      id: 'ft-profile-select',
      label: '当前调优构型',
      value: activeProfile,
      options: PROFILE_OPTIONS,
      onChange: val => {
        activeProfile = val;
        lab.setFocusedProfile(val);
        syncAllControls();
      },
    }, ctx);
    secProfile.appendChild(profSel.el);

    secProfile.appendChild(createScenarioGrid([
      {
        id: 'ft-apply-replay',
        label: '按当前参数派发',
        hint: '立刻验证本机型动画',
        tone: 'safe',
        run: async () => {
          await lab.launchScenario(activeProfile);
          return `已按当前调优参数派出 ${activeProfile}`;
        },
      },
      {
        id: 'ft-reset-profile',
        label: '复位本机型默认',
        hint: '仅恢复当前所选构型',
        tone: 'warn',
        run: () => {
          lab.resetAnimationTuning(activeProfile);
          syncAllControls();
          return `已恢复 ${activeProfile} 默认飞行与折返参数`;
        },
      },
    ], ctx));
    frag.appendChild(secProfile);

    // 2. 巡航速度与高度包线
    const secSpeedAlt = createSection('巡航速度与高度包线', '进场阶段');
    const cfg0 = lab.getAnimationTuning(activeProfile) || {};
    const addRange = (parent, key, label, min, max, step, fmt) => {
      const ctrl = createRangeRow({
        id: `ft-${key}`,
        label,
        min,
        max,
        step,
        value: cfg0[key] ?? min,
        format: fmt,
        onChange: v => patchField(key, v),
      }, ctx);
      parent.appendChild(ctrl.el);
      bindings.push({ key, setValue: v => ctrl.setValue(v) });
    };

    addRange(secSpeedAlt, 'cruiseSpeedMps', '巡航速度 (m/s)', 20, 220, 2, v => `${v} m/s`);
    addRange(secSpeedAlt, 'dropSpeedMps', '投放 / 进近速度 (m/s)', 5, 130, 1, v => `${v} m/s`);
    addRange(secSpeedAlt, 'approachAltM', '进场巡航高度 (m)', 24, 220, 2, v => `${v} m`);
    addRange(secSpeedAlt, 'dropAltM', '悬停 / 开伞高度 (m)', 1.25, 140, 0.25, v => `${Number(v).toFixed(2)} m`);
    addRange(secSpeedAlt, 'decelDistM', '减速 / 倾转触发距 (m)', 120, 1000, 10, v => `${v} m`);
    frag.appendChild(secSpeedAlt);

    // 3. 机体姿态、旋翼与短舱动效
    const secAtt = createSection('机体姿态、旋翼与短舱', '机体动效');
    addRange(secAtt, 'approachPitchDeg', '进场俯仰角 (°)', -20, 12, 0.5, v => `${v}°`);
    addRange(secAtt, 'flarePitchDeg', '减速拉起抬头峰值 (°)', -4, 24, 0.5, v => `${v}°`);
    addRange(secAtt, 'hoverPitchDeg', '悬停稳态俯仰 (°)', -6, 10, 0.5, v => `${v}°`);
    addRange(secAtt, 'pitchDampRate', '俯仰响应阻尼', 1.5, 10, 0.2, v => Number(v).toFixed(1));
    addRange(secAtt, 'rotorSpeedScale', '旋翼转速倍率', 0.2, 2.0, 0.05, v => `${Number(v).toFixed(2)}×`);

    const blurToggle = createToggleRow({
      id: 'ft-blur-disc-vis',
      label: '显示防频闪模糊圆盘',
      desc: '开启旋转桨盘半透明模糊圈',
      checked: cfg0.blurDiscVisible !== false,
      onChange: next => patchField('blurDiscVisible', next),
    }, ctx);
    secAtt.appendChild(blurToggle.el);
    bindings.push({ key: 'blurDiscVisible', setValue: v => blurToggle.setChecked(Boolean(v)) });

    addRange(secAtt, 'blurDiscOpacity', '模糊圆盘透明度', 0, 0.6, 0.02, v => Number(v).toFixed(2));
    addRange(secAtt, 'v22InboundTiltRate', 'V-22 进场倾转速率', 1.5, 10, 0.5, v => Number(v).toFixed(1));
    addRange(secAtt, 'v22EgressTiltRate', 'V-22 离场回转倍率', 0.4, 2.5, 0.1, v => `${Number(v).toFixed(1)}×`);
    frag.appendChild(secAtt);

    // 4. 拐头返航曲线
    const secEgress = createSection('拐头返航与压坡甩尾', '离场轨迹');
    addRange(secEgress, 'egressSpeedMps', '离场脱离速度 (m/s)', 40, 240, 2, v => `${v} m/s`);
    addRange(secEgress, 'egressClimbDistM', '拉起爬升段长 (m)', 15, 450, 5, v => `${v} m`);
    addRange(secEgress, 'egressTurnRadiusM', '折返转弯半径 (m)', 40, 700, 5, v => `${v} m`);
    addRange(secEgress, 'maxBankDeg', '最大压坡滚转角 (°)', 16, 45, 1, v => `${v}°`);

    const turnSideSel = createSelectRow({
      id: 'ft-force-turn-side',
      label: '强制折返转弯方向',
      value: cfg0.forceTurnSide || 'auto',
      options: [
        { value: 'auto', label: '智能分流 + 边界避让 (auto)' },
        { value: 'left', label: '强制左转压坡 (left)' },
        { value: 'right', label: '强制右转压坡 (right)' },
      ],
      onChange: val => patchField('forceTurnSide', val),
    }, ctx);
    secEgress.appendChild(turnSideSel.el);
    bindings.push({ key: 'forceTurnSide', setValue: v => turnSideSel.setValue(v || 'auto') });
    frag.appendChild(secEgress);

    // 5. 4Hz 姿态遥测
    const secTele = createSection('4Hz 飞行姿态遥测', 'LIVE');
    const tele = createTelemetryGrid([
      { key: 'spdAlt', label: '航速 / 离地高 AGL' },
      { key: 'att', label: '俯仰 Pitch / 滚转 Roll' },
      { key: 'tilt', label: '短舱倾转 / 阶段' },
      { key: 'egress', label: '折返方向 / 耗时' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    return {
      el: frag,
      refresh() {
        const l = getLab();
        if (!l) return;
        const st = l.getState();
        if (st.focusedProfile && st.focusedProfile !== activeProfile) {
          activeProfile = st.focusedProfile;
          profSel.setValue(activeProfile);
          syncAllControls();
        }
        const flights = l.getFlightTelemetryList?.() || [];
        const tracked = flights.find(f => f.profileKey === activeProfile) || flights[0] || null;
        tele.update({
          spdAlt: tracked ? `${tracked.speedMps} m/s · ${tracked.aglM} m` : '--',
          att: tracked ? `${tracked.pitchDeg}° / ${tracked.rollDeg}°` : '--',
          tilt: tracked ? `${tracked.tiltDeg}° · ${tracked.flightPhase}` : '--',
          egress: tracked ? `${tracked.egressTurnDirection || '进场'} · ${tracked.egressTimeSec}s` : '--',
        });
      },
    };
  },
  getDiagnostics() {
    const l = getLab();
    return l ? { tuning: l.getAnimationTuning(), diff: l.getAnimationTuningDiff() } : { available: false };
  },
});
