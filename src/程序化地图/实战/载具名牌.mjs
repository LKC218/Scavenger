// 实战画面使用正交镜头。模型顶点、名牌和高度垂线共享当帧相机，标注使用 CSS 像素。
import * as THREE from 'three';
import { resolveZoomIconTier } from '../../界面规范/图标与标绘.mjs';
import { planVehicleMark, placeVehicleMark, placeStackedMark, updateVehicleMark } from '../../界面规范/制图终端/载具标注.mjs';
import { isUnitAllowedByChannel } from '../../交互系统/契约与仲裁.mjs';
import { VEHICLE_DAMAGE_TIERS } from '../尸群/攻防与尸体结算.mjs';

const flights = {
  orbit: '盘旋', approach: '进场', sprint: '高速直飞', transit: '切入', align: '对准',
  strafe: '扫射', rocket: '齐射', bomb: '投弹', missile: '导弹', egress: '脱离',
  rtb: '返航', damaged: '战损', crashing: '失控坠毁', crashed: '撞地损毁', crash: '坠毁',
};

export function vehicleMarkStates(u) {
  const items = [];
  const add = (kind, text, icon = '', label = '') => items.push({kind, text, icon, label});
  if (u.damageTier === VEHICLE_DAMAGE_TIERS.FIRE) add('danger', '起火', 'danger');
  else if (u.damageTier === VEHICLE_DAMAGE_TIERS.SMOKE) add('warn', '冒烟', 'danger');
  const fuel = u.fuelTelemetry;
  if (fuel?.isWinchester || ['winchester','rtb_winchester'].includes(fuel?.winchesterState)) {
    add('danger', '弹罄', 'danger');
  }
  if (Number.isFinite(fuel?.fuelPct)) {
    const pct = Math.round(fuel.fuelPct) + '%';
    if (['bingo','rtb_bingo'].includes(fuel.bingoState)) add('danger', 'BINGO ' + pct, 'fuel');
    else if (fuel.bingoState === 'low') add('warn', '低油 ' + pct, 'fuel');
    else add('info', pct, 'fuel', '油量 ' + pct);
  }
  const flight = u.flightAttitude?.flightState;
  if (flight) {
    const critical = ['crashing','crashed','crash'].includes(flight);
    add(critical ? 'danger' : 'task', flights[flight] || flight, critical ? 'danger' : '');
  } else if (u.commandStatus?.status === 'pending') {
    add('task','准备路径');
  } else if (u.waypoints.length > u.wpIndex) {
    const count = 1 + (u.queue?.length || 0);
    add('task', count > 1 ? '机动 ' + count + '段' : '机动', 'route');
  } else if (u.role === 'fixed_wing') add('task', '盘旋');
  if (u.role !== 'ground') {
    const alt = Math.round(u.node.position.y) + 'm';
    add('info', alt, 'height', '高度 ' + alt);
  }
  if (u.hp < u.maxHp && u.maxHp > 0) {
    const hp = Math.ceil(u.hp / u.maxHp * 100) + '%';
    add('info', 'HP ' + hp, '', '耐久 ' + hp);
  }
  return items;
}

// 只在模型首次可见或流式换模时读取局部包围盒。旋翼用整圈扫掠盘，不追逐桨尖。
const modelParts = new WeakMap();
function partsFor(rig) {
  if (modelParts.has(rig)) return modelParts.get(rig);
  const parts = [];
  const discs = new Set([rig.rotorBlurDisc, rig.tailBlurDisc, rig.rotorLeftBlurDisc, rig.rotorRightBlurDisc]);
  const pivots = new Set([rig.mainRotorPivot, rig.tailRotorPivot, rig.rotorLeftPivot, rig.rotorRightPivot]);
  function collect(node, rotor) {
    const disc = discs.has(node);
    rotor ||= pivots.has(node);
    if (node.isMesh && (disc || (!rotor && node.visible && !node.userData?.isStylizedOutline &&
        !node.material?.isShaderMaterial && !node.userData?.ownsGeoMat))) {
      const geo = node.geometry;
      if (!geo.boundingBox) geo.computeBoundingBox();
      const bounds = geo.boundingBox;
      if (bounds && !bounds.isEmpty()) {
        const center = bounds.getCenter(new THREE.Vector3());
        const half = bounds.getSize(new THREE.Vector3()).multiplyScalar(.5);
        parts.push({node, center, half, disc});
      }
    }
    for (const child of node.children) collect(child, rotor);
  }
  collect(rig.rigBodyGroup, false);
  modelParts.set(rig, parts);
  return parts;
}

