// F 六角编号、G 图纸引注、02 顶部双箭头。实战和规范台共用同一套尺寸、排版与绘制。
import { createSilhouetteSvg } from '../图标与标绘.mjs';

const widthCache = new Map();
let probe;
const iconPaths = {
  height: 'M1 7L6 2L11 7V9L6 4L1 9Z',
  fuel: 'M1 1H8V10H9V11H0V10H1ZM2.5 2.5V5H6.5V2.5ZM8 4H9V8Q9 9 10 9T11 8V3L9 1L8.4 1.7L10 3.5V7.5H9.7V4Z',
  danger: 'M6 .25L12 11H0ZM5.25 4H6.75L6.5 7.35H5.5ZM5.25 8.2H6.75V9.7H5.25Z',
  route: 'M1 1L6 6L1 11H4L9 6L4 1ZM7 1L12 6L7 11H6L10 6L6 1Z',
};
function span(cls, text = '') {
  const el = document.createElement('span');
  el.className = cls;
  el.textContent = text;
  return el;
}
function chip(item) {
  const el = span('vm-chip ' + item.kind, item.text);
  if (item.icon && iconPaths[item.icon]) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const path = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 12 12');
    path.setAttribute('d', iconPaths[item.icon]);
    svg.append(path);
    el.prepend(svg);
  }
  return el;
}

// 隔离测量，仅在出现新字串时读布局。字体就绪后清掉回退字体的宽度。
function widthOf(cls, text) {
  const key = cls + '|' + text;
  if (widthCache.has(key)) return widthCache.get(key);
  if (!probe) {
    probe = span('vehicle-mark vm-probe');
    document.body.append(probe);
    document.fonts?.addEventListener('loadingdone', () => widthCache.clear());
  }
  probe.className = 'vehicle-mark vm-probe ' + cls;
  probe.textContent = text;
  const width = Math.ceil(probe.getBoundingClientRect().width);
  if (widthCache.size >= 768) widthCache.clear();
  widthCache.set(key, width);
  return width;
}

const rank = { danger: 0, warn: 1, task: 2, info: 3 };
const gap = 4;
function counter(list, n) {
  const urgent = rank[list[n]?.kind] <= 1;
  return { text: '+' + (list.length - n), kind: 'more' + (urgent ? ' urgent' : ''), icon: urgent && n === 0 ? 'danger' : '' };
}
function sizeOf(item, rail = false) {
  const boxed = rail || !['task', 'info'].includes(item.kind);
  return widthOf('vm-readout', item.text) + (item.icon ? 12 : 0) + (boxed ? 6 : 0);
}

// 一次只放入完整的状态项。前排、附行和折叠计数共用实测宽度预算。
export function planVehicleMark(name, states, budget, twoRows = true, compact = false) {
  const list = [...states].sort((a,b) => rank[a.kind] - rank[b.kind]);
  const urgent = rank[list[0]?.kind] <= 1 ? list[0].kind : '';
  const full = [name, ...list.map(s => s.label || s.text)].join(' · ');
  if (compact) return { w: urgent ? 28 : 20, h: 21, compact, urgent, full, hidden: list.length };
  const badge = 15, inset = 3;
  if (!budget) {
    const head = list.length ? [counter(list, 0)] : [];
    const w = badge + inset + (head.length ? gap + sizeOf(head[0]) : 0);
    return { w, h:17, name, titleW:0, head, tail:[], full, hidden:list.length };
  }
  const first = list[0];
  let reserve = first ? sizeOf(first) + gap : 0;
  if (!twoRows && list.length > 1) reserve += sizeOf(counter(list, 1)) + gap;
  const maxName = budget - badge - gap - inset;
  if (first && reserve > maxName - (urgent ? 16 : 30)) reserve = sizeOf(counter(list, 0)) + gap;
  const titleW = Math.min(widthOf('vm-title', name), Math.max(16, maxName - reserve));
  const head = [], tail = [];
  let used = 0, headWidth = badge + gap + titleW + inset, tailWidth = 0;
  while (used < list.length) {
    const w = sizeOf(list[used]) + gap;
    if (headWidth + w > budget) break;
    head.push(list[used++]);
    headWidth += w;
  }
  if (twoRows && used < list.length) {
    while (used < list.length) {
      const w = sizeOf(list[used], true) + (tail.length ? 1 : 0);
      if (tailWidth + w > budget) break;
      tail.push(list[used++]);
      tailWidth += w;
    }
    while (tail.length && used < list.length && tailWidth + 1 + sizeOf(counter(list, used), true) > budget) {
      tailWidth -= sizeOf(tail.pop(), true) + (tail.length ? 1 : 0);
      used--;
    }
  }
  if (used < list.length) {
    if (tail.length) {
      const more = counter(list, used);
      tail.push(more);
      tailWidth += sizeOf(more, true) + 1;
    } else {
      while (head.length && headWidth + gap + sizeOf(counter(list, used)) > budget) {
        headWidth -= sizeOf(head.pop()) + gap;
        used--;
      }
      const more = counter(list, used);
      head.push(more);
      headWidth += gap + sizeOf(more);
    }
  }
  return { w: Math.max(headWidth,tailWidth), h: tail.length ? 35 : 17, name, titleW, head, tail, full, hidden: list.length - used };
}

