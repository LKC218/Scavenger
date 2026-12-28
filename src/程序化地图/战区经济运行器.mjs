import { canonicalFixedWingSlug } from './固定翼炮艇构型.mjs';
/**
 * 战区经济与增援运行时中枢（SCAV-112 · 纯 ES 模块，零 DOM / 零 Three.js 依赖）：
 * - 统一承接 Wave 1 纯规则层 `经济与增援规则.mjs` 与 `数值基底与倍率规范.mjs`（ba-source-ssot-v1）。
 * - 负责：出击/空运双段实时计价与扣费、固定翼 RTB 返航入库与 22% 复飞整备池、
 *   在途空运与返航固定翼维持税豁免、0.5s 脉冲式 120m 前线补给光环、
 *   A/B/C 首占奖励、尸潮击杀归一化赏金、安全撤离折旧退费、增援枯竭死局判定、
 *   以及 F8 沙盒干预与 HUD 响应式状态订阅。
 */

import {
  GLOBAL_BALANCE_SCALES,
} from './数值基底与倍率规范.mjs';
import { DEPLOY_CATEGORY_QUOTAS, MAX_HERO_UNITS } from '../交互系统/契约与仲裁.mjs';
import {
  ECONOMY_CAPTURE_ZONES,
  ECONOMY_BASE_CONFIG,
  deriveEconomyConfig,
  resolveUnitDeployCost,
  computeMinimumDeployableCost,
  computeFixedWingRearmCost,
  computeDeploymentQuote,
  computeUpkeepTaxMetrics,
  computeRetreatRefund,
  computeSupplyRestoreCost,
  createEconomyState,
  stepEconomyTick,
  spendForDeployment,
  spendForFixedWingSupport,
  evaluateFixedWingServiceOrder,
  spendForFixedWingService,
  recordZoneCapture,
  recordZombieKills,
  creditUnitRetreat,
  creditInFlightCancel,
  evaluateDefeatSoftLock,
  applySandboxAction,
  getEconomySnapshot,
} from './经济与增援规则.mjs';
import {
  evaluateC17Manifest,
  evaluateC130SupportOrder,
} from './空运三档与特种支援规则.mjs';

export const DEFAULT_SUPPLY_TRUCK_RESERVE = 2400;
export const SUPPLY_AURA_RADIUS_M = 120;
export const SUPPLY_AURA_TICK_SEC = 0.5;
const FIXED_WING_EXEMPT_STATES = new Set(['rtb', 'rearm', 'rearming', 'offmap', 'hangar']);
const MAX_SUPPLY_HP_PULSE_RATIO = 0.12;
const MAX_SUPPLY_AMMO_PULSE_RATIO = 0.15;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function readUnitPosXZ(unit) {
  if (!unit) return null;
  const p = unit.node?.position || unit.position || unit.pos || null;
  if (p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.z))) {
    return { x: Number(p.x), z: Number(p.z) };
  }
  if (Number.isFinite(Number(unit.x)) && Number.isFinite(Number(unit.z))) {
    return { x: Number(unit.x), z: Number(unit.z) };
  }
  return null;
}

function isFixedWingUnit(unit) {
  return unit?.role === 'fixed_wing' || unit?.role === 'uav' || unit?.channel === 'plane' || unit?.iconKind === 'uav';
}

function deploymentSlug(params) {
  const item = params.items?.[0] ?? params.vehicle;
  // 资格跟随实际计价项，别名或另传的 slug 不能替另一种构型抵扣。
  return String((typeof item === 'string' ? item : item?.slug || item?.short_id) || params.slug || item?.id || '')
    .replace(/^model:/i, '').trim();
}

function resolveFixedWingFlightState(unit) {
  if (!unit) return '';
  if (typeof unit.fixedWingController?.getUnitState === 'function') {
    const st = unit.fixedWingController.getUnitState(unit);
    if (st?.flightState) return String(st.flightState).toLowerCase();
  }
  if (unit.flightAttitude?.flightState) {
    return String(unit.flightAttitude.flightState).toLowerCase();
  }
  if (unit.flightState) {
    return String(unit.flightState).toLowerCase();
  }
  return '';
}

