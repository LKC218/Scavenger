/**
 * Scavenger 旋翼吊具构型扩展纯计算模块（SCAV-133 / SCAV-134）：
 * - 纯叶子模块：零反向 import，所有柔性索写入、安全黄钩与底盘锚定均经冻结辅助上下文 H 传入；
 * - 承载 CH-47 `±2.0m` 紧凑双钩（含重型/履带兜底托带与脱钩零跳变保留双钩四腿行波收索），
 *   以及后续 Wave 3 V-22 紧凑腹下短索构型。
 */

/** 绘制纵列双钩 CH-47（非双车时：前后 ±2.0m 竖直主吊带 + 双竖向安全黄钩/汇流环 + 轮式四腿或履带兜底托带 + 脱钩零跳变行波收索）。 */
export function emitDualHookSlingRigExt(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock, H) {
  const {
    CABLE_STYLE,
    HARNESS_TYPES,
    clamp,
    lerp,
    smoothstep,
    transformLocalYXZInto,
    writeFlexibleCableCurve,
    writeVerticalHookAndApexAssembly,
    writeChassisShackleLegs,
  } = H;

  const fx = slot.foreHookX || slot.hookX;
  const fy = slot.foreHookY || slot.hookY;
  const fz = slot.foreHookZ || slot.hookZ;
  const ax = slot.aftHookX || slot.hookX;
  const ay = slot.aftHookY || slot.hookY;
  const az = slot.aftHookZ || slot.hookZ;

  // 前后腹舱吊钩井口底座（2 盒）
  ctx.pushHwBox(fx, fy, fz, slot.aircraftYaw, 0, 0, 0.20, 0.14, 0.20, 0.11, 0.12, 0.14, fade);
  ctx.pushHwBox(ax, ay, az, slot.aircraftYaw, 0, 0, 0.20, 0.14, 0.20, 0.11, 0.12, 0.14, fade);

  if (!slot.unhooked) {
    const netF = Math.max(2.2, fy - (slot.cargoY + rig.chassisAnchorY));
    const netA = Math.max(2.2, ay - (slot.cargoY + rig.chassisAnchorY));
    const isCradle = rig.harnessType === HARNESS_TYPES.CRADLE_H_FRAME;
    const minApexY = slot.cargoY + rig.turretClearY + (isCradle ? 0.65 : 1.05);
    const pendF = clamp(netF * 0.28, 1.35, 3.0);
    const pendA = clamp(netA * 0.28, 1.35, 3.0);
    const fApexY = maxClamp(fy - pendF, minApexY, fy - 1.15, clamp);
    const aApexY = maxClamp(ay - pendA, minApexY, ay - 1.15, clamp);

    const fwdX = Math.sin(slot.cargoYaw);
    const fwdZ = Math.cos(slot.cargoYaw);
    const tF = clamp((fApexY - slot.cargoY) / Math.max(0.5, fy - slot.cargoY), 0.18, 0.88);
    const tA = clamp((aApexY - slot.cargoY) / Math.max(0.5, ay - slot.cargoY), 0.18, 0.88);
    // 消除 ±2.6m 外八倾斜：向车体肩/前后端紧凑垂落收拢
    const fApX = lerp(slot.cargoX + fwdX * rig.frontZ * 0.72, fx, tF);
    const fApZ = lerp(slot.cargoZ + fwdZ * rig.frontZ * 0.72, fz, tF);
    const aApX = lerp(slot.cargoX + fwdX * rig.rearZ * 0.72, ax, tA);
    const aApZ = lerp(slot.cargoZ + fwdZ * rig.rearZ * 0.72, az, tA);

    const fDist = Math.max(0.8, Math.hypot(fx - fApX, fy - fApexY, fz - fApZ));
    const aDist = Math.max(0.8, Math.hypot(ax - aApX, ay - aApexY, az - aApZ));
    slot._lastForePendLenM = fDist;
    slot._lastAftPendLenM = aDist;
    slot._lastPendantLenM = (fDist + aDist) * 0.5;
    slot._lastLegLenM = Math.max(1.8, ((netF - pendF) + (netA - pendA)) * 0.5);

    writeFlexibleCableCurve(ctx, fx, fy, fz, fApX, fApexY + 0.38, fApZ, {
      segs: 6, halfWidth: 0.056, cr: 0.078, cg: 0.082, cb: 0.088,
      style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.020, tension01: tens,
      unhooked: false, simClock, phaseSeed: 0.5, airX, airZ, flutterAmp: 0.015, swayAmp: 0.022, aeroBowScale: 0.30,
    });
    writeFlexibleCableCurve(ctx, ax, ay, az, aApX, aApexY + 0.38, aApZ, {
      segs: 6, halfWidth: 0.056, cr: 0.078, cg: 0.082, cb: 0.088,
      style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.020, tension01: tens,
      unhooked: false, simClock, phaseSeed: 2.1, airX, airZ, flutterAmp: 0.015, swayAmp: 0.022, aeroBowScale: 0.30,
    });
    // 上接驳钢缆短链节
    writeFlexibleCableCurve(ctx, fApX, fApexY + 0.42, fApZ, fApX, fApexY + 0.22, fApZ, {
      segs: 2, halfWidth: 0.036, cr: 0.145, cg: 0.155, cb: 0.168,
      style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0, tension01: 1.0, unhooked: false, simClock, flutterAmp: 0,
    });
    writeFlexibleCableCurve(ctx, aApX, aApexY + 0.42, aApZ, aApX, aApexY + 0.22, aApZ, {
      segs: 2, halfWidth: 0.036, cr: 0.145, cg: 0.155, cb: 0.168,
      style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0, tension01: 1.0, unhooked: false, simClock, flutterAmp: 0,
    });

    if (isCradle) {
      // 重型/履带：前后双安全黄紧凑主钩+汇流环（2×2=4盒）+ 4 角翼子板防磨护垫+贴履带包覆兜底带（共 10 盒 <= 18 盒）
      const hookPitch = clamp(slot.cargoPitchRad * 0.45, -0.35, 0.35);
      const hookRoll = clamp(slot.cargoRollRad * 0.45, -0.35, 0.35);
      ctx.pushHwBox(fApX, fApexY + 0.04, fApZ, slot.cargoYaw, hookPitch, hookRoll, 0.14, 0.20, 0.13, 0.88, 0.58, 0.08, fade);
      ctx.pushHwBox(fApX, fApexY - 0.16, fApZ, slot.cargoYaw, hookPitch, hookRoll, 0.15, 0.07, 0.13, 0.14, 0.15, 0.17, fade);
      ctx.pushHwBox(aApX, aApexY + 0.04, aApZ, slot.cargoYaw, hookPitch, hookRoll, 0.14, 0.20, 0.13, 0.88, 0.58, 0.08, fade);
      ctx.pushHwBox(aApX, aApexY - 0.16, aApZ, slot.cargoYaw, hookPitch, hookRoll, 0.15, 0.07, 0.13, 0.14, 0.15, 0.17, fade);
      writeTandemTrackedCradleStraps(ctx, slot, rig, fade, fApX, fApexY - 0.22, fApZ, aApX, aApexY - 0.22, aApZ, airX, airZ, simClock, H);
      return;
    }

    // 轮式/轻中载具：完整 6 盒双安全黄钩+暗钢汇流环总成（2+12+4 = 18 盒恰满安全预算）
    const hookPitch = clamp(slot.cargoPitchRad * 0.45, -0.35, 0.35);
    const hookRoll = clamp(slot.cargoRollRad * 0.45, -0.35, 0.35);
    writeVerticalHookAndApexAssembly(ctx, fApX, fApexY, fApZ, slot.cargoYaw, hookPitch, hookRoll, fade);
    writeVerticalHookAndApexAssembly(ctx, aApX, aApexY, aApZ, slot.cargoYaw, hookPitch, hookRoll, fade);

    const ap = ctx.pt12Tmp;
    ap[0] = fApX; ap[1] = fApexY - 0.34; ap[2] = fApZ;
    ap[3] = fApX; ap[4] = fApexY - 0.34; ap[5] = fApZ;
    ap[6] = aApX; ap[7] = aApexY - 0.34; ap[8] = aApZ;
    ap[9] = aApX; ap[10] = aApexY - 0.34; ap[11] = aApZ;
    writeChassisShackleLegs(ctx, slot, rig, fade, ap, airX, airZ, simClock);
    return;
  }

  // 脱钩零跳变连续收索：严格继承前后主吊索与 4 下吊腿实际长度，完整保留前后双黄钩与汇流环随行波收拢回舱
  const tailDirX = -Math.sin(slot.aircraftYaw);
  const tailDirZ = -Math.cos(slot.aircraftYaw);
  const leftX = Math.cos(slot.aircraftYaw);
  const leftZ = -Math.sin(slot.aircraftYaw);

  const nomPend = Number.isFinite(slot.unhookPendantLenM) && slot.unhookPendantLenM > 0.3
    ? slot.unhookPendantLenM
    : (Number.isFinite(slot._lastPendantLenM) && slot._lastPendantLenM > 0.3 ? slot._lastPendantLenM : clamp(effLen * 0.28, 1.35, 3.0));
  const fBasePend = Number.isFinite(slot._lastForePendLenM) && slot._lastForePendLenM > 0.3 ? slot._lastForePendLenM : nomPend;
  const aBasePend = Number.isFinite(slot._lastAftPendLenM) && slot._lastAftPendLenM > 0.3 ? slot._lastAftPendLenM : nomPend;
  const baseLegLen = Number.isFinite(slot.unhookLegLenM) && slot.unhookLegLenM > 0.4
    ? slot.unhookLegLenM
    : (Number.isFinite(slot._lastLegLenM) && slot._lastLegLenM > 0.4 ? slot._lastLegLenM : Math.max(2.0, effLen - nomPend));

  const trailGain = smoothstep(0.0, 0.38, unhookAge);
  const drift = 0.72 * trailGain * scaleLen;
  const fPendLen = Math.max(0.22, fBasePend * scaleLen);
  const aPendLen = Math.max(0.22, aBasePend * scaleLen);
  const fpX = fx + tailDirX * drift;
  const fpY = fy - fPendLen;
  const fpZ = fz + tailDirZ * drift;
  const apX = ax + tailDirX * drift * 1.08;
  const apY = ay - aPendLen;
  const apZ = az + tailDirZ * drift * 1.08;

  writeFlexibleCableCurve(ctx, fx, fy, fz, fpX, fpY + 0.26, fpZ, {
    segs: 6, halfWidth: 0.056, cr: 0.078, cg: 0.082, cb: 0.088,
    style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.08, tension01: 0.34,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 0.6, airX, airZ, whipGain: 0.55,
  });
  writeFlexibleCableCurve(ctx, ax, ay, az, apX, apY + 0.26, apZ, {
    segs: 6, halfWidth: 0.056, cr: 0.078, cg: 0.082, cb: 0.088,
    style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.08, tension01: 0.34,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 2.3, airX, airZ, whipGain: 0.62,
  });
  writeFlexibleCableCurve(ctx, fpX, fpY + 0.30, fpZ, fpX, fpY + 0.12, fpZ, {
    segs: 2, halfWidth: 0.036, cr: 0.145, cg: 0.155, cb: 0.168,
    style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0, tension01: 0.5,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 0.2, airX, airZ, whipGain: 0.2,
  });
  writeFlexibleCableCurve(ctx, apX, apY + 0.30, apZ, apX, apY + 0.12, apZ, {
    segs: 2, halfWidth: 0.036, cr: 0.145, cg: 0.155, cb: 0.168,
    style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0, tension01: 0.5,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 1.4, airX, airZ, whipGain: 0.2,
  });

  // 完整保留前后双竖向安全黄钩与暗钢汇流环总成（2+12=14 盒 <= 18）
  writeVerticalHookAndApexAssembly(ctx, fpX, fpY, fpZ, slot.aircraftYaw, 0.12 * trailGain, 0, fade);
  writeVerticalHookAndApexAssembly(ctx, apX, apY, apZ, slot.aircraftYaw, 0.14 * trailGain, 0, fade);

  const tailDrop = baseLegLen * scaleLen;
  if (tailDrop > 0.18) {
    const spread = lerp(1.05, 0.08, smoothstep(0.0, 0.72, slot.retractProgress)) * scaleLen;
    for (let k = 0; k < 4; k += 1) {
      const isFore = k < 2;
      const sx = isFore ? fpX : apX;
      const sy = isFore ? fpY : apY;
      const sz = isFore ? fpZ : apZ;
      const sideSign = k % 2 === 0 ? -1 : 1;
      const endX = sx + leftX * (sideSign * spread) + tailDirX * (1.75 * trailGain * scaleLen);
      const endZ = sz + leftZ * (sideSign * spread) + tailDirZ * (1.75 * trailGain * scaleLen);
      writeFlexibleCableCurve(ctx, sx, sy - 0.32, sz, endX, sy - 0.32 - tailDrop, endZ, {
        segs: 8, halfWidth: 0.024, cr: 0.125, cg: 0.132, cb: 0.138,
        style: CABLE_STYLE.NYLON_WEAVE, baseSagM: 0.12, tension01: 0.18,
        unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: k * 1.7 + 0.6, airX, airZ, whipGain: 1.12,
      });
    }
  }
}

