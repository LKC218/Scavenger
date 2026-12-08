/**
 * SHD-001：单 DrawCall 3D 流光航线与 0.56s 双向断链光学冲击波
 * 所有链路合批为单一 Ribbon BufferGeometry，靠顶点属性驱动全 GPU 流光与局部断链更新。
 */

const VERTEX_SHADER = `
attribute float aProgress;
attribute float aCableHash;
attribute float aSevered;
attribute float aKind;
attribute float aSide;

varying float vProgress;
varying float vHash;
varying float vSevered;
varying float vKind;
varying float vSide;
varying float vHorizon;

void main() {
  vProgress = aProgress;
  vHash = aCableHash;
  vSevered = aSevered;
  vKind = aKind;
  vSide = aSide;
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vec3 radial = normalize(position + vec3(0.0, 0.001, 0.0));
  vec3 viewDir = normalize(cameraPosition - worldPos.xyz);
  vHorizon = smoothstep(-0.08, 0.35, max(dot(radial, viewDir), 0.0));
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const FRAGMENT_SHADER = `
uniform float uTime;
uniform float uSpeed;
uniform float uTailLen;
uniform float uBloomBoost;
uniform vec3 uPrimary;
uniform vec3 uSecondary;
uniform vec3 uFault;
uniform float uCutHash;
uniform float uCutProgress;
uniform float uCutAge;

varying float vProgress;
varying float vHash;
varying float vSevered;
varying float vKind;
varying float vSide;
varying float vHorizon;

float sq(float x) { return x * x; }

vec2 opticalMicroPacket(float coord, float headPos, float tailLen) {
  float d = headPos - coord;
  float leadMask = smoothstep(-0.012, 0.004, d);
  float tail = exp(-max(d, 0.0) / max(0.015, tailLen))
             * (1.0 - smoothstep(0.0, tailLen * 3.4, d))
             * leadMask;
  float nose = exp(-sq(max(d, 0.0) / 0.016)) * leadMask;
  return vec2(tail, nose);
}

