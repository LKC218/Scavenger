/**
 * SCAV-123 V004 三档旋翼比例理财、全局 8 槽空域与固定翼特种支援纯规则单测（Node ESM）
 * 运行命令：node scripts/程序化地图/验证V004空运与特种支援规则.mjs
 */

import assert from 'node:assert/strict';
import {
  V004_ROTOR_TIER_ORDER,
  V004_ROTOR_AIRSPACE_CAP,
  C17_PRESET_PLATOONS,
  C130_PAYLOAD_TYPES,
  computeRotorEtaSec,
  computeRotorPercentageFreight,
  computeRotorAirspaceUsage,
  evaluateRotorAirspaceGate,
  planRotorDeploymentOrder,
  evaluateC17Manifest,
  evaluateC130SupportOrder,
  evaluateInFlightCancelEligibility,
  evaluateLapesCorridorWithSnap,
  estimateGroundAirliftArrival,
  ROTOR_ARRIVAL_PROFILE_TUNING,
  resolveRotorArrivalProfileKey,
  estimateRotorTierArrivalSec,
} from '../../src/程序化地图/空运三档与特种支援规则.mjs';
import { resolveAirdropPayloadQuota } from '../../src/程序化地图/空投编组规则.mjs';
import {
  createEconomyState,
  stepEconomyTick,
  recordZoneCapture,
  spendForFixedWingSupport,
  creditInFlightCancel,
  applySandboxAction,
  getEconomySnapshot,
} from '../../src/程序化地图/经济与增援规则.mjs';
import { GLOBAL_BALANCE_SCALES } from '../../src/程序化地图/数值基底与倍率规范.mjs';

const results = [];
function runCase(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err });
    console.error(`  [FAIL] ${name}: ${err?.message || err}`);
  }
}

console.log('=== SCAV-123 V004 三档旋翼理财与固定翼特种支援纯规则单测 ===');

runCase('1. 纯三档旋翼航速阶梯(50/85/140)与比例运费(0%/+15%/+35%)解耦视觉编队', () => {
  assert.deepEqual(V004_ROTOR_TIER_ORDER, ['ch47', 'ch53', 'v22']);
  assert.equal(V004_ROTOR_AIRSPACE_CAP, 8);

  const m1a2 = { slug: 'US_M1A2SEP2', iconKind: 'mbt' };
  const q47 = planRotorDeploymentOrder({ vehicle: m1a2, tier: 'ch47', quantity: 1, distanceM: 2800 });
  const q53 = planRotorDeploymentOrder({ vehicle: m1a2, tier: 'ch53', quantity: 1, distanceM: 2800 });
  const q22 = planRotorDeploymentOrder({ vehicle: m1a2, tier: 'v22', quantity: 1, distanceM: 2800 });

  assert.equal(q47.unitCostTotal, 280);
  assert.equal(q47.freightCost, 0);
  assert.equal(q47.totalCost, 280);
  assert.equal(q53.freightCost, Math.round(280 * 0.15));
  assert.equal(q53.totalCost, 322);
  assert.equal(q22.freightCost, Math.round(280 * 0.35));
  assert.equal(q22.totalCost, 378);
  assert.ok(q22.etaSec < q53.etaSec && q53.etaSec < q47.etaSec, '航速到达时间必须严格递增');
  assert.ok(q22.downwashImpulse && q22.downwashImpulse.slowSec === 2.2, 'V-22 必须携带 2.2s 下洗震退红利');
  assert.equal(q47.downwashImpulse, null);

  // 四架鱼鹰吊两辆 M1A2：视觉编队 4 架双机协同，经济按 2×280 × 1.35 = 756 结算
  const fourOsprey = planRotorDeploymentOrder({ vehicle: m1a2, tier: 'v22', quantity: 2, distanceM: 2800 });
  assert.equal(fourOsprey.aircraftCount, 4);
  assert.equal(fourOsprey.tandemHeavyLift, true);
  assert.equal(fourOsprey.unitCostTotal, 560);
  assert.equal(fourOsprey.freightCost, 196);
  assert.equal(fourOsprey.totalCost, 756);
  assert.equal(fourOsprey.airspaceGate.allowed, true);
});