function readUnitAmmoState(unit) {
  if (!unit) return { hasPrimaryAmmo: false, ammoRatio: 1, missingAmmoRatio: 0 };

  if (typeof unit.fixedWingController?.getWeaponsTelemetry === 'function') {
    const list = unit.fixedWingController.getWeaponsTelemetry(unit);
    if (Array.isArray(list)) {
      let sum = 0;
      let count = 0;
      for (const w of list) {
        if (w && Number.isFinite(Number(w.maxAmmo)) && Number(w.maxAmmo) > 0) {
          sum += clamp(Number(w.ammo ?? 0) / Number(w.maxAmmo), 0, 1);
          count += 1;
        }
      }
      if (count > 0) {
        const ratio = sum / count;
        return { hasPrimaryAmmo: true, ammoRatio: ratio, missingAmmoRatio: clamp(1 - ratio, 0, 1) };
      }
    }
  }

  if (Array.isArray(unit.combatWeapons) && unit.combatWeapons.length > 0) {
    let sum = 0;
    let count = 0;
    for (const w of unit.combatWeapons) {
      if (w && Number.isFinite(Number(w.maxAmmo)) && Number(w.maxAmmo) > 0) {
        const cur = Number.isFinite(Number(w.ammo)) ? Number(w.ammo) : Number(w.maxAmmo);
        sum += clamp(cur / Number(w.maxAmmo), 0, 1);
        count += 1;
      }
    }
    if (count > 0) {
      const ratio = sum / count;
      return { hasPrimaryAmmo: true, ammoRatio: ratio, missingAmmoRatio: clamp(1 - ratio, 0, 1) };
    }
  }

  if (Number.isFinite(Number(unit.maxAmmo)) && Number(unit.maxAmmo) > 0) {
    const cur = Number.isFinite(Number(unit.ammo)) ? Number(unit.ammo) : Number(unit.maxAmmo);
    const ratio = clamp(cur / Number(unit.maxAmmo), 0, 1);
    return { hasPrimaryAmmo: true, ammoRatio: ratio, missingAmmoRatio: clamp(1 - ratio, 0, 1) };
  }

  return { hasPrimaryAmmo: false, ammoRatio: 1, missingAmmoRatio: 0 };
}

function applyAmmoRestoreDelta(unit, restoreRatio) {
  if (!unit || !(restoreRatio > 0)) return 0;
  let restoredAny = 0;
  if (Array.isArray(unit.combatWeapons)) {
    for (const w of unit.combatWeapons) {
      if (!w || !(Number(w.maxAmmo) > 0)) continue;
      const maxA = Number(w.maxAmmo);
      const curA = Number.isFinite(Number(w.ammo)) ? Number(w.ammo) : maxA;
      if (curA >= maxA) continue;
      const nextA = Math.min(maxA, curA + maxA * restoreRatio);
      w.ammo = nextA;
      restoredAny = Math.max(restoredAny, (nextA - curA) / maxA);
    }
  }
  if (Number.isFinite(Number(unit.maxAmmo)) && Number(unit.maxAmmo) > 0) {
    const maxA = Number(unit.maxAmmo);
    const curA = Number.isFinite(Number(unit.ammo)) ? Number(unit.ammo) : maxA;
    if (curA < maxA) {
      const nextA = Math.min(maxA, curA + maxA * restoreRatio);
      unit.ammo = nextA;
      restoredAny = Math.max(restoredAny, (nextA - curA) / maxA);
    }
  }
  return restoredAny;
}

function refreshUnitDamageTier(unit) {
  if (!unit || !(unit.maxHp > 0)) return;
  const hp = Math.max(0, Number(unit.hp) || 0);
  const fireHp = Number.isFinite(Number(unit.fireHp)) ? Number(unit.fireHp) : unit.maxHp * 0.25;
  const smokeHp = Number.isFinite(Number(unit.smokeHp)) ? Number(unit.smokeHp) : unit.maxHp * 0.60;
  if (hp <= 0) {
    unit.damageTier = 'destroyed';
  } else if (hp < fireHp) {
    unit.damageTier = 'fire';
  } else if (hp < smokeHp) {
    unit.damageTier = 'smoke';
  } else {
    unit.damageTier = 'healthy';
  }
}

