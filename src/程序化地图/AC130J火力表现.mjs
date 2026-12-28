// AC-130 的炮口、弹着和声音共用真实击发事件。全部效果从战场现有实例池取用。
const cabin = { distance: 5, pan: -.21 };
const downlink = { distance: 19, pan: .09 };

function blast(fx, p, kind, size, end, life, gain, seed, height) {
  const s = fx._allocBlast();
  s.active = true; s.age = 0; s.life = life; s.layerKind = kind;
  s.x = p.x; s.y = p.y + height; s.z = p.z;
  s.baseScale = size; s.endScale = end; s.intensity = gain;
  s.seed = seed; s.rotY = seed * 3.3;
}

function puff(s,p,kind,seed,vx,vy,vz,life,size,end,heat) {
  s.active = true; s.age = 0; s.life = life; s.layerKind = kind;
  s.x = p.x; s.y = p.y + (kind === 4 ? 0 : .42); s.z = p.z;
  s.vx = vx; s.vy = vy; s.vz = vz;
  s.windX = 1.2; s.windZ = .42;
  s.gravity = kind === 1 ? 19 : .4;
  s.drag = kind === 1 ? .78 : 1.65;
  s.burstDrag = kind === 1 ? 0 : 3.2; s.burstWindowSec = .24;
  s.buoyancy = kind === 2 ? .83 : .15;
  s.expGrowK = 4.2; s.baseScale = size; s.endScale = end;
  s.rot = seed * 4; s.rotSpeed = Math.sin(seed*29)*1.8;
  s.seed = seed % 10; s.clusterHeightNorm = .53; s.heatGain = heat;
}

// 形状按落点与发序取样。同一发不依赖渲染时钟，下一发可以有不同的翻卷方向。
function noise(k) {
  const v = Math.sin(k * 127.1 + 311.7) * 43758.5453;
  return v - Math.floor(v);
}

// 尘幕朝地平线推进，先快后慢。内层先刹住，保留从爆心到外缘的厚度。
function dust(s, p, seed, angle, speed, lift, radius, life, size, end, heat, outer) {
  const x = Math.cos(angle), z = Math.sin(angle);
  puff(s,p,5,seed,x*speed,lift,z*speed,life,size,end,heat);
  s.x += x*radius; s.z += z*radius;
  s.y = p.y + size*.34;
  s.windX = .86; s.windZ = .34;
  s.burstDrag = outer ? 3.65 : 6.8; s.burstWindowSec = outer ? .39 : .27;
  s.drag = 1.52; s.gravity = .76; s.buoyancy = .14;
  s.expGrowK = outer ? 5.2 : 6.3;
  s.rotSpeed *= .33; s.clusterHeightNorm = outer ? .32 : .17;
}

// 近地热烟先起，上段越高越受侧风，扩大得更慢，留出第一拍的火光。
function rise(s, p, seed, angle, h) {
  const u = noise(seed), v = noise(seed+4.81);
  const x = Math.cos(angle), z = Math.sin(angle);
  const speed = (2.5 + 11*h*h) * (.65 + .67*v);
  const life = 2.38 + h*1.94 + u*.72;
  const r = .45 + h*1.56;
  puff(s,p,2,seed,x*speed,5.4+h*18+u*3,z*speed,life,3.2+u*2.1,10+h*6.4+3.5*v,1.21-.68*h);
  s.x += r*x; s.z += r*z;
  s.y = p.y + 1.1 + 4.4*h;
  s.windX = .87 + h*1.62; s.windZ = .35 + h*.64;
  s.gravity = .12; s.buoyancy = .68 + 1.16*h;
  s.drag = 1.04; s.burstDrag = 4.65; s.burstWindowSec = .27;
  s.expGrowK = 4.9 - h*.94; s.clusterHeightNorm = .13 + h*.87;
  s.rotSpeed *= .22;
}

