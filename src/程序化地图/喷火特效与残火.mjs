import {deriveSpecialUnitCombatProfile, SPECIAL_UNIT_RUNTIME_CAPS} from './特殊战备契约.mjs';

const PROFILE = deriveSpecialUnitCombatProfile();
const LIMITS = PROFILE.residualFire;
const TAU = Math.PI * 2;

function capacity(value, limit) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('火焰池容量须为非负整数');
  return Math.min(value, limit);
}

// 视图与行对象只创建一次。槽位会被复用，跨帧留证须自行复制标量。
export function createResidualFirePool({maxPatches = LIMITS.maxGlobalPatches, maxPerUnit = LIMITS.maxPatchesPerUnit} = {}) {
  const size = capacity(maxPatches, LIMITS.maxGlobalPatches);
  const perUnit = capacity(maxPerUnit, LIMITS.maxPatchesPerUnit);
  const columns = {
    x: new Float64Array(size), y: new Float64Array(size), z: new Float64Array(size),
    radiusM: new Float64Array(size), remainingSec: new Float64Array(size), durationSec: new Float64Array(size),
    dps: new Float64Array(size), slowFactor: new Float64Array(size),
    ownerUnitId: new Int32Array(size), active: new Uint8Array(size),
  };
  const patches = Object.freeze(Array.from({length: size}, (_, i) => {
    const row = {};
    for (const [key, column] of Object.entries(columns)) {
      Object.defineProperty(row, key, {enumerable: true, get: () => column[i]});
    }
    return Object.freeze(row);
  }));
  const sequence = new Float64Array(size);
  let count = 0, cursor = 0, serial = 0;
  const view = Object.freeze({patches, get activeCount() { return count; }});

  function spawnPatch({x, y = 0, z, radiusM = LIMITS.radiusM, durationSec = LIMITS.durationSec,
    dps = LIMITS.dps, slowFactor = LIMITS.slowFactor, ownerUnitId}) {
    if (!size || !perUnit || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) ||
        !Number.isInteger(ownerUnitId) || ownerUnitId <= 0 || ownerUnitId > 0x7fffffff ||
        !Number.isFinite(radiusM) || radiusM <= 0 || !Number.isFinite(durationSec) || durationSec <= 0 ||
        !Number.isFinite(dps) || dps < 0 || !Number.isFinite(slowFactor) || slowFactor < 0 || slowFactor > 1) return -1;
    let free = -1, oldest = -1, owned = 0, firstOwned = -1;
    for (let j = 0; j < size; j++) {
      const i = (cursor + j) % size;
      if (!columns.active[i]) {
        if (free < 0) free = i;
        continue;
      }
      if (oldest < 0 || sequence[i] < sequence[oldest]) oldest = i;
      if (columns.ownerUnitId[i] !== ownerUnitId) continue;
      owned++;
      if (firstOwned < 0 || sequence[i] < sequence[firstOwned]) firstOwned = i;
    }
    const slot = owned >= perUnit ? firstOwned : free >= 0 ? free : oldest;
    if (slot < 0) return -1;
    if (!columns.active[slot]) count++;
    columns.active[slot] = 1;
    columns.ownerUnitId[slot] = ownerUnitId;
    columns.x[slot] = x;
    columns.y[slot] = y;
    columns.z[slot] = z;
    columns.radiusM[slot] = radiusM;
    columns.remainingSec[slot] = columns.durationSec[slot] = durationSec;
    columns.dps[slot] = dps;
    columns.slowFactor[slot] = slowFactor;
    sequence[slot] = ++serial;
    cursor = (slot + 1) % size;
    return slot;
  }

  // 先用步初视图结算伤害，再推进一次寿命，表现层不推进共享池。
  function step(dt) {
    if (count && Number.isFinite(dt) && dt > 0) {
      for (let i = 0; i < size; i++) {
        if (!columns.active[i]) continue;
        if ((columns.remainingSec[i] -= dt) > 1e-9) continue;
        columns.remainingSec[i] = columns.active[i] = 0;
        count--;
      }
    }
    return view;
  }

  function clear() {
    columns.active.fill(0);
    columns.remainingSec.fill(0);
    count = cursor = serial = 0;
  }
  return Object.freeze({spawnPatch, step, clear, view, get activeCount() { return count; }});
}

const NOISE_GLSL = /* glsl */`
float flHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float flNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(flHash(i), flHash(i + vec2(1.0, 0.0)), u.x),
    mix(flHash(i + vec2(0.0, 1.0)), flHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
float flFbm(vec2 p) {
  float v = 0.0, a = 0.54;
  for (int k = 0; k < 3; k++) {
    v += a * flNoise(p);
    p = p * 2.07 + vec2(13.7, 7.3);
    a *= 0.48;
  }
  return v;
}
`;