export class BattlefieldEconomyRunner {
  constructor({
    initialTotalZombies = 25000,
    scales = GLOBAL_BALANCE_SCALES,
    sandboxInfinitePoints = false,
    onDefeat = null,
    onZoneCaptured = null,
    onUnitRestored = null,
  } = {}) {
    this.scales = scales || GLOBAL_BALANCE_SCALES;
    this.onDefeat = typeof onDefeat === 'function' ? onDefeat : null;
    this.onZoneCapturedCallback = typeof onZoneCaptured === 'function' ? onZoneCaptured : null;
    this.onUnitRestored = typeof onUnitRestored === 'function' ? onUnitRestored : null;

    this.state = createEconomyState({
      initialTotalZombies,
      scales: this.scales,
      sandboxInfinitePoints,
    });

    // 固定翼 RTB 返航整备机库池：Map<normalizedSlug, Set<unitKey>>
    this._hangarReadyBySlug = new Map();
    this._hangarSeq = 0;
    this._supplyAuraAccumSec = 0;
    this._notifyAccumSec = 0;
    this._defeatEmitted = false;
    this._subscribers = new Set();
    this._lastInFlightAirdrops = 0;
    this._lastActiveCombatUnits = 0;
    this._lastSupplyTruckCount = 0;
    this._canDeployFixedWing = true;
  }

  _normalizeSlug(slug) {
    return canonicalFixedWingSlug(slug).toUpperCase();
  }

  _notify(reason = 'update', units = null) {
    if (this._subscribers.size === 0) return;
    const snap = this.getSnapshot(units, { reason });
    for (const fn of this._subscribers) {
      try {
        fn(snap, reason);
      } catch {
        // 订阅方异常不得破坏主经济仿真帧
      }
    }
  }

  subscribe(fn) {
    if (typeof fn !== 'function') return () => {};
    this._subscribers.add(fn);
    return () => {
      this._subscribers.delete(fn);
    };
  }

  /**
   * 同步开局尸潮总数，仅更新击杀赏金归一化基数，绝不清空已获赏金或重置钱包余额。
   */
  syncTotalZombies(total) {
    const n = Math.max(1, Math.round(Number(total) || 1));
    if (this.state.initialTotalZombies === n) return n;
    const cfg = deriveEconomyConfig(this.scales);
    this.state.initialTotalZombies = n;
    this.state.killBountyPoolRemaining = Math.max(
      0,
      Number((cfg.killBountyPoolCap - (Number(this.state.killBountyEarnedTotal) || 0)).toFixed(6)),
    );
    return n;
  }

  /**
   * 登记一架安全 RTB 返航固定翼进入待命机库池（后续同型复飞仅收 22% 弹药整备费）。
   */
  registerFixedWingRtbReady(slug, unitId = null) {
    const key = this._normalizeSlug(slug);
    if (!key) return 0;
    let pool = this._hangarReadyBySlug.get(key);
    if (!pool) {
      pool = new Set();
      this._hangarReadyBySlug.set(key, pool);
    }
    const token = unitId ? String(unitId) : `${key}#${++this._hangarSeq}`;
    pool.add(token);
    this._notify('hangar_rtb_ready');
    return pool.size;
  }

  consumeFixedWingRtbReady(slug, unitId = null) {
    const key = this._normalizeSlug(slug);
    if (!key) return false;
    const pool = this._hangarReadyBySlug.get(key);
    if (!pool || pool.size === 0) return false;
    if (unitId && pool.has(String(unitId))) {
      pool.delete(String(unitId));
    } else {
      const first = pool.values().next().value;
      if (first === undefined) return false;
      pool.delete(first);
    }
    if (pool.size === 0) this._hangarReadyBySlug.delete(key);
    return true;
  }

  /**
   * 固定翼在空战损被毁时移除其复飞权，再次出动恢复 100% 原价购机。
   */
  markFixedWingLost(slug, unitId = null) {
    const key = this._normalizeSlug(slug);
    if (!key) return false;
    const pool = this._hangarReadyBySlug.get(key);
    if (!pool) return false;
    let removed = false;
    if (unitId && pool.has(String(unitId))) {
      pool.delete(String(unitId));
      removed = true;
    } else if (!unitId && pool.size > 0) {
      const first = pool.values().next().value;
      pool.delete(first);
      removed = true;
    }
    if (pool.size === 0) this._hangarReadyBySlug.delete(key);
    if (removed) this._notify('hangar_lost');
    return removed;
  }