function cannonPlume(fx,p,seed,heading,rotary) {
  const u = noise(seed), v = noise(seed+3.71);
  const a = heading + (u-.5)*1.32;
  const x = Math.cos(a), z = Math.sin(a);
  const flash = fx._allocSmoke();
  puff(flash,p,0,seed,x*6,9,z*6,.26,1.28,3.8,1.16);
  flash.y += .87;
  const soot = fx._allocSmoke();
  puff(soot,p,2,seed+.31,x*4,10+u*4,z*4,rotary ? .68+.16*v : 1.02+.44*v,1.58,rotary ? 3.9 : 4.7+u*1.37,1.29);
  soot.y += .72; soot.burstDrag = 4.96; soot.windX = .94;
  soot.rotSpeed *= .36;
  if (fx.lodTier === 'far') return;
  // 六发点射逐发错开，顺弹道掀起一束短烟，地面向两侧分流。
  const mid = fx.lodTier === 'mid';
  const tip = fx._allocFreeSmokeOnly();
  if (!tip) return;
  const speed = 6 + 7*v;
  if (rotary) {
    dust(tip,p,seed+2.15,a,17+5*v,7+3*u,.3,.78,1.34,5.8,.74,true);
    return;
  }
  puff(tip,p,5,seed+2.15,x*speed,17+10*v,z*speed,1.45+.53*u,2.1,7.5+v*2,.64);
  tip.y += 1.4; tip.clusterHeightNorm = .82;
  tip.drag = 1.21; tip.burstDrag = 5.68; tip.buoyancy = .96;
  tip.windX = 1.9; tip.windZ = .76; tip.rotSpeed *= .33;
  // 近景的斜向卷尘连接烟根和浅色尘尖。落点密集时避免每发都叠一层浓烟。
  if (!mid && u > .46) {
    const curl = fx._allocFreeSmokeOnly();
    if (!curl) return;
    puff(curl,p,2,seed+.93,x*speed*.65,15+v*7,z*speed*.65,1.28+v*.41,1.54,5.34+u,.67);
    curl.y += 1.12; curl.burstDrag = 5.33; curl.rotSpeed *= .43;
    curl.clusterHeightNorm = .78;
  }
  for (let i = 0; i < (mid ? 2 : 3); i++) {
    const s = fx._allocFreeSmokeOnly();
    if (!s) break;
    const h = noise(seed+i*8.27);
    const dir = a + (i === 0 ? 0 : (i === 1 ? 1 : -1)*(1.54+h*.8));
    dust(s,p,seed+i+.7,dir,i === 0 ? 18+h*6 : 11+h*7,3.4+h*3,.38,
      .98+h*.41,1.85+h*.86,8.1+h*2.8,.86,i === 0);
  }
}

// 40 mm 快速向四周翻起低矮尘浪。避免每发叠上重炮烟柱，留出下一次瞄准的视线。
function boforsPlume(fx,p,seed,heading) {
  const far = fx.lodTier === 'far', mid = fx.lodTier === 'mid';
  const phase = heading + seed;
  puff(fx._allocSmoke(),p,0,seed,4*Math.cos(heading),16,4*Math.sin(heading),.43,2.1,6.8,1.32);
  for (let i=0; i<(far ? 1 : mid ? 2 : 3); i++) {
    const a = phase+i*2.4, s=fx._allocSmoke();
    puff(s,p,2,seed+.38*i,6*Math.cos(a),12+i*3,6*Math.sin(a),1.47+i*.25,2.8,7.3+i*.65,.83);
    s.burstDrag = 6; s.rotSpeed *= .46;
  }
  const count = far ? 3 : mid ? 6 : 10;
  for (let i=0; i<count; i++) {
    const s=fx._allocFreeSmokeOnly();
    if (!s) break;
    const u=noise(seed+2.7*i), a=phase+(i+.28*u)*2*Math.PI/count;
    dust(s,p,seed+.63*i,a,21+u*9,4+u*3,.9,1.45+u*.39,2.38,10.8+u*2.7,.63,true);
  }
}

