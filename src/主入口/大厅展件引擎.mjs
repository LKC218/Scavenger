import * as T from 'three';
import { applyStylized540pCanvas } from '../程序化地图/渲染基线.mjs';
import { Spring } from '/ui/制图终端/kinetics.mjs';
import { buildAirbaseScene } from './地标建模/场景-空军基地.mjs';
import { buildLakesideScene } from './地标建模/场景-城区湖岸.mjs';

const clamp = T.MathUtils.clamp;

const SCENES = [
  { build: buildAirbaseScene, shiftX: 0.165, shiftY: -0.045 },
  { build: buildLakesideScene, shiftX: 0.16, shiftY: -0.035 },
];

/**
 * 计算每座地标在不同画幅与沉浸模式（clean）下的非对称建筑摄影构图：
 * - 默认 16:9 / 21:9 桌面端采用「左空右重」移轴构图：左侧 0%-42% 留出干净纸白与水平引导轴，
 *   右侧 42%-100% 拔起高精度建筑巨构群并切入背景巨字与信号黄日轮；
 * - 启用 clean（X 隐藏界面）时自动居中收放展示。
 */
export function composition(index, width, height, clean = false) {
  const aspect = width / Math.max(1, height);
  const portrait = aspect < 1.1;
  const wide = aspect > 2.0;

  // 各站点的微调移轴系数（正 shiftX 把画面内容推向右侧；负 shiftY 把内容略往下移避开顶部导航栏）
  const { shiftX: baseShiftX, shiftY: baseShiftY } = SCENES[index] ?? SCENES[0];

  let shiftX = portrait ? 0 : clean ? 0.015 : wide ? baseShiftX * 0.88 : baseShiftX;
  const shiftY = portrait ? 0.08 : baseShiftY;
  let fov = portrait ? 38 : wide ? 31 : 33;

  // 左塔靠近标题。普通横屏在标题和球罩间留出纸白，较窄的窗口按水平视野取景。
  // 隐藏界面后仍用原居中机位，超宽屏沿用水平扩展。
  if (index === 0 && !clean && !portrait && !wide) {
    const margin = 1 - T.MathUtils.smoothstep(aspect, 1.74, 2);
    shiftX += 0.052 * margin;
    const halfFov = T.MathUtils.degToRad(16.5 + 0.85 * margin);
    const fit = Math.max(1, (16 / 9) / aspect);
    fov = Math.min(44, 2 * T.MathUtils.radToDeg(Math.atan(Math.tan(halfFov) * fit)));
  }

  return {
    index,
    width,
    height,
    aspect,
    clean,
    fov,
    shiftX,
    shiftY,
  };
}

/**
 * 作战大厅程序化地标展件引擎（V017）：
 * - 严格遵守 stylized-540p-v1 渲染基线（540p 垂直分辨率、pixelRatio = 1、ACESFilmic 1.05）；
 * - 仅在激活态运行 RAF，遮挡/切页/开转盘期间严格停帧（0 DrawCall 增量）；
 * - 支持机场与湖岸展件切换、拖拽旋转、缩放、P 暂停与 R 复位。
 */