  hasReadyFixedWing(slug, unitId = null) {
    const key = this._normalizeSlug(slug);
    if (!key) return false;
    const pool = this._hangarReadyBySlug.get(key);
    if (!pool || pool.size === 0) return false;
    if (unitId && pool.has(String(unitId))) return true;
    return pool.size > 0;
  }

  getReadyFixedWingCount(slug = null) {
    if (slug) {
      const pool = this._hangarReadyBySlug.get(this._normalizeSlug(slug));
      return pool ? pool.size : 0;
    }
    let total = 0;
    for (const pool of this._hangarReadyBySlug.values()) {
      total += pool.size;
    }
    return total;
  }

  /**
   * 判断单位是否豁免场内维持税（E1A：已战损、已撤离、空运在途锁定、固定翼 RTB/整备/离场返航）。
   */
  isUnitExemptFromUpkeep(unit) {
    if (!unit) return true;
    if (unit.destroyed || unit.alive === false || unit.evacuated) return true;
    if (unit.deployInbound?.locked) return true;
    if (isFixedWingUnit(unit)) {
      const fs = resolveFixedWingFlightState(unit);
      if (unit.rtbReady || FIXED_WING_EXEMPT_STATES.has(fs)) return true;
      if (unit.node && unit.node.visible === false) return true;
    }
    return false;
  }

  isCombatActiveUnit(unit) {
    if (!unit) return false;
    if (unit.destroyed || unit.alive === false || unit.evacuated) return false;
    if (unit.deployInbound?.locked) return false;
    if (isFixedWingUnit(unit)) {
      const fs = resolveFixedWingFlightState(unit);
      if (unit.rtbReady || FIXED_WING_EXEMPT_STATES.has(fs)) return false;
    }
    return true;
  }

  computeActiveFieldValue(units = []) {
    if (!Array.isArray(units) || units.length === 0) {
      this.state.activeFieldValue = 0;
      return 0;
    }
    let total = 0;
    for (const u of units) {
      if (this.isUnitExemptFromUpkeep(u)) continue;
      const cost = Number.isFinite(Number(u.deployCost)) && Number(u.deployCost) > 0
        ? Math.round(Number(u.deployCost))
        : resolveUnitDeployCost(u, this.scales);
      total += cost;
    }
    this.state.activeFieldValue = total;
    return total;
  }

  computeMinimumDeployableCost() {
    return computeMinimumDeployableCost(this.scales, { canDeployFixedWing: this._canDeployFixedWing });
  }

  quoteDeployment(params = {}) {
    const slug = deploymentSlug(params);
    const autoRearm = this.hasReadyFixedWing(slug, params.unitId);
    const isFixedWing = Boolean(
      params.isFixedWing
      || isFixedWingUnit(params)
      || isFixedWingUnit(params.items?.[0] ?? params.vehicle)
      || autoRearm,
    );
    // 一次复飞消费一个待命名额。多件货单不能整单套用首件的复飞价。
    const single = !Array.isArray(params.items) || params.items.length <= 1;
    const fixedWingRearm = single && autoRearm && params.fixedWingRearm !== false;
    return computeDeploymentQuote({
      ...params,
      isFixedWing,
      fixedWingRearm,
      scales: this.scales,
    });
  }

  trySpendForDeployment(params = {}) {
    const quote = this.quoteDeployment(params);
    if (!quote.valid) {
      return Object.freeze({
        ok: false,
        reasonCode: 'INVALID_QUOTE',
        charged: 0,
        balance: this.state.balance,
        deficit: 0,
        reason: quote.reason || '部署报价无效',
        quote,
      });
    }
    const spendRes = spendForDeployment(this.state, quote);
    if (spendRes.ok && quote.fixedWingRearm) {
      this.consumeFixedWingRtbReady(deploymentSlug(params), params.unitId);
    }
    if (spendRes.ok) {
      this.state.defeated = false;
      this.state.defeatReason = '';
      this._defeatEmitted = false;
      this._notify('deploy_spend');
    }
    return Object.freeze({
      ...spendRes,
      quote,
    });
  }

  quoteC17Support(items = []) {
    return evaluateC17Manifest(items, {
      tickets: this.state.c17Tickets,
      cooldownRemainingSec: this.state.c17CooldownSec,
      scales: this.scales,
    });
  }