export function createVehicleMark(id, channel, iconKind) {
  const el = document.createElement('div');
  el.className = 'ground-mark vehicle-mark kind-' + iconKind;
  el.dataset.unitId = id;
  el.dataset.channel = channel;
  el.style.display = 'none';
  el._markIcon = iconKind;
  return el;
}

export function updateVehicleMark(el, plan, slot, { selected = false, hovered = false, left = false, muted = false } = {}) {
  const { w, h, full, hidden, compact, urgent, head, tail, titleW } = plan;
  const key = compact ? [slot, full, urgent].join('|') :
    [slot, full, w, h, hidden, titleW, head.length, ...[...head, ...tail].map(s => s.kind + s.icon + s.text)].join('|');
  el.classList.toggle('is-selected',selected);
  el.classList.toggle('is-hovered',hovered);
  el.classList.toggle('is-layer-muted',muted);
  el.classList.toggle('vm-left',left);
  el.classList.toggle('vm-pinned', Boolean(el._pin && hovered && !selected && !compact));
  if (el._markKey === key) return;
  const reuseHex = compact && el.classList.contains('vm-hex') && el._hexKey === slot + ':' + urgent;
  el._markKey = key;
  el.classList.toggle('vm-hex', !!compact);
  el.dataset.folded = String(hidden);
  el.title = hidden && !compact ? full + ' · 点击 +N 查看详情' : full;
  el.setAttribute('aria-label', (slot ? slot + ' 号 · ' : '') + full);
  if (reuseHex) return;
  el._hexKey = slot + ':' + urgent;
  const number = span('vm-number', slot || '');
  // 超出实际快捷槽的单位使用同源兵种剪影，避免显示不可用的数字键。
  if (!slot) number.append(createSilhouetteSvg(el._markIcon, { size: 13 }));
  const line = span('vm-line');
  line.append(number);
  el.replaceChildren(line);
  if (compact) {
    if (urgent) line.append(span('vm-alert ' + urgent,'!'));
    return;
  }
  const title = span('vm-title',plan.name);
  title.style.width = titleW + 'px';
  if (titleW) line.append(title);
  line.append(...head.map(chip));
  if (tail.length) {
    const row = span('vm-tail');
    row.append(...tail.map(chip));
    el.append(row);
  }
  const more = el.querySelector('.vm-chip.more');
  if (more) more.title = '查看全部状态 · ' + full;
}

function free(box, obstacles, gap, except) {
  for (const o of obstacles) {
    if (o !== except && box.l < o.r + gap && box.r + gap > o.l &&
        box.t < o.b + gap && box.b + gap > o.t) return false;
  }
  return true;
}

