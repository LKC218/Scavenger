/**
 * Scavenger 特殊战备独立扩展加载器（供 /armory 3D 展台复用）。
 * - 与 129 车 .scvveh 归档完全隔离，支持带骨骼/多关节动画轨的 Meshopt GLB
 * - 统一套用 miniature_sand 540p 风格化描边材质，并支持动态演示时的步态切换与轻量喷火焰光预览
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { applyVehicleStyleToObject } from '/src/程序化载具/载具风格化材质.mjs';
import { attachSpecialBioLivery } from './特殊战备涂装.mjs';

const MANIFEST_URL = '/public/assets/special-units/manifest.json';

let _manifestCache = null;
let _gltfLoader = null;

function getGltfLoader() {
  if (!_gltfLoader) {
    _gltfLoader = new GLTFLoader();
    _gltfLoader.setMeshoptDecoder(MeshoptDecoder);
  }
  return _gltfLoader;
}

export async function loadSpecialUnitsCatalog() {
  if (_manifestCache) return _manifestCache;
  try {
    const res = await fetch(MANIFEST_URL, { cache: 'no-cache' });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data?.units) ? data.units : [];
    _manifestCache = list.map((u, idx) => ({
      ...u,
      category: 'special',
      channel: 'special',
      kind: u.kind || 'special_bot',
      armoryOnly: u.armoryOnly !== false,
      isSpecialUnit: true,
      index: 10000 + idx,
    }));
    return _manifestCache;
  } catch {
    return [];
  }
}

function buildFlameNozzleFx(rootGroup, nozzleHint = '火焰外饰') {
  const nozzles = [];
  rootGroup.traverse(obj => {
    if (obj.name && obj.name.includes(nozzleHint)) {
      nozzles.push(obj);
    }
  });
  if (!nozzles.length) return null;

  const fxEntries = [];
  const sharedOuterGeo = new THREE.ConeGeometry(0.24, 1.85, 10, 1, true);
  sharedOuterGeo.translate(0, 0.925, 0);
  sharedOuterGeo.rotateX(Math.PI / 2);

  const sharedCoreGeo = new THREE.ConeGeometry(0.12, 1.15, 8, 1, true);
  sharedCoreGeo.translate(0, 0.575, 0);
  sharedCoreGeo.rotateX(Math.PI / 2);

  const outerMat = new THREE.MeshBasicMaterial({
    color: 0xff6a1a,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xfff0a8,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  rootGroup.updateMatrixWorld(true);
  for (const nozzle of nozzles) {
    // 直接基于米制世界包围盒计算喷口前端，再用 worldToLocal 映射回局部空间，彻底兼容任何 quantize / 缩放层级
    const worldBox = new THREE.Box3().setFromObject(nozzle);
    const worldCenter = new THREE.Vector3();
    worldBox.getCenter(worldCenter);
    const tipWorld = new THREE.Vector3(worldCenter.x, worldCenter.y, worldBox.max.z);
    const tipLocal = nozzle.worldToLocal(tipWorld.clone());

    const holder = new THREE.Group();
    holder.name = '__special_flame_fx__';
    holder.visible = false;
    holder.position.copy(tipLocal);
    const invWorld = new THREE.Vector3();
    nozzle.getWorldScale(invWorld);
    const sx = Math.abs(invWorld.x) > 1e-6 ? 1 / Math.abs(invWorld.x) : 1;
    const sy = Math.abs(invWorld.y) > 1e-6 ? 1 / Math.abs(invWorld.y) : 1;
    const sz = Math.abs(invWorld.z) > 1e-6 ? 1 / Math.abs(invWorld.z) : 1;
    holder.scale.set(sx, sy, sz);

    const outerMesh = new THREE.Mesh(sharedOuterGeo, outerMat);
    outerMesh.userData.ownsGeoMat = false;
    const coreMesh = new THREE.Mesh(sharedCoreGeo, coreMat);
    coreMesh.userData.ownsGeoMat = false;
    holder.add(outerMesh, coreMesh);
    nozzle.add(holder);
    fxEntries.push({ holder, outerMesh, coreMesh });
  }

  let phase = 0;
  return {
    setActive(active) {
      for (const e of fxEntries) e.holder.visible = Boolean(active);
    },
    update(dt, active) {
      if (!active) {
        for (const e of fxEntries) e.holder.visible = false;
        return;
      }
      phase += dt * 24;
      for (let i = 0; i < fxEntries.length; i += 1) {
        const e = fxEntries[i];
        e.holder.visible = true;
        const flicker = 0.86 + Math.sin(phase + i * 2.1) * 0.14 + Math.cos(phase * 1.7 + i) * 0.08;
        const widthPulse = 0.92 + Math.sin(phase * 1.3 + i) * 0.12;
        e.outerMesh.scale.set(widthPulse, widthPulse, flicker);
        e.coreMesh.scale.set(widthPulse * 0.95, widthPulse * 0.95, 0.82 + Math.sin(phase * 2.1 + i) * 0.22);
      }
    },
    dispose() {
      for (const e of fxEntries) e.holder.removeFromParent();
      sharedOuterGeo.dispose();
      sharedCoreGeo.dispose();
      outerMat.dispose();
      coreMat.dispose();
    },
  };
}

export async function loadSpecialUnitRig(rec, { envMap = null, resolution = [960, 540] } = {}) {
  const loader = getGltfLoader();
  const gltf = await loader.loadAsync(rec.modelUrl);
  const rigBodyGroup = gltf.scene || new THREE.Group();
  rigBodyGroup.name = rec.slug || 'special_unit';

  rigBodyGroup.traverse(obj => {
    if (!obj.isMesh) return;
    obj.castShadow = true;
    obj.receiveShadow = true;
    obj.userData.ownsGeoMat = true;
  });

  // 先对原版白甲材质套用风格化着色器（不重复生成描边），再挂载方案 A 隔离护卫生化涂装并统一套用风格化与 1.15px 描边
  const [resW, resH] = Array.isArray(resolution) ? resolution : [960, 540];
  const origStyleHandle = applyVehicleStyleToObject(rigBodyGroup, null, {
    envMap,
    width: resW,
    height: resH,
    outlineEnabled: false,
  });
  const bioLivery = attachSpecialBioLivery(rigBodyGroup, { initialMode: 'airlift_bio_escort' });
  const styleHandle = applyVehicleStyleToObject(rigBodyGroup, null, {
    envMap,
    width: resW,
    height: resH,
    outlineEnabled: true,
  });

  const mixer = new THREE.AnimationMixer(rigBodyGroup);
  const clips = Array.isArray(gltf.animations) ? gltf.animations : [];
  const byName = new Map(clips.map(c => [c.name, c]));
  const idleClip = byName.get(rec.defaultClip || '待机') || clips[0] || null;
  const demoClip = byName.get(rec.demoClip || '四足巡逻') || clips[1] || idleClip;

  const idleAction = idleClip ? mixer.clipAction(idleClip) : null;
  const demoAction = demoClip && demoClip !== idleClip ? mixer.clipAction(demoClip) : null;
  let activeAction = null;
  let lastDemoState = null;

  if (idleAction) {
    idleAction.timeScale = 0.58;
    idleAction.reset().play();
    activeAction = idleAction;
  }
  if (demoAction) {
    demoAction.timeScale = 0.72;
  }

  const flameFx = buildFlameNozzleFx(rigBodyGroup, rec.flameNozzleHint || '火焰外饰');

  const switchDemo = (demoOn) => {
    const wantDemo = Boolean(demoOn);
    if (lastDemoState === wantDemo) return;
    lastDemoState = wantDemo;
    const target = wantDemo ? (demoAction || idleAction) : idleAction;
    if (target && target !== activeAction) {
      target.timeScale = wantDemo ? 0.72 : 0.58;
      target.reset().setEffectiveWeight(1).play();
      if (activeAction) activeAction.crossFadeTo(target, 0.34, false);
      activeAction = target;
    }
    flameFx?.setActive(wantDemo);
  };

  const specialCtrl = {
    update(dt, demoEnabled) {
      switchDemo(demoEnabled);
      mixer.update(dt);
      flameFx?.update(dt, demoEnabled);
    },
    setEnvMap(nextEnv) {
      origStyleHandle?.setEnvMap?.(nextEnv);
      styleHandle?.setEnvMap?.(nextEnv);
      bioLivery.syncEnvMap(nextEnv);
    },
    setResolution(w, h) {
      origStyleHandle?.setResolution?.(w, h);
      styleHandle?.setResolution?.(w, h);
    },
    setLiveryMode(mode) {
      return bioLivery.setMode(mode);
    },
    getLiveryMode() {
      return bioLivery.getMode();
    },
    dispose() {
      mixer.stopAllAction();
      mixer.uncacheRoot(rigBodyGroup);
      flameFx?.dispose?.();
      bioLivery.dispose();
      origStyleHandle?.dispose?.();
      styleHandle?.dispose?.();
    },
  };

  return {
    rigBodyGroup,
    slotsPresent: ['special_quadruped', 'special_flamethrower'],
    hasTiltrotor: false,
    specialCtrl,
  };
}

export function createSpecialPortraitEl(portraitUrl, kind, { wrapClass, imgClass, fallbackClass, iconSize = 16, createSilhouetteSvg }) {
  const stage = document.createElement('span');
  stage.className = `${wrapClass} ui-veh-sprite-stage is-poster`;
  const img = document.createElement('img');
  img.className = imgClass;
  img.src = portraitUrl;
  img.alt = '';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.style.width = '100%';
  img.style.height = '100%';
  img.style.objectFit = 'cover';
  img.style.objectPosition = 'center';
  img.addEventListener('error', () => {
    img.remove();
    stage.classList.remove('is-poster');
    stage.append(createSilhouetteSvg(kind, { size: iconSize, className: fallbackClass }));
  }, { once: true });
  stage.append(img);
  return stage;
}

export function syncArmoryRosterButton(toggleBtn, { isArmoryOnly, inRoster }) {
  if (!toggleBtn) return;
  toggleBtn.disabled = isArmoryOnly;
  toggleBtn.classList.toggle('is-armory-only', isArmoryOnly);
  toggleBtn.classList.toggle('is-in-roster', !isArmoryOnly && inRoster);
  toggleBtn.classList.toggle('is-add-ready', !isArmoryOnly && !inRoster);
  toggleBtn.classList.remove('ui-btn--danger', 'ui-btn--primary');
  toggleBtn.setAttribute('aria-pressed', (!isArmoryOnly && inRoster) ? 'true' : 'false');
  if (isArmoryOnly) toggleBtn.textContent = '仅武器库展示';
  else if (inRoster) toggleBtn.innerHTML = '<span class="roster-label-idle">✓ 已在出击编队</span><span class="roster-label-hover">移出出击编队</span>';
  else toggleBtn.textContent = '+ 加入出击编队';
}