  trySpendForC17Support(items = []) {
    const order = this.quoteC17Support(items);
    const res = spendForFixedWingSupport(this.state, order, this.scales);
    if (res.ok) {
      this.state.defeated = false;
      this.state.defeatReason = '';
      this._defeatEmitted = false;
      this._notify('c17_support_spend');
    }
    return Object.freeze({ ...res, order });
  }

  quoteC130Support({ payloadType, vehicle = null, activeDecoyCount = 0 } = {}) {
    return evaluateC130SupportOrder({
      payloadType,
      vehicle,
      cooldownRemainingSec: this.state.c130CooldownSec,
      activeDecoyCount,
      scales: this.scales,
    });
  }

  trySpendForC130Support({ payloadType, vehicle = null, activeDecoyCount = 0 } = {}) {
    const order = this.quoteC130Support({ payloadType, vehicle, activeDecoyCount });
    const res = spendForFixedWingSupport(this.state, order, this.scales);
    if (res.ok) {
      this.state.defeated = false;
      this.state.defeatReason = '';
      this._defeatEmitted = false;
      this._notify('c130_support_spend');
    }
    return Object.freeze({ ...res, order });
  }

  quoteFixedWingService(serviceId) {
    const stateKey = serviceId === 'kc130_resupply'
      ? 'kc130CooldownSec'
      : (serviceId === 'mc130_special_ops' ? 'mc130CooldownSec' : 'ea6bCooldownSec');
    return evaluateFixedWingServiceOrder(serviceId, {
      cooldownRemainingSec: this.state[stateKey],
      scales: this.scales,
    });
  }

  trySpendForFixedWingService(serviceId) {
    const order = this.quoteFixedWingService(serviceId);
    const res = spendForFixedWingService(this.state, order, this.scales);
    if (res.ok) {
      this.state.defeated = false;
      this.state.defeatReason = '';
      this._defeatEmitted = false;
      this._notify(`${serviceId}_spend`);
    }
    return Object.freeze({ ...res, order });
  }

  refundInFlightCancel(params = {}) {
    const res = creditInFlightCancel(this.state, params);
    if (res.allowed) {
      this._notify('inflight_cancel_refund');
    }
    return res;
  }

  onZombieKills(killCount = 1) {
    const res = recordZombieKills(this.state, killCount, { scales: this.scales });
    if (res && (res.addedWhole > 0 || res.killsProcessed > 0)) {
      this._notify('zombie_kills');
    }
    return res;
  }

  onZoneCaptured(zoneId) {
    const res = recordZoneCapture(this.state, zoneId, { scales: this.scales });
    if (res?.ok && !res.duplicate) {
      this.state.defeated = false;
      this.state.defeatReason = '';
      this._defeatEmitted = false;
      this.onZoneCapturedCallback?.(res);
      this._notify('zone_capture');
    }
    return res;
  }

  /**
   * 安全撤离退费（E1A）：严格拦截已被击毁或 hp<=0 的残骸单元，仅按存活现余血弹比例折旧 0~85% 返还；运费 100% 不退。
   */
  refundRetreatedUnit(unit) {
    if (!unit || unit.destroyed || unit.alive === false || (Number.isFinite(Number(unit.hp)) && Number(unit.hp) <= 0)) {
      return Object.freeze({
        ok: false,
        blocked: true,
        refund: 0,
        freightRefund: 0,
        balance: this.state.balance,
        reason: '单位已损毁，无法撤回退款',
      });
    }
    const unitCost = Number.isFinite(Number(unit.deployCost)) && Number(unit.deployCost) > 0
      ? Math.round(Number(unit.deployCost))
      : resolveUnitDeployCost(unit, this.scales);
    const maxHp = Number(unit.maxHp) > 0 ? Number(unit.maxHp) : 0;
    const curHp = Number.isFinite(Number(unit.hp)) ? Number(unit.hp) : maxHp;
    const hpRatio = maxHp > 0 ? clamp(curHp / maxHp, 0, 1) : 1;
    const ammoState = readUnitAmmoState(unit);

    const creditRes = creditUnitRetreat(this.state, {
      unitCost,
      vehicle: unit,
      hpRatio,
      ammoRatio: ammoState.ammoRatio,
      hasPrimaryAmmo: ammoState.hasPrimaryAmmo,
      scales: this.scales,
    });
    this._notify('retreat_refund');
    return Object.freeze({
      ok: true,
      blocked: false,
      ...creditRes,
    });
  }

