import * as T from 'three';
import { applyStylized540pCanvas } from '../程序化地图/渲染基线.mjs';
import { Spring } from '/ui/制图终端/kinetics.mjs';
import { buildAirbaseScene } from './地标建模/场景-空军基地.mjs';
import { buildFurnaceScene } from './地标建模/场景-重工高炉.mjs';
import { buildLakesideScene } from './地标建模/场景-城区湖岸.mjs';

const clamp = T.MathUtils.clamp;

const SCENE_BUILDERS = [
  buildAirbaseScene,
  buildFurnaceScene,
  buildLakesideScene,
];

/**
 * 计算每座地标在不同画幅、沉浸模式（clean）与剖切模式（cut）下的非对称建筑摄影构图：
 * - 默认 16:9 / 21:9 桌面端采用「左空右重」移轴构图：左侧 0%-42% 留出干净纸白与水平引导轴，
 *   右侧 42%-100% 拔起高精度建筑巨构群并切入背景巨字与信号黄日轮；
 * - 启用 clean（X 隐藏界面）或 cut（C 剖切模式）时自动居中收放展示。
 */
export function composition(index, width, height, clean = false, cut = false) {
  const aspect = width / Math.max(1, height);
  const portrait = aspect < 1.1;
  const wide = aspect > 2.0;

  // 各站点的微调移轴系数（正 shiftX 把画面内容推向右侧；负 shiftY 把内容略往下移避开顶部导航栏）
  const baseShiftX = [0.165, 0.165, 0.16][index] ?? 0.165;
  const baseShiftY = [-0.045, -0.04, -0.035][index] ?? -0.04;

  let shiftX = portrait ? 0 : clean ? 0.015 : cut ? 0.14 : wide ? baseShiftX * 0.88 : baseShiftX;
  let shiftY = portrait ? 0.08 : cut ? -0.045 : baseShiftY;
  const fov = portrait ? 38 : wide ? 31 : 33;

  return {
    index,
    width,
    height,
    aspect,
    clean,
    cut,
    fov,
    shiftX,
    shiftY,
  };
}

