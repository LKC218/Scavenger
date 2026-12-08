/**
 * Scavenger 空投伞具布料风场与极低空反推缓降渲染引擎（SCAV-75 V3 实拍写实 5 件套）：
 * 1. 方案 A 蜂窝空投货盘 + 四角/双侧 22° 反推火箭喷荚 + 双垂吊触地探杆（触地电火花引爆、弧形屈曲不穿地）；
 * 2. 极低空 ~0.50s 闭式前置硬刹暴燃 + 浓烟吞车穹顶 + 多瓣锯齿贴地尘锋（无科幻亮环）+ 焦土碎块 + 战车破烟驶出；
 * 3. G-11B 两段式错峰收口（郁金香滞留）→ M-21 割绳爆开与火工青烟；
 * 4. 24 瓣苹果蒂微内凹小泄压顶孔 + 十字加强拉带 + 中心下拉绳 + 群伞独立错相呼吸与软碰撞回弹；
 * 5. 触地瞬间汇流卸扣火工脱钩火花青烟 + 3 顶伞按迎/侧/背风投影实现非对称兜风 Verlet 塌陷与 Bayer 错峰溶解。
 *
 * 严格兼容 `/play` 540p HDR Bloom + OutputPass（`uLinearOutput` 双模式）与 9km Airbase 2m 真实地形高程。
 */

const DEG2RAD = Math.PI / 180;

export const AIRDROP_CANOPY_COLORS = Object.freeze({
  od: Object.freeze({
    main: [0.16, 0.24, 0.11],
    accent: [0.58, 0.34, 0.09],
    seam: [0.06, 0.08, 0.04],
  }),
  desert: Object.freeze({
    main: [0.46, 0.39, 0.26],
    accent: [0.36, 0.20, 0.09],
    seam: [0.15, 0.12, 0.07],
  }),
});

/**
 * 与 `src/程序化地图/程序化地形.mjs` 中 `wavePhase = x * 0.045 + z * 0.032` 同源一致的全图基准风向（~35.4°）。
 */
export const AIRDROP_WIND_DEFAULTS = Object.freeze({
  speedMps: 6.5,
  dirDeg: 35.4,
  gustStrength: 0.70,
  flutterGain: 1.00,
});

export const LAPES_SLIDE_DEFAULTS = Object.freeze({
  approachAglM: 5.0,
  approachSpeedMps: 42.0,
  extractSlideDistM: 22.0,
  slideDurationSec: 1.55,
  chuteTrailM: 8.2,
  fadeOutSec: 1.95,
  egressClimbDeg: 14,
  canopyMain: Object.freeze([0.88, 0.88, 0.85]),
  canopyAccent: Object.freeze([0.92, 0.34, 0.08]),
  canopySeam: Object.freeze([0.34, 0.24, 0.16]),
});

export const DROP_RIG_SPECS = Object.freeze({
  heavy: Object.freeze({
    tier: 'heavy',
    chuteCount: 3,
    chuteRadius: 3.5,
    chuteHeight: 2.7,
    rigLen: 14.5,
    splayAngle: 0.31,
    riserHeight: 4.4,
    drogueSec: 0.32,
    drogueFallMps: 32.0,
    inflateSec: 0.94,
    fallSpeed: 26.0,
    fireAlt: 4.6,
    kBrake: 2.40,
    vEnd: 1.6,
    plumeLen: 5.4,
    plumeRad: 0.64,
    swayAmp: 0.65,
    disreefDelays: Object.freeze([0.30, 0.40, 0.49]),
    palletDims: Object.freeze([4.3, 0.36, 7.6, 4]),
    probeMounts: Object.freeze([[-1.15, 0.06, 2.1], [1.15, 0.06, -2.1]]),
    slingAnchors: Object.freeze([[-1.95, 3.4], [1.95, 3.4], [-1.95, -3.4], [1.95, -3.4]]),
  }),
  medium: Object.freeze({
    tier: 'medium',
    chuteCount: 2,
    chuteRadius: 3.35,
    chuteHeight: 2.55,
    rigLen: 13.5,
    splayAngle: 0.30,
    riserHeight: 4.0,
    drogueSec: 0.32,
    drogueFallMps: 32.0,
    inflateSec: 0.94,
    fallSpeed: 24.0,
    fireAlt: 4.0,
    kBrake: 2.40,
    vEnd: 1.5,
    plumeLen: 4.5,
    plumeRad: 0.50,
    swayAmp: 0.90,
    disreefDelays: Object.freeze([0.34, 0.45]),
    palletDims: Object.freeze([3.2, 0.30, 6.4, 4]),
    probeMounts: Object.freeze([[-0.85, 0.06, 1.75], [0.85, 0.06, -1.75]]),
    slingAnchors: Object.freeze([[-1.45, 2.8], [1.45, 2.8], [-1.45, -2.8], [1.45, -2.8]]),
  }),
  light: Object.freeze({
    tier: 'light',
    chuteCount: 2,
    chuteRadius: 2.8,
    chuteHeight: 2.15,
    rigLen: 12.2,
    splayAngle: 0.27,
    riserHeight: 3.5,
    drogueSec: 0.32,
    drogueFallMps: 32.0,
    inflateSec: 0.94,
    fallSpeed: 22.0,
    fireAlt: 3.5,
    kBrake: 2.40,
    vEnd: 1.4,
    plumeLen: 3.8,
    plumeRad: 0.40,
    swayAmp: 1.15,
    disreefDelays: Object.freeze([0.34, 0.45]),
    palletDims: Object.freeze([2.7, 0.26, 5.1, 2]),
    probeMounts: Object.freeze([[-0.72, 0.06, 1.35], [0.72, 0.06, -1.35]]),
    slingAnchors: Object.freeze([[-1.2, 2.2], [1.2, 2.2], [-1.2, -2.2], [1.2, -2.2]]),
  }),
});

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function lerp(a, b, t) {
  return a + (b - a) * clamp(t, 0, 1);
}

export function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function resolveDropRigSpec(payloadClass = 'medium') {
  const key = String(payloadClass || 'medium').toLowerCase();
  if (key === 'heavy') return DROP_RIG_SPECS.heavy;
  if (key === 'light') return DROP_RIG_SPECS.light;
  return DROP_RIG_SPECS.medium;
}

/**
 * 纯规则：闭式前置硬刹反推燃烧时长（保证重/中/轻三档均在 0.45~0.55s 极低空短促暴燃落地）。
 */
export function computeRetroBurnDuration(altM, startSpdMps, rigSpec = DROP_RIG_SPECS.heavy) {
  const kBrake = Number(rigSpec?.kBrake) || 2.40;
  const vEnd = Number(rigSpec?.vEnd) || 1.5;
  const alt = Math.max(0.5, Number(altM) || Number(rigSpec?.fireAlt) || 4.6);
  const v0 = Math.max(vEnd + 1.0, Number(startSpdMps) || Number(rigSpec?.fallSpeed) || 24.0);
  return Math.max(0.18, alt / (vEnd + (v0 - vEnd) / (kBrake + 1)));
}

/**
 * 纯规则：计算地面载具从尾舱离机至探杆反推触地全段总耗时（用于 ETA 与兵牌倒计时同步）。
 */
export function computeChuteDropDurationSec(dropAltM = 95, rigSpec = DROP_RIG_SPECS.heavy, retroEnabled = true) {
  const alt = Math.max(20, (Number(dropAltM) || 95) - 1.8);
  const drogueSec = Number(rigSpec?.drogueSec) || 0.32;
  const drogueFall = Number(rigSpec?.drogueFallMps) || 32.0;
  const inflateSec = Number(rigSpec?.inflateSec) || 0.94;
  const fallSpeed = Number(rigSpec?.fallSpeed) || 26.0;
  const fireAlt = retroEnabled ? (Number(rigSpec?.fireAlt) || 4.6) : 0;

  const drogueDrop = drogueSec * drogueFall;
  const avgInflateFall = (drogueFall + fallSpeed) * 0.5;
  const inflateDrop = inflateSec * avgInflateFall;
  const descentDist = Math.max(0, alt - drogueDrop - inflateDrop - fireAlt);
  const descentSec = descentDist / Math.max(8, fallSpeed);
  const retroSec = retroEnabled ? computeRetroBurnDuration(fireAlt, fallSpeed, rigSpec) : 0;
  return drogueSec + inflateSec + descentSec + retroSec;
}

export function sampleAirdropWind(x, y, z, t, windCfg = AIRDROP_WIND_DEFAULTS) {
  const dirDeg = Number.isFinite(windCfg?.dirDeg) ? windCfg.dirDeg : AIRDROP_WIND_DEFAULTS.dirDeg;
  const baseSpeed = Number.isFinite(windCfg?.speedMps) ? windCfg.speedMps : AIRDROP_WIND_DEFAULTS.speedMps;
  const gustStrength = Number.isFinite(windCfg?.gustStrength) ? windCfg.gustStrength : AIRDROP_WIND_DEFAULTS.gustStrength;
  const rad = dirDeg * DEG2RAD;
  const bx = Math.cos(rad);
  const bz = Math.sin(rad);
  const altScale = 1.0 + 0.55 * clamp(y / 90.0, 0, 1);
  const gustWave = 1.0 + gustStrength * (
    0.55 * Math.sin(t * 1.15 - (x * bx + z * bz) * 0.045)
    + 0.45 * Math.sin(t * 2.1 - x * 0.03 + z * 0.025)
  );
  const spd = Math.max(0, baseSpeed * altScale * Math.max(0.2, gustWave));
  return { x: bx * spd, y: 0, z: bz * spd, dirX: bx, dirZ: bz, speed: spd };
}

export function getChuteMounting(rigSpec, idx) {
  const n = rigSpec?.chuteCount || 2;
  const splay = Number(rigSpec?.splayAngle) || 0.30;
  if (n === 3) {
    const az = (idx * 2 * Math.PI) / 3 + 0.25;
    return { ax: Math.cos(az) * splay, az: Math.sin(az) * splay, azRad: az };
  }
  const az = idx === 0 ? 0 : Math.PI;
  return { ax: Math.cos(az) * splay, az: Math.sin(az) * splay, azRad: az };
}

const CANOPY_RINGS = 11;
const CANOPY_SEGS = 48;
const VERLET_RINGS = 6;
const VERLET_SEGS = 12;

/**
 * 构建 24 瓣苹果蒂微内凹小泄压顶孔几何模板数据（纯 TypedArray，供共享静态网格与 Verlet 双线性插值共用）。
 */
