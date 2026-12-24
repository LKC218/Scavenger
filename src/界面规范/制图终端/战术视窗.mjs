/** Scavenger 制图终端中央 3D 微缩浮雕沙盘（WebGL2 真实 Airbase 9×9km 高程与 850 栋真建筑 3D 挤出 + Canvas 2D Hillshade 回退）。 */
import { AIRBASE_SITES } from './适配.mjs';
import { loadUiPrefs } from '../交互控件.mjs';
import { AIRBASE_BUILDINGS, AIRBASE_HEIGHT_B64, AIRBASE_RELIEF_META } from './机场浮雕数据.mjs';

const ROSTER_STORAGE_KEY = 'scavenger.roster.v1';
const DEFAULT_ROSTER_SLUGS = Object.freeze(['US_M1A2', 'US_AH64D', 'US_A10']);

export { AIRBASE_SITES };

let cachedElev = null;
function getElevGrid() {
  if (cachedElev) return cachedElev;
  const bin = atob(AIRBASE_HEIGHT_B64);
  const { minH, maxH } = AIRBASE_RELIEF_META;
  const span = maxH - minH;
  const out = new Float32Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = minH + (bin.charCodeAt(i) / 255) * span;
  }
  cachedElev = out;
  return out;
}

function sampleElev(wx, wz) {
  const grid = getElevGrid();
  const { n, minX, minZ, span } = AIRBASE_RELIEF_META;
  const side = n + 1;
  const u = Math.max(0, Math.min(1, (wx - minX) / span)) * n;
  const v = Math.max(0, Math.min(1, (wz - minZ) / span)) * n;
  const ix = Math.min(n - 1, Math.floor(u));
  const iz = Math.min(n - 1, Math.floor(v));
  const fx = u - ix;
  const fz = v - iz;
  const i00 = iz * side + ix;
  const a = grid[i00] * (1 - fx) + grid[i00 + 1] * fx;
  const b = grid[i00 + side] * (1 - fx) + grid[i00 + side + 1] * fx;
  return a * (1 - fz) + b * fz;
}

const toNorm = (w, minW) => ((w - minW) / AIRBASE_RELIEF_META.span) * 2.0 - 1.0;

/** 读取当前本地保存的出击编队（独立于主入口也能在 /codex、/ui-spec 等页面展示真实编队数）。 */
export function readStoredRoster() {
  try {
    const raw = localStorage.getItem(ROSTER_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr) && arr.length) return arr.slice(0, 6).map(String);
    }
  } catch { /* ignore storage errors */ }
  return [...DEFAULT_ROSTER_SLUGS];
}

/** 解析顶部 .dial-location 实时上下文读数（极简克制，不堆叠多余文案）。 */
export function resolveTerminalLocation(place, context = {}) {
  const siteIdx = Number.isInteger(context.siteIndex) && context.siteIndex >= 0 && context.siteIndex < AIRBASE_SITES.length
    ? context.siteIndex : 0;
  const site = AIRBASE_SITES[siteIdx];
  const roster = Array.isArray(context.rosterSlugs) ? context.rosterSlugs : readStoredRoster();
  const prefs = context.prefs || loadUiPrefs();
  if (place === 0) return `SQUAD  ·  ${roster.length} / 6 READY`;
  if (place === 1) return context.playMode === 'sandbox' ? '02  /  自由演训' : '02  /  三区肃清';
  if (place === 2) return 'GRID  ·  9KM × 9KM';
  if (place === 3) return 'CODEX  ·  装备档案';
  if (place === 4) {
    const motion = prefs.motionLevel === 'esports' ? '电竞极速' : prefs.motionLevel === 'reduced' ? '减动模式' : '机械动效';
    return `540P A1  ·  ${motion}`;
  }
  return `${site.code}  /  ${site.name}`;
}

function clampPinToGlass(x, y, maxR = 0.345) {
  let dx = x - 0.5;
  let dy = y - 0.5;
  const r = Math.hypot(dx, dy);
  if (r > maxR) {
    dx = (dx / r) * maxR;
    dy = (dy / r) * maxR;
  }
  return { x: 0.5 + dx, y: 0.5 + dy };
}

