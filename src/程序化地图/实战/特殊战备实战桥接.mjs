// SCAV-155：9km 实战与尸群实验室的 ZHONGYA-04 特殊战备运行时总桥接（运行池 + 喷火残火 + 空间音效 + 目录注入）
import * as THREE from 'three';
import {
  SPECIAL_UNIT_SLUGS,
  SPECIAL_UNIT_META,
  SPECIAL_UNIT_RUNTIME_CAPS,
  SPECIAL_UNIT_LIFECYCLE,
  deriveSpecialUnitCombatProfile,
  isSpecialUnitSlug,
} from '/src/程序化地图/特殊战备契约.mjs';
import { createSpecialUnitPool } from '/src/程序化地图/特殊战备运行池.mjs';
import { createResidualFirePool, createFlamethrowerVfxSystem } from '/src/程序化地图/喷火特效与残火.mjs';
import { getHordeCombatForState } from '/src/程序化地图/尸群/攻防与尸体结算.mjs';
import { createSpecialUnitAudioController } from '/src/程序化地图/特殊战备音效.mjs';
import { HORDE_ENTITY_FLAGS } from '/src/程序化地图/尸群/尸群契约.mjs';

const ZY04_SLUG = SPECIAL_UNIT_SLUGS.ZHONGYA_04_FLAME;

function buildSpecialCatalogRecord(meta) {
  return {
    slug: meta.slug,
    id: `special:${meta.slug}`,
    name: 'ZHONGYA-04 喷火型',
    shortModel: 'ZHONGYA-04',
    fullModel: 'ZHONGYA-04 喷火型',
    category: 'special',
    role: 'ground',
    iconKind: 'special_bot',
    channel: 'special',
    cat: 'armor',
    deployCategory: 'special',
    label: '重型喷火机甲',
    isSpecialUnit: true,
    portraitUrl: meta.portraitUrl,
    modelUrl: meta.modelUrl,
    slots: ['special_quadruped', 'special_flamethrower'],
  };
}