function maxClamp(val, minV, maxV, clamp) {
  return maxV >= minV ? clamp(val, minV, maxV) : Math.min(maxV, val);
}

/** CH-47 前后双钩下接履带/重型载具的 4 角翼子板防磨垫与贴履带兜底宽带（避免单横梁与炮塔冲突，零硬件超限）。 */
function writeTandemTrackedCradleStraps(ctx, slot, rig, fade, fX, fY, fZApex, rX, rY, rZApex, airX, airZ, simClock, H) {
  const { CABLE_STYLE, transformLocalYXZInto, writeFlexibleCableCurve } = H;
  const pt = ctx.pt12Tmp;
  const cx = slot.cargoX;
  const cy = slot.cargoY;
  const cz = slot.cargoZ;
  const cYaw = slot.cargoYaw;
  const cPitch = slot.cargoPitchRad;
  const cRoll = slot.cargoRollRad;
  const tens = slot.tension01 ?? 1.0;
  const hw = rig.halfW;
  const sidePadW = hw + 0.08;
  const topY = rig.hullTopY;
  const belY = rig.bellyY;
  const fZ = rig.frontZ;
  const rZ = rig.rearZ;
  const leftX = Math.cos(cYaw);
  const leftZ = -Math.sin(cYaw);

  const corners = [
    [fX, fY, fZApex, -1, fZ, 1.1],
    [fX, fY, fZApex, 1, fZ, 2.7],
    [rX, rY, rZApex, -1, rZ, 4.3],
    [rX, rY, rZApex, 1, rZ, 5.9],
  ];
  for (let i = 0; i < 4; i += 1) {
    const [ax, ay, az, side, zLocal, seed] = corners[i];
    transformLocalYXZInto(side * sidePadW, topY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 0);
    transformLocalYXZInto(side * (hw + 0.05), belY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 3);
    ctx.pushHwBox(pt[0], pt[1], pt[2], cYaw, cPitch, cRoll, 0.08, 0.13, 0.16, 0.12, 0.13, 0.13, fade);
    writeFlexibleCableCurve(ctx, ax, ay, az, pt[0], pt[1], pt[2], {
      segs: 6, halfWidth: 0.050, cr: 0.16, cg: 0.155, cb: 0.12,
      style: CABLE_STYLE.NYLON_WEAVE, baseSagM: 0.02, tension01: tens,
      unhooked: false, simClock, phaseSeed: seed, airX, airZ,
      buckleX: leftX * side, buckleZ: leftZ * side, flutterAmp: 0.016, swayAmp: 0.022, aeroBowScale: 0.36,
    });
    writeFlexibleCableCurve(ctx, pt[0], pt[1], pt[2], pt[3], pt[4], pt[5], {
      segs: 3, halfWidth: 0.076, cr: 0.145, cg: 0.14, cb: 0.11,
      style: CABLE_STYLE.NYLON_WEAVE, baseSagM: 0.01, tension01: Math.max(0.55, tens),
      unhooked: false, simClock, phaseSeed: seed + 0.5, airX: 0, airZ: 0, flutterAmp: 0.004, aeroBowScale: 0.22,
    });
  }
  for (const zLocal of [fZ, rZ]) {
    transformLocalYXZInto(-(hw + 0.05), belY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 0);
    transformLocalYXZInto(hw + 0.05, belY, zLocal, cx, cy, cz, cYaw, cPitch, cRoll, pt, 3);
    writeFlexibleCableCurve(ctx, pt[0], pt[1], pt[2], pt[3], pt[4], pt[5], {
      segs: 4, halfWidth: 0.115, cr: 0.14, cg: 0.135, cb: 0.105,
      style: CABLE_STYLE.NYLON_WEAVE, baseSagM: 0.015, tension01: Math.max(0.65, tens),
      unhooked: false, simClock, phaseSeed: zLocal, airX: 0, airZ: 0, flutterAmp: 0, aeroBowScale: 0.2,
    });
  }
}