// 面向相机的体积火舌广告牌着色器（instanceMatrix 编码世界中心、宽/高/旋转与流动相位，instanceColor 编码黑体辐射基准色）
const BILLBOARD_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
void main() {
  vUv = uv;
  vColor = instanceColor;
  vec3 worldCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float sx = length(instanceMatrix[0].xyz);
  float sy = length(instanceMatrix[1].xyz);
  float rot = atan(instanceMatrix[0].z, instanceMatrix[0].x);
  vSeed = fract(dot(worldCenter.xz, vec2(0.173, 0.291)));
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  float c = cos(rot), s = sin(rot);
  vec2 lp = vec2(position.x * c - position.y * s, position.x * s + position.y * c);
  vec3 wp = worldCenter + camRight * (lp.x * sx) + camUp * (lp.y * sy);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

const FLAME_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
${NOISE_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float flow = uTime * 7.5 + vSeed * 19.0;
  vec2 q = p * 2.3 + vec2(0.0, -flow * 0.55);
  float warp = flFbm(q) - 0.5;
  float n = flFbm(p * 3.1 + vec2(warp * 1.45, -flow * 0.85));
  float tongue = smoothstep(0.96, 0.14, r + (0.48 - n) * 0.72);
  if (tongue < 0.02) discard;
  float core = smoothstep(0.58, 0.05, r + (0.45 - n) * 0.42);
  vec3 outerCol = vColor * (0.62 + 0.55 * n);
  vec3 hotCore = min(vec3(1.18), vColor * 1.32 + vec3(0.42, 0.34, 0.16) * core);
  vec3 col = mix(outerCol, hotCore, core * 0.85);
  float alpha = tongue * (0.42 + 0.54 * core);
  gl_FragColor = vec4(min(vec3(1.18), col), alpha);
}
`;

const SMOKE_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
${NOISE_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float drift = uTime * 1.45 + vSeed * 23.0;
  float w = flFbm(p * 2.0 + vec2(drift * 0.32, -drift * 0.42));
  float billow = flFbm(p * 3.1 + vec2(w * 1.05, -drift * 0.58));
  float mask = smoothstep(0.96, 0.16, r + (0.52 - billow) * 0.68);
  if (mask < 0.02) discard;
  // vColor.b > 0.25 编码贴地滞留灰黑烟霭（更柔和半透明，不糊视野）；否则为厚重黑油滚烟柱
  float isHaze = step(0.25, vColor.b);
  float hazeAlphaScale = clamp((vColor.b - 0.25) / 0.75, 0.08, 1.0);
  float underLight = smoothstep(0.35, -0.85, p.y) * (0.35 + 0.65 * billow);
  vec3 soot = mix(vec3(0.055, 0.048, 0.044), vec3(0.145, 0.138, 0.130), isHaze) * (0.72 + 0.55 * billow);
  vec3 warmLit = vec3(vColor.r, vColor.g, 0.03) * 0.92;
  vec3 lit = mix(soot, warmLit, underLight * clamp(vColor.r * 1.35, 0.0, 0.78));
  float colAlpha = mask * (0.52 + 0.28 * (1.0 - r));
  float hazeAlpha = mask * (0.36 + 0.12 * (1.0 - r)) * hazeAlphaScale;
  gl_FragColor = vec4(min(vec3(1.18), lit), mix(colAlpha, hazeAlpha, isHaze));
}
`;

const DECAL_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
void main() {
  vUv = uv;
  vColor = instanceColor;
  vec3 worldCenter = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vSeed = fract(dot(worldCenter.xz, vec2(0.137, 0.271)));
  gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const DECAL_FRAG = /* glsl */`
uniform float uTime;
varying vec2 vUv;
varying vec3 vColor;
varying float vSeed;
${NOISE_GLSL}
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r > 1.0) discard;
  float ang = atan(p.y, p.x);
  float edgeNoise = flFbm(vec2(cos(ang), sin(ang)) * 1.85 + vec2(vSeed * 17.0, vSeed * 9.0));
  float patchMask = smoothstep(0.92, 0.25, r + (edgeNoise - 0.5) * 0.52);
  if (patchMask < 0.02) discard;
  float cracks = flFbm(p * 4.4 + vec2(vSeed * 11.0, uTime * 1.2));
  float ember = smoothstep(0.54, 0.82, cracks) * smoothstep(0.82, 0.08, r);
  float flicker = 0.78 + 0.22 * sin(uTime * 11.0 + vSeed * 31.0 + cracks * 6.0);
  // vColor.g 高于 0.35 时作为贴地暖橙火光映射，否则 vColor.r 驱动残火余烬冷却强度（0=纯焦炭黑，1=炽裂余烬）
  float isGlow = step(0.35, vColor.g);
  float emberPower = clamp(vColor.r * 5.2, 0.0, 1.0);
  vec3 scorchCol = mix(vec3(0.036, 0.028, 0.024), vec3(1.10, 0.32, 0.025) * flicker, ember * 0.92 * emberPower);
  vec3 glowCol = vColor * smoothstep(0.95, 0.05, r) * (0.75 + 0.25 * edgeNoise);
  vec3 col = mix(scorchCol, glowCol, isGlow);
  float alpha = mix(patchMask * (0.76 + 0.18 * ember * emberPower), patchMask * 0.34, isGlow);
  gl_FragColor = vec4(min(vec3(1.18), col), alpha);
}
`;

// 严格锁定 3 批 InstancedMesh（凝油火龙 / 黑油滚烟 / 残油焦痕与火光地映），参考现实凝固汽油喷火器弹道下坠、热辐射梯度与浓黑油烟
export function createFlamethrowerVfxSystem({THREE, scene, maxStreams = 12, maxPatches = LIMITS.maxGlobalPatches,
  sampleTerrainY = null, residualPool = null}) {
  const streamCount = capacity(maxStreams, 12);
  const patchCount = capacity(maxPatches, LIMITS.maxGlobalPatches);
  const pulses = SPECIAL_UNIT_RUNTIME_CAPS.maxActivePerField;
  const jetSteps = 48;
  const smokeSteps = 16;
  const sparkSteps = 10;
  const streams = Array.from({length: streamCount}, () => ({
    active: false, x: 0, y: 0, z: 0, yaw: 0, range: 0, spread: 0, age: 0,
    hasNozzles: false, lx: 0, ly: 0, lz: 0, rx: 0, ry: 0, rz: 0,
  }));
  const bursts = Array.from({length: pulses}, () => ({x: 0, y: 0, z: 0, r: 0, age: 1}));
  let nextBurst = 0, time = 0, disposed = false;
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  const uTime = {value: 0};

  function makeBatch(name, geometry, material, limit, renderOrder) {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, limit));
    mesh.name = name;
    mesh.frustumCulled = mesh.visible = false;
    mesh.renderOrder = renderOrder;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, color);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return mesh;
  }

  const flameMat = new THREE.ShaderMaterial({
    uniforms: {uTime},
    vertexShader: BILLBOARD_VERT,
    fragmentShader: FLAME_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const smokeMat = new THREE.ShaderMaterial({
    uniforms: {uTime},
    vertexShader: BILLBOARD_VERT,
    fragmentShader: SMOKE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });
  const decalMat = new THREE.ShaderMaterial({
    uniforms: {uTime},
    vertexShader: DECAL_VERT,
    fragmentShader: DECAL_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    side: THREE.DoubleSide,
  });

  const maxBurnTargets = 48;
  const maxHazePuffs = 96;
  const hazeX = new Float64Array(maxHazePuffs), hazeY = new Float64Array(maxHazePuffs), hazeZ = new Float64Array(maxHazePuffs);
  const hazeVx = new Float32Array(maxHazePuffs), hazeVz = new Float32Array(maxHazePuffs);
  const hazeAge = new Float32Array(maxHazePuffs), hazeDur = new Float32Array(maxHazePuffs);
  const hazeR0 = new Float32Array(maxHazePuffs), hazeR1 = new Float32Array(maxHazePuffs), hazeGlow = new Float32Array(maxHazePuffs);
  let hazeCursor = 0;
  let burnXs = null, burnYs = null, burnZs = null, burnKinds = null, burnCount = 0;
  let avoidMechX = 1e9, avoidMechZ = 1e9;

  const flameCap = streamCount * (jetSteps + sparkSteps + 5) * 2 + patchCount * 10 + pulses * 10 + maxBurnTargets * 3;
  const smokeCap = streamCount * (smokeSteps + 4) * 2 + patchCount * 7 + pulses * 12 + maxBurnTargets + maxHazePuffs;
  const decalCap = patchCount + streamCount * 4 + pulses;

  const flameMesh = makeBatch('ZY04-凝油火龙', new THREE.PlaneGeometry(2, 2), flameMat, flameCap, 4);
  const smokeMesh = makeBatch('ZY04-黑油滚烟', new THREE.PlaneGeometry(2, 2), smokeMat, smokeCap, 3);
  const decalMesh = makeBatch('ZY04-残油焦痕', new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), decalMat, decalCap, 1);
  const meshes = [flameMesh, smokeMesh, decalMesh];

  function putBillboard(mesh, x, y, z, w, h, rot, r, g, b) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    const c = Math.cos(rot), s = Math.sin(rot);
    matrix.set(c * w, 0, 0, x, 0, h, 0, y, s * w, 0, 1, z, 0, 0, 0, 1);
    color.setRGB(Math.min(1.18, Math.max(0, r)), Math.min(1.18, Math.max(0, g)), Math.min(1.18, Math.max(0, b)));
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.setColorAt(mesh.count++, color);
  }

  function putDecal(mesh, x, y, z, rx, rz, yaw, r, g, b) {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    matrix.set(c * rx, 0, s * rz, x, 0, 1, 0, y, -s * rx, 0, c * rz, z, 0, 0, 0, 1);
    color.setRGB(Math.min(1.18, Math.max(0, r)), Math.min(1.18, Math.max(0, g)), Math.min(1.18, Math.max(0, b)));
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.setColorAt(mesh.count++, color);
  }

  function setStream(slot, x, y, z, yawRad, rangeM = PROFILE.flamethrower.rangeM,
    halfAngle = PROFILE.flamethrower.coneHalfAngleRad, nozzles = null) {
    const stream = streams[slot];
    if (disposed || !stream || !Number.isFinite(x + y + z + yawRad + rangeM + halfAngle) || rangeM <= 0) return false;
    if (!stream.active) stream.age = 0;
    stream.active = true;
    stream.x = x;
    stream.y = y;
    stream.z = z;
    stream.yaw = yawRad;
    stream.range = rangeM;
    stream.spread = halfAngle;
    if (Array.isArray(nozzles) && nozzles.length >= 2 && Number.isFinite(nozzles[0]?.x + nozzles[1]?.x)) {
      stream.hasNozzles = true;
      stream.lx = nozzles[0].x;
      stream.ly = nozzles[0].y;
      stream.lz = nozzles[0].z;
      stream.rx = nozzles[1].x;
      stream.ry = nozzles[1].y;
      stream.rz = nozzles[1].z;
    } else {
      stream.hasNozzles = false;
    }
    return true;
  }

  function stopStream(slot) {
    if (streams[slot]) streams[slot].active = false;
  }

  function triggerCookOffFx(x, y, z, radiusM) {
    if (disposed || !Number.isFinite(x + y + z + radiusM) || radiusM <= 0) return;
    const burst = bursts[nextBurst];
    nextBurst = (nextBurst + 1) % pulses;
    burst.x = x;
    burst.y = y;
    burst.z = z;
    burst.r = radiusM;
    burst.age = 0;
  }

  function emitHazePuff(x, y, z, radiusM = 2.4, durationSec = 8.5, glow = 0.26) {
    if (disposed || !Number.isFinite(x + y + z + radiusM + durationSec) || radiusM <= 0 || durationSec <= 0) return;
    const i = hazeCursor;
    hazeCursor = (hazeCursor + 1) % maxHazePuffs;
    const seed = Math.sin(x * 1.31 + z * 2.17 + i * 0.73);
    hazeX[i] = x;
    hazeY[i] = y;
    hazeZ[i] = z;
    hazeVx[i] = 0.42 + seed * 0.24;
    hazeVz[i] = 0.28 + Math.cos(x * 0.91 - z * 1.43) * 0.22;
    hazeAge[i] = 0;
    hazeDur[i] = durationSec;
    hazeR0[i] = Math.max(0.8, radiusM * 0.72);
    hazeR1[i] = Math.max(hazeR0[i] + 0.6, radiusM * 2.15);
    hazeGlow[i] = Math.max(0, Math.min(1, glow));
  }

  function clearHaze() {
    hazeDur.fill(0);
    hazeAge.fill(0);
    burnCount = 0;
  }

  function setBurningTargets(xs, ys, zs, kinds, count, avoidX = 1e9, avoidZ = 1e9) {
    burnXs = xs;
    burnYs = ys;
    burnZs = zs;
    burnKinds = kinds;
    burnCount = Math.min(maxBurnTargets, Math.max(0, count | 0));
    avoidMechX = Number.isFinite(avoidX) ? avoidX : 1e9;
    avoidMechZ = Number.isFinite(avoidZ) ? avoidZ : 1e9;
  }

  function ground(x, z, fallback) {
    const h = sampleTerrainY?.(x, z);
    return Number.isFinite(h) ? h : fallback;
  }

  function drawNapalmJet(stream, side) {
    const yaw = stream.yaw, sin = Math.sin(yaw), cos = Math.cos(yaw);
    // 优先绑定真实 GLB 双侧骨骼枪口坐标，无骨骼锚点时按 4.4m 重型机甲双肩间距回退
    const nozzleOffset = PROFILE.halfWidthM * 0.75;
    const ox = stream.hasNozzles ? (side < 0 ? stream.lx : stream.rx) : (stream.x + side * cos * nozzleOffset);
    const oz = stream.hasNozzles ? (side < 0 ? stream.lz : stream.rz) : (stream.z - side * sin * nozzleOffset);
    const oy = stream.hasNozzles ? (side < 0 ? stream.ly : stream.ry) : stream.y;
    const front = Math.min(1, stream.age * 3.8);
    const speedPhase = time * 16.0 + side * 2.1;

    // 1) 喷口高压引燃炽白芯与贴地暖光映射
    putBillboard(flameMesh, ox + sin * 0.35, oy, oz + cos * 0.35, 0.58, 0.52, speedPhase * 0.5, 1.18, 1.06, 0.68);
    const gMidX = ox + sin * (stream.range * 0.48 * front);
    const gMidZ = oz + cos * (stream.range * 0.48 * front);
    putDecal(decalMesh, gMidX, ground(gMidX, gMidZ, oy - 2.6) + 0.08, gMidZ, 3.8 + front * 3.5, 5.2 + front * 6.0, yaw, 1.05, 0.44, 0.08);
    const gTipX = ox + sin * (stream.range * 0.86 * front);
    const gTipZ = oz + cos * (stream.range * 0.86 * front);
    putDecal(decalMesh, gTipX, ground(gTipX, gTipZ, oy - 2.6) + 0.08, gTipZ, 4.4 * front, 4.8 * front, yaw, 1.12, 0.42, 0.06);

    // 2) 高压凝固汽油连续抛物线火柱（34 节致密重叠，近端高速炽白细束 -> 中段翻涌金橙火龙 -> 远端落地溅射火团）
    for (let i = 0; i < jetSteps; i++) {
      const flowShift = ((i + (time * 24.0) % 1) / jetSteps);
      const t = Math.min(1, flowShift);
      if (t > front) continue;
      // 模拟真实高压凝油射流：双喷口前段略向中线收束形成密实火墙，后段随湍流展开并受重力下坠贴地滑行
      const sway = Math.sin(speedPhase - t * 11.5 + side * 1.4) * (0.14 + 0.72 * t * t);
      const lateralAngle = side * stream.spread * (0.08 + 0.24 * t * t) + sway * 0.045;
      const a = yaw + lateralAngle;
      const d = 0.5 + t * stream.range;
      const px = ox + Math.sin(a) * d;
      const pz = oz + Math.cos(a) * d;
      const gy = ground(px, pz, oy - 2.8);
      // 真实重力抛物线：前段略微抬升，随后重坠至地表并在地面反弹翻涌
      const ballisticY = oy + 0.95 * t - 4.15 * t * t;
      const splashLift = t > 0.55 ? (t - 0.55) * 2.2 * (0.5 + 0.5 * Math.sin(speedPhase * 1.3 - i * 0.9)) : 0;
      const py = Math.max(gy + 0.45 + splashLift, ballisticY);

      const coreRad = 0.56 + t * 1.78 + (t > 0.62 ? (t - 0.62) * 2.5 : 0);
      const pulse = 0.90 + 0.20 * Math.sin(speedPhase * 1.4 - i * 0.75);
      const w = coreRad * pulse;
      const h = w * (0.92 + 0.45 * t);
      // 真实黑体色温梯度：喷口炽白金 -> 主流亮橙黄 -> 远端深红橙翻卷
      const cr = 1.18 - t * 0.24;
      const cg = Math.max(0.08, 1.08 * Math.pow(1 - t, 1.35) + 0.12);
      const cb = Math.max(0.01, 0.66 * Math.pow(Math.max(0, 1 - t * 2.2), 1.8));
      putBillboard(flameMesh, px, py, pz, w, h, speedPhase * 0.3 + i * 1.1, cr, cg, cb);
    }

    // 3) 远端落地翻滚火团（凝聚汽油撞击地面爆燃翻卷）
    if (front > 0.45) {
      for (let k = 0; k < 4; k++) {
        const u = (k + (time * 3.2) % 1) / 4;
        const spreadA = yaw + side * stream.spread * 0.28 + (k - 1.5) * 0.14;
        const dist = stream.range * (0.68 + u * 0.30) * front;
        const fx = ox + Math.sin(spreadA) * dist;
        const fz = oz + Math.cos(spreadA) * dist;
        const fy = ground(fx, fz, oy - 2.8) + 0.85 + u * 2.1;
        const rad = (1.65 + u * 1.9) * (1 - u * 0.35);
        putBillboard(flameMesh, fx, fy, fz, rad, rad * 1.15, time * 2.5 + k * 1.7, 1.12 - u * 0.32, 0.34 * (1 - u * 0.6), 0.02);
      }
    }

    // 4) 厚重翻腾的黑油滚烟柱（现实凝油喷火器最核心的视觉标志：从火龙中后段与落地火团不断升腾黑烟，底部受明火映红）
    for (let s = 0; s < smokeSteps; s++) {
      const u = ((s + (time * 2.4 + side * 0.5) % 1) / smokeSteps);
      const t = 0.26 + u * 0.74;
      if (t > front + 0.12) continue;
      const a = yaw + side * stream.spread * (0.14 + 0.30 * t) + Math.sin(time * 2.2 + s * 1.7) * 0.08;
      const d = t * stream.range + u * 2.4;
      const sx = ox + Math.sin(a) * d + Math.cos(time + s) * 0.65 * u;
      const sz = oz + Math.cos(a) * d + Math.sin(time + s) * 0.65 * u;
      const gy = ground(sx, sz, oy - 2.8);
      const sy = gy + 1.3 + Math.pow(u, 1.15) * 7.8;
      const rad = 1.35 + u * 3.4;
      // 烟底映火程度随高度衰减（低处泛红橙底光，高处纯炭黑油烟）
      const underGlow = Math.max(0, 1 - u * 1.25);
      putBillboard(smokeMesh, sx, sy, sz, rad, rad * 0.96, time * 0.6 + s * 1.9, 0.92 * underGlow, 0.28 * underGlow, 0.04 * underGlow);
    }

    // 5) 飞溅的燃烧凝油火星与滴落火滴
    for (let e = 0; e < sparkSteps; e++) {
      const u = ((e * 0.37 + time * 1.9) % 1);
      const t = 0.18 + u * 0.82;
      if (t > front) continue;
      const a = yaw + side * (stream.spread * 0.22 + (e % 3 - 1) * 0.16);
      const d = t * stream.range;
      const ex = ox + Math.sin(a) * d + Math.sin(time * 9 + e * 2.3) * 1.1;
      const ez = oz + Math.cos(a) * d + Math.cos(time * 8 + e * 1.9) * 1.1;
      const ey = ground(ex, ez, oy - 2.8) + 0.6 + Math.sin(u * Math.PI) * 3.4;
      const sz = 0.16 + 0.14 * (1 - u);
      putBillboard(flameMesh, ex, ey, ez, sz, sz * 1.8, a, 1.18, 0.72, 0.16);
    }
  }

  function drawResidualPatch(p, index) {
    const lifeRatio = Math.min(1, p.remainingSec / Math.max(0.01, p.durationSec));
    const radius = p.radiusM * Math.min(1, lifeRatio * 4.5);
    const gy = ground(p.x, p.z, p.y);
    // 末段 35% 从明火平滑冷却为暗红炽裂余烬斑 + 袅袅黑灰余烟
    const flameFade = Math.min(1, Math.max(0, (lifeRatio - 0.16) / 0.28));
    const emberLevel = Math.min(1, lifeRatio / 0.35);
    putDecal(decalMesh, p.x, gy + 0.06, p.z, radius * 1.32, radius * 1.24, index * 1.37, 0.20 * emberLevel, 0.06, 0.03);

    // 2) 残油池上方摇曳火舌与上升火星（随余烬冷却自然收火）
    if (flameFade > 0.05) {
      for (let j = 0; j < 6; j++) {
        const ang = index * 2.1 + j * 1.05;
        const dist = radius * (0.14 + (j % 3) * 0.24);
        const fx = p.x + Math.cos(ang) * dist;
        const fz = p.z + Math.sin(ang) * dist;
        const fy = ground(fx, fz, p.y);
        const flicker = 0.8 + 0.35 * Math.sin(time * 13.0 + ang * 2.7);
        const h = (0.72 + radius * 0.30) * flicker * flameFade;
        putBillboard(flameMesh, fx, fy + h * 0.52, fz, h * 0.72, h * 1.06, ang, 1.12, 0.40 + (j % 2) * 0.18, 0.03);
      }
    }
    for (let k = 0; k < 4; k++) {
      const u = (time * 0.95 + index * 0.29 + k * 0.25) % 1;
      const ang = index * 1.7 + k * 1.57;
      const ex = p.x + Math.cos(ang) * radius * 0.55 + Math.sin(time * 3 + ang) * 0.45;
      const ez = p.z + Math.sin(ang) * radius * 0.55;
      const sz = 0.14 * (1 - u) * Math.max(0.35, emberLevel);
      putBillboard(flameMesh, ex, gy + 0.45 + u * 3.6, ez, sz, sz * 1.7, ang, 1.15, 0.48 * emberLevel, 0.05);
    }
    // 3) 残油池持续升腾的黑油残烟 + 2 团低矮贴地扩散烟霭
    for (let s = 0; s < 5; s++) {
      const u = (time * 0.48 + index * 0.19 + s * 0.20) % 1;
      const ang = index * 2.7 + s * 1.25;
      const sx = p.x + Math.cos(ang) * radius * (0.25 + u * 0.35);
      const sz = p.z + Math.sin(ang) * radius * (0.25 + u * 0.35);
      const sy = gy + 0.9 + u * 5.8;
      const rad = (0.85 + u * 2.1) * Math.min(1, lifeRatio * 2.5);
      const glow = Math.max(0, 1 - u * 1.4) * flameFade;
      putBillboard(smokeMesh, sx, sy, sz, rad, rad * 1.05, ang + u, 0.85 * glow, 0.24 * glow, 0.03 * glow);
    }
    for (let h = 0; h < 2; h++) {
      const u = (time * 0.22 + index * 0.37 + h * 0.5) % 1;
      const driftX = p.x + u * 3.8 + Math.cos(index + h * 3.1) * radius * 0.6;
      const driftZ = p.z + u * 2.6 + Math.sin(index + h * 3.1) * radius * 0.6;
      const hRad = radius * (0.95 + u * 1.25);
      const env = Math.sin(u * Math.PI) * Math.min(1, lifeRatio * 2.2);
      putBillboard(smokeMesh, driftX, gy + 0.95 + u * 1.6, driftZ, hRad, hRad * 0.65, index + h + u * 0.4,
        0.55 * flameFade * (1 - u), 0.16 * flameFade * (1 - u), 0.28 + 0.58 * env);
    }
  }

  function step(dt, pool = residualPool) {
    if (disposed) return;
    dt = Number.isFinite(dt) && dt > 0 ? dt : 0;
    time += dt;
    uTime.value = time;
    flameMesh.count = smokeMesh.count = decalMesh.count = 0;

    for (let i = 0; i < streamCount; i++) {
      const stream = streams[i];
      if (!stream.active) continue;
      stream.age += dt;
      drawNapalmJet(stream, -1);
      drawNapalmJet(stream, 1);
    }

    const view = pool?.view ?? pool;
    if (view?.activeCount) {
      for (let i = 0; i < view.patches.length && decalMesh.count < decalCap; i++) {
        const p = view.patches[i];
        if (p.active) drawResidualPatch(p, i);
      }
    }

    // 活火人头肩跳动小火舌 + 正在烧融尸体的低矮熔火、火星与灰黑焦烟（0 新增 DrawCall）
    if (burnCount > 0 && burnXs && burnYs && burnZs && burnKinds) {
      for (let i = 0; i < burnCount; i++) {
        const bx = burnXs[i], by = burnYs[i], bz = burnZs[i], isMelting = burnKinds[i] === 1;
        const ph = time * 11.5 + i * 2.13;
        const flick = 0.82 + 0.28 * Math.sin(ph);
        if (!isMelting) {
          putBillboard(flameMesh, bx, by + 0.18, bz, 0.44 * flick, 0.68 * flick, i * 0.9, 1.10, 0.40, 0.03);
          if ((i & 1) === 0) {
            putBillboard(flameMesh, bx + Math.sin(ph * 0.5) * 0.22, by - 0.15, bz + Math.cos(ph * 0.5) * 0.22,
              0.32 * flick, 0.46 * flick, -i * 0.7, 1.04, 0.28, 0.02);
          }
          putBillboard(smokeMesh, bx + 0.28, by + 0.85, bz + 0.18, 0.82, 0.72, i * 1.1, 0.32, 0.09, 0.46);
        } else {
          // 融化尸体：贴地暗橙小火苗 + 细碎上升火星 + 贴地焦油蒸气烟
          putBillboard(flameMesh, bx, by + 0.16, bz, 0.54 * flick, 0.42 * flick, i * 1.4, 1.04, 0.28, 0.02);
          const eu = (time * 1.15 + i * 0.31) % 1;
          putBillboard(flameMesh, bx + Math.sin(ph * 0.4) * 0.35, by + 0.3 + eu * 2.2, bz + Math.cos(ph * 0.4) * 0.35,
            0.10 * (1 - eu), 0.18 * (1 - eu), i, 1.14, 0.42, 0.04);
          putBillboard(smokeMesh, bx + 0.35, by + 0.65, bz + 0.25, 1.35, 0.95, i * 0.8, 0.26, 0.08, 0.58);
        }
      }
    }

    // 滞留贴地灰黑烟霭池（7-11s 慢飘扩散，机甲 6m 周边自动压薄防糊视野）
    for (let i = 0; i < maxHazePuffs; i++) {
      const dur = hazeDur[i];
      if (dur <= 0) continue;
      const age = (hazeAge[i] += dt);
      if (age >= dur) {
        hazeDur[i] = 0;
        continue;
      }
      const u = age / dur;
      const hx = hazeX[i] + hazeVx[i] * age;
      const hz = hazeZ[i] + hazeVz[i] * age;
      const hy = hazeY[i] + 0.55 + Math.pow(u, 0.75) * 2.4;
      const rad = hazeR0[i] + (hazeR1[i] - hazeR0[i]) * Math.pow(u, 0.65);
      const env = Math.min(1, u * 5.0) * Math.pow(1 - u, 1.15);
      const mechD2 = (hx - avoidMechX) * (hx - avoidMechX) + (hz - avoidMechZ) * (hz - avoidMechZ);
      const mechClear = mechD2 < 36.0 ? (0.32 + 0.68 * (mechD2 / 36.0)) : 1.0;
      const alphaCode = 0.26 + 0.72 * env * mechClear;
      const gFade = hazeGlow[i] * Math.max(0, 1 - u * 2.4);
      putBillboard(smokeMesh, hx, hy, hz, rad, rad * 0.62, i * 0.83 + u * 0.35, gFade * 0.85, gFade * 0.22, alphaCode);
    }

    // 阵亡燃料罐殉爆火球 + 蘑菇黑烟团
    for (let i = 0; i < pulses; i++) {
      const b = bursts[i];
      if (b.age >= 1 || (b.age += dt / 1.15) >= 1) continue;
      const t = b.age;
      const expand = Math.sin(Math.PI * Math.pow(t, 0.55));
      const r = b.r * expand * 0.56;
      const gy = ground(b.x, b.z, b.y);
      putDecal(decalMesh, b.x, gy + 0.08, b.z, b.r * (0.55 + 0.5 * t), b.r * (0.55 + 0.5 * t), i, 1.15 * (1 - t), 0.42 * (1 - t), 0.05);
      putBillboard(flameMesh, b.x, gy + 1.2 + b.r * 0.45 * t, b.z, r * 1.15, r * 1.15, t * 2.0, 1.18, 0.96 * (1 - t * 0.7), 0.35 * (1 - t));
      for (let j = 0; j < 9; j++) {
        const a = TAU * j / 9 + t * 0.6;
        const rr = r * (0.65 + 0.5 * (j % 2));
        putBillboard(flameMesh, b.x + Math.cos(a) * rr, gy + 0.9 + b.r * (0.22 + 0.42 * t), b.z + Math.sin(a) * rr,
          r * 0.72, r * 0.82, a, 1.12 * (1 - t * 0.45), 0.36 * (1 - t * 0.75), 0.03);
      }
      for (let k = 0; k < 12; k++) {
        const a = TAU * k / 12 + i;
        const sr = b.r * (0.28 + 0.55 * t);
        const sy = gy + 1.6 + b.r * (0.42 + 0.95 * t) + (k % 3) * 0.9;
        const glow = Math.max(0, 1 - t * 1.3);
        putBillboard(smokeMesh, b.x + Math.cos(a) * sr, sy, b.z + Math.sin(a) * sr,
          r * (0.95 + 0.65 * t), r * (0.95 + 0.65 * t), a, 0.95 * glow, 0.28 * glow, 0.04 * glow);
      }
    }

    for (let i = 0; i < meshes.length; i++) {
      const mesh = meshes[i];
      mesh.visible = mesh.count > 0;
      if (mesh.visible) mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearHaze();
    for (const mesh of meshes) {
      mesh.removeFromParent();
      mesh.dispose();
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  return {setStream, stopStream, triggerCookOffFx, emitHazePuff, clearHaze, setBurningTargets, step, dispose};
}