runCase('2. 全局 8 槽旋翼空域门禁：解除 V-22:2 旧锁，固定翼与离场机不占槽，超限原子拒绝', () => {
  const flights = [
    { id: 'f1', tier: 'ch47', slotCount: 2, state: 'inbound' },
    { id: 'f2', tier: 'ch53', slotCount: 2, state: 'hover' },
    { id: 'f3', tier: 'c17', slotCount: 1, state: 'inbound' },   // 固定翼不占旋翼槽
    { id: 'f4', tier: 'c130', slotCount: 1, state: 'inbound' },  // 固定翼不占旋翼槽
    { id: 'f5', tier: 'v22', slotCount: 2, state: 'egress' },    // 离场返航已释放
  ];
  const usage = computeRotorAirspaceUsage(flights);
  assert.equal(usage.used, 4);
  assert.equal(usage.remaining, 4);

  // 4 架 V-22（2×M1A2）正好占满 4+4=8 槽，必须原子放行
  const okGate = evaluateRotorAirspaceGate(flights, 4, 'v22');
  assert.equal(okGate.allowed, true);

  // 再多占 1 槽或已有 7/8 时派发双机（需 2 槽）必须原子拒绝
  const crowded = [...flights, { id: 'f6', tier: 'ch47', slotCount: 3, state: 'inbound' }];
  const denyTandem = evaluateRotorAirspaceGate(crowded, 2, 'ch53');
  assert.equal(denyTandem.allowed, false);
  assert.equal(denyTandem.remaining, 1);
});

runCase('3. C-17 单架限 1 重甲（权重 8/12）、3 套预设全合法、战略券免运 vs 常规 60 起飞费与 150s 冷却', () => {
  for (const preset of C17_PRESET_PLATOONS) {
    const ev = evaluateC17Manifest(preset.items, { tickets: 1, cooldownRemainingSec: 99 });
    assert.equal(ev.valid, true, `预设 ${preset.id} 必须合法：${ev.reason}`);
    assert.ok(ev.totalWeight <= 12);
    assert.ok(ev.heavyCount <= 1);
    assert.equal(ev.launchFee, 0);
    assert.equal(ev.useTicket, true);
  }

  // 红队修补 #2：两辆 M1A2 必须被单架限 1 重甲拦截
  const twoHeavy = evaluateC17Manifest(
    [{ slug: 'US_M1A2SEP2', iconKind: 'mbt' }, { slug: 'US_M1A2SEP2', iconKind: 'mbt' }],
    { tickets: 1 },
  );
  assert.equal(twoHeavy.valid, false);
  assert.equal(twoHeavy.heavyCount, 2);

  // 无券冷却中拦截；冷却就绪收 60 点起飞费（受 costScale 缩放）
  const cdBlocked = evaluateC17Manifest(C17_PRESET_PLATOONS[0].items, { tickets: 0, cooldownRemainingSec: 30 });
  assert.equal(cdBlocked.valid, false);
  assert.equal(cdBlocked.cooldownBlocked, true);

  const regular = evaluateC17Manifest(C17_PRESET_PLATOONS[0].items, { tickets: 0, cooldownRemainingSec: 0 });
  assert.equal(regular.valid, true);
  assert.equal(regular.launchFee, 60);
  const regularScaled = evaluateC17Manifest(C17_PRESET_PLATOONS[0].items, {
    tickets: 0,
    cooldownRemainingSec: 0,
    scales: { ...GLOBAL_BALANCE_SCALES, costScale: 1.5 },
  });
  assert.equal(regularScaled.launchFee, 90);
});

runCase('4. C-130 一机三载荷：补给箱 90、诱饵舱 60（上限 2 枚）、LAPES +45% 严格高于 V-22 防倒挂', () => {
  const sup = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.SUPPLY_CRATE });
  assert.equal(sup.valid, true);
  assert.equal(sup.totalCost, 90);
  assert.equal(sup.poolCapacity, 700);
  assert.equal(sup.durationSec, 90);
  assert.equal(sup.auraRadiusM, 60);

  const decOk = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.DECOY_POD, activeDecoyCount: 1 });
  assert.equal(decOk.valid, true);
  assert.equal(decOk.totalCost, 60);
  assert.equal(decOk.soundRadiusM, 450);

  const decCap = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.DECOY_POD, activeDecoyCount: 2 });
  assert.equal(decCap.valid, false);
  assert.equal(decCap.atDecoyCap, true);

  const m1a2 = { slug: 'US_M1A2SEP2', iconKind: 'mbt' };
  const lapes = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.LAPES, vehicle: m1a2 });
  const v22 = planRotorDeploymentOrder({ vehicle: m1a2, tier: 'v22', quantity: 1 });
  assert.equal(lapes.valid, true);
  assert.equal(lapes.totalCost, 406);
  assert.equal(lapes.strictlyAboveV22, true);
  assert.ok(lapes.totalCost > v22.totalCost, 'LAPES 必须严格贵于 V-22，杜绝价格倒挂');

  // 共享 45s 冷却拦住任意载荷
  const cdHit = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.SUPPLY_CRATE, cooldownRemainingSec: 12 });
  assert.equal(cdHit.valid, false);
  assert.equal(cdHit.cooldownBlocked, true);
});

