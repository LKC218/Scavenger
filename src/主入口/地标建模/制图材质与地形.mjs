import * as T from 'three';

/** 四阶克制工业建筑色板（哑光石膏混凝土 / 冷钛银钢 / 深钢蓝玻璃 / 信号黄）。 */
export const PALETTE = Object.freeze({
  paper: 0xf5f5f3,
  plasterBright: 0xf3f5f7,
  concrete: 0xe4e9ef,
  concreteMid: 0xcfd7e0,
  concreteDark: 0xb2bdc8,
  steelLight: 0x9aa6b4,
  steelMid: 0x768392,
  steelDark: 0x4f5c6a,
  asphalt: 0x3e4853,
  glassDeep: 0x243648,
  signalYellow: 0xffef00,
  terrainTop: 0xf0f2f4,
  terrainSlope: 0xd1dae4,
});

/**
 * 自研素模建筑微颗粒 PBR 材质（V011-B 棚拍级升级）：
 * - 顶点色驱动四阶冷暖灰度变化 + 细微建筑石膏/混凝土颗粒肌理；
 * - 强化的建筑底脚接触 AO，消除浮空感，让模型沉稳扎根台地；
 * - 高级建筑制图剖切美学：告别满墙黑白斑马纹！仅在贴近剖切平面的极薄断面边缘
 *   渲染锐利深炭墨黑与极细信号黄切口线，切开露出的内部空间保持素净立体明暗！
 */