// 引注沿模型边缘换侧，线段也占位。只在原落点被挤占后才反向。
export function placeVehicleMark(rect, plan, obstacles, width, height, options = {}) {
  const { w, h, compact } = plan;
  const { locked = false, preferLeft = false, pin = null, arrow = locked } = options;
  const cx = (rect.l + rect.r) / 2;
  const side = preferLeft ? -1 : 1;
  const boxAt = (x, y) => {
    const l = Math.round(x), t = Math.round(y);
    if (l < 4 || l + w > width - 4 || t < 4 || t + h > height - 5) return null;
    const box = { l, t, r: l + w, b: t + h };
    return free(box, obstacles, 4) ? box : null;
  };
  function connect(box, startX, startY, endX, endY, knee, left) {
    const stem = { l: Math.min(startX,endX), t: Math.min(startY,endY),
      r: Math.max(startX,endX), b: Math.max(startY,endY) };
    if (!free(stem, obstacles, 1, rect)) return null;
    const leader = { x: startX, y: startY, endX, endY, knee };
    const selectionBounds = locked && arrow ? selectionArrowBounds(rect) : null;
    return { rect, box, leader, stem, locked, left, plan,
      selectionBounds, selectionStyle: selectionBounds ? 'double-arrow' : 'leader' };
  }
  // 鼠标直接落到六角编号时，向可用的一侧展开，保住原来的点击点。
  if (pin) {
    for (const dir of [side, -side]) {
      const x = cx + pin.dx, y = rect.b + pin.dy;
      const box = boxAt(dir > 0 ? x : x + pin.w - w, y + (21 - h) / 2);
      if (!box) continue;
      const above = box.b < rect.t;
      const mark = connect(box, cx, above ? rect.t - 2 : rect.b + 2,
        x + 10, above ? box.b : box.t, null, dir < 0);
      if (mark) return mark;
    }
    if (!compact) return null;
  }
  if (!compact) {
    const offset = Math.min(14, Math.max(9, (rect.r - rect.l) * .2));
    for (const gap of [6,-12,16,-23,30,-40,48,-58]) {
      const y = Math.round(gap > 0 ? rect.b + gap : rect.t + gap - h);
      const startY = gap > 0 ? rect.b + 2 : rect.t - 2;
      const endY = y + 16.5;
      const run = Math.abs(endY - startY);
      for (const shift of [6,22,40]) {
        for (const dir of [side,-side]) {
          const startX = cx + dir * offset;
          const knee = startX + dir * run;
          const box = boxAt(knee + dir * shift - (dir < 0 ? w : 0), y);
          if (!box) continue;
          const mark = connect(box, startX, startY, dir < 0 ? box.r : box.l, endY, knee, dir < 0);
          if (mark) return mark;
        }
      }
    }
    // 上下空间被占用时从侧边引出，避开居中的光学刻线。
    for (const dir of [side,-side]) {
      for (const dy of [.75,.25,.92,.08]) {
        const x = dir > 0 ? rect.r + 3 : rect.l - 3, y = rect.t + (rect.b - rect.t) * dy;
        const box = boxAt(x + dir * 20 - (dir < 0 ? w : 0), y - 6);
        if (!box) continue;
        const mark = connect(box, x, y, dir > 0 ? box.l : box.r, box.t + 16.5, x + dir * 10, dir < 0);
        if (mark) return mark;
      }
    }
    // 在密集编队里沿轮廓横向寻找起点，避免另一辆车遮住唯一的引线出口。
    for (const above of [false,true]) {
      const startY = above ? rect.t-2 : rect.b+2;
      const y = Math.round(above ? rect.t-h-12 : rect.b+6);
      if (y < 4 || y+h > height-5) continue;
      for (const fraction of [.25,-.25,.43,-.43]) {
        const x = cx + (rect.r - rect.l) * fraction;
        for (const dir of [side,-side]) {
          const knee = x + dir*Math.abs(y+16.5-startY);
          const box = boxAt(knee + dir*6 - (dir < 0 ? w : 0), y);
          if (!box) continue;
          const mark = connect(box, x, startY, dir > 0 ? box.l : box.r, y+16.5, knee, dir < 0);
          if (mark) return mark;
        }
      }
    }
    return null;
  }
  // 高度虚线穿过正下方时，编号与起点一起偏到虚线旁。
  for (const gap of [10,-10,32,-32,55,-55]) {
    const above = gap < 0;
    const y = above ? rect.t + gap - h : rect.b + gap;
    for (const dx of [0,20,-20,36,-36,55,-55]) {
      const box = boxAt(cx + dx - w / 2, y);
      if (!box) continue;
      const startX = cx + Math.sign(dx) * Math.min(8, (rect.r - rect.l) / 3);
      const mark = connect(box, startX, above ? rect.t - 2 : rect.b + 2,
        box.l + w / 2, above ? box.b : box.t, null, false);
      if (mark) return mark;
    }
  }
  // 叠在一起的模型不允许无归属的长引线，最后尝试左右两侧。
  for (const dir of [side,-side]) {
    const x = dir > 0 ? rect.r : rect.l, y = (rect.t + rect.b) / 2;
    const box = boxAt(x + dir * 12 - (dir < 0 ? w : 0), y - h/2);
    if (box) {
      const mark = connect(box, x + dir * 3, y, dir > 0 ? box.l : box.r, y, null, dir < 0);
      if (mark) return mark;
    }
  }
  return null;
}