  _stepSupplyAuraPulse(units = [], supplyCrates = []) {
    if (!Array.isArray(units) || units.length === 0) return 0;
    let totalConsumed = 0;

    for (const truck of units) {
      if (!truck || truck.destroyed || truck.alive === false || truck.evacuated || truck.deployInbound?.locked) continue;
      if (truck.iconKind !== 'supply' && truck.deployCategory !== 'supply') continue;

      if (!Number.isFinite(Number(truck.maxSupplyReserve)) || Number(truck.maxSupplyReserve) <= 0) {
        truck.maxSupplyReserve = DEFAULT_SUPPLY_TRUCK_RESERVE;
      }
      if (!Number.isFinite(Number(truck.supplyReserve))) {
        truck.supplyReserve = truck.maxSupplyReserve;
      }
      if (truck.supplyReserve <= 1e-6) continue;

      const tPos = readUnitPosXZ(truck);
      if (!tPos) continue;

      for (const ally of units) {
        if (truck.supplyReserve <= 1e-6) break;
        if (!ally || ally === truck || ally.role === 'fixed_wing') continue;
        if (ally.destroyed || ally.alive === false || ally.evacuated || ally.deployInbound?.locked) continue;

        const aPos = readUnitPosXZ(ally);
        if (!aPos) continue;
        if (Math.hypot(aPos.x - tPos.x, aPos.z - tPos.z) > SUPPLY_AURA_RADIUS_M) continue;

        const maxHp = Number(ally.maxHp) > 0 ? Number(ally.maxHp) : 0;
        const curHp = maxHp > 0 ? clamp(Number.isFinite(Number(ally.hp)) ? Number(ally.hp) : maxHp, 0, maxHp) : 0;
        const missHp = maxHp > 0 ? clamp((maxHp - curHp) / maxHp, 0, 1) : 0;
        const ammoState = readUnitAmmoState(ally);
        const missAmmo = ammoState.missingAmmoRatio;

        if (missHp <= 1e-6 && missAmmo <= 1e-6) continue;

        const stepMissHp = Math.min(missHp, MAX_SUPPLY_HP_PULSE_RATIO);
        const stepMissAmmo = Math.min(missAmmo, MAX_SUPPLY_AMMO_PULSE_RATIO);
        const allyCost = Number.isFinite(Number(ally.deployCost)) && Number(ally.deployCost) > 0
          ? Math.round(Number(ally.deployCost))
          : resolveUnitDeployCost(ally, this.scales);

        const restore = computeSupplyRestoreCost({
          targetUnitCost: allyCost,
          vehicle: ally,
          missingHpRatio: stepMissHp,
          missingAmmoRatio: stepMissAmmo,
          availableSupplyReserve: truck.supplyReserve,
          scales: this.scales,
        });

        if (restore.consumedSupply <= 1e-9 && restore.restoredHpRatio <= 1e-9 && restore.restoredAmmoRatio <= 1e-9) {
          continue;
        }

        let hpDelta = 0;
        if (maxHp > 0 && restore.restoredHpRatio > 0) {
          const nextHp = Math.min(maxHp, curHp + maxHp * restore.restoredHpRatio);
          hpDelta = Math.max(0, nextHp - curHp);
          ally.hp = nextHp;
          refreshUnitDamageTier(ally);
        }
        const ammoDeltaRatio = restore.restoredAmmoRatio > 0
          ? applyAmmoRestoreDelta(ally, restore.restoredAmmoRatio)
          : 0;

        truck.supplyReserve = Math.max(0, Number((truck.supplyReserve - restore.consumedSupply).toFixed(3)));
        totalConsumed += restore.consumedSupply;
        if (hpDelta > 1e-6 || ammoDeltaRatio > 1e-6) {
          this.onUnitRestored?.(ally, hpDelta, ammoDeltaRatio, truck);
        }
      }
    }

    // V004 C-130 野战补给箱脉冲（700 物资池 · 60m · 仅服务停稳地面友军，补修速率 1.4×）
    const crates = Array.isArray(supplyCrates) ? supplyCrates : [];
    for (const crate of crates) {
      if (!crate || crate.phase === 'descending' || !(crate.poolRemaining > 1e-6)) continue;
      if (Number.isFinite(Number(crate.ttlRemainingSec)) && crate.ttlRemainingSec <= 0) continue;
      const radiusM = Number(crate.radiusM) > 0 ? Number(crate.radiusM) : 60;
      for (const ally of units) {
        if (crate.poolRemaining <= 1e-6) break;
        if (!ally || ally.role === 'fixed_wing' || ally.channel === 'plane') continue;
        if (ally.destroyed || ally.alive === false || ally.evacuated || ally.deployInbound?.locked) continue;
        if (crate.requireStationary !== false) {
          const spd = Number(ally.speedMps ?? ally.speed ?? 0);
          if (Number.isFinite(spd) && spd > 0.65) continue;
        }
        const aPos = readUnitPosXZ(ally);
        if (!aPos || Math.hypot(aPos.x - crate.x, aPos.z - crate.z) > radiusM) continue;

        const maxHp = Number(ally.maxHp) > 0 ? Number(ally.maxHp) : 0;
        const curHp = maxHp > 0 ? clamp(Number.isFinite(Number(ally.hp)) ? Number(ally.hp) : maxHp, 0, maxHp) : 0;
        const missHp = maxHp > 0 ? clamp((maxHp - curHp) / maxHp, 0, 1) : 0;
        const ammoState = readUnitAmmoState(ally);
        const missAmmo = ammoState.missingAmmoRatio;
        if (missHp <= 1e-6 && missAmmo <= 1e-6) continue;

        const stepMissHp = Math.min(missHp, MAX_SUPPLY_HP_PULSE_RATIO * 1.45);
        const stepMissAmmo = Math.min(missAmmo, MAX_SUPPLY_AMMO_PULSE_RATIO * 1.45);
        const allyCost = Number.isFinite(Number(ally.deployCost)) && Number(ally.deployCost) > 0
          ? Math.round(Number(ally.deployCost))
          : resolveUnitDeployCost(ally, this.scales);
        const restore = computeSupplyRestoreCost({
          targetUnitCost: allyCost,
          vehicle: ally,
          missingHpRatio: stepMissHp,
          missingAmmoRatio: stepMissAmmo,
          availableSupplyReserve: crate.poolRemaining,
          scales: this.scales,
        });
        if (restore.consumedSupply <= 1e-9 && restore.restoredHpRatio <= 1e-9 && restore.restoredAmmoRatio <= 1e-9) continue;

        let hpDelta = 0;
        if (maxHp > 0 && restore.restoredHpRatio > 0) {
          const nextHp = Math.min(maxHp, curHp + maxHp * restore.restoredHpRatio);
          hpDelta = Math.max(0, nextHp - curHp);
          ally.hp = nextHp;
          refreshUnitDamageTier(ally);
        }
        const ammoDeltaRatio = restore.restoredAmmoRatio > 0 ? applyAmmoRestoreDelta(ally, restore.restoredAmmoRatio) : 0;
        crate.poolRemaining = Math.max(0, Number((crate.poolRemaining - restore.consumedSupply).toFixed(3)));
        totalConsumed += restore.consumedSupply;
        if (hpDelta > 1e-6 || ammoDeltaRatio > 1e-6) {
          this.onUnitRestored?.(ally, hpDelta, ammoDeltaRatio, crate);
        }
      }
    }

    return totalConsumed;
  }