export function createDiorama(canvas, onEvent = () => {}) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(33, 16 / 9, 0.5, 220);

  // 棚拍级建筑冷暖高反差光影（暖金斜阳 × 清冷深邃蓝灰暗面 × 冷银轮廓勾边）
  const sun = new T.DirectionalLight(0xfff1d8, 3.15);
  sun.position.set(-26, 32, 20);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 6;
  sun.shadow.camera.far = 96;
  sun.shadow.camera.left = -28;
  sun.shadow.camera.right = 28;
  sun.shadow.camera.top = 24;
  sun.shadow.camera.bottom = -24;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.032;
  sun.shadow.radius = 1.8;
  scene.add(sun, sun.target);

  const hemi = new T.HemisphereLight(0xdce9f8, 0x5d6d7e, 0.90);
  scene.add(hemi);

  const rim = new T.DirectionalLight(0xb8d4f2, 0.58);
  rim.position.set(28, 15, -24);
  scene.add(rim);

  const stageRoot = new T.Group();
  scene.add(stageRoot);

  // 共享着色器雾化边缘参数
  const sharedUniforms = {
    uFadeRadius: { value: 44 },
    uFadeCenter: { value: new T.Vector2(0, 0) },
  };

  // 按需构建并缓存各站场景
  const builtScenes = new Array(SCENES.length).fill(null);

  // 阻尼弹簧状态
  const yawSpring = new Spring(0, 3.2, 0.84, 0.0005);
  const liftSpring = new Spring(0, 3.2, 0.84, 0.0005);
  const zoomSpring = new Spring(1, 3.4, 0.86, 0.0005);
  const enterSpring = new Spring(0, 2.8, 0.88, 0.0005);

  let currentIndex = 0;
  let active = false;
  let reduced = false;
  let comp = composition(0, 960, 540, false);
  let rafId = 0;
  let lastTime = 0;
  let paused = false;
  let dragging = false;
  let focusPoint;
  const target = new T.Vector3();

  function canvasPoint(e) {
    const { left, top, width, height } = canvas.getBoundingClientRect();
    return [(e.clientX - left) / width, (e.clientY - top) / height, width, height];
  }
  let firstFrameSent = false;
  let disposed = false;
  let lastCalls = 0;
  let lastTriangles = 0;
  let foreground = null;
  let canvasCssW = 960;
  let canvasCssH = 540;

  function ensureScene(idx) {
    if (!builtScenes[idx]) {
      const built = SCENES[idx].build({
        sharedUniforms,
        requestRender: () => {
          if (active && !disposed && builtScenes[currentIndex] === built) {
            renderOnce(performance.now());
          }
        },
      });
      built.group.visible = false;
      built.time = 0;
      stageRoot.add(built.group);
      builtScenes[idx] = built;
    }
    return builtScenes[idx];
  }

  function applyCameraProjection(entry) {
    const spec = applyStylized540pCanvas(renderer, 'full', canvasCssW, canvasCssH);
    const w = spec.width;
    const h = spec.height;
    entry?.water?.resize(w, h);
    camera.fov = comp.fov;
    camera.aspect = w / h;
    // 使用透视移轴将主建筑稳妥推向右侧，同时保持垂直线条端正不歪斜
    // 注意 Three.js setViewOffset: offsetY > 0 画面上移，offsetY < 0 画面下移
    const ox = -comp.shiftX * w;
    const oy = comp.shiftY * h;
    if (Math.abs(ox) > 0.5 || Math.abs(oy) > 0.5) {
      camera.setViewOffset(w, h, ox, oy, w, h);
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
    if (entry?.sunPos) {
      sun.position.copy(entry.sunPos);
      sun.target.position.copy(entry.sunTarget || new T.Vector3(4, 0, 0));
      sun.target.updateMatrixWorld();
    }
    if (entry?.shadowSpan) {
      const s = entry.shadowSpan;
      sun.shadow.camera.left = -s;
      sun.shadow.camera.right = s;
      sun.shadow.camera.top = s * 0.85;
      sun.shadow.camera.bottom = -s * 0.85;
      sun.shadow.camera.updateProjectionMatrix();
    }
  }

  function updateCameraTransform(entry, dt) {
    const yaw = reduced ? yawSpring.snap() : yawSpring.step(dt);
    const lift = reduced ? liftSpring.snap() : liftSpring.step(dt);
    const zoom = reduced ? zoomSpring.snap() : zoomSpring.step(dt);
    const enter = reduced ? enterSpring.snap() : enterSpring.step(dt);

    const cfg = entry.camera;
    target.copy(cfg.target);
    if (focusPoint) {
      target.lerp(focusPoint, T.MathUtils.smoothstep(zoom, 1, 1.94));
      if (zoom <= 1 && zoomSpring.target <= 1) focusPoint = null;
    }
    const baseAz = cfg.azimuth;
    const baseEl = cfg.elevation;
    const baseDist = cfg.distance;

    const az = baseAz + yaw + enter * 0.14;
    const el = clamp(baseEl + lift * 0.72, 0.11, 1.08);
    const dist = baseDist / clamp(zoom, 0.72, focusPoint ? 2.85 : 1.75);

    const cosEl = Math.cos(el);
    camera.position.set(
      target.x + Math.sin(az) * cosEl * dist,
      target.y + Math.sin(el) * dist,
      target.z + Math.cos(az) * cosEl * dist,
    );
    camera.lookAt(target);
    camera.updateMatrixWorld();
  }

  function renderOnce(now) {
    if (disposed) return;
    // 净景检视复用大厅画布。静止时不重绘沙盘、反射或样机。
    if (foreground && comp.clean) {
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 0);
      foreground.prepare(comp, now);
      renderer.clear();
      const stats = foreground.render(comp);
      lastCalls = stats.calls;
      lastTriangles = stats.triangles;
      return;
    }
    const entry = ensureScene(currentIndex);
    const dt = lastTime ? Math.min(0.05, Math.max(0, (now - lastTime) / 1000)) : 0.016;
    lastTime = now;

    if (!reduced && !paused) entry.time += dt;

    updateCameraTransform(entry, dt);
    entry.update(entry.time, dt, reduced);
    entry.stories.update(entry.time, dt, camera, {
      still: reduced || paused, reduced, dragging, yaw: yawSpring.value, zoom: zoomSpring.value,
    });

    renderer.info.reset();
    let totalCalls = 0;
    let totalTris = 0;

    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    // 暂停时复用角色，播放时复用减淡层后方的沙盘。模拟、拾取和输入保持原有频率。
    foreground?.prepare(comp, now);
    if (foreground?.reuseBackdrop(now)) {
      renderer.clear();
    } else {
      if (entry.water) {
        entry.water.uniforms.uTime.value = entry.time;
        entry.water.renderReflection(renderer, scene, camera, entry.hideInReflection || []);
        totalCalls += renderer.info.render.calls;
        totalTris += renderer.info.render.triangles;
        renderer.info.reset();
      }
      renderer.clear();
      renderer.render(scene, camera);
      totalCalls += renderer.info.render.calls;
      totalTris += renderer.info.render.triangles;
      if (foreground?.playing) foreground.captureBackdrop(now);
    }
    if (foreground) {
      const stats = foreground.render(comp);
      totalCalls += stats.calls;
      totalTris += stats.triangles;
    }

    lastCalls = totalCalls;
    lastTriangles = totalTris;

    if (!firstFrameSent) {
      firstFrameSent = true;
      onEvent({ frame: 1 });
    }
  }

  function loop(now) {
    rafId = 0;
    if (!active || disposed) return;
    renderOnce(now);
    if (!foreground || !comp.clean || foreground.playing) rafId = requestAnimationFrame(loop);
  }

  function startLoop() {
    if (!active || disposed || rafId) return;
    lastTime = 0;
    rafId = requestAnimationFrame(loop);
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  const onContextLost = event => {
    event.preventDefault();
    active = false;
    stopLoop();
    onEvent({ lost: true });
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);

  return {
    renderer,
    setForeground(next) {
      foreground = next;
      lastTime = 0;
      startLoop();
    },
    requestFrame: startLoop,

    resize(w, h, _pr, nextComp) {
      canvasCssW = Math.max(1, w);
      canvasCssH = Math.max(1, h);
      if (nextComp) comp = nextComp;
      const entry = ensureScene(currentIndex);
      applyCameraProjection(entry);
      if (active) renderOnce(performance.now());
      if (active && (!foreground || !comp.clean || foreground.playing)) startLoop();
    },

    show(index, dir = 1, snap = false) {
      const nextIdx = clamp(index | 0, 0, SCENES.length - 1);
      for (let i = 0; i < builtScenes.length; i++) {
        if (builtScenes[i]) builtScenes[i].group.visible = false;
      }
      currentIndex = nextIdx;
      const entry = ensureScene(currentIndex);
      entry.stories.reset(entry.time);
      focusPoint = null;
      dragging = false;
      entry.group.visible = true;
      sharedUniforms.uFadeRadius.value = entry.fadeRadius ?? 44;
      sharedUniforms.uFadeCenter.value.set(entry.fadeCenter?.[0] ?? 0, entry.fadeCenter?.[1] ?? 0);

      yawSpring.target = 0;
      liftSpring.target = 0;
      zoomSpring.target = 1;
      if (snap || reduced) {
        yawSpring.snap(0);
        liftSpring.snap(0);
        zoomSpring.snap(1);
        enterSpring.snap(0);
      } else {
        enterSpring.snap(dir > 0 ? 1 : -1);
        enterSpring.target = 0;
      }

      applyCameraProjection(entry);
      if (active) {
        renderOnce(performance.now());
        startLoop();
      }
    },

    rotate(yaw, lift, moving = false) {
      dragging = moving;
      yawSpring.target = yaw;
      liftSpring.target = lift;
      if (active && !rafId) startLoop();
      else if (active && reduced) renderOnce(performance.now());
    },

    dolly(scale, e) {
      if (e && scale > 1 && zoomSpring.target <= 1) {
        // 固定滚轮起始位置，不追着翻滚或坠落的人偶晃动镜头。
        focusPoint = builtScenes[currentIndex]?.stories.focusAt(camera, canvasPoint(e));
      }
      zoomSpring.target = clamp(scale, 0.78, focusPoint ? 2.8 : 1.65);
      if (active && !rafId) startLoop();
      else if (active && reduced) renderOnce(performance.now());
      return zoomSpring.target;
    },

    setState(opts = {}) {
      if (typeof opts.reduced === 'boolean') reduced = opts.reduced;
      if (paused !== opts.paused || reduced) {
        paused = Boolean(opts.paused);
        builtScenes[currentIndex]?.stories.pause(paused && !reduced);
      }
      foreground?.motion(reduced || paused);
      if (active) renderOnce(performance.now());
    },

    point(e, tap = false) {
      if (!active || reduced || paused) return;
      builtScenes[currentIndex]?.stories.point(camera, e ? canvasPoint(e) : null, tap);
    },

    replay(i) {
      const entry = builtScenes[currentIndex];
      if (!entry?.stories.cues[i] || reduced || paused) return false;
      entry.time = entry.stories.cues[i][1];
      entry.stories.reset(entry.time);
      return true;
    },

    activate(on) {
      active = Boolean(on);
      if (active) {
        ensureScene(currentIndex);
        startLoop();
      } else {
        dragging = false;
        foreground?.suspend();
        stopLoop();
      }
    },

    getMetrics() {
      return {
        rendering: Boolean(active && rafId),
        calls: active ? lastCalls : 0,
        triangles: lastTriangles,
        theater: builtScenes[currentIndex]?.stories.stats(camera),
        cues: builtScenes[currentIndex]?.stories.cues.map(([name]) => name),
      };
    },

    dispose() {
      disposed = true;
      foreground?.dispose();
      foreground = null;
      stopLoop();
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      for (const entry of builtScenes) {
        if (!entry) continue;
        entry.group.userData.disposed = true;
        entry.water?.dispose?.();
        entry.group.traverse(obj => {
          if (obj.isInstancedMesh) obj.dispose();
          obj.geometry?.dispose?.();
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const m of mats) m.dispose?.();
          }
        });
      }
      renderer.dispose();
    },
  };
}