export function createModelMaterial(sharedUniforms, opts = {}) {
  const mat = new T.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: opts.roughness ?? 0.85,
    metalness: opts.metalness ?? 0.10,
    side: T.DoubleSide,
    clippingPlanes: opts.clippingPlanes || [],
    clipShadows: true,
  });
  mat.customProgramCacheKey = () => `scv-arch-solid-v2-${opts.key || 'std'}`;
  mat.onBeforeCompile = shader => {
    shader.uniforms.uCutActive = sharedUniforms.uCutActive;
    shader.uniforms.uCutPlane = sharedUniforms.uCutPlane;
    shader.uniforms.uFadeRadius = sharedUniforms.uFadeRadius;
    shader.uniforms.uFadeCenter = sharedUniforms.uFadeCenter;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vScvWorldPos;
varying vec3 vScvWorldNrm;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vec4 scvWp = modelMatrix * vec4(transformed, 1.0);
vScvWorldPos = scvWp.xyz;
vScvWorldNrm = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uCutActive;
uniform vec4 uCutPlane;
uniform float uFadeRadius;
uniform vec2 uFadeCenter;
varying vec3 vScvWorldPos;
varying vec3 vScvWorldNrm;
float scvHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// 超细建筑石膏/混凝土颗粒质感
// 深色沥青与钢构使用更低的颗粒幅度，避免暗部颗粒随视角闪烁。
float scvGrain = (scvHash(floor(vScvWorldPos * 12.0)) - 0.5) * mix(0.006, 0.024, diffuseColor.g);
diffuseColor.rgb += scvGrain;
// 扎实的建筑底脚接触 AO（强化沉稳抓地感）
float scvFootAo = smoothstep(-0.25, 1.65, vScvWorldPos.y);
diffuseColor.rgb *= mix(0.84, 1.0, scvFootAo);
// 建筑制图级剖切表现：内部背面保持干净温暖灰素模，仅在切口边缘 0.18 单位绘深墨切口 + 细黄线
if (uCutActive > 0.5) {
  float cutDist = abs(dot(vScvWorldPos, uCutPlane.xyz) + uCutPlane.w);
  if (!gl_FrontFacing) {
    float innerGrad = mix(0.76, 0.92, clamp(vScvWorldPos.y / 14.0, 0.0, 1.0));
    diffuseColor.rgb = vec3(0.68, 0.72, 0.76) * innerGrad;
  }
  float rimInk = 1.0 - smoothstep(0.05, 0.22, cutDist);
  float rimYellow = 1.0 - smoothstep(0.01, 0.075, cutDist);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.17, 0.21), rimInk * 0.92);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.99, 0.93, 0.04), rimYellow * 0.85);
}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
float scvDist = length((vScvWorldPos.xz - uFadeCenter) / max(1.0, uFadeRadius));
float scvFog = smoothstep(0.78, 1.25, scvDist);
gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.961, 0.961, 0.953), scvFog * 0.58);`);
  };
  return mat;
}

/**
 * 现代建筑玻璃幕墙材质（告别死黑块！）：
 * 冷钢蓝底色 + 垂直天空亮度渐变 + 菲涅尔强晴空反光 + 隐约内部楼板水平折射层影。
 */
export function createGlassMaterial(opts = {}) {
  const mat = new T.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.14,
    metalness: 0.36,
    side: T.DoubleSide,
    clippingPlanes: opts.clippingPlanes || [],
    clipShadows: true,
  });
  mat.customProgramCacheKey = () => 'scv-arch-glass-v2';
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vScvGPos;
varying vec3 vScvGNrm;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vec4 scvGwp = modelMatrix * vec4(transformed, 1.0);
vScvGPos = scvGwp.xyz;
vScvGNrm = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vScvGPos;
varying vec3 vScvGNrm;`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
vec3 scvV = normalize(cameraPosition - vScvGPos);
vec3 scvN = normalize(gl_FrontFacing ? vScvGNrm : -vScvGNrm);
float scvFres = pow(1.0 - max(0.0, dot(scvN, scvV)), 2.0);
// 建筑玻璃垂直晴空渐变 + 斜向建筑反光带 + 隐约室内水平楼板层纹
float scvSkyGrad = clamp(vScvGPos.y / 14.0, 0.0, 1.0);
float scvBand = smoothstep(0.68, 0.90, sin((vScvGPos.x * 0.42 + vScvGPos.y * 0.72 + vScvGPos.z * 0.28) * 1.25));
float scvFloorShadow = smoothstep(0.76, 0.96, fract(vScvGPos.y * 0.92));
vec3 scvSkyRefl = mix(vec3(0.36, 0.50, 0.65), vec3(0.84, 0.91, 0.97), clamp(scvSkyGrad * 0.55 + scvBand * 0.55, 0.0, 1.0));
vec3 scvGlassLit = mix(gl_FragColor.rgb * 1.15, scvSkyRefl, clamp(0.28 + scvFres * 0.56 + scvBand * 0.18, 0.0, 0.86));
scvGlassLit *= mix(1.0, 0.82, scvFloorShadow * 0.55 * smoothstep(1.5, 3.0, vScvGPos.y));
gl_FragColor.rgb = scvGlassLit;`);
  };
  return mat;
}

/** 信号黄安全与战术标识材质（带克制自发光防暗沉，严格保持 #FFEF00 视觉锚点）。 */
export function createSignalMaterial(opts = {}) {
  return new T.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    emissive: new T.Color(0x4a4300),
    emissiveIntensity: 0.55,
    roughness: 0.40,
    metalness: 0.06,
    side: T.DoubleSide,
    clippingPlanes: opts.clippingPlanes || [],
    clipShadows: true,
  });
}

/** 航空障碍灯/脉冲助航灯自发光材质。 */
export function createBeaconMaterial(hex = 0xffef00, intensity = 1.1) {
  return new T.MeshBasicMaterial({
    color: hex,
    transparent: true,
    opacity: Math.min(1, intensity),
  });
}

/**
 * 建筑竞赛级「层叠等高线台地」连续地形生成器（V011-B 美学升级）：
 * - 对自然坡地施加柔和阶梯等高线雕塑（Architectural Foam-core Terracing），
 *   让斜阳在每级等高线阶面上投出清晰优雅的微明暗层次，彻底告别苍白平板地面！
 * - 片段着色器绘制锐利抗锯齿的次等高线、主等高线、微测绘格网与单条信号黄基准高程线；
 * - 边缘椭圆平滑融进大厅纸白底板，毫无生硬裁切边。
 */
export function createTerrainMesh(heightFn, config = {}) {
  const {
    width = 116, depth = 92, segX = 140, segZ = 112,
    centerX = 0, centerZ = 0,
    fadeRx = 46, fadeRz = 36,
    minorStep = 0.65, majorStep = 2.6,
    benchY = -0.75,
    terraceBlend = 0.42,
    clippingPlanes = [],
    waterCutY = -999,
  } = config;

  const geom = new T.PlaneGeometry(width, depth, segX, segZ);
  geom.rotateX(-Math.PI / 2);
  const pos = geom.attributes.position;
  const col = new Float32Array(pos.count * 3);
  const cHigh = new T.Color(PALETTE.terrainTop);
  const cMid = new T.Color(0xe1e7ee);
  const cLow = new T.Color(0xc2ceda);
  const cWaterBed = new T.Color(0xb8cadb);
  const tmp = new T.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + centerX;
    const z = pos.getZ(i) + centerZ;
    const rawY = heightFn(x, z);
    // 建筑模型微阶梯叠层效果：在平缓台地上保持平滑，在坡地上雕出清晰纸板等高线台阶！
    const stepCoord = rawY / minorStep;
    const frac = stepCoord - Math.floor(stepCoord);
    const smoothStep = Math.floor(stepCoord) + T.MathUtils.smoothstep(frac, 0.25, 0.78);
    const terracedY = smoothStep * minorStep;
    // 避开基准零平面的平坦跑道/厂区台基，只在离开平面时渐进混合阶梯
    const offFlat = T.MathUtils.smoothstep(Math.abs(rawY), 0.14, 0.45);
    const y = T.MathUtils.lerp(rawY, terracedY, terraceBlend * offFlat);
    pos.setXYZ(i, x, y, z);

    // 高程分层冷暖灰阶（谷地偏深冷灰蓝，台地洁净石膏白，山脊清爽亮白）
    const tLow = T.MathUtils.clamp((y + 4.5) / 4.5, 0, 1);
    const tHigh = T.MathUtils.clamp(y / 3.8, 0, 1);
    tmp.copy(cLow).lerp(cMid, tLow).lerp(cHigh, tHigh * 0.85);
    if (y < waterCutY) {
      const wt = T.MathUtils.clamp((waterCutY - y) / 2.2, 0, 1);
      tmp.lerp(cWaterBed, wt * 0.78);
    }
    col[i * 3] = tmp.r;
    col[i * 3 + 1] = tmp.g;
    col[i * 3 + 2] = tmp.b;
  }
  geom.setAttribute('color', new T.BufferAttribute(col, 3));
  geom.computeVertexNormals();

  const mat = new T.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.93,
    metalness: 0.0,
    transparent: true,
    depthWrite: true,
    clippingPlanes,
    clipShadows: true,
  });

  const uniforms = {
    uCenter: { value: new T.Vector2(centerX, centerZ) },
    uFadeR: { value: new T.Vector2(fadeRx, fadeRz) },
    uMinorStep: { value: minorStep },
    uMajorStep: { value: majorStep },
    uBenchY: { value: benchY },
    uWaterCutY: { value: waterCutY },
  };
  mat.userData.terrainUniforms = uniforms;
  mat.customProgramCacheKey = () => 'scv-topo-terrain-v2';
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vTopoPos;
varying vec3 vTopoNrm;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vec4 topoWp = modelMatrix * vec4(transformed, 1.0);
vTopoPos = topoWp.xyz;
vTopoNrm = normalize(mat3(modelMatrix) * objectNormal);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec2 uCenter;
uniform vec2 uFadeR;
uniform float uMinorStep;
uniform float uMajorStep;
uniform float uBenchY;
uniform float uWaterCutY;
varying vec3 vTopoPos;
varying vec3 vTopoNrm;

float scvContourLine(float value, float stepSize, float widthPx) {
  float coord = value / stepSize;
  float grid = abs(fract(coord - 0.5) - 0.5) / max(1e-4, fwidth(coord));
  return 1.0 - smoothstep(0.0, widthPx, grid);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
// 在所有坡面上雕琢清晰的建筑模型层叠等高线
float slopeMask = smoothstep(0.015, 0.11, 1.0 - abs(vTopoNrm.y));
float aboveWater = smoothstep(uWaterCutY - 0.05, uWaterCutY + 0.10, vTopoPos.y);
float minorL = scvContourLine(vTopoPos.y, uMinorStep, 1.35) * aboveWater * (0.22 + 0.78 * slopeMask);
float majorL = scvContourLine(vTopoPos.y, uMajorStep, 1.75) * aboveWater * (0.35 + 0.65 * slopeMask);
// 精致测绘网格线（每隔 5 单位）
float gx = scvContourLine(vTopoPos.x, 5.0, 1.0);
float gz = scvContourLine(vTopoPos.z, 5.0, 1.0);
float mapGrid = max(gx, gz) * 0.11 * aboveWater;
// 单条信号黄基准高程线（克制点亮谷地与台地分界）
float benchDist = abs(vTopoPos.y - uBenchY) / max(1e-4, fwidth(vTopoPos.y));
float benchL = (1.0 - smoothstep(0.0, 1.85, benchDist)) * aboveWater * slopeMask;

// 坡面微压暗增强阶梯立体感
diffuseColor.rgb *= mix(1.0, 0.90, slopeMask * 0.55);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.39, 0.47), minorL * 0.44 + mapGrid);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18, 0.24, 0.31), majorL * 0.68);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.99, 0.93, 0.04), benchL * 0.95);`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>
vec2 rel = (vTopoPos.xz - uCenter) / uFadeR;
float edge = length(rel);
float alphaFade = 1.0 - smoothstep(0.64, 1.0, edge);
gl_FragColor.rgb = mix(vec3(0.961, 0.961, 0.953), gl_FragColor.rgb, smoothstep(1.02, 0.56, edge));
gl_FragColor.a *= alphaFade;
if (gl_FragColor.a < 0.008) discard;`);
  };

  const mesh = new T.Mesh(geom, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.renderOrder = 0;
  return mesh;
}

/**
 * 东南湖岸的实时平面镜反射湖面。
 * - 升级至 960×540 同密度线性过滤 RT + 3 点柔化微漪采样，彻底消除 540p 放大下的横向阶梯锯齿；
 * - 清冽通透的莫兰迪冰灰蓝湖水渐变 + 轻盈微光波纹 + 边缘无缝融纸。
 */
export function createWaterMirror(config = {}) {
  const {
    width = 114, depth = 90, waterY = 0.0,
    centerX = 0, centerZ = 0,
    fadeRx = 47, fadeRz = 37,
  } = config;

  // 进入湖岸站后再由相机投影确定实际画幅，避免为未激活的场景分配全尺寸反射。
  const rt = new T.WebGLRenderTarget(1, 1, {
    minFilter: T.LinearFilter,
    magFilter: T.LinearFilter,
    format: T.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const texMatrix = new T.Matrix4();
  const biasMatrix = new T.Matrix4().set(
    0.5, 0.0, 0.0, 0.5,
    0.0, 0.5, 0.0, 0.5,
    0.0, 0.0, 0.5, 0.5,
    0.0, 0.0, 0.0, 1.0,
  );
  const uniforms = {
    uReflMap: { value: rt.texture },
    uTexMatrix: { value: texMatrix },
    uTime: { value: 0 },
    uCenter: { value: new T.Vector2(centerX, centerZ) },
    uFadeR: { value: new T.Vector2(fadeRx, fadeRz) },
    uWaterColor: { value: new T.Color(0xcbdbe8) },
    uDeepColor: { value: new T.Color(0x95b1c8) },
    uPaperColor: { value: new T.Color(PALETTE.paper) },
  };

  const mat = new T.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform mat4 uTexMatrix;
      varying vec4 vReflUv;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vReflUv = uTexMatrix * wp;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D uReflMap;
      uniform float uTime;
      uniform vec2 uCenter;
      uniform vec2 uFadeR;
      uniform vec3 uWaterColor;
      uniform vec3 uDeepColor;
      uniform vec3 uPaperColor;
      varying vec4 vReflUv;
      varying vec3 vWorldPos;

      void main() {
        vec2 uv = vReflUv.xy / max(0.0001, vReflUv.w);
        // 极克制平滑丝绸微漪（消除 540p 横向锯齿阶梯，保持建筑镜面倒影锐利优雅）
        float w1 = sin(vWorldPos.x * 0.95 + vWorldPos.z * 0.48 + uTime * 1.15);
        float w2 = cos(vWorldPos.x * 0.55 - vWorldPos.z * 1.35 - uTime * 0.85);
        vec2 ripple = vec2(w1 * 0.00075, w2 * 0.0011);
        vec2 baseUv = clamp(uv + ripple, vec2(0.004), vec2(0.996));
        // 轻度三点水平丝滑滤波，呈现高端湖面镜面质感
        vec4 r0 = texture2D(uReflMap, baseUv);
        vec4 r1 = texture2D(uReflMap, clamp(baseUv + vec2(0.0014, 0.0), vec2(0.004), vec2(0.996)));
        vec4 r2 = texture2D(uReflMap, clamp(baseUv - vec2(0.0014, 0.0), vec2(0.004), vec2(0.996)));
        vec4 refl = r0 * 0.56 + (r1 + r2) * 0.22;

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        float fresnel = pow(1.0 - max(0.05, viewDir.y), 1.9);

        // 清冽莫兰迪冰灰蓝湖水 + 建筑清晰镜面倒影
        vec3 baseWater = mix(uWaterColor, uDeepColor, clamp(fresnel * 0.62 + 0.16, 0.0, 0.72));
        float reflPresence = smoothstep(0.05, 0.58, refl.a);
        // 桥底倒影保留天光，离岸越远越融入水体。
        float clarity = 1.0 - 0.45 * smoothstep(7.0, 17.0, vWorldPos.z);
        vec3 mirrored = mix(baseWater, refl.rgb * 0.86 + vec3(0.07, 0.10, 0.14), reflPresence * (0.54 + fresnel * 0.16) * clarity);
        // 细腻水平湖波微光丝纹
        float streak = smoothstep(0.82, 0.98, sin(vWorldPos.z * 3.8 + w1 * 1.4 + uTime * 0.9)) * 0.055;
        vec3 finalRgb = mirrored + vec3(streak);

        // 四周柔顺淡入纸白底板（保留更开阔的左前湖面可见清透蓝色水体）
        float edge = length((vWorldPos.xz - uCenter) / uFadeR);
        float edgeAlpha = 1.0 - smoothstep(0.62, 1.0, edge);
        finalRgb = mix(uPaperColor, finalRgb, 1.0 - smoothstep(0.54, 1.02, edge));
        float alpha = clamp((0.76 + reflPresence * 0.20) * edgeAlpha, 0.0, 0.95);
        if (alpha < 0.01) discard;
        gl_FragColor = vec4(finalRgb, alpha);
      }
    `,
  });

  const mesh = new T.Mesh(new T.PlaneGeometry(width, depth, 1, 1).rotateX(-Math.PI / 2), mat);
  mesh.position.set(centerX, waterY, centerZ);
  mesh.renderOrder = 2;

  const mirrorCam = new T.PerspectiveCamera();
  const mirrorClipPlane = new T.Plane(new T.Vector3(0, 1, 0), -waterY + 0.05);

  function renderReflection(renderer, scene, mainCam, hideObjects = []) {
    mirrorCam.fov = mainCam.fov;
    mirrorCam.aspect = mainCam.aspect;
    mirrorCam.near = mainCam.near;
    mirrorCam.far = mainCam.far;
    if (mainCam.view && mainCam.view.enabled) {
      mirrorCam.setViewOffset(
        mainCam.view.fullWidth,
        mainCam.view.fullHeight,
        mainCam.view.offsetX,
        mainCam.view.offsetY,
        mainCam.view.width,
        mainCam.view.height,
      );
    } else {
      mirrorCam.clearViewOffset();
    }
    mirrorCam.position.copy(mainCam.position);
    mirrorCam.position.y = 2 * waterY - mirrorCam.position.y;

    const target = new T.Vector3(0, 0, -1).applyQuaternion(mainCam.quaternion).add(mainCam.position);
    target.y = 2 * waterY - target.y;
    mirrorCam.up.set(0, -1, 0);
    mirrorCam.lookAt(target);
    mirrorCam.updateMatrixWorld();
    mirrorCam.updateProjectionMatrix();

    texMatrix.copy(biasMatrix);
    texMatrix.multiply(mirrorCam.projectionMatrix);
    texMatrix.multiply(mirrorCam.matrixWorldInverse);

    const prevVis = mesh.visible;
    const savedHidden = hideObjects.map(o => [o, o.visible]);
    const prevShadowAuto = renderer.shadowMap.autoUpdate;
    const prevPlanes = renderer.clippingPlanes;
    mesh.visible = false;
    for (const [o] of savedHidden) o.visible = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.clippingPlanes = [...(prevPlanes || []), mirrorClipPlane];
    renderer.setRenderTarget(rt);
    renderer.setClearColor(0x000000, 0);
    renderer.clear();
    renderer.render(scene, mirrorCam);
    renderer.setRenderTarget(null);
    renderer.clippingPlanes = prevPlanes;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    mesh.visible = prevVis;
    for (const [o, v] of savedHidden) o.visible = v;
  }

  return {
    mesh,
    uniforms,
    renderReflection,
    resize(width, height) {
      rt.setSize(Math.ceil(width / 2), Math.ceil(height / 2));
    },
    dispose() {
      rt.dispose();
      mesh.geometry.dispose();
      mat.dispose();
    },
  };
}