function shellPlume(fx,p,seed,heading) {
  const far = fx.lodTier === 'far', mid = fx.lodTier === 'mid';
  const phase = heading + seed;
  // 火核、烟根和第一层尘浪始终有位置。可选的烟冠、外沿和土柱只取池内空位。
  for (let i = 0; i < (far ? 1 : mid ? 3 : 5); i++) {
    const a = phase + i*2.4, u = noise(seed+i*7.33);
    const s = fx._allocSmoke();
    puff(s,p,0,seed+i,Math.cos(a)*13,11+u*16,Math.sin(a)*13,.65+u*.41,2.8,9.5+u*3.7,1.44);
    s.y += .76+u; s.burstDrag = 7.2; s.expGrowK = 6.1;
    s.rotSpeed *= .46;
  }
  const stem = far ? 2 : mid ? 4 : 7;
  for (let i = 0; i < stem; i++) {
    const s = fx._allocSmoke();
    rise(s,p,seed+i*.37,phase+i*2.4,.72*i/(stem-1));
    // 顶层中心向上穿过外卷烟冠，承接逐渐冷却的火核。
    if (i === stem-1) {
      s.x = p.x; s.z = p.z;
      s.vx *= .15; s.vz *= .15;
    }
  }
  const core = far ? 3 : mid ? 6 : 10;
  for (let i = 0; i < core; i++) {
    const u = noise(seed+i*11.79), v = noise(seed+13.24+i*3.87);
    const a = phase + i*2*Math.PI/core + (u-.5)*.44;
    dust(fx._allocSmoke(),p,seed+.52+i*.43,a,21+v*12,5+u*4,1.3+u,2.15+u*.75,
      3.8+u*1.5,15.8+v*5.8,.82+u*.34,false);
  }
  if (far) return;
  for (let i = 0; i < (mid ? 4 : 8); i++) {
    const s = fx._allocFreeSmokeOnly();
    if (!s) return;
    const k = seed+1.75+i*.68;
    rise(s,p,k,phase+i*2.4+noise(k)*.38,.68+noise(k+2.5)*.32);
  }
  const edge = mid ? 9 : 16;
  for (let i = 0; i < edge; i++) {
    const s = fx._allocFreeSmokeOnly();
    if (!s) return;
    const u = noise(seed+26+i*3.15), v = noise(seed+87+i*5.2);
    const a = phase + (i+(u-.5)*.5)*2*Math.PI/edge;
    // 相邻的尘瓣共用一段波峰，打散正圆轮廓，同时避免独立的白点。
    const crest = 1+.12*Math.sin(3*a+seed)+.07*Math.cos(5*a);
    dust(s,p,seed+i*.61,a,(32+v*9)*crest,1.9+u*2,1.5+u*1.2,1.86+u*.84,
      3.9+v*1.4,16.4+u*5.1,.29,true);
  }
}

function spark(fx,p,seed,vx,vy,vz,heavy) {
  const s = fx._allocCone();
  s.active = true; s.age = 0; s.kind = 6; s.life = heavy ? .49 : .23;
  s.x = p.x; s.y = p.y+.4; s.z = p.z;
  s.vx = vx; s.vy = vy; s.vz = vz; s.gravity = 23; s.drag = .84;
  s.dx = -vx; s.dy = -vy; s.dz = -vz;
  s.sx = s.sy = heavy ? .088 : .062; s.sz = heavy ? 2.5 : 1.2; s.seed = seed;
  fx.sparkStreakEmittedCount++;
}

export function sideDischarge(fx,audio,st,w,p,dir,time) {
  const heavy = w.inputMode === 'side_point';
  const bofors = w.caliberMm === 40, rotary = w.caliberMm === 25;
  // GAU-12 是连续录音，按实际扣弹节拍截取并淡出。单发 OGG 保留炮声尾音。
  audio?.scheduleWorldEvent?.(w.fireAudioKey,p,{
    monitor: st.side.focus ? cabin : null, dedupKey: st.unit.id + w.id,
    gain: heavy ? .84 : bofors ? .62 : rotary ? .74 : .56, powerTier: heavy ? 'heavy' : 'medium',
    maxDurationSec: heavy ? 1.64 : rotary ? w.shotInterval+.052 : 1.08, fadeOutSec: heavy ? .38 : rotary ? .063 : .31,
    pitchJitter: heavy ? .018 : 0, duckDepth: heavy ? .23 : .055, maxDelayMs: 350,
  });
  if (!fx?._allocBlast || !fx._isInFrustum(p,18)) return;
  const seed = (time*7.17)%10;
  blast(fx,p,0,.45,heavy ? 3.2 : bofors ? 1.9 : 1.18,heavy ? .074 : .043,heavy ? 1.09 : .78,seed,0);
  const c = fx._allocCone();
  c.active = true; c.age = 0; c.kind = 3; c.life = heavy ? .094 : .046;
  c.x = p.x; c.y = p.y; c.z = p.z;
  c.dx = dir.x; c.dy = dir.y; c.dz = dir.z;
  c.sx = c.sy = heavy ? 1.28 : bofors ? .71 : rotary ? .33 : .42;
  c.sz = heavy ? 5.35 : bofors ? 3.2 : rotary ? 1.76 : 2.24; c.seed = seed;
  if (fx.lodTier === 'far') return;
  // 炮口烟先随炮向喷出，继承少量机体运动，侧后方快速散开。
  const yaw = st.unit.node.rotation.y;
  for (let i = 0; i < (heavy ? 4 : 1); i++) {
    const v = (heavy ? 31 : 13) - i*5;
    puff(fx._allocSmoke(),p,4,seed+i,dir.x*v+Math.sin(yaw)*11,dir.y*v+i*2,
      dir.z*v+Math.cos(yaw)*11,heavy ? 1.36 : .44,.74,heavy ? 6+i : 2.45,.36);
  }
}

