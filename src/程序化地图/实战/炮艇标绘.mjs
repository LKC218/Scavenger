import { sideWindow } from '../AC130J侧射.mjs';

const TAU = 2 * Math.PI;
const sensorNames = ['EO  光学', 'IR  白热', 'IR  黑热'];

export function createSight(host, sensor, action) {
  const root = document.createElement('div');
  root.id = 'gunship-sight';
  root.hidden = true;
  root.innerHTML = `<canvas aria-hidden="true"></canvas>
    <div class="gs-instruments gs-left">
      <span class="gs-block gs-id"></span><span class="gs-block gs-flight"></span>
    </div>
    <div class="gs-instruments gs-right">
      <span class="gs-block gs-zoom"></span>
      <button class="gs-key" data-act="mode"></button>
      <button class="gs-key" data-act="exit"><small>ESC</small> 战术地图</button>
    </div>
    <div class="gs-instruments gs-controls">
      <button class="gs-key" data-act="stop"><small>X</small> 停火</button>
      <button class="gs-key" data-act="center"><small>R</small> 回正</button>
    </div>
    <div class="gs-instruments gs-tip"></div>`;
  host.appendChild(root);
  root.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (btn) action(btn.dataset.act);
  });
  const elements = new Map();
  function find(selector) {
    if (!elements.has(selector)) elements.set(selector, root.querySelector(selector));
    return elements.get(selector);
  }
  let gauges = [], displayedSlug;
  function bindWeapons(st) {
    if (displayedSlug === st.spec.slug) return;
    displayedSlug = st.spec.slug;
    put(find('.gs-id'), st.spec.cnName.split(' ')[0] + '　/　左舷');
    for (const g of gauges) g.btn.remove();
    const stop = find('[data-act=stop]');
    gauges = st.weapons.map((w, i) => {
      const btn = document.createElement('button');
      btn.className = 'gs-key';
      btn.dataset.act = String(i);
      btn.title = w.name + (w.magazineSize ? ' · 弹匣余弹 / 总余弹' : ' · 总余弹');
      const key = document.createElement('small'), stock = document.createElement('b'), bar = document.createElement('i');
      key.textContent = String(i + 1);
      btn.append(key, w.modelLabel + ' ' + w.categoryLabel, stock, bar);
      stop.before(btn);
      return { btn, stock, bar, pressed:null, pct:-1 };
    });
  }
  const canvas = find('canvas'), ctx = canvas.getContext('2d');
  const colors = getComputedStyle(host);
  const token = name => colors.getPropertyValue('--ui-' + name).trim();
  const safe = token('state-safe'), warn = token('state-warn'), plane = token('ch-plane');
  const text = token('text-primary'), dark = token('bg-hud-glass-solid');
  const mono = token('font-mono');
  function put(el, str) { if (el.textContent !== str) el.textContent = str; }
  function stroke(a, b, tint, thickness = 1) {
    ctx.strokeStyle = tint; ctx.lineWidth = thickness;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
  }
  function ring(p, radius, tint, fill = false) {
    ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, TAU);
    ctx.lineWidth = 1.6; ctx.fillStyle = ctx.strokeStyle = tint;
    if (fill) ctx.fill(); else ctx.stroke();
  }
  function label(p, str, tint, width, height) {
    const size = ctx.measureText(str).width + 18;
    const x = Math.max(8, Math.min(width - size - 8, p.x - size / 2));
    const y = Math.max(12, Math.min(height - 36, p.y));
    ctx.fillStyle = dark; ctx.fillRect(x, y, size, 24);
    ctx.fillStyle = tint; ctx.fillText(str, x + 9, y + 16);
  }
  function instrumentScale(width, height, zoom) {
    const bearing = sensor.bearing();
    const x = width * 0.5, y = height * 0.061;
    const white = 'rgba(255,255,255,.9)';
    ctx.save();
    ctx.shadowBlur = 3; ctx.shadowColor = 'black'; ctx.shadowOffsetY = 1;
    ctx.fillStyle = white;
    ctx.textAlign = 'center';
    for (let n = -10; n <= 10; n++) {
      const deg = Math.round(bearing) + n;
      const xx = x + (deg - bearing) * 10;
      stroke({x:xx, y:y+4}, {x:xx,y:y+(deg % 5 ? 9 : 15)}, white);
      if (deg % 5 === 0) ctx.fillText(String((deg+360)%360).padStart(3,'0'), xx, y);
    }
    stroke({x,y:y+16},{x,y:y+24}, white, 2);
    const base = width * .045, step = height * .045;
    for (let i = -4; i <= 4; i++) {
      const a = height / 2 + i * step;
      const len = i % 2 ? 8 : 16;
      stroke({x:base,y:a},{x:base+len,y:a}, white);
      stroke({x:width-base,y:a},{x:width-base-len,y:a}, white);
    }
    const meters = zoom >= 3 ? 5 : 20;
    const px = meters * height * zoom / 138;
    const yy = height * .89;
    stroke({x:base,y:yy},{x:base+px,y:yy},white,2);
    for (const xx of [base,base+px]) stroke({x:xx,y:yy-6},{x:xx,y:yy+2},white,2);
    ctx.fillText(meters+' m',base+px/2,yy-9);
    ctx.restore();
  }
  // 选中后随视口更新底图尺寸。切换 HUD 可见性时不再同步读取布局。
  let width = host.clientWidth, height = host.clientHeight;
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width*dpr) || canvas.height !== Math.round(height*dpr)) {
      canvas.width = Math.round(width*dpr); canvas.height = Math.round(height*dpr);
    }
    return dpr;
  }
  resize();
  const sizeObserver = new ResizeObserver(([{contentRect}]) => {
    width = contentRect.width;
    height = contentRect.height;
    resize();
  });
  sizeObserver.observe(host);
  function draw(st, w, target, eo) {
    if (root.hidden) root.hidden = false;
    const dpr = resize();
    ctx.setTransform(dpr,0,0,dpr,0,0); ctx.clearRect(0,0,width,height);
    ctx.font = '600 12px ' + mono;
    const project = p => sensor.project(p, width, height, Boolean(eo));
    const c = st.side;
    const status = sideWindow(st, w, target, !eo);
    const following = status.ready && Math.hypot(target.x-c.aim.x,target.z-c.aim.z) > (c.hold ? 12 : .5);
    const tint = following ? plane : status.ready || status.label === '点射中' ? safe : warn;
    if (eo) {
      bindWeapons(st);
      put(find('.gs-flight'), '高度 ' + Math.round(st.unit.node.position.y) + ' m　燃油 ' + Math.round(st.fuelPct) + '%');
      put(find('.gs-zoom'), eo.zoom.toFixed(1) + ' ×');
      put(find('[data-act=mode]'), 'N　' + sensorNames[eo.mode]);
      put(find('.gs-tip'), document.body.dataset.inputMode === 'gamepad'
        ? '左摇杆瞄准　·　右摇杆变焦　·　肩键切炮　·　右扳机开火　·　左扳机追加'
        : '左键' + (w.magazineSize ? '单发 / 按住连射' : w.inputMode === 'side_hold' ? '点射 / 按住压制' : '单发') + '　·　Shift 追加　·　滚轮变焦　·　右键拖动视轴');
      st.weapons.forEach((weapon, i) => {
        const g = gauges[i], pressed = weapon === w;
        if (g.pressed !== pressed) {
          g.btn.setAttribute('aria-pressed', String(pressed));
          g.pressed = pressed;
        }
        put(g.stock, weapon.magazineSize ? weapon.magazineRemaining + '/' + weapon.ammo : String(weapon.ammo));
        const duration = weapon.magazineRemaining === 0 ? weapon.reloadSec
          : weapon.burstActive ? weapon.shotInterval : weapon.cooldownSec;
        const pct = weapon.ammo ? Math.round(100 * Math.max(0, 1 - weapon.cooldownRemaining / duration)) : 0;
        if (pct !== g.pct) { g.bar.style.width = pct + '%'; g.pct = pct; }
      });
      instrumentScale(width, height, eo.zoom);
    } else {
      let prev;
      for (const pt of status.arcs) {
        const next = project(pt);
        if (prev) stroke(prev, next, pt.open ? safe : 'rgba(255,255,255,.34)', pt.open ? 3.5 : 1);
        prev = next;
      }
      let waypoint = project(st.orbitCenter);
      c.transfers.forEach((item, idx) => {
        const end = project(item.center);
        ctx.setLineDash([4,5]); stroke(waypoint,end,plane,2); ctx.setLineDash([]);
        label(end, '转场 ' + (idx+1), plane,width,height); waypoint = end;
      });
    }
    for (const [index,q] of c.queue.entries()) {
      // 当前点射已有炮口实心点和状态标签，避免重复的队列标签盖住准星与弹着。
      if (index === 0 && q.started && q.weapon === w && (eo || Math.hypot(target.x-q.target.x,target.z-q.target.z)<.5)) continue;
      const pos = project(q.target);
      ring(pos, 7, plane);
      if (pos.x > 0 && pos.x < width && pos.y > 0 && pos.y < height)
        label({x:pos.x+32,y:pos.y-35}, (index+1)+' · '+q.weapon.modelLabel,plane,width,height);
    }
    const ret = project(target), actual = project(c.aim);
    ctx.shadowColor = 'black'; ctx.shadowBlur = 2;
    if (w.inputMode === 'side_point') {
      ctx.strokeStyle = tint; ctx.lineWidth = 1.4; ctx.setLineDash([6,4]); ctx.beginPath();
      for (let i=0; i<=48; i++) {
        const angle = TAU*i/48;
        const p = project({x:target.x+w.splashOuterM*Math.cos(angle), z:target.z+w.splashOuterM*Math.sin(angle)});
        if (i) ctx.lineTo(p.x,p.y); else ctx.moveTo(p.x,p.y);
      }
      ctx.stroke(); ctx.setLineDash([]);
    }
    if (following) {
      ctx.setLineDash([2,5]); stroke(actual,ret,plane); ctx.setLineDash([]);
    }
    if (c.impact && c.impactAge < (c.impact.heavy ? .66 : .25)) {
      const pt = project(c.impact);
      const progress = c.impactAge / (c.impact.heavy ? .66 : .25);
      const r = (c.impact.heavy ? 29 : 17) + 9*progress;
      ctx.globalAlpha = 1-progress;
      for (const h of [-1,1]) for (const v of [-1,1]) {
        const corner = {x:pt.x+h*r,y:pt.y+v*r};
        stroke(corner,{x:corner.x-h*7,y:corner.y},text,2);
        stroke(corner,{x:corner.x,y:corner.y-v*7},text,2);
      }
      ctx.globalAlpha = 1;
    }
    ring(ret, 13, tint);
    for (const sign of [-1,1]) {
      stroke({x:ret.x+sign*9, y:ret.y}, {x:ret.x+sign*26,y:ret.y},tint,1.5);
      stroke({x:ret.x,y:ret.y+sign*9}, {x:ret.x,y:ret.y+sign*26},tint,1.5);
    }
    ring(actual, 3.5, text, true);
    ctx.shadowBlur = 0;
    const stateText = following ? '炮口跟随' : c.shotAge < .12 && c.lastShot?.weaponId === w.id ? '已击发' : status.label;
    const str = stateText + (w.cooldownRemaining > 0 && !w.burstActive ? ' ' + w.cooldownRemaining.toFixed(1)+'s' : '');
    const waiting = c.queue.length - (c.queue[0]?.started ? 1 : 0);
    const pending = waiting ? '　队列 ' + waiting : c.hold ? '　压制' : '';
    const offset = w.inputMode === 'side_point' && eo ? 76 : 40;
    label({x:ret.x, y:eo && ret.y+offset > height*.81 ? ret.y-offset-24 : ret.y+offset}, w.modelLabel + '　' + str + pending, tint, width,height);
  }
  return { root, draw, dispose() { sizeObserver.disconnect(); root.remove(); } };
}