/** 按同一条 z = slope × x + offset 定位竖直剖面及其示框。 */
export function createVerticalSection(width, height, centerX, offset, slope = 0) {
  const group = new T.Group();
  const hw = width * 0.5;
  const pts = [
    new T.Vector3(-hw, 0, 0), new T.Vector3(hw, 0, 0),
    new T.Vector3(hw, 0, 0), new T.Vector3(hw, height, 0),
    new T.Vector3(hw, height, 0), new T.Vector3(-hw, height, 0),
    new T.Vector3(-hw, height, 0), new T.Vector3(-hw, 0, 0),
  ];
  const lineGeom = new T.BufferGeometry().setFromPoints(pts);
  const lineMat = new T.LineBasicMaterial({ color: 0x3b4652, transparent: true, opacity: 0.38 });
  group.add(new T.LineSegments(lineGeom, lineMat));

  const c = 1.25;
  const tickPts = [
    new T.Vector3(-hw, 0, 0), new T.Vector3(-hw + c, 0, 0),
    new T.Vector3(-hw, 0, 0), new T.Vector3(-hw, c, 0),
    new T.Vector3(hw, 0, 0), new T.Vector3(hw - c, 0, 0),
    new T.Vector3(hw, 0, 0), new T.Vector3(hw, c, 0),
    new T.Vector3(-hw, height, 0), new T.Vector3(-hw + c, height, 0),
    new T.Vector3(-hw, height, 0), new T.Vector3(-hw, height - c, 0),
    new T.Vector3(hw, height, 0), new T.Vector3(hw - c, height, 0),
    new T.Vector3(hw, height, 0), new T.Vector3(hw, height - c, 0),
  ];
  const tickGeom = new T.BufferGeometry().setFromPoints(tickPts);
  const tickMat = new T.LineBasicMaterial({ color: PALETTE.signalYellow });
  group.add(new T.LineSegments(tickGeom, tickMat));

  group.visible = false;
  group.position.set(centerX, 0, slope * centerX + offset);
  group.rotation.y = -Math.atan(slope);
  const normal = new T.Vector3(slope, 0, -1).normalize();
  return { cutIndicator: group, cutPlane: { normal, constant: -normal.dot(group.position) } };
}