export function sideImpact(fx,audio,st,round,p,time) {
  const heavy = round.kind === 'shell105', c = st.side;
  const bofors = round.caliberMm === 40, rotary = round.caliberMm === 25;
  c.impact = { x:p.x,z:p.z,heavy,weaponId:round.weaponId,caliberMm:round.caliberMm };
  c.impactAge = 0;
  if (heavy || bofors || time - (c.lastLightSound ?? -Infinity) >= .27) {
    if (!heavy && !bofors) c.lastLightSound = time;
    audio?.scheduleWorldEvent?.(round.impactAudioKey,p,{
      monitor:c.focus ? downlink : null, dedupKey:st.unit.id+round.impactAudioKey,
      gain:heavy ? .72 : bofors ? .4 : .23, powerTier:heavy || bofors ? 'medium' : 'small', shakeTier:round.explosionTier,
      maxDurationSec:heavy ? 2.16 : bofors ? 1.12 : .72, fadeOutSec:heavy ? .56 : .24, pitchJitter:heavy ? .052 : 0,
      maxDelayMs:420, duckDepth:heavy ? .14 : .027,
    });
  }
  if (!fx?._allocBlast) return;
  fx._addCrater(p,heavy ? 4.85 : bofors ? 2.1 : rotary ? .85 : 1.1,{tier:round.explosionTier});
  if (!fx._isInFrustum(p,heavy ? 36 : bofors ? 20 : 12)) return;
  const seed = 10*noise(p.x*.71 + p.z*.37 + (round.roundIndex ?? 0)*13.93);
  const heading = Math.atan2(round.vz,round.vx);
  // 机炮顺入射方向掀土，速射炮贴地扬尘，105 mm 的火团、压力波和烟柱分时展开。
  blast(fx,p,0,heavy ? 5.5 : bofors ? 3.1 : 1.94,heavy ? 13.8 : bofors ? 7.5 : 4.4,heavy ? .21 : .12,1.53,seed,heavy ? 2.8 : 1.38);
  blast(fx,p,3,1.4,heavy ? 19 : bofors ? 10 : 6.1,heavy ? .36 : .15,1.09,seed,.32);
  if (heavy) {
    blast(fx,p,5,2.8,22,.25,.48,seed+3,.27);
    blast(fx,p,4,3.6,36,1.01,1.05,seed+1,.21);
    shellPlume(fx,p,seed,heading);
  } else if (bofors) {
    blast(fx,p,4,2.2,16,.57,.82,seed+1,.16);
    boforsPlume(fx,p,seed,heading);
  } else cannonPlume(fx,p,seed,heading,rotary);
  if (fx.lodTier === 'far') return;
  const mid = fx.lodTier === 'mid';
  const n = heavy ? 10 : bofors ? 6 : 4;
  // 池满后本发不再扫描空位，独立的火花池仍照常出光。
  let hasRoom = true;
  for (let i = 0; i < n; i++) {
    const a = heading + (heavy || bofors ? i*2.4 : (i-1.5)*.68) + Math.sin(seed+i)*.37;
    const x = Math.cos(a), z = Math.sin(a), h = .5+.5*Math.cos(seed+i*5);
    const v = (heavy ? 27 : 15)*(1+h*.54);
    spark(fx,p,seed+i,x*v,5+h*(heavy ? 17 : 8),z*v,heavy);
    if (!hasRoom || i%2 === 0 || (mid && i%4 !== 1)) continue;
    const dirt = fx._allocFreeSmokeOnly();
    if (!dirt) { hasRoom = false; continue; }
    puff(dirt,p,1,seed+i,x*v*.47,6+h*(heavy ? 18 : 6),z*v*.47,
      heavy ? 1.15 : .61,heavy ? .72+h*.38 : .46,heavy ? .63 : .36,.05);
    if (heavy) {
      const jet = fx._allocFreeSmokeOnly();
      if (!jet) { hasRoom = false; continue; }
      puff(jet,p,2,seed+.38+i,x*v*.53,18+h*19,z*v*.53,1.18+h*.53,2.1,6+h*3,.72);
      jet.x += x*1.4; jet.y += .8; jet.z += z*1.4;
      jet.gravity = 9.5; jet.burstDrag = 4.7; jet.rotSpeed *= .48;
    }
  }
}