  step(dtSec = 0, { units = [], inFlightAirdrops = 0, supplyCrates = [] } = {}) {
    const dt = Math.max(0, Math.min(1.0, Number(dtSec) || 0));
    const unitList = Array.isArray(units) ? units : [];
    const activeFieldValue = this.computeActiveFieldValue(unitList);

    let activeCombatCount = 0;
    let supplyTruckCount = 0;
    let fixedWingCount = 0;
    let returningFixedWingCount = 0;
    for (const u of unitList) {
      const active = this.isCombatActiveUnit(u);
      if (active) activeCombatCount += 1;
      if (isFixedWingUnit(u)) {
        fixedWingCount += 1;
        if (!active && !u.destroyed && u.alive !== false && !u.evacuated && resolveFixedWingFlightState(u) === 'rtb') {
          returningFixedWingCount += 1;
        }
      }
      if (u && !u.destroyed && u.alive !== false && !u.evacuated && !u.deployInbound?.locked && (u.iconKind === 'supply' || u.deployCategory === 'supply')) {
        supplyTruckCount += 1;
      }
    }

    const tickRes = stepEconomyTick(this.state, dt, {
      activeFieldValue,
      scales: this.scales,
    });

    let supplyConsumed = 0;
    if (dt > 0) {
      this._supplyAuraAccumSec += dt;
      let guard = 0;
      while (this._supplyAuraAccumSec >= SUPPLY_AURA_TICK_SEC && guard < 4) {
        this._supplyAuraAccumSec -= SUPPLY_AURA_TICK_SEC;
        supplyConsumed += this._stepSupplyAuraPulse(unitList, supplyCrates);
        guard += 1;
      }
    }

    const safeAirdrops = Math.max(0, Math.floor(Number(inFlightAirdrops) || 0));
    this._canDeployFixedWing = unitList.length < MAX_HERO_UNITS && fixedWingCount < DEPLOY_CATEGORY_QUOTAS.plane;
    const readyAir = this.getReadyFixedWingCount();
    const wasDefeated = this.state.defeated;
    const defeat = evaluateDefeatSoftLock(this.state, {
      activeCombatUnits: activeCombatCount,
      inFlightAirdrops: safeAirdrops,
      readyFixedWingCount: readyAir,
      returningFixedWingCount,
      minDeployableCost: this.computeMinimumDeployableCost(),
      scales: this.scales,
    });

    this._lastActiveCombatUnits = activeCombatCount;
    this._lastInFlightAirdrops = safeAirdrops;
    this._lastSupplyTruckCount = supplyTruckCount;

    if (!wasDefeated && defeat.defeated && !this._defeatEmitted) {
      this._defeatEmitted = true;
      const snap = this.getSnapshot(unitList, { reason: 'defeat' });
      this.onDefeat?.(snap);
      this._notify('defeat', unitList);
      return { tick: tickRes, defeat, supplyConsumed };
    }

    this._notifyAccumSec += dt;
    if (tickRes?.addedWhole > 0 || supplyConsumed > 0 || this._notifyAccumSec >= 0.25) {
      this._notifyAccumSec = 0;
      this._notify('tick', unitList);
    }

    return { tick: tickRes, defeat, supplyConsumed };
  }