runCase('5. 在途撤单边界（旋翼 >4s / C-17 >6s 退车价不退运费与券；C-130 起飞即锁定）与经济事务联动', () => {
  const st = createEconomyState();
  assert.equal(st.c17Tickets, 1);

  // 消费开局 C-17 战略券（0 起飞费）
  const c17Ord = evaluateC17Manifest(C17_PRESET_PLATOONS[0].items, { tickets: st.c17Tickets });
  const sp1 = spendForFixedWingSupport(st, c17Ord);
  assert.equal(sp1.ok, true);
  assert.equal(sp1.usedTicket, true);
  assert.equal(st.c17Tickets, 0);
  assert.equal(st.c17CooldownSec, 0);

  // C-17 进近剩 10s 撤单：退全额车价，但不退券
  const balBeforeCancel = st.balance;
  const cancelC17 = creditInFlightCancel(st, {
    tier: 'c17',
    etaRemainingSec: 10,
    unitCostTotal: c17Ord.unitCostTotal,
    freightCost: 0,
    usedTicket: true,
  });
  assert.equal(cancelC17.allowed, true);
  assert.equal(cancelC17.refund, c17Ord.unitCostTotal);
  assert.equal(cancelC17.ticketRefunded, false);
  assert.equal(st.balance, balBeforeCancel + c17Ord.unitCostTotal);
  assert.equal(st.c17Tickets, 0);

  // C-17 最后 5s 锁定不可撤
  assert.equal(evaluateInFlightCancelEligibility({ tier: 'c17', etaRemainingSec: 5, unitCostTotal: 280 }).allowed, false);
  // 旋翼 >4s 可撤（扣沉没运费），<=4s 锁定
  assert.equal(evaluateInFlightCancelEligibility({ tier: 'v22', etaRemainingSec: 8, unitCostTotal: 280, freightCost: 98 }).refund, 280);
  assert.equal(evaluateInFlightCancelEligibility({ tier: 'v22', etaRemainingSec: 3.5, unitCostTotal: 280, freightCost: 98 }).allowed, false);
  // C-130 永远不可撤
  assert.equal(evaluateInFlightCancelEligibility({ tier: 'c130', etaRemainingSec: 20, unitCostTotal: 280, freightCost: 126 }).allowed, false);

  // C-130 扣费启动 45s 冷却，经 stepEconomyTick 递减；占领 A 区赠 1 张 C-17 券并重置 C-17 冷却
  st.c17CooldownSec = 120;
  const supOrd = evaluateC130SupportOrder({ payloadType: C130_PAYLOAD_TYPES.SUPPLY_CRATE });
  const spC130 = spendForFixedWingSupport(st, supOrd);
  assert.equal(spC130.ok, true);
  assert.equal(st.c130CooldownSec, 45);
  stepEconomyTick(st, 10, { activeFieldValue: 0 });
  assert.equal(st.c130CooldownSec, 35);

  const capA = recordZoneCapture(st, 'A');
  assert.equal(capA.c17TicketGranted, 1);
  assert.equal(st.c17Tickets, 1);
  assert.equal(st.c17CooldownSec, 0);

  // F8 沙盒动作：赠券与重置冷却
  applySandboxAction(st, 'grant_c17_ticket', { count: 2 });
  applySandboxAction(st, 'reset_support_cooldowns');
  const snap = getEconomySnapshot(st);
  assert.equal(snap.c17Tickets, 3);
  assert.equal(snap.c130CooldownSec, 0);
  assert.equal(snap.rotorAirspaceCap, 8);
});