void main() {
  // 横向柔边，避免 680p 下细线锯齿闪烁
  float crossEdge = 1.0 - smoothstep(0.35, 1.0, abs(vSide));
  float endFade = smoothstep(0.0, 0.04, vProgress) * (1.0 - smoothstep(0.96, 1.0, vProgress));
  vec3 baseCol = mix(uPrimary, uSecondary, vKind * 0.55);
  vec3 coreWhite = vec3(1.0, 0.98, 0.94);

  vec3 outCol = vec3(0.0);
  float alpha = 0.0;

  if (vSevered > 0.5) {
    // 故障暗红态 + 局部微弱脉冲
    float blink = 0.68 + 0.32 * sin(uTime * 5.0 + vHash * 31.0);
    outCol = uFault * (0.36 * blink);
    alpha = 0.65;

    // 0.56s 双向断链光学冲击波擦除
    if (uCutHash >= 0.0 && abs(vHash - uCutHash) < 0.00025 && uCutAge < 0.62) {
      float cutT = clamp(uCutAge / 0.56, 0.0, 1.0);
      float cutFront = 1.06 * (1.0 - pow(max(1.0 - cutT, 0.0001), 2.6));
      float distCut = abs(vProgress - uCutProgress);
      float unwiped = smoothstep(cutFront - 0.03, cutFront + 0.05, distCut);
      float deltaFront = cutFront - distCut;
      float pulse = deltaFront >= 0.0
        ? exp(-sq(deltaFront / 0.075))
        : exp(-sq(deltaFront / 0.022));
      pulse *= 1.0 - smoothstep(0.62, 1.0, cutT);

      vec3 preCol = baseCol * 0.45;
      outCol = mix(outCol, preCol, unwiped)
             + mix(uFault, coreWhite, 0.65) * (pulse * (1.4 + uBloomBoost * 0.85));
      alpha = max(alpha, clamp(0.75 + pulse * 0.5, 0.0, 1.0));
    }
  } else {
    float horizonWeight = mix(0.42, 1.0, vHorizon);
    outCol = baseCol * (0.28 * horizonWeight);
    alpha = 0.46 * horizonWeight;

    // 全 GPU 双向异步微光脉冲（零 CPU 循环）
    float speedFwd = uSpeed * (0.65 + fract(vHash * 17.3) * 0.75);
    float cycleFwd = mix(1.25, 2.35, fract(vHash * 41.3));
    float headFwd = mod(uTime * speedFwd + fract(vHash * 31.7) * cycleFwd, cycleFwd) - 0.03;
    vec2 fwdPkt = opticalMicroPacket(vProgress, headFwd, uTailLen);

    float activeRev = step(0.45, fract(vHash * 89.7));
    float speedRev = uSpeed * (0.55 + fract(vHash * 29.1) * 0.65);
    float cycleRev = mix(1.55, 2.75, fract(vHash * 63.7));
    float headRev = mod(uTime * speedRev + fract(vHash * 47.9) * cycleRev, cycleRev) - 0.03;
    vec2 revPkt = opticalMicroPacket(1.0 - vProgress, headRev, uTailLen * 0.9) * activeRev;

    float tailSum = clamp(fwdPkt.x + revPkt.x, 0.0, 1.0);
    float noseSum = clamp(fwdPkt.y + revPkt.y, 0.0, 1.0);
    float bloomGain = 1.0 + uBloomBoost * 0.75;

    outCol += baseCol * (tailSum * 0.75 * bloomGain)
            + mix(uSecondary, coreWhite, 0.72) * (noseSum * 1.45 * bloomGain);
    alpha = clamp(alpha + tailSum * 0.48 + noseSum * 0.55, 0.0, 1.0);
  }

  gl_FragColor = vec4(outCol, alpha * crossEdge * endFade);
}
`;

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildBatchedRoutesGeometry(THREE, routeCount, ribbonWidth) {
  const segsPerRoute = 36;
  const vertsPerRoute = (segsPerRoute + 1) * 2;
  const indicesPerRoute = segsPerRoute * 6;
  const totalVerts = routeCount * vertsPerRoute;
  const totalIndices = routeCount * indicesPerRoute;

  const positions = new Float32Array(totalVerts * 3);
  const progress = new Float32Array(totalVerts);
  const cableHash = new Float32Array(totalVerts);
  const severed = new Float32Array(totalVerts);
  const kind = new Float32Array(totalVerts);
  const side = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalIndices);

  const rand = seededRand(20261130);
  const hubs = [];
  const hubCount = 14;
  for (let i = 0; i < hubCount; i += 1) {
    const ang = (i / hubCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const rad = 1.15 + rand() * 1.75;
    hubs.push(new THREE.Vector3(Math.cos(ang) * rad, 0.02, Math.sin(ang) * rad));
  }

  const routesMeta = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  const ctrl = new THREE.Vector3();
  const cur = new THREE.Vector3();
  const next = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  let vOffset = 0;
  let iOffset = 0;

  for (let r = 0; r < routeCount; r += 1) {
    const aIdx = Math.floor(rand() * hubCount);
    let bIdx = Math.floor(rand() * hubCount);
    if (bIdx === aIdx) bIdx = (bIdx + 1) % hubCount;
    pA.copy(hubs[aIdx]);
    pB.copy(hubs[bIdx]);
    pA.x += (rand() - 0.5) * 0.25;
    pA.z += (rand() - 0.5) * 0.25;
    pB.x += (rand() - 0.5) * 0.25;
    pB.z += (rand() - 0.5) * 0.25;

    const dist = pA.distanceTo(pB);
    ctrl.copy(pA).add(pB).multiplyScalar(0.5);
    ctrl.y = 0.25 + dist * (0.22 + rand() * 0.18);
    ctrl.x += (rand() - 0.5) * 0.55;
    ctrl.z += (rand() - 0.5) * 0.55;

    const hash = (r + 1) / (routeCount + 2);
    const routeKind = r % 3 === 0 ? 1.0 : 0.0;
    const halfW = ribbonWidth * (routeKind > 0.5 ? 1.15 : 0.85);
    const startVert = vOffset;

    for (let s = 0; s <= segsPerRoute; s += 1) {
      const t = s / segsPerRoute;
      const omt = 1 - t;
      cur.set(
        omt * omt * pA.x + 2 * omt * t * ctrl.x + t * t * pB.x,
        omt * omt * pA.y + 2 * omt * t * ctrl.y + t * t * pB.y,
        omt * omt * pA.z + 2 * omt * t * ctrl.z + t * t * pB.z,
      );
      const t2 = Math.min(1, t + 0.01);
      const omt2 = 1 - t2;
      next.set(
        omt2 * omt2 * pA.x + 2 * omt2 * t2 * ctrl.x + t2 * t2 * pB.x,
        omt2 * omt2 * pA.y + 2 * omt2 * t2 * ctrl.y + t2 * t2 * pB.y,
        omt2 * omt2 * pA.z + 2 * omt2 * t2 * ctrl.z + t2 * t2 * pB.z,
      );
      tangent.subVectors(next, cur);
      if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0);
      tangent.normalize();
      right.crossVectors(tangent, up);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize().multiplyScalar(halfW);

      const vL = vOffset;
      const vR = vOffset + 1;
      positions[vL * 3] = cur.x - right.x;
      positions[vL * 3 + 1] = cur.y - right.y;
      positions[vL * 3 + 2] = cur.z - right.z;
      positions[vR * 3] = cur.x + right.x;
      positions[vR * 3 + 1] = cur.y + right.y;
      positions[vR * 3 + 2] = cur.z + right.z;

      progress[vL] = t;
      progress[vR] = t;
      cableHash[vL] = hash;
      cableHash[vR] = hash;
      severed[vL] = 0;
      severed[vR] = 0;
      kind[vL] = routeKind;
      kind[vR] = routeKind;
      side[vL] = -1;
      side[vR] = 1;

      if (s < segsPerRoute) {
        const a = vL;
        const b = vR;
        const c = vL + 2;
        const d = vR + 2;
        indices[iOffset++] = a;
        indices[iOffset++] = b;
        indices[iOffset++] = c;
        indices[iOffset++] = b;
        indices[iOffset++] = d;
        indices[iOffset++] = c;
      }
      vOffset += 2;
    }

    routesMeta.push({
      hash,
      startVert,
      vertCount: vertsPerRoute,
      severed: false,
    });
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aProgress', new THREE.BufferAttribute(progress, 1));
  geometry.setAttribute('aCableHash', new THREE.BufferAttribute(cableHash, 1));
  const severedAttr = new THREE.BufferAttribute(severed, 1);
  geometry.setAttribute('aSevered', severedAttr);
  geometry.setAttribute('aKind', new THREE.BufferAttribute(kind, 1));
  geometry.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));

  return { geometry, severedAttr, routesMeta };
}

export default {
  type: 'three',
  caption: 'SHD-001 · 拖拽旋转 / 滚轮缩放 · 无论 24 还是 240 条航线，链路本体恒定 1 DrawCall',
  editableShader: FRAGMENT_SHADER.trim(),
  actions: [
    { id: 'sever-random', label: '⚡ 模拟断链（0.56s 冲击波）', primary: true },
    { id: 'restore-all', label: '恢复全部链路' },
    { id: 'reset-cam', label: '重置视角' },
  ],
  controls: [
    { key: 'routeCount', label: '合批航线总数（恒定 1 DC）', min: 24, max: 240, step: 12, defaultValue: 72, precision: 0, unit: ' 条' },
    { key: 'uSpeed', label: '光脉冲推进速度', min: 0.08, max: 0.9, step: 0.02, defaultValue: 0.34, precision: 2 },
    { key: 'uTailLen', label: '光脉冲指数曳尾长度', min: 0.03, max: 0.24, step: 0.01, defaultValue: 0.09, precision: 2 },
    { key: 'ribbonWidth', label: '航线薄带宽度（680p 防断线）', min: 0.012, max: 0.055, step: 0.002, defaultValue: 0.026, precision: 3 },
    { key: 'autoSpin', label: '沙盘慢速自转', min: 0, max: 0.45, step: 0.02, defaultValue: 0.12, precision: 2 },
  ],
  mount({ THREE, renderer, canvas, palettes, getState, testCompileFragmentShader }) {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(44, Math.max(1, canvas.width) / Math.max(1, canvas.height), 0.1, 80);

    let yaw = 0.55;
    let pitch = 0.56;
    let dist = 5.4;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    // 底部战术微缩圆盘参考网格（1 DC）
    const grid = new THREE.PolarGridHelper(3.2, 12, 6, 48, 0x3b404e, 0x222633);
    grid.position.y = 0;
    scene.add(grid);

    const initPal = palettes[getState().paletteKey];
    const uniforms = {
      uTime: { value: 0 },
      uSpeed: { value: 0.34 },
      uTailLen: { value: 0.09 },
      uBloomBoost: { value: 1.0 },
      uPrimary: { value: new THREE.Color(initPal.primary) },
      uSecondary: { value: new THREE.Color(initPal.secondary) },
      uFault: { value: new THREE.Color(initPal.fault) },
      uCutHash: { value: -1.0 },
      uCutProgress: { value: 0.5 },
      uCutAge: { value: 10.0 },
    };

    let currentFrag = FRAGMENT_SHADER.trim();
    let routeMat = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: currentFrag,
      uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });

    let batch = buildBatchedRoutesGeometry(THREE, 72, 0.026);
    const routeMesh = new THREE.Mesh(batch.geometry, routeMat);
    scene.add(routeMesh);

    const rebuildGeometry = (count, width) => {
      const prevGeo = batch.geometry;
      batch = buildBatchedRoutesGeometry(THREE, Math.round(count), width);
      routeMesh.geometry = batch.geometry;
      prevGeo.dispose();
    };

    const onDown = (ev) => {
      dragging = true;
      lastX = ev.clientX;
      lastY = ev.clientY;
    };
    const onMove = (ev) => {
      if (!dragging) return;
      const dx = ev.clientX - lastX;
      const dy = ev.clientY - lastY;
      lastX = ev.clientX;
      lastY = ev.clientY;
      yaw -= dx * 0.007;
      pitch = Math.max(0.18, Math.min(1.38, pitch + dy * 0.006));
    };
    const onUp = () => { dragging = false; };
    const onWheel = (ev) => {
      ev.preventDefault();
      dist = Math.max(2.6, Math.min(9.5, dist + ev.deltaY * 0.003));
    };

    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const severOneRoute = () => {
      const alive = batch.routesMeta.filter((r) => !r.severed);
      const target = alive.length ? alive[Math.floor(Math.random() * alive.length)] : batch.routesMeta[0];
      if (!target) return;
      target.severed = true;
      batch.severedAttr.array.fill(1.0, target.startVert, target.startVert + target.vertCount);
      batch.severedAttr.needsUpdate = true;
      uniforms.uCutHash.value = target.hash;
      uniforms.uCutProgress.value = 0.25 + Math.random() * 0.5;
      uniforms.uCutAge.value = 0.0;
    };

    const restoreAllRoutes = () => {
      for (const r of batch.routesMeta) r.severed = false;
      batch.severedAttr.array.fill(0.0);
      batch.severedAttr.needsUpdate = true;
      uniforms.uCutHash.value = -1.0;
      uniforms.uCutAge.value = 10.0;
    };

    return {
      update(dt, currentState) {
        uniforms.uTime.value += dt;
        uniforms.uCutAge.value += dt;
        uniforms.uSpeed.value = currentState.paramValues.uSpeed ?? 0.34;
        uniforms.uTailLen.value = currentState.paramValues.uTailLen ?? 0.09;
        uniforms.uBloomBoost.value = currentState.bloomEnabled ? 1.0 : 0.0;

        const pal = palettes[currentState.paletteKey];
        uniforms.uPrimary.value.set(pal.primary);
        uniforms.uSecondary.value.set(pal.secondary);
        uniforms.uFault.value.set(pal.fault);

        const spin = currentState.paramValues.autoSpin ?? 0.12;
        if (!dragging) yaw += dt * spin;

        camera.aspect = Math.max(1, canvas.width) / Math.max(1, canvas.height);
        camera.updateProjectionMatrix();
        camera.position.set(
          Math.cos(pitch) * Math.sin(yaw) * dist,
          Math.sin(pitch) * dist,
          Math.cos(pitch) * Math.cos(yaw) * dist,
        );
        camera.lookAt(0, 0.35, 0);

        renderer.setClearColor(0x000000, 0);
        renderer.render(scene, camera);
      },
      onParamChange(key, _val, allParams) {
        if (key === 'routeCount' || key === 'ribbonWidth') {
          rebuildGeometry(allParams.routeCount ?? 72, allParams.ribbonWidth ?? 0.026);
        }
      },
      onAction(actionId) {
        if (actionId === 'sever-random') severOneRoute();
        else if (actionId === 'restore-all') restoreAllRoutes();
        else if (actionId === 'reset-cam') {
          yaw = 0.55;
          pitch = 0.56;
          dist = 5.4;
        }
      },
      rebuildShader(nextFrag) {
        const check = testCompileFragmentShader(nextFrag);
        if (!check.ok) return check;
        const nextMat = new THREE.ShaderMaterial({
          vertexShader: VERTEX_SHADER,
          fragmentShader: nextFrag,
          uniforms,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        });
        routeMesh.material = nextMat;
        routeMat.dispose();
        routeMat = nextMat;
        currentFrag = nextFrag;
        return { ok: true, log: '' };
      },
      getStats() {
        return { drawCalls: renderer.info.render.calls };
      },
      dispose() {
        canvas.removeEventListener('pointerdown', onDown);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        canvas.removeEventListener('wheel', onWheel);
        scene.remove(routeMesh);
        scene.remove(grid);
        batch.geometry.dispose();
        routeMat.dispose();
        grid.geometry.dispose();
        grid.material.dispose();
      },
    };
  },
};
