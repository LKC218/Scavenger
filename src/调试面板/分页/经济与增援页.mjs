/**
 * 开发者测试面板持久化分页：战区经济与增援点数沙盒（SCAV-114 · E3A）。
 * 严格遵循 dev-panel-v1 与 Code SSOT V2.3：关闭态零 DOM / 零定时器，通过公开句柄 `window.__SCV_ECONOMY__` 交互。
 */

import {
  createSection,
  createToggleRow,
  createScenarioGrid,
  createTelemetryGrid,
  createInfoNote,
} from '../标准积木.mjs';

function getEconomyApi() {
  return typeof window !== 'undefined' ? window.__SCV_ECONOMY__ || null : null;
}

function getMapApi() {
  return typeof window !== 'undefined' ? window.__SCV_MAP__ || null : null;
}

export const ECONOMY_SANDBOX_DEV_TAB = Object.freeze({
  id: 'economy-sandbox',
  title: '经济与增援',
  shortTitle: '经济沙盒',
  description: '战区增援点数沙盒干预（无限点数/+1000/解锁三区池/击杀赏金/撤离退费/死局验证）与 4Hz 经济流水遥测',
  order: 55,
  routes: ['play', 'editor', '*'],
  lifecycle: 'persistent',
  ownerTask: 'SCAV-114',
  render(ctx) {
    const frag = document.createDocumentFragment();

    const secToggle = createSection('增援沙盒模式开关', 'E3A · SCAV-114', 'plane');
    const toggleInf = createToggleRow(
      {
        id: 'eco-infinite-points',
        label: '无限增援点数（沙盒免扣模式）',
        desc: '开启后部署免扣点数，增援点数不足不会触发战败',
        checked: Boolean(getEconomyApi()?.getSnapshot?.()?.sandboxInfinitePoints),
        onChange: (next) => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('当前页面未挂载 __SCV_ECONOMY__ 句柄');
          const snap = eco.applySandbox('set_infinite', { enabled: next });
          return Boolean(snap?.sandboxInfinitePoints);
        },
      },
      ctx,
    );
    secToggle.appendChild(toggleInf.el);
    frag.appendChild(secToggle);

    const secActions = createSection('经济调试与死局测试快捷动作', '实盘生效', 'ground');
    const actions = [
      {
        id: 'eco-add-1000',
        label: '+1,000 增援点数',
        hint: '直接注入机动预算',
        tone: 'select',
        run: () => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          const snap = eco.applySandbox('add_points', { amount: 1000 });
          return `余额已增至 ${snap?.balance ?? '--'}`;
        },
      },
      {
        id: 'eco-unlock-zones',
        label: '解锁 A/B/C 三区首占池',
        hint: '+1,200 即发 + 1,200 流水池',
        run: () => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          const snap = eco.applySandbox('unlock_all_zones');
          return `三区已解锁，余额 ${snap?.balance ?? '--'} · 流水池 ${Math.round(snap?.stagePoolRemaining ?? 0)}`;
        },
      },
      {
        id: 'eco-sim-kills',
        label: '模拟击杀 250 个目标',
        hint: '击杀数加 250，奖励受剩余额度限制',
        run: () => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          const snap = eco.applySandbox('simulate_kills', { count: 250 });
          return `累计击杀 ${snap?.killsRecorded ?? '--'}，当前余额 ${snap?.balance ?? '--'}`;
        },
      },
      {
        id: 'eco-retreat-selected',
        label: '撤回选中单位',
        hint: '按剩余耐久和弹药折旧，最多退还 85%，运费不退',
        run: () => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          const res = eco.retreatSelected();
          if (!res?.ok) throw new Error(res?.reason || '未选中可撤离单位');
          return `撤离 ${res.removedName}，退还 +${res.refund || 0} 点`;
        },
      },
      {
        id: 'eco-trigger-defeat',
        label: '模拟增援不足导致战败',
        hint: '清空单位、余额和剩余自动收入，显示战败结算',
        tone: 'danger',
        run: () => {
          const eco = getEconomyApi();
          const mapApi = getMapApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          eco.applySandbox('set_infinite', { enabled: false });
          mapApi?.clearDeployCategory?.('all');
          eco.applySandbox('set_balance', { balance: 0 });
          eco.applySandbox('adjust_stage_pool', { remaining: 0 });
          const snap = eco.getSnapshot();
          eco.openDefeatOverlay(snap);
          return '已显示战败结算，请关闭测试面板后重新开始战局';
        },
      },
      {
        id: 'eco-grant-c17-ticket',
        label: '+1 C-17 战略空降券',
        hint: '赠券免运并重置 C-17 冷却',
        tone: 'select',
        run: () => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          const snap = eco.applySandbox('grant_c17_ticket', { count: 1 });
          return `C-17 战略券已增至 ${snap?.c17Tickets ?? 1} 张（冷却归零）`;
        },
      },
      {
        id: 'eco-reset-support-cd',
        label: '重置固定翼支持冷却',
        hint: 'C-17 / C-130 冷却即刻归零',
        run: () => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          eco.applySandbox('reset_support_cooldowns');
          return 'C-17 与 C-130 冷却已重置为就绪';
        },
      },
      {
        id: 'eco-low-hp-ammo',
        label: '一键在场载具残血低弹',
        hint: '降至 45% 血 / 25% 弹验 C-130 补给箱',
        run: () => {
          const eco = getEconomyApi();
          const res = eco?.damageAndDepleteGround?.();
          if (!res?.ok) throw new Error('当前无在场地面载具');
          return `已将 ${res.affected} 辆地面单位调为残血低弹`;
        },
      },
      {
        id: 'eco-demo-4v22',
        label: '一键 4×鱼鹰吊 2×M1A2',
        hint: '验收 4/8 全局空域占槽与 V-22 +35% 比例价',
        run: async () => {
          const eco = getEconomyApi();
          if (!eco?.demoFourOspreyTwoM1A2) throw new Error('未挂载 4×V-22 演示接口');
          const res = await eco.demoFourOspreyTwoM1A2();
          if (!res?.ok) throw new Error(res?.reason || '呼叫被拦截（检查余额/空域/编制）');
          return `已派发 4×V-22 双机重吊 2×M1A2（${res.count} 辆在途）`;
        },
      },
      {
        id: 'eco-route-a-rail',
        label: '打开左上路线A发牌侧栏',
        hint: '校验 2×4 ★编队窄侧栏与 3D/雷达/PiP 共存',
        tone: 'select',
        run: () => {
          const mapApi = getMapApi();
          if (!mapApi?.setDeployDrawerOpen) throw new Error('未挂载 __SCV_MAP__');
          mapApi.setDeployDrawerOpen(true, 'deck');
          const st = mapApi.getRouteADeployState?.();
          return `左侧发牌侧栏已展开（宽 ${st?.railWidth ?? '--'}px · 默认 ${st?.defaultRotorTier ?? 'ch53'}）`;
        },
      },
      {
        id: 'eco-route-a-flyout',
        label: '展开 M1A2 3机选运力浮盘',
        hint: '复现点击地面卡展开 CH-47/CH-53K/V-22 浮盘',
        run: () => {
          const mapApi = getMapApi();
          if (!mapApi?.openAirliftFlyout) throw new Error('未挂载 openAirliftFlyout 句柄');
          mapApi.setDeployDrawerOpen(true, 'armor');
          const ok = mapApi.openAirliftFlyout('US_M1A2SEP2');
          if (!ok) throw new Error('未能展开 M1A2 浮盘（检查是否处于手柄模式或目录未就绪）');
          return '已展开 M1A2 SEP v2 三机选运力浮盘（支持 1-3 / Tab / 拖行直投）';
        },
      },
      {
        id: 'eco-route-a-tier-cycle',
        label: '轮切左栏记忆旋翼档位',
        hint: '在 CH-47(免运) / CH-53K(+15%) / V-22(+35%) 间切换并刷新全栏价格',
        run: () => {
          const mapApi = getMapApi();
          if (!mapApi?.rememberRotorTier) throw new Error('未挂载 rememberRotorTier 句柄');
          const order = ['ch47', 'ch53', 'v22'];
          const cur = mapApi.getRouteADeployState?.()?.defaultRotorTier || 'ch53';
          const next = order[(order.indexOf(cur) + 1) % order.length];
          mapApi.rememberRotorTier(next);
          return `左栏默认旋翼运力已切换为 ${next.toUpperCase()}（全栏地面卡总价与角标已同步）`;
        },
      },
      {
        id: 'eco-reset',
        label: '重置战局经济 + 默认编队',
        hint: '恢复 1,000 初始点与 600 流水池',
        run: async () => {
          const eco = getEconomyApi();
          const mapApi = getMapApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          eco.applySandbox('reset', { sandboxInfinitePoints: false });
          eco.closeDefeatOverlay?.();
          if (mapApi?.resetDefaultRoster) await mapApi.resetDefaultRoster();
          return '经济状态与默认编队已重置';
        },
      },
    ];
    secActions.appendChild(createScenarioGrid(actions, ctx));
    frag.appendChild(secActions);

    const secTele = createSection('4Hz 战区严格经济遥测', 'LIVE', 'select');
    const tele = createTelemetryGrid([
      { key: 'balance', label: '当前余额 / 模式' },
      { key: 'rate', label: '净流速 / 维持税率' },
      { key: 'fieldVal', label: '计税在场估值 / 上限' },
      { key: 'stagePool', label: '本阶段剩余自动收入' },
      { key: 'killBounty', label: '剩余击杀奖励' },
      { key: 'zonesAir', label: '占区 / 待命固定翼 / 补给车' },
      { key: 'airspace', label: '8 槽旋翼空域 / C-17 战略券' },
      { key: 'supportState', label: '固定翼冷却 / 补给箱 / 诱饵舱' },
      { key: 'totals', label: '累计花费 (运费 / 退费)' },
      { key: 'defeat', label: '死局 / 在途空运' },
    ]);
    secTele.appendChild(tele.el);
    frag.appendChild(secTele);

    const secRule = createSection('公式与红线基线说明', 'ba-source-ssot-v1', 'heli');
    secRule.appendChild(createInfoNote(
      '单价与运费全部由 GLOBAL_BALANCE_SCALES.costScale 派生；在途空运(locked)与 RTB 返航固定翼豁免维持税，返航重出仅收 22% 挂弹费；撤离仅按 85%×血量×弹药权重退还车身残值，空运运费 100% 沉没不退。',
      'muted',
    ));
    frag.appendChild(secRule);

    return {
      el: frag,
      refresh() {
        const snap = getEconomyApi()?.getSnapshot?.() || null;
        if (!snap) {
          tele.update({
            balance: '当前路由未启用经济系统',
            rate: '--',
            fieldVal: '--',
            stagePool: '--',
            killBounty: '--',
            zonesAir: '--',
            airspace: '--',
            supportState: '--',
            totals: '--',
            defeat: '--',
          });
          return;
        }
        toggleInf.setChecked(Boolean(snap.sandboxInfinitePoints));
        const balTxt = snap.sandboxInfinitePoints
          ? '∞ (沙盒免扣)'
          : `${Math.round(snap.balance || 0).toLocaleString('en-US')} 点`;
        const netRate = snap.sandboxInfinitePoints
          ? '免扣'
          : (snap.stagePoolRemaining <= 1e-3 ? '池空 (+0/s)' : `+${Number(snap.netIncomePerSec || 0).toFixed(2)}/s`);
        const zonesTxt = Array.isArray(snap.capturedZones) && snap.capturedZones.length ? snap.capturedZones.join('/') : '无';
        const ra = getEconomyApi()?.getRotorAirspace?.() || { used: 0, cap: 8 };
        const sp = getEconomyApi()?.getSpecialPayloads?.() || { supplyCrates: [], activeDecoyCount: 0, maxActiveDecoys: 2 };
        tele.update({
          balance: balTxt,
          rate: `${netRate} · 税 -${Number(snap.taxPenaltyPct || 0).toFixed(1)}%`,
          fieldVal: `${Math.round(snap.activeFieldValue || 0)} / ${snap.upkeepTaxCap || 2400}`,
          stagePool: `${Math.round(snap.stagePoolRemaining || 0)} / ${snap.stagePoolUnlockedTotal || 600}`,
          killBounty: `${Math.round(snap.killBountyPoolRemaining || 0)} / ${snap.killBountyPoolCap || 1000}`,
          zonesAir: `${zonesTxt} · 机库 ${snap.readyFixedWingCount || 0} · 补给 ${snap.supplyTruckCount || 0}`,
          airspace: `空域 ${ra.used}/${ra.cap} · C-17 券×${snap.c17Tickets ?? 0}`,
          supportState: `CD ${Math.ceil(snap.c17CooldownSec || 0)}s/${Math.ceil(snap.c130CooldownSec || 0)}s · 箱 ${sp.supplyCrates?.length || 0} · 饵 ${sp.activeDecoyCount || 0}/${sp.maxActiveDecoys || 2}`,
          totals: `${Math.round(snap.totalSpent || 0)} (运 ${Math.round(snap.totalFreightSpent || 0)} / 退 ${Math.round(snap.totalRetreatRefunded || 0)})`,
          defeat: `${snap.defeated ? '已触发死局' : '正常作战'} · 在途空运 ${snap.inFlightAirdrops || 0}`,
        });
      },
    };
  },
  getDiagnostics() {
    return getEconomyApi()?.getSnapshot?.() || null;
  },
});
