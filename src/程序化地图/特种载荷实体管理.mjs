/**
 * Scavenger V004 固定翼特种载荷实体管理器（SCAV-126）：
 * - 独立管理非载具空投载荷的 3D 表现、生命周期与战场规则联动，严格不增加满格 `场景运行.mjs` / `运输机空投.mjs` 行数；
 * - ① C-130 野战补给箱（700 物资池 · 90s · 60m 停稳友军修补 · 绿烟彩标）
 * - ①b KC-130J 前线补给箱（900 物资池 · 120s · 70m 停稳友军修补 · 独立服务冷却）
 * - ② C-130 重型声光诱饵舱（3s 启动 · 450m 声源聚怪 · 28s · 320 装甲耐久 · 全场上限 2 枚）
 * - ③ V-22 落地强下洗震退波纹 + C-130 LAPES 滑行走廊尸群清扫 + C-17 落地 8s 遮蔽烟幕 + 落点高危尸群检测
 */

import { FIXED_WING_SUPPORT_BASE_PROFILES, AIRDROP_ROTOR_TIER_PROFILES } from './数值基底与倍率规范.mjs';
import { HORDE_ENTITY_FLAGS } from './尸群/尸群契约.mjs';

const { ALIVE } = HORDE_ENTITY_FLAGS;

export class SpecialPayloadManager {
  constructor({
    THREE,
    root,
    support = null,
    getHordeCombat = null,
    getHordeEngine = null,
    getHeroUnits = null,
    onToast = null,
  } = {}) {
    this.THREE = THREE || null;
    this.root = root || null;
    this.support = support || null;
    this.getHordeCombat = typeof getHordeCombat === 'function' ? getHordeCombat : (() => null);
    this.getHordeEngine = typeof getHordeEngine === 'function' ? getHordeEngine : (() => null);
    this.getHeroUnits = typeof getHeroUnits === 'function' ? getHeroUnits : (() => []);
    this.onToast = typeof onToast === 'function' ? onToast : null;

    this._seq = 0;
    this._supplyCrates = [];
    this._decoyPods = [];
    this._fxRings = [];
    this._smokeClouds = [];
    this._group = (THREE && root) ? new THREE.Group() : null;
    if (this._group) {
      this._group.name = 'ScavengerSpecialPayloadsRoot';
      this.root.add(this._group);
    }

    // 共享几何体缓存，避免反复分配 GPU 缓冲
    this._sharedGeo = THREE ? {
      crateBox: new THREE.BoxGeometry(3.2, 1.8, 2.4),
      chuteDome: new THREE.SphereGeometry(4.2, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.52),
      decoyCyl: new THREE.CylinderGeometry(1.15, 1.45, 2.6, 10),
      ringGeo: new THREE.RingGeometry(0.86, 1.0, 28),
      smokeGeo: new THREE.SphereGeometry(6.5, 10, 8),
    } : null;
    if (this._sharedGeo?.ringGeo) {
      this._sharedGeo.ringGeo.rotateX(-Math.PI * 0.5);
    }
  }

  _groundY(x, z) {
    if (typeof this.support?.heightAt === 'function') {
      const y = Number(this.support.heightAt(x, z));
      if (Number.isFinite(y)) return y;
    }
    return 0;
  }