/** 绘制 V-22 鱼鹰选型 V1 腹下紧凑双吊点短索总成（双腹井汇聚高位安全黄钩 + 四腿贴腹短索 + 脱钩零跳变甩尾收索）。 */
export function emitTiltrotorShortSlingRigExt(ctx, slot, rig, fade, effLen, scaleLen, airX, airZ, tens, unhookAge, simClock, H) {
  const {
    CABLE_STYLE,
    clamp,
    lerp,
    smoothstep,
    writeFlexibleCableCurve,
    writeVerticalHookAndApexAssembly,
    writeChassisShackleLegs,
  } = H;

  const hx = slot.hookX;
  const hy = slot.hookY;
  const hz = slot.hookZ;
  const fwdX = Math.sin(slot.aircraftYaw);
  const fwdZ = Math.cos(slot.aircraftYaw);
  const fx = hx + fwdX * 1.15;
  const fz = hz + fwdZ * 1.15;
  const ax = hx - fwdX * 1.15;
  const az = hz - fwdZ * 1.15;

  // V-22 机腹前后紧凑双挂井基座（2 盒）
  ctx.pushHwBox(fx, hy, fz, slot.aircraftYaw, 0, 0, 0.18, 0.12, 0.18, 0.10, 0.11, 0.12, fade);
  ctx.pushHwBox(ax, hy, az, slot.aircraftYaw, 0, 0, 0.18, 0.12, 0.18, 0.10, 0.11, 0.12, fade);

  if (!slot.unhooked) {
    const netSpan = Math.max(1.8, hy - (slot.cargoY + rig.chassisAnchorY));
    const pend = slot.pendulum;
    const minApexY = slot.cargoY + rig.turretClearY + 0.85;
    const maxApexY = hy - 0.95;
    let spX;
    let spY;
    let spZ;

    if (pend && pend.apexValid && Number.isFinite(pend.apexOffsetY)) {
      const rawSpY = hy + pend.apexOffsetY;
      spY = maxApexY >= minApexY ? clamp(rawSpY, minApexY, maxApexY) : Math.min(maxApexY, rawSpY);
      const scaleA = Math.abs(pend.apexOffsetY) > 0.2 ? clamp((hy - spY) / Math.max(0.2, -pend.apexOffsetY), 0.5, 1.3) : 1.0;
      spX = hx + pend.apexOffsetX * scaleA;
      spZ = hz + pend.apexOffsetZ * scaleA;
    } else {
      const pLen = clamp(netSpan * 0.28, 1.05, 2.25);
      spY = maxApexY >= minApexY ? clamp(hy - pLen, minApexY, maxApexY) : (hy - pLen);
      const tApex = clamp((spY - slot.cargoY) / Math.max(0.5, hy - slot.cargoY), 0.16, 0.88);
      spX = lerp(slot.cargoX, hx, tApex);
      spZ = lerp(slot.cargoZ, hz, tApex);
    }

    slot._lastPendantLenM = Math.max(0.8, Math.hypot(hx - spX, hy - spY, hz - spZ));
    slot._lastLegLenM = Math.max(1.3, Math.hypot(spX - slot.cargoX, (spY - 0.34) - (slot.cargoY + rig.chassisAnchorY), spZ - slot.cargoZ));

    const hookPitch = (pend && Number.isFinite(pend.anglePitch)) ? pend.anglePitch * 0.45 : -slot.cargoPitchRad * 0.45;
    const hookRoll = (pend && Number.isFinite(pend.angleRoll)) ? pend.angleRoll * 0.45 : slot.cargoRollRad * 0.45;

    writeFlexibleCableCurve(ctx, fx, hy, fz, spX, spY + 0.42, spZ, {
      segs: 5, halfWidth: 0.048, cr: 0.075, cg: 0.080, cb: 0.086,
      style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.012, tension01: tens,
      unhooked: false, simClock, phaseSeed: 0.9, airX, airZ, flutterAmp: 0.006, swayAmp: 0.008, aeroBowScale: 0.22,
    });
    writeFlexibleCableCurve(ctx, ax, hy, az, spX, spY + 0.42, spZ, {
      segs: 5, halfWidth: 0.048, cr: 0.075, cg: 0.080, cb: 0.086,
      style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.012, tension01: tens,
      unhooked: false, simClock, phaseSeed: 2.4, airX, airZ, flutterAmp: 0.006, swayAmp: 0.008, aeroBowScale: 0.22,
    });
    writeFlexibleCableCurve(ctx, spX, spY + 0.46, spZ, spX, spY + 0.24, spZ, {
      segs: 2, halfWidth: 0.036, cr: 0.145, cg: 0.155, cb: 0.168,
      style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0, tension01: 1.0, unhooked: false, simClock, flutterAmp: 0,
    });
    writeVerticalHookAndApexAssembly(ctx, spX, spY, spZ, slot.cargoYaw, hookPitch, hookRoll, fade);

    const ap = ctx.pt12Tmp;
    const ringY = spY - 0.34;
    for (let k = 0; k < 4; k += 1) {
      ap[k * 3] = spX;
      ap[k * 3 + 1] = ringY;
      ap[k * 3 + 2] = spZ;
    }
    writeChassisShackleLegs(ctx, slot, rig, fade, ap, airX, airZ, simClock);
    return;
  }

  // 脱钩零跳变收回腹舱
  const tailDirX = -fwdX;
  const tailDirZ = -fwdZ;
  const leftX = Math.cos(slot.aircraftYaw);
  const leftZ = -Math.sin(slot.aircraftYaw);
  const basePendLen = Number.isFinite(slot.unhookPendantLenM) && slot.unhookPendantLenM > 0.3
    ? slot.unhookPendantLenM
    : (Number.isFinite(slot._lastPendantLenM) && slot._lastPendantLenM > 0.3 ? slot._lastPendantLenM : clamp(effLen * 0.28, 1.05, 2.25));
  const baseLegLen = Number.isFinite(slot.unhookLegLenM) && slot.unhookLegLenM > 0.4
    ? slot.unhookLegLenM
    : (Number.isFinite(slot._lastLegLenM) && slot._lastLegLenM > 0.4 ? slot._lastLegLenM : Math.max(1.5, effLen - basePendLen));

  const mainLen = Math.max(0.20, basePendLen * scaleLen);
  const trailGain = smoothstep(0.0, 0.35, unhookAge);
  const spX = hx + tailDirX * (0.65 * trailGain * scaleLen);
  const spY = hy - mainLen;
  const spZ = hz + tailDirZ * (0.65 * trailGain * scaleLen);

  writeFlexibleCableCurve(ctx, fx, hy, fz, spX, spY + 0.26, spZ, {
    segs: 5, halfWidth: 0.048, cr: 0.075, cg: 0.080, cb: 0.086,
    style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.06, tension01: 0.35,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 1.0, airX, airZ, whipGain: 0.50,
  });
  writeFlexibleCableCurve(ctx, ax, hy, az, spX, spY + 0.26, spZ, {
    segs: 5, halfWidth: 0.048, cr: 0.075, cg: 0.080, cb: 0.086,
    style: CABLE_STYLE.HEAVY_PENDANT, baseSagM: 0.06, tension01: 0.35,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 2.6, airX, airZ, whipGain: 0.50,
  });
  writeFlexibleCableCurve(ctx, spX, spY + 0.30, spZ, spX, spY + 0.12, spZ, {
    segs: 2, halfWidth: 0.036, cr: 0.145, cg: 0.155, cb: 0.168,
    style: CABLE_STYLE.STEEL_BRAID, baseSagM: 0, tension01: 0.5,
    unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: 0.2, airX, airZ, whipGain: 0.2,
  });
  writeVerticalHookAndApexAssembly(ctx, spX, spY, spZ, slot.aircraftYaw, 0.10 * trailGain, 0, fade);

  const tailDrop = baseLegLen * scaleLen;
  if (tailDrop > 0.18) {
    const spread = lerp(0.95, 0.08, smoothstep(0.0, 0.72, slot.retractProgress)) * scaleLen;
    for (let k = 0; k < 4; k += 1) {
      const sX = (k % 2 === 0 ? -1 : 1) * spread;
      const sF = (k < 2 ? 0.55 : -0.55) * spread;
      const endX = spX + leftX * sX + tailDirX * (1.55 * trailGain * scaleLen - sF);
      const endZ = spZ + leftZ * sX + tailDirZ * (1.55 * trailGain * scaleLen - sF);
      writeFlexibleCableCurve(ctx, spX, spY - 0.32, spZ, endX, spY - 0.32 - tailDrop, endZ, {
        segs: 7, halfWidth: 0.024, cr: 0.125, cg: 0.132, cb: 0.138,
        style: CABLE_STYLE.NYLON_WEAVE, baseSagM: 0.10, tension01: 0.18,
        unhooked: true, unhookAgeSec: unhookAge, simClock, phaseSeed: k * 1.7 + 0.6, airX, airZ, whipGain: 1.05,
      });
    }
  }
}