const view = new THREE.Matrix4(), local = new THREE.Matrix4();
const center = new THREE.Vector3();
function projectBounds(u, width, height) {
  // 正交投影下盒体的半宽为三个半轴投影绝对值之和，圆盘用平方和开方。
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const part of partsFor(u.rig)) {
    const m = local.multiplyMatrices(view, part.node.matrixWorld).elements;
    center.copy(part.center).applyMatrix4(local);
    const { x, y, z } = part.half;
    const dx = part.disc ? Math.hypot(m[0]*x,m[4]*y,m[8]*z)
      : Math.abs(m[0]*x) + Math.abs(m[4]*y) + Math.abs(m[8]*z);
    const dy = part.disc ? Math.hypot(m[1]*x,m[5]*y,m[9]*z)
      : Math.abs(m[1]*x) + Math.abs(m[5]*y) + Math.abs(m[9]*z);
    l = Math.min(l, center.x - dx);
    r = Math.max(r, center.x + dx);
    t = Math.min(t, -center.y - dy);
    b = Math.max(b, -center.y + dy);
  }
  if (r < -1 || b < -1 || l > 1 || t > 1) return null;
  return {l:(1+l)*width/2-2, t:(1+t)*height/2-2, r:(1+r)*width/2+2, b:(1+b)*height/2+2};
}

function hide(u) {
  if (u.labelEl && u.labelEl.style.display !== 'none') u.labelEl.style.display = 'none';
  u.labelAnchorOffset = null;
}

// 只在 HUD 盒子变化时重读布局，画幅切换、兵牌展开与窄屏布局共用此缓存。
function observeHud(host) {
  const boxes = [];
  const panels = host.querySelectorAll('#top-bar,#hud-card-deck,#hud-inspector,.scv-radar-frame,.scv-fw-pill,#btn-deploy-trigger');
  const surface = host.querySelector('.scv-nameplate-host');
  const observer = new ResizeObserver(() => {
    const origin = surface.getBoundingClientRect();
    boxes.length = 0;
    for (const panel of panels) {
      const p = panel.getBoundingClientRect();
      if (!p.width || !p.height) continue;
      boxes.push({l:p.left-origin.left, t:p.top-origin.top, r:p.right-origin.left, b:p.bottom-origin.top});
    }
  });
  observer.observe(host);
  for (const el of panels) observer.observe(el);
  return { boxes, observer };
}

function tryLayout(item, obstacles, width, height, models) {
  const { u, rect, primary, selected, hovered } = item;
  const name = u.shortName || u.name;
  const states = vehicleMarkStates(u);
  const previous = u.labelAnchorOffset;
  const options = {locked: selected || hovered, arrow: primary || hovered,
    preferLeft: previous?.left, pin: !selected && u.labelEl._pin};
  const place = plan => placeVehicleMark(rect, plan, obstacles, width, height, options);
  const stacked = plan => placeStackedMark(rect, plan, models, obstacles, width, height, options.locked, options);
  if (options.locked) {
    const budget = Math.max(94, Math.round((54 + width * (models.length >= 6 ? .084 : .122)) * (primary ? 1 : .85)));
    for (const room of [budget, Math.min(112, budget)]) {
      const full = planVehicleMark(name, states, room, primary);
      let mark = place(full);
      if (!mark && primary) mark = stacked(full);
      if (!mark && full.tail.length) mark = place(planVehicleMark(name, states, room, false));
      if (mark) return mark;
      if (room <= 112) break;
    }
    if (selected && states.length) {
      const short = place(planVehicleMark(name, states, 0, false));
      if (short) return short;
    }
  }
  const hex = planVehicleMark(name, states, 0, false, true);
  return place(hex) || stacked(hex);
}