  _buildCrateVisual(x, y, z) {
    if (!this.THREE || !this._group || !this._sharedGeo) return null;
    const THREE = this.THREE;
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const crateMat = new THREE.MeshStandardMaterial({
      color: 0x5c7356,
      roughness: 0.72,
      metalness: 0.18,
    });
    const crateMesh = new THREE.Mesh(this._sharedGeo.crateBox, crateMat);
    crateMesh.position.y = 0.9;
    g.add(crateMesh);

    const chuteMat = new THREE.MeshBasicMaterial({
      color: 0x38e5c0,
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
    });
    const chuteMesh = new THREE.Mesh(this._sharedGeo.chuteDome, chuteMat);
    chuteMesh.position.y = 7.5;
    g.add(chuteMesh);

    const auraMat = new THREE.MeshBasicMaterial({
      color: 0x38e5c0,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const auraMesh = new THREE.Mesh(this._sharedGeo.ringGeo, auraMat);
    auraMesh.scale.setScalar(FIXED_WING_SUPPORT_BASE_PROFILES.c130.supplyCrate.auraRadiusM);
    auraMesh.position.y = 0.35;
    auraMesh.visible = false;
    g.add(auraMesh);

    this._group.add(g);
    return { group: g, chuteMesh, auraMesh, mats: [crateMat, chuteMat, auraMat] };
  }

  _buildDecoyVisual(x, y, z) {
    if (!this.THREE || !this._group || !this._sharedGeo) return null;
    const THREE = this.THREE;
    const g = new THREE.Group();
    g.position.set(x, y, z);

    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0xd9a438,
      emissive: 0x4a3108,
      emissiveIntensity: 0.45,
      roughness: 0.45,
      metalness: 0.5,
    });
    const bodyMesh = new THREE.Mesh(this._sharedGeo.decoyCyl, bodyMat);
    bodyMesh.position.y = 1.3;
    g.add(bodyMesh);

    const chuteMat = new THREE.MeshBasicMaterial({
      color: 0xffca4b,
      transparent: true,
      opacity: 0.8,
      side: THREE.DoubleSide,
    });
    const chuteMesh = new THREE.Mesh(this._sharedGeo.chuteDome, chuteMat);
    chuteMesh.position.y = 7.2;
    g.add(chuteMesh);

    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0xffca4b,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const pulseMesh = new THREE.Mesh(this._sharedGeo.ringGeo, pulseMat);
    pulseMesh.position.y = 0.4;
    pulseMesh.visible = false;
    g.add(pulseMesh);

    this._group.add(g);
    return { group: g, chuteMesh, pulseMesh, bodyMat, mats: [bodyMat, chuteMat, pulseMat] };
  }

  _disposeVisual(vis) {
    if (!vis) return;
    vis.group?.removeFromParent?.();
    if (Array.isArray(vis.mats)) {
      for (const m of vis.mats) m?.dispose?.();
    }
  }

  spawnShockwaveRing(x, z, maxRadiusM = 28, colorHex = 0xff8c3a, durationSec = 0.72) {
    if (!this.THREE || !this._group || !this._sharedGeo) return;
    const THREE = this.THREE;
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(this._sharedGeo.ringGeo, mat);
    mesh.position.set(x, this._groundY(x, z) + 0.45, z);
    mesh.scale.setScalar(2.0);
    this._group.add(mesh);
    this._fxRings.push({ mesh, mat, ageSec: 0, durationSec, maxRadiusM });
  }

