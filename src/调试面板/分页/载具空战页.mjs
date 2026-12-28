/**
 * 首批核心分页 2：载具与空战（与 /play?mode=air-lab 专属面板隔离）。
 * 仅调用公开句柄 window.__SCV_MAP__ 与 window.__SCV_HORDE__。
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

function getMap() {
  return typeof window !== 'undefined' ? window.__SCV_MAP__ || null : null;
}

function getHorde() {
  return typeof window !== 'undefined' ? window.__SCV_HORDE__ || null : null;
}

export const VEHICLE_AIR_DEV_TAB = Object.freeze({
  id: 'vehicle-air',
  title: '载具与空战',
  shortTitle: '载具空战',
  description: '129 车快速增援、燃油与损毁测试、4 档曳光与 PiP 实况切换',
  order: 20,
  routes: ['play', 'horde-lab', 'editor', 'air-lab'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-40',
  render(ctx) {
    const frag = document.createDocumentFragment();
    const map = getMap();
    if (!map) {
      frag.appendChild(createInfoNote('当前页面未挂载 window.__SCV_MAP__（仅实战/编辑页可用）。', 'warn'));
      return { el: frag };
    }

    if (ctx.route === 'air-lab') {
      frag.appendChild(createInfoNote(
        '当前为固定翼单机调试模式（/air-lab），武器试射与靶场控制请使用右侧专属【AIR LAB 调试控制台】（已与本面板物理隔离）。',
        'warn',
      ));
    }

    const hud0 = map.getUiHudState?.() || {};

    // 1. 载具部署与编队场景卡
    const secScen = createSection('快速增援与战损演练', '129 车库', 'heli');
    secScen.appendChild(createScenarioGrid([
      {
        id: 'veh-deploy-m1a2',
        label: '部署 M1A2',
        hint: 'C-17 空投 @ 镜头',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          await map.deployVehicle?.('US_M1A2', { x: cam.x + 8, z: cam.z });
          return '已呼叫 C-17 空投 US_M1A2（请观察运输机与倒计时占位兵牌）';
        },
      },
      {
        id: 'veh-deploy-ah64',
        label: '部署 AH-64D',
        hint: '四向边缘进场',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          await map.deployVehicle?.('US_AH64D', { x: cam.x - 8, z: cam.z });
          return '已呼叫 US_AH64D 从最近战区边界进场';
        },
      },
      {
        id: 'veh-deploy-a10',
        label: '部署 A-10C',
        hint: '四向边缘切入',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          await map.deployVehicle?.('US_A10', { x: cam.x, z: cam.z - 12 });
          return '已呼叫 US_A10 从最近战区边界切入盘旋';
        },
      },
      ...[['US_AC130J', 'AC-130J', '双炮'], ['US_AC130U', 'AC-130U', '三炮']].map(([slug, model, guns]) => ({
        id: 'veh-deploy-' + slug.slice(3).toLowerCase(),
        label: model + ' 光电',
        hint: '部署或切入已选' + guns + '炮艇',
        run: async () => {
          const active = map.getGunshipState?.();
          if ((active?.slug === slug || (active?.slug === 'US_AC130_Base' && slug === 'US_AC130J')) && map.enterGunshipView?.()) {
            return '已切入左舷光电，Esc 返回战术地图';
          }
          const { x, z } = map.getCameraState();
          const result = await map.deployVehicle(slug, { x, z });
          return result?.ok === false ? result.reason : '选中 ' + model + ' 后按 O 进入光电火控';
        },
      })),
      {
        id: 'veh-reset-roster',
        label: '重置默认编队',
        hint: '恢复 F9 初始编制',
        tone: 'safe',
        run: async () => {
          await map.resetDefaultRoster?.();
          return '已重置为默认初始编队';
        },
      },
      {
        id: 'veh-damage-selected',
        label: '选中单位受创 -35%',
        hint: '检验冒烟/起火/残骸',
        tone: 'danger',
        run: () => {
          const selId = map.getUiHudState?.()?.selectedUnitId;
          const horde = getHorde();
          if (!selId || !horde?.damageHeroUnit) return '请先在战场中选中一辆地面/旋翼单位';
          horde.damageHeroUnit(selId, 35);
          return `已对选中单位 (${selId}) 施加 35 点测试伤害`;
        },
      },
      {
        id: 'veh-spawn-vfx',
        label: '镜头处触发重爆',
        hint: 'VFX 3.0 + 空间声学',
        tone: 'warn',
        run: () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const y = map.queryGroundHeight?.(cam.x, cam.z) || 0;
          map.spawnVfxExplosion?.({ x: cam.x, y: y + 0.4, z: cam.z }, 'heavy');
          return `已在 (${Math.round(cam.x)}, ${Math.round(cam.z)}) 触发重型爆炸`;
        },
      },
    ], ctx));
    frag.appendChild(secScen);

    const secRecon = createSection('无人机侦察与巡逻', '第三、七批', 'plane');
    secRecon.appendChild(createScenarioGrid([
      ...[['US_RQ170', 'RQ-170', '单次航线侦察'], ['US_RQ7', 'RQ-7', '局部侦察'], ['US_RQ4B', 'RQ-4B', '广域搜索'],
        ['US_MQ1B', 'MQ-1B', '单区察打'], ['US_MQ1C', 'MQ-1C', '双区往返']].map(([slug, label, hint]) => ({
        id: 'uav-' + slug, label, hint, run: async () => {
          const { x, z } = map.getCameraState();
          const result = await map.deployVehicle(slug, { x, z });
          return result?.ok === false ? result.reason : label + ' 已呼叫，按 V 切换侦察高度';
        },
      })),
      { id: 'uav-sweep', label: '航线侦察', hint: '选中 RQ-170，横扫视图中心再返程', run: () => {
        const { x, z } = map.getCameraState();
        const mid = Math.max(-3400, Math.min(3400, x));
        const res = map.assignUavSweep(map.getUiHudState().selectedUnitId, { x: mid - 900, z }, { x: mid + 900, z });
        return res.ok ? '航线已下达，X 返回原观察区' : res.reason;
      } },
      { id: 'uav-patrol', label: '追加乙区', hint: '选中 MQ-1C 后移至目标区域', run: () => {
        const { x, z } = map.getCameraState();
        const res = map.assignUavZone(map.getUiHudState().selectedUnitId, { x, z }, true);
        return res.ok ? '已将视图中心加入往返巡逻' : res.reason;
      } },
      { id: 'uav-cancel', label: '取消往返', hint: '保留当前观察区', run: () => {
        const res = map.cancelUavPatrol(map.getUiHudState().selectedUnitId);
        return res.ok ? '已取消往返' : res.reason;
      } },
    ], ctx));
    frag.appendChild(secRecon);

    const secTactical = createSection('战术对地支援', '按实战构型出动', 'plane');
    secTactical.appendChild(createScenarioGrid([
      ['US_AV8B_NightAttack', 'AV-8B 夜袭', '拖线火箭'],
      ['US_AV8B_Plus', 'AV-8B Plus', '视野精打'],
      ['US_F16block52', 'F-16C 52', '拖线布弹'],
      ['US_F16block70', 'F-16V 70', '多点精投'],
      ['US_FA18C', 'F/A-18C', '重型火箭'],
      ['US_FA18D', 'F/A-18D', '重型精投'],
      ['US_F35A', 'F-35A', '八枚轻弹'],
      ['US_F35B', 'F-35B', '轻重混装'],
      ['US_B52H', 'B-52H', '内舱与翼下布弹'],
      ['US_B2', 'B-2', '十六点重弹精投'],
      ['US_F117', 'F-117', '双弹精投'],
      ['US_F15EX', 'F-15EX', '轻重精投与机炮'],
      ['US_F15C', 'F-15C', '高速机炮扫射'],
      ['US_F16CJ', 'F-16CJ', '机炮支援 · 反辐射未开放'],
      ['US_F22', 'F-22', '内舱轻重弹与机炮'],
    ].map(([slug, label, hint]) => ({
      id: 'tactical-' + slug, label, hint, run: async () => {
        const { x, z } = map.getCameraState();
        const res = await map.deployVehicle(slug, { x, z });
        return res?.ok ? label + ' 已呼叫 · ' + hint : res?.reason || '未出动';
      },
    })), ctx));
    const tactical = createTelemetryGrid([
      { key: 'main', label: '主武器 · 余弹 / 已排' },
      { key: 'secondary', label: '副武器 · 余弹 / 已排' },
      { key: 'third', label: '第三武器 · 余弹 / 已排' },
      { key: 'totals', label: '架次 · 发射 / 弹着 / 失锁' },
      { key: 'last', label: '最近事件' },
    ]);
    secTactical.appendChild(tactical.el);
    frag.appendChild(secTactical);

    // 2. 空战与实况窗控制
    const secCtrl = createSection('固定翼与实况窗控制', 'SSOT V2.2');
    const tracerSel = createSelectRow({
      id: 'tracer-color',
      label: '曳光弹色阶',
      value: map.getTracerColorMode?.() || 'red',
      options: [
        { value: 'red', label: '北约红 4:1 (red)' },
        { value: 'green', label: '俄系绿 4:1 (green)' },
        { value: 'mixed', label: '红绿混编 (mixed)' },
        { value: 'none', label: '无曳光 (none)' },
        { value: 'auto', label: '按弹药属性 (auto)' },
      ],
      onChange: val => map.setTracerColorMode?.(val),
    }, ctx);
    secCtrl.appendChild(tracerSel.el);

    const pipSel = createSelectRow({
      id: 'pip-mode',
      label: 'PiP 实况镜头模式',
      value: hud0.pipMode || 'front',
      options: [
        { value: 'front', label: '前置 3/4 (front)' },
        { value: 'rear', label: '机尾追拍 (rear)' },
      ],
      onChange: val => map.setPipCamMode?.(val),
    }, ctx);
    secCtrl.appendChild(pipSel.el);

    const pipStaticToggle = createToggleRow({
      id: 'pip-static',
      label: 'PiP 静态低耗模式',
      desc: '锁定实况窗减少离屏渲染开销',
      checked: Boolean(hud0.pipStatic),
      onChange: next => map.setPipStaticMode?.(next),
    }, ctx);
    secCtrl.appendChild(pipStaticToggle.el);

    const fuelRange = createRangeRow({
      id: 'fw-fuel-ratio',
      label: '选中固定翼燃油比（测试 Bingo）',
      min: 5,
      max: 100,
      step: 5,
      value: 80,
      format: v => `${v}%`,
      commitOnChange: true,
      onChange: v => {
        const units = map.getHeroVehiclesState?.() || [];
        const selId = map.getUiHudState?.()?.selectedUnitId;
        const target = units.find(u => u.id === selId && u.role === 'fixed_wing')
          || units.find(u => u.role === 'fixed_wing');
        if (!target) throw new Error('当前无在场固定翼单位');
        map.setFixedWingFuelRatio?.(target.id, v / 100);
      },
    }, ctx);
    secCtrl.appendChild(fuelRange.el);

    const lightSel = createSelectRow({
      id: 'veh-light-mode',
      label: '全库载具指示灯策略',
      value: (typeof window !== 'undefined' && window.__SCV_VEHICLE_LIGHTS__?.getMode?.()) || 'on',
      options: [
        { value: 'on', label: '常亮高显 (on)' },
        { value: 'blackout', label: '战术灯火管制 (blackout)' },
      ],
      onChange: val => window.__SCV_VEHICLE_LIGHTS__?.setMode?.(val),
    }, ctx);
    secCtrl.appendChild(lightSel.el);
    frag.appendChild(secCtrl);

    // 3. 战区空运投送二期验测（SCAV-99 / SCAV-105：5 档多机型、5/10 并发、彩色信标、旋翼/鱼鹰吊运与声部遥测）
    const secAirdrop = createSection('战区空运投送二期验测（SCAV-99）', '5 档并发', 'air');
    secAirdrop.appendChild(createScenarioGrid([
      {
        id: 'veh-airdrop-5tier-mix',
        label: '一键 5 机混飞 (5/5)',
        hint: 'C17+C130+V22+CH53+CH47',
        tone: 'safe',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const plan = [
            { slug: 'US_M1A2', preferredTier: 'c17', dx: -68, dz: -32 },
            { slug: 'US_STRYKER_ICV', preferredTier: 'c130', dx: 68, dz: -32 },
            { slug: 'US_HMMWV_BASE', preferredTier: 'v22', dx: 0, dz: 0 },
            { slug: 'US_LAV25', preferredTier: 'ch53', dx: -56, dz: 48 },
            { slug: 'US_HMMWV_gmv', preferredTier: 'ch47', dx: 56, dz: 48 },
          ];
          let okCount = 0;
          let blockedCount = 0;
          for (const item of plan) {
            const res = await map.deployVehicle?.(
              item.slug,
              { x: cam.x + item.dx, z: cam.z + item.dz },
              { preferredTier: item.preferredTier, allowMerge: false },
            );
            if (res?.ok) okCount += 1;
            else if (res?.blocked) blockedCount += 1;
          }
          const air = map.getTransportAirdropState?.() || {};
          return `5 机混飞：派出 ${okCount} 架、拦截 ${blockedCount} 次（投送中 ${air.diag?.approachFlightCount ?? 0}/${air.diag?.maxConcurrentFlights ?? 5}）`;
        },
      },
      {
        id: 'veh-airdrop-c17-gate',
        label: 'C-17 1/1 并发拦截',
        hint: '连呼两架 M1A2 验门禁',
        tone: 'warn',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const r1 = await map.deployVehicle?.('US_M1A2', { x: cam.x - 24, z: cam.z }, { preferredTier: 'c17', allowMerge: false });
          const r2 = await map.deployVehicle?.('US_M1A2', { x: cam.x + 24, z: cam.z }, { preferredTier: 'c17', allowMerge: false });
          if (r2?.blocked) return `C-17 1/1 拦截生效：${r2.reason}`;
          return `首架 ${r1?.ok ? '放行' : (r1?.reason || '未执行')} · 次架 ${r2?.ok ? '放行' : (r2?.reason || '未执行')}`;
        },
      },
      {
        id: 'veh-airdrop-v22-hover',
        label: 'V-22 倾转悬停投放',
        hint: 'HMMWV 短索 + 倾转短舱',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const res = await map.deployVehicle?.('US_HMMWV_BASE', { x: cam.x, z: cam.z }, { preferredTier: 'v22', allowMerge: false });
          if (res?.blocked) return `拦截：${res.reason}`;
          return `已呼叫 ${res?.airdropJob?.aircraftLabel || 'V-22'} 倾转悬停投放 US_HMMWV_BASE`;
        },
      },
      {
        id: 'veh-airdrop-ch53-sling',
        label: 'CH-53 长索重吊',
        hint: 'LAV-25 钟摆外挂吊运',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const res = await map.deployVehicle?.('US_LAV25', { x: cam.x, z: cam.z }, { preferredTier: 'ch53', allowMerge: false });
          if (res?.blocked) return `拦截：${res.reason}`;
          return `已呼叫 ${res?.airdropJob?.aircraftLabel || 'CH-53'} 长索重吊 US_LAV25`;
        },
      },
      {
        id: 'veh-airdrop-ch47-dual',
        label: 'CH-47F 双钩外挂',
        hint: 'LMTV 双钩悬吊投放',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const res = await map.deployVehicle?.('US_LMTV', { x: cam.x + 12, z: cam.z - 12 }, { preferredTier: 'ch47', allowMerge: false });
          if (res?.blocked) return `拦截：${res.reason}`;
          return `已呼叫 ${res?.airdropJob?.aircraftLabel || 'CH-47'} 双钩吊运 US_LMTV`;
        },
      },
      {
        id: 'veh-airdrop-mh47-ramp',
        label: 'MH-47G 特战机降',
        hint: 'GMV 自动派发尾舱快卸',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const res = await map.deployVehicle?.('US_HMMWV_gmv', { x: cam.x, z: cam.z }, { preferredTier: 'ch47', allowMerge: false });
          if (res?.blocked) return `拦截：${res.reason}`;
          return `已呼叫 ${res?.airdropJob?.aircraftLabel || 'MH-47G'} 贴地尾舱机降 US_HMMWV_gmv`;
        },
      },
      {
        id: 'veh-airdrop-open-lab',
        label: '6 机型动画精调台',
        hint: '/dev/airdrop-lab?dev=1',
        tone: 'safe',
        run: () => {
          window.open('/dev/airdrop-lab?dev=1', '_blank', 'noopener');
          return '已打开 6 机型空运投送动画审核台 (/dev/airdrop-lab?dev=1)';
        },
      },
      {
        id: 'veh-airdrop-c17-batch',
        label: '单机双车 (C-17 ×2)',
        hint: '9km 边界一字连投',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const res = await map.deployVehicle?.('US_M1A2', { x: cam.x, z: cam.z }, { count: 2, preferredTier: 'c17', allowMerge: false });
          if (res?.blocked) return `拦截：${res.reason}`;
          const air = map.getTransportAirdropState?.() || {};
          return `已呼叫 C-17 ×2 空投 US_M1A2（投送 ${air.diag?.approachFlightCount ?? 0}/${air.diag?.maxConcurrentFlights ?? 5}）`;
        },
      },
      {
        id: 'veh-airdrop-c130-batch',
        label: '单机三车 (C-130 ×3)',
        hint: '轻车一字连续拉伞',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          const res = await map.deployVehicle?.('US_LMTV', { x: cam.x + 28, z: cam.z + 24 }, { count: 3, preferredTier: 'c130', allowMerge: false });
          if (res?.blocked) return `拦截：${res.reason}`;
          const air = map.getTransportAirdropState?.() || {};
          return `已呼叫 C-130 ×3 空投 US_LMTV（投送 ${air.diag?.approachFlightCount ?? 0}/${air.diag?.maxConcurrentFlights ?? 5}）`;
        },
      },
      {
        id: 'veh-inbound-trinity-test',
        label: '三域协同进场',
        hint: '空投+旋翼+固翼联呼',
        tone: 'safe',
        run: async () => {
          const cam = map.getCameraState?.() || { x: 0, z: 0 };
          await map.deployVehicle?.('US_M1A2', { x: cam.x - 15, z: cam.z + 10 }, { preferredTier: 'c17' });
          await map.deployVehicle?.('US_CH53K', { x: cam.x + 15, z: cam.z + 10 });
          await map.deployVehicle?.('US_A10', { x: cam.x, z: cam.z - 12 });
          return '已并发呼叫地面重甲空投 + 重直写实进场 + A-10C 边界切入';
        },
      },
    ], ctx));
    const airdropTele = createTelemetryGrid([
      { key: 'airdropFlights', label: '投送 / 折返 / 总在空（5/10）' },
      { key: 'airdropTierQuota', label: '5 档余量 (17/130/22/53/47)' },
      { key: 'airdropDrops', label: '空投批次 / 信标 / 吊索' },
      { key: 'airdropMergedDone', label: '合单 / 着陆 / 并发拦截' },
      { key: 'airdropAudioVoice', label: '空运引擎声部 / 下洗声源' },
      { key: 'airdropAudioEvents', label: '二期音效 (脱钩/尾舱/倾转)' },
      { key: 'airdropVfx', label: '伞降烟团（现烟 / 穹顶）' },
      { key: 'inboundCards', label: '在途占位兵牌数' },
    ]);
    const initialAirVfx = map.getTransportAirdropState?.()?.diag?.vfxStats || {};
    const chutePaletteSel = createSelectRow({
      id: 'airdrop-canopy-palette',
      label: '空投降落伞军用配色',
      value: initialAirVfx.palette || 'od',
      options: [
        { value: 'od', label: '现代橄榄绿 + 识辨瓣 (od)' },
        { value: 'desert', label: '沙漠卡其 + 深褐带 (desert)' },
      ],
      onChange: val => map.setAirdropVisualConfig?.({ palette: val }),
    }, ctx);
    const chuteRetroToggle = createToggleRow({
      id: 'airdrop-retro-rockets',
      label: '方案 A 探杆触发低空反推火箭',
      desc: '开启货盘四角喷荚双探杆触地 ~0.50s 硬刹与浓烟穹顶',
      checked: initialAirVfx.retroEnabled !== false,
      onChange: next => map.setAirdropVisualConfig?.({ retroEnabled: next }),
    }, ctx);
    secAirdrop.appendChild(chutePaletteSel.el);
    secAirdrop.appendChild(chuteRetroToggle.el);
    secAirdrop.appendChild(airdropTele.el);
    frag.appendChild(secAirdrop);

    // 4. 4Hz 遥测
    const secTele = createSection('4Hz 载具与特效遥测', 'LIVE', 'plane');
    const tele = createTelemetryGrid([
      { key: 'heroes', label: '在场单位 / 上限' },
      { key: 'selected', label: '当前主选单位' },
      { key: 'marks', label: '图纸引注 / 六角编号 / 主选折叠' },
      { key: 'vfx', label: 'VFX 活跃 / 爆炸' },
      { key: 'audio', label: '空间引擎声 / 音量' },
      { key: 'radio', label: '无线电 / 队列 / 增益' },
      { key: 'lastCall', label: '最近报话' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    return {
      el: frag,
      refresh() {
        const m = getMap();
        if (!m) return;
        const hud = m.getUiHudState?.() || {};
        const vfx = m.getVfxStats?.() || {};
        const aud = m.getAudioState?.() || {};
        const quota = m.getDeployQuotaSummary?.() || {};
        const air = m.getTransportAirdropState?.() || {};
        const ad = air.diag || {};
        const av = ad.vfxStats || {};
        const bcn = ad.beaconStats || {};
        const slg = ad.rotorSlingStats || {};
        const flt = ad.fleetAvailability || m.getFleetAvailability?.() || null;
        const ts = flt?.tierSummary || {};
        const airAud = m.getAirAudioTelemetry?.() || {};
        const tv = airAud.transportVoiceStats || {};
        const aa = airAud.airdropAudioStats || {};
        const dwCnt = Array.isArray(air.downwashSources) ? air.downwashSources.length : (aa.downwashSourceCount ?? 0);
        const inbounds = m.getInboundUnits?.() || [];
        pipStaticToggle.setChecked(Boolean(hud.pipStatic));
        chuteRetroToggle.setChecked(av.retroEnabled !== false);
        airdropTele.update({
          airdropFlights: `${ad.approachFlightCount ?? 0}/${ad.maxConcurrentFlights ?? 5}投 ${ad.egressFlightCount ?? 0}返 ${ad.activeFlightCount ?? 0}/${ad.maxTotalFlights ?? 10}`,
          airdropTierQuota: `${ts.c17?.remaining ?? 1}/${ts.c17?.limit ?? 1} ${ts.c130?.remaining ?? 2}/${ts.c130?.limit ?? 2} ${ts.v22?.remaining ?? 2}/${ts.v22?.limit ?? 2} ${ts.ch53?.remaining ?? 3}/${ts.ch53?.limit ?? 3} ${ts.ch47?.remaining ?? 3}/${ts.ch47?.limit ?? 3}`,
          airdropDrops: `${ad.activeDropCount ?? 0}/${ad.totalScheduled ?? 0} 烟${bcn.activeBeacons ?? 0} 索${slg.activeSlings ?? 0}`,
          airdropMergedDone: `${ad.totalMerged ?? 0} / ${ad.totalCompleted ?? 0} / ${ad.totalRejectedBusy ?? 0}`,
          airdropAudioVoice: `声部 ${tv.activeTransportVoices ?? 0}/${tv.maxTransportVoices ?? 3} · 下洗 ${dwCnt}${aa.downwashActive ? '*' : ''}`,
          airdropAudioEvents: `钩${aa.slingUnhookCount ?? 0} 舱${aa.heliRampDeployCount ?? 0} 倾${aa.tiltrotorConvertCount ?? 0}`,
          airdropVfx: `${av.activeSmoke ?? 0} 烟 · ${av.activeDome ?? 0} 穹顶`,
          inboundCards: `${inbounds.length} 张`,
        });
        const strike = m.getTacticalAirState?.();
        const status = w => w ? w.modelLabel + ' · ' + w.ammo + ' / ' + w.plannedCount : '—';
        const evt = strike?.events.at(-1);
        const names = { bomb_dropped: '已投放', rocket_fired: '火箭离架', missile_fired: '导弹离架',
          impact: '弹着', gun_fired: '扫射' };
        tactical.update({ main: status(strike?.weapons[0]), secondary: status(strike?.weapons[1]),
          third: status(strike?.weapons[2]),
          totals: strike?.counts ? [strike.counts.fired, strike.counts.impacts, strike.counts.lost].join(' / ') : '—',
          last: evt ? evt.reason || names[evt.type] || evt.type : strike ? '待命' : '未选中战术支援机' });
        const marks = m.getVehicleMarkState?.() ?? [];
        const badges = marks.filter(mark => mark.compact).length;
        const primaryMark = marks.find(mark => mark.id === hud.selectedUnitId);
        const radio = m.getRadioState?.();
        const last = radio?.recent.at(-1);
        tele.update({
          radio: radio ? (radio.playing || '空闲') + ' / ' + radio.queued.length + ' / ' + radio.gain.toFixed(2) : '未连接',
          lastCall: last ? last.name + ' · ' + last.action : '暂无',
          heroes: `${hud.heroCount ?? 0} / ${quota.maxTotal ?? 50}`,
          selected: hud.selectedUnitId || '无选中',
          marks: `${marks.length - badges} / ${badges} / ${primaryMark?.folded ?? '—'}`,
          vfx: `${vfx.activeEffects ?? vfx.activeCount ?? 0} / DC ${vfx.drawCalls ?? '-'}`,
          audio: `${aud.activeEngineCount ?? 0} 路 · ${Math.round((hud.vehicleAudioVolume ?? 0) * 100)}%`,
        });
      },
    };
  },
  getDiagnostics() {
    const m = getMap();
    if (!m) return { available: false };
    const inbounds = m.getInboundUnits?.() || [];
    const airAud = m.getAirAudioTelemetry?.() || null;
    return {
      available: true,
      heroCount: m.getUiHudState?.()?.heroCount ?? 0,
      selectedUnitId: m.getUiHudState?.()?.selectedUnitId || null,
      tracerColor: m.getTracerColorMode?.() || null,
      vfxStats: m.getVfxStats?.() || null,
      audioState: m.getAudioState?.() || null,
      transportAirdrop: m.getTransportAirdropState?.() || null,
      fleetAvailability: m.getFleetAvailability?.() || null,
      airAudioTelemetry: airAud ? {
        transportVoiceStats: airAud.transportVoiceStats || null,
        airdropAudioStats: airAud.airdropAudioStats || null,
      } : null,
      inboundCount: inbounds.length,
    };
  },
});
