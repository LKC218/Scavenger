// 以同一条切线连接两个定半径转弯。大角度改令先绕回入口，避免高速飞机反复追逐近处的入航点。
const TAU = Math.PI * 2;
const positive = angle => (angle % TAU + TAU) % TAU;
const center = (p, yaw, r) => ({ x: p.x + r * Math.cos(yaw), z: p.z - r * Math.sin(yaw) });

export function planTacticalEntry(st, plan) {
  const { position, rotation } = st.unit.node;
  const yaw = rotation.y;
  const speed = Math.max(st.spec.gameStats.attackSpeedMps, st.speedMps);
  const radius = speed / st.arch.maxTurnRateRad;
  let best = null;
  for (const s of [-1, 1]) {
    const from = center(position, yaw, s * radius);
    for (const t of [-1, 1]) {
      const to = center(plan.entryPoint, plan.attackYaw, t * radius);
      const dx = to.x - from.x, dz = to.z - from.z;
      const dist = Math.hypot(dx, dz);
      const offset = (t - s) * radius;
      if (dist < Math.abs(offset)) continue;
      const tangent = dist > 1e-6 ? Math.atan2(dx, dz) - Math.asin(offset / dist) : yaw;
      const first = positive(s * (tangent - yaw)) * radius;
      const straight = Math.sqrt(Math.max(0, dist * dist - offset * offset));
      const last = positive(t * (plan.attackYaw - tangent)) * radius;
      const length = first + straight + last;
      if (!best || length < best.length) best = {
        length, legs: [
          { remaining: first, curvature: s / radius },
          { remaining: straight, curvature: 0 },
          { remaining: last, curvature: t / radius },
        ],
      };
    }
  }
  return best;
}

/** 沿弧线消耗本帧航程，切点在帧内也不越过。返回本帧转角，交给共用姿态控制。 */
export function flyTacticalEntry(st, plan, distance) {
  const path = plan.entryPath ??= planTacticalEntry(st, plan);
  const { position: pos, rotation } = st.unit.node;
  let turned = 0;
  while (distance > 0) {
    const leg = path.legs[0];
    const len = leg ? Math.min(leg.remaining, distance) : distance;
    const delta = (leg?.curvature || 0) * len;
    const mid = rotation.y + delta / 2;
    const chord = delta ? 2 * Math.sin(delta / 2) / leg.curvature : len;
    pos.x += Math.sin(mid) * chord;
    pos.z += Math.cos(mid) * chord;
    rotation.y += delta;
    turned += delta;
    distance -= len;
    if (!leg) break;
    leg.remaining -= len;
    path.length -= len;
    if (leg.remaining <= 1e-6) path.legs.shift();
  }
  if (!path.legs.length) {
    plan.phase = plan.cmd === 'strafe' || plan.cmd === 'rocket' ? 'align' : 'run';
    plan.alignStableTimer = st.runTimer = 0;
    plan.entryPath = null;
  }
  return turned;
}