  spawnLandingSmokeCover(x, z, durationSec = 8.0) {
    if (!this.THREE || !this._group || !this._sharedGeo) return;
    const THREE = this.THREE;
    const y = this._groundY(x, z);
    const offsets = [[0, 0, 1.2], [7, 4, 0.95], [-7, -5, 0.9], [4, -7, 0.85]];
    const puffs = [];
    for (const [ox, oz, sc] of offsets) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xcbd5e1,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this._sharedGeo.smokeGeo, mat);
      mesh.position.set(x + ox, y + 3.2 * sc, z + oz);
      mesh.scale.set(sc * 1.45, sc * 0.78, sc * 1.45);
      this._group.add(mesh);
      puffs.push({ mesh, mat, baseScale: sc });
    }
    this._smokeClouds.push({ puffs, ageSec: 0, durationSec });
  }

  /**
   * 投放 C-130 或 KC-130J 野战补给箱。服务身份通过 serviceKind 保留，实体规则共用补给箱生命周期。
   */
  scheduleSupplyCrate({ targetPos, dropSec = 4.5, poolCapacity = null, serviceKind = 'c130' } = {}) {
    if (!targetPos || !Number.isFinite(Number(targetPos.x)) || !Number.isFinite(Number(targetPos.z))) {
      return { ok: false, reason: '无效补给箱坐标' };
    }
    const kind = String(serviceKind || 'c130').trim().toLowerCase() === 'kc130' ? 'kc130' : 'c130';
    const baseCfg = kind === 'kc130'
      ? FIXED_WING_SUPPORT_BASE_PROFILES.kc130.supplyCrate
      : FIXED_WING_SUPPORT_BASE_PROFILES.c130.supplyCrate;
    const cfg = {
      ...baseCfg,
      poolCapacity: Number(baseCfg.poolCapacity) || FIXED_WING_SUPPORT_BASE_PROFILES.c130.supplyCrate.poolCapacity,
    };
    const x = Number(targetPos.x);
    const z = Number(targetPos.z);
    const groundY = this._groundY(x, z);
    const startAlt = 78;
    const id = `sc_${++this._seq}`;
    const pool = Math.max(100, Math.round(Number(poolCapacity ?? cfg.poolCapacity) || cfg.poolCapacity));
    const entry = {
      id,
      kind: kind === 'kc130' ? 'kc130_resupply_crate' : 'supply_crate',
      serviceKind: kind,
      x,
      z,
      groundY,
      y: groundY + startAlt,
      phase: 'descending',
      dropAgeSec: 0,
      dropDurSec: Math.max(0.5, Number(dropSec) || 4.5),
      startAlt,
      poolRemaining: pool,
      maxPool: pool,
      ttlRemainingSec: cfg.durationSec,
      maxTtlSec: cfg.durationSec,
      radiusM: cfg.auraRadiusM,
      requireStationary: cfg.requireStationary,
      visual: this._buildCrateVisual(x, groundY + startAlt, z),
    };
    this._supplyCrates.push(entry);
    return { ok: true, id, crate: entry };
  }

  /**
   * 投放 C-130 重型声光诱饵舱（伞降 4.0s 落地，延迟 3s 启动，450m 强聚怪 28s，320 耐久，全场上限 2 枚）
   */
  scheduleDecoyPod({ targetPos, dropSec = 4.0 } = {}) {
    const cfg = FIXED_WING_SUPPORT_BASE_PROFILES.c130.decoyPod;
    if (this.getActiveDecoyCount() >= cfg.maxActiveCount) {
      return { ok: false, reason: `全场同时最多激活 ${cfg.maxActiveCount} 枚声光诱饵舱` };
    }
    if (!targetPos || !Number.isFinite(Number(targetPos.x)) || !Number.isFinite(Number(targetPos.z))) {
      return { ok: false, reason: '无效诱饵舱坐标' };
    }
    const x = Number(targetPos.x);
    const z = Number(targetPos.z);
    const groundY = this._groundY(x, z);
    const startAlt = 74;
    const id = `dp_${++this._seq}`;
    const entry = {
      id,
      kind: 'decoy_pod',
      x,
      z,
      groundY,
      y: groundY + startAlt,
      phase: 'descending', // descending -> arming -> armed -> expired
      dropAgeSec: 0,
      dropDurSec: Math.max(0.5, Number(dropSec) || 4.0),
      startAlt,
      armRemainingSec: cfg.armDelaySec,
      ttlRemainingSec: cfg.durationSec,
      maxTtlSec: cfg.durationSec,
      soundRadiusM: cfg.soundRadiusM,
      pulseIntervalSec: cfg.soundPulseIntervalSec,
      pulseAccumSec: cfg.soundPulseIntervalSec,
      hp: cfg.maxHp,
      maxHp: cfg.maxHp,
      visual: this._buildDecoyVisual(x, groundY + startAlt, z),
    };
    this._decoyPods.push(entry);
    return { ok: true, id, pod: entry };
  }

  /**
   * 桥接空投着陆事件：触发 V-22 下洗震退 2.2s、C-130 LAPES 走廊清扫与 C-17 落地 8s 遮蔽烟幕
   */
  handleAirdropTouchdown({
    tier = '',
    deliveryMode = '',
    pos = null,
    facingYaw = 0,
    dirX = null,
    dirZ = null,
  } = {}) {
    if (!pos || !Number.isFinite(Number(pos.x)) || !Number.isFinite(Number(pos.z))) return null;
    const t = String(tier || '').trim().toLowerCase();
    const x = Number(pos.x);
    const z = Number(pos.z);
    const hordeCombat = this.getHordeCombat();

    if (t === 'v22') {
      const dw = AIRDROP_ROTOR_TIER_PROFILES.v22.downwashImpulse;
      this.spawnShockwaveRing(x, z, dw.radiusM, 0xff8c3a, 0.72);
      if (hordeCombat?.applyImpulseZone) {
        return hordeCombat.applyImpulseZone({
          x,
          z,
          radiusM: dw.radiusM,
          pushM: dw.pushM,
          slowSec: dw.slowSec,
          slowFactor: dw.slowFactor,
          damage: dw.damage,
          sourceKind: 'heli',
        });
      }
      return { triggered: 'v22_downwash' };
    }

    if (deliveryMode === 'lapes_extract') {
      const lp = FIXED_WING_SUPPORT_BASE_PROFILES.c130.lapes;
      const fx = Number.isFinite(Number(dirX)) ? Number(dirX) : Math.sin(facingYaw || 0);
      const fz = Number.isFinite(Number(dirZ)) ? Number(dirZ) : Math.cos(facingYaw || 0);
      this.spawnShockwaveRing(x, z, 22, 0xc4b5fd, 0.58);
      if (hordeCombat?.applyImpulseZone) {
        return hordeCombat.applyImpulseZone({
          x,
          z,
          dirX: fx,
          dirZ: fz,
          corridorLenM: 36,
          corridorHalfWidthM: lp.corridorHalfWidthM,
          pushM: lp.slidePushM,
          slowSec: lp.slideSlowSec,
          slowFactor: lp.slideSlowFactor,
          damage: lp.slideDamage,
          sourceKind: 'crush',
        });
      }
      return { triggered: 'lapes_sweep' };
    }

    if (t === 'c17') {
      this.spawnLandingSmokeCover(x, z, FIXED_WING_SUPPORT_BASE_PROFILES.c17.smokeCoverSec);
      return { triggered: 'c17_smoke_cover' };
    }
    return null;
  }

  /**
   * 统计目标点半径内活尸数量（零分配扫描，供在途落点高危预警红灯判断）
   */
  countZombiesNearPoint(x, z, radiusM = 45) {
    const engine = this.getHordeEngine();
    const state = engine?.getState?.();
    if (!state || !state.x || !state.z || !state.flags) return 0;
    const r = Math.max(4, Number(radiusM) || 45);
    const r2 = r * r;
    let count = 0;
    const n = state.count || 0;
    const sx = state.x;
    const sz = state.z;
    const fl = state.flags;
    for (let i = 0; i < n; i += 1) {
      if ((fl[i] & ALIVE) === 0) continue;
      const dx = sx[i] - x;
      if (dx > r || dx < -r) continue;
      const dz = sz[i] - z;
      if (dz > r || dz < -r) continue;
      if (dx * dx + dz * dz <= r2) count += 1;
    }
    return count;
  }

  getActiveSupplyCrates() {
    return this._supplyCrates.filter(c => c.phase === 'active' && c.poolRemaining > 1e-3 && c.ttlRemainingSec > 0);
  }

  getActiveDecoyCount() {
    let n = 0;
    for (let i = 0; i < this._decoyPods.length; i += 1) {
      const p = this._decoyPods[i];
      if (p && p.phase !== 'expired' && p.hp > 0) n += 1;
    }
    return n;
  }

  update(dtSec = 0) {
    const dt = Math.max(0, Math.min(0.2, Number(dtSec) || 0));
    if (dt <= 0) return;

    // 1. 野战补给箱推进
    for (let i = this._supplyCrates.length - 1; i >= 0; i -= 1) {
      const c = this._supplyCrates[i];
      if (c.phase === 'descending') {
        c.dropAgeSec += dt;
        const t = Math.min(1, c.dropAgeSec / c.dropDurSec);
        c.y = c.groundY + c.startAlt * (1 - t);
        if (c.visual?.group) c.visual.group.position.y = c.y;
        if (t >= 1) {
          c.phase = 'active';
          if (c.visual?.chuteMesh) c.visual.chuteMesh.visible = false;
          if (c.visual?.auraMesh) c.visual.auraMesh.visible = true;
          this.spawnShockwaveRing(c.x, c.z, c.radiusM, 0x38e5c0, 0.85);
          const carrierLabel = c.serviceKind === 'kc130' ? 'KC-130J 前线补给箱' : 'C-130J 野战补给箱';
          this.onToast?.(`${carrierLabel}已着陆`, `物资池 ${c.poolRemaining} · 半径 ${c.radiusM}m 停稳友军自动补弹抢修（${Math.round(c.maxTtlSec)}s）`, 'var(--ui-state-safe)');
        }
      } else if (c.phase === 'active') {
        c.ttlRemainingSec -= dt;
        if (c.visual?.auraMesh) {
          c.visual.auraMesh.material.opacity = 0.22 + 0.12 * Math.sin(c.ttlRemainingSec * 3.0);
        }
        if (c.ttlRemainingSec <= 0 || c.poolRemaining <= 1e-3) {
          this._disposeVisual(c.visual);
          this._supplyCrates.splice(i, 1);
        }
      }
    }

    // 2. 重型声光诱饵舱推进（3s 启动 -> 450m 周期聚怪声源 + 近身尸群啃咬扣血）
    const hordeEngine = this.getHordeEngine();
    for (let i = this._decoyPods.length - 1; i >= 0; i -= 1) {
      const p = this._decoyPods[i];
      if (p.phase === 'descending') {
        p.dropAgeSec += dt;
        const t = Math.min(1, p.dropAgeSec / p.dropDurSec);
        p.y = p.groundY + p.startAlt * (1 - t);
        if (p.visual?.group) p.visual.group.position.y = p.y;
        if (t >= 1) {
          p.phase = 'arming';
          if (p.visual?.chuteMesh) p.visual.chuteMesh.visible = false;
          this.onToast?.('重型声光诱饵舱已着陆', '3 秒后启动 450m 强声光聚怪警报', 'var(--ui-state-warn)');
        }
      } else if (p.phase === 'arming') {
        p.armRemainingSec -= dt;
        if (p.armRemainingSec <= 0) {
          p.phase = 'armed';
          if (p.visual?.pulseMesh) p.visual.pulseMesh.visible = true;
          p.pulseAccumSec = p.pulseIntervalSec;
        }
      } else if (p.phase === 'armed') {
        p.ttlRemainingSec -= dt;
        p.pulseAccumSec += dt;
        if (p.pulseAccumSec >= p.pulseIntervalSec) {
          p.pulseAccumSec = 0;
          hordeEngine?.emitSound?.({
            kind: 'decoy',
            x: p.x,
            z: p.z,
            radiusM: p.soundRadiusM,
            ttlSec: p.pulseIntervalSec + 1.8,
            weight: 1.0,
          });
          this.spawnShockwaveRing(p.x, p.z, 34, 0xffca4b, 0.9);
        }
        // 贴脸丧尸啃咬削减诱饵舱 320 装甲耐久
        const biters = this.countZombiesNearPoint(p.x, p.z, 6.0);
        if (biters > 0) {
          p.hp = Math.max(0, p.hp - Math.min(28, biters * 2.2) * dt);
        }
        if (p.visual?.pulseMesh) {
          const prog = (p.pulseAccumSec / Math.max(0.1, p.pulseIntervalSec)) % 1;
          p.visual.pulseMesh.scale.setScalar(3.5 + prog * 22);
          p.visual.pulseMesh.material.opacity = 0.55 * (1 - prog);
        }
        if (p.ttlRemainingSec <= 0 || p.hp <= 0) {
          const destroyed = p.hp <= 0;
          p.phase = 'expired';
          this._disposeVisual(p.visual);
          this._decoyPods.splice(i, 1);
          if (destroyed) {
            this.onToast?.('声光诱饵舱已被尸潮拆毁', '警报信号中断', 'var(--ui-state-danger)');
          }
        }
      }
    }

    // 3. 冲击波环推进
    for (let i = this._fxRings.length - 1; i >= 0; i -= 1) {
      const r = this._fxRings[i];
      r.ageSec += dt;
      const t = Math.min(1, r.ageSec / r.durationSec);
      r.mesh.scale.setScalar(2.0 + t * (r.maxRadiusM - 2.0));
      r.mat.opacity = 0.78 * (1 - t);
      if (t >= 1) {
        r.mesh.removeFromParent();
        r.mat.dispose();
        this._fxRings.splice(i, 1);
      }
    }

    // 4. C-17 落地 8s 遮蔽烟幕推进
    for (let i = this._smokeClouds.length - 1; i >= 0; i -= 1) {
      const sc = this._smokeClouds[i];
      sc.ageSec += dt;
      const t = Math.min(1, sc.ageSec / sc.durationSec);
      const fade = t < 0.15 ? (t / 0.15) : (t > 0.75 ? (1 - (t - 0.75) / 0.25) : 1);
      for (const puff of sc.puffs) {
        puff.mat.opacity = 0.32 * fade;
        const grow = 1.0 + t * 0.35;
        puff.mesh.scale.set(puff.baseScale * 1.45 * grow, puff.baseScale * 0.78 * grow, puff.baseScale * 1.45 * grow);
      }
      if (t >= 1) {
        for (const puff of sc.puffs) {
          puff.mesh.removeFromParent();
          puff.mat.dispose();
        }
        this._smokeClouds.splice(i, 1);
      }
    }
  }

  getSnapshot() {
    return Object.freeze({
      supplyCrates: this._supplyCrates.map(c => ({
        id: c.id,
        phase: c.phase,
        serviceKind: c.serviceKind || 'c130',
        x: Math.round(c.x),
        z: Math.round(c.z),
        poolRemaining: Math.round(c.poolRemaining),
        maxPool: c.maxPool,
        ttlRemainingSec: Math.max(0, Math.round(c.ttlRemainingSec)),
      })),
      decoyPods: this._decoyPods.map(p => ({
        id: p.id,
        phase: p.phase,
        x: Math.round(p.x),
        z: Math.round(p.z),
        hp: Math.round(p.hp),
        maxHp: p.maxHp,
        ttlRemainingSec: Math.max(0, Math.round(p.ttlRemainingSec)),
      })),
      activeDecoyCount: this.getActiveDecoyCount(),
      activeShockwaveCount: this._fxRings.length,
      maxActiveDecoys: FIXED_WING_SUPPORT_BASE_PROFILES.c130.decoyPod.maxActiveCount,
    });
  }

  dispose() {
    for (const c of this._supplyCrates) this._disposeVisual(c.visual);
    for (const p of this._decoyPods) this._disposeVisual(p.visual);
    for (const r of this._fxRings) {
      r.mesh.removeFromParent();
      r.mat.dispose();
    }
    for (const sc of this._smokeClouds) {
      for (const puff of sc.puffs) {
        puff.mesh.removeFromParent();
        puff.mat.dispose();
      }
    }
    this._supplyCrates.length = 0;
    this._decoyPods.length = 0;
    this._fxRings.length = 0;
    this._smokeClouds.length = 0;
    if (this._sharedGeo) {
      Object.values(this._sharedGeo).forEach(g => g?.dispose?.());
    }
    this._group?.removeFromParent?.();
  }
}