runCase('6. LAPES 120m 直线净空走廊：建筑 OBB 拦截 + 地形坡度 <12° + ±30° 自动磁吸与 Alt 解除', () => {
  // 在 +X 轴 40m 处放一栋宽 12m 的机库障碍，水平 0° 会撞上，但转 ±18° 可避开
  const isBlockedOBB = (x, z) => x >= 32 && x <= 48 && z >= -6 && z <= 6;
  const flat = () => 10;

  // 允许磁吸：0° 自动偏转绕开障碍并放行
  const snapped = evaluateLapesCorridorWithSnap({
    centerX: 0,
    centerZ: 0,
    headingRad: 0,
    sampleHeight: flat,
    isBlockedOBB,
    allowAutoSnap: true,
  });
  assert.equal(snapped.valid, true);
  assert.equal(snapped.snapped, true);
  assert.ok(Math.abs(snapped.snapDeltaDeg) > 0 && Math.abs(snapped.snapDeltaDeg) <= 30);

  // 按住 Alt 关闭磁吸：0° 直接红灯拦截
  const noSnap = evaluateLapesCorridorWithSnap({
    centerX: 0,
    centerZ: 0,
    headingRad: 0,
    sampleHeight: flat,
    isBlockedOBB,
    allowAutoSnap: false,
  });
  assert.equal(noSnap.valid, false);
  assert.equal(noSnap.blockedByBuilding, true);

  // 20° 陡坡拦截
  const steep = (x) => x * Math.tan(20 * Math.PI / 180);
  const slopeBlocked = evaluateLapesCorridorWithSnap({
    centerX: 0,
    centerZ: 0,
    headingRad: 0,
    sampleHeight: steep,
    isBlockedOBB: () => false,
    allowAutoSnap: false,
  });
  assert.equal(slopeBlocked.valid, false);
  assert.equal(slopeBlocked.blockedBySlope, true);
  assert.ok(slopeBlocked.maxSlopeDeg > 12);
});

runCase('7. 地面投送实飞到达秒数唯一源：三档胶囊 / 拖牌浮标 / 落点标绘同口径，越快档越早到，越贴边越早到', () => {
  const ifv = { slug: 'US_AMPV', iconKind: 'ifv', deployCategory: 'ifv' };
  const center = { x: 0, z: 85 };
  const etas = V004_ROTOR_TIER_ORDER.map(t => estimateRotorTierArrivalSec(t, center.x, center.z, ifv));
  etas.forEach(v => assert.ok(Number.isInteger(v) && v >= 1, `ETA 应为正整数秒：${v}`));
  assert.ok(etas[2] < etas[1] && etas[1] < etas[0], `应满足 V-22 < CH-53K < CH-47：${etas.join('/')}`);
  const spec = resolveAirdropPayloadQuota(ifv, 'ch53');
  const arrival = estimateGroundAirliftArrival(center.x, center.z, spec);
  assert.equal(arrival.etaSec, estimateRotorTierArrivalSec('ch53', center.x, center.z, ifv), '便捷入口必须与唯一源一致');
  assert.equal(arrival.extraDeliverSec > 0, true, '旋翼吊运必须计入悬停吊放耗时');
  assert.ok(arrival.inbound && Number.isFinite(arrival.inbound.entryYaw), '必须同时返回进场航向供标绘复用');
  const nearEdge = estimateRotorTierArrivalSec('ch53', 4400, 85, ifv);
  assert.ok(nearEdge < arrival.etaSec, `贴边落点应更早到达：${nearEdge} < ${arrival.etaSec}`);
});

const ctrlMod = await import('../../src/程序化地图/运输机空投.mjs');
runCase('8. 旋翼到达估算调参镜像与运输机控制器默认动画调参同值（防预览/实飞秒数漂移）', () => {
  const ctrl = ctrlMod.DEFAULT_AIRDROP_ANIMATION_TUNING.profiles;
  for (const [key, mirror] of Object.entries(ROTOR_ARRIVAL_PROFILE_TUNING)) {
    for (const [field, v] of Object.entries(mirror)) {
      assert.equal(ctrl[key][field], v, `${key}.${field} 镜像 ${v} ≠ 控制器 ${ctrl[key][field]}`);
    }
  }
  const ifv = { slug: 'US_AMPV', iconKind: 'ifv', deployCategory: 'ifv' };
  for (const tier of V004_ROTOR_TIER_ORDER) {
    const spec = resolveAirdropPayloadQuota(ifv, tier);
    assert.equal(resolveRotorArrivalProfileKey(spec), ctrlMod.resolveProfileKeyForFlight(spec), `${tier} 档调参键必须与控制器一致`);
  }
});

const failed = results.filter(r => !r.ok);
console.log(`\n汇总: ${results.length - failed.length}/${results.length} 项通过`);
if (failed.length > 0) process.exitCode = 1;
