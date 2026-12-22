/**
 * `/dev/airdrop-lab` 专属分页 1：空运导演台（真实测试地点、6 机型+特种/双机/双车编排、时间轴慢放/跳段与 6 档审核镜头）。
 * 仅调用公开句柄 window.__SCV_AIRDROP_LAB__。
 */

import {
  createSection,
  createScenarioGrid,
  createToggleRow,
  createSelectRow,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';

function getLab() {
  return typeof window !== 'undefined' ? window.__SCV_AIRDROP_LAB__ || null : null;
}

export const AIRDROP_DIRECTOR_DEV_TAB = Object.freeze({
  id: 'airdrop-director',
  title: '空运导演台',
  shortTitle: '导演台',
  description: '真实 Airbase 9km 测试地点、6 机型与双机/LAPES 编排、时间轴控制、6 档审核镜头与净空辅助层',
  order: 10,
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

    const st0 = lab.getState?.() || {};
    let batchCount = 1;

    // 1. 真实测试地点与场景环境（4 处真图地标 + Alt+左键选落点 + 建筑/植被净空隐藏 + 移轴景深）
    const secSite = createSection('真实测试地点与场景环境', 'AIRBASE 9KM', 'ground');
    const siteList = lab.getTestSites?.() || [
      { id: 'apron_hangar', label: '中央停机坪 · 机库群' },
      { id: 'main_runway', label: '主跑道 · 开阔跑道段' },
      { id: 'urban_plaza', label: '北侧城区广场 · 高层街区' },
      { id: 'forest_slope', label: '西南林缘缓坡 · 11°山地' },
    ];
    const siteSel = createSelectRow({
      id: 'lab-site-select',
      label: '真实测试地点',
      value: st0.siteId || 'apron_hangar',
      options: [
        ...siteList.map(s => ({ value: s.id, label: s.label })),
        { value: 'custom', label: '自定义点地落点 (Alt+左键)' },
      ],
      onChange: async (val) => {
        if (val === 'custom') {
          lab.setPickDropPointMode(true);
        } else {
          lab.setPickDropPointMode(false);
          await lab.setTestSite(val);
        }
      },
    }, ctx);
    secSite.appendChild(siteSel.el);

    secSite.appendChild(createScenarioGrid([
      {
        id: 'lab-pick-drop-point',
        label: '地图点击选落点',
        hint: '亦支持随时 Alt+左键点地',
        tone: 'select',
        run: () => {
          const next = lab.setPickDropPointMode(!lab.getState().pickDropPointMode);
          return next
            ? '已进入选点模式：请在真实地图上点击目标落点（Esc 取消）'
            : '已退出点地选点模式';
        },
      },
    ], ctx));

    const buildingsToggle = createToggleRow({
      id: 'lab-show-buildings',
      label: '显示真实建筑与机库',
      desc: '关闭后可无遮挡检查近地悬停与尾跳板穿模',
      checked: st0.showBuildings !== false,
      onChange: next => lab.setShowBuildings(next),
    }, ctx);
    const foliageToggle = createToggleRow({
      id: 'lab-show-foliage',
      label: '显示 3D 树林与草丛',
      desc: '关闭后便于对照林坡纯地形净空与下洗尘环',
      checked: st0.showFoliage !== false,
      onChange: next => lab.setShowFoliage(next),
    }, ctx);
    const dofSel = createSelectRow({
      id: 'lab-dof-mode',
      label: 'A1 远景移轴景深',
      value: st0.dofMode || 'off',
      options: [
        { value: 'off', label: '关闭 (默认 A1 纯净基线)' },
        { value: 'soft', label: '柔和 (微缩轻移轴)' },
        { value: 'standard', label: '标准 (强微距移轴)' },
      ],
      onChange: val => lab.setDofMode(val),
    }, ctx);
    secSite.append(buildingsToggle.el, foliageToggle.el, dofSel.el);
    frag.appendChild(secSite);

    // 2. 6 机型触发卡、特种/双机/双车快捷编排与变体选择
    const secCast = createSection('6 机型编排与特种/双机齐飞', '全构型', 'air');
    secCast.appendChild(createScenarioGrid([
      {
        id: 'lab-launch-c17',
        label: 'C-17 重型伞降',
        hint: 'M1A2 五拍伞降+反推',
        run: async () => {
          const r = await lab.launchScenario('c17', { count: Math.min(2, batchCount) });
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : `已派出 C-17（${Math.min(2, batchCount)} 车）`;
        },
      },
      {
        id: 'lab-launch-c130',
        label: 'C-130 战术伞降',
        hint: 'Stryker / 连投',
        run: async () => {
          const r = await lab.launchScenario('c130', { count: batchCount });
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : `已派出 C-130（${batchCount} 车）`;
        },
      },
      {
        id: 'lab-launch-c130-lapes',
        label: 'C-130 LAPES 拉投',
        hint: '5m 超低空拖伞 M1A2',
        run: async () => {
          const r = await lab.launchScenario('c130_lapes');
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : '已派出 C-130 LAPES 超低空拉投';
        },
      },
      {
        id: 'lab-launch-c130-dual',
        label: 'C-130 双机反向折返',
        hint: '验证左右对称滚转',
        run: async () => {
          await lab.launchScenario('c130_dual_reverse');
          return '已派出双机 C-130 并列进场（折返自动左右分流）';
        },
      },
      {
        id: 'lab-launch-v22',
        label: 'V-22 鱼鹰倾转',
        hint: '带载 52° → 制动 96° → 悬停 90°',
        run: async () => {
          await lab.launchScenario('v22');
          return `已派出 ${lab.getState().selectedVariantByProfile?.v22 || 'US_MV-22_b'}`;
        },
      },
      {
        id: 'lab-launch-ch53',
        label: 'CH-53 长索重吊',
        hint: '13.5m+ 钟摆外挂',
        run: async () => {
          await lab.launchScenario('ch53');
          return `已派出 ${lab.getState().selectedVariantByProfile?.ch53 || 'US_CH53K'}`;
        },
      },
      {
        id: 'lab-launch-ch47',
        label: 'CH-47F 双钩外挂',
        hint: '支持双车串联外挂',
        run: async () => {
          const c = Math.min(2, batchCount);
          const r = await lab.launchScenario('ch47', { count: c });
          return r?.ok === false
            ? `派发失败：${r.reason || '超限'}`
            : `已派出 CH-47F（${c >= 2 ? '2×US_IFAV 串联' : '1×US_LMTV'}）`;
        },
      },
      {
        id: 'lab-launch-mh47',
        label: 'MH-47G 特战机降',
        hint: '1.75m 贴地尾跳板快卸',
        run: async () => {
          const r = await lab.launchScenario('mh47');
          return `已派出 ${r?.modelSlug || 'US_MH47'} 尾舱快卸`;
        },
      },
      {
        id: 'lab-launch-v22-tandem',
        label: 'V-22 双机协同重吊',
        hint: '2×V-22 共吊 Stryker',
        run: async () => {
          const r = await lab.launchScenario('v22_tandem');
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : '已派出双机 V-22 协同重吊 Stryker';
        },
      },
      {
        id: 'lab-launch-ch53-tandem',
        label: 'CH-53 双机协同重吊',
        hint: '2×CH-53 共吊 M1A2',
        run: async () => {
          const r = await lab.launchScenario('ch53_tandem');
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : '已派出双机 CH-53 协同重吊 M1A2';
        },
      },
      {
        id: 'lab-launch-ch47-tandem',
        label: 'CH-47 双机协同重吊',
        hint: '2×CH-47F 共吊 M1A2',
        run: async () => {
          const r = await lab.launchScenario('ch47_tandem');
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : '已派出双机 CH-47F 协同重吊 M1A2';
        },
      },
      {
        id: 'lab-launch-ch53-twin',
        label: 'CH-53 双车串列外挂',
        hint: '单机串挂 2×US_IFAV',
        run: async () => {
          const r = await lab.launchScenario('ch53_twin');
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : '已派出 CH-53 双车串列外挂（2×IFAV）';
        },
      },
      {
        id: 'lab-launch-ch47-twin',
        label: 'CH-47 双车双钩外挂',
        hint: '单机双钩 2×US_IFAV',
        run: async () => {
          const r = await lab.launchScenario('ch47_twin');
          return r?.ok === false ? `派发失败：${r.reason || '超限'}` : '已派出 CH-47 双车双钩外挂（2×IFAV）';
        },
      },
      {
        id: 'lab-launch-five-mix',
        label: '5 机全档错层齐飞',
        hint: 'C17+C130+V22+CH53+CH47',
        tone: 'safe',
        run: async () => {
          await lab.launchScenario('five_mix');
          return '已派出 5 机全档空域错层齐飞';
        },
      },
    ], ctx));

    const variantSel = createSelectRow({
      id: 'lab-variant-pick',
      label: '双变体细分子型号',
      value: st0.selectedVariantByProfile?.[st0.focusedProfile] || 'US_CH53K',
      options: [
        { value: 'US_MV-22_b', label: 'MV-22B 陆战队鱼鹰' },
        { value: 'US_CV-22_b', label: 'CV-22B 空军特战鱼鹰' },
        { value: 'US_CH53K', label: 'CH-53K 种马王' },
        { value: 'US_CH53', label: 'CH-53E 超级种马' },
        { value: 'US_Ch47', label: 'CH-47F 支奴干双钩' },
        { value: 'US_MH47', label: 'MH-47G 特战机降型' },
      ],
      onChange: val => {
        if (val.includes('V-22')) lab.setVariantForProfile('v22', val);
        else if (val.includes('CH53')) lab.setVariantForProfile('ch53', val);
        else if (val === 'US_MH47') lab.setVariantForProfile('mh47', val);
        else if (val === 'US_Ch47') lab.setVariantForProfile('ch47', val);
      },
    }, ctx);
    secCast.appendChild(variantSel.el);

    const qtySel = createSelectRow({
      id: 'lab-batch-count',
      label: '单机连投 / 串联辆数',
      value: '1',
      options: [
        { value: '1', label: '1 辆（默认单车）' },
        { value: '2', label: '2 辆（C-17 / CH-47 双车）' },
        { value: '3', label: '3 辆（C-130 三车一字）' },
      ],
      onChange: val => { batchCount = Number(val) || 1; },
    }, ctx);
    secCast.appendChild(qtySel.el);
    frag.appendChild(secCast);

    // 3. 时间轴控制与三段快进
    const secTime = createSection('时间轴与三段快进', '审核控制', 'select');
    secTime.appendChild(createScenarioGrid([
      {
        id: 'lab-toggle-pause',
        label: '暂停 / 继续',
        hint: '快捷键 Space',
        run: () => {
          const next = lab.setPaused(!lab.getState().paused);
          return next ? '已暂停时间轴（可单帧步进或拖镜头）' : '已恢复时间轴运行';
        },
      },
      {
        id: 'lab-replay-last',
        label: '重播本组动画',
        hint: '快捷键 R',
        run: async () => {
          await lab.replayLast();
          return '已重新派出本组场景';
        },
      },
      {
        id: 'lab-step-1',
        label: '单帧步进 +1',
        hint: '快捷键 .',
        run: () => {
          lab.stepFrames(1);
          return '已步进 +1 帧';
        },
      },
      {
        id: 'lab-step-5',
        label: '步进 +5 帧',
        hint: '细查触地/倾转瞬间',
        run: () => {
          lab.stepFrames(5);
          return '已步进 +5 帧';
        },
      },
      {
        id: 'lab-ff-transition',
        label: '跳至：减速倾转',
        hint: '拉起减速 / V-22 开始倾转',
        run: async () => {
          const ok = await lab.fastForwardToStage('transition');
          return ok ? '已快进至减速拉起 / 倾转过渡阶段' : '未命中过渡阶段';
        },
      },
      {
        id: 'lab-ff-deliver',
        label: '跳至：悬停/开伞',
        hint: '长索/尾跳板/主伞',
        run: async () => {
          const ok = await lab.fastForwardToStage('deliver');
          return ok ? '已快进至悬停交付 / 伞降关键帧' : '未命中交付阶段';
        },
      },
      {
        id: 'lab-ff-egress',
        label: '跳至：拐头折返',
        hint: '压坡 / 甩尾折返峰值',
        run: async () => {
          const ok = await lab.fastForwardToStage('egress');
          return ok ? '已快进至离场拐头折返阶段' : '未命中折返阶段';
        },
      },
      {
        id: 'lab-clear-all',
        label: '清空全部航机',
        hint: '立即重置舞台',
        tone: 'danger',
        run: () => {
          lab.clearAll();
          return '已清空全部在空运输机与地面载体';
        },
      },
    ], ctx));

    const speedSel = createSelectRow({
      id: 'lab-time-scale',
      label: '时间播放倍率',
      value: String(st0.timeScale ?? 1),
      options: [
        { value: '0.1', label: '0.10× 极慢逐帧' },
        { value: '0.25', label: '0.25× 慢动作' },
        { value: '0.5', label: '0.50× 半速' },
        { value: '1', label: '1.00× 常速' },
        { value: '2', label: '2.00× 快进' },
      ],
      onChange: val => lab.setTimeScale(Number(val) || 1),
    }, ctx);
    secTime.appendChild(speedSel.el);

    const rangeSel = createSelectRow({
      id: 'lab-spawn-range',
      label: '出生边界距离',
      value: String(st0.spawnRangeM ?? 350),
      options: [
        { value: '350', label: '350m（3–5 秒极速入画）' },
        { value: '600', label: '600m（中距入场与大折返）' },
        { value: '1200', label: '1200m（完整巡航与减速）' },
        { value: '4500', label: '4500m（9km 实战真实比例）' },
      ],
      onChange: val => lab.setSpawnRange(Number(val) || 350),
    }, ctx);
    secTime.appendChild(rangeSel.el);

    const loopToggle = createToggleRow({
      id: 'lab-auto-loop',
      label: '自动循环重播',
      desc: '当前航机完全飞离后自动重播上一组场景',
      checked: Boolean(st0.autoLoop),
      onChange: next => lab.setAutoLoop(next),
    }, ctx);
    secTime.appendChild(loopToggle.el);
    frag.appendChild(secTime);

    // 4. 审核镜头、画幅与辅助叠加层（默认自由视角不锁机；默认隐藏标尺杆与 3D 轨迹线呈现干净画面）
    const secCam = createSection('审核镜头、画幅与辅助层', '540p A1');
    const camSel = createSelectRow({
      id: 'lab-camera-preset',
      label: '审核镜头预设',
      value: st0.cameraPreset || 'free',
      options: [
        { value: 'free', label: '自由视角（默认 · 不锁机）' },
        { value: 'follow_34', label: '侧 3/4 特写（单次对焦）' },
        { value: 'belly_sling', label: '机腹吊索特写（单次对焦）' },
        { value: 'ramp_rear', label: '尾跳板低位特写（单次对焦）' },
        { value: 'tandem_front', label: '双机重吊居中（单次对焦）' },
        { value: 'egress_top', label: '顶部折返轨迹（单次对焦）' },
        { value: 'rts_540p', label: '实战 RTS 540p（单次对焦）' },
      ],
      onChange: val => lab.setCameraPreset(val),
    }, ctx);
    secCam.appendChild(camSel.el);

    secCam.appendChild(createScenarioGrid([
      {
        id: 'lab-focus-aircraft',
        label: '对焦当前航机',
        hint: '单次切镜不锁死 · 快捷键 C',
        tone: 'select',
        run: () => {
          lab.focusTrackedAircraft?.('follow_34');
          return '已单次对焦当前航机（可随时右键/WASD 自由脱离）';
        },
      },
      {
        id: 'lab-focus-drop',
        label: '回看当前落点',
        hint: '回归地标自由查看 · 快捷键 H',
        run: () => {
          lab.focusDropPoint?.();
          return '已回归当前测试落点自由视角';
        },
      },
    ], ctx));

    const followToggle = createToggleRow({
      id: 'lab-camera-follow',
      label: '持续跟随运输机（默认关闭）',
      desc: '开启仅跟随航机位置、不锁旋转；右键平移或 WASD 立即自动解锁',
      checked: Boolean(st0.cameraFollow),
      onChange: next => lab.setCameraFollow?.(next),
    }, ctx);
    secCam.appendChild(followToggle.el);

    const aspectSel = createSelectRow({
      id: 'lab-aspect-mode',
      label: '540p 输出画幅',
      value: st0.aspect || 'full',
      options: [
        { value: 'full', label: '全屏自适应 (540p)' },
        { value: '16:9', label: '16:9 (960×540)' },
        { value: '21:9', label: '21:9 (1280×540)' },
      ],
      onChange: val => lab.setAspect(val),
    }, ctx);
    secCam.appendChild(aspectSel.el);

    const trajToggle = createToggleRow({
      id: 'lab-show-traj',
      label: '3D 进场与折返样条叠加',
      desc: '默认关闭保持实景画面，勾选后显示进场锚线与 C1 折返弧线',
      checked: Boolean(st0.showTrajectories),
      onChange: next => lab.setShowTrajectories(next),
    }, ctx);
    const rulerToggle = createToggleRow({
      id: 'lab-show-rulers',
      label: '高度标尺杆 (1.75m–80m)',
      desc: '默认关闭，勾选后在落点旁显式核对离地净空',
      checked: Boolean(st0.showRulers),
      onChange: next => lab.setShowRulers(next),
    }, ctx);
    const audioToggle = createToggleRow({
      id: 'lab-audio-enable',
      label: '挂载空运空间音效引擎',
      desc: '同步试听引擎声、下洗气流与倾转/脱钩音效',
      checked: Boolean(st0.audioEnabled),
      onChange: next => lab.setAudioEnabled(next, { fromGesture: true }),
    }, ctx);
    secCam.append(trajToggle.el, rulerToggle.el, audioToggle.el);
    frag.appendChild(secCam);

    // 5. 4Hz 核心状态与真实落点遥测
    const secTele = createSection('4Hz 导演台实时遥测', 'LIVE', 'heli');
    const tele = createTelemetryGrid([
      { key: 'focused', label: '追踪机型 / 阶段' },
      { key: 'siteAlt', label: '测试落点 / 地面海拔' },
      { key: 'timeline', label: '倍率 / 在空编队' },
      { key: 'render', label: '540p 输出 / DrawCalls' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    return {
      el: frag,
      refresh() {
        const l = getLab();
        if (!l) return;
        const s = l.getState();
        const flights = l.getFlightTelemetryList?.() || [];
        const tracked = flights.find(f => f.profileKey === s.focusedProfile) || flights[0] || null;
        const diag = l.getDiagStats?.() || {};
        siteSel.setValue(s.siteId || 'apron_hangar');
        buildingsToggle.setChecked(Boolean(s.showBuildings));
        foliageToggle.setChecked(Boolean(s.showFoliage));
        dofSel.setValue(s.dofMode || 'off');
        camSel.setValue(s.cameraPreset || 'free');
        followToggle.setChecked(Boolean(s.cameraFollow));
        aspectSel.setValue(s.aspect);
        loopToggle.setChecked(Boolean(s.autoLoop));
        trajToggle.setChecked(Boolean(s.showTrajectories));
        rulerToggle.setChecked(Boolean(s.showRulers));
        audioToggle.setChecked(Boolean(s.audioEnabled));
        const dp = s.dropPoint || { x: 0, z: 85 };
        tele.update({
          focused: tracked ? `${tracked.label} · ${tracked.flightPhase}` : `${s.focusedProfile} · 待命`,
          siteAlt: `(${Math.round(dp.x)}, ${Math.round(dp.z)}) · ${s.dropGroundY ?? 0}m`,
          timeline: `${Number(s.timeScale).toFixed(2)}× · ${diag.activeFlightCount ?? 0}空/${diag.approachFlightCount ?? 0}投/${diag.egressFlightCount ?? 0}返`,
          render: `${s.drawResolution || '540p'} · ${s.drawCalls ?? '-'} DC`,
        });
      },
    };
  },
  getDiagnostics() {
    const l = getLab();
    return l ? { state: l.getState(), diag: l.getDiagStats(), mapStats: l.getMapStats?.() } : { available: false };
  },
});
