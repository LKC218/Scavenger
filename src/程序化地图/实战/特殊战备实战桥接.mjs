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
    name: 'ZHONGYA-04 机器人蜘蛛',
    shortModel: 'ZHONGYA-04',
    fullModel: 'ZHONGYA-04 喷火机器人蜘蛛',
    category: 'special',
    role: 'ground',
    iconKind: 'special_bot',
    channel: 'special',
    cat: 'armor',
    deployCategory: 'special',
    label: '重型喷火机器人蜘蛛',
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
  const tmpLodCamPos = { x: 0, y: 0, z: 0 };
  const tmpStepOpts = { cameraPos: tmpLodCamPos };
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
  const tmpSoundEvt = {
    id: 0,
    kind: 'gunfire',
    x: 0,
    z: 0,
    radiusM: 280,
    weight: 0.95,
    durationSec: 6.5,
  };
  const BURN_VIS_CAP = 48;
  const burnVisX = new Float64Array(BURN_VIS_CAP);
  const burnVisY = new Float64Array(BURN_VIS_CAP);
  const burnVisZ = new Float64Array(BURN_VIS_CAP);
  const burnVisKind = new Uint8Array(BURN_VIS_CAP);
  const tmpShimmerPos = { x: 0, y: 0, z: 0 };
  const shimmerUpDir = Object.freeze({ x: 0, y: 1, z: 0 });
  let patchHazeAccumSec = 0;
  let meltSmokeThrottle = 0;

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
        heroRef: null,
        combatUnitId: 0,
        wasFiring: false,
        fireAccumSec: 0,
        patchAccumSec: 0,
        scorchAccumSec: 0.4,
        hazeAccumSec: 0.3,
        flameSoundAccumSec: 1.0,
        moveSoundAccumSec: 1.0,
        lastStopSeq: 0,
        lockedZombieId: 0,
        lockHoldSec: 0,
      };
      unitTrackers.set(poolId, tr);
    }
    return tr;
  }

  function syncHeroWaypointsToPool(hero, poolUnit, tracker) {
    if (!hero || !poolUnit || poolUnit.slung || !poolUnit.alive) return;
    const stopSeq = Number(hero._stopCommandSeq) || 0;
    if (stopSeq !== tracker.lastStopSeq) {
      tracker.lastStopSeq = stopSeq;
      pool.stopUnit(poolUnit.id, { clearTarget: false });
      if (Array.isArray(hero.waypoints)) hero.waypoints.length = 0;
      hero.wpIndex = 0;
    }
    if (poolUnit.animState?.canCommand) {
      const wps = Array.isArray(hero.waypoints) ? hero.waypoints : null;
      const idx = Number.isInteger(hero.wpIndex) ? hero.wpIndex : 0;
      if (wps && idx < wps.length) {
        const sliced = [];
        for (let i = idx; i < wps.length; i += 1) {
          const p = wps[i];
          if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) sliced.push({ x: p.x, z: p.z });
        }
        if (sliced.length > 0) {
          pool.setWaypoints(poolUnit.id, sliced, { facingYaw: hero.targetYaw ?? null });
        }
        // 防止通用运动器与运行池双写位置：交由运行池统一驱动四足贴地与转向
        hero.waypoints.length = 0;
        hero.wpIndex = 0;
      }
    }
    if (hero.node?.position) {
      hero.isSpecialUnit = true;
      hero.halfWidthM = profile.halfWidthM;
      hero.halfLengthM = profile.halfLengthM;
      hero.heightM = profile.heightM;
      if (hero._anim) hero._anim.speedMps = poolUnit.speedMps;
      hero.node.position.set(poolUnit.x, poolUnit.y, poolUnit.z);
      hero.node.rotation.y = poolUnit.yaw;
    }
  }

  function handleCookOff(unit) {
    const tr = unitTrackers.get(unit.id);
    const hero = findHeroByPoolId(unit.id) || tr?.heroRef || null;
    const { combat } = resolveHordeRuntime();
    const combatUnitId = tr?.combatUnitId || hero?.combatUnitId || 0;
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
    combatSystem?.bloodSeaLayer?.stampScorch?.(unit.x, unit.z, profile.cookOff.splashOuterM * 0.88);
    for (let k = 0; k < 4; k++) {
      const a = k * 1.57 + 0.4;
      flameVfx?.emitHazePuff?.(unit.x + Math.cos(a) * 2.8, unit.y, unit.z + Math.sin(a) * 2.8, 3.6, 10.5, 0.55);
    }
    combatSystem?.triggerHordeSoundEvent?.(unit.x, unit.z, 340, 1.0, 'explosion');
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
        h.isSpecialUnit = true;
        h.halfWidthM = profile.halfWidthM;
        h.halfLengthM = profile.halfLengthM;
        h.heightM = profile.heightM;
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

    for (let i = 0; i < units.length; i += 1) {
      const u = units[i];
      const tr = getOrCreateTracker(u.id);
      const liveHero = findHeroByPoolId(u.id);
      if (liveHero) {
        tr.heroRef = liveHero;
        if (Number.isInteger(liveHero.combatUnitId) && liveHero.combatUnitId > 0) {
          tr.combatUnitId = liveHero.combatUnitId;
        }
      } else if (tr.heroRef) {
        // 关键闭环：combatSystem._handleUnitDestroyed 会先将 hero 从 heroUnits 移出并置 destroyed=true；
        // 若是阵亡则立即触发 syncDamageState(DESTROYED) 走真实倒伏残骸与燃料殉爆，若是撤离/清空则彻底回收防幽灵残留
        if (tr.heroRef.destroyed || tr.heroRef.alive === false) {
          pool.syncDamageState(u.id, { hp: 0, maxHp: tr.heroRef.maxHp || u.maxHp, damageTier: 3, alive: false });
        } else {
          releaseStreamSlot(u.id);
          pool.removeUnit(u.id);
        }
        continue;
      }

      const hero = liveHero;
      const slot = allocStreamSlot(u.id);
      syncHeroWaypointsToPool(hero, u, tr);

      // 同步尸群近战围攻战损（若有对应 combatUnitId）
      const combatUnitId = tr.combatUnitId || hero?.combatUnitId || 0;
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
      if (!u.alive) continue;

      // 智能扇区优先 + 滞后粘性索敌（避免 360° 围攻下重型液压转向左右反复抽搐，且不与玩家显式移动指令冲突冻腿滑冰）
      const hasMoveOrder = u.waypoints.length > 0 && u.waypointIndex < u.waypoints.length;
      let chosenIdx = -1;
      let bestConeSq = rangeSq;
      let bestConeIdx = -1;
      let bestAnySq = rangeSq;
      let bestAnyIdx = -1;
      let lockedIdx = -1;
      let lockedSq = rangeSq;
      if (!hasMoveOrder && u.alive && !u.slung && u.animState?.canCommand && soa && soa.count > 0) {
        const fwdX = Math.sin(u.yaw), fwdZ = Math.cos(u.yaw);
        const lockedId = tr.lockedZombieId;
        for (let zi = 0; zi < soa.count; zi += 1) {
          if (!(soa.flags[zi] & HORDE_ENTITY_FLAGS.ALIVE)) continue;
          const dx = soa.x[zi] - u.x;
          const dz = soa.z[zi] - u.z;
          const d2 = dx * dx + dz * dz;
          if (d2 > rangeSq) continue;
          if (lockedId && soa.id?.[zi] === lockedId) {
            lockedIdx = zi;
            lockedSq = d2;
          }
          const dist = Math.sqrt(d2);
          if (dist < 1e-4 || (dx * fwdX + dz * fwdZ) >= dist * f.cosHalfAngle) {
            if (d2 < bestConeSq) {
              bestConeSq = d2;
              bestConeIdx = zi;
            }
          }
          if (d2 < bestAnySq) {
            bestAnySq = d2;
            bestAnyIdx = zi;
          }
        }
        tr.lockHoldSec = Math.max(0, tr.lockHoldSec - dt);
        if (bestConeIdx >= 0) {
          chosenIdx = bestConeIdx;
        } else if (lockedIdx >= 0 && (tr.lockHoldSec > 0 || Math.sqrt(lockedSq) <= Math.sqrt(bestAnySq) + 4.0)) {
          chosenIdx = lockedIdx;
        } else {
          chosenIdx = bestAnyIdx;
        }
        if (chosenIdx >= 0 && soa.id) {
          const nextId = soa.id[chosenIdx] || 0;
          if (nextId !== tr.lockedZombieId) {
            tr.lockedZombieId = nextId;
            tr.lockHoldSec = 0.85;
          }
        } else {
          tr.lockedZombieId = 0;
          tr.lockHoldSec = 0;
        }
      } else {
        tr.lockedZombieId = 0;
        tr.lockHoldSec = 0;
      }

      if (chosenIdx >= 0) {
        tmpTargetPos.x = soa.x[chosenIdx];
        tmpTargetPos.y = soa.y[chosenIdx];
        tmpTargetPos.z = soa.z[chosenIdx];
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
        tr.flameSoundAccumSec += dt;
        if (!tr.wasFiring || tr.flameSoundAccumSec >= 0.45) {
          tr.flameSoundAccumSec = 0;
          const soundUid = Number.isInteger(combatUnitId) && combatUnitId > 0 ? combatUnitId : (930000 + Math.max(0, slot));
          tmpSoundEvt.id = (0x40000000 + (soundUid & 0x0fffffff)) >>> 0;
          tmpSoundEvt.kind = 'gunfire';
          tmpSoundEvt.x = u.x;
          tmpSoundEvt.z = u.z;
          tmpSoundEvt.radiusM = 280;
          tmpSoundEvt.weight = 0.96;
          tmpSoundEvt.durationSec = 6.5;
          combatSystem?.triggerHordeSoundEvent?.(tmpSoundEvt);
        }
        if (slot >= 0) {
          const sx = u.x + Math.sin(u.yaw) * profile.halfLengthM;
          const sz = u.z + Math.cos(u.yaw) * profile.halfLengthM;
          const nozzlePose = pool.getFlameNozzleWorldPoses(u.id);
          flameVfx?.setStream(
            slot,
            sx,
            u.y + profile.heightM * 0.7,
            sz,
            u.yaw,
            f.rangeM - profile.halfLengthM,
            f.coneHalfAngleRad,
            nozzlePose?.count >= 2 ? nozzlePose.nozzles : null,
          );
        }
        tr.fireAccumSec += dt;
        tr.patchAccumSec += dt;
        tr.scorchAccumSec += dt;
        tr.hazeAccumSec += dt;
        if (tr.scorchAccumSec >= 0.38) {
          tr.scorchAccumSec = 0;
          combatSystem?.bloodSeaLayer?.stampFlameStreak?.(u.x, u.z, u.yaw, f.rangeM * 0.92, f.coneHalfAngleRad);
        }
        if (tr.hazeAccumSec >= 0.28) {
          tr.hazeAccumSec = 0;
          const distM = f.rangeM * (0.45 + ((slot * 0.21 + tr.fireAccumSec * 3.1) % 0.42));
          const hx = u.x + Math.sin(u.yaw) * distM;
          const hz = u.z + Math.cos(u.yaw) * distM;
          flameVfx?.emitHazePuff?.(hx, sampleTerrainY(hx, hz), hz, 2.8, 9.0, 0.48);
        }
        if (rt.vfxEngine?.pushHeatShimmerEmitter) {
          tmpShimmerPos.x = u.x + Math.sin(u.yaw) * (f.rangeM * 0.56);
          tmpShimmerPos.z = u.z + Math.cos(u.yaw) * (f.rangeM * 0.56);
          tmpShimmerPos.y = sampleTerrainY(tmpShimmerPos.x, tmpShimmerPos.z) + 0.4;
          rt.vfxEngine.pushHeatShimmerEmitter(tmpShimmerPos, shimmerUpDir, 2.2, 4.6, 5.2, 1.75, 7.5, 2.4, slot + 11);
        }
        if (combat && tr.fireAccumSec + 1e-9 >= f.tickIntervalSec) {
          tmpConeArg.combatUnitId = Number.isInteger(combatUnitId) && combatUnitId > 0 ? combatUnitId : 930000 + Math.max(0, slot);
          tmpConeArg.originX = u.x;
          tmpConeArg.originZ = u.z;
          tmpConeArg.yawRad = u.yaw;
          tmpConeArg.dt = tr.fireAccumSec;
          const hitRes = combat.applyFlameConeTick(tmpConeArg);
          tr.fireAccumSec = 0;
          if (hitRes.hitCount > 0 && chosenIdx >= 0 && tr.patchAccumSec + 1e-9 >= profile.residualFire.spawnIntervalSec) {
            tmpPatchArg.ownerUnitId = tmpConeArg.combatUnitId;
            tmpPatchArg.x = soa.x[chosenIdx];
            tmpPatchArg.z = soa.z[chosenIdx];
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
        tr.flameSoundAccumSec = 1.0;
      }
      tr.wasFiring = firingNow;

      if (u.alive && !u.slung && u.animState?.lifecycle === SPECIAL_UNIT_LIFECYCLE.MOVING && u.speedMps > 0.35) {
        specialAudio?.triggerFootstep(u.id, tmpUnitPos, Math.min(1, u.speedMps / profile.locomotion.maxSpeedMps));
        tr.moveSoundAccumSec += dt;
        if (tr.moveSoundAccumSec >= 0.55) {
          tr.moveSoundAccumSec = 0;
          const soundUid = Number.isInteger(combatUnitId) && combatUnitId > 0 ? combatUnitId : (930000 + Math.max(0, slot));
          tmpSoundEvt.id = (0x50000000 + (soundUid & 0x0fffffff)) >>> 0;
          tmpSoundEvt.kind = 'engine';
          tmpSoundEvt.x = u.x;
          tmpSoundEvt.z = u.z;
          tmpSoundEvt.radiusM = 145;
          tmpSoundEvt.weight = 0.68;
          tmpSoundEvt.durationSec = 2.2;
          combatSystem?.triggerHordeSoundEvent?.(tmpSoundEvt);
        }
      }
    }

    // 战术斜视远摄相机 LOD 距离基于视野中心 + 镜头跨度（避免高空远摄固定 380m 偏移把贴脸特写锁死在 6 FPS）
    const focusX = Number.isFinite(state.center?.x) ? state.center.x : (camera?.position?.x || 0);
    const focusZ = Number.isFinite(state.center?.z) ? state.center.z : (camera?.position?.z || 0);
    const focusSpan = Number.isFinite(state.span) && state.span > 0 ? state.span : 120;
    const avoidU = units.length > 0 ? units[0] : null;
    if (combat && flameVfx) {
      const bCount = combat.sampleBurningVisuals?.(burnVisX, burnVisY, burnVisZ, burnVisKind, BURN_VIS_CAP, focusX, focusZ) || 0;
      flameVfx.setBurningTargets?.(burnVisX, burnVisY, burnVisZ, burnVisKind, bCount, avoidU ? avoidU.x : 1e9, avoidU ? avoidU.z : 1e9);
      combat.drainMeltedCorpses?.((mx, mz) => {
        combatSystem?.bloodSeaLayer?.stampCharSpot?.(mx, mz, 1.18);
        if ((++meltSmokeThrottle % 3) === 0) {
          flameVfx.emitHazePuff?.(mx, sampleTerrainY(mx, mz), mz, 2.35, 8.8, 0.24);
        }
      });
    } else {
      flameVfx?.setBurningTargets?.(null, null, null, null, 0);
    }
    if (residualPool?.activeCount > 0) {
      patchHazeAccumSec += dt;
      const view = residualPool.view;
      let shimmerUsed = 0;
      for (let pi = 0; pi < view.patches.length; pi++) {
        const p = view.patches[pi];
        if (!p.active) continue;
        if (shimmerUsed < 3 && p.remainingSec > p.durationSec * 0.2 && rt.vfxEngine?.pushHeatShimmerEmitter) {
          tmpShimmerPos.x = p.x;
          tmpShimmerPos.y = sampleTerrainY(p.x, p.z) + 0.25;
          tmpShimmerPos.z = p.z;
          rt.vfxEngine.pushHeatShimmerEmitter(tmpShimmerPos, shimmerUpDir, p.radiusM * 0.72, p.radiusM * 1.15, 3.6, 1.35, 5.5, 2.2, 41 + pi);
          shimmerUsed++;
        }
      }
      if (patchHazeAccumSec >= 0.52) {
        patchHazeAccumSec = 0;
        for (let pi = 0; pi < view.patches.length; pi++) {
          const p = view.patches[pi];
          if (!p.active) continue;
          if (((pi + meltSmokeThrottle++) & 1) === 0) {
            flameVfx?.emitHazePuff?.(p.x, sampleTerrainY(p.x, p.z), p.z, p.radiusM * 0.85, 9.2, 0.34);
            break;
          }
        }
      }
    }
    tmpLodCamPos.x = focusX;
    tmpLodCamPos.y = sampleTerrainY(focusX, focusZ) + focusSpan * 0.75;
    tmpLodCamPos.z = focusZ;
    pool.step(dt, tmpStepOpts);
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
            if (next === SPECIAL_UNIT_LIFECYCLE.LANDING_WAKE) {
              combatSystem?.triggerHordeSoundEvent?.(unit.x, unit.z, 220, 0.82, 'explosion');
            }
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
            flameVfx?.clearHaze?.();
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