// 车体或旋翼投影重叠时，沿上下左右四条射线寻找相邻轮廓的出口。
// 只移动起点，不放宽文字、HUD 和引线的遮挡判断。刻线始终标记原车。
export function placeStackedMark(rect, plan, models, obstacles, width, height, locked, options = {}) {
  const cx = (rect.l+rect.r)/2, cy = (rect.t+rect.b)/2;
  const envelope = { ...rect };
  for (const model of models) {
    if (model === rect) continue;
    if (model.l < cx && model.r > cx && model.b >= rect.t-6 && model.t <= rect.b+6) {
      envelope.t = Math.min(envelope.t,model.t);
      envelope.b = Math.max(envelope.b,model.b);
    }
    if (model.t < cy && model.b > cy && model.r >= rect.l-6 && model.l <= rect.r+6) {
      envelope.l = Math.min(envelope.l,model.l);
      envelope.r = Math.max(envelope.r,model.r);
    }
  }
  if (envelope.l === rect.l && envelope.r === rect.r && envelope.t === rect.t && envelope.b === rect.b) return null;
  const mark = placeVehicleMark(envelope, plan, obstacles, width, height, {...options, locked});
  if (!mark) return null;
  mark.rect = rect;
  return mark;
}

function selectionArrowScale(rect) {
  const span = Math.min(rect.r - rect.l, rect.b - rect.t);
  return Math.min(1, Math.max(.62, span / 86));
}

function selectionArrowBounds(rect) {
  const scale = selectionArrowScale(rect);
  const cx = (rect.l + rect.r) / 2;
  const arrowY = rect.t - 5;
  return {
    l: cx - 15 * scale - 2,
    t: arrowY - 20 * scale - 2,
    r: cx + 15 * scale + 2,
    b: arrowY + scale + 2,
  };
}

// 坐标使用 HUD 的 CSS 像素。顶部双箭头、引线和末端色由调用方的同一套通道令牌决定。
export function drawVehicleMark(ctx, mark, ink, outline) {
  const { rect, leader, locked } = mark;
  ctx.save();
  if (mark.muted) ctx.globalAlpha *= .22;
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.beginPath();
  if (locked && mark.selectionStyle === 'double-arrow') {
    const scale = selectionArrowScale(rect);
    const cx = (rect.l + rect.r) / 2;
    const arrowY = rect.t - 5;
    ctx.save();
    ctx.translate(cx, arrowY);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.moveTo(-14, -20); ctx.lineTo(0, -15); ctx.lineTo(14, -20);
    ctx.lineTo(14, -14); ctx.lineTo(0, -7); ctx.lineTo(-14, -14); ctx.closePath();
    ctx.moveTo(-11, -10); ctx.lineTo(0, -5); ctx.lineTo(11, -10);
    ctx.lineTo(11, -6); ctx.lineTo(0, 1); ctx.lineTo(-11, -6); ctx.closePath();
    ctx.fillStyle = ink;
    ctx.strokeStyle = outline;
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -15); ctx.lineTo(13, -19); ctx.lineTo(13, -15); ctx.lineTo(0, -8);
    ctx.fillStyle = 'rgba(163, 103, 0, .62)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-12, -18); ctx.lineTo(0, -14); ctx.lineTo(12, -18);
    ctx.strokeStyle = '#ffffd1';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
  }
  if (leader) {
    ctx.moveTo(leader.x,leader.y);
    if (leader.knee != null) ctx.lineTo(leader.knee,leader.endY);
    ctx.lineTo(leader.endX,leader.endY);
  }
  for (const [color, width] of [[outline,locked ? 3.3 : 2.6],[ink,locked ? 1.4 : 1.15]]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }
  if (leader && locked) {
    for (const [color, radius] of [[outline,3.2],[ink,2.1]]) {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(leader.x,leader.y,radius,0,Math.PI*2);
      ctx.fill();
    }
  }
  ctx.restore();
}
