import * as T from 'three';
import { applyStylized540pCanvas } from '../程序化地图/渲染基线.mjs';
import { Spring, runner, settle, glide } from '/ui/制图终端/kinetics.mjs';
import { installFieldTactile } from '/ui/制图终端/触感.mjs';
import { animate, p, watchFieldMotion } from '/ui/制图终端/适配.mjs';
import { fillIcons } from '/ui/制图终端/icons.mjs';
import { composition, createDiorama } from './大厅展件引擎.mjs';
import { buildAirbase, LANDMARK_PRESETS } from './机场沙盘.mjs';

const clamp = T.MathUtils.clamp;
const OVERVIEW_SPAN = 13000;

// 改编自 YHMX 3.0.1 architecture/ruler.js（MIT，许可见界面规范）。
// 拖动时只移动指针，松手才切换目标地貌。
function mountRuler(bar, sites, choose, still) {
  const track = bar.firstElementChild;
  const cursor = track.querySelector('span');
  const stops = sites.length - 1;
  const position = new Spring(0, 3.14, 0.54, 0.0004);
  let current = 0;
  let drag = null;
  let lastWheel = -Infinity;
  const label = i => sites[i].textContent.trim();
  function draw() {
    cursor.style.left = (position.value * 100) / stops + '%';
    cursor.style.rotate = 45 + clamp(position.velocity * 1.7, -19, 19) + 'deg';
  }
  const tick = runner(dt => {
    if (still()) position.snap();
    else position.step(dt);
    draw();
    return position.moving;
  });
  function to(value) {
    position.target = value;
    if (still()) {
      tick.stop();
      position.snap();
      draw();
    } else tick();
  }
  function slide(e) {
    if (!drag || drag.id !== e.pointerId) return;
    const t = clamp(((e.clientX - drag.left) / drag.width) * stops, 0, stops);
    to(t);
    drag.preview = Math.round(t);
    bar.dataset.preview = label(drag.preview);
    bar.style.setProperty('--target', (drag.preview * 100) / stops + '%');
  }
  bar.onpointerdown = e => {
    if (!e.isPrimary || e.button || drag) return;
    const { left, width } = track.getBoundingClientRect();
    drag = { id: e.pointerId, left, width };
    position.hz = 8;
    position.damping = 0.75;
    bar.setPointerCapture(e.pointerId);
    slide(e);
  };
  bar.onpointermove = slide;
  bar.onlostpointercapture = bar.onpointercancel = bar.onpointerup = e => {
    if (!drag || drag.id !== e.pointerId) return;
    const { preview } = drag;
    drag = null;
    position.hz = 3.14;
    position.damping = 0.54;
    delete bar.dataset.preview;
    if (e.type === 'pointerup' && current !== preview) choose(preview);
    to(current);
  };
  bar.onkeydown = e => {
    const next = {
      Home: 0,
      End: stops,
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current + 1,
      ArrowDown: current - 1,
    }[e.key];
    if (next === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (next >= 0 && next <= stops && next !== current) choose(next);
  };
  bar.addEventListener(
    'wheel',
    e => {
      if (e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const now = performance.now();
      const dir = Math.sign(Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX);
      if (!dir || now - lastWheel < 380) return;
      lastWheel = now;
      choose((current + dir + sites.length) % sites.length);
    },
    { passive: false },
  );
  return index => {
    current = index;
    to(index);
    bar.setAttribute('aria-valuenow', index + 1);
    bar.setAttribute('aria-valuetext', label(index));
  };
}

function makeOverviewStage() {
  const scene = new T.Scene();
  const cam = new T.OrthographicCamera(-1, 1, 1, -1, 1, 32000);
  const sun = new T.DirectionalLight(0xfff6e9, 2.8);
  sun.position.set(-0.55, 1, 0.24);
  scene.add(sun, new T.HemisphereLight(0xf2f7ff, 0xbac5d3, 2.1));
  return { scene, cam };
}

export function createAirHome(root) {
  const $ = selector => root.querySelector(selector);
  const canvas = $('#air-scene');
  const shutter = $('.air-shutter');
  const menu = $('#air-menu');
  const tools = $('#air-tools');
  const status = $('#air-status');
  const sites = [...root.querySelectorAll('[data-landmark]')];

  const mapYaw = new Spring(0, 3.1, 0.82);
  const overview = new Spring(0, 2.4, 0.94);

  let active = false;
  let paused = false;
  let clean = false;
  let map = false;
  let line = false;
  let cut = false;
  let blocked = false;
  let diorama;
  let overviewStage;
  let terrain;
  let dioramaReady = false;
  let grip;
  let mapFrame = 0;
  let mapLast = 0;
  let timer;
  let selected = 0; // 默认展示 01 空军基地中枢（ALS 进近灯桥、悬挑全景空管塔台与双联钢拱巨型机库）
  let rot = 0;
  let lift = 0;
  let scale = 1;
  let aspect = 1;
  let mapError = false;
  let contextLost = false;

  const still = () => paused || p.reduce;
  const visible = () => active && !document.hidden && !blocked;
  const syncRuler = mountRuler($('#air-ruler'), sites, i => { if (diorama) select(i); }, () => still() || !visible());
  syncRuler(selected);
  fillIcons(root);
  const resetButtons = installFieldTactile(
    root.querySelectorAll('#btn-deploy-main,.air-foot>button'),
    () => still() || !visible(),
  );

  function updateDioramaViewport() {
    if (!diorama || !canvas.clientWidth || !canvas.clientHeight) return;
    aspect = canvas.clientWidth / canvas.clientHeight;
    if (map) {
      applyStylized540pCanvas(diorama.renderer, 'full', canvas.clientWidth, canvas.clientHeight);
      requestOverview();
    } else {
      const comp = composition(selected, canvas.clientWidth, canvas.clientHeight, clean, cut);
      diorama.resize(canvas.clientWidth, canvas.clientHeight, 1, comp);
    }
  }

  function requestOverview() {
    if (!mapFrame && map && diorama && overviewStage && visible()) {
      mapFrame = requestAnimationFrame(drawOverview);
    }
  }

  function drawOverview(now) {
    mapFrame = 0;
    if (!visible() || !map || !diorama || !overviewStage) return;
    const dt = mapLast ? Math.min(0.08, (now - mapLast) / 1000) : 0;
    mapLast = now;
    const fixed = still();
    const angle = fixed ? mapYaw.snap() : mapYaw.step(dt);
    const k = fixed ? overview.snap() : overview.step(dt);

    const renderer = diorama.renderer;
    const { scene, cam } = overviewStage;
    const rotationFit = Math.abs(Math.sin(angle * k)) + Math.abs(Math.cos(angle * k));
    const span = (OVERVIEW_SPAN * rotationFit) / Math.min(1, aspect);
    const width = span * aspect;
    const pitch = 1.565;
    const centerX = terrain?.centerX ?? 0;
    const centerZ = terrain?.centerZ ?? 0;
    const distance = 12500;
    cam.position.set(
      centerX + Math.sin(angle) * Math.cos(pitch) * distance,
      Math.sin(pitch) * distance,
      centerZ + Math.cos(angle) * Math.cos(pitch) * distance,
    );
    cam.lookAt(centerX, 0, centerZ);
    cam.left = -width * 0.5;
    cam.right = width * 0.5;
    cam.top = span * 0.48;
    cam.bottom = -span * 0.52;
    cam.updateProjectionMatrix();
    if (terrain) {
      terrain.group.visible = true;
      terrain.overview.value = Math.max(0.01, k);
    }
    renderer.setRenderTarget(null);
    renderer.setClearColor(0, 0);
    renderer.clear();
    renderer.render(scene, cam);

    if (overview.moving || mapYaw.moving) requestOverview();
  }

  function showStatus() {
    status.textContent = contextLost
      ? '三维预览已中断，请刷新页面恢复'
      : mapError
        ? '战区高程暂不可用'
        : !dioramaReady
          ? '正在构建建筑地貌…'
          : !terrain
            ? '正在绘制战区高程…'
            : '';
    status.hidden = !status.textContent;
  }

  function updateOverviewLines() {
    terrain?.group.traverse(o => {
      if (o.isMesh) {
        for (const mat of [].concat(o.material)) mat.wireframe = line;
      }
    });
    if (map) requestOverview();
  }

  function reset() {
    rot = 0;
    lift = 0;
    scale = 1;
    mapYaw.target = 0;
    diorama?.rotate(0, 0);
    diorama?.dolly(1, 0, 0);
    if (map) requestOverview();
  }

  function pulse() {
    if (still()) return;
    animate($('.air-sun'), [{ opacity: 0.35, rotate: '-14deg' }, { opacity: 1, rotate: '0deg' }], 792, 0, settle);
  }

  function playShutter(dir) {
    if (still() || map || !dir) return;
    for (const el of [canvas, shutter]) el?.getAnimations().forEach(a => a.cancel());
    pulse();
    if (shutter) {
      animate(
        shutter,
        [
          { transform: `translateX(${-dir * 98}%) skewX(-13deg)`, opacity: 0 },
          { transform: `translateX(${-dir * 46}%) skewX(-13deg)`, opacity: 0.88, offset: 0.38 },
          { transform: `translateX(${dir * 76}%) skewX(-13deg)`, opacity: 0 },
        ],
        704,
        0,
        glide,
      );
    }
    animate(
      canvas,
      [
        {
          clipPath: dir > 0 ? 'polygon(0 0,0 0,0 100%,0 100%)' : 'polygon(100% 0,100% 0,100% 100%,100% 100%)',
          translate: `${dir * 10}% 0`,
        },
        { clipPath: 'polygon(0 0,100% 0,100% 100%,0 100%)', translate: '0% 0' },
      ],
      566,
      0,
      glide,
    );
  }

  function select(index, initial = false) {
    const prev = selected;
    const dir = initial ? 1 : Math.sign(index - prev) || 1;
    selected = index;
    syncRuler(index);
    const preset = LANDMARK_PRESETS[index];
    sites.forEach((el, i) => el.setAttribute('aria-pressed', String(i === index)));
    $('#air-index').textContent = preset.code;
    const subEl = $('#lobby-brand-sub');
    if (subEl) subEl.textContent = `TACTICAL AIRBASE // ${preset.subtitle}`;
    rot = 0;
    lift = 0;
    scale = 1;
    if (map) toggleMap();
    if (diorama) {
      updateDioramaViewport();
      diorama.setState({ reduced: still(), trace: line });
      diorama.show(index, dir, initial || still());
      if (!initial && index !== prev) playShutter(dir);
    }
    showStatus();
  }

  function boot() {
    overviewStage = makeOverviewStage();
    try {
      diorama = createDiorama(canvas, info => {
        if (info.frame && !dioramaReady) {
          dioramaReady = true;
          showStatus();
        }
        if (info.lost) {
          contextLost = true;
          showStatus();
        }
      });
    } catch (error) {
      status.textContent = '三维预览不可用，仍可使用上方导航和出击入口';
      console.warn('大厅画布不可用', error);
      return;
    }
    select(selected, true);
    diorama.activate(visible() && !map);
    buildAirbase(root)
      .then(result => {
        terrain = result;
        overviewStage.scene.add(terrain.group);
        updateOverviewLines();
        showStatus();
      })
      .catch(error => {
        mapError = true;
        showStatus();
        console.warn('机场地形加载失败', error);
      });
  }

  function clock() {
    const date = new Date();
    $('#air-clock').textContent = [date.getHours(), date.getMinutes()].map(v => String(v).padStart(2, '0')).join(':');
  }

  function sync() {
    if (still() || !visible()) resetButtons();
    root.classList.toggle('is-still', still() || !visible());
    clearInterval(timer);
    if (visible()) {
      clock();
      timer = setInterval(clock, 1000);
      mapLast = 0;
      if (diorama) {
        diorama.setState({ reduced: still(), trace: line });
        updateDioramaViewport();
        diorama.activate(!map);
        if (map) requestOverview();
      }
    } else {
      diorama?.activate(false);
      cancelAnimationFrame(mapFrame);
      mapFrame = 0;
      grip = null;
    }
  }

  function setMenu(open) {
    menu.hidden = !open;
    tools.setAttribute('aria-expanded', String(open));
  }

  function setClean(on) {
    clean = on;
    setMenu(false);
    root.classList.toggle('is-clean', on);
    $('#air-restore').hidden = !on;
    updateDioramaViewport();
    $(on ? '#air-restore' : '#air-hide').focus({ preventScroll: true });
  }

  function toggleMap() {
    if (!diorama) return;
    map = !map;
    overview.target = Number(map);
    if (!map) {
      cancelAnimationFrame(mapFrame);
      mapFrame = 0;
      overview.snap(0);
    }
    root.classList.toggle('is-map', map);
    $('#air-map').setAttribute('aria-pressed', String(map));
    $('#air-map span').textContent = map ? '返回景观' : '战区总览';
    reset();
    if (map) {
      diorama.activate(false);
      updateDioramaViewport();
      requestOverview();
    } else {
      updateDioramaViewport();
      diorama.activate(visible());
    }
  }

  $('#air-map').onclick = toggleMap;
  $('#air-hide').onclick = () => setClean(true);
  $('#air-restore').onclick = () => setClean(false);
  tools.onclick = () => setMenu(menu.hidden);
  $('#air-cut').onclick = () => {
    cut = !cut;
    $('#air-cut').setAttribute('aria-pressed', String(cut));
    if (map) toggleMap();
    if (diorama) {
      updateDioramaViewport();
      diorama.show(selected, 1, still());
    }
  };
  $('#air-line').onclick = () => {
    line = !line;
    $('#air-line').setAttribute('aria-pressed', String(line));
    diorama?.setState({ reduced: still(), trace: line });
    updateOverviewLines();
  };
  $('#air-pause').onclick = () => {
    paused = !paused;
    $('#air-pause').setAttribute('aria-pressed', String(paused));
    $('#air-pause').firstChild.textContent = paused ? '继续动效 ' : '暂停动效 ';
    sync();
  };
  $('#air-reset').onclick = reset;
  $('#lobby-dev-open').addEventListener('click', () => setMenu(false));
  sites.forEach((el, i) => { el.onclick = () => { if (diorama) select(i); }; });
  root.addEventListener('pointerdown', e => { if (!e.target.closest('#air-menu,#air-tools')) setMenu(false); });
  canvas.onpointerdown = e => {
    if (!e.isPrimary || e.button) return;
    canvas.setPointerCapture(e.pointerId);
    grip = { id: e.pointerId, x: e.clientX, y: e.clientY, a: map ? mapYaw.target : rot, t: lift };
  };
  canvas.onpointermove = e => {
    if (grip?.id !== e.pointerId) return;
    const dx = (e.clientX - grip.x) * 0.005;
    if (map) {
      mapYaw.target = grip.a + dx * 1.5;
      requestOverview();
    } else {
      rot = clamp(grip.a + dx, -0.52, 0.52);
      lift = clamp(grip.t + (e.clientY - grip.y) * 0.004, -0.1, 0.65);
      diorama?.rotate(rot, lift, true);
    }
  };
  canvas.onlostpointercapture = () => { grip = null; };
  canvas.onwheel = e => {
    if (e.ctrlKey || map) return;
    e.preventDefault();
    scale = clamp(scale * Math.exp(-0.001 * e.deltaY), 0.78, 1.65);
    diorama?.dolly(scale, 0, 0);
  };
  window.addEventListener('keydown', e => {
    if (
      !visible() ||
      window.__SCV_DEV_PANEL__?.isOpen() ||
      e.defaultPrevented ||
      e.isComposing ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.target.closest?.('input,textarea,[contenteditable=true]')
    ) return;
    const key = e.key.toLowerCase();
    if (e.repeat && ['c', 'l', 'p', 'x'].includes(key)) return;
    if (key === 'escape') {
      if (!menu.hidden) { setMenu(false); tools.focus(); }
      else if (clean) setClean(false);
      else if (map) toggleMap();
      else return;
    } else if (key === 'x') setClean(!clean);
    else if (key === 'r') reset();
    else if (key === 'c') $('#air-cut').click();
    else if (key === 'l') $('#air-line').click();
    else if (key === 'p') $('#air-pause').click();
    else if (key === 'arrowleft' || key === 'arrowright') {
      if (e.target.closest?.('#lobby-mode-strip,.air-head,#air-menu') || !diorama) return;
      const step = key === 'arrowleft' ? -1 : 1;
      select((selected + step + sites.length) % sites.length);
      if (e.target.closest?.('#air-sites button')) sites[selected].focus();
    } else return;
    e.preventDefault();
  });
  watchFieldMotion(sync);
  new ResizeObserver(updateDioramaViewport).observe(canvas);

  return {
    setCovered(next) {
      if (blocked !== next) {
        blocked = next;
        sync();
      }
    },
    activate(on) {
      active = on;
      if (on && !diorama) boot();
      if (!on) {
        setMenu(false);
        if (clean) setClean(false);
        if (map) toggleMap();
      }
      sync();
    },
    pulse,
    getState: () => {
      const m = diorama?.getMetrics?.() || { rendering: false, calls: 0, triangles: 0 };
      const preset = LANDMARK_PRESETS[selected];
      return {
        active: visible(),
        rendering: map ? Boolean(mapFrame) : m.rendering,
        ready: Boolean(terrain && dioramaReady),
        siteIndex: selected,
        slug: preset.slug,
        triangles: m.triangles,
        buildings: terrain?.count,
        samples: terrain?.samples,
        canvas: [canvas.width, canvas.height],
        overview: map,
        cut,
        line,
        paused,
        clean,
        yaw: map ? mapYaw.target : rot,
        zoom: scale,
        overviewSettled: map && !overview.moving && !mapYaw.moving,
        calls: m.calls,
      };
    },
  };
}

export function airHomeDevTab(airHome) {
  return {
    id: 'air-home',
    title: '机场大厅',
    routes: ['lobby'],
    lifecycle: 'persistent',
    order: 12,
    render() {
      const el = document.createElement('pre');
      const state = airHome.getState();
      el.textContent = [
        '机场大厅  /  V014 原创程序化地标展件',
        '',
        '展示地貌  ' + (state.slug || '加载中'),
        '剖切模式  ' + (state.cut ? '开启' : '关闭'),
        '绘制状态  ' + (state.rendering ? '连续绘制' : state.active ? '按需绘制' : '已暂停'),
        '画布  ' + state.canvas.join(' × '),
        '三角面  ' + (state.triangles || 0),
        '高程点  ' + (state.samples || 0),
        '全图建筑  ' + (state.buildings || 0),
        '绘制调用  ' + (state.calls || 0),
        '',
        '左右键切换机场与湖岸，C 剖切，R 复位',
        'L 线稿，P 暂停，X 隐藏界面',
      ].join('\n');
      return { el };
    },
  };
}