  applySandbox(action, payload = {}) {
    const act = String(action || '').trim().toLowerCase();
    if (act === 'reset') {
      this._hangarReadyBySlug.clear();
      this._supplyAuraAccumSec = 0;
      this._defeatEmitted = false;
    } else if (act === 'simulate_kills') {
      const k = Math.max(1, Math.round(Number(payload?.count ?? 250) || 250));
      this.onZombieKills(k);
    } else if (act === 'adjust_stage_pool') {
      const nextRem = Math.max(0, Number(payload?.remaining ?? this.state.stagePoolRemaining));
      this.state.stagePoolRemaining = nextRem;
      this.state.stagePoolUnlockedTotal = this.state.stagePoolEarnedTotal + nextRem;
    }

    applySandboxAction(this.state, action, payload, this.scales);
    if (act !== 'simulate_kills' && act !== 'adjust_stage_pool' && !this.state.defeated) {
      this._defeatEmitted = false;
    }
    this._notify(`sandbox:${act || 'noop'}`);
    return this.getSnapshot();
  }

  getSnapshot(units = null, extra = {}) {
    const fieldValue = Array.isArray(units)
      ? this.computeActiveFieldValue(units)
      : this.state.activeFieldValue;
    const readyFixedWingCount = this.getReadyFixedWingCount();
    const minDeployableCost = this.computeMinimumDeployableCost();
    const base = getEconomySnapshot(this.state, {
      activeFieldValue: fieldValue,
      minDeployableCost,
      scales: this.scales,
    });
    return Object.freeze({
      ...base,
      readyFixedWingCount,
      inFlightAirdrops: this._lastInFlightAirdrops,
      activeCombatUnits: this._lastActiveCombatUnits,
      supplyTruckCount: this._lastSupplyTruckCount,
      ...extra,
    });
  }
}

export {
  ECONOMY_CAPTURE_ZONES,
  ECONOMY_BASE_CONFIG,
  deriveEconomyConfig,
  resolveUnitDeployCost,
  computeMinimumDeployableCost,
  computeFixedWingRearmCost,
  computeDeploymentQuote,
  computeUpkeepTaxMetrics,
  computeRetreatRefund,
  computeSupplyRestoreCost,
  createEconomyState,
  evaluateDefeatSoftLock,
};
