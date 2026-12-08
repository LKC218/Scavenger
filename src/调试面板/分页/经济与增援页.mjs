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
        desc: '开启后部署扣费免扣放行，并免疫增援枯竭死局战败判定',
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
        label: '模拟 +250 击杀赏金',
        hint: '按总尸数归一化入账',
        run: () => {
          const eco = getEconomyApi();
          if (!eco) throw new Error('未挂载 __SCV_ECONOMY__');
          const snap = eco.applySandbox('simulate_kills', { count: 250 });
          return `已入账清尸赏金，当前余额 ${snap?.balance ?? '--'}`;
        },
      },
      {
        id: 'eco-retreat-selected',
        label: '安全撤离当前选中载具',
        hint: '按现余血弹折旧 ≤85% 退费（运费不退）',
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
        label: '触发增援枯竭死局测试',
        hint: '清零兵力/余额/流水池并弹出复盘层',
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
          return '已触发死局复盘弹层（点击弹层或重置可恢复）';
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
          return '经济状态与默认 3 车编队已重置';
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
      { key: 'stagePool', label: '阶段被动流水池' },
      { key: 'killBounty', label: '清尸赏金池余量' },
      { key: 'zonesAir', label: '占区 / 待命固定翼 / 补给车' },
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
        tele.update({
          balance: balTxt,
          rate: `${netRate} · 税 -${Number(snap.taxPenaltyPct || 0).toFixed(1)}%`,
          fieldVal: `${Math.round(snap.activeFieldValue || 0)} / ${snap.upkeepTaxCap || 2400}`,
          stagePool: `${Math.round(snap.stagePoolRemaining || 0)} / ${snap.stagePoolUnlockedTotal || 600}`,
          killBounty: `${Math.round(snap.killBountyPoolRemaining || 0)} / ${snap.killBountyPoolCap || 1000}`,
          zonesAir: `${zonesTxt} · 机库 ${snap.readyFixedWingCount || 0} · 补给 ${snap.supplyTruckCount || 0}`,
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