// ============================================================================
// WebGL2 3D 立体微缩浮雕渲染器（方案 1）
// ============================================================================
const TERRAIN_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in vec2 aMeta;
uniform mat4 uMVP;
out vec3 vPos;
out vec3 vNorm;
out vec2 vMeta;
void main() {
  vPos = aPos;
  vNorm = aNorm;
  vMeta = aMeta;
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;

const TERRAIN_FS = `#version 300 es
precision highp float;
in vec3 vPos;
in vec3 vNorm;
in vec2 vMeta;
uniform float uDay;
uniform float uTime;
uniform vec2 uFocusXZ;
uniform float uMode; // 0=overview, 1=play, 2=editor-blueprint, 3=armory
out vec4 fragColor;

void main() {
  vec3 N = normalize(vNorm);
  vec3 L1 = normalize(vec3(-0.62, 0.72, -0.32));
  vec3 L2 = normalize(vec3(0.55, 0.42, 0.72));
  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  float rim = pow(1.0 - max(N.y, 0.0), 2.1);

  float elev = vMeta.x;
  float isWater = step(elev, -0.65);
  float hNorm = clamp((elev + 5.0) / 95.0, 0.0, 1.0);

  vec3 baseNight = mix(vec3(0.088, 0.116, 0.140), vec3(0.245, 0.296, 0.348), hNorm);
  vec3 colNight = baseNight * (0.48 + 0.78 * diff1 + 0.24 * diff2) + vec3(0.11, 0.15, 0.19) * rim;
  vec3 waterNight = mix(vec3(0.036, 0.064, 0.090), vec3(0.070, 0.120, 0.160), diff1 * 0.8 + 0.2);

  vec3 baseDay = mix(vec3(0.76, 0.79, 0.80), vec3(0.95, 0.96, 0.95), hNorm);
  vec3 colDay = baseDay * (0.64 + 0.42 * diff1 + 0.12 * diff2) - vec3(0.08) * rim;
  vec3 waterDay = mix(vec3(0.60, 0.71, 0.76), vec3(0.69, 0.79, 0.83), diff1);

  vec3 col = mix(mix(colNight, waterNight, isWater), mix(colDay, waterDay, isWater), uDay);

  // fwidth 屏幕空间抗锯齿超细等高线（6m 细线 / 24m 主线）
  float minorStep = 6.0;
  float majorStep = 24.0;
  float fMinor = abs(fract(elev / minorStep - 0.5) - 0.5) / max(fwidth(elev / minorStep), 0.0001);
  float fMajor = abs(fract(elev / majorStep - 0.5) - 0.5) / max(fwidth(elev / majorStep), 0.0001);
  float lineMinor = (1.0 - smoothstep(0.0, 1.35, fMinor)) * (1.0 - isWater);
  float lineMajor = (1.0 - smoothstep(0.0, 1.75, fMajor)) * (1.0 - isWater);
  float shore = 1.0 - smoothstep(0.0, 2.2, abs(elev + 0.65) / max(fwidth(elev), 0.05));

  // 地图工坊模式：高反差精密雕版等高线稿
  float bp = step(1.5, uMode) * step(uMode, 2.5);
  vec3 cLine = mix(vec3(0.78, 0.88, 0.96), vec3(0.12, 0.18, 0.22), uDay);
  col = mix(col, mix(vec3(0.07, 0.10, 0.13), vec3(0.92, 0.94, 0.93), uDay), bp * 0.55);
  col = mix(col, cLine, lineMinor * mix(0.18, 0.52, bp));
  col = mix(col, cLine, lineMajor * mix(0.42, 0.88, bp));
  col = mix(col, mix(vec3(0.48, 0.78, 0.94), vec3(0.16, 0.36, 0.46), uDay), shore * 0.65);

  // 1.5km 极细经纬刻纹
  vec2 g = abs(fract(vPos.xz * 3.0 - 0.5) - 0.5) / max(fwidth(vPos.xz * 3.0), 0.0001);
  float gridLine = 1.0 - smoothstep(0.0, 1.25, min(g.x, g.y));
  col = mix(col, cLine, gridLine * mix(0.09, 0.26, bp));

  // 真实 Airbase 09/27 主跑道（[-1280..1260, 10..66]）
  float inRw = step(-0.286, vPos.x) * step(vPos.x, 0.282) * step(-0.004, vPos.z) * step(vPos.z, 0.022);
  float rwEdge = step(-0.292, vPos.x) * step(vPos.x, 0.288) * step(-0.009, vPos.z) * step(vPos.z, 0.027) - inRw;
  float rwDash = step(0.45, fract(vPos.x * 28.0)) * step(abs(vPos.z - 0.009), 0.0026) * inRw;
  vec3 rwBase = mix(vec3(0.04, 0.05, 0.06), vec3(0.18, 0.22, 0.26), uDay);
  col = mix(col, rwBase, inRw * 0.92);
  col = mix(col, vec3(1.0, 0.94, 0.0), (rwEdge * 0.72 + rwDash * 0.85) * mix(1.0, 0.75, uDay));

  // 开始作战模式：蚀刻于地形表面的三区肃清警戒等高环
  float isPlay = step(0.5, uMode) * step(uMode, 1.5);
  if (isPlay > 0.5) {
    float dA = length(vPos.xz - vec2(-0.56, -0.14));
    float dB = length(vPos.xz - vec2(0.02, -0.04));
    float dC = length(vPos.xz - vec2(0.56, -0.12));
    float rRing = 0.21;
    float ring = max(max(
      1.0 - smoothstep(0.0, 0.012, abs(dA - rRing)),
      1.0 - smoothstep(0.0, 0.012, abs(dB - rRing))),
      1.0 - smoothstep(0.0, 0.012, abs(dC - rRing)));
    float fillZ = max(max(smoothstep(rRing, 0.0, dA), smoothstep(rRing, 0.0, dB)), smoothstep(rRing, 0.0, dC));
    vec3 zCol = mix(vec3(1.0, 0.92, 0.08), vec3(0.85, 0.22, 0.25), 0.35);
    col = mix(col, zCol, ring * 0.72 + fillZ * 0.09);
  }

  // 纤细信号黄测绘激光扫掠（沿真实 3D 地形坡面起伏）
  float sweepX = mod(uTime * 0.22 + 1.15, 2.3) - 1.15;
  float dSweep = vPos.x - sweepX;
  float laser = exp(-pow(dSweep * 135.0, 2.0));
  float trail = smoothstep(-0.14, 0.0, dSweep) * step(dSweep, 0.0) * 0.085;
  vec3 sig = mix(vec3(1.0, 0.94, 0.0), vec3(0.85, 0.68, 0.0), uDay);
  col += sig * (laser * 0.36 + trail) * mix(1.0, 0.42, uDay);

  // 当前地标光学聚焦光环
  float dFocus = length(vPos.xz - uFocusXZ);
  float pulseR = 0.09 + 0.028 * sin(uTime * 2.2);
  float haloRing = 1.0 - smoothstep(0.0, 0.012, abs(dFocus - pulseR));
  float haloGlow = exp(-dFocus * 6.5) * 0.26;
  col += sig * (haloGlow + haloRing * 0.72) * mix(1.0, 0.52, uDay);

  // 柔和圆形暗角融入表镜边缘
  float rDisk = length(vPos.xz);
  float alpha = 1.0 - smoothstep(1.08, 1.32, rDisk);
  col *= mix(1.0, 0.56, smoothstep(0.75, 1.24, rDisk));

  fragColor = vec4(col, alpha);
}`;

const BUILDING_VS = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNorm;
layout(location=2) in float aHero;
uniform mat4 uMVP;
out vec3 vPos;
out vec3 vNorm;
out float vHero;
void main() {
  vPos = aPos;
  vNorm = aNorm;
  vHero = aHero;
  gl_Position = uMVP * vec4(aPos, 1.0);
}`;

const BUILDING_FS = `#version 300 es
precision highp float;
in vec3 vPos;
in vec3 vNorm;
in float vHero;
uniform float uDay;
uniform float uTime;
out vec4 fragColor;
void main() {
  vec3 N = normalize(vNorm);
  float top = smoothstep(0.5, 0.95, N.y);
  float sideLight = max(dot(N, normalize(vec3(-0.6, 0.65, -0.4))), 0.0);

  vec3 nightRoof = mix(vec3(0.62, 0.70, 0.77), vec3(1.0, 0.94, 0.12), vHero * 0.85);
  vec3 nightWall = mix(vec3(0.14, 0.18, 0.22), vec3(0.32, 0.39, 0.46), sideLight);
  vec3 dayRoof = mix(vec3(0.97, 0.98, 0.98), vec3(0.96, 0.84, 0.05), vHero * 0.85);
  vec3 dayWall = mix(vec3(0.32, 0.38, 0.43), vec3(0.56, 0.62, 0.66), sideLight);

  vec3 col = mix(mix(nightWall, nightRoof, top), mix(dayWall, dayRoof, top), uDay);

  float sweepX = mod(uTime * 0.22 + 1.15, 2.3) - 1.15;
  float glint = exp(-pow((vPos.x - sweepX) * 95.0, 2.0)) * top;
  col += vec3(1.0, 0.94, 0.0) * glint * 0.45;

  float alpha = 1.0 - smoothstep(1.08, 1.30, length(vPos.xz));
  fragColor = vec4(col, alpha);
}`;

function mul4(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function persp(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2);
  const nf = 1 / (near - far);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0]);
}

function lookAt(eye, tgt) {
  let zx = eye[0] - tgt[0], zy = eye[1] - tgt[1], zz = eye[2] - tgt[2];
  const zl = Math.hypot(zx, zy, zz) || 1;
  zx /= zl; zy /= zl; zz /= zl;
  let xx = zz, xy = 0, xz = -zx;
  const xl = Math.hypot(xx, xy, xz) || 1;
  xx /= xl; xy /= xl; xz /= xl;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function projectPoint(mvp, x, y, z) {
  const cx = mvp[0] * x + mvp[4] * y + mvp[8] * z + mvp[12];
  const cy = mvp[1] * x + mvp[5] * y + mvp[9] * z + mvp[13];
  const cw = mvp[3] * x + mvp[7] * y + mvp[11] * z + mvp[15];
  return { x: (cx / cw) * 0.5 + 0.5, y: 0.5 - (cy / cw) * 0.5 };
}

function createWebGL2Renderer(canvas) {
  const gl = canvas.getContext('webgl2', { antialias: true, alpha: true, premultipliedAlpha: true });
  if (!gl) return null;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const msg = gl.getShaderInfoLog(sh);
      gl.deleteShader(sh);
      throw new Error(msg || 'Shader compile failed');
    }
    return sh;
  };
  const link = (vs, fs) => {
    const prog = gl.createProgram();
    const s1 = compile(gl.VERTEX_SHADER, vs);
    const s2 = compile(gl.FRAGMENT_SHADER, fs);
    gl.attachShader(prog, s1);
    gl.attachShader(prog, s2);
    gl.linkProgram(prog);
    gl.deleteShader(s1);
    gl.deleteShader(s2);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    return prog;
  };

  let terrainProg, bldProg;
  try {
    terrainProg = link(TERRAIN_VS, TERRAIN_FS);
    bldProg = link(BUILDING_VS, BUILDING_FS);
  } catch {
    return null;
  }

  const uT = {
    mvp: gl.getUniformLocation(terrainProg, 'uMVP'),
    day: gl.getUniformLocation(terrainProg, 'uDay'),
    time: gl.getUniformLocation(terrainProg, 'uTime'),
    focus: gl.getUniformLocation(terrainProg, 'uFocusXZ'),
    mode: gl.getUniformLocation(terrainProg, 'uMode'),
  };
  const uB = {
    mvp: gl.getUniformLocation(bldProg, 'uMVP'),
    day: gl.getUniformLocation(bldProg, 'uDay'),
    time: gl.getUniformLocation(bldProg, 'uTime'),
  };

  const { n, minX, minZ, span } = AIRBASE_RELIEF_META;
  const side = n + 1;
  const elevGrid = getElevGrid();
  const hScale = 0.0022;

  // 1. 构建 129×129 真实 Airbase 高程网格与法线
  const vData = new Float32Array(side * side * 8);
  const stepWorld = 2.0 / n;
  for (let iz = 0; iz < side; iz++) {
    for (let ix = 0; ix < side; ix++) {
      const idx = iz * side + ix;
      const e = elevGrid[idx];
      const eL = elevGrid[iz * side + Math.max(0, ix - 1)];
      const eR = elevGrid[iz * side + Math.min(n, ix + 1)];
      const eU = elevGrid[Math.max(0, iz - 1) * side + ix];
      const eD = elevGrid[Math.min(n, iz + 1) * side + ix];
      const dx = ((eR - eL) * hScale) / (2.0 * stepWorld);
      const dz = ((eD - eU) * hScale) / (2.0 * stepWorld);
      let nx = -dx, ny = 1.0, nz = -dz;
      const nl = Math.hypot(nx, ny, nz) || 1;
      const o = idx * 8;
      vData[o] = (ix / n) * 2 - 1;
      vData[o + 1] = Math.max(-0.65, e) * hScale;
      vData[o + 2] = (iz / n) * 2 - 1;
      vData[o + 3] = nx / nl;
      vData[o + 4] = ny / nl;
      vData[o + 5] = nz / nl;
      vData[o + 6] = e;
      vData[o + 7] = e <= -0.65 ? 1 : 0;
    }
  }
  const indices = new Uint32Array(n * n * 6);
  let ptr = 0;
  for (let iz = 0; iz < n; iz++) {
    for (let ix = 0; ix < n; ix++) {
      const a = iz * side + ix, b = a + 1, c = a + side, d = c + 1;
      indices[ptr++] = a; indices[ptr++] = c; indices[ptr++] = b;
      indices[ptr++] = b; indices[ptr++] = c; indices[ptr++] = d;
    }
  }

  const tVao = gl.createVertexArray();
  gl.bindVertexArray(tVao);
  const tVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, tVbo);
  gl.bufferData(gl.ARRAY_BUFFER, vData, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  const tIbo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, tIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

  // 2. 构建 850 栋真实 Airbase 建筑 3D 实体网格（顶面 + 四立面，1 次 DrawCall）
  const bFloats = new Float32Array(AIRBASE_BUILDINGS.length * 30 * 7);
  let bp = 0;
  const pushTri = (p1, p2, p3, norm, hero) => {
    for (const p of [p1, p2, p3]) {
      bFloats[bp++] = p[0]; bFloats[bp++] = p[1]; bFloats[bp++] = p[2];
      bFloats[bp++] = norm[0]; bFloats[bp++] = norm[1]; bFloats[bp++] = norm[2];
      bFloats[bp++] = hero;
    }
  };
  for (const [wx, , wz, fw, fh, fd, yaw] of AIRBASE_BUILDINGS) {
    const cx = toNorm(wx, minX);
    const cz = toNorm(wz, minZ);
    const baseY = Math.max(-0.65, sampleElev(wx, wz)) * hScale;
    const hw = Math.max(0.0045, (fw / span) * 1.15);
    const hd = Math.max(0.0045, (fd / span) * 1.15);
    const hh = Math.max(0.012, fh * hScale * 1.65);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const nearSite = AIRBASE_SITES.some(st => Math.hypot(wx - st.mapCoord[0], wz - st.mapCoord[1]) < 620) ? 1.0 : 0.0;
    const rot = (lx, ly, lz) => [cx + lx * c - lz * s, baseY + ly, cz + lx * s + lz * c];
    const b0 = rot(-hw, 0, -hd), b1 = rot(hw, 0, -hd), b2 = rot(hw, 0, hd), b3 = rot(-hw, 0, hd);
    const t0 = rot(-hw, hh, -hd), t1 = rot(hw, hh, -hd), t2 = rot(hw, hh, hd), t3 = rot(-hw, hh, hd);
    pushTri(t0, t3, t2, [0, 1, 0], nearSite); pushTri(t0, t2, t1, [0, 1, 0], nearSite);
    pushTri(b0, b1, t1, [s, 0, -c], nearSite); pushTri(b0, t1, t0, [s, 0, -c], nearSite);
    pushTri(b1, b2, t2, [c, 0, s], nearSite);  pushTri(b1, t2, t1, [c, 0, s], nearSite);
    pushTri(b2, b3, t3, [-s, 0, c], nearSite); pushTri(b2, t3, t2, [-s, 0, c], nearSite);
    pushTri(b3, b0, t0, [-c, 0, -s], nearSite); pushTri(b3, t0, t3, [-c, 0, -s], nearSite);
  }
  const bVao = gl.createVertexArray();
  gl.bindVertexArray(bVao);
  const bVbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, bVbo);
  gl.bufferData(gl.ARRAY_BUFFER, bFloats, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 28, 24);
  const bVertCount = AIRBASE_BUILDINGS.length * 30;

  let curZoom = 1.0, curFocusX = 0, curFocusZ = 0.04;

  return {
    paint(state, cssSize) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.max(1, Math.round(cssSize * dpr));
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px;
        canvas.height = px;
      }
      gl.viewport(0, 0, px, px);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const siteIdx = Number.isInteger(state.siteIndex) && state.siteIndex >= 0 && state.siteIndex < AIRBASE_SITES.length
        ? state.siteIndex : 0;
      const activeSite = AIRBASE_SITES[siteIdx];
      const focusX = toNorm(activeSite.mapCoord[0], minX);
      const focusZ = toNorm(activeSite.mapCoord[1], minZ);

      const targetZoom = state.place === 0 ? 0.78 : state.place === 1 ? 0.88 : 1.0;
      const tx = state.place === 0 ? -0.04 : focusX * 0.12;
      const tz = state.place === 0 ? 0.02 : focusZ * 0.12;
      const lerp = state.reduce ? 1.0 : 0.14;
      curZoom += (targetZoom - curZoom) * lerp;
      curFocusX += (tx - curFocusX) * lerp;
      curFocusZ += (tz - curFocusZ) * lerp;

      const t = state.reduce ? 0.85 : state.time;
      const angleParallax = Number.isFinite(state.angle) ? Math.sin((state.angle * Math.PI) / 180) * 0.055 : 0;
      const yaw = 0.08 + angleParallax + (state.reduce ? 0 : Math.sin(t * 0.16) * 0.035);
      const pitch = 0.96;
      // 匹配 .cover-glass（78% 直径）的黄金微缩视距
      const dist = 4.48 * curZoom;
      const eye = [
        curFocusX + Math.sin(yaw) * Math.cos(pitch) * dist,
        Math.sin(pitch) * dist,
        curFocusZ + Math.cos(yaw) * Math.cos(pitch) * dist,
      ];
      const mvp = mul4(persp(0.58, 1.0, 0.1, 24), lookAt(eye, [curFocusX, 0.01, curFocusZ + 0.06]));
      const mode = state.place === 1 ? 1.0 : state.place === 2 ? 2.0 : state.place === 0 ? 3.0 : 0.0;
      const day = state.day ? 1.0 : 0.0;

      gl.useProgram(terrainProg);
      gl.uniformMatrix4fv(uT.mvp, false, mvp);
      gl.uniform1f(uT.day, day);
      gl.uniform1f(uT.time, t);
      gl.uniform2f(uT.focus, focusX, focusZ);
      gl.uniform1f(uT.mode, mode);
      gl.bindVertexArray(tVao);
      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_INT, 0);

      gl.useProgram(bldProg);
      gl.uniformMatrix4fv(uB.mvp, false, mvp);
      gl.uniform1f(uB.day, day);
      gl.uniform1f(uB.time, t);
      gl.bindVertexArray(bVao);
      gl.drawArrays(gl.TRIANGLES, 0, bVertCount);

      return AIRBASE_SITES.map(s => {
        const sx = toNorm(s.mapCoord[0], minX);
        const sz = toNorm(s.mapCoord[1], minZ);
        const sy = Math.max(-0.65, sampleElev(s.mapCoord[0], s.mapCoord[1])) * hScale + 0.03;
        const p = projectPoint(mvp, sx, sy, sz);
        return clampPinToGlass(p.x, p.y);
      });
    },
  };
}

// ============================================================================
// Canvas 2D 瑞士雕版 Hillshade 优雅降级回退（仅在无 WebGL2 环境启用）
// ============================================================================
function createHillshadeFallback(canvas) {
  const ctx = canvas.getContext('2d');
  const baked = {};
  const { n, minX, minZ, span } = AIRBASE_RELIEF_META;
  const side = n + 1;
  const elevGrid = getElevGrid();

  function bake(day) {
    const key = day ? 'day' : 'night';
    if (baked[key]) return baked[key];
    const S = 512;
    const off = document.createElement('canvas');
    off.width = off.height = S;
    const c = off.getContext('2d');
    const img = c.createImageData(S, S);
    const d = img.data;
    const pad = 0.16;
    for (let py = 0; py < S; py++) {
      const v = (py / (S - 1) - pad) / (1 - 2 * pad);
      const gz = Math.max(0, Math.min(n, v * n));
      const iz = Math.min(n - 1, Math.floor(gz)), fz = gz - iz;
      for (let px = 0; px < S; px++) {
        const u = (px / (S - 1) - pad) / (1 - 2 * pad);
        const gx = Math.max(0, Math.min(n, u * n));
        const ix = Math.min(n - 1, Math.floor(gx)), fx = gx - ix;
        const i00 = iz * side + ix;
        const e = (elevGrid[i00] * (1 - fx) + elevGrid[i00 + 1] * fx) * (1 - fz)
          + (elevGrid[i00 + side] * (1 - fx) + elevGrid[i00 + side + 1] * fx) * fz;
        const dx = (elevGrid[iz * side + Math.min(n, ix + 1)] - elevGrid[iz * side + Math.max(0, ix - 1)]) * 0.045;
        const dz = (elevGrid[Math.min(n, iz + 1) * side + ix] - elevGrid[Math.max(0, iz - 1) * side + ix]) * 0.045;
        const nl = Math.hypot(dx, 1, dz);
        const l1 = Math.max(0, (-dx / nl) * -0.65 + (1 / nl) * 0.68 + (-dz / nl) * -0.34);
        const hNorm = Math.max(0, Math.min(1, (e + 5) / 95));
        const water = e <= -0.65;
        let r, g, b;
        if (day) {
          if (water) { r = 158; g = 186; b = 199; }
          else { const base = 194 + hNorm * 48; r = base * (0.68 + 0.34 * l1); g = (base + 3) * (0.68 + 0.34 * l1); b = (base + 4) * (0.68 + 0.34 * l1); }
        } else {
          if (water) { r = 10 + l1 * 8; g = 20 + l1 * 14; b = 30 + l1 * 20; }
          else { const base = 34 + hNorm * 48; r = base * (0.52 + 0.72 * l1); g = (base + 7) * (0.52 + 0.72 * l1); b = (base + 14) * (0.52 + 0.72 * l1); }
        }
        const o = (py * S + px) * 4;
        d[o] = Math.max(0, Math.min(255, r));
        d[o + 1] = Math.max(0, Math.min(255, g));
        d[o + 2] = Math.max(0, Math.min(255, b));
        d[o + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    const toPx = (wx, wz) => [(pad + ((wx - minX) / span) * (1 - 2 * pad)) * S, (pad + ((wz - minZ) / span) * (1 - 2 * pad)) * S];
    const scalePx = ((1 - 2 * pad) * S) / span;
    for (const [wx, , wz, fw, , fd, yaw] of AIRBASE_BUILDINGS) {
      const [bx, by] = toPx(wx, wz);
      c.save(); c.translate(bx, by); c.rotate(yaw);
      c.fillStyle = day ? '#24323c' : '#b7c7d6';
      c.fillRect(-Math.max(1.5, fw * scalePx * 0.6), -Math.max(1.5, fd * scalePx * 0.6), Math.max(3, fw * scalePx * 1.2), Math.max(3, fd * scalePx * 1.2));
      c.restore();
    }
    const [rx1, ry1] = toPx(-1280, 38), [rx2] = toPx(1260, 38);
    c.fillStyle = day ? '#182026' : '#0a0e12';
    c.fillRect(rx1, ry1 - 3, rx2 - rx1, 6);
    c.strokeStyle = day ? '#c29e00' : '#ffef00';
    c.lineWidth = 1.2;
    c.strokeRect(rx1, ry1 - 3, rx2 - rx1, 6);
    baked[key] = off;
    return off;
  }

  return {
    paint(state, cssSize) {
      if (!ctx) return AIRBASE_SITES.map(() => ({ x: 0.5, y: 0.5 }));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const px = Math.max(1, Math.round(cssSize * dpr));
      if (canvas.width !== px || canvas.height !== px) { canvas.width = px; canvas.height = px; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, px, px);
      ctx.drawImage(bake(Boolean(state.day)), 0, 0, px, px);
      const pad = 0.16;
      return AIRBASE_SITES.map(s => clampPinToGlass(
        pad + ((s.mapCoord[0] - minX) / span) * (1 - 2 * pad),
        pad + ((s.mapCoord[1] - minZ) / span) * (1 - 2 * pad),
      ));
    },
  };
}

/** 创建中央 3D 微缩浮雕战术视窗（优先 WebGL2，自动降级 Canvas 2D Hillshade）。 */
export function createTacticalViewport(container) {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  container.replaceChildren(canvas);
  const renderer = createWebGL2Renderer(canvas) || createHillshadeFallback(canvas);
  return {
    paint(state, cssSize) {
      if (!cssSize) return null;
      return renderer.paint(state, cssSize);
    },
  };
}
