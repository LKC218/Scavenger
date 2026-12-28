import { isGunshipSlug } from '../固定翼炮艇档案.mjs';
// 冷启动 PSO 预热、后台 2m 精高程与 5 段帷幕放行闸门（SCAV-119 拆解自 预览入口.html）
import * as THREE from 'three';
import {
  decodeSCVHHeightfield,
  loadSCVSSplatControl,
  syncPackedHeightTextureAsync,
} from '/src/程序化地图/程序化地形.mjs';
import { decodeSCVTTreeIndex } from '/src/程序化地图/立体植被与草丛.mjs';
import { decodeSCVBBuildingInstances } from '/src/程序化地图/自动物理派生.mjs';
import { enhanceBuildingMaterial } from '/src/程序化地图/地图编辑器.mjs';
import { playUiSfx } from '/ui/交互控件.mjs';
export function registerFullPrecisionModule(rt) {
  const {
    airAudio,
    b1Manifest,
    bootCurtainCtrl,
    buildingSystem,
    bypassBootCurtain,
    camera,
    combatSystem,
    composer,
    editor,
    fastColdStartOnly,
    fixedWingBase,
    foliageSystem,
    initialHordePopulation,
    isAirLabMode,
    macroTint,
    minimapEngine,
    motionCtrl,
    packedHeight,
    physicsEngine,
    rangeClient,
    renderer,
    scene,
    sharedTransitionUniforms,
    state,
    support,
    tStartBoot,
    tacticalLines3D,
    terrainArrayTex,
    terrainUniforms,
    vfxEngine,
  } = rt;
  const drawMinimap = (...args) => rt.fn.drawMinimap(...args);
  const getActiveHeroUnits = (...args) => rt.fn.getActiveHeroUnits(...args);
  const loadGltfViaClient = (...args) => rt.fn.loadGltfViaClient(...args);
  const releasePsoKeepAlive = (...args) => rt.fn.releasePsoKeepAlive(...args);
  const renderMainScene = (...args) => rt.fn.renderMainScene(...args);
  const renderPipWindow = (...args) => rt.fn.renderPipWindow(...args);
  const setAspectProfile = (...args) => rt.fn.setAspectProfile(...args);
  const setCameraView = (...args) => rt.fn.setCameraView(...args);
  const shouldUseComposer = (...args) => rt.fn.shouldUseComposer(...args);
  const updateHudText = (...args) => rt.fn.updateHudText(...args);

  function applyRoadClipMaterialPatch(m) {
    if (!m) return;
    m.polygonOffset = true;
    m.polygonOffsetFactor = -1;
    m.polygonOffsetUnits = -2;
    // 严格裁剪超出 9km 作战区边界的悬空道路
    m.onBeforeCompile = shader => {
      shader.vertexShader = 'varying vec3 vRoadClipWPos;\n' + shader.vertexShader;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvRoadClipWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
      shader.fragmentShader = 'varying vec3 vRoadClipWPos;\n' + shader.fragmentShader;
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <clipping_planes_fragment>',
        '#include <clipping_planes_fragment>\nif (vRoadClipWPos.x < -4425.0 || vRoadClipWPos.x > 4575.0 || vRoadClipWPos.z < -4150.0 || vRoadClipWPos.z > 4850.0) discard;'
      );
    };
    m.customProgramCacheKey = () => 'scavenger-road-clip-9km-v1';
  }

  // --- 第二阶段：流式升级至 2m 精确高度场（Worker 零拷贝解码）、1152x1152 Splatmap、34.3万棵树、9.3万栋建筑与完整道面 ---
  const yieldToMain = () => (
    typeof globalThis.scheduler?.yield === 'function'
      ? globalThis.scheduler.yield()
      : new Promise(r => setTimeout(r, 0))
  );

  async function decodeSCVHInWorkerSafe(hfBuf, packSize, shouldAbort) {
    if (typeof Worker !== 'function' || !(hfBuf instanceof ArrayBuffer) || hfBuf.byteLength === 0) {
      return { usedWorker: false, returnedBuffer: hfBuf };
    }
    let worker = null;
    try {
      worker = new Worker('/src/程序化地图/空间索引解码Worker.mjs', { type: 'module' });
      const readyOk = await new Promise((resolve) => {
        let settled = false;
        const finish = (ok) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          worker.removeEventListener('message', onReady);
          worker.removeEventListener('error', onErr);
          resolve(ok);
        };
        const onReady = (ev) => {
          if (ev.data?.type === 'ready') finish(true);
        };
        const onErr = () => finish(false);
        const timer = setTimeout(() => finish(false), 2500);
        worker.addEventListener('message', onReady);
        worker.addEventListener('error', onErr);
      });
      if (!readyOk || shouldAbort()) {
        worker.terminate();
        return { usedWorker: false, returnedBuffer: hfBuf };
      }

      const result = await new Promise((resolve) => {
        let settled = false;
        const finish = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          worker.removeEventListener('message', onMsg);
          worker.removeEventListener('error', onErr);
          resolve(val);
        };
        const onMsg = (ev) => {
          const d = ev.data;
          if (!d || d.id !== 1) return;
          if (d.type === 'decodeSCVH:ok') {
            finish({ usedWorker: true, hf: d.hf, packedRgba: d.packedRgba });
          } else if (d.type === 'decodeSCVH:err') {
            finish({ usedWorker: false, returnedBuffer: d.buffer || null, error: d.message });
          }
        };
        const onErr = (ev) => {
          finish({ usedWorker: false, returnedBuffer: null, error: String(ev?.message || 'Worker runtime error') });
        };
        const timer = setTimeout(() => finish({ usedWorker: false, returnedBuffer: null, error: 'Worker decode timeout' }), 20000);
        worker.addEventListener('message', onMsg);
        worker.addEventListener('error', onErr);
        // 仅在 ready 握手确认成功后移交独占 ArrayBuffer
        worker.postMessage({ type: 'decodeSCVH', id: 1, buffer: hfBuf, packSize }, [hfBuf]);
      });
      worker.terminate();
      return result;
    } catch (err) {
      if (worker) {
        try { worker.terminate(); } catch {}
      }
      return {
        usedWorker: false,
        returnedBuffer: (hfBuf instanceof ArrayBuffer && hfBuf.byteLength > 0) ? hfBuf : null,
        error: String(err?.message || err),
      };
    }
  }

  // Three.js 只在首次使用时读取链接日志、uniform 和属性位置。即使提前 compile，
  // 首次绘制仍可能在这些查询上等待驱动。只处理本批新增且已经就绪的程序。
  const pendingBindings = new Set();
  let idleJob = 0;
  const schedule = window.requestIdleCallback?.bind(window) ?? window.requestAnimationFrame.bind(window);
  function warmBindings() {
    idleJob = 0;
    if (rt.v.isUnloading || rt.v.resourcesDisposed) { pendingBindings.clear(); return; }
    const started = performance.now();
    for (const program of pendingBindings) {
      if (!renderer.info.programs?.includes(program)) pendingBindings.delete(program);
      else if (program.isReady?.()) {
        pendingBindings.delete(program);
        program.getUniforms?.();
      }
      if (performance.now() - started >= 1.5) break;
    }
    if (pendingBindings.size) idleJob = schedule(warmBindings);
  }
  rt.fn.prepareNewBindings = first => {
    const programs = renderer.info.programs;
    if (!programs || !Number.isInteger(first)) return;
    for (let i = first; i < programs.length; i++) {
      if (programs[i].isReady && programs[i].getUniforms) pendingBindings.add(programs[i]);
    }
    if (pendingBindings.size && !idleJob) idleJob = schedule(warmBindings);
  };

  let fullPrecisionPromise = null;
  let hordeBootPromise = null;
  let roadsAddedToScene = false;
  function ensureHordeAssetsBooted() {
    if (rt.v.isUnloading || rt.v.resourcesDisposed || !combatSystem?.bootHordeAssets) {
      return Promise.resolve(false);
    }
    if (!hordeBootPromise) {
      hordeBootPromise = Promise.resolve(combatSystem.bootHordeAssets()).then(result => {
        if (rt.v.isUnloading || rt.v.resourcesDisposed || !state.bootCurtainActive) return result;
        // 活跃地表区块是懒建的，普通场景遍历无法预热。只让材质留在对应图层。
        const material = combatSystem.bloodSeaLayer?.prepareSurfaceMaterial();
        if (!material) return result;
        const geometry = new THREE.PlaneGeometry(1,1);
        const previous = renderer.getRenderTarget();
        try {
          renderer.setRenderTarget(shouldUseComposer() ? composer.renderTarget1 : null);
          const first = renderer.info.programs?.length;
          renderer.compile(new THREE.Mesh(geometry,material),camera,scene);
          rt.fn.prepareNewBindings(first);
        } finally {
          renderer.setRenderTarget(previous);
          geometry.dispose();
        }
        return result;
      }).catch(err => {
        if (!rt.v.isUnloading && !rt.v.resourcesDisposed) console.warn('[horde] bootHordeAssets 异常:', err);
        return false;
      });
    }
    return hordeBootPromise;
  }
  async function runUpgradeToFullPrecision() {
    const shouldAbort = () => rt.v.isUnloading || rt.v.resourcesDisposed;
    if (state.fullPrecisionReady || shouldAbort()) {
      state.upgradeInProgress = false;
      rangeClient.setUpgradeInProgress(false);
      return;
    }
    state.upgradeInProgress = true;
    rangeClient.setUpgradeInProgress(true);
    const waitNextFrame = () => new Promise(r => requestAnimationFrame(() => r()));
    const materialShaderSig = (mat, geo = null, isInstanced = false) => {
      if (!mat) return '';
      const cKey = typeof mat.customProgramCacheKey === 'function' ? mat.customProgramCacheKey() : '';
      return [
        mat.type || '',
        cKey,
        isInstanced ? 'I' : 'M',
        mat.side ?? 0,
        mat.map ? 1 : 0,
        mat.normalMap ? 1 : 0,
        mat.roughnessMap ? 1 : 0,
        mat.metalnessMap ? 1 : 0,
        mat.aoMap ? 1 : 0,
        mat.emissiveMap ? 1 : 0,
        mat.alphaMap ? 1 : 0,
        mat.alphaTest > 0 ? 1 : 0,
        mat.transparent ? 1 : 0,
        mat.vertexColors ? 1 : 0,
        geo?.attributes?.normal ? 1 : 0,
        geo?.attributes?.tangent ? 1 : 0,
        geo?.attributes?.uv ? 1 : 0,
      ].join('|');
    };
    const initMaterialTexturesAsync = async (materials) => {
      if (typeof renderer.initTexture !== 'function') return;
      const seen = new Set();
      const list = [];
      for (const m of materials) {
        if (!m) continue;
        for (const tk of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          const tex = m[tk];
          if (tex && !seen.has(tex)) {
            seen.add(tex);
            list.push(tex);
          }
        }
      }
      for (let i = 0; i < list.length; i++) {
        if (shouldAbort()) return;
        renderer.initTexture(list[i]);
        if ((i & 1) === 1 || i === list.length - 1) {
          await waitNextFrame();
          if (shouldAbort()) return;
        }
      }
    };
    // 按实际主通道 RenderTarget (composer.renderTarget1) 预编译，确保 toneMapping/outputColorSpace 缓存键 100% 命中
    const compileObjectChunkAsync = async (obj) => {
      if (!obj || shouldAbort()) return false;
      const progBefore = renderer.info.programs ? renderer.info.programs.length : 0;
      const prevRt = renderer.getRenderTarget();
      const targetRt = shouldUseComposer() ? composer.renderTarget1 : null;
      let compilePromise = null;
      try {
        if (targetRt !== prevRt) renderer.setRenderTarget(targetRt);
        if (typeof renderer.compileAsync === 'function') {
          compilePromise = renderer.compileAsync(obj, camera, scene);
        } else {
          renderer.compile(obj, camera, scene);
        }
      } finally {
        if (renderer.getRenderTarget() !== prevRt) renderer.setRenderTarget(prevRt);
      }
      if (compilePromise) await compilePromise;
      const progAfter = renderer.info.programs ? renderer.info.programs.length : 0;
      const compiledNew = progAfter > progBefore;
      if (compiledNew && !shouldAbort()) {
        // 让 GPU 进程完成本次新着色器管线排空后再继续下一个，避免 D3D11 FXC 堆积触发主循环背压
        await waitNextFrame();
      }
      return compiledNew;
    };
    state.perfDiag.upgradeStartMs = Number(performance.now().toFixed(1));
    const stageTimings = {};
    const stageSpans = [];
    state.perfDiag.upgradeStageSpans = stageSpans;
    let stageT0 = performance.now();
    const markStage = (name) => {
      const now = performance.now();
      const dur = Number((now - stageT0).toFixed(1));
      stageTimings[name] = dur;
      stageSpans.push({
        name,
        startMs: Number(stageT0.toFixed(1)),
        endMs: Number(now.toFixed(1)),
        durMs: dur,
      });
      stageT0 = now;
    };

    try {
      // 阶段 1：SCVH 2m 高度场拉取 → Worker 独立线程解压+打包纹理+降采样 roleGridHalf → 零拷贝回填
      let hfBuf = await rangeClient.fetchBuffer('b1/heightfield/global-height-uint16.scvh', { cacheSlice: false });
      if (shouldAbort()) return;
      markStage('scvhFetchMs');

      const workerRes = await decodeSCVHInWorkerSafe(hfBuf, packedHeight.width, shouldAbort);
      hfBuf = null;
      if (shouldAbort()) return;

      if (workerRes.usedWorker && workerRes.hf && workerRes.packedRgba) {
        state.perfDiag.scvhUsedWorker = true;
        markStage('scvhWorkerDecodeMs');
        support.hf = workerRes.hf;
        // 零拷贝直接接管 Worker 回传的 20.26 MiB 纹理缓冲，立即释放首屏粗层旧缓冲降低堆峰值
        packedHeight.data = workerRes.packedRgba;
        packedHeight.texture.image.data = workerRes.packedRgba;
        packedHeight.texture.needsUpdate = true;
        markStage('packedHeightApplyMs');
      } else {
        state.perfDiag.scvhUsedWorker = false;
        let fallbackBuf = workerRes.returnedBuffer;
        if (!(fallbackBuf instanceof ArrayBuffer) || fallbackBuf.byteLength === 0) {
          fallbackBuf = await rangeClient.fetchBuffer('b1/heightfield/global-height-uint16.scvh', { cacheSlice: false });
          if (shouldAbort()) return;
        }
        const fullHf = await decodeSCVHHeightfield(fallbackBuf);
        fallbackBuf = null;
        markStage('scvhFallbackDecodeMs');
        await yieldToMain();
        if (shouldAbort()) return;

        support.hf = fullHf;
        await syncPackedHeightTextureAsync(packedHeight, fullHf, {
          yieldFn: yieldToMain,
          sliceRows: 256,
          shouldAbort,
        });
        if (shouldAbort()) return;
        support.compactForRuntime();
        markStage('packedHeightApplyMs');
      }
      bootCurtainCtrl.setStage('03/05', '正在加载地形细节…', 56);
      await yieldToMain();
      if (shouldAbort()) return;

      // 阶段 2：SCVS Splat 控制图直接接收 ArrayBuffer 解码（零 Blob 二次拷贝）
      let scvsBuf = await rangeClient.fetchBuffer('b1/splatmap/splat-control.scvs', { cacheSlice: false });
      if (shouldAbort()) return;
      const fullSplat = await loadSCVSSplatControl(scvsBuf);
      scvsBuf = null;
      if (rt.v.splatCtrl && rt.v.splatCtrl !== fullSplat) {
        rt.v.splatCtrl.indexTexture?.dispose?.();
        rt.v.splatCtrl.weightTexture?.dispose?.();
      }
      rt.v.splatCtrl = fullSplat;
      editor.splatCtrl = fullSplat;
      terrainUniforms.uSplatIndex.value = fullSplat.indexTexture;
      terrainUniforms.uSplatWeight.value = fullSplat.weightTexture;
      foliageSystem.updateGrassMask(fullSplat);
      terrainUniforms.uGrassMask.value = foliageSystem.grassMaskTex;
      markStage('scvsDecodeMountMs');
      await yieldToMain();
      if (shouldAbort()) return;

      // 阶段 3：逐包拉取并解码 SCVT 树索引与 SCVB 建筑索引，消费完立即置空释放
      let scvtBuf = await rangeClient.fetchBuffer('b2/instances/trees-spatial.scvt', { cacheSlice: false });
      if (shouldAbort()) return;
      const fullTreeIdx = await decodeSCVTTreeIndex(scvtBuf);
      scvtBuf = null;
      foliageSystem.treeIndex = fullTreeIdx;
      physicsEngine.treeIndex = fullTreeIdx;
      markStage('scvtFetchDecodeMs');
      await yieldToMain();
      if (shouldAbort()) return;

      let scvbBuf = await rangeClient.fetchBuffer('b3/instances/buildings-spatial.scvb', { cacheSlice: false });
      if (shouldAbort()) return;
      const fullBldgIdx = await decodeSCVBBuildingInstances(scvbBuf);
      scvbBuf = null;
      physicsEngine.buildingIndex = fullBldgIdx;
      buildingSystem.buildingIndex = fullBldgIdx;
      combatSystem.fogOfWar?.invalidateOcclusionCache?.();
      markStage('scvbFetchDecodeMs');
      bootCurtainCtrl.setStage('03/05', '正在加载建筑和远景…', 64);
      await yieldToMain();
      if (shouldAbort()) return;

      // 阶段 4：重建常驻远景建筑包络与 far-kit（内部自动 dispose 旧 macroMesh，避免泄漏）
      buildingSystem._buildMacroBuildingEnvelopeMesh();
      markStage('macroEnvelopeMs');
      await yieldToMain();
      if (shouldAbort()) return;
      await buildingSystem._buildMacroFarKitMeshes();
      buildingSystem.stats.macroBuildings = buildingSystem.macroCount || 0;
      buildingSystem.stats.macroFarKitInstances = buildingSystem.macroFarKitCount || 0;

      // 释放一次性启动与流式升级原始二进制切片缓存，降低 JS 堆内存驻留
      if (typeof rangeClient.clearSliceCache === 'function') {
        rangeClient.clearSliceCache();
      } else {
        rangeClient.sliceCache.clear();
      }
      rangeClient.coreBuffer = null;
      markStage('macroFarKitMs');
      await yieldToMain();
      if (shouldAbort()) return;

      // 阶段 5：独立拉取道面 GLB（不入 sliceCache），按 6ms 时间片让帧完成零法线修复；
      // 先保持脱离主场景直到 compileAsync 预编译完成，避免中间帧触发主线程同步着色器编译卡顿
      const roadsGlb = await loadGltfViaClient('b1/roads/道面与标线.glb', { cacheSlice: false });
      if (shouldAbort()) return;
      markStage('roadsFetchMs');
      await yieldToMain();
      if (shouldAbort()) return;

      const roadMeshes = [];
      roadsGlb.scene.traverse(o => {
        if (o.isMesh) roadMeshes.push(o);
      });
      let normSliceStart = performance.now();
      for (const o of roadMeshes) {
        if (shouldAbort()) return;
        // SCAV-13：修复 b1/roads/道面与标线.glb 中的零长度顶点法线，避免片元 normalize(0) 产出 NaN
        const nAttr = o.geometry?.attributes?.normal;
        if (nAttr) {
          let fixedZeroNormals = false;
          const totalVerts = nAttr.count;
          for (let i = 0; i < totalVerts; i++) {
            const nx = nAttr.getX(i);
            const ny = nAttr.getY(i);
            const nz = nAttr.getZ(i);
            if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz) || (nx * nx + ny * ny + nz * nz) < 1e-6) {
              nAttr.setXYZ(i, 0, 1, 0);
              fixedZeroNormals = true;
            }
            if ((i & 8191) === 8191 && (performance.now() - normSliceStart) >= 6) {
              await yieldToMain();
              if (shouldAbort()) return;
              normSliceStart = performance.now();
            }
          }
          if (fixedZeroNormals) nAttr.needsUpdate = true;
        }
        o.receiveShadow = true;
        o.position.y += 0.04;
        for (const m of [o.material].flat()) {
          applyRoadClipMaterialPatch(m);
        }
      }
      roadsGlb.scene.updateMatrixWorld(true);
      markStage('roadsFixNormalsMs');
      await yieldToMain();
      if (shouldAbort()) return;

      // 阶段 6：单遍分片烘焙清晰军图地貌 + 路网骨架 + 9.3 万静态建筑至 9KM / 3KM 双缓存
      await minimapEngine.bakeBaseLayerAsync(
        {
          macroTint,
          support,
          bounds: b1Manifest.bounds,
          roadsScene: roadsGlb.scene,
          splatCtrl: fullSplat,
        },
        { yieldFn: yieldToMain, budgetMs: 6, shouldAbort },
      );
      if (shouldAbort()) return;
      markStage('minimapBakeBaseMs');
      await yieldToMain();
      if (shouldAbort()) return;

      await minimapEngine.refreshBuildingsAsync(physicsEngine, {
        yieldFn: yieldToMain,
        budgetMs: 6,
        shouldAbort,
      });
      if (shouldAbort()) return;
      drawMinimap();
      markStage('minimapBuildingsMs');
      await yieldToMain();
      if (shouldAbort()) return;

      // 阶段 7：刷新已预编译的植被、分片预热近景建筑唯一着色器变体、刷新建筑/迷雾，并按变体编译与分帧显形道面
      foliageSystem.update(state.center, state.span, true);
      markStage('foliageUpdateMs');
      await waitNextFrame();
      if (shouldAbort()) return;

      // 逐个原型分片拉取解析近景建筑 GLB + 预上传贴图 + 按唯一着色器签名去重预编译（零改红线地图编辑器.mjs）
      const bldgRadius = Math.min(720, Math.max(260, state.span * 1.95));
      const { gridX, gridZ, minX, minZ, chunkM, cellOffsets, cellCounts, recordsView } = fullBldgIdx;
      const cxCenter = Math.floor((state.center.x - minX) / chunkM);
      const czCenter = Math.floor((state.center.z - minZ) / chunkM);
      const cellRadius = Math.min(6, Math.max(2, Math.ceil(bldgRadius / chunkM)));
      const protoSet = new Set();
      for (let dz = -cellRadius; dz <= cellRadius; dz++) {
        const cz = czCenter + dz;
        if (cz < 0 || cz >= gridZ) continue;
        for (let dx = -cellRadius; dx <= cellRadius; dx++) {
          const cx = cxCenter + dx;
          if (cx < 0 || cx >= gridX) continue;
          const cellIdx = cz * gridX + cx;
          const count = cellCounts[cellIdx];
          const start = cellOffsets[cellIdx];
          for (let k = 0; k < count; k++) {
            const off = (start + k) * 56;
            const protoIdx = recordsView.getUint16(off, true);
            if (protoSet.has(protoIdx)) continue;
            const meta = buildingSystem.protoMeta?.[protoIdx];
            if (!meta || !meta.enabled) continue;
            const tx = recordsView.getFloat32(off + 44, true);
            const tz = recordsView.getFloat32(off + 52, true);
            if (tx < -4425.0 || tx > 4575.0 || tz < -4150.0 || tz > 4850.0) continue;
            if (Math.hypot(tx - state.center.x, tz - state.center.z) <= bldgRadius) {
              protoSet.add(protoIdx);
            }
          }
        }
      }
      const prewarmProtos = Array.from(protoSet);
      const compiledBldgSigs = new Set();
      for (let i = 0; i < prewarmProtos.length; i++) {
        if (shouldAbort()) return;
        const pIdx = prewarmProtos[i];
        const subMeshes = await buildingSystem.ensurePrototypeLoaded(pIdx);
        if (shouldAbort()) return;
        if (subMeshes && subMeshes.length > 0) {
          await initMaterialTexturesAsync(subMeshes.map(sm => sm?.material));
          if (shouldAbort()) return;
          const metaP = buildingSystem.protoMeta?.[pIdx];
          const pbw = (metaP?.bounds_max?.[0] ?? 4) - (metaP?.bounds_min?.[0] ?? 0);
          const pbh = (metaP?.bounds_max?.[1] ?? 4) - (metaP?.bounds_min?.[1] ?? 0);
          const pbd = (metaP?.bounds_max?.[2] ?? 4) - (metaP?.bounds_min?.[2] ?? 0);
          const castSh = Math.max(pbw, pbd) >= 4.2 && pbh >= 2.2;
          for (const sm of subMeshes) {
            if (!sm?.geometry || !sm?.material || shouldAbort()) continue;
            const sig = materialShaderSig(sm.material, sm.geometry, true);
            if (compiledBldgSigs.has(sig)) continue;
            compiledBldgSigs.add(sig);
            const tmpIm = new THREE.InstancedMesh(sm.geometry, sm.material, 1);
            tmpIm.castShadow = castSh;
            tmpIm.receiveShadow = true;
            await compileObjectChunkAsync(tmpIm);
            tmpIm.dispose();
          }
        }
        await yieldToMain();
      }
      markStage('buildingPrewarmMs');
      bootCurtainCtrl.setStage('03/05', '正在装配近景建筑、跑道与道面标线…', 74);
      if (shouldAbort()) return;

      await buildingSystem.update(state.center, state.span, true);
      markStage('buildingUpdateMs');
      await waitNextFrame();
      if (shouldAbort()) return;

      combatSystem.fogOfWar?.update?.({
        units: combatSystem._getActiveFogUnits ? combatSystem._getActiveFogUnits() : combatSystem.heroUnits,
        nowSec: combatSystem._fogLastNowSec || 0,
        force: true,
      });
      markStage('fogUpdateMs');
      await yieldToMain();
      if (shouldAbort()) return;

      // 道面 52 网格 / 20 材质 / 18 贴图分片预上传、按唯一着色器签名去重编译，并每帧显形 2 个网格消除 VBO 突刺
      // SCAV-53：小地图已消费完毕，为道面静态顶点/索引挂载上传 GPU 后自动释放 CPU 侧数组回调
      const releaseRoadAttrOnUpload = function () {
        this.array = null;
      };
      for (const o of roadMeshes) {
        const g = o.geometry;
        if (!g) continue;
        if (!g.boundingBox) g.computeBoundingBox();
        if (!g.boundingSphere) g.computeBoundingSphere();
        const seenRoadTargets = new Set();
        for (const attr of Object.values(g.attributes || {})) {
          if (!attr || attr.isInstancedBufferAttribute) continue;
          const target = attr.isInterleavedBufferAttribute ? attr.data : attr;
          if (!target || seenRoadTargets.has(target)) continue;
          if (target.isInstancedInterleavedBuffer || target.isInstancedBufferAttribute) continue;
          if (target.usage === THREE.DynamicDrawUsage || !target.array) continue;
          if (typeof target.onUpload === 'function') {
            seenRoadTargets.add(target);
            target.onUpload(releaseRoadAttrOnUpload);
          }
        }
        if (g.index && g.index.array && typeof g.index.onUpload === 'function') {
          g.index.onUpload(releaseRoadAttrOnUpload);
        }
      }
      await initMaterialTexturesAsync(roadMeshes.flatMap(o => [o.material].flat()));
      if (shouldAbort()) return;
      const compiledRoadSigs = new Set();
      for (const o of roadMeshes) {
        if (shouldAbort()) return;
        const mats = [o.material].flat().filter(Boolean);
        const hasNewSig = mats.some(m => !compiledRoadSigs.has(materialShaderSig(m, o.geometry, false)));
        if (hasNewSig) {
          for (const m of mats) compiledRoadSigs.add(materialShaderSig(m, o.geometry, false));
          await compileObjectChunkAsync(o);
        }
      }
      if (shouldAbort()) return;
      if (!roadsAddedToScene) {
        for (const o of roadMeshes) o.visible = false;
        roadsAddedToScene = true;
        scene.add(roadsGlb.scene);
        roadsGlb.scene.updateMatrixWorld(true);
        const REVEAL_BATCH = 2;
        for (let i = 0; i < roadMeshes.length; i += REVEAL_BATCH) {
          if (shouldAbort()) return;
          const end = Math.min(roadMeshes.length, i + REVEAL_BATCH);
          for (let j = i; j < end; j++) roadMeshes[j].visible = true;
          await waitNextFrame();
        }
      }
      markStage('roadsCompileMountMs');
      bootCurtainCtrl.setStage('03/05', '正在加载地表…', 82);

      state.upgradeStageTimings = stageTimings;
      state.perfDiag.upgradeEndMs = Number(performance.now().toFixed(1));
      state.perfDiag.programsAtUpgradeEnd = renderer.info.programs ? renderer.info.programs.length : 0;
      if (Array.isArray(renderer.info.programs)) {
        state.perfDiag.postBootProgramKeys = renderer.info.programs
          .slice(state.perfDiag.programsAtBootEnd || 0)
          .map(p => ({ name: p.name, id: p.id, key: String(p.cacheKey || '').slice(0, 180) }));
      }
      // 真实建筑/道面已持有对应 WebGLProgram 引用，此时安全释放冷启动 PSO 占位材质（零着色器回收）
      releasePsoKeepAlive();

      // SCAV-53：全精度纹理已消费完毕，先通过 initTexture 确认同步上传 GPU，再分片安全释放静态纹理的 CPU 侧双份副本
      const releaseStaticTextureCpuData = async (tex) => {
        if (!tex || !tex.image || !tex.image.data) return;
        try {
          renderer.initTexture(tex);
          tex.image.data = null;
        } catch {}
        await yieldToMain();
      };
      await releaseStaticTextureCpuData(terrainArrayTex);
      if (shouldAbort()) return;
      if (macroTint) {
        await releaseStaticTextureCpuData(macroTint.texture);
        macroTint.data = null;
      }
      if (shouldAbort()) return;
      if (foliageSystem?.grassMaskTex) {
        await releaseStaticTextureCpuData(foliageSystem.grassMaskTex);
      }
      if (fullSplat) {
        fullSplat.grassData = null;
      }
      if (shouldAbort()) return;
      if (!state.editorMode) {
        if (packedHeight) {
          await releaseStaticTextureCpuData(packedHeight.texture);
          packedHeight.data = null;
        }
        if (shouldAbort()) return;
        if (fullSplat) {
          await releaseStaticTextureCpuData(fullSplat.indexTexture);
          await releaseStaticTextureCpuData(fullSplat.weightTexture);
          fullSplat.indexData = null;
          fullSplat.weightData = null;
        }
      }

      state.upgradeInProgress = false;
      state.fullPrecisionReady = true;
      bootCurtainCtrl.setStage('04/05', state.editorMode ? '正在同步编辑器地形与建筑层…' : '正在生成尸群…', 86);
      vfxEngine?.setPackedHeightTexture?.(rt.v.activePackedHeightRef, b1Manifest.bounds);
      vfxEngine?.realignCratersToTerrain?.();
      rt.v.airLabController?.realignAllToTerrain?.();
      updateHudText();

      // 全精度升级完成后登记空战音效（SCAV-56：常规 /play 仅轻登记 5 路核心轨，未解锁前零网络/内存占用）
      if (combatSystem.heroUnits.some(u => u.role === 'fixed_wing')) {
        setTimeout(() => {
          if (!rt.v.isUnloading && !rt.v.resourcesDisposed) {
            for (const u of combatSystem.heroUnits) {
              if (u.role === 'fixed_wing') airAudio.preloadFixedWingAudio(u.slug, { full: Boolean(isAirLabMode) }).catch(() => {});
            }
          }
        }, 120);
      }
      // [SCAV-34 horde mount] 全精度升级后装填 zombies-v1；帷幕激活期间直接单次触发供就绪闸门 await
      if (state.bootCurtainActive) {
        ensureHordeAssetsBooted();
      } else {
        setTimeout(() => {
          if (!rt.v.isUnloading && !rt.v.resourcesDisposed) ensureHordeAssetsBooted();
        }, 60);
      }
    } finally {
      state.upgradeInProgress = false;
      rangeClient.setUpgradeInProgress(false);
    }
  }

  function upgradeToFullPrecision() {
    if (state.fullPrecisionReady || rt.v.isUnloading || rt.v.resourcesDisposed) {
      return Promise.resolve();
    }
    if (!fullPrecisionPromise) {
      fullPrecisionPromise = runUpgradeToFullPrecision().catch(err => {
        fullPrecisionPromise = null;
        throw err;
      });
    }
    return fullPrecisionPromise;
  }

  rt.fn.upgradeToFullPrecision = upgradeToFullPrecision;

  return {
    async mountPrewarm() {

      if (!fastColdStartOnly) {
        state.upgradeInProgress = true;
        rangeClient.setUpgradeInProgress(true);
      }
      setAspectProfile(state.aspectKey);
      await setCameraView(isAirLabMode ? -10 : 0, isAirLabMode ? 36 : 85, isAirLabMode ? 280 : 135, 0);

      // 预编译冷启动已加载的 16 个树材质及全图静态 PSO 着色器变体（植被 / far-kit / 近景建筑 6 变体 / 道面 4 变体），
      // 按实际渲染目标 composer.renderTarget1 对齐缓存键，避免后台流式升级期触发 D3D11 FXC 主线程背压长任务
      {
        const prevRt = renderer.getRenderTarget();
        const targetRt = shouldUseComposer() ? composer.renderTarget1 : null;
        const foliageColdMeshes = [
          ...(foliageSystem.nearMeshes || []),
          ...(foliageSystem.midMeshes || []),
        ];
        const psoGeo = new THREE.BoxGeometry(1, 1, 1);
        const psoAncGeo = new THREE.BoxGeometry(1, 1, 1);
        psoAncGeo.setAttribute('aInstAnchor', new THREE.InstancedBufferAttribute(new Float32Array([0, 0]), 2));
        const psoTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
        psoTex.colorSpace = THREE.SRGBColorSpace;
        psoTex.needsUpdate = true;
        const psoMats = [];
        const psoObjs = [];
        try {
          if (targetRt !== prevRt) renderer.setRenderTarget(targetRt);
          for (const fm of foliageColdMeshes) {
            if (!fm) continue;
            const prevVis = fm.visible;
            const prevCnt = fm.count;
            fm.visible = true;
            fm.count = Math.max(1, prevCnt);
            renderer.compile(fm, camera, scene);
            fm.visible = prevVis;
            fm.count = prevCnt;
          }

          // far-kit、macroMesh（带 aInstAnchor + instanceColor）与近景建筑 6 种静态材质变体
          const bldgSpecs = [
            { fadeMode: 'far', isSmallProp: false, useAnchorAttr: true, useInstColor: true, hasMap: false, alphaTest: 0 },
            { fadeMode: 'far', isSmallProp: false, useAnchorAttr: false, useInstColor: false, hasMap: false, alphaTest: 0 },
            { fadeMode: 'near', isSmallProp: false, useAnchorAttr: false, useInstColor: false, hasMap: true, alphaTest: 0.5 },
            { fadeMode: 'near', isSmallProp: false, useAnchorAttr: false, useInstColor: false, hasMap: true, alphaTest: 0 },
            { fadeMode: 'near', isSmallProp: false, useAnchorAttr: false, useInstColor: false, hasMap: false, alphaTest: 0 },
            { fadeMode: 'near', isSmallProp: true, useAnchorAttr: false, useInstColor: false, hasMap: true, alphaTest: 0.5 },
            { fadeMode: 'near', isSmallProp: true, useAnchorAttr: false, useInstColor: false, hasMap: true, alphaTest: 0 },
            { fadeMode: 'near', isSmallProp: true, useAnchorAttr: false, useInstColor: false, hasMap: false, alphaTest: 0 },
          ];
          for (const sp of bldgSpecs) {
            const mat = new THREE.MeshStandardMaterial({
              map: sp.hasMap ? psoTex : null,
              alphaTest: sp.alphaTest,
              roughness: 0.9,
              metalness: 0.04,
            });
            enhanceBuildingMaterial(mat, sharedTransitionUniforms, sp.fadeMode, {
              isSmallProp: sp.isSmallProp,
              useAnchorAttr: sp.useAnchorAttr,
            });
            const im = new THREE.InstancedMesh(sp.useAnchorAttr ? psoAncGeo : psoGeo, mat, 1);
            if (sp.useInstColor) im.setColorAt(0, new THREE.Color(0.55, 0.54, 0.52));
            im.castShadow = !sp.isSmallProp && sp.fadeMode === 'near';
            im.receiveShadow = true;
            renderer.compile(im, camera, scene);
            psoMats.push(mat);
            psoObjs.push(im);
          }

          // 道面与标线静态变体（map×alphaTest × FrontSide/DoubleSide）
          const roadSpecs = [
            { hasMap: true, alphaTest: 0.5, side: THREE.FrontSide },
            { hasMap: true, alphaTest: 0.5, side: THREE.DoubleSide },
            { hasMap: true, alphaTest: 0, side: THREE.FrontSide },
            { hasMap: true, alphaTest: 0, side: THREE.DoubleSide },
            { hasMap: false, alphaTest: 0, side: THREE.FrontSide },
          ];
          for (const sp of roadSpecs) {
            const mat = new THREE.MeshStandardMaterial({
              map: sp.hasMap ? psoTex : null,
              alphaTest: sp.alphaTest,
              side: sp.side,
              roughness: 0.9,
              metalness: 0.0,
            });
            applyRoadClipMaterialPatch(mat);
            const rm = new THREE.Mesh(psoGeo, mat);
            rm.receiveShadow = true;
            renderer.compile(rm, camera, scene);
            psoMats.push(mat);
            psoObjs.push(rm);
          }

          // 预编译已出击编队（含可能位于首屏视锥外的固定翼 US_A10 机身/透明座舱/描边）与实例化阴影深度着色器，
          // 避免 A-10C 首次飞入视锥或近景建筑首次投射阴影时在升级期触发集中 FXC 编译长任务
          for (const u of combatSystem.heroUnits) {
            if (u?.node) renderer.compile(u.node, camera, scene);
          }
          // 首发弹道、爆闪、烟尘和弹坑共用正式场景的渲染目标与灯光，不生成测试弹。
          if (!state.editorMode && !rt.isHordeLabMode && (!isAirLabMode || isGunshipSlug(rt.airLabUnit))) {
            const first = renderer.info.programs?.length;
            const ground = vfxEngine.craterSystem?.groundCraterRoot;
            if (ground) renderer.compile(ground, camera, scene);
            // VfxOverlayPass 在独立无阴影通道绘制，阴影开关也参与程序缓存键。
            const shadows = renderer.shadowMap.enabled;
            try {
              renderer.shadowMap.enabled = false;
              if (targetRt) renderer.setRenderTarget(composer.renderTarget2);
              renderer.compile(vfxEngine.vfxRoot, camera, scene);
              rt.fn.prepareNewBindings(first);
            } finally {
              renderer.shadowMap.enabled = shadows;
              if (targetRt) renderer.setRenderTarget(targetRt);
            }
          }
          for (const fm of foliageColdMeshes) {
            if (!fm?.customDepthMaterial) continue;
            const dm = new THREE.InstancedMesh(psoGeo, fm.customDepthMaterial, 1);
            renderer.compile(dm, camera, scene);
            psoObjs.push(dm);
          }
          for (const alphaTest of [0, 0.5]) {
            for (const side of [THREE.FrontSide, THREE.DoubleSide]) {
              const dMat = new THREE.MeshDepthMaterial({
                depthPacking: THREE.RGBADepthPacking,
                map: alphaTest > 0 ? psoTex : null,
                alphaTest,
                side,
              });
              const dim = new THREE.InstancedMesh(psoGeo, dMat, 1);
              renderer.compile(dim, camera, scene);
              psoMats.push(dMat);
              psoObjs.push(dim);
            }
          }
        } finally {
          if (renderer.getRenderTarget() !== prevRt) renderer.setRenderTarget(prevRt);
          for (const obj of psoObjs) obj.dispose?.();
          psoGeo.dispose();
          psoAncGeo.dispose();
          // 关键：在全精度真实建筑与道面正式挂载接棒前保留这 13 个轻量 PSO 占位材质引用（<4KB），
          // 防止提前 mat.dispose() 触发 Three.js programCache.releaseProgram() 将预热着色器引用计数归零回收！
          rt.v.psoKeepAliveHandles = { mats: psoMats, tex: psoTex };
        }
      }

      // 冷启动 1ms 轻量预热一次固定翼喷口热浪/VFX/三维标绘状态，使首帧 renderMainScene 连同 HeatShimmerPass/VfxOverlayPass 一并完成编译落盘
      {
        vfxEngine.setFrameCamera(camera, state.span, state.center);
        for (const u of combatSystem.heroUnits) {
          if (u.role === 'fixed_wing' && u.fixedWingController === fixedWingBase) {
            fixedWingBase.step(u, 0.001, 0.001, {
              terrainSupport: support,
              vfxEngine,
              audioBridge: airAudio,
            });
          }
        }
        vfxEngine.update(0.001, 0.001);
        tacticalLines3D.updateFrame({
          dt: 0,
          camera,
          viewportHeight: state.internalHeight || 680,
          units: getActiveHeroUnits(),
          selectedIds: combatSystem.selectedIds,
          hoveredId: combatSystem.hoveredUnitId,
          interactionMode: rt.v.interaction?.arbiter?.getMode?.() || 'play',
          airStrikePreview: null,
          queryGroundHeight: (x, z) => support.heightAt(x, z),
        });
      }

      // 在冷启动唯一一次 renderMainScene() 期间临时挂载 1 个地下隐藏树实例与 1 个地下建筑深度占位实例，
      // 驱动 DirectionalLight 阴影通道一并预热 customDepthMaterial 与 InstancedMesh MeshDepthMaterial，
      // 彻底消除后台升级期植被/建筑首次投射阴影时的 70ms 深度着色器编译毛刺
      {
        const shadowDummyGeo = new THREE.BoxGeometry(0.1, 0.1, 0.1);
        const shadowDummyTex = rt.v.psoKeepAliveHandles?.tex || new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
        const shadowDummyMats = [
          new THREE.MeshStandardMaterial({ map: shadowDummyTex, alphaTest: 0.5, side: THREE.DoubleSide }),
          new THREE.MeshStandardMaterial({ map: shadowDummyTex, alphaTest: 0, side: THREE.DoubleSide }),
        ];
        const shadowDummyGroup = new THREE.Group();
        const hiddenMat4 = new THREE.Matrix4().makeTranslation(0, -999, 0);
        for (const sm of shadowDummyMats) {
          const im = new THREE.InstancedMesh(shadowDummyGeo, sm, 1);
          im.setMatrixAt(0, hiddenMat4);
          im.instanceMatrix.needsUpdate = true;
          im.castShadow = true;
          im.frustumCulled = false;
          shadowDummyGroup.add(im);
        }
        const fm0 = foliageSystem.nearMeshes?.[0] || null;
        const fm0PrevVis = fm0 ? fm0.visible : false;
        const fm0PrevCnt = fm0 ? fm0.count : 0;
        if (fm0) {
          fm0.setMatrixAt(0, hiddenMat4);
          fm0.instanceMatrix.needsUpdate = true;
          fm0.count = 1;
          fm0.visible = true;
        }
        scene.add(shadowDummyGroup);
        // 首次切换不同材质的兵牌会同步编译实况窗着色器。只预热已经随编队载入的模型，
        // 不改变选区或请求额外资源，最后仍由当前选中单位绘制正式预览。
        if (document.documentElement.dataset.fieldHud && !bypassBootCurtain && combatSystem.selectedUnitId) {
          const seen = new Set();
          for (const unit of combatSystem.heroUnits.slice(0,6)) {
            if (unit.id === combatSystem.selectedUnitId || !unit.node?.visible || seen.has(unit.slug)) continue;
            seen.add(unit.slug);
            renderPipWindow(performance.now(), {force:true, warmupUnit:unit});
          }
        }
        renderPipWindow(performance.now(), { force: true });
        renderMainScene();
        scene.remove(shadowDummyGroup);
        if (fm0) {
          fm0.count = fm0PrevCnt;
          fm0.visible = fm0PrevVis;
        }
        for (const ch of shadowDummyGroup.children) ch.dispose?.();
        shadowDummyGeo.dispose();
        if (rt.v.psoKeepAliveHandles?.mats) {
          rt.v.psoKeepAliveHandles.mats.push(...shadowDummyMats);
        } else {
          for (const sm of shadowDummyMats) sm.dispose?.();
        }
      }
      // 等待冷启动首帧着色器与初始显存上传真正落盘后再宣告 coreReady，避免将冷启动 GPU 编译债务泄漏到首帧后第 2 帧
      {
        const glCtx = renderer.getContext();
        glCtx.flush();
        glCtx.finish();
      }

      state.perfDiag = {
        coreFlagMs: 0,
        bootEndMs: 0,
        firstRafStartMs: 0,
        firstRafEndMs: 0,
        firstRafDurMs: 0,
        upgradeStartMs: 0,
        upgradeEndMs: 0,
        scvhUsedWorker: false,
        programsAtBootEnd: 0,
        programsAtUpgradeEnd: 0,
        postBootProgramKeys: [],
        upgradeStageSpans: [],
        slowRafFrames: [],
      };
    },
    startBootReveal() {
      state.perfDiag.bootEndMs = Number(performance.now().toFixed(1));
      state.perfDiag.programsAtBootEnd = renderer.info.programs ? renderer.info.programs.length : 0;

      // 真实 5 段就绪闸门 + 最短保底停留时长（时间戳差值，无累计休眠）+ 12s 安全上限
      const waitMsSingle = (ms) => new Promise(res => setTimeout(res, Math.max(0, Math.round(ms))));
      const waitRafFrames = (count) => new Promise(res => {
        let left = Math.max(1, count | 0);
        const step = () => {
          if (rt.v.isUnloading || rt.v.resourcesDisposed) {
            res();
            return;
          }
          left -= 1;
          if (left <= 0) res();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });

      if (!fastColdStartOnly) {
        requestAnimationFrame(() => {
          if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
          setTimeout(() => {
            if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
            const upgradeTask = upgradeToFullPrecision().catch(err => {
              if (!rt.v.isUnloading && !rt.v.resourcesDisposed) console.error(err);
            });
            if (bypassBootCurtain) return;

            (async () => {
              const MIN_HOLD_MS = motionCtrl.isReduced() ? 0 : (motionCtrl.isEsports() ? 500 : 1800);
              const MAX_WAIT_MS = 12000;
              const deadlineMs = tStartBoot + MAX_WAIT_MS;
              const remainingBudget = () => Math.max(0, deadlineMs - performance.now());

              try {
                bootCurtainCtrl.setStage('03/05', '正在加载地形、建筑和跑道…', 48);
                await Promise.race([upgradeTask, waitMsSingle(remainingBudget())]);
                if (rt.v.isUnloading || rt.v.resourcesDisposed) return;

                if (!state.editorMode && !isAirLabMode && initialHordePopulation > 0 && remainingBudget() > 200) {
                  bootCurtainCtrl.setStage('04/05', '正在生成尸群和场景障碍…', 88);
                  await Promise.race([
                    ensureHordeAssetsBooted(),
                    waitMsSingle(Math.min(4000, remainingBudget())),
                  ]);
                  if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
                }

                bootCurtainCtrl.setStage('05/05', '正在准备光影效果…', 95);
                // 编译程序不会上传纹理。逐帧预传已经就绪的两张烟尘图集，不等待网络或复制纹理。
                if (!state.editorMode && !rt.isHordeLabMode && (!isAirLabMode || isGunshipSlug(rt.airLabUnit))) {
                  const atlas = vfxEngine.getVolumetricSmokeAtlases();
                  for (const tex of [atlas.normalAlphaTex, atlas.heatThickTex]) {
                    if (!tex || remainingBudget() <= 0) continue;
                    if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
                    renderer.initTexture(tex);
                    await waitRafFrames(1);
                  }
                }
                await waitRafFrames(1);
                if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
                try {
                  camera.updateMatrixWorld();
                  combatSystem.update(0.001, rt.v.globalSimNowSec, state.span, state.center);
                } catch {}
                await waitRafFrames(1);
                if (rt.v.isUnloading || rt.v.resourcesDisposed) return;

                const holdLeftMs = Math.max(0, MIN_HOLD_MS - (performance.now() - tStartBoot));
                if (holdLeftMs > 16) {
                  bootCurtainCtrl.setStage('05/05', '战场已就绪，即将进入…', 99);
                  await waitMsSingle(holdLeftMs);
                  if (rt.v.isUnloading || rt.v.resourcesDisposed) return;
                }
              } finally {
                if (!rt.v.isUnloading && !rt.v.resourcesDisposed) {
                  const sysReduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
                  const exitMotionMode = (sysReduced || motionCtrl.isReduced())
                    ? 'reduced'
                    : (motionCtrl.isEsports() ? 'esports' : 'spring');
                  bootCurtainCtrl.reveal(
                    () => {
                      state.bootCurtainActive = false;
                    },
                    {
                      motionMode: exitMotionMode,
                      playSfx: () => {
                        if (rt.v.activePrefs?.sfxEnabled) playUiSfx?.('confirm');
                      },
                    },
                  );
                }
              }
            })();
          }, 0);
        });
      }
    },
  };
}