/**
 * 作战大厅 100% 原创程序化地标展件引擎（V011）：
 * - 严格遵守 stylized-540p-v1 渲染基线（540p 垂直分辨率、pixelRatio = 1、ACESFilmic 1.05）；
 * - 仅在激活态运行 RAF，遮挡/切页/开转盘期间严格停帧（0 DrawCall 增量）；
 * - 支持三座基于 Airbase 9×9km 的原创展件切换、拖拽旋转、缩放、C 剖切、L 线稿与 P 暂停。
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
  renderer.localClippingEnabled = true;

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

  // 共享着色器与剖切平面控制（uCutPlane 用于在切口边缘绘出建筑制图级深墨+细黄断面边）
  const clipPlane = new T.Plane(new T.Vector3(0, 0, -1), 1000);
  const sharedUniforms = {
    uCutActive: { value: 0 },
    uCutPlane: { value: new T.Vector4(0, 0, -1, 1000) },
    uFadeRadius: { value: 44 },
    uFadeCenter: { value: new T.Vector2(0, 0) },
  };

  // 按需懒构建并缓存三座场景
  const builtScenes = new Array(SCENE_BUILDERS.length).fill(null);

  // 阻尼弹簧状态
  const yawSpring = new Spring(0, 3.2, 0.84, 0.0005);
  const liftSpring = new Spring(0, 3.2, 0.84, 0.0005);
  const zoomSpring = new Spring(1, 3.4, 0.86, 0.0005);
  const enterSpring = new Spring(0, 2.8, 0.88, 0.0005);

  let currentIndex = 0;
  let active = false;
  let reduced = false;
  let trace = false;
  let cutEnabled = false;
  let comp = composition(0, 960, 540, false, false);
  let rafId = 0;
  let lastTime = 0;
  let animTime = 0;
  let firstFrameSent = false;
  let disposed = false;
  let lastCalls = 0;
  let lastTriangles = 0;
  let canvasCssW = 960;
  let canvasCssH = 540;

  function ensureScene(idx) {
    if (!builtScenes[idx]) {
      const built = SCENE_BUILDERS[idx]({
        sharedUniforms,
        clipPlane,
        requestRender: () => {
          if (active && !disposed && builtScenes[currentIndex] === built) {
            applyWireframe(built);
            renderOnce(performance.now());
          }
        },
      });
      built.group.visible = false;
      stageRoot.add(built.group);
      builtScenes[idx] = built;
    }
    return builtScenes[idx];
  }

  function applyWireframe(entry) {
    if (!entry) return;
    entry.group.traverse(obj => {
      if (obj.isMesh && obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if ('wireframe' in m) m.wireframe = trace;
        }
      }
    });
  }

  function applyClipState(entry) {
    if (!entry) return;
    sharedUniforms.uCutActive.value = cutEnabled ? 1 : 0;
    if (cutEnabled && entry.cutPlane) {
      clipPlane.normal.copy(entry.cutPlane.normal).normalize();
      clipPlane.constant = entry.cutPlane.constant;
      sharedUniforms.uCutPlane.value.set(clipPlane.normal.x, clipPlane.normal.y, clipPlane.normal.z, clipPlane.constant);
      if (entry.cutIndicator) entry.cutIndicator.visible = true;
    } else {
      clipPlane.normal.set(0, 0, -1);
      clipPlane.constant = 1000;
      sharedUniforms.uCutPlane.value.set(0, 0, -1, 1000);
      if (entry.cutIndicator) entry.cutIndicator.visible = false;
    }
  }

  function applyCameraProjection(entry) {
    const spec = applyStylized540pCanvas(renderer, 'full', canvasCssW, canvasCssH);
    const w = spec.width;
    const h = spec.height;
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

    const cfg = cutEnabled && entry.cutCamera ? entry.cutCamera : entry.camera;
    const target = cfg.target;
    const baseAz = cfg.azimuth;
    const baseEl = cfg.elevation;
    const baseDist = cfg.distance;

    const az = baseAz + yaw + enter * 0.14;
    const el = clamp(baseEl + lift * 0.72, 0.11, 1.08);
    const dist = baseDist / clamp(zoom, 0.72, 1.75);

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
    const entry = ensureScene(currentIndex);
    const dt = lastTime ? Math.min(0.05, Math.max(0, (now - lastTime) / 1000)) : 0.016;
    lastTime = now;

    if (!reduced) {
      animTime += dt;
    }

    updateCameraTransform(entry, dt);
    if (entry.update) entry.update(animTime, dt, reduced);

    renderer.info.reset();
    let totalCalls = 0;
    let totalTris = 0;

    // 仅在 03 号等拥有实时水面反射的场景激活时渲染半分辨率镜面 RT（跳过非主建筑节点压低 DrawCall）
    if (entry.water) {
      entry.water.uniforms.uTime.value = animTime;
      entry.water.renderReflection(renderer, scene, camera, entry.hideInReflection || []);
      totalCalls += renderer.info.render.calls;
      totalTris += renderer.info.render.triangles;
      renderer.info.reset();
    }

    renderer.setRenderTarget(null);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, camera);
    totalCalls += renderer.info.render.calls;
    totalTris += renderer.info.render.triangles;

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
    rafId = requestAnimationFrame(loop);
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
    stopLoop();
    onEvent({ lost: true });
  };
  canvas.addEventListener('webglcontextlost', onContextLost, false);

  return {
    renderer,

    resize(w, h, _pr, nextComp) {
      canvasCssW = Math.max(1, w);
      canvasCssH = Math.max(1, h);
      if (nextComp) {
        comp = nextComp;
        cutEnabled = Boolean(nextComp.cut);
      }
      const entry = ensureScene(currentIndex);
      applyClipState(entry);
      applyCameraProjection(entry);
      if (active) renderOnce(performance.now());
    },

    show(index, dir = 1, snap = false) {
      const nextIdx = clamp(index | 0, 0, SCENE_BUILDERS.length - 1);
      for (let i = 0; i < builtScenes.length; i++) {
        if (builtScenes[i]) builtScenes[i].group.visible = false;
      }
      currentIndex = nextIdx;
      const entry = ensureScene(currentIndex);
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

      applyClipState(entry);
      applyWireframe(entry);
      applyCameraProjection(entry);
      if (active) {
        renderOnce(performance.now());
        startLoop();
      }
    },

    rotate(yaw, lift, _dragging = false) {
      yawSpring.target = yaw;
      liftSpring.target = lift;
      if (active && !rafId) startLoop();
      else if (active && reduced) renderOnce(performance.now());
    },

    dolly(scale) {
      zoomSpring.target = clamp(scale, 0.72, 1.75);
      if (active && !rafId) startLoop();
      else if (active && reduced) renderOnce(performance.now());
    },

    setState(opts = {}) {
      if (typeof opts.reduced === 'boolean') reduced = opts.reduced;
      if (typeof opts.trace === 'boolean') {
        trace = opts.trace;
        applyWireframe(builtScenes[currentIndex]);
      }
      if (active) renderOnce(performance.now());
    },

    activate(on) {
      active = Boolean(on);
      if (active) {
        ensureScene(currentIndex);
        startLoop();
      } else {
        stopLoop();
      }
    },

    getMetrics() {
      return {
        rendering: Boolean(active && rafId),
        calls: active ? lastCalls : 0,
        triangles: lastTriangles,
      };
    },

    dispose() {
      disposed = true;
      stopLoop();
      canvas.removeEventListener('webglcontextlost', onContextLost, false);
      for (const entry of builtScenes) {
        if (!entry) continue;
        entry.group.userData.disposed = true;
        entry.water?.dispose?.();
        entry.group.traverse(obj => {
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