export function buildGoreCanopyGeometryData(radius = 3.5, height = 2.65, withDimple = true) {
  const cols = CANOPY_SEGS + 1;
  const rows = CANOPY_RINGS + 1;
  const basePos = new Float32Array(rows * cols * 3);
  const baseNorm = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);

  const evalPt = (u, v) => {
    const theta = u * Math.PI * 2;
    const phi = lerp(0.08, Math.PI * 0.53, v);
    const goreWave = Math.abs(Math.sin(theta * 12.0));
    const bulge = 1.0 + 0.088 * Math.pow(goreWave, 0.75) * Math.sin(v * Math.PI);
    const tuck = 1.0 - 0.06 * smoothstep(0.78, 1.0, v);
    const r = Math.sin(phi) * radius * bulge * tuck;
    const apexDimple = withDimple
      ? -0.58 * Math.pow(1.0 - smoothstep(0.0, 0.34, v), 1.80) * (height / 2.65)
      : 0;
    const skirtScallop = (goreWave - 0.5) * 0.14 * smoothstep(0.65, 1.0, v);
    const y = (Math.cos(phi) - Math.cos(Math.PI * 0.53)) * height + apexDimple + skirtScallop;
    return [Math.cos(theta) * r, y, Math.sin(theta) * r];
  };

  for (let r = 0; r < rows; r += 1) {
    const v = r / CANOPY_RINGS;
    for (let s = 0; s < cols; s += 1) {
      const u = s / CANOPY_SEGS;
      const idx = r * cols + s;
      const pt = evalPt(u, v);
      basePos[idx * 3] = pt[0];
      basePos[idx * 3 + 1] = pt[1];
      basePos[idx * 3 + 2] = pt[2];
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;

      const du = 0.004;
      const dv = 0.01;
      const pu = evalPt(u + du, v);
      const pv = evalPt(u, Math.min(1, v + dv));
      const tx = pu[0] - pt[0];
      const ty = pu[1] - pt[1];
      const tz = pu[2] - pt[2];
      const bx = pv[0] - pt[0];
      const by = pv[1] - pt[1];
      const bz = pv[2] - pt[2];
      // du × dv 在外凸区天然朝外向上，在内凹苹果蒂碗内天然朝内向上，保持精确物理法线
      const nx = ty * bz - tz * by;
      const ny = tz * bx - tx * bz;
      const nz = tx * by - ty * bx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      baseNorm[idx * 3] = nx / nl;
      baseNorm[idx * 3 + 1] = ny / nl;
      baseNorm[idx * 3 + 2] = nz / nl;
    }
  }

  const apexPt = evalPt(0, 0);
  const indices = new Uint16Array(CANOPY_RINGS * CANOPY_SEGS * 6);
  let ptr = 0;
  for (let r = 0; r < CANOPY_RINGS; r += 1) {
    for (let s = 0; s < CANOPY_SEGS; s += 1) {
      const a = r * cols + s;
      const b = a + cols;
      const c = b + 1;
      const d = a + 1;
      indices[ptr++] = a;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  return {
    basePos,
    baseNorm,
    uvs,
    indices,
    radius,
    height,
    rows,
    cols,
    apexY: apexPt[1],
  };
}

/**
 * 与 GPU 伞盖顶点着色器严格同源的裙边解析求值器，确保 16 根伞绳与裙边零脱节。
 */
export function evalCanopyHemLocal(tplData, theta, stateParams) {
  const {
    localWindDirX,
    localWindDirZ,
    windStrength,
    time,
    flutterGain,
    inflate,
    reef,
    unloadArch,
    seed,
  } = stateParams;
  const radProfile = lerp(1.0, 0.21, reef);
  const spread = inflate * radProfile;
  const baseR = Math.sin(Math.PI * 0.53) * tplData.radius * 0.94;
  const goreWave = Math.abs(Math.sin(theta * 12.0));
  const skirtScallop = (goreWave - 0.5) * 0.14;
  const r0 = baseR * spread * (1.0 - unloadArch * 0.11);
  const rx = Math.cos(theta);
  const rz = Math.sin(theta);
  let px = rx * r0;
  let pz = rz * r0;
  let py = skirtScallop + unloadArch * 0.62;

  const windDot = rx * localWindDirX + rz * localWindDirZ;
  const pressIndent = -Math.max(0, -windDot) * windStrength * 0.08;
  const downwindBulge = Math.max(0, windDot) * windStrength * 0.06;
  const hemWave = (
    Math.sin(theta * 5.0 - time * 9.5 + seed) * 0.60
    + Math.sin(theta * 9.0 + time * 14.0 + seed * 1.7) * 0.40
  ) * (0.045 + windStrength * 0.055) * flutterGain;
  const verticalFlutter = Math.cos(theta * 5.0 - time * 10.5 + seed) * (0.04 + windStrength * 0.04) * flutterGain;
  const rDisp = pressIndent + downwindBulge + hemWave;
  px += rx * rDisp;
  pz += rz * rDisp;
  py += verticalFlutter;
  return [px, py, pz];
}

// ==================== 几何体辅助与方案 A 蜂窝货盘构建 ====================
function pushBox(verts, norms, cols, cx, cy, cz, wx, wy, wz, col, slopeTopZ = 0) {
  const hx = wx * 0.5;
  const hy = wy * 0.5;
  const hz = wz * 0.5;
  const p = [
    [cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz],
    [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz],
    [cx - hx, cy + hy, cz - hz + slopeTopZ], [cx + hx, cy + hy, cz - hz + slopeTopZ],
    [cx + hx, cy + hy, cz + hz - slopeTopZ], [cx - hx, cy + hy, cz + hz - slopeTopZ],
  ];
  const faces = [
    [4, 5, 6, 7, 1.06],
    [3, 2, 1, 0, 0.58],
    [7, 6, 2, 3, 0.94],
    [5, 4, 0, 1, 0.80],
    [6, 5, 1, 2, 0.88],
    [4, 7, 3, 0, 0.82],
  ];
  for (const [i0, i1, i2, i3, shade] of faces) {
    const a = p[i0];
    const b = p[i1];
    const c = p[i2];
    const d = p[i3];
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;
    const cr = col[0] * shade;
    const cg = col[1] * shade;
    const cb = col[2] * shade;
    for (const pt of [a, b, c, a, c, d]) {
      verts.push(pt[0], pt[1], pt[2]);
      norms.push(nx, ny, nz);
      cols.push(cr, cg, cb);
    }
  }
}

function buildPalletGeometry(THREE, rigSpec) {
  const [pw, ph, pz, podCnt] = rigSpec.palletDims;
  const v = [];
  const n = [];
  const c = [];
  pushBox(v, n, c, 0, ph * 0.5, 0, pw, ph, pz, [0.24, 0.22, 0.18]);
  pushBox(v, n, c, 0, ph + 0.05, 0, pw * 0.92, 0.10, pz * 0.94, [0.38, 0.29, 0.14]);
  const offsets = podCnt === 4
    ? [[-pw * 0.52, pz * 0.42], [pw * 0.52, pz * 0.42], [-pw * 0.52, -pz * 0.42], [pw * 0.52, -pz * 0.42]]
    : [[-pw * 0.52, 0], [pw * 0.52, 0]];
  for (const [px, oz] of offsets) {
    pushBox(v, n, c, px, ph + 0.25, oz, 0.34, 0.58, 0.34, [0.13, 0.15, 0.17]);
    pushBox(v, n, c, px * 1.04, ph + 0.48, oz, 0.22, 0.12, 0.22, [0.68, 0.44, 0.12]);
  }
  for (const [mx, my, mz] of rigSpec.probeMounts) {
    pushBox(v, n, c, mx, my + 0.06, mz, 0.26, 0.16, 0.26, [0.16, 0.18, 0.20]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  return { geo, podOffsets: offsets, palletY: ph + 0.12 };
}

// ==================== 共享 GLSL 输出段（与 写实爆炸特效.mjs 线性 HDR / sRGB 管线完全同源） ====================
const GLSL_FINALIZE_COLOR = `
  vec3 airdropAcesFilm(vec3 x) {
    x *= 1.05;
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }
  vec4 finalizeAirdropColor(vec3 linCol, float alpha, float linearOut) {
    if (linearOut > 0.5) {
      return vec4(linCol, alpha);
    }
    vec3 mapped = pow(airdropAcesFilm(linCol), vec3(1.0 / 2.2));
    return vec4(mapped, alpha);
  }
`;

const CANOPY_VERT_SHADER = /* glsl */ `
  uniform float uUseVerlet;
  uniform vec2 uLocalWindDir;
  uniform float uWindStrength;
  uniform float uTime;
  uniform float uFlutterGain;
  uniform float uInflate;
  uniform float uReef;
  uniform float uUnloadArch;
  uniform float uPhaseSeed;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  float smooth01(float e0, float e1, float x) {
    float t = clamp((x - e0) / max(1e-6, e1 - e0), 0.0, 1.0);
    return t * t * (3.0 - 2.0 * t);
  }

  void main() {
    vec3 pos = position;
    vec3 norm = normalize(normal);
    float v = uv.y;
    float theta = uv.x * 6.28318530718;

    if (uUseVerlet < 0.5) {
      float radProfile = mix(1.0, 0.21 + 0.50 * (1.0 - v), uReef);
      float spread = uInflate * radProfile;
      pos.xz *= spread;
      pos.y = mix(pos.y * (1.28 - 0.28 * v), pos.y, clamp(uInflate, 0.0, 1.0));

      pos.y += uUnloadArch * (0.62 + 0.30 * (1.0 - v));
      pos.xz *= (1.0 - uUnloadArch * 0.11 * v);

      vec2 radDir = vec2(cos(theta), sin(theta));
      float windDot = dot(radDir, uLocalWindDir);
      float pressIndent = -max(0.0, -windDot) * uWindStrength * 0.08 * smooth01(0.15, 0.95, v);
      float downwindBulge = max(0.0, windDot) * uWindStrength * 0.06 * smooth01(0.20, 1.0, v);

      float goreBreath = sin(uTime * 4.2 + uPhaseSeed + theta * 2.0 + v * 3.1) * 0.035;
      float hemWave = (
        sin(theta * 5.0 - uTime * 9.5 + uPhaseSeed) * 0.60
        + sin(theta * 9.0 + uTime * 14.0 + uPhaseSeed * 1.7) * 0.40
      ) * (0.045 + uWindStrength * 0.055) * uFlutterGain * smooth01(0.45, 1.0, v);
      float verticalFlutter = cos(theta * 5.0 - uTime * 10.5 + uPhaseSeed)
        * (0.04 + uWindStrength * 0.04) * uFlutterGain * smooth01(0.50, 1.0, v);

      float rDisp = pressIndent + downwindBulge + goreBreath * smooth01(0.25, 0.90, v) + hemWave;
      pos.xz += radDir * rDisp;
      pos.y += verticalFlutter;

      vec3 tanTheta = vec3(-sin(theta), 0.0, cos(theta));
      float dWave = cos(theta * 5.0 - uTime * 9.5 + uPhaseSeed) * 0.35 * smooth01(0.45, 1.0, v) * uFlutterGain;
      norm = normalize(norm + tanTheta * dWave + vec3(0.0, pressIndent * 0.6, 0.0));
    }

    vec4 wp = modelMatrix * vec4(pos, 1.0);
    vWorldPos = wp.xyz;
    vNormalW = normalize(mat3(modelMatrix) * norm);
    vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CANOPY_FRAG_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uColorMain;
  uniform vec3 uColorAccent;
  uniform vec3 uColorSeam;
  uniform float uBayerFade;
  uniform float uLinearOutput;
  varying vec3 vNormalW;
  varying vec3 vWorldPos;
  varying vec2 vUv;

  ${GLSL_FINALIZE_COLOR}

  float bayer4x4(vec2 fragCoord) {
    vec2 p = mod(floor(fragCoord), 4.0);
    float bit0x = mod(p.x, 2.0);
    float bit0y = mod(p.y, 2.0);
    float bit1x = floor(p.x * 0.5);
    float bit1y = floor(p.y * 0.5);
    float xor0 = abs(bit0x - bit0y);
    float xor1 = abs(bit1x - bit1y);
    float idx = xor0 * 8.0 + bit0y * 4.0 + xor1 * 2.0 + bit1y;
    return (idx + 0.5) / 16.0;
  }

  void main() {
    if (uBayerFade < 0.999) {
      if (bayer4x4(gl_FragCoord.xy) > uBayerFade) discard;
    }

    vec3 N = normalize(vNormalW);
    if (!gl_FrontFacing) N = -N;
    vec3 V = normalize(cameraPosition - vWorldPos);

    float u = vUv.x;
    float v = vUv.y;
    float goreIdx = floor(u * 24.0);
    float goreLocal = fract(u * 24.0);
    float seamRadial = smoothstep(0.06, 0.015, min(goreLocal, 1.0 - goreLocal));
    float apexReinforce = smoothstep(0.085, 0.018, v);
    float seamRing = max(
      apexReinforce,
      max(
        smoothstep(0.022, 0.006, abs(v - 0.34)),
        max(smoothstep(0.022, 0.006, abs(v - 0.67)), smoothstep(0.032, 0.010, 1.0 - v))
      )
    );
    float seam = max(seamRadial, seamRing);

    float isAccent = (goreIdx >= 2.0 && goreIdx <= 4.0) ? 1.0 : 0.0;
    float ripstop = sin(u * 384.0) * sin(v * 144.0) * 0.018;
    vec3 fabricCol = mix(uColorMain, uColorAccent, isAccent) + ripstop;
    fabricCol = mix(fabricCol, uColorSeam, seam * 0.85);

    float ndl = max(dot(N, uSunDir), 0.0);
    float wrapNdl = max(0.0, (dot(N, uSunDir) + 0.35) / 1.35);
    float backScatter = pow(max(dot(V, -uSunDir), 0.0), 2.3) * (0.28 + 0.72 * (1.0 - ndl));
    vec3 skyAmb = mix(vec3(0.24, 0.28, 0.34), vec3(0.42, 0.50, 0.62), N.y * 0.5 + 0.5);
    float apexDimpleAo = mix(0.64, 1.0, smoothstep(0.0, 0.24, v));
    float interiorAo = gl_FrontFacing ? apexDimpleAo : mix(0.54, 0.90, v);

    vec3 lit = fabricCol * interiorAo * (skyAmb * 0.68 + vec3(1.16, 1.06, 0.90) * wrapNdl);
    lit += fabricCol * vec3(1.18, 0.90, 0.52) * backScatter * 0.54 * interiorAo;
    float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
    lit += fabricCol * fres * 0.10;

    gl_FragColor = finalizeAirdropColor(lit, 1.0, uLinearOutput);
  }
`;

const FX_VERT_SHADER = /* glsl */ `
  attribute vec4 aCol;
  varying vec4 vCol;
  varying vec2 vUv;
  void main() {
    vCol = aCol;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FX_FRAG_SHADER = /* glsl */ `
  uniform float uMode;
  uniform float uTime;
  uniform float uLinearOutput;
  varying vec4 vCol;
  varying vec2 vUv;

  ${GLSL_FINALIZE_COLOR}

  void main() {
    float alpha = vCol.a;
    vec3 rgb = vCol.rgb;
    if (uMode < 0.5) {
      vec2 q = vUv * 2.0 - 1.0;
      float r2 = dot(q, q);
      float ang = atan(q.y, q.x + 1e-5);
      float radEdge = smoothstep(0.0, 0.25, r2);
      float lump = (0.10 * sin(ang * 3.0 + uTime * 0.6) + 0.06 * cos(ang * 5.0 - ang * 2.0)) * radEdge;
      float d = sqrt(r2) * 1.18 + lump * 0.82;
      float boxFade = smoothstep(0.99, 0.78, max(abs(q.x), abs(q.y)));
      float puff = smoothstep(1.0, 0.36, d) * boxFade;
      vec3 sn = normalize(vec3(q.x, q.y, sqrt(max(0.06, 1.0 - min(r2, 0.98)))));
      float topLit = max(dot(sn, normalize(vec3(-0.55, 0.78, 0.35))), 0.0);
      float lightMix = clamp(topLit * 0.72 + (q.y * 0.5 + 0.5) * 0.28, 0.0, 1.0);
      rgb = mix(rgb * 0.45, rgb * 1.24, lightMix);
      alpha *= puff;
    } else if (uMode < 2.5) {
      float across = abs(vUv.x - 0.5) * 2.0;
      float axial = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.25, vUv.y);
      float core = exp(-across * across * 5.2) * smoothstep(1.0, 0.15, across) * axial;
      alpha *= core;
      rgb *= (0.95 + 0.45 * core);
    } else if (uMode < 3.5) {
      float rad = abs(vUv.x - 0.5) * 2.0;
      float radial = exp(-rad * rad * 3.4) * smoothstep(1.0, 0.20, rad);
      float axial = smoothstep(0.0, 0.06, vUv.y) * pow(max(0.0, 1.0 - vUv.y), 1.05);
      float wave = max(0.0, sin((vUv.y * 14.0 - uTime * 36.0) * 3.14159265));
      float mach = 0.76 + 0.48 * pow(wave, 2.0) * (1.0 - vUv.y);
      float heat = radial * axial * mach;
      alpha *= heat;
      rgb *= (0.90 + 0.32 * mach);
    } else if (uMode < 4.5) {
      float d = length(vUv - 0.5) * 2.0;
      float flash = exp(-d * d * 3.2) * smoothstep(1.0, 0.08, d);
      alpha *= flash;
      rgb *= (1.05 + 0.60 * flash);
    } else {
      vec2 q = vUv * 2.0 - 1.0;
      float ang = atan(q.y, q.x + 1e-5);
      float poly = 0.72 + 0.22 * cos(ang * 3.0 + 0.6) + 0.12 * sin(ang * 5.0 - 0.4);
      float d = length(q) / poly;
      if (d > 1.0) discard;
      float shade = 0.68 + 0.46 * clamp(q.y * 0.5 + 0.5, 0.0, 1.0);
      rgb *= shade;
      alpha *= smoothstep(1.0, 0.78, d);
    }
    if (alpha < 0.005) discard;
    gl_FragColor = finalizeAirdropColor(rgb, alpha, uLinearOutput);
  }
`;

const GROUND_DECAL_VERT_SHADER = /* glsl */ `
  attribute vec2 aRelXZ;
  varying vec2 vRelXZ;
  void main() {
    vRelXZ = aRelXZ;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GROUND_DECAL_FRAG_SHADER = /* glsl */ `
  uniform vec2 uDustFront;   // radius, strength
  uniform vec2 uScorchMark;  // radius, strength
  uniform vec2 uRocketGlow;  // radius, strength
  uniform float uTime;
  uniform float uLinearOutput;
  varying vec2 vRelXZ;

  ${GLSL_FINALIZE_COLOR}

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    float distS = length(vRelXZ);
    float ang = atan(vRelXZ.y, vRelXZ.x + 1e-5);
    float micro = noise2(vRelXZ * 0.65);

    vec3 outCol = vec3(0.0);
    float outAlpha = 0.0;

    if (uScorchMark.y > 0.001) {
      float lobeSc = 1.0 + 0.22 * sin(ang * 4.0 + 0.4) + 0.14 * micro;
      float dSc = distS / max(0.8, uScorchMark.x * lobeSc);
      float scorch = exp(-dSc * dSc * 2.1) * smoothstep(1.35, 0.15, dSc) * (0.65 + 0.35 * micro);
      outCol = mix(outCol, vec3(0.025, 0.023, 0.021), 1.0);
      outAlpha = max(outAlpha, scorch * uScorchMark.y);
    }

    if (uDustFront.y > 0.001) {
      float jag = 0.24 * sin(ang * 5.0 + 0.7) * cos(ang * 3.0 - 0.4)
                + 0.14 * (noise2(vec2(ang * 3.2, 1.7 + distS * 0.18)) - 0.5) * 2.0
                + 0.08 * sin(ang * 11.0 - uTime * 4.0);
      float targetR = max(1.4, uDustFront.x * (1.0 + jag));
      float bandW = mix(0.85, 1.85, clamp(uDustFront.x / 16.0, 0.0, 1.0));
      float dustBand = exp(-pow((distS - targetR) / max(0.45, bandW), 2.0)) * uDustFront.y;
      float innerWake = smoothstep(targetR + 0.6, targetR * 0.45, distS) * smoothstep(0.5, targetR * 0.45, distS) * uDustFront.y * 0.42;
      float mask = clamp(dustBand * 0.58 + innerWake * 0.34, 0.0, 0.72);
      vec3 dustCol = vec3(0.24, 0.20, 0.15);
      outCol = mix(outCol, dustCol, mask / max(0.001, outAlpha + mask));
      outAlpha = max(outAlpha, mask);
    }

    if (uRocketGlow.y > 0.001) {
      float dg = distS / max(1.0, uRocketGlow.x);
      float glow = exp(-dg * dg * 2.1) * uRocketGlow.y * 0.55;
      outCol += vec3(1.25, 0.50, 0.12) * glow;
      outAlpha = max(outAlpha, clamp(glow * 0.65, 0.0, 0.68));
    }

    float edgeFade = smoothstep(15.6, 11.5, max(abs(vRelXZ.x), abs(vRelXZ.y)));
    outAlpha *= edgeFade;
    if (outAlpha < 0.005) discard;
    gl_FragColor = finalizeAirdropColor(outCol, outAlpha, uLinearOutput);
  }
`;

// ==================== 共享动态批渲染构建工具 ====================
function createDynamicFxBatch(THREE, { maxQuads, modeFloat, additive, renderOrder, linearOutput }) {
  const maxVerts = maxQuads * 6;
  const pos = new Float32Array(maxVerts * 3);
  const col = new Float32Array(maxVerts * 4);
  const uv = new Float32Array(maxVerts * 2);

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(pos, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(col, 4);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  const uvAttr = new THREE.BufferAttribute(uv, 2);
  uvAttr.setUsage(THREE.DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('aCol', colAttr);
  geo.setAttribute('uv', uvAttr);
  geo.setDrawRange(0, 0);

  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMode: { value: modeFloat },
      uTime: { value: 0 },
      uLinearOutput: { value: linearOutput ? 1.0 : 0.0 },
    },
    vertexShader: FX_VERT_SHADER,
    fragmentShader: FX_FRAG_SHADER,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = `airdrop_fx_mode_${modeFloat}`;
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;
  mesh.visible = false;

  return { mesh, geo, mat, pos, col, uv, posAttr, colAttr, uvAttr, maxVerts, count: 0 };
}

function pushQuadToBatch(batch, center, size, rgba, camRight, camUp, rotRad = 0) {
  if (batch.count + 6 > batch.maxVerts) return;
  const cs = rotRad === 0 ? 1 : Math.cos(rotRad);
  const sn = rotRad === 0 ? 0 : Math.sin(rotRad);
  const rx = (camRight[0] * cs + camUp[0] * sn) * size;
  const ry = (camRight[1] * cs + camUp[1] * sn) * size;
  const rz = (camRight[2] * cs + camUp[2] * sn) * size;
  const ux = (-camRight[0] * sn + camUp[0] * cs) * size;
  const uy = (-camRight[1] * sn + camUp[1] * cs) * size;
  const uz = (-camRight[2] * sn + camUp[2] * cs) * size;

  const corners = [
    [center[0] - rx - ux, center[1] - ry - uy, center[2] - rz - uz, 0, 0],
    [center[0] + rx - ux, center[1] + ry - uy, center[2] + rz - uz, 1, 0],
    [center[0] + rx + ux, center[1] + ry + uy, center[2] + rz + uz, 1, 1],
    [center[0] - rx + ux, center[1] - ry + uy, center[2] - rz + uz, 0, 1],
  ];
  const order = [0, 1, 2, 0, 2, 3];
  for (let k = 0; k < 6; k += 1) {
    const q = corners[order[k]];
    const i = batch.count;
    batch.pos[i * 3] = q[0];
    batch.pos[i * 3 + 1] = q[1];
    batch.pos[i * 3 + 2] = q[2];
    batch.col[i * 4] = rgba[0];
    batch.col[i * 4 + 1] = rgba[1];
    batch.col[i * 4 + 2] = rgba[2];
    batch.col[i * 4 + 3] = rgba[3];
    batch.uv[i * 2] = q[3];
    batch.uv[i * 2 + 1] = q[4];
    batch.count += 1;
  }
}

function pushPlumeToBatch(batch, origin, dir, len, radTop, radTip, colRoot, colTip, camPos) {
  const end = [origin[0] + dir[0] * len, origin[1] + dir[1] * len, origin[2] + dir[2] * len];
  const mid = [(origin[0] + end[0]) * 0.5, (origin[1] + end[1]) * 0.5, (origin[2] + end[2]) * 0.5];
  const vx = camPos[0] - mid[0];
  const vy = camPos[1] - mid[1];
  const vz = camPos[2] - mid[2];
  let sx = dir[1] * vz - dir[2] * vy;
  let sy = dir[2] * vx - dir[0] * vz;
  let sz = dir[0] * vy - dir[1] * vx;
  const sl = Math.hypot(sx, sy, sz) || 1;
  sx /= sl;
  sy /= sl;
  sz /= sl;

  let ax = dir[1] * sz - dir[2] * sy;
  let ay = dir[2] * sx - dir[0] * sz;
  let az = dir[0] * sy - dir[1] * sx;
  const al = Math.hypot(ax, ay, az) || 1;
  ax /= al;
  ay /= al;
  az /= al;

  const bases = [[sx, sy, sz], [ax, ay, az]];
  for (let b = 0; b < 2; b += 1) {
    if (batch.count + 6 > batch.maxVerts) return;
    const bs = bases[b];
    const pts = [
      [origin[0] - bs[0] * radTop, origin[1] - bs[1] * radTop, origin[2] - bs[2] * radTop, colRoot, 0, 0],
      [origin[0] + bs[0] * radTop, origin[1] + bs[1] * radTop, origin[2] + bs[2] * radTop, colRoot, 1, 0],
      [end[0] + bs[0] * radTip, end[1] + bs[1] * radTip, end[2] + bs[2] * radTip, colTip, 1, 1],
      [origin[0] - bs[0] * radTop, origin[1] - bs[1] * radTop, origin[2] - bs[2] * radTop, colRoot, 0, 0],
      [end[0] + bs[0] * radTip, end[1] + bs[1] * radTip, end[2] + bs[2] * radTip, colTip, 1, 1],
      [end[0] - bs[0] * radTip, end[1] - bs[1] * radTip, end[2] - bs[2] * radTip, colTip, 0, 1],
    ];
    for (let k = 0; k < 6; k += 1) {
      const q = pts[k];
      const i = batch.count;
      batch.pos[i * 3] = q[0];
      batch.pos[i * 3 + 1] = q[1];
      batch.pos[i * 3 + 2] = q[2];
      batch.col[i * 4] = q[3][0];
      batch.col[i * 4 + 1] = q[3][1];
      batch.col[i * 4 + 2] = q[3][2];
      batch.col[i * 4 + 3] = q[3][3];
      batch.uv[i * 2] = q[4];
      batch.uv[i * 2 + 1] = q[5];
      batch.count += 1;
    }
  }
}

function flushDynamicFxBatch(batch, nowSec, linearOutput) {
  batch.mat.uniforms.uTime.value = nowSec;
  batch.mat.uniforms.uLinearOutput.value = linearOutput ? 1.0 : 0.0;
  if (batch.count <= 0) {
    batch.mesh.visible = false;
    batch.geo.setDrawRange(0, 0);
    return;
  }
  batch.mesh.visible = true;
  batch.posAttr.needsUpdate = true;
  batch.colAttr.needsUpdate = true;
  batch.uvAttr.needsUpdate = true;
  batch.geo.setDrawRange(0, batch.count);
  batch.count = 0;
}

// ==================== Verlet 触地降落伞物理池 ====================
function createVerletChute() {
  const cols = VERLET_SEGS + 1;
  const rows = VERLET_RINGS + 1;
  const nPts = rows * cols;
  const pos = new Float32Array(nPts * 3);
  const prev = new Float32Array(nPts * 3);
  const constraints = [];
  for (let r = 0; r < rows; r += 1) {
    for (let s = 0; s < cols - 1; s += 1) {
      constraints.push({ a: r * cols + s, b: r * cols + s + 1, rest: 0, stiff: 0.65 });
    }
  }
  for (let r = 0; r < rows - 1; r += 1) {
    for (let s = 0; s < cols; s += 1) {
      constraints.push({ a: r * cols + s, b: (r + 1) * cols + s, rest: 0, stiff: 0.85 });
    }
  }
  return {
    active: false,
    pos,
    prev,
    constraints,
    rows,
    cols,
    nPts,
    ageSec: 0,
    collapseDelay: 0,
    gravScale: 1.0,
    scoopLift: 0.8,
    dragMult: 1.0,
    bayerDelay: 0.2,
  };
}

function initVerletFromChute(vc, tplData, mat4Els, wind, asymSpec) {
  vc.active = true;
  vc.ageSec = 0;
  vc.collapseDelay = asymSpec.collapseDelay;
  vc.gravScale = asymSpec.gravScale;
  vc.scoopLift = asymSpec.scoopLift;
  vc.dragMult = asymSpec.dragMult;
  vc.bayerDelay = asymSpec.bayerDelay;

  const m = mat4Els;
  const kickImpulse = 0.045 + asymSpec.dragMult * 0.045;
  for (let r = 0; r < vc.rows; r += 1) {
    const rv = r / VERLET_RINGS;
    const srcR = Math.round(rv * CANOPY_RINGS);
    for (let s = 0; s < vc.cols; s += 1) {
      const sv = s / VERLET_SEGS;
      const srcS = Math.round(sv * CANOPY_SEGS);
      const srcIdx = (srcR * tplData.cols + srcS) * 3;
      const lx = tplData.basePos[srcIdx];
      const ly = tplData.basePos[srcIdx + 1];
      const lz = tplData.basePos[srcIdx + 2];
      const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
      const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
      const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
      const i3 = (r * vc.cols + s) * 3;
      vc.pos[i3] = wx;
      vc.pos[i3 + 1] = wy;
      vc.pos[i3 + 2] = wz;
      vc.prev[i3] = wx - wind.dirX * kickImpulse;
      vc.prev[i3 + 1] = wy + (asymSpec.scoopLift > 1.0 ? 0.025 : 0.005);
      vc.prev[i3 + 2] = wz - wind.dirZ * kickImpulse;
    }
  }
  for (let ci = 0; ci < vc.constraints.length; ci += 1) {
    const c = vc.constraints[ci];
    const ia = c.a * 3;
    const ib = c.b * 3;
    c.rest = Math.hypot(vc.pos[ia] - vc.pos[ib], vc.pos[ia + 1] - vc.pos[ib + 1], vc.pos[ia + 2] - vc.pos[ib + 2]);
  }
}

function stepVerletChute(vc, dt, t, windCfg, groundYAt) {
  if (!vc.active) return;
  vc.ageSec += dt;
  const damp = 0.965;
  const isHolding = vc.ageSec < vc.collapseDelay;
  const grav = (isHolding ? -2.2 : -13.5 * vc.gravScale) * dt * dt;
  const rollFade = smoothstep(1.9, 0.25, vc.ageSec);
  for (let i = 0; i < vc.nPts; i += 1) {
    const i3 = i * 3;
    const vx = (vc.pos[i3] - vc.prev[i3]) * damp;
    const vy = (vc.pos[i3 + 1] - vc.prev[i3 + 1]) * damp;
    const vz = (vc.pos[i3 + 2] - vc.prev[i3 + 2]) * damp;
    vc.prev[i3] = vc.pos[i3];
    vc.prev[i3 + 1] = vc.pos[i3 + 1];
    vc.prev[i3 + 2] = vc.pos[i3 + 2];

    const px = vc.pos[i3];
    const py = vc.pos[i3 + 1];
    const pz = vc.pos[i3 + 2];
    const gy = groundYAt(px, pz);
    const hAbove = py - gy;
    const w = sampleAirdropWind(px, Math.max(0, hAbove), pz, t, windCfg);
    const lift = hAbove > 0.28
      ? (Math.sin(t * 7.5 + i * 0.9) * 1.4 + 2.4) * vc.scoopLift * rollFade * dt * dt
      : (vc.scoopLift > 1.1 && vc.ageSec < 1.55 ? 1.8 * rollFade * dt * dt : 0);
    const groundDrag = hAbove < 0.26 ? (0.18 + 0.14 * vc.dragMult) : 1.0;

    vc.pos[i3] += vx * groundDrag + w.x * 0.95 * vc.dragMult * dt * dt;
    vc.pos[i3 + 1] += vy + grav + lift;
    vc.pos[i3 + 2] += vz * groundDrag + w.z * 0.95 * vc.dragMult * dt * dt;

    if (vc.pos[i3 + 1] < gy + 0.08) {
      vc.pos[i3 + 1] = gy + 0.08;
    }
  }

  for (let iter = 0; iter < 4; iter += 1) {
    for (let r = 0; r < vc.rows; r += 1) {
      const i0 = (r * vc.cols) * 3;
      const iN = (r * vc.cols + vc.cols - 1) * 3;
      const mx = (vc.pos[i0] + vc.pos[iN]) * 0.5;
      const my = (vc.pos[i0 + 1] + vc.pos[iN + 1]) * 0.5;
      const mz = (vc.pos[i0 + 2] + vc.pos[iN + 2]) * 0.5;
      vc.pos[i0] = vc.pos[iN] = mx;
      vc.pos[i0 + 1] = vc.pos[iN + 1] = my;
      vc.pos[i0 + 2] = vc.pos[iN + 2] = mz;
    }
    for (let ci = 0; ci < vc.constraints.length; ci += 1) {
      const c = vc.constraints[ci];
      const ia = c.a * 3;
      const ib = c.b * 3;
      const dx = vc.pos[ib] - vc.pos[ia];
      const dy = vc.pos[ib + 1] - vc.pos[ia + 1];
      const dz = vc.pos[ib + 2] - vc.pos[ia + 2];
      const dist = Math.hypot(dx, dy, dz) || 1e-5;
      const corr = ((dist - c.rest) / dist) * 0.5 * c.stiff;
      vc.pos[ia] += dx * corr;
      vc.pos[ia + 1] += dy * corr;
      vc.pos[ia + 2] += dz * corr;
      vc.pos[ib] -= dx * corr;
      vc.pos[ib + 1] -= dy * corr;
      vc.pos[ib + 2] -= dz * corr;
    }
    for (let i = 0; i < vc.nPts; i += 1) {
      const i3 = i * 3;
      const gy = groundYAt(vc.pos[i3], vc.pos[i3 + 2]);
      if (vc.pos[i3 + 1] < gy + 0.08) vc.pos[i3 + 1] = gy + 0.08;
    }
  }
}

function writeVerletToGeometry(vc, tplData, dstGeo) {
  const posAttr = dstGeo.getAttribute('position');
  const normAttr = dstGeo.getAttribute('normal');
  const dst = posAttr.array;
  const nrm = normAttr.array;
  const dCols = tplData.cols;
  const dRows = tplData.rows;
  const sCols = vc.cols;
  const sRows = vc.rows;

  for (let r = 0; r < dRows; r += 1) {
    const fr = (r / (dRows - 1)) * (sRows - 1);
    const r0 = Math.min(sRows - 2, Math.floor(fr));
    const tr = fr - r0;
    for (let s = 0; s < dCols; s += 1) {
      const fs = (s / (dCols - 1)) * (sCols - 1);
      const s0 = Math.min(sCols - 2, Math.floor(fs));
      const ts = fs - s0;
      const i00 = (r0 * sCols + s0) * 3;
      const i10 = (r0 * sCols + s0 + 1) * 3;
      const i01 = ((r0 + 1) * sCols + s0) * 3;
      const i11 = ((r0 + 1) * sCols + s0 + 1) * 3;
      const o = (r * dCols + s) * 3;
      for (let k = 0; k < 3; k += 1) {
        const top = vc.pos[i00 + k] * (1 - ts) + vc.pos[i10 + k] * ts;
        const bot = vc.pos[i01 + k] * (1 - ts) + vc.pos[i11 + k] * ts;
        dst[o + k] = top * (1 - tr) + bot * tr;
      }
    }
  }

  nrm.fill(0);
  for (let r = 0; r < dRows - 1; r += 1) {
    for (let s = 0; s < dCols - 1; s += 1) {
      const ia = (r * dCols + s) * 3;
      const ib = ((r + 1) * dCols + s) * 3;
      const ic = ((r + 1) * dCols + s + 1) * 3;
      const id = (r * dCols + s + 1) * 3;
      const ux = dst[ib] - dst[ia];
      const uy = dst[ib + 1] - dst[ia + 1];
      const uz = dst[ib + 2] - dst[ia + 2];
      const vx = dst[ic] - dst[ia];
      const vy = dst[ic + 1] - dst[ia + 1];
      const vz = dst[ic + 2] - dst[ia + 2];
      const nx = uy * vz - uz * vy;
      const ny = uz * vx - ux * vz;
      const nz = ux * vy - uy * vx;
      nrm[ia] += nx; nrm[ia + 1] += ny; nrm[ia + 2] += nz;
      nrm[ib] += nx; nrm[ib + 1] += ny; nrm[ib + 2] += nz;
      nrm[ic] += nx; nrm[ic + 1] += ny; nrm[ic + 2] += nz;
      nrm[id] += nx; nrm[id + 1] += ny; nrm[id + 2] += nz;
    }
  }
  for (let i = 0; i < nrm.length; i += 3) {
    const l = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]) || 1;
    nrm[i] /= l;
    nrm[i + 1] /= l;
    nrm[i + 2] /= l;
  }
  posAttr.needsUpdate = true;
  normAttr.needsUpdate = true;
}

// ==================== 3D 空投伞具与低空反推总控渲染器 ====================
export class AirdropParachuteVfxSystem {
  constructor({
    THREE,
    root,
    support = null,
    linearOutput = false,
    sunDir = null,
    palette = 'od',
    retroEnabled = true,
    windConfig = null,
    getUnitWorldPos = null,
  } = {}) {
    this.THREE = THREE;
    this.root = root;
    this.support = support;
    this.linearOutput = Boolean(linearOutput);
    this.paletteKey = AIRDROP_CANOPY_COLORS[palette] ? palette : 'od';
    this.retroEnabled = retroEnabled !== false;
    this.windConfig = { ...AIRDROP_WIND_DEFAULTS, ...(windConfig || {}) };
    this.getUnitWorldPos = typeof getUnitWorldPos === 'function' ? getUnitWorldPos : null;

    this.sunDir = new THREE.Vector3(-0.85, 1.45, 0.55).normalize();
    if (sunDir) this.sunDir.copy(sunDir).normalize();

    this._vfxGroup = new THREE.Group();
    this._vfxGroup.name = 'airdrop_parachute_vfx_root';
    this.root.add(this._vfxGroup);

    // 共享模板数据与几何缓存
    this._drogueTplData = buildGoreCanopyGeometryData(1.35, 1.05, false);
    this._drogueGeo = this._makeStaticCanopyGeo(this._drogueTplData);

    this._canopyTplMap = {
      heavy: buildGoreCanopyGeometryData(3.5, 2.7, true),
      medium: buildGoreCanopyGeometryData(3.35, 2.55, true),
      light: buildGoreCanopyGeometryData(2.8, 2.15, true),
    };
    this._canopyStaticGeoMap = {
      heavy: this._makeStaticCanopyGeo(this._canopyTplMap.heavy),
      medium: this._makeStaticCanopyGeo(this._canopyTplMap.medium),
      light: this._makeStaticCanopyGeo(this._canopyTplMap.light),
    };
    this._palletAssetMap = {
      heavy: buildPalletGeometry(THREE, DROP_RIG_SPECS.heavy),
      medium: buildPalletGeometry(THREE, DROP_RIG_SPECS.medium),
      light: buildPalletGeometry(THREE, DROP_RIG_SPECS.light),
    };
    this._shadowGeo = new THREE.CircleGeometry(4.8, 18);
    this._shadowGeo.rotateX(-Math.PI * 0.5);

    // 全局共享动态伞绳 / 吊带 / 中心下拉绳 / 探杆三角带网格（1 DC）
    this._maxStrapVerts = 3200 * 3;
    this._strapPos = new Float32Array(this._maxStrapVerts * 3);
    this._strapNorm = new Float32Array(this._maxStrapVerts * 3);
    this._strapCol = new Float32Array(this._maxStrapVerts * 3);
    this._strapCount = 0;
    const strapGeo = new THREE.BufferGeometry();
    this._strapPosAttr = new THREE.BufferAttribute(this._strapPos, 3).setUsage(THREE.DynamicDrawUsage);
    this._strapNormAttr = new THREE.BufferAttribute(this._strapNorm, 3).setUsage(THREE.DynamicDrawUsage);
    this._strapColAttr = new THREE.BufferAttribute(this._strapCol, 3).setUsage(THREE.DynamicDrawUsage);
    strapGeo.setAttribute('position', this._strapPosAttr);
    strapGeo.setAttribute('normal', this._strapNormAttr);
    strapGeo.setAttribute('color', this._strapColAttr);
    strapGeo.setDrawRange(0, 0);
    this._strapGeo = strapGeo;
    this._strapMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });
    this._strapMesh = new THREE.Mesh(strapGeo, this._strapMat);
    this._strapMesh.name = 'airdrop_dynamic_straps_and_probes';
    this._strapMesh.frustumCulled = false;
    this._strapMesh.visible = false;
    this._vfxGroup.add(this._strapMesh);

    // 5 通道全局共享粒子/焰锥批（碎块先于浓烟绘制）
    this._debrisBatch = createDynamicFxBatch(THREE, { maxQuads: 96, modeFloat: 5.0, additive: false, renderOrder: 9, linearOutput: this.linearOutput });
    this._smokeBatch = createDynamicFxBatch(THREE, { maxQuads: 640, modeFloat: 0.0, additive: false, renderOrder: 10, linearOutput: this.linearOutput });
    this._plumeBatch = createDynamicFxBatch(THREE, { maxQuads: 256, modeFloat: 3.0, additive: true, renderOrder: 11, linearOutput: this.linearOutput });
    this._sparkBatch = createDynamicFxBatch(THREE, { maxQuads: 240, modeFloat: 2.0, additive: true, renderOrder: 12, linearOutput: this.linearOutput });
    this._flashBatch = createDynamicFxBatch(THREE, { maxQuads: 96, modeFloat: 4.0, additive: true, renderOrder: 13, linearOutput: this.linearOutput });
    this._vfxGroup.add(
      this._debrisBatch.mesh,
      this._smokeBatch.mesh,
      this._plumeBatch.mesh,
      this._sparkBatch.mesh,
      this._flashBatch.mesh,
    );

    // 固定容量粒子池（零热路径 GC）
    this._smokePool = Array.from({ length: 640 }, () => ({
      active: false,
      kind: 'blastRing',
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      cx: 0,
      cz: 0,
      groundY: 0,
      size: 1,
      growRate: 1.5,
      age: 0,
      ttl: 1,
      colStart: [0.5, 0.5, 0.5],
      colEnd: [0.3, 0.3, 0.3],
      baseAlpha: 0.55,
      bounceDone: false,
    }));
    this._sparks = Array.from({ length: 240 }, () => ({
      active: false,
      kind: 'ember',
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      age: 0,
      ttl: 0.35,
    }));
    this._debrisPool = Array.from({ length: 96 }, () => ({
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      size: 0.16,
      rot: 0,
      rotVel: 0,
      age: 0,
      ttl: 0.9,
      bounceCount: 0,
      col: [0.16, 0.13, 0.08],
    }));

    this._tmpMat4 = new THREE.Matrix4();
    this._tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._tmpQuat = new THREE.Quaternion();
    this._tmpVec3 = new THREE.Vector3();
    this._lapesUpVec = new THREE.Vector3(0, 1, 0);
    this._lapesDirVec = new THREE.Vector3(0, 0, -1);
    this._tmpScale = new THREE.Vector3(1, 1, 1);
    this._camRight = [1, 0, 0];
    this._camUp = [0, 1, 0];
    this._camPos = [0, 60, 60];
    this._boundCamMatrix = new THREE.Matrix4();
  }

  groundYAt(x, z) {
    const raw = typeof this.support?.safeHeightAt === 'function'
      ? this.support.safeHeightAt(x, z)
      : (typeof this.support?.heightAt === 'function' ? this.support.heightAt(x, z) : 0);
    return Number.isFinite(raw) ? raw : 0;
  }

  setLinearOutput(flag) {
    const next = Boolean(flag);
    this.linearOutput = next;
    const val = next ? 1.0 : 0.0;
    this._smokeBatch.mat.uniforms.uLinearOutput.value = val;
    this._debrisBatch.mat.uniforms.uLinearOutput.value = val;
    this._plumeBatch.mat.uniforms.uLinearOutput.value = val;
    this._sparkBatch.mat.uniforms.uLinearOutput.value = val;
    this._flashBatch.mat.uniforms.uLinearOutput.value = val;
  }

  setSunDirection(dir) {
    if (!dir) return;
    this.sunDir.copy(dir).normalize();
  }

  setWindConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return { ...this.windConfig };
    if (Number.isFinite(Number(patch.speedMps))) this.windConfig.speedMps = clamp(Number(patch.speedMps), 0, 20);
    if (Number.isFinite(Number(patch.dirDeg))) this.windConfig.dirDeg = Number(patch.dirDeg);
    if (Number.isFinite(Number(patch.gustStrength))) this.windConfig.gustStrength = clamp(Number(patch.gustStrength), 0, 1.5);
    if (Number.isFinite(Number(patch.flutterGain))) this.windConfig.flutterGain = clamp(Number(patch.flutterGain), 0, 2.0);
    return { ...this.windConfig };
  }

  setCanopyPalette(paletteKey = 'od') {
    if (AIRDROP_CANOPY_COLORS[paletteKey]) {
      this.paletteKey = paletteKey;
    }
    return this.paletteKey;
  }

  setRetroRocketsEnabled(flag) {
    this.retroEnabled = Boolean(flag);
    return this.retroEnabled;
  }

  _makeStaticCanopyGeo(tplData) {
    const T = this.THREE;
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(tplData.basePos, 3));
    geo.setAttribute('normal', new T.BufferAttribute(tplData.baseNorm, 3));
    geo.setAttribute('uv', new T.BufferAttribute(tplData.uvs, 2));
    geo.setIndex(new T.BufferAttribute(tplData.indices, 1));
    return geo;
  }

  _makeDynamicCanopyGeo(tplData) {
    const T = this.THREE;
    const geo = new T.BufferGeometry();
    const posArr = new Float32Array(tplData.basePos);
    const normArr = new Float32Array(tplData.baseNorm);
    geo.setAttribute('position', new T.BufferAttribute(posArr, 3).setUsage(T.DynamicDrawUsage));
    geo.setAttribute('normal', new T.BufferAttribute(normArr, 3).setUsage(T.DynamicDrawUsage));
    geo.setAttribute('uv', new T.BufferAttribute(tplData.uvs, 2));
    geo.setIndex(new T.BufferAttribute(tplData.indices, 1));
    return geo;
  }

  _makeCanopyMaterial(colorOverride = null) {
    const T = this.THREE;
    const basePal = AIRDROP_CANOPY_COLORS[this.paletteKey] || AIRDROP_CANOPY_COLORS.od;
    const pal = colorOverride ? {
      main: colorOverride.main || basePal.main,
      accent: colorOverride.accent || basePal.accent,
      seam: colorOverride.seam || basePal.seam,
    } : basePal;
    return new T.ShaderMaterial({
      uniforms: {
        uUseVerlet: { value: 0.0 },
        uLocalWindDir: { value: new T.Vector2(1, 0) },
        uWindStrength: { value: 0.6 },
        uTime: { value: 0 },
        uFlutterGain: { value: 1.0 },
        uInflate: { value: 1.0 },
        uReef: { value: 0.0 },
        uUnloadArch: { value: 0.0 },
        uPhaseSeed: { value: 0.0 },
        uSunDir: { value: this.sunDir },
        uColorMain: { value: new T.Vector3(...pal.main) },
        uColorAccent: { value: new T.Vector3(...pal.accent) },
        uColorSeam: { value: new T.Vector3(...pal.seam) },
        uBayerFade: { value: 1.0 },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
      },
      vertexShader: CANOPY_VERT_SHADER,
      fragmentShader: CANOPY_FRAG_SHADER,
      transparent: false,
      depthWrite: true,
      toneMapped: false,
      side: T.DoubleSide,
    });
  }

  _makeGroundBlastDecal(cx, cz) {
    const T = this.THREE;
    const segs = 10;
    const span = 32.0;
    const half = span * 0.5;
    const nVerts = (segs + 1) * (segs + 1);
    const pos = new Float32Array(nVerts * 3);
    const rel = new Float32Array(nVerts * 2);
    let idx = 0;
    for (let rz = 0; rz <= segs; rz += 1) {
      const fz = (rz / segs - 0.5) * span;
      for (let rx = 0; rx <= segs; rx += 1) {
        const fx = (rx / segs - 0.5) * span;
        const wx = cx + fx;
        const wz = cz + fz;
        const gy = this.groundYAt(wx, wz);
        pos[idx * 3] = fx;
        pos[idx * 3 + 1] = gy + 0.11;
        pos[idx * 3 + 2] = fz;
        rel[idx * 2] = fx;
        rel[idx * 2 + 1] = fz;
        idx += 1;
      }
    }
    const indices = [];
    const cols = segs + 1;
    for (let rz = 0; rz < segs; rz += 1) {
      for (let rx = 0; rx < segs; rx += 1) {
        const a = rz * cols + rx;
        const b = a + cols;
        const c = b + 1;
        const d = a + 1;
        indices.push(a, b, c, a, c, d);
      }
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.BufferAttribute(pos, 3));
    geo.setAttribute('aRelXZ', new T.BufferAttribute(rel, 2));
    geo.setIndex(indices);
    const mat = new T.ShaderMaterial({
      uniforms: {
        uDustFront: { value: new T.Vector2(2.6, 0.0) },
        uScorchMark: { value: new T.Vector2(5.2, 0.0) },
        uRocketGlow: { value: new T.Vector2(12.0, 0.0) },
        uTime: { value: 0 },
        uLinearOutput: { value: this.linearOutput ? 1.0 : 0.0 },
      },
      vertexShader: GROUND_DECAL_VERT_SHADER,
      fragmentShader: GROUND_DECAL_FRAG_SHADER,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
      side: T.DoubleSide,
    });
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(cx, 0, cz);
    mesh.renderOrder = 2;
    mesh.frustumCulled = false;
    mesh.visible = false;
    this._vfxGroup.add(mesh);
    return { mesh, geo, mat, cx, cz, half };
  }

  /**
   * 为一个刚尾舱释出的货盘创建完整 V3 伞降视觉挂载组。
   */
  createDropVisual(drop, payloadNode = null) {
    const T = this.THREE;
    const rigSpec = drop.rigSpec || resolveDropRigSpec(drop.spec?.payloadClass);
    const pAsset = this._palletAssetMap[rigSpec.tier] || this._palletAssetMap.medium;
    const tplData = this._canopyTplMap[rigSpec.tier] || this._canopyTplMap.medium;
    const staticGeo = this._canopyStaticGeoMap[rigSpec.tier] || this._canopyStaticGeoMap.medium;

    const wrap = new T.Group();
    wrap.name = `drop_wrap_${drop.dropId}`;
    wrap.position.set(drop.pos.x, drop.pos.y, drop.pos.z);

    const bodyTiltGroup = new T.Group();
    bodyTiltGroup.rotation.order = 'YXZ';
    bodyTiltGroup.rotation.y = drop.facingYaw || 0;
    wrap.add(bodyTiltGroup);

    const palletMat = new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.16,
    });
    const palletMesh = new T.Mesh(pAsset.geo, palletMat);
    palletMesh.castShadow = true;
    palletMesh.receiveShadow = true;
    bodyTiltGroup.add(palletMesh);

    if (payloadNode) {
      payloadNode.position.set(0, pAsset.palletY, 0);
      payloadNode.rotation.set(0, 0, 0);
      payloadNode.visible = true;
      bodyTiltGroup.add(payloadNode);
    }

    const isLapes = drop?.deliveryMode === 'lapes_extract';
    // 牵引小伞（LAPES 模式复用为低空橙白拖曳牵引伞，色彩严格钳制 <= 1.15）
    const drogueMat = this._makeCanopyMaterial(isLapes ? {
      main: LAPES_SLIDE_DEFAULTS.canopyMain,
      accent: LAPES_SLIDE_DEFAULTS.canopyAccent,
      seam: LAPES_SLIDE_DEFAULTS.canopySeam,
    } : null);
    const drogueMesh = new T.Mesh(this._drogueGeo, drogueMat);
    drogueMesh.castShadow = true;
    drogueMesh.frustumCulled = false;
    if (isLapes) {
      drogueMesh.scale.set(1.55, 1.55, 1.55);
    }
    this._vfxGroup.add(drogueMesh);

    // 主伞组（LAPES 低空滑橇无需顶置垂降主伞，空降模式按 chuteCount 挂载）
    const chuteEntries = [];
    if (!isLapes) {
      for (let ci = 0; ci < rigSpec.chuteCount; ci += 1) {
        const mat = this._makeCanopyMaterial();
        const mesh = new T.Mesh(staticGeo, mat);
        mesh.castShadow = true;
        mesh.visible = false;
        mesh.frustumCulled = false;
        this._vfxGroup.add(mesh);
        chuteEntries.push({
          mesh,
          mat,
          staticGeo,
          workGeo: null,
          verlet: createVerletChute(),
        });
      }
    }

    // 贴地投影柔影
    const shadowMat = new T.MeshBasicMaterial({
      color: 0x05070a,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
    });
    const shadowDisc = new T.Mesh(this._shadowGeo, shadowMat);
    shadowDisc.renderOrder = 1;
    shadowDisc.position.set(drop.pos.x, this.groundYAt(drop.pos.x, drop.pos.z) + 0.08, drop.pos.z);
    this._vfxGroup.add(shadowDisc);

    const groundBlastDecal = this._makeGroundBlastDecal(drop.targetPos.x, drop.targetPos.z);

    this._vfxGroup.add(wrap);

    return {
      rigSpec,
      pAsset,
      tplData,
      isLapes,
      wrap,
      bodyTiltGroup,
      palletMesh,
      palletMat,
      attachedUnitNode: payloadNode || null,
      drogueMesh,
      drogueMat,
      chuteEntries,
      shadowDisc,
      shadowMat,
      groundBlastDecal,
      verletBound: false,
      bayerFades: new Array(chuteEntries.length).fill(1.0),
    };
  }

  releaseVehicleOnTouchdown(visual, targetPos, facingYaw) {
    if (!visual) return;
    if (visual.attachedUnitNode && this.root && visual.attachedUnitNode.parent !== this.root) {
      this.root.add(visual.attachedUnitNode);
    }
    if (visual.attachedUnitNode) {
      visual.attachedUnitNode.position.set(targetPos.x, targetPos.y, targetPos.z);
      visual.attachedUnitNode.rotation.set(0, facingYaw || 0, 0);
    }
    visual.attachedUnitNode = null;
  }

  disposeDropVisual(visual) {
    if (!visual) return;
    if (visual.attachedUnitNode && this.root && visual.attachedUnitNode.parent === visual.bodyTiltGroup) {
      this.root.add(visual.attachedUnitNode);
    }
    visual.attachedUnitNode = null;
    visual.wrap?.removeFromParent?.();
    visual.palletMat?.dispose?.();
    visual.drogueMesh?.removeFromParent?.();
    visual.drogueMat?.dispose?.();
    for (const ce of (visual.chuteEntries || [])) {
      ce.mesh?.removeFromParent?.();
      ce.mat?.dispose?.();
      ce.workGeo?.dispose?.();
    }
    visual.shadowDisc?.removeFromParent?.();
    visual.shadowMat?.dispose?.();
    if (visual.groundBlastDecal) {
      visual.groundBlastDecal.mesh?.removeFromParent?.();
      visual.groundBlastDecal.geo?.dispose?.();
      visual.groundBlastDecal.mat?.dispose?.();
    }
  }

  // ==================== 粒子生成入口（零分配入池） ====================
  _allocSmoke() {
    for (let i = 0; i < this._smokePool.length; i += 1) {
      if (!this._smokePool[i].active) return this._smokePool[i];
    }
    return null;
  }

  _allocSpark() {
    for (let i = 0; i < this._sparks.length; i += 1) {
      if (!this._sparks[i].active) return this._sparks[i];
    }
    return null;
  }

  _allocDebris() {
    for (let i = 0; i < this._debrisPool.length; i += 1) {
      if (!this._debrisPool[i].active) return this._debrisPool[i];
    }
    return null;
  }

  getPodWorldVectors(drop, visual) {
    const yaw = drop.facingYaw || 0;
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);
    const tiltRad = 22 * DEG2RAD;
    const dy = -Math.cos(tiltRad);
    const origins = [];
    const dirs = [];
    const signs = [];
    const offsets = visual.pAsset.podOffsets;
    for (let i = 0; i < offsets.length; i += 1) {
      const [ox, oz] = offsets[i];
      const wx = ox * cy + oz * sy;
      const wz = -ox * sy + oz * cy;
      const signX = ox >= 0 ? 1 : -1;
      const signZ = oz >= 0 ? 1 : -1;
      const localOutX = signX * Math.sin(tiltRad) * 0.85;
      const localOutZ = signZ * Math.sin(tiltRad) * 0.52;
      const outX = localOutX * cy + localOutZ * sy;
      const outZ = -localOutX * sy + localOutZ * cy;
      const dl = Math.hypot(outX, dy, outZ) || 1;
      const sWorldX = signX * cy + signZ * sy;
      const sWorldZ = -signX * sy + signZ * cy;
      origins.push([drop.pos.x + wx * 1.02, drop.pos.y + 0.58, drop.pos.z + wz]);
      dirs.push([outX / dl, dy / dl, outZ / dl]);
      signs.push([sWorldX, sWorldZ]);
    }
    return { origins, dirs, signs };
  }

  spawnPropellantSmoke(podOrigins, podDirs, cx, cz, groundY, power) {
    for (let i = 0; i < podOrigins.length; i += 1) {
      const o = podOrigins[i];
      const d = podDirs[i];
      for (let k = 0; k < 2; k += 1) {
        const p = this._allocSmoke();
        if (!p) return;
        const spd = (20 + Math.random() * 8) * (0.85 + 0.15 * power);
        const jit = 0.24;
        p.active = true;
        p.kind = 'propellant';
        p.bounceDone = false;
        p.cx = cx;
        p.cz = cz;
        p.groundY = groundY;
        p.x = o[0] + d[0] * (0.5 + k * 0.4) + (Math.random() - 0.5) * 0.28;
        p.y = Math.max(groundY + 0.45, o[1] + d[1] * (0.5 + k * 0.4));
        p.z = o[2] + d[2] * (0.5 + k * 0.4) + (Math.random() - 0.5) * 0.28;
        p.vx = (d[0] + (Math.random() - 0.5) * jit) * spd;
        p.vy = (d[1] + (Math.random() - 0.5) * 0.12) * spd;
        p.vz = (d[2] + (Math.random() - 0.5) * jit) * spd;
        p.size = (0.78 + Math.random() * 0.46) * Math.sqrt(power);
        p.growRate = 2.4;
        p.age = 0;
        p.ttl = 1.35 + Math.random() * 0.85;
        p.colStart = [0.68, 0.56, 0.42];
        p.colEnd = [0.34, 0.34, 0.33];
        p.baseAlpha = 0.72;
      }
    }
  }

  /**
   * C-130 LAPES 贴地滑橇连续尾尘带（零热路径对象分配，线性色钳制 <= 0.6）。
   */
  spawnLapesDustTrail(cx, cz, fwdX, fwdZ, groundY, speedMps = 18, density = 1.0) {
    const fl = Math.hypot(fwdX, fwdZ) || 1;
    const fx = fwdX / fl;
    const fz = fwdZ / fl;
    const sx = fz;
    const sz = -fx;
    const count = speedMps > 12 ? 3 : 2;
    for (let i = 0; i < count; i += 1) {
      const p = this._allocSmoke();
      if (!p) break;
      const lat = (i === 0 ? -1.45 : (i === 1 ? 1.45 : (Math.random() - 0.5) * 1.1));
      const back = 0.9 + Math.random() * 1.8;
      p.active = true;
      p.kind = 'lapes_dust';
      p.bounceDone = true;
      p.cx = cx;
      p.cz = cz;
      p.groundY = groundY;
      p.x = cx - fx * back + sx * lat;
      p.y = groundY + 0.35 + Math.random() * 0.45;
      p.z = cz - fz * back + sz * lat;
      const sideKick = lat * (0.9 + Math.random() * 1.2);
      p.vx = -fx * (1.8 + speedMps * 0.14) + sx * sideKick;
      p.vy = 0.75 + Math.random() * 1.35;
      p.vz = -fz * (1.8 + speedMps * 0.14) + sz * sideKick;
      p.size = 1.15 + Math.random() * 0.75;
      p.growRate = 1.85;
      p.age = 0;
      p.ttl = 1.10 + Math.random() * 0.50;
      p.colStart[0] = 0.56;
      p.colStart[1] = 0.46;
      p.colStart[2] = 0.33;
      p.colEnd[0] = 0.36;
      p.colEnd[1] = 0.32;
      p.colEnd[2] = 0.26;
      p.baseAlpha = 0.58 * clamp(density, 0.25, 1.15);
    }
  }

  spawnSmokeDome(cx, cz, groundY, power, wind, puffOverride = 0) {
    const count = puffOverride > 0 ? puffOverride : Math.round(28 * power);
    for (let i = 0; i < count; i += 1) {
      const p = this._allocSmoke();
      if (!p) break;
      const a = (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.55;
      const r = (0.45 + Math.random() * 3.35) * Math.sqrt(power);
      const outSpd = 2.6 + Math.random() * 5.2;
      p.active = true;
      p.kind = 'dome';
      p.bounceDone = true;
      p.cx = cx;
      p.cz = cz;
      p.groundY = groundY;
      p.x = cx + Math.cos(a) * r;
      p.y = groundY + 0.42 + Math.random() * 2.85;
      p.z = cz + Math.sin(a) * r;
      p.vx = Math.cos(a) * outSpd + wind.x * 0.22;
      p.vy = 0.65 + Math.random() * 1.45;
      p.vz = Math.sin(a) * outSpd + wind.z * 0.22;
      p.size = (1.85 + Math.random() * 1.50) * Math.sqrt(power);
      p.growRate = 0.95;
      p.age = 0;
      p.ttl = 2.15 + Math.random() * 1.10;
      const isWhiteProp = (i % 3 !== 0);
      p.colStart = isWhiteProp ? [0.62, 0.60, 0.56] : [0.40, 0.34, 0.25];
      p.colEnd = isWhiteProp ? [0.36, 0.36, 0.36] : [0.24, 0.22, 0.18];
      p.baseAlpha = 0.74 + Math.random() * 0.12;
    }
  }

  spawnBlastRing(cx, cz, groundY, power, wind, puffOverride = 0) {
    const count = puffOverride > 0 ? puffOverride : Math.round(54 * power);
    for (let spawned = 0; spawned < count; spawned += 1) {
      const p = this._allocSmoke();
      if (!p) break;
      const a = (spawned / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.42;
      const lobe = 0.65 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(a * 5 + 0.7) * Math.cos(a * 3 - 0.4), 1.4);
      const spd = (17 + Math.random() * 14) * power * lobe;
      const rx = Math.cos(a);
      const rz = Math.sin(a);
      const startR = 1.8 + Math.random() * 1.6;
      p.active = true;
      p.kind = 'blastRing';
      p.bounceDone = true;
      p.cx = cx;
      p.cz = cz;
      p.groundY = groundY;
      p.x = cx + rx * startR;
      p.y = groundY + 0.48 + Math.random() * 0.72;
      p.z = cz + rz * startR;
      p.vx = rx * spd + wind.x * 0.32;
      p.vy = 1.6 + Math.random() * 2.8;
      p.vz = rz * spd + wind.z * 0.32;
      p.size = (1.30 + Math.random() * 1.40) * Math.sqrt(power) * (0.85 + 0.30 * lobe);
      p.growRate = 1.45;
      p.age = 0;
      p.ttl = 1.10 + Math.random() * 0.80;
      if (spawned % 3 === 0) {
        p.colStart = [0.44, 0.40, 0.36];
        p.colEnd = [0.24, 0.24, 0.25];
      } else {
        p.colStart = [0.22, 0.19, 0.15];
        p.colEnd = [0.16, 0.15, 0.14];
      }
      p.baseAlpha = 0.60;
    }

    const sparkGoal = puffOverride > 0 ? Math.max(6, Math.round(puffOverride * 0.7)) : Math.round(28 * power);
    for (let s = 0; s < sparkGoal; s += 1) {
      const sp = this._allocSpark();
      if (!sp) break;
      const a = Math.random() * Math.PI * 2;
      const spd = (16 + Math.random() * 18) * power;
      sp.active = true;
      sp.kind = 'ember';
      sp.x = cx + Math.cos(a) * 1.8;
      sp.y = groundY + 0.50 + Math.random() * 0.45;
      sp.z = cz + Math.sin(a) * 1.8;
      sp.vx = Math.cos(a) * spd;
      sp.vy = 4.2 + Math.random() * 6.5;
      sp.vz = Math.sin(a) * spd;
      sp.age = 0;
      sp.ttl = 0.26 + Math.random() * 0.22;
    }

    const debGoal = puffOverride > 0 ? Math.max(4, Math.round(puffOverride * 0.45)) : Math.round(14 * power);
    for (let d = 0; d < debGoal; d += 1) {
      const db = this._allocDebris();
      if (!db) break;
      const a = Math.random() * Math.PI * 2;
      const lobe = 0.7 + 0.55 * Math.abs(Math.sin(a * 4.0 + 0.5));
      const spd = (8 + Math.random() * 11) * power * lobe;
      db.active = true;
      db.bounceCount = 0;
      db.x = cx + Math.cos(a) * (1.4 + Math.random() * 1.1);
      db.y = groundY + 0.25 + Math.random() * 0.25;
      db.z = cz + Math.sin(a) * (1.4 + Math.random() * 1.1);
      db.vx = Math.cos(a) * spd + wind.x * 0.20;
      db.vy = 2.8 + Math.random() * 4.4;
      db.vz = Math.sin(a) * spd + wind.z * 0.20;
      db.size = (0.11 + Math.random() * 0.09) * Math.sqrt(power);
      db.rot = Math.random() * Math.PI * 2;
      db.rotVel = (Math.random() - 0.5) * 16.0;
      db.age = 0;
      db.ttl = 0.75 + Math.random() * 0.40;
      db.col = [0.16, 0.145, 0.12];
    }
  }

  spawnProbeSparkArc(pts, wind) {
    for (let i = 0; i < pts.length; i += 1) {
      const pt = pts[i];
      for (let k = 0; k < 8; k += 1) {
        const sp = this._allocSpark();
        if (!sp) return;
        const a = Math.random() * Math.PI * 2;
        const s = 6 + Math.random() * 10;
        sp.active = true;
        sp.kind = 'arc';
        sp.x = pt[0];
        sp.y = pt[1];
        sp.z = pt[2];
        sp.vx = Math.cos(a) * s + wind.x * 0.15;
        sp.vy = 2.8 + Math.random() * 5.2;
        sp.vz = Math.sin(a) * s + wind.z * 0.15;
        sp.age = 0;
        sp.ttl = 0.16 + Math.random() * 0.14;
      }
    }
  }

  spawnPyroPuff(pos, wind, puffCount = 6, sparkCount = 5, spreadScale = 1.0) {
    const gy = this.groundYAt(pos[0], pos[2]);
    for (let k = 0; k < puffCount; k += 1) {
      const p = this._allocSmoke();
      if (!p) break;
      const a = Math.random() * Math.PI * 2;
      const spd = (1.6 + Math.random() * 2.8) * spreadScale;
      p.active = true;
      p.kind = 'pyro';
      p.bounceDone = true;
      p.groundY = gy;
      p.x = pos[0] + (Math.random() - 0.5) * 0.35;
      p.y = Math.max(gy + 0.25, pos[1] + (Math.random() - 0.5) * 0.35);
      p.z = pos[2] + (Math.random() - 0.5) * 0.35;
      p.vx = Math.cos(a) * spd + wind.x * 0.35;
      p.vy = 1.0 + Math.random() * 2.4;
      p.vz = Math.sin(a) * spd + wind.z * 0.35;
      p.size = (0.48 + Math.random() * 0.36) * spreadScale;
      p.growRate = 1.15;
      p.age = 0;
      p.ttl = 0.85 + Math.random() * 0.45;
      p.colStart = [0.76, 0.84, 0.90];
      p.colEnd = [0.36, 0.40, 0.44];
      p.baseAlpha = 0.70;
    }
    for (let s = 0; s < sparkCount; s += 1) {
      const sp = this._allocSpark();
      if (!sp) break;
      const a = Math.random() * Math.PI * 2;
      const spd = (7 + Math.random() * 9) * spreadScale;
      sp.active = true;
      sp.kind = 'pyro';
      sp.x = pos[0];
      sp.y = pos[1];
      sp.z = pos[2];
      sp.vx = Math.cos(a) * spd;
      sp.vy = 1.5 + Math.random() * 4.5;
      sp.vz = Math.sin(a) * spd;
      sp.age = 0;
      sp.ttl = 0.18 + Math.random() * 0.16;
    }
  }

  spawnVentSmoke(podOrigins, wind) {
    for (let i = 0; i < podOrigins.length; i += 1) {
      const o = podOrigins[i];
      const p = this._allocSmoke();
      if (!p) return;
      p.active = true;
      p.kind = 'vent';
      p.bounceDone = true;
      p.groundY = this.groundYAt(o[0], o[2]);
      p.x = o[0] + (Math.random() - 0.5) * 0.22;
      p.y = Math.max(p.groundY + 0.35, o[1] + Math.random() * 0.20);
      p.z = o[2] + (Math.random() - 0.5) * 0.22;
      p.vx = wind.x * 0.32 + (Math.random() - 0.5) * 0.45;
      p.vy = 2.6 + Math.random() * 1.6;
      p.vz = wind.z * 0.32 + (Math.random() - 0.5) * 0.45;
      p.size = 0.38 + Math.random() * 0.24;
      p.growRate = 0.85;
      p.age = 0;
      p.ttl = 1.35 + Math.random() * 0.70;
      p.colStart = [0.32, 0.34, 0.36];
      p.colEnd = [0.16, 0.17, 0.18];
      p.baseAlpha = 0.40;
    }
  }

  triggerTouchdownVisual(drop, wind) {
    const visual = drop.visual;
    if (!visual) return;
    const spec = visual.rigSpec;
    const riserPos = [drop.targetPos.x, drop.targetPos.y + spec.riserHeight, drop.targetPos.z];
    this.spawnPyroPuff(riserPos, wind, 10, 14, 1.25);

    const arm = spec.rigLen - spec.riserHeight;
    const chuteInfos = [];
    for (let ci = 0; ci < spec.chuteCount; ci += 1) {
      const mnt = getChuteMounting(spec, ci);
      const ch = drop.chutes[ci];
      const ax = mnt.ax + drop.canopyYawX + ch.tiltX;
      const az = mnt.az + drop.canopyYawZ + ch.tiltZ;
      const dirX = -Math.sin(az);
      const dirY = Math.cos(ax) * Math.cos(az);
      const dirZ = Math.sin(ax) * Math.cos(az);
      const tipX = riserPos[0] + dirX * arm;
      const tipY = riserPos[1] + dirY * arm;
      const tipZ = riserPos[2] + dirZ * arm;
      const windAlign = dirX * wind.dirX + dirZ * wind.dirZ;
      chuteInfos.push({ ci, tipX, tipY, tipZ, ax, az, windAlign });
    }
    const sorted = [...chuteInfos].sort((a, b) => a.windAlign - b.windAlign);
    const rankMap = new Map();
    sorted.forEach((item, rank) => rankMap.set(item.ci, rank));

    const presets3 = [
      { collapseDelay: 0.00, gravScale: 1.22, scoopLift: 0.28, dragMult: 0.55, bayerDelay: 0.00 },
      { collapseDelay: 0.14, gravScale: 1.00, scoopLift: 0.78, dragMult: 0.95, bayerDelay: 0.24 },
      { collapseDelay: 0.28, gravScale: 0.78, scoopLift: 1.48, dragMult: 1.65, bayerDelay: 0.48 },
    ];
    const presets2 = [
      { collapseDelay: 0.00, gravScale: 1.18, scoopLift: 0.34, dragMult: 0.60, bayerDelay: 0.00 },
      { collapseDelay: 0.24, gravScale: 0.80, scoopLift: 1.44, dragMult: 1.60, bayerDelay: 0.42 },
    ];

    for (let k = 0; k < chuteInfos.length; k += 1) {
      const info = chuteInfos[k];
      const ce = visual.chuteEntries[info.ci];
      if (!ce) continue;
      const rank = rankMap.get(info.ci) ?? 0;
      const asymSpec = spec.chuteCount === 3 ? presets3[rank] : presets2[rank];
      this._tmpEuler.set(info.ax, 0, info.az, 'YXZ');
      this._tmpQuat.setFromEuler(this._tmpEuler);
      this._tmpVec3.set(info.tipX, info.tipY, info.tipZ);
      this._tmpMat4.compose(this._tmpVec3, this._tmpQuat, this._tmpScale);
      initVerletFromChute(ce.verlet, visual.tplData, this._tmpMat4.elements, wind, asymSpec);
      if (!ce.workGeo) ce.workGeo = this._makeDynamicCanopyGeo(visual.tplData);
      ce.mesh.geometry = ce.workGeo;
      ce.mesh.position.set(0, 0, 0);
      ce.mesh.rotation.set(0, 0, 0);
      ce.mat.uniforms.uUseVerlet.value = 1.0;
    }
    visual.verletBound = true;
  }

  // ==================== 共享动态伞绳 / 探杆三角带写入 ====================
  _pushStrapRibbon(p0, p1, halfW, col, slack = 0, segs = 1, outDir = null) {
    const camPos = this._camPos;
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const dz = p1[2] - p0[2];
    const mx = (p0[0] + p1[0]) * 0.5;
    const my = (p0[1] + p1[1]) * 0.5;
    const mz = (p0[2] + p1[2]) * 0.5;
    let vx = camPos[0] - mx;
    let vy = camPos[1] - my;
    let vz = camPos[2] - mz;
    let sx = dy * vz - dz * vy;
    let sy = dz * vx - dx * vz;
    let sz = dx * vy - dy * vx;
    const sl = Math.hypot(sx, sy, sz) || 1;
    sx = (sx / sl) * halfW;
    sy = (sy / sl) * halfW;
    sz = (sz / sl) * halfW;
    const nl = Math.hypot(vx, vy, vz) || 1;
    vx /= nl;
    vy /= nl;
    vz /= nl;

    const ox = outDir ? outDir[0] : 0.35;
    const oz = outDir ? outDir[1] : 0.0;
    for (let s = 0; s < segs; s += 1) {
      if (this._strapCount + 6 > this._maxStrapVerts) return;
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const bow0 = slack * Math.sin(t0 * Math.PI);
      const bow1 = slack * Math.sin(t1 * Math.PI);
      const ax = p0[0] + dx * t0 + bow0 * ox;
      const ay = p0[1] + dy * t0 - bow0 * 0.55;
      const az = p0[2] + dz * t0 + bow0 * oz;
      const bx = p0[0] + dx * t1 + bow1 * ox;
      const by = p0[1] + dy * t1 - bow1 * 0.55;
      const bz = p0[2] + dz * t1 + bow1 * oz;
      const pts = [
        [ax - sx, ay - sy, az - sz], [ax + sx, ay + sy, az + sz], [bx + sx, by + sy, bz + sz],
        [ax - sx, ay - sy, az - sz], [bx + sx, by + sy, bz + sz], [bx - sx, by - sy, bz - sz],
      ];
      for (let k = 0; k < 6; k += 1) {
        const pt = pts[k];
        const i = this._strapCount * 3;
        this._strapPos[i] = pt[0];
        this._strapPos[i + 1] = pt[1];
        this._strapPos[i + 2] = pt[2];
        this._strapNorm[i] = vx;
        this._strapNorm[i + 1] = vy;
        this._strapNorm[i + 2] = vz;
        this._strapCol[i] = col[0];
        this._strapCol[i + 1] = col[1];
        this._strapCol[i + 2] = col[2];
        this._strapCount += 1;
      }
    }
  }

  _pushPolyline(pts, halfW, col) {
    const camPos = this._camPos;
    for (let idx = 0; idx < pts.length - 1; idx += 1) {
      if (this._strapCount + 6 > this._maxStrapVerts) return;
      const p0 = pts[idx];
      const p1 = pts[idx + 1];
      const dx = p1[0] - p0[0];
      const dy = p1[1] - p0[1];
      const dz = p1[2] - p0[2];
      const mx = (p0[0] + p1[0]) * 0.5;
      const my = (p0[1] + p1[1]) * 0.5;
      const mz = (p0[2] + p1[2]) * 0.5;
      let vx = camPos[0] - mx;
      let vy = camPos[1] - my;
      let vz = camPos[2] - mz;
      let sx = dy * vz - dz * vy;
      let sy = dz * vx - dx * vz;
      let sz = dx * vy - dy * vx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      sx = (sx / sl) * halfW;
      sy = (sy / sl) * halfW;
      sz = (sz / sl) * halfW;
      const nl = Math.hypot(vx, vy, vz) || 1;
      vx /= nl;
      vy /= nl;
      vz /= nl;
      const quad = [
        [p0[0] - sx, p0[1] - sy, p0[2] - sz], [p0[0] + sx, p0[1] + sy, p0[2] + sz], [p1[0] + sx, p1[1] + sy, p1[2] + sz],
        [p0[0] - sx, p0[1] - sy, p0[2] - sz], [p1[0] + sx, p1[1] + sy, p1[2] + sz], [p1[0] - sx, p1[1] - sy, p1[2] - sz],
      ];
      for (let k = 0; k < 6; k += 1) {
        const pt = quad[k];
        const i = this._strapCount * 3;
        this._strapPos[i] = pt[0];
        this._strapPos[i + 1] = pt[1];
        this._strapPos[i + 2] = pt[2];
        this._strapNorm[i] = vx;
        this._strapNorm[i + 1] = vy;
        this._strapNorm[i + 2] = vz;
        this._strapCol[i] = col[0];
        this._strapCol[i + 1] = col[1];
        this._strapCol[i + 2] = col[2];
        this._strapCount += 1;
      }
    }
  }

  // ==================== 主帧步进与合批同步 ====================
  stepAndRender(dt, nowSec, activeDrops = [], camera = null) {
    if (camera) {
      camera.updateMatrixWorld?.();
      this._boundCamMatrix.copy(camera.matrixWorld);
      const e = this._boundCamMatrix.elements;
      this._camRight[0] = e[0]; this._camRight[1] = e[1]; this._camRight[2] = e[2];
      this._camUp[0] = e[4]; this._camUp[1] = e[5]; this._camUp[2] = e[6];
      this._camPos[0] = e[12]; this._camPos[1] = e[13]; this._camPos[2] = e[14];
    }

    const wGlobal = sampleAirdropWind(0, 12, 0, nowSec, this.windConfig);
    const activeVehicles = [];
    if (this.getUnitWorldPos) {
      for (let i = 0; i < activeDrops.length; i += 1) {
        const d = activeDrops[i];
        if (!d || d.phase !== 'touchdown_fade' || !d.unitId) continue;
        const up = this.getUnitWorldPos(d.unitId);
        if (up && Number.isFinite(up.x) && Number.isFinite(up.z)) {
          activeVehicles.push(up);
        }
      }
    }

    // 1. 推进共享粒子池（浓烟 / 火星 / 焦土碎块）
    for (let i = 0; i < this._smokePool.length; i += 1) {
      const p = this._smokePool[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.ttl) {
        p.active = false;
        continue;
      }
      if ((p.kind === 'dome' || p.kind === 'blastRing') && activeVehicles.length > 0 && p.y < p.groundY + 3.6) {
        for (let vi = 0; vi < activeVehicles.length; vi += 1) {
          const vp = activeVehicles[vi];
          const dxV = p.x - vp.x;
          const dzV = p.z - vp.z;
          if (Math.abs(dxV) < 2.8 && Math.abs(dzV) < 4.2) {
            const pushSide = dxV >= 0 ? 1 : -1;
            p.vx += pushSide * 7.5 * dt;
            p.vz += (dzV >= 0 ? 1.8 : -0.6) * dt;
            p.vy += 1.5 * dt;
          }
        }
      }
      if (p.kind === 'propellant') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        if (!p.bounceDone && p.y <= p.groundY + 0.68) {
          p.bounceDone = true;
          p.y = p.groundY + 0.68;
          const rx = p.x - p.cx;
          const rz = p.z - p.cz;
          const rl = Math.hypot(rx, rz) || 1;
          const outSpd = 14 + Math.random() * 9;
          p.vx = (rx / rl) * outSpd + wGlobal.x * 0.35;
          p.vz = (rz / rl) * outSpd + wGlobal.z * 0.35;
          p.vy = 1.6 + Math.random() * 2.0;
          p.growRate = 2.8;
        }
        if (p.bounceDone) {
          const drag = Math.exp(-3.0 * dt);
          p.vx = p.vx * drag + wGlobal.x * 0.55 * dt;
          p.vz = p.vz * drag + wGlobal.z * 0.55 * dt;
          p.vy = p.vy * Math.exp(-1.5 * dt) + 0.9 * dt;
        }
        p.size += p.growRate * dt;
      } else if (p.kind === 'dome') {
        const drag = Math.exp(-2.1 * dt);
        p.vx = p.vx * drag + wGlobal.x * 0.42 * dt;
        p.vz = p.vz * drag + wGlobal.z * 0.42 * dt;
        p.vy = p.vy * Math.exp(-1.3 * dt) + 0.35 * dt;
        p.x += p.vx * dt;
        p.y = Math.max(p.groundY + 0.38, p.y + p.vy * dt);
        p.z += p.vz * dt;
        p.size += p.growRate * dt;
      } else if (p.kind === 'pyro') {
        const drag = Math.exp(-2.4 * dt);
        p.vx = p.vx * drag + wGlobal.x * 0.45 * dt;
        p.vz = p.vz * drag + wGlobal.z * 0.45 * dt;
        p.vy = p.vy * Math.exp(-1.2 * dt) + 0.55 * dt;
        p.x += p.vx * dt;
        p.y = Math.max(p.groundY + 0.25, p.y + p.vy * dt);
        p.z += p.vz * dt;
        p.size += p.growRate * dt;
      } else if (p.kind === 'vent') {
        p.vx = lerp(p.vx, wGlobal.x * 0.52, Math.min(1, dt * 2.5));
        p.vz = lerp(p.vz, wGlobal.z * 0.52, Math.min(1, dt * 2.5));
        p.vy = p.vy * Math.exp(-0.65 * dt) + 0.35 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.size += p.growRate * dt;
      } else {
        const d = Math.exp(-2.8 * dt);
        p.vx = p.vx * d + wGlobal.x * 0.55 * dt;
        p.vz = p.vz * d + wGlobal.z * 0.55 * dt;
        p.vy = p.vy * Math.exp(-1.4 * dt) + 1.0 * dt;
        p.x += p.vx * dt;
        p.y = Math.max(p.groundY + 0.35, p.y + p.vy * dt);
        p.z += p.vz * dt;
        p.size += p.growRate * dt;
      }
    }

    for (let i = 0; i < this._sparks.length; i += 1) {
      const sp = this._sparks[i];
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.ttl) {
        sp.active = false;
        continue;
      }
      sp.vy -= 14.0 * dt;
      sp.x += sp.vx * dt;
      const gy = this.groundYAt(sp.x, sp.z);
      sp.y = Math.max(gy + 0.08, sp.y + sp.vy * dt);
      sp.z += sp.vz * dt;
    }

    for (let i = 0; i < this._debrisPool.length; i += 1) {
      const db = this._debrisPool[i];
      if (!db.active) continue;
      db.age += dt;
      if (db.age >= db.ttl) {
        db.active = false;
        continue;
      }
      db.vy -= 19.5 * dt;
      db.x += db.vx * dt;
      db.y += db.vy * dt;
      db.z += db.vz * dt;
      db.rot += db.rotVel * dt;
      const gy = this.groundYAt(db.x, db.z);
      if (db.y <= gy + 0.12) {
        db.y = gy + 0.12;
        if (db.bounceCount < 1 && db.vy < -2.0) {
          db.bounceCount += 1;
          db.vy = Math.abs(db.vy) * 0.32;
          db.vx *= 0.62;
          db.vz *= 0.62;
        } else {
          db.vy = 0;
          db.vx *= Math.exp(-7.5 * dt);
          db.vz *= Math.exp(-7.5 * dt);
          db.rotVel *= Math.exp(-6.0 * dt);
        }
      }
    }

    // 2. 重建共享动态伞绳 / 探杆 / 焰锥 / 闪光网格并同步各在空货盘实例
    this._strapCount = 0;
    const palCols = AIRDROP_CANOPY_COLORS[this.paletteKey] || AIRDROP_CANOPY_COLORS.od;
    const cordCol = [0.64, 0.61, 0.53];
    const slingCol = [0.36, 0.30, 0.20];
    const probeBodyCol = [0.28, 0.31, 0.34];
    const probeTipCol = [0.90, 0.52, 0.10];

    for (let di = 0; di < activeDrops.length; di += 1) {
      const d = activeDrops[di];
      const visual = d?.visual;
      if (!d || !visual || d.phase === 'waiting_release' || d.phase === 'done') continue;

      const spec = visual.rigSpec;
      const wx = d.pos.x;
      const wy = d.pos.y;
      const wz = d.pos.z;
      const w0 = sampleAirdropWind(wx, Math.max(0, wy - d.targetPos.y), wz, nowSec, this.windConfig);
      const yaw = d.facingYaw || 0;
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);

      visual.wrap.position.set(wx, wy, wz);
      visual.bodyTiltGroup.rotation.set(d.vehTiltX || 0, yaw, d.vehTiltZ || 0, 'YXZ');
      if (visual.attachedUnitNode) {
        visual.attachedUnitNode.position.set(0, visual.pAsset.palletY + (d.vehCompressY || 0), 0);
      }

      // 货盘结尾淡出
      if (d.phase === 'touchdown_fade' || d.phase === 'lapes_fade') {
        const pFadeStart = d.phase === 'lapes_fade' ? 1.15 : 3.3;
        const pFadeDur = d.phase === 'lapes_fade' ? 0.75 : 0.85;
        const pFade = clamp(1.0 - (d.phaseAgeSec - pFadeStart) / pFadeDur, 0.0, 1.0);
        if (pFade < 0.99) {
          visual.palletMat.transparent = true;
          visual.palletMat.opacity = pFade;
        }
        visual.palletMesh.visible = pFade > 0.02;
      } else {
        visual.palletMesh.visible = true;
      }

      // 局部挂点转世界坐标
      const rotLocalOffset = (lx, ly, lz) => {
        const tx = lx * cy + lz * sy;
        const tz = -lx * sy + lz * cy;
        const cx = Math.cos(d.vehTiltX || 0);
        const sx = Math.sin(d.vehTiltX || 0);
        const cz = Math.cos(d.vehTiltZ || 0);
        const sz = Math.sin(d.vehTiltZ || 0);
        const x1 = tx * cz - ly * sz;
        const y1 = tx * sz + ly * cz;
        const y2 = y1 * cx - tz * sx;
        const z2 = y1 * sx + tz * cx;
        return [wx + x1, wy + y2, wz + z2];
      };

      // 贴地投影柔影
      const groundUnderY = this.groundYAt(wx, wz);
      const hAbove = Math.max(0, wy - groundUnderY);
      if (d.phase === 'touchdown_fade' || d.phase === 'lapes_fade') {
        visual.shadowDisc.visible = false;
      } else {
        visual.shadowDisc.visible = true;
        const sScale = lerp(1.55, 0.85, clamp(hAbove / 85, 0, 1));
        visual.shadowDisc.position.set(wx, groundUnderY + 0.08, wz);
        visual.shadowDisc.scale.set(sScale, 1, sScale);
        visual.shadowMat.opacity = lerp(0.32, 0.10, clamp(hAbove / 85, 0, 1));
      }

      // 贴地不规则尘锋与焦灼暗印 Decal
      const decal = visual.groundBlastDecal;
      if (decal) {
        const dfP = clamp(d.dustFrontAgeSec / 0.42, 0, 1);
        const dustRadius = 2.6 + dfP * 14.5;
        const dustStrength = (d.dustFrontAgeSec < 0.42 && this.retroEnabled) ? Math.pow(1.0 - dfP, 1.15) * 0.95 : 0.0;
        const scorchStr = this.retroEnabled ? (d.scorchAlpha || 0) : 0.0;
        const glowStr = d.groundGlow || 0;
        const anyGroundFx = dustStrength > 0.002 || scorchStr > 0.002 || glowStr > 0.002;
        decal.mesh.visible = anyGroundFx;
        if (anyGroundFx) {
          decal.mat.uniforms.uDustFront.value.set(dustRadius, dustStrength);
          decal.mat.uniforms.uScorchMark.value.set(5.2, scorchStr);
          decal.mat.uniforms.uRocketGlow.value.set(12.0, glowStr);
          decal.mat.uniforms.uTime.value = nowSec;
          decal.mat.uniforms.uLinearOutput.value = this.linearOutput ? 1.0 : 0.0;
        }
      }

      // 方案 A 双触地探杆渲染（垂吊摆动 / 触地屈曲折弯，绝不穿地；LAPES 低空滑橇不启用探杆）
      if (this.retroEnabled && d.deliveryMode !== 'lapes_extract' && d.phase !== 'touchdown_fade' && d.phase !== 'lapes_fade') {
        const ext = d.phase === 'drogue' ? lerp(0.18, 1.0, smoothstep(0.0, 0.28, d.phaseAgeSec)) : 1.0;
        const L = spec.fireAlt * ext;
        for (let pi = 0; pi < spec.probeMounts.length; pi += 1) {
          const [mx, my, mz] = spec.probeMounts[pi];
          const top = rotLocalOffset(mx, my, mz);
          const localGy = this.groundYAt(top[0], top[2]);
          if (d.phase !== 'retro') {
            const swayX = (-w0.dirX * 0.12 - (d.vehVelZ || 0) * 0.06 + Math.sin(nowSec * 4.4 + pi * 1.9) * 0.08) * ext;
            const swayZ = (-w0.dirZ * 0.12 + (d.vehVelX || 0) * 0.06 + Math.cos(nowSec * 3.9 + pi * 1.3) * 0.08) * ext;
            const tipY = Math.max(localGy + 0.04, top[1] - L);
            const bot = [top[0] + swayX, tipY, top[2] + swayZ];
            const midLen = Math.max(0.1, top[1] - bot[1]);
            const tipRatio = clamp(0.45 / midLen, 0.12, 0.35);
            const splitPt = [
              lerp(top[0], bot[0], 1.0 - tipRatio),
              lerp(top[1], bot[1], 1.0 - tipRatio),
              lerp(top[2], bot[2], 1.0 - tipRatio),
            ];
            this._pushStrapRibbon(top, splitPt, 0.045, probeBodyCol, 0.02, 3);
            this._pushPolyline([splitPt, bot], 0.075, probeTipCol);
          } else if (top[1] > localGy + 0.35) {
            const h = Math.max(0.18, top[1] - (localGy + 0.04));
            const bow = Math.sqrt(Math.max(0, L * L - h * h)) * 0.42;
            const outSignX = mx >= 0 ? 1 : -1;
            const outSignZ = mz >= 0 ? 1 : -1;
            const worldOutX = outSignX * cy + outSignZ * sy;
            const worldOutZ = -outSignX * sy + outSignZ * cy;
            const bLen = Math.hypot(worldOutX, worldOutZ) || 1;
            const ox = worldOutX / bLen;
            const oz = worldOutZ / bLen;
            const segs = 4;
            const pts = [];
            for (let s = 0; s <= segs; s += 1) {
              const st = s / segs;
              const bend = Math.sin(st * Math.PI) * bow;
              const px = top[0] + ox * bend;
              const pz = top[2] + oz * bend;
              const py = Math.max(this.groundYAt(px, pz) + 0.04, lerp(top[1], localGy + 0.04, st));
              pts.push([px, py, pz]);
            }
            this._pushPolyline(pts.slice(0, segs), 0.048, probeBodyCol);
            this._pushPolyline(pts.slice(segs - 1), 0.075, probeTipCol);
          }
        }
      }

      // 伞盖与伞绳
      const riserPos = [wx, wy + spec.riserHeight, wz];
      const syncCanopyUniforms = (mat, inflate, reef, unloadArch, bayerFade, seed) => {
        const u = mat.uniforms;
        u.uTime.value = nowSec;
        u.uLocalWindDir.value.set(w0.dirX, w0.dirZ);
        u.uWindStrength.value = clamp(w0.speed / 10.0, 0, 1.5);
        u.uFlutterGain.value = this.windConfig.flutterGain;
        u.uInflate.value = inflate;
        u.uReef.value = reef;
        u.uUnloadArch.value = unloadArch;
        u.uBayerFade.value = bayerFade;
        u.uPhaseSeed.value = seed;
        u.uLinearOutput.value = this.linearOutput ? 1.0 : 0.0;
        u.uColorMain.value.set(...palCols.main);
        u.uColorAccent.value.set(...palCols.accent);
        u.uColorSeam.value.set(...palCols.seam);
      };

      if (d.phase === 'drogue') {
        const dPos = [wx - w0.dirX * 1.4, wy + 6.2, wz - w0.dirZ * 1.4];
        this._pushStrapRibbon([wx, wy + 1.8, wz], dPos, 0.055, cordCol, 0.1, 3);
        visual.drogueMesh.visible = true;
        visual.drogueMesh.position.set(dPos[0], dPos[1], dPos[2]);
        visual.drogueMesh.rotation.set(-w0.dirZ * 0.25, 0, w0.dirX * 0.25, 'YXZ');
        syncCanopyUniforms(visual.drogueMat, 1.0, 0.0, 0.0, 1.0, 0.0);
        for (let ci = 0; ci < visual.chuteEntries.length; ci += 1) {
          visual.chuteEntries[ci].mesh.visible = false;
        }
      } else if (d.phase === 'inflate' || d.phase === 'descent' || d.phase === 'retro') {
        visual.drogueMesh.visible = false;
        for (let si = 0; si < spec.slingAnchors.length; si += 1) {
          const [ax, az] = spec.slingAnchors[si];
          const pAnchor = rotLocalOffset(ax, visual.pAsset.palletY, az);
          const worldAx = ax * cy + az * sy;
          const worldAz = -ax * sy + az * cy;
          const sl = Math.hypot(worldAx, worldAz) || 1;
          this._pushStrapRibbon(pAnchor, riserPos, 0.075, slingCol, (d.unloadArch || 0) * 0.45, 4, [(worldAx / sl) * 0.45, (worldAz / sl) * 0.45]);
        }

        const slackAmt = (d.unloadArch || 0) * 1.45;
        const arm = spec.rigLen - spec.riserHeight;
        for (let ci = 0; ci < spec.chuteCount; ci += 1) {
          const ch = d.chutes[ci];
          const ce = visual.chuteEntries[ci];
          const mnt = getChuteMounting(spec, ci);
          const ax = mnt.ax + d.canopyYawX + ch.tiltX;
          const az = mnt.az + d.canopyYawZ + ch.tiltZ;
          const dirY = Math.cos(az) * Math.cos(ax);
          const dirX = -Math.sin(az);
          const dirZ = Math.sin(ax) * Math.cos(az);
          const tipX = riserPos[0] + dirX * arm;
          const tipY = riserPos[1] + dirY * arm;
          const tipZ = riserPos[2] + dirZ * arm;

          ce.mesh.visible = true;
          ce.mesh.position.set(tipX, tipY, tipZ);
          ce.mesh.rotation.set(ax, 0, az, 'YXZ');
          ce.mat.uniforms.uUseVerlet.value = 0.0;
          syncCanopyUniforms(ce.mat, ch.inflate, ch.reef, d.unloadArch || 0, 1.0, ci * 2.13);

          ce.mesh.updateMatrix();
          const m = ce.mesh.matrix.elements;

          // 中心下拉绳 + 顶孔十字加强拉带
          const apexLocalY = visual.tplData.apexY * clamp(ch.inflate, 0.3, 1.15) + (d.unloadArch || 0) * 0.92;
          const apexWorld = [
            m[4] * apexLocalY + m[12],
            m[5] * apexLocalY + m[13],
            m[6] * apexLocalY + m[14],
          ];
          this._pushStrapRibbon(riserPos, apexWorld, 0.022, [0.54, 0.52, 0.46], slackAmt * 0.7, 2);
          const ventR = Math.sin(0.08) * visual.tplData.radius * clamp(ch.inflate, 0.3, 1.15);
          for (let vk = 0; vk < 4; vk += 1) {
            const va = (vk * Math.PI) / 2;
            const lx = Math.cos(va) * ventR;
            const lz = Math.sin(va) * ventR;
            const rimW = [
              m[0] * lx + m[4] * apexLocalY + m[8] * lz + m[12],
              m[1] * lx + m[5] * apexLocalY + m[9] * lz + m[13],
              m[2] * lx + m[6] * apexLocalY + m[10] * lz + m[14],
            ];
            this._pushStrapRibbon(apexWorld, rimW, 0.020, [0.22, 0.25, 0.18], 0.0, 1);
          }

          // 16 根实时联动伞绳（与 GPU 顶点严格同源）
          const lWind = {
            localWindDirX: w0.dirX,
            localWindDirZ: w0.dirZ,
            windStrength: clamp(w0.speed / 10.0, 0, 1.5),
            time: nowSec,
            flutterGain: this.windConfig.flutterGain,
            inflate: ch.inflate,
            reef: ch.reef,
            unloadArch: d.unloadArch || 0,
            seed: ci * 2.13,
          };
          for (let k = 0; k < 16; k += 1) {
            const th = (k / 16) * Math.PI * 2;
            const lp = evalCanopyHemLocal(visual.tplData, th, lWind);
            const kwx = m[0] * lp[0] + m[4] * lp[1] + m[8] * lp[2] + m[12];
            const kwy = m[1] * lp[0] + m[5] * lp[1] + m[9] * lp[2] + m[13];
            const kwz = m[2] * lp[0] + m[6] * lp[1] + m[10] * lp[2] + m[14];
            const ox = kwx - riserPos[0];
            const oz = kwz - riserPos[2];
            const ol = Math.hypot(ox, oz) || 1;
            this._pushStrapRibbon(riserPos, [kwx, kwy, kwz], 0.038, cordCol, slackAmt, 4, [(ox / ol) * 0.55, (oz / ol) * 0.55]);
          }
        }
      } else if (d.phase === 'lapes_slide' || d.phase === 'lapes_fade') {
        const backX = -sy;
        const backZ = -cy;
        const sideX = cy;
        const sideZ = -sy;
        const isFading = d.phase === 'lapes_fade';
        const slideSpd = Math.max(0, Number(d.lapesSpeedMps) || 0);
        const bayerFade = isFading ? clamp(1.0 - (d.phaseAgeSec - 0.55) / 0.85, 0.0, 1.0) : 1.0;

        if (!isFading && slideSpd > 2.2) {
          d._lapesDustAccum = (d._lapesDustAccum || 0) + dt;
          if (d._lapesDustAccum >= 0.032) {
            d._lapesDustAccum = 0;
            this.spawnLapesDustTrail(wx, wz, sy, cy, groundUnderY, slideSpd, clamp(slideSpd / 18, 0.35, 1.1));
          }
        }

        if (bayerFade <= 0.01) {
          visual.drogueMesh.visible = false;
        } else {
          const trailM = isFading
            ? lerp(LAPES_SLIDE_DEFAULTS.chuteTrailM, LAPES_SLIDE_DEFAULTS.chuteTrailM + 1.8, smoothstep(0, 0.9, d.phaseAgeSec))
            : LAPES_SLIDE_DEFAULTS.chuteTrailM;
          const sway = Math.sin(nowSec * 6.2 + (d.phaseAgeSec || 0) * 2.0) * (isFading ? 0.06 : 0.24);
          const mouthX = wx + backX * trailM + sideX * sway;
          const mouthZ = wz + backZ * trailM + sideZ * sway;
          const mouthGy = this.groundYAt(mouthX, mouthZ);
          const floatH = isFading ? lerp(1.25, 0.42, smoothstep(0, 0.8, d.phaseAgeSec)) : (1.15 + Math.max(0, hAbove) * 0.35);
          const mouthY = mouthGy + floatH;

          const liftY = isFading ? lerp(0.18, -0.14, smoothstep(0, 0.8, d.phaseAgeSec)) : 0.20;
          this._lapesDirVec.set(backX, liftY, backZ).normalize();
          this._tmpQuat.setFromUnitVectors(this._lapesUpVec, this._lapesDirVec);

          visual.drogueMesh.visible = true;
          visual.drogueMesh.position.set(mouthX, mouthY, mouthZ);
          visual.drogueMesh.quaternion.copy(this._tmpQuat);
          const inflate = isFading ? lerp(1.0, 0.34, smoothstep(0, 0.8, d.phaseAgeSec)) : clamp(0.75 + slideSpd / 28, 0.72, 1.05);
          const reef = isFading ? lerp(0.0, 0.55, smoothstep(0, 0.8, d.phaseAgeSec)) : 0.0;
          syncCanopyUniforms(visual.drogueMat, inflate, reef, 0.0, bayerFade, 0.37);

          // 尾舱钢索主牵引带 + 4 根扇形抽伞拉索（水平拉紧，停止后轻度垂弛）
          const hitch = rotLocalOffset(0, visual.pAsset.palletY + 0.14, -(spec.palletDims[2] * 0.42));
          const conflX = lerp(hitch[0], mouthX, 0.38);
          const conflZ = lerp(hitch[2], mouthZ, 0.38);
          const conflY = Math.max(this.groundYAt(conflX, conflZ) + 0.14, lerp(hitch[1], mouthY, 0.45) - (isFading ? 0.32 : 0.04));
          const conflPos = [conflX, conflY, conflZ];
          this._pushStrapRibbon(hitch, conflPos, 0.082, slingCol, isFading ? 0.25 : 0.02, 3);
          const rimR = 1.48 * inflate;
          for (let vk = 0; vk < 4; vk += 1) {
            const ang = (vk * Math.PI) / 2 + 0.4;
            const rimLat = Math.cos(ang) * rimR;
            const rimVert = Math.sin(ang) * rimR * 0.78;
            const rimPt = [
              mouthX + sideX * rimLat,
              Math.max(mouthGy + 0.12, mouthY + rimVert),
              mouthZ + sideZ * rimLat,
            ];
            this._pushStrapRibbon(conflPos, rimPt, 0.038, cordCol, isFading ? 0.20 : 0.02, 2);
          }
        }
        for (let ci = 0; ci < visual.chuteEntries.length; ci += 1) {
          visual.chuteEntries[ci].mesh.visible = false;
        }
      } else if (d.phase === 'touchdown_fade' && visual.verletBound) {
        visual.drogueMesh.visible = false;
        // 松弛散落货盘吊带
        for (let si = 0; si < spec.slingAnchors.length; si += 1) {
          const [ax, az] = spec.slingAnchors[si];
          const pAnchor = rotLocalOffset(ax, visual.pAsset.palletY, az);
          const dropEndX = pAnchor[0] + w0.dirX * 1.15;
          const dropEndZ = pAnchor[2] + w0.dirZ * 1.15;
          const dropEndY = this.groundYAt(dropEndX, dropEndZ) + 0.14;
          if (d.phaseAgeSec < 3.4) {
            this._pushStrapRibbon(pAnchor, [dropEndX, dropEndY, dropEndZ], 0.068, slingCol, 0.28, 3, [w0.dirX * 0.4, w0.dirZ * 0.4]);
          }
        }
        const anchorDropX = wx + w0.dirX * 0.65;
        const anchorDropZ = wz + w0.dirZ * 0.65;
        const anchorDrop = [anchorDropX, this.groundYAt(anchorDropX, anchorDropZ) + 0.16, anchorDropZ];
        for (let ci = 0; ci < spec.chuteCount; ci += 1) {
          const ce = visual.chuteEntries[ci];
          const vc = ce.verlet;
          stepVerletChute(vc, dt, nowSec, this.windConfig, (x, z) => this.groundYAt(x, z));
          const fadeStart = 2.15 + vc.bayerDelay;
          const fade = d.phaseAgeSec < fadeStart ? 1.0 : clamp(1.0 - (d.phaseAgeSec - fadeStart) / 0.85, 0.0, 1.0);
          visual.bayerFades[ci] = fade;
          if (fade <= 0.01) {
            ce.mesh.visible = false;
            continue;
          }
          ce.mesh.visible = true;
          writeVerletToGeometry(vc, visual.tplData, ce.workGeo);
          syncCanopyUniforms(ce.mat, 1.0, 0.0, 0.0, fade, ci * 2.13);
          const rLast = (vc.rows - 1) * vc.cols;
          for (let k = 0; k < vc.cols - 1; k += 2) {
            const i3 = (rLast + k) * 3;
            this._pushStrapRibbon(anchorDrop, [vc.pos[i3], vc.pos[i3 + 1], vc.pos[i3 + 2]], 0.032, cordCol, 0.22, 2);
          }
        }
      }

      // 过载马赫焰锥 + 触地横向甩火舌 + 电弧/爆燃/火工微闪（LAPES 低空滑橇不点亮反推火球）
      const nozzleFlares = [];
      if (d.deliveryMode !== 'lapes_extract' && d.rocketActive && d.rocketIntensity > 0.02) {
        const pods = this.getPodWorldVectors(d, visual);
        const overload = d.phaseAgeSec < 0.09 ? lerp(1.36, 1.0, smoothstep(0.02, 0.09, d.phaseAgeSec)) : 1.0;
        for (let pi = 0; pi < pods.origins.length; pi += 1) {
          const origin = pods.origins[pi];
          const dir = pods.dirs[pi];
          const [signX, signZ] = pods.signs[pi];
          const flick = 0.86 + 0.24 * Math.sin(nowSec * 52 + pi * 2.1);
          const plen = spec.plumeLen * d.rocketIntensity * flick * overload;
          pushPlumeToBatch(this._plumeBatch, origin, dir, plen, spec.plumeRad * 1.48, spec.plumeRad * 0.88, [2.1, 0.84, 0.22, 0.90], [1.0, 0.24, 0.04, 0.0], this._camPos);
          pushPlumeToBatch(this._plumeBatch, origin, dir, plen * 0.70, spec.plumeRad * 0.85, spec.plumeRad * 0.34, [3.1, 2.5, 1.8, 1.0], [2.2, 1.05, 0.30, 0.0], this._camPos);

          const tipY = origin[1] + dir[1] * plen;
          const hitGy = this.groundYAt(origin[0], origin[2]);
          if (tipY <= hitGy + 0.45 && dir[1] < -0.1) {
            const tHit = Math.max(0.2, (origin[1] - (hitGy + 0.26)) / (-dir[1]));
            const gx = origin[0] + dir[0] * tHit;
            const gz = origin[2] + dir[2] * tHit;
            const sx = signX * 0.86;
            const sy = 0.08;
            const sz = signZ * 0.50;
            const sl = Math.hypot(sx, sy, sz) || 1;
            const splashDir = [sx / sl, sy / sl, sz / sl];
            const splashLen = (2.2 + 1.4 * d.rocketIntensity) * flick;
            const gGround = this.groundYAt(gx, gz);
            pushPlumeToBatch(this._plumeBatch, [gx, gGround + 0.26, gz], splashDir, splashLen, spec.plumeRad * 1.12, spec.plumeRad * 0.52, [2.3, 1.05, 0.25, 0.86], [1.1, 0.24, 0.04, 0.0], this._camPos);
          }
          nozzleFlares.push(origin);
        }
      }

      for (let fi = 0; fi < nozzleFlares.length; fi += 1) {
        pushQuadToBatch(this._flashBatch, nozzleFlares[fi], spec.plumeRad * 1.15 * d.rocketIntensity, [2.4, 1.45, 0.52, 0.88], this._camRight, this._camUp);
      }
      if (d.probeArcAgeSec < 0.06 && this.retroEnabled && Array.isArray(d.probeContactPts)) {
        const arcInt = Math.sin(clamp(d.probeArcAgeSec / 0.06, 0, 1) * Math.PI);
        for (let pi = 0; pi < d.probeContactPts.length; pi += 1) {
          pushQuadToBatch(this._flashBatch, d.probeContactPts[pi], 0.95 * arcInt, [1.9, 2.4, 3.2, 0.92 * arcInt], this._camRight, this._camUp);
        }
      }
      if (d.phase === 'retro' && d.phaseAgeSec < 0.08 && this.retroEnabled) {
        const flashInt = Math.sin(clamp(d.phaseAgeSec / 0.08, 0, 1) * Math.PI);
        pushQuadToBatch(this._flashBatch, [wx, wy + 0.35, wz], spec.plumeRad * 4.4 * flashInt, [2.5, 1.65, 0.78, 0.88 * flashInt], this._camRight, this._camUp);
        for (let fi = 0; fi < nozzleFlares.length; fi += 1) {
          pushQuadToBatch(this._flashBatch, nozzleFlares[fi], spec.plumeRad * 2.2 * flashInt, [2.9, 2.0, 1.0, 0.92 * flashInt], this._camRight, this._camUp);
        }
      }
      if (d.cutawayFlashAgeSec < 0.075 && Array.isArray(d.cutawayPos)) {
        const cutInt = Math.sin(clamp(d.cutawayFlashAgeSec / 0.075, 0, 1) * Math.PI);
        pushQuadToBatch(this._flashBatch, d.cutawayPos, 0.78 * cutInt, [1.85, 1.48, 0.90, 0.85 * cutInt], this._camRight, this._camUp);
      }
    }

    // 3. 写入全局共享动态三角带与 5 通道粒子网格
    if (this._strapCount > 0) {
      this._strapMesh.visible = true;
      this._strapPosAttr.needsUpdate = true;
      this._strapNormAttr.needsUpdate = true;
      this._strapColAttr.needsUpdate = true;
      this._strapGeo.setDrawRange(0, this._strapCount);
    } else {
      this._strapMesh.visible = false;
      this._strapGeo.setDrawRange(0, 0);
    }

    for (let i = 0; i < this._debrisPool.length; i += 1) {
      const db = this._debrisPool[i];
      if (!db.active) continue;
      const a = 1.0 - smoothstep(0.68, 1.0, db.age / db.ttl);
      pushQuadToBatch(this._debrisBatch, [db.x, db.y, db.z], db.size, [db.col[0], db.col[1], db.col[2], a], this._camRight, this._camUp, db.rot);
    }

    for (let i = 0; i < this._smokePool.length; i += 1) {
      const p = this._smokePool[i];
      if (!p.active) continue;
      const t = clamp(p.age / p.ttl, 0, 1);
      const fadeIn = p.kind === 'propellant' ? smoothstep(0.0, 0.05, t)
        : (p.kind === 'dome' ? smoothstep(0.0, 0.08, t)
        : (p.kind === 'vent' ? smoothstep(0.0, 0.14, t)
        : (p.kind === 'pyro' ? smoothstep(0.0, 0.04, t) : smoothstep(0.0, 0.07, t))));
      const fadeOut = p.kind === 'propellant' ? (1.0 - t * 0.80) * (1.0 - smoothstep(0.65, 1.0, t))
        : (p.kind === 'dome' ? (1.0 - smoothstep(0.48, 1.0, t))
        : (1.0 - t));
      const alpha = p.baseAlpha * fadeIn * fadeOut;
      const cMix = smoothstep(0.0, 0.42, t);
      const cr = lerp(p.colStart[0], p.colEnd[0], cMix);
      const cg = lerp(p.colStart[1], p.colEnd[1], cMix);
      const cb = lerp(p.colStart[2], p.colEnd[2], cMix);
      pushQuadToBatch(this._smokeBatch, [p.x, p.y, p.z], p.size, [cr, cg, cb, alpha], this._camRight, this._camUp);
    }

    for (let i = 0; i < this._sparks.length; i += 1) {
      const sp = this._sparks[i];
      if (!sp.active || this._sparkBatch.count + 6 > this._sparkBatch.maxVerts) continue;
      const a = 1.0 - sp.age / sp.ttl;
      const vl = Math.hypot(sp.vx, sp.vy, sp.vz) || 1;
      const spLen = 0.52 + vl * 0.026;
      const vx = sp.vx / vl;
      const vy = sp.vy / vl;
      const vz = sp.vz / vl;
      const cx = this._camPos[0] - sp.x;
      const cy = this._camPos[1] - sp.y;
      const cz = this._camPos[2] - sp.z;
      let sx = vy * cz - vz * cy;
      let sy = vz * cx - vx * cz;
      let sz = vx * cy - vy * cx;
      const sl = Math.hypot(sx, sy, sz) || 1;
      const hw = sp.kind === 'arc' ? 0.065 : 0.075;
      sx = (sx / sl) * hw;
      sy = (sy / sl) * hw;
      sz = (sz / sl) * hw;
      const tailX = sp.x - vx * spLen * 0.55;
      const tailY = sp.y - vy * spLen * 0.55;
      const tailZ = sp.z - vz * spLen * 0.55;
      const headX = sp.x + vx * spLen * 0.45;
      const headY = sp.y + vy * spLen * 0.45;
      const headZ = sp.z + vz * spLen * 0.45;
      const colTail = sp.kind === 'arc'
        ? [0.7, 1.4, 2.8, a * 0.40]
        : (sp.kind === 'pyro' ? [2.0, 1.4, 0.5, a * 0.45] : [1.4, 0.34, 0.04, a * 0.35]);
      const colHead = sp.kind === 'arc'
        ? [1.8, 2.5, 3.6, a]
        : (sp.kind === 'pyro' ? [2.8, 2.4, 1.6, a] : [2.2, 0.92, 0.20, a]);
      const pts = [
        [tailX - sx, tailY - sy, tailZ - sz, colTail, 0, 0],
        [tailX + sx, tailY + sy, tailZ + sz, colTail, 1, 0],
        [headX + sx, headY + sy, headZ + sz, colHead, 1, 1],
        [tailX - sx, tailY - sy, tailZ - sz, colTail, 0, 0],
        [headX + sx, headY + sy, headZ + sz, colHead, 1, 1],
        [headX - sx, headY - sy, headZ - sz, colHead, 0, 1],
      ];
      for (let k = 0; k < 6; k += 1) {
        const pt = pts[k];
        const idx = this._sparkBatch.count;
        this._sparkBatch.pos[idx * 3] = pt[0];
        this._sparkBatch.pos[idx * 3 + 1] = pt[1];
        this._sparkBatch.pos[idx * 3 + 2] = pt[2];
        this._sparkBatch.col[idx * 4] = pt[3][0];
        this._sparkBatch.col[idx * 4 + 1] = pt[3][1];
        this._sparkBatch.col[idx * 4 + 2] = pt[3][2];
        this._sparkBatch.col[idx * 4 + 3] = pt[3][3];
        this._sparkBatch.uv[idx * 2] = pt[4];
        this._sparkBatch.uv[idx * 2 + 1] = pt[5];
        this._sparkBatch.count += 1;
      }
    }

    flushDynamicFxBatch(this._debrisBatch, nowSec, this.linearOutput);
    flushDynamicFxBatch(this._smokeBatch, nowSec, this.linearOutput);
    flushDynamicFxBatch(this._plumeBatch, nowSec, this.linearOutput);
    flushDynamicFxBatch(this._sparkBatch, nowSec, this.linearOutput);
    flushDynamicFxBatch(this._flashBatch, nowSec, this.linearOutput);
  }

  getVfxStats() {
    let activeSmoke = 0;
    let activeDome = 0;
    let activePyro = 0;
    let activeVent = 0;
    for (let i = 0; i < this._smokePool.length; i += 1) {
      const p = this._smokePool[i];
      if (!p.active) continue;
      activeSmoke += 1;
      if (p.kind === 'dome') activeDome += 1;
      else if (p.kind === 'pyro') activePyro += 1;
      else if (p.kind === 'vent') activeVent += 1;
    }
    let activeSparks = 0;
    for (let i = 0; i < this._sparks.length; i += 1) {
      if (this._sparks[i].active) activeSparks += 1;
    }
    let activeDebris = 0;
    for (let i = 0; i < this._debrisPool.length; i += 1) {
      if (this._debrisPool[i].active) activeDebris += 1;
    }
    return {
      activeSmoke,
      activeDome,
      activePyro,
      activeVent,
      activeSparks,
      activeDebris,
      palette: this.paletteKey,
      retroEnabled: this.retroEnabled,
    };
  }

  dispose() {
    this._vfxGroup.removeFromParent?.();
    this._drogueGeo?.dispose?.();
    Object.values(this._canopyStaticGeoMap).forEach(g => g?.dispose?.());
    Object.values(this._palletAssetMap).forEach(a => a?.geo?.dispose?.());
    this._shadowGeo?.dispose?.();
    this._strapGeo?.dispose?.();
    this._strapMat?.dispose?.();
    for (const b of [this._debrisBatch, this._smokeBatch, this._plumeBatch, this._sparkBatch, this._flashBatch]) {
      b.geo?.dispose?.();
      b.mat?.dispose?.();
    }
  }
}