export function createVehicleMarks(combat) {
  const { camera, hostElement } = combat;
  const hud = observeHud(hostElement);
  const items = [];
  const models = [];
  function update(span, disabled, adapter) {
    const tier = resolveZoomIconTier(span);
    const hidden = disabled || combat._editorActive || combat.combatMode !== 'g01_vehicles' ||
      (tier !== 'none' && tier !== 'compact');
    const width = combat._hostW, height = combat._hostH;
    const obstacles = hud.boxes.slice();
    items.length = 0;
    models.length = 0;
    if (!hidden) view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    for (const u of combat.heroUnits) {
      if (hidden || u.evacuated || u.deployInbound?.locked || !u.labelEl || !u.node.visible || !u.rig) {
        hide(u);
        continue;
      }
      const p = u.node.position;
      center.copy(p).applyMatrix4(view);
      if (Math.abs(center.z) > 1.02 || Math.abs(center.x) > 2 || Math.abs(center.y) > 2) {
        hide(u);
        continue;
      }
      const rect = projectBounds(u, width, height);
      if (!rect) {
        hide(u);
        continue;
      }
      rect.id = u.id;
      obstacles.push(rect);
      models.push(rect);
      const primary = combat.selectedUnitId === u.id;
      const selected = primary || combat.selectedIds.has(u.id);
      const hovered = u.id === combat.hoveredUnitId;
      const air = u.role !== 'ground';
      if (tier === 'compact' && !selected && !hovered) {
        const {x,y} = adapter.projectWorld(p.x,p.y,p.z);
        obstacles.push({l:x-11,t:y-10,r:x+11,b:y+6});
        hide(u);
        continue;
      }
      let footBox;
      if (air) {
        const foot = adapter.projectWorld(p.x,adapter.queryGroundHeight(p.x,p.z),p.z);
        const body = adapter.projectWorld(p.x,p.y,p.z);
        obstacles.push({l:foot.x-2,t:body.y,r:foot.x+2,b:foot.y});
        if (u.role === 'helicopter') {
          const rx = Math.max(8, (u.ringRadius || 5.2) * foot.ppm);
          const axes = camera.matrixWorldInverse.elements;
          const ry = Math.max(6, rx * Math.hypot(axes[1], axes[9]));
          footBox = {l:foot.x-rx,t:foot.y-ry,r:foot.x+rx,b:foot.y+ry};
        }
      }
      const muted = !isUnitAllowedByChannel(u, combat.channelFilter);
      const priority = primary ? 6 : selected ? (air ? 5 : 4) : hovered ? 3 : muted ? 0 : 1;
      items.push({u, rect, primary, selected, hovered, muted, priority, footBox});
    }
    // 降落时或其他单位经过垂足时，收起会穿过模型的投影圈。
    for (const item of items) {
      const foot = item.footBox;
      if (!foot) continue;
      item.footOverlaps = models.some(o => foot.l < o.r && foot.r > o.l && foot.b > o.t && foot.t < o.b);
      if (!item.footOverlaps) obstacles.push(foot);
    }
    items.sort((a,b) => b.priority - a.priority);
    for (const item of items) {
      const {u, selected, hovered, muted} = item;
      const mark = tryLayout(item, obstacles, width, height, models);
      if (!mark) {
        hide(u);
        continue;
      }
      const { box, stem, left, plan } = mark;
      obstacles.push(box,stem);
      const el = u.labelEl;
      const old = u.labelAnchorOffset;
      u.labelAnchorOffset = mark;
      mark.muted = muted;
      mark.footOverlaps = item.footOverlaps;
      updateVehicleMark(el, plan, el.dataset.fieldSlot, {selected, hovered, left, muted});
      if (el.style.display === 'none') el.style.display = 'inline-flex';
      if (box.l !== old?.box.l || box.t !== old?.box.t) {
        el.style.transform = `translate3d(${box.l}px,${box.t}px,0)`;
      }
    }
  }
  function inspect({modelsOnly = false} = {}) {
    if (modelsOnly) return models.map(rect => ({...rect}));
    return combat.heroUnits.flatMap(u => {
      const mark = u.labelAnchorOffset;
      if (!mark) return [];
      const { rect, box, leader, plan } = mark;
      return [{id:u.id, rect:{...rect}, box:{...box}, leader:{...leader},
        selectionBounds: mark.selectionBounds ? {...mark.selectionBounds} : null,
        selectionStyle: mark.selectionStyle || 'leader', compact:!!plan.compact,
        full:plan.full, folded:plan.hidden, rows:plan.tail?.length ? 2 : 1}];
    });
  }
  return {update, inspect, dispose: () => hud.observer.disconnect()};
}