export function registerSpecialUnitsBridgeModule(rt) {
  const { airAudio, camera, combatSystem, scene, spatialAudio, state, support } = rt;
  const profile = deriveSpecialUnitCombatProfile(ZY04_SLUG);

  let pool = null;
  let residualPool = null;
  let flameVfx = null;
  let specialAudio = null;
  let disposed = false;

  // 零热路径堆分配复用的每单位战斗与声学跟踪表
  const unitTrackers = new Map();
  const slotByPoolId = new Map();
  const camRight = new THREE.Vector3(1, 0, 0);
  const tmpCamQuat = new THREE.Quaternion();
  const tmpTargetPos = { x: 0, y: 0, z: 0 };
  const tmpUnitPos = { x: 0, y: 0, z: 0 };
  const tmpConeArg = {
    combatUnitId: 0,
    originX: 0,
    originZ: 0,
    yawRad: 0,
    dt: 0,
    profile,
  };
  const tmpPatchArg = {
    ownerUnitId: 0,
    x: 0,
    y: 0,
    z: 0,
    radiusM: profile.residualFire.radiusM,
    durationSec: profile.residualFire.durationSec,
    dps: profile.residualFire.dps,
    slowFactor: profile.residualFire.slowFactor,
  };

  function sampleTerrainY(x, z) {
    const h = support?.heightAt?.(x, z);
    return Number.isFinite(h) ? h : 0;
  }

  function injectSpecialUnitsIntoCatalog(catalogList) {
    const meta = SPECIAL_UNIT_META[ZY04_SLUG];
    if (!meta) return catalogList;
    const rec = buildSpecialCatalogRecord(meta);
    if (combatSystem?._catalogBySlug) {
      combatSystem._catalogBySlug.set(rec.slug, rec);
    }
    if (Array.isArray(catalogList)) {
      const idx = catalogList.findIndex(it => it?.slug === rec.slug);
      if (idx >= 0) catalogList[idx] = rec;
      else catalogList.push(rec);
    }
    return catalogList;
  }

  function allocStreamSlot(poolId) {
    if (slotByPoolId.has(poolId)) return slotByPoolId.get(poolId);
    const used = new Set(slotByPoolId.values());
    for (let i = 0; i < SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField; i += 1) {
      if (!used.has(i)) {
        slotByPoolId.set(poolId, i);
        return i;
      }
    }
    return -1;
  }

  function releaseStreamSlot(poolId) {
    const slot = slotByPoolId.get(poolId);
    if (slot !== undefined) {
      flameVfx?.stopStream(slot);
      slotByPoolId.delete(poolId);
    }
    specialAudio?.stopUnit(poolId);
    unitTrackers.delete(poolId);
  }

  function findHeroByPoolId(poolId) {
    const heroes = combatSystem?.heroUnits;
    if (!Array.isArray(heroes)) return null;
    for (let i = 0; i < heroes.length; i += 1) {
      const u = heroes[i];
      if (u && (u.specialPoolId === poolId || u.id === poolId)) return u;
    }
    return null;
  }

  function resolveHordeRuntime() {
    const horde = combatSystem?.getHordeHandle?.();
    const soa = horde?.getSoAAndClusters?.()?.state || null;
    const combat = (soa ? getHordeCombatForState(soa) : null) || combatSystem?._hordeCombat || null;
    return { horde, soa, combat };
  }

  function getOrCreateTracker(poolId) {
    let tr = unitTrackers.get(poolId);
    if (!tr) {
      tr = {
        wasFiring: false,
        fireAccumSec: 0,
        patchAccumSec: 0,
        lastWpSig: '',
      };
      unitTrackers.set(poolId, tr);
    }
    return tr;
  }

  function syncHeroWaypointsToPool(hero, poolUnit, tracker) {
    if (!hero || !poolUnit || poolUnit.slung || !poolUnit.alive) return;
    if (!poolUnit.animState?.canCommand) return;
    const wps = Array.isArray(hero.waypoints) ? hero.waypoints : null;
    const idx = Number.isInteger(hero.wpIndex) ? hero.wpIndex : 0;
    if (wps && idx < wps.length) {
      const last = wps[wps.length - 1];
      const sig = `${wps.length}:${idx}:${Math.round((last?.x || 0) * 10)},${Math.round((last?.z || 0) * 10)}`;
      if (sig !== tracker.lastWpSig) {
        tracker.lastWpSig = sig;
        const sliced = [];
        for (let i = idx; i < wps.length; i += 1) {
          const p = wps[i];
          if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) sliced.push({ x: p.x, z: p.z });
        }
        if (sliced.length > 0) {
          pool.setWaypoints(poolUnit.id, sliced, { facingYaw: hero.targetYaw ?? null });
        }
      }
      // 防止通用运动器与运行池双写位置：交由运行池统一驱动四足贴地与转向
      hero.waypoints.length = 0;
      hero.wpIndex = 0;
    }
    if (hero.node?.position) {
      hero.node.position.set(poolUnit.x, poolUnit.y, poolUnit.z);
      hero.node.rotation.y = poolUnit.yaw;
    }
  }

  function handleCookOff(unit) {
    const hero = findHeroByPoolId(unit.id);
    const { combat } = resolveHordeRuntime();
    const combatUnitId = hero?.combatUnitId || hero?.id || 0;
    if (combat && Number.isInteger(combatUnitId) && combatUnitId > 0) {
      const res = combat.triggerFuelCookOff({
        combatUnitId,
        x: unit.x,
        y: unit.y,
        z: unit.z,
        profile,
      });
      const origins = res?.residualOrigins || [];
      for (let i = 0; i < origins.length; i += 1) {
        tmpPatchArg.ownerUnitId = combatUnitId;
        tmpPatchArg.x = origins[i].x;
        tmpPatchArg.z = origins[i].z;
        tmpPatchArg.y = sampleTerrainY(origins[i].x, origins[i].z);
        residualPool?.spawnPatch(tmpPatchArg);
      }
    }
    flameVfx?.triggerCookOffFx(unit.x, unit.y, unit.z, profile.cookOff.splashOuterM);
    tmpUnitPos.x = unit.x;
    tmpUnitPos.y = unit.y;
    tmpUnitPos.z = unit.z;
    specialAudio?.playCookOffBlast(unit.id, tmpUnitPos);
    releaseStreamSlot(unit.id);
  }

  let bootAdoptSeq = 0;
  function adoptUnboundSpecialHeroes() {
    const heroes = combatSystem?.heroUnits;
    if (!Array.isArray(heroes) || !pool) return;
    for (let i = 0; i < heroes.length; i += 1) {
      const h = heroes[i];
      if (!h || h.specialPoolId || !isSpecialUnitSlug(h.slug) || h.deployInbound?.locked) continue;
      if (h.node) h.node.visible = false;
      const poolId = `${h.id}#boot${++bootAdoptSeq}`;
      const px = Number(h.node?.position?.x) || 0;
      const pz = Number(h.node?.position?.z) || 0;
      const py = sampleTerrainY(px, pz);
      const yaw = Number(h.node?.rotation?.y) || 0;
      const spawned = pool.spawnUnit({ unitId: poolId, slug: h.slug, x: px, y: py, z: pz, yaw, slung: false });
      if (spawned?.ok) {
        h.specialPoolId = poolId;
      }
    }
  }

  function stepSpecialUnits(dtS) {
    if (disposed || !pool) return;
    adoptUnboundSpecialHeroes();
    const dt = Number.isFinite(dtS) && dtS > 0 ? Math.min(0.1, dtS) : 0;
    const { soa, combat } = resolveHordeRuntime();

    // 清理已移除单位的残余槽位
    for (const poolId of Array.from(slotByPoolId.keys())) {
      if (!pool.getUnit(poolId)) releaseStreamSlot(poolId);
    }

    if (combat && residualPool?.activeCount > 0 && dt > 0) {
      combat.applyResidualFireTick(residualPool, dt);
    }
    residualPool?.step(dt);

    const units = pool.getActiveUnits();
    const f = profile.flamethrower;
    const rangeSq = f.rangeM * f.rangeM;
    const minRangeSq = f.minRangeM * f.minRangeM;

    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      const hero = findHeroByPoolId(u.id);
      const tr = getOrCreateTracker(u.id);
      const slot = allocStreamSlot(u.id);

      syncHeroWaypointsToPool(hero, u, tr);

      // 同步尸群近战围攻战损（若有对应 combatUnitId）
      const combatUnitId = hero?.combatUnitId || hero?.id || 0;
      if (combat && Number.isInteger(combatUnitId) && combatUnitId > 0) {
        const vState = combat.getVehicleState(combatUnitId);
        if (vState) {
          pool.syncDamageState(u.id, {
            hp: vState.hp,
            maxHp: vState.maxHp,
            damageTier: vState.damageTier,
            alive: vState.alive,
          });
          if (hero) {
            hero.hp = vState.hp;
            hero.maxHp = vState.maxHp;
            hero.alive = vState.alive;
          }
          if (!u.slung && u.alive) {
            combat.syncVehiclePose(combatUnitId, {
              x: u.x, y: u.y, z: u.z, yaw: u.yaw, speedMps: u.speedMps, alive: u.alive, active: true,
            });
          }
        }
      }

      // 自动索敌与双侧喷火扇形灼烧 + 地面残火带 + 3D 空间音效
      let nearestIdx = -1;
      let bestSq = rangeSq;
      if (u.alive && !u.slung && u.animState?.canCommand && soa && soa.count > 0) {
        for (let zi = 0; zi < soa.count; zi += 1) {
          if (!(soa.flags[zi] & HORDE_ENTITY_FLAGS.ALIVE)) continue;
          const dx = soa.x[zi] - u.x;
          const dz = soa.z[zi] - u.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < minRangeSq || d2 > bestSq) continue;
          bestSq = d2;
          nearestIdx = zi;
        }
      }

      if (nearestIdx >= 0) {
        tmpTargetPos.x = soa.x[nearestIdx];
        tmpTargetPos.y = soa.y[nearestIdx];
        tmpTargetPos.z = soa.z[nearestIdx];
        pool.setEngageTarget(u.id, tmpTargetPos);
        pool.setFiring(u.id, true);
      } else {
        pool.setFiring(u.id, false);
        if (u.engageTarget) pool.setEngageTarget(u.id, null);
      }

      const firingNow = Boolean(u.alive && !u.slung && u.animState?.flameActive);
      tmpUnitPos.x = u.x;
      tmpUnitPos.y = u.y + profile.heightM * 0.65;
      tmpUnitPos.z = u.z;

      if (firingNow) {
        if (!tr.wasFiring) specialAudio?.playFlameIgnite(u.id, tmpUnitPos);
        specialAudio?.updateFlameLoop(u.id, tmpUnitPos, 1);
        if (slot >= 0) {
          const sx = u.x + Math.sin(u.yaw) * profile.halfLengthM;
          const sz = u.z + Math.cos(u.yaw) * profile.halfLengthM;
          flameVfx?.setStream(slot, sx, u.y + profile.heightM * 0.7, sz, u.yaw, f.rangeM - profile.halfLengthM, f.coneHalfAngleRad);
        }
        tr.fireAccumSec += dt;
        tr.patchAccumSec += dt;
        if (combat && tr.fireAccumSec + 1e-9 >= f.tickIntervalSec) {
          tmpConeArg.combatUnitId = Number.isInteger(combatUnitId) && combatUnitId > 0 ? combatUnitId : 930000 + Math.max(0, slot);
          tmpConeArg.originX = u.x;
          tmpConeArg.originZ = u.z;
          tmpConeArg.yawRad = u.yaw;
          tmpConeArg.dt = tr.fireAccumSec;
          const hitRes = combat.applyFlameConeTick(tmpConeArg);
          tr.fireAccumSec = 0;
          if (hitRes.hitCount > 0 && nearestIdx >= 0 && tr.patchAccumSec + 1e-9 >= profile.residualFire.spawnIntervalSec) {
            tmpPatchArg.ownerUnitId = tmpConeArg.combatUnitId;
            tmpPatchArg.x = soa.x[nearestIdx];
            tmpPatchArg.z = soa.z[nearestIdx];
            tmpPatchArg.y = sampleTerrainY(tmpPatchArg.x, tmpPatchArg.z);
            residualPool?.spawnPatch(tmpPatchArg);
            tr.patchAccumSec -= profile.residualFire.spawnIntervalSec;
          }
        }
      } else {
        if (slot >= 0) flameVfx?.stopStream(slot);
        if (tr.wasFiring) specialAudio?.updateFlameLoop(u.id, tmpUnitPos, 0);
        tr.fireAccumSec = 0;
        tr.patchAccumSec = 0;
      }
      tr.wasFiring = firingNow;

      if (u.alive && !u.slung && u.animState?.lifecycle === SPECIAL_UNIT_LIFECYCLE.MOVING && u.speedMps > 0.35) {
        specialAudio?.triggerFootstep(u.id, tmpUnitPos, Math.min(1, u.speedMps / profile.locomotion.maxSpeedMps));
      }
    }

    pool.step(dt, { cameraPos: camera?.position || null });
    flameVfx?.step(dt, residualPool);
    if (camera?.quaternion) {
      tmpCamQuat.copy(camera.quaternion);
      camRight.set(1, 0, 0).applyQuaternion(tmpCamQuat);
    }
    specialAudio?.update();
  }

  function disposeSpecialUnits() {
    if (disposed) return;
    disposed = true;
    for (const poolId of Array.from(slotByPoolId.keys())) releaseStreamSlot(poolId);
    specialAudio?.dispose?.();
    flameVfx?.dispose?.();
    residualPool?.clear?.();
    pool?.dispose?.();
    pool = residualPool = flameVfx = specialAudio = null;
    rt.specialUnitPool = null;
    rt.v.specialUnitPool = null;
    if (typeof window !== 'undefined' && window.__SCV_SPECIAL_UNITS__) {
      delete window.__SCV_SPECIAL_UNITS__;
    }
  }

  rt.fn.injectSpecialUnitsIntoCatalog = injectSpecialUnitsIntoCatalog;
  rt.fn.stepSpecialUnits = stepSpecialUnits;
  rt.fn.disposeSpecialUnits = disposeSpecialUnits;

  return {
    mount() {
      // 仅向 combatSystem._catalogBySlug 注入元信息，严禁提前往空 deployCatalogCache 塞入单条记录导致跳过 129 车全库加载
      injectSpecialUnitsIntoCatalog(null);
      pool = createSpecialUnitPool({
        THREE,
        scene,
        envMap: rt.vehicleEnvMaps?.getEnvMap?.() || null,
        resolution: [state.internalWidth || 960, state.internalHeight || 540],
        support,
        sampleTerrainY,
        onLifecycleChange(unit, _prev, next) {
          if (next === SPECIAL_UNIT_LIFECYCLE.LANDING_WAKE || next === SPECIAL_UNIT_LIFECYCLE.SELF_CHECK) {
            tmpUnitPos.x = unit.x;
            tmpUnitPos.y = unit.y;
            tmpUnitPos.z = unit.z;
            specialAudio?.playWakeupCue(unit.id, tmpUnitPos, next);
          }
        },
        onCookOff: handleCookOff,
      });
      residualPool = createResidualFirePool();
      flameVfx = createFlamethrowerVfxSystem({
        THREE,
        scene,
        maxStreams: SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField,
        sampleTerrainY,
        residualPool,
      });
      specialAudio = createSpecialUnitAudioController({
        getAudioContext: () => spatialAudio?.listener?.context || airAudio?.ctx || null,
        masterGain: spatialAudio?.mix?.mixInput || null,
        getPrefs: () => ({
          enabled: state.activePrefs?.vehicleAudioEnabled !== false,
          paused: Boolean(state.paused),
          masterVolume: 1,
          sfxVolume: 1,
          vehicleAudioVolume: Number(state.activePrefs?.vehicleAudioVolume ?? 1),
          cameraSpanM: Number(state.span) || 0,
          listenerPos: camera?.position || state.center || { x: 0, y: 80, z: 0 },
          cameraRight: camRight,
        }),
      });
      rt.specialUnitPool = pool;
      rt.v.specialUnitPool = pool;

      // 暴露给开发者测试面板与自动化验收的统一公开句柄
      if (typeof window !== 'undefined') {
        window.__SCV_SPECIAL_UNITS__ = Object.freeze({
          slug: ZY04_SLUG,
          isSpecialUnitSlug,
          deployAt: async (x = state.center?.x || 0, z = state.center?.z || 85, opts = {}) => {
            injectSpecialUnitsIntoCatalog(rt.v.deployCatalogCache);
            return rt.fn.deployVehicleFlow?.(ZY04_SLUG, { x, z }, { inboundMode: 'instant', ...opts });
          },
          airdropAt: async (x = state.center?.x || 0, z = state.center?.z || 85, tier = 'ch53', opts = {}) => {
            injectSpecialUnitsIntoCatalog(rt.v.deployCatalogCache);
            return rt.fn.deployVehicleFlow?.(ZY04_SLUG, { x, z }, { preferredTier: tier, ...opts });
          },
          clear: () => {
            const ids = (combatSystem?.heroUnits || []).filter(u => isSpecialUnitSlug(u.slug)).map(u => u.id);
            for (const id of ids) combatSystem?.removeVehicle?.(id);
            pool?.clear?.();
            residualPool?.clear?.();
            for (const pid of Array.from(slotByPoolId.keys())) releaseStreamSlot(pid);
            rt.v.hordeLabController?.clearSpecialBots?.();
            return { ok: true, removed: ids.length };
          },
          getSnapshot: () => ({
            pool: pool?.getSnapshot?.() || null,
            residualPatches: residualPool?.activeCount || 0,
            burningZombies: resolveHordeRuntime().combat?.getBurningZombieCount?.() || 0,
            poolStats: pool?.getResourceStats?.() || null,
          }),
        });
      }
    },
  };
}
