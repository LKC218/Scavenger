import * as THREE from 'three';
import {
  decodeSCVHHeightfield,
  decodeSCVPPatch,
  HybridTerrainSupport,
  safeTerrainHeightAt,
} from './高度支撑.mjs';
import {
  OUTSKIRTS_PALETTE_PRESETS,
  DEFAULT_OUTSKIRTS_CONFIG,
  isOutskirtsVisibleForFrustum,
  createObsidianOutskirtsSandtableGroup,
} from './外围算力沙盘.mjs';
export {
  decodeSCVHHeightfield,
  decodeSCVPPatch,
  HybridTerrainSupport,
  safeTerrainHeightAt,
  OUTSKIRTS_PALETTE_PRESETS,
  DEFAULT_OUTSKIRTS_CONFIG,
  isOutskirtsVisibleForFrustum,
};

/**
 * 构建带向下裙边（Skirt）的共享平面几何体，消除不同分辨率地形块之间的 T 型接缝裂纹。
 * 局部坐标 x, z 范围 [-0.5, 0.5]，skirt 顶点 y = -1.0（在顶点着色器按裙边深度下沉）。
 */
export function createSkirtedPlaneGeometry(segments = 32) {
  const n = segments + 1;
  const mainCount = n * n;
  const skirtCount = 4 * n;
  const totalVerts = mainCount + skirtCount;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);

  let vi = 0;
  for (let iz = 0; iz < n; iz++) {
    const v = iz / segments;
    const z = v - 0.5;
    for (let ix = 0; ix < n; ix++) {
      const u = ix / segments;
      const x = u - 0.5;
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = 0;
      positions[vi * 3 + 2] = z;
      normals[vi * 3 + 1] = 1;
      uvs[vi * 2] = u;
      uvs[vi * 2 + 1] = v;
      vi++;
    }
  }

  // 4 条边裙边顶点：top (iz=0), bottom (iz=segments), left (ix=0), right (ix=segments)
  const borderIndices = [];
  // top: iz=0, ix=0..segments
  for (let ix = 0; ix < n; ix++) borderIndices.push(ix);
  // right: ix=segments, iz=0..segments
  for (let iz = 0; iz < n; iz++) borderIndices.push(iz * n + segments);
  // bottom: iz=segments, ix=segments..0
  for (let ix = segments; ix >= 0; ix--) borderIndices.push(segments * n + ix);
  // left: ix=0, iz=segments..0
  for (let iz = segments; iz >= 0; iz--) borderIndices.push(iz * n);

  const skirtStart = mainCount;
  for (let i = 0; i < borderIndices.length; i++) {
    const src = borderIndices[i];
    positions[vi * 3] = positions[src * 3];
    positions[vi * 3 + 1] = -1; // 标记为裙边顶点
    positions[vi * 3 + 2] = positions[src * 3 + 2];
    normals[vi * 3 + 1] = 1;
    uvs[vi * 2] = uvs[src * 2];
    uvs[vi * 2 + 1] = uvs[src * 2 + 1];
    vi++;
  }

  const mainQuads = segments * segments;
  const skirtQuads = 4 * segments;
  const indices = new Uint32Array((mainQuads + skirtQuads) * 6);
  let ii = 0;
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * n + ix;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices[ii++] = a;
      indices[ii++] = c;
      indices[ii++] = b;
      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = d;
    }
  }

  for (let edge = 0; edge < 4; edge++) {
    const offset = edge * n;
    for (let k = 0; k < segments; k++) {
      const top0 = borderIndices[offset + k];
      const top1 = borderIndices[offset + k + 1];
      const bot0 = skirtStart + offset + k;
      const bot1 = skirtStart + offset + k + 1;
      indices[ii++] = top0;
      indices[ii++] = bot0;
      indices[ii++] = top1;
      indices[ii++] = top1;
      indices[ii++] = bot0;
      indices[ii++] = bot1;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

/**
 * 从 4x3 图集 PNG 解码构造 WebGL2 DataArrayTexture（默认按 540p 基线高质量下采样至 256×256×12，显存 16→4 MiB）。
 */
export async function loadTerrainArrayTexture(url, { targetTileSize = 256 } = {}) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('无法加载地表纹理数组图集: ' + url);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const srcTileSize = Math.max(64, Math.floor((bitmap.width || 2048) / 4));
  const tileSize = Math.max(64, Math.min(srcTileSize, Math.round(Number(targetTileSize) || 256)));
  const layers = 12;
  const canvas = document.createElement('canvas');
  canvas.width = tileSize;
  canvas.height = tileSize;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  const arrayData = new Uint8Array(tileSize * tileSize * 4 * layers);

  for (let i = 0; i < layers; i++) {
    const row = Math.floor(i / 4);
    const col = i % 4;
    ctx.clearRect(0, 0, tileSize, tileSize);
    ctx.drawImage(
      bitmap,
      col * srcTileSize,
      row * srcTileSize,
      srcTileSize,
      srcTileSize,
      0,
      0,
      tileSize,
      tileSize,
    );
    const imgData = ctx.getImageData(0, 0, tileSize, tileSize).data;
    arrayData.set(imgData, i * tileSize * tileSize * 4);
  }
  bitmap.close?.();
  canvas.width = 0;
  canvas.height = 0;

  const tex = new THREE.DataArrayTexture(arrayData, tileSize, tileSize, layers);
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 解码无损 SCVS Splatmap 控制文件（top4_idx RGBA8 + top4_wgt RGBA8 + grass_channel R8），
 * 避免 HTML5 Canvas 2D 预乘 Alpha 导致 Alpha=0 时 RGB 归零变黑。
 */
export async function loadSCVSSplatControl(urlOrBuffer) {
  let compBuf;
  if (urlOrBuffer instanceof ArrayBuffer) {
    compBuf = urlOrBuffer;
  } else if (ArrayBuffer.isView(urlOrBuffer)) {
    compBuf = urlOrBuffer.buffer.slice(urlOrBuffer.byteOffset, urlOrBuffer.byteOffset + urlOrBuffer.byteLength);
  } else {
    const response = await fetch(urlOrBuffer);
    if (!response.ok) throw new Error('无法加载 SCVS Splat 控制包: ' + urlOrBuffer);
    compBuf = await response.arrayBuffer();
  }
  let rawBuf = compBuf;
  const check = new DataView(compBuf);
  if (check.byteLength < 16 || check.getUint32(0, true) !== 0x53564353) {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(new Uint8Array(compBuf));
    writer.close();
    rawBuf = await new Response(ds.readable).arrayBuffer();
  }
  const dv = new DataView(rawBuf);
  if (dv.getUint32(0, true) !== 0x53564353 || dv.getUint32(4, true) !== 1) {
    throw new Error('SCVS Splat 控制包头部无效');
  }
  const width = dv.getUint32(8, true);
  const height = dv.getUint32(12, true);
  const pixels = width * height;
  const idxData = new Uint8Array(rawBuf, 16, pixels * 4);
  const wgtData = new Uint8Array(rawBuf, 16 + pixels * 4, pixels * 4);
  const grassData = new Uint8Array(rawBuf, 16 + pixels * 8, pixels);

  const makeTex = (arr, nearest) => {
    const tex = new THREE.DataTexture(new Uint8Array(arr), width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
    tex.colorSpace = THREE.NoColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
    tex.magFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  };

  const indexTexture = makeTex(idxData, false);
  const weightTexture = makeTex(wgtData, false);
  return {
    width,
    height,
    indexTexture,
    weightTexture,
    indexData: indexTexture.image.data,
    weightData: weightTexture.image.data,
    grassData: new Uint8Array(grassData),
  };
}

/**
 * 加载图像并同时保留 Canvas 像素缓冲（供宏观底色贴图使用）。
 */
export async function loadImageTextureWithData(url, {nearest = false, srgb = false} = {}) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('无法加载地表控制贴图: ' + url);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close?.();
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const tex = new THREE.DataTexture(new Uint8Array(imgData.data.buffer), canvas.width, canvas.height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
  tex.magFilter = nearest ? THREE.NearestFilter : THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return {texture: tex, data: tex.image.data, width: canvas.width, height: canvas.height};
}

/**
 * 将 4501x4501 uint16 高度场编码为 RG8 无损打包纹理（R=低8位, G=高8位），
 * 并在顶点着色器中精确还原 16-bit 高度与中心差分法线。
 */
export function createPackedHeightTexture(hf) {
  // 采用 2251x2251（4m 步距 GPU 纹理，仅 ~10 MiB 显存）RGBA8 (RG=高度uint16, B=normalY, A=role)
  const w = 2251;
  const h = 2251;
  const data = new Uint8Array(w * h * 4);
  const {width, height, qGrid, nyGrid, roleGrid} = hf;
  for (let iz = 0; iz < h; iz++) {
    const sz = Math.min(height - 1, Math.round((iz / (h - 1)) * (height - 1)));
    const srcRow = sz * width;
    const dstRow = iz * w;
    for (let ix = 0; ix < w; ix++) {
      const sx = Math.min(width - 1, Math.round((ix / (w - 1)) * (width - 1)));
      const q = qGrid[srcRow + sx];
      const di = (dstRow + ix) * 4;
      data[di] = q & 0xff;
      data[di + 1] = (q >> 8) & 0xff;
      data[di + 2] = nyGrid ? nyGrid[srcRow + sx] : 250;
      data[di + 3] = roleGrid ? roleGrid[srcRow + sx] : 1;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  tex.needsUpdate = true;
  return {texture: tex, data, width: w, height: h, step: 4.0};
}

/**
 * 同步更新 GPU 打包高度纹理（用于编辑器地形笔刷和道路压平实时反馈）
 */
export function syncPackedHeightTexture(packed, hf, region = null) {
  const {data, width: w, height: h} = packed;
  const {width: sw, height: sh, qGrid, nyGrid, roleGrid, roleGridHalf, halfWidth} = hf;
  const iz0 = region ? Math.max(0, Math.floor(region.iz0 / 2)) : 0;
  const iz1 = region ? Math.min(h - 1, Math.ceil(region.iz1 / 2)) : h - 1;
  const ix0 = region ? Math.max(0, Math.floor(region.ix0 / 2)) : 0;
  const ix1 = region ? Math.min(w - 1, Math.ceil(region.ix1 / 2)) : w - 1;
  for (let iz = iz0; iz <= iz1; iz++) {
    const sz = Math.min(sh - 1, iz * 2);
    const srcRow = sz * sw;
    const dstRow = iz * w;
    for (let ix = ix0; ix <= ix1; ix++) {
      const sx = Math.min(sw - 1, ix * 2);
      const q = qGrid[srcRow + sx];
      const di = (dstRow + ix) * 4;
      data[di] = q & 0xff;
      data[di + 1] = (q >> 8) & 0xff;
      if (nyGrid) data[di + 2] = nyGrid[srcRow + sx];
      if (roleGrid) data[di + 3] = roleGrid[srcRow + sx];
      else if (roleGridHalf) data[di + 3] = roleGridHalf[Math.min(halfWidth - 1, iz) * halfWidth + Math.min(halfWidth - 1, ix)];
    }
  }
  packed.texture.needsUpdate = true;
}

/**
 * 异步分片更新 GPU 打包高度纹理（专供后台全精度升级消除长任务，原同步接口保持兼容）。
 */
export async function syncPackedHeightTextureAsync(
  packed,
  hf,
  { region = null, yieldFn = null, sliceRows = 256, shouldAbort = null } = {},
) {
  const {data, width: w, height: h} = packed;
  const {width: sw, height: sh, qGrid, nyGrid, roleGrid, roleGridHalf, halfWidth} = hf;
  const iz0 = region ? Math.max(0, Math.floor(region.iz0 / 2)) : 0;
  const iz1 = region ? Math.min(h - 1, Math.ceil(region.iz1 / 2)) : h - 1;
  const ix0 = region ? Math.max(0, Math.floor(region.ix0 / 2)) : 0;
  const ix1 = region ? Math.min(w - 1, Math.ceil(region.ix1 / 2)) : w - 1;
  const stepRows = Math.max(32, Number(sliceRows) || 256);

  for (let izStart = iz0; izStart <= iz1; izStart += stepRows) {
    if (shouldAbort?.()) return false;
    const izEnd = Math.min(iz1, izStart + stepRows - 1);
    for (let iz = izStart; iz <= izEnd; iz++) {
      const sz = Math.min(sh - 1, iz * 2);
      const srcRow = sz * sw;
      const dstRow = iz * w;
      for (let ix = ix0; ix <= ix1; ix++) {
        const sx = Math.min(sw - 1, ix * 2);
        const q = qGrid[srcRow + sx];
        const di = (dstRow + ix) * 4;
        data[di] = q & 0xff;
        data[di + 1] = (q >> 8) & 0xff;
        if (nyGrid) data[di + 2] = nyGrid[srcRow + sx];
        if (roleGrid) data[di + 3] = roleGrid[srcRow + sx];
        else if (roleGridHalf) data[di + 3] = roleGridHalf[Math.min(halfWidth - 1, iz) * halfWidth + Math.min(halfWidth - 1, ix)];
      }
    }
    if (yieldFn && izEnd < iz1) {
      await yieldFn();
    }
  }
  if (shouldAbort?.()) return false;
  packed.texture.needsUpdate = true;
  return true;
}

/**
 * 创建基于 WebGL2 DataArrayTexture + Top-4 Splatmap + 随机哈希防平铺（Stochastic Tiling）
 * + GPU 16-bit 顶点位移的程序化地形材质。
 */
export function createProceduralTerrainMaterial({
  heightTex,
  terrainArrayTex,
  splatIndexTex,
  splatWeightTex,
  macroTintGrassTex,
  bounds,
  splatConfig,
  grassFieldTex = null,
  grassMaskTex = null,
  windTimeUniform = null,
  terrainGrassStrength = 1.0,
}) {
  const uvScales = new Float32Array(12);
  for (let i = 0; i < 12; i++) {
    uvScales[i] = splatConfig.layers[i]?.world_uv_scale?.[0] ?? 0.16;
  }

  let effectiveGrassFieldTex = grassFieldTex;
  if (!effectiveGrassFieldTex) {
    const fallbackData = new Uint8Array([
      165, 165, 128, 128, 165, 165, 128, 128,
      165, 165, 128, 128, 165, 165, 128, 128,
    ]);
    effectiveGrassFieldTex = new THREE.DataTexture(fallbackData, 2, 2, THREE.RGBAFormat);
    effectiveGrassFieldTex.wrapS = THREE.RepeatWrapping;
    effectiveGrassFieldTex.wrapT = THREE.RepeatWrapping;
    effectiveGrassFieldTex.magFilter = THREE.LinearFilter;
    effectiveGrassFieldTex.minFilter = THREE.LinearFilter;
    effectiveGrassFieldTex.colorSpace = THREE.NoColorSpace;
    effectiveGrassFieldTex.needsUpdate = true;
  }

  let effectiveGrassMaskTex = grassMaskTex;
  if (!effectiveGrassMaskTex) {
    const fallbackMask = new Uint8Array(2 * 2 * 4).fill(180);
    effectiveGrassMaskTex = new THREE.DataTexture(fallbackMask, 2, 2, THREE.RGBAFormat);
    effectiveGrassMaskTex.magFilter = THREE.LinearFilter;
    effectiveGrassMaskTex.minFilter = THREE.LinearFilter;
    effectiveGrassMaskTex.colorSpace = THREE.NoColorSpace;
    effectiveGrassMaskTex.needsUpdate = true;
  }

  const fallbackFogData = new Uint8Array([
    255, 255, 255, 0, 255, 255, 255, 0,
    255, 255, 255, 0, 255, 255, 255, 0,
  ]);
  const fallbackFogTex = new THREE.DataTexture(fallbackFogData, 2, 2, THREE.RGBAFormat);
  fallbackFogTex.magFilter = THREE.LinearFilter;
  fallbackFogTex.minFilter = THREE.LinearFilter;
  fallbackFogTex.wrapS = THREE.ClampToEdgeWrapping;
  fallbackFogTex.wrapT = THREE.ClampToEdgeWrapping;
  fallbackFogTex.flipY = false;
  fallbackFogTex.colorSpace = THREE.NoColorSpace;
  fallbackFogTex.needsUpdate = true;

  const uniforms = {
    uHeightMap: {value: heightTex.texture},
    uHeightTexSize: {value: new THREE.Vector2(heightTex.width, heightTex.height)},
    uMapBounds: {value: new THREE.Vector4(bounds.minX, bounds.minZ, bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ)},
    uHeightRange: {value: new THREE.Vector2(bounds.minH ?? -40.0, (bounds.maxH ?? 120.0) - (bounds.minH ?? -40.0))},
    uTerrainArray: {value: terrainArrayTex},
    uSplatIndex: {value: splatIndexTex},
    uSplatWeight: {value: splatWeightTex},
    uMacroTint: {value: macroTintGrassTex},
    uGrassFieldTex: {value: effectiveGrassFieldTex},
    uGrassMask: {value: effectiveGrassMaskTex},
    uFogPrevTex: {value: fallbackFogTex},
    uFogCurrTex: {value: fallbackFogTex},
    uFogBlendT: {value: 1.0},
    uFogEnabled: {value: 0.0},
    uWindTime: windTimeUniform || {value: 0.0},
    uTerrainGrassStrength: {value: terrainGrassStrength},
    uLayerScales: {value: uvScales},
    uCameraCenter: {value: new THREE.Vector3(0, 0, 85)},
    uCameraSpan: {value: 140.0},
    uSkirtDepth: {value: 5.5},
  };

  const material = new THREE.MeshStandardMaterial({
    roughness: 0.92,
    metalness: 0.02,
  });
  material.userData.render_role = 1;
  material.userData.proceduralUniforms = uniforms;

  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = `
      uniform sampler2D uHeightMap;
      uniform vec2 uHeightTexSize;
      uniform vec4 uMapBounds;
      uniform vec2 uHeightRange;
      uniform float uSkirtDepth;
      varying vec3 vWorldPos;
      varying float vSlope;

      float decodeHeightAt(vec2 worldXZ, out float outRole) {
        vec2 uv = clamp((worldXZ - uMapBounds.xy) / uMapBounds.zw, 0.0, 1.0);
        vec2 texel = uv * (uHeightTexSize - 1.0);
        vec2 i0 = floor(texel);
        vec2 f = texel - i0;
        vec2 i1 = min(i0 + 1.0, uHeightTexSize - 1.0);
        vec4 s00 = texture2D(uHeightMap, (i0 + 0.5) / uHeightTexSize);
        vec4 s10 = texture2D(uHeightMap, (vec2(i1.x, i0.y) + 0.5) / uHeightTexSize);
        vec4 s01 = texture2D(uHeightMap, (vec2(i0.x, i1.y) + 0.5) / uHeightTexSize);
        vec4 s11 = texture2D(uHeightMap, (i1 + 0.5) / uHeightTexSize);
        float q00 = floor(s00.r * 255.0 + 0.5) + floor(s00.g * 255.0 + 0.5) * 256.0;
        float q10 = floor(s10.r * 255.0 + 0.5) + floor(s10.g * 255.0 + 0.5) * 256.0;
        float q01 = floor(s01.r * 255.0 + 0.5) + floor(s01.g * 255.0 + 0.5) * 256.0;
        float q11 = floor(s11.r * 255.0 + 0.5) + floor(s11.g * 255.0 + 0.5) * 256.0;
        float r00 = floor(s00.a * 255.0 + 0.5);
        float r10 = floor(s10.a * 255.0 + 0.5);
        float r01 = floor(s01.a * 255.0 + 0.5);
        float r11 = floor(s11.a * 255.0 + 0.5);
        outRole = 0.0;
        if ( (r00 >= 1.5 && r00 <= 3.5) || (r10 >= 1.5 && r10 <= 3.5) || (r01 >= 1.5 && r01 <= 3.5) || (r11 >= 1.5 && r11 <= 3.5) ) {
          outRole = 2.0;
        }
        float q = mix(mix(q00, q10, f.x), mix(q01, q11, f.x), f.y);
        return uHeightRange.x + (min(q, 65534.0) / 65534.0) * uHeightRange.y;
      }
    ` + shader.vertexShader;

    shader.vertexShader = shader.vertexShader.replace(
      '#include <beginnormal_vertex>',
      `#include <beginnormal_vertex>
      vec4 worldProbe = modelMatrix * vec4(position.x, 0.0, position.z, 1.0);
      float dummyR;
      float hL = decodeHeightAt(worldProbe.xz + vec2(-3.0, 0.0), dummyR);
      float hR = decodeHeightAt(worldProbe.xz + vec2(3.0, 0.0), dummyR);
      float hD = decodeHeightAt(worldProbe.xz + vec2(0.0, -3.0), dummyR);
      float hU = decodeHeightAt(worldProbe.xz + vec2(0.0, 3.0), dummyR);
      vec3 worldN = normalize(vec3(hL - hR, 6.0, hD - hU));
      vSlope = 1.0 - clamp(worldN.y, 0.0, 1.0);
      // 抵消 modelMatrix 的非均匀缩放 (250, 1, 250)，使 normalMatrix * objectNormal 恢复精确世界法线
      objectNormal = normalize(vec3(worldN.x * modelMatrix[0][0], worldN.y, worldN.z * modelMatrix[2][2]));
      `
    );

    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `vec3 transformed = vec3(position.x, 0.0, position.z);
      vec4 wPos = modelMatrix * vec4(transformed, 1.0);
      float vRole = 0.0;
      float terrainY = decodeHeightAt(wPos.xz, vRole);
      if (vRole > 1.5) {
        // 道面与停机坪覆盖层下方微沉 0.14m，彻底消除道面与地形网格斜面穿插
        terrainY -= 0.14;
      }
      if (position.y < -0.5) {
        terrainY -= uSkirtDepth;
      }
      transformed.y = terrainY;
      vWorldPos = vec3(wPos.x, terrainY, wPos.z);
      `
    );

    shader.fragmentShader = `
      precision highp sampler2DArray;
      uniform sampler2D uHeightMap;
      uniform vec2 uHeightTexSize;
      uniform sampler2DArray uTerrainArray;
      uniform sampler2D uSplatIndex;
      uniform sampler2D uSplatWeight;
      uniform sampler2D uMacroTint;
      uniform sampler2D uGrassFieldTex;
      uniform sampler2D uGrassMask;
      uniform sampler2D uFogPrevTex;
      uniform sampler2D uFogCurrTex;
      uniform float uFogBlendT;
      uniform float uFogEnabled;
      uniform float uWindTime;
      uniform float uTerrainGrassStrength;
      uniform vec4 uMapBounds;
      uniform float uLayerScales[12];
      uniform vec3 uCameraCenter;
      uniform float uCameraSpan;
      varying vec3 vWorldPos;
      varying float vSlope;

      // 片元级 2m 高精度道面/水域掩码双线性插值（彻底消灭 8.75m 顶点级草边锯齿，0 discard）
      float sampleRoadClearance2m(vec2 worldXZ) {
        vec2 uv = clamp((worldXZ - uMapBounds.xy) / uMapBounds.zw, 0.0, 1.0);
        vec2 texel = uv * (uHeightTexSize - 1.0);
        vec2 i0 = floor(texel);
        vec2 f = texel - i0;
        vec2 i1 = min(i0 + 1.0, uHeightTexSize - 1.0);
        float r00 = floor(texture2D(uHeightMap, (i0 + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
        float r10 = floor(texture2D(uHeightMap, (vec2(i1.x, i0.y) + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
        float r01 = floor(texture2D(uHeightMap, (vec2(i0.x, i1.y) + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
        float r11 = floor(texture2D(uHeightMap, (i1 + 0.5) / uHeightTexSize).a * 255.0 + 0.5);
        float c00 = ((r00 >= 1.5 && r00 <= 3.5) || (r00 >= 4.5 && r00 <= 5.5)) ? 0.0 : 1.0;
        float c10 = ((r10 >= 1.5 && r10 <= 3.5) || (r10 >= 4.5 && r10 <= 5.5)) ? 0.0 : 1.0;
        float c01 = ((r01 >= 1.5 && r01 <= 3.5) || (r01 >= 4.5 && r01 <= 5.5)) ? 0.0 : 1.0;
        float c11 = ((r11 >= 1.5 && r11 <= 3.5) || (r11 >= 4.5 && r11 <= 5.5)) ? 0.0 : 1.0;
        return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
      }

      // 双尺度无缝抗平铺采样（消除网格重复感与分块边界锯齿）
      vec4 sampleStochasticLayer(int layerIdx, vec2 worldXZ, float scale, vec2 ddxW, vec2 ddyW) {
        vec2 uv1 = worldXZ * scale;
        vec2 uv2 = worldXZ * (scale * 0.27) + vec2(0.37 * float(layerIdx), 0.71 * float(layerIdx));
        vec4 s1 = textureGrad(uTerrainArray, vec3(uv1, float(layerIdx)), ddxW * scale, ddyW * scale);
        vec4 s2 = textureGrad(uTerrainArray, vec3(uv2, float(layerIdx)), ddxW * (scale * 0.27), ddyW * (scale * 0.27));
        return mix(s1, s2, 0.35);
      }
    ` + shader.fragmentShader;

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      `
      vec2 mapUV = clamp((vWorldPos.xz - uMapBounds.xy) / uMapBounds.zw, 0.0, 1.0);
      vec4 macroSample = texture2D(uMacroTint, mapUV);
      // 转换宏观底色到线性空间
      vec3 macroLinear = pow(max(macroSample.rgb, vec3(0.02)), vec3(2.2));
      vec2 ddxW = dFdx(vWorldPos.xz);
      vec2 ddyW = dFdy(vWorldPos.xz);

      float camDist = length(vWorldPos.xz - uCameraCenter.xz);
      float spanBlend = 1.0 - smoothstep(650.0, 1600.0, uCameraSpan);
      // 在近中景 (< 950m) 使用双线性插值的 8 固定生态通道混合 TextureArray，远景平滑过渡至宏观底色
      float detailBlend = (1.0 - smoothstep(420.0, 980.0, camDist)) * spanBlend;
      vec3 finalAlbedo = macroLinear;

      if (detailBlend > 0.01) {
        // 加入基于世界坐标的程序化 Perlin/Simplex 双频微扰（复刻原控制器 PerlinNoiseTile=5.0 自然边缘交融）
        vec2 pNoiseUV = vWorldPos.xz * 0.035;
        float n1 = sin(pNoiseUV.x * 1.7 + cos(pNoiseUV.y * 1.9)) * 0.5 + sin(pNoiseUV.y * 3.1 - cos(pNoiseUV.x * 2.7)) * 0.5;
        vec2 warpedMapUV = clamp(mapUV + vec2(n1, -n1) * 0.00055, 0.0, 1.0);

        vec4 w0_3 = texture2D(uSplatIndex, warpedMapUV);
        vec4 w4_7 = texture2D(uSplatWeight, warpedMapUV);
        // BlendMultiplay=2.0 幂次锐化与纹理高度混合
        w0_3 = pow(max(w0_3, vec4(0.0)), vec4(1.35));
        w4_7 = pow(max(w4_7, vec4(0.0)), vec4(1.35));
        float rawSum = dot(w0_3, vec4(1.0)) + dot(w4_7, vec4(1.0));
        float wSum = max(rawSum, 1e-4);
        w0_3 /= wSum;
        w4_7 /= wSum;

        vec3 splatColor = macroLinear;
        if (rawSum > 1e-3) {
          splatColor = vec3(0.0);
          if (w0_3.r > 0.01) splatColor += sampleStochasticLayer(0, vWorldPos.xz, uLayerScales[0], ddxW, ddyW).rgb * w0_3.r;
          if (w0_3.g > 0.01) splatColor += sampleStochasticLayer(1, vWorldPos.xz, uLayerScales[1], ddxW, ddyW).rgb * w0_3.g;
          if (w0_3.b > 0.01) splatColor += sampleStochasticLayer(2, vWorldPos.xz, uLayerScales[2], ddxW, ddyW).rgb * w0_3.b;
          if (w0_3.a > 0.01) splatColor += sampleStochasticLayer(3, vWorldPos.xz, uLayerScales[3], ddxW, ddyW).rgb * w0_3.a;
          if (w4_7.r > 0.01) splatColor += sampleStochasticLayer(4, vWorldPos.xz, uLayerScales[4], ddxW, ddyW).rgb * w4_7.r;
          if (w4_7.g > 0.01) splatColor += sampleStochasticLayer(6, vWorldPos.xz, uLayerScales[6], ddxW, ddyW).rgb * w4_7.g;
          if (w4_7.b > 0.01) splatColor += sampleStochasticLayer(8, vWorldPos.xz, uLayerScales[8], ddxW, ddyW).rgb * w4_7.b;
          if (w4_7.a > 0.01) splatColor += sampleStochasticLayer(10, vWorldPos.xz, uLayerScales[10], ddxW, ddyW).rgb * w4_7.a;
        }

        float luma = dot(splatColor, vec3(0.299, 0.587, 0.114));
        // 结合宏观色温标定与微观高频纹理，消除远近切换色差与边界锯齿
        vec3 calibratedDetail = mix(splatColor, macroLinear * clamp(0.76 + 0.48 * luma, 0.55, 1.45), 0.35);
        // 方案 A 第 1 层：地表融合微缩草绒 + 2m 精确路边柔边 + 柔风草浪（0 discard / 0 白沙噪点）
        float roadClearance = sampleRoadClearance2m(vWorldPos.xz);
        vec4 lowNoise = texture2D(uGrassFieldTex, vWorldPos.xz * 0.028);
        float roadSoft = smoothstep(0.14, 0.86, roadClearance + (lowNoise.a - 0.5) * 0.28);
        // 联合精确 grassMask、生态 Splat 通道及宏观绿意（兼顾城镇绿地与路边 2m 精准防锯齿切割）
        float greenness = clamp((macroSample.g * 1.15 - macroSample.r * 0.65 - macroSample.b * 0.40) * 4.2, 0.0, 1.0);
        float grassSplats = clamp(w0_3.r * 0.95 + w0_3.g * 1.0 + w0_3.b * 0.55 + w4_7.r * 0.75, 0.0, 1.0);
        float rawGrassWeight = max(texture2D(uGrassMask, warpedMapUV).r, clamp(grassSplats * 0.62 + greenness * 0.55, 0.0, 1.0));
        float grassCover = smoothstep(0.14, 0.48, rawGrassWeight + (lowNoise.a - 0.50) * 0.20) * roadSoft * uTerrainGrassStrength;

        if (grassCover > 0.005) {
          float macroPatch = lowNoise.b;
          vec3 freshLush = vec3(0.062, 0.156, 0.025);
          vec3 freshWarm = vec3(0.112, 0.162, 0.036);
          vec3 stylizedBase = mix(freshLush, freshWarm, smoothstep(0.24, 0.80, macroPatch));

          // 近景微缩草绒笔触（中远距平滑归 1.0，彻底消灭 180m–350m 子像素白点噪点）
          float microFade = (1.0 - smoothstep(105.0, 235.0, camDist)) * (1.0 - smoothstep(135.0, 285.0, uCameraSpan));
          float tuftTone = 1.0;
          if (microFade > 0.01) {
            float tA = texture2D(uGrassFieldTex, vWorldPos.xz * 0.135).r;
            mat2 rot37 = mat2(0.7986, -0.6018, 0.6018, 0.7986);
            float tB = texture2D(uGrassFieldTex, (rot37 * vWorldPos.xz) * 0.118 + vec2(0.37, 0.71)).g;
            tuftTone = mix(1.0, mix(0.76, 1.18, max(tA, tB)), microFade);
          }

          float wavePhase = vWorldPos.x * 0.045 + vWorldPos.z * 0.032 - uWindTime * 1.45;
          float windShadow = mix(1.0, 0.93 + 0.12 * sin(wavePhase), grassCover * (1.0 - smoothstep(180.0, 420.0, uCameraSpan)));
          vec3 ecoBase = calibratedDetail * vec3(0.74, 1.06, 0.56) + vec3(0.014, 0.042, 0.008);
          vec3 targetGrass = mix(ecoBase, stylizedBase, 0.68) * tuftTone * windShadow;
          calibratedDetail = mix(calibratedDetail, targetGrass, grassCover * 0.92);
        }
        // 坡度微调加深
        calibratedDetail *= (1.0 - vSlope * 0.25);
        finalAlbedo = mix(macroLinear, calibratedDetail, detailBlend);
      }

      // 直渲回退模式下的地表战争迷雾柔边混合（开启 EffectComposer FogOfWarPass 时 uFogEnabled=0 避免双重压暗）
      if (uFogEnabled > 0.5) {
        vec4 fogPrev = texture2D(uFogPrevTex, mapUV);
        vec4 fogCurr = texture2D(uFogCurrTex, mapUV);
        vec2 fogRG = mix(fogPrev.rg, fogCurr.rg, clamp(uFogBlendT, 0.0, 1.0));
        float fogLive = smoothstep(0.04, 0.92, fogRG.r);
        float fogExplored = smoothstep(0.04, 0.85, fogRG.g);
        float greyLuma = dot(finalAlbedo, vec3(0.2126, 0.7152, 0.0722));
        vec3 exploredTint = mix(finalAlbedo, vec3(greyLuma), 0.42) * 0.44 + vec3(0.016, 0.024, 0.034);
        vec3 unexploredTint = vec3(greyLuma) * 0.09 + vec3(0.007, 0.011, 0.018);
        vec3 fogBase = mix(unexploredTint, exploredTint, fogExplored);
        finalAlbedo = mix(fogBase, finalAlbedo, fogLive);
      }

      diffuseColor.rgb = finalAlbedo;
      `
    );
  };
  material.customProgramCacheKey = () => 'scavenger-procedural-terrain-splat-v1';
  return {material, uniforms};
}

/**
 * 共享地形网格池（PlaneGeometry Pool）：
 * - 全图常驻 1 个 192x192 宏观带裙边基底网格（确保从 70m 到 9000m 永远无空洞、无闪屏）；
 * - 围绕相机焦点动态重定位 25 个（5x5）近中景高细分 250m 地形块（中心 3x3 采用 64x64 分段，外环采用 32x32 分段）。
 */
export class ProceduralTerrainPool {
  constructor(material, bounds) {
    this.material = material;
    this.bounds = bounds;
    this.root = new THREE.Group();
    this.root.name = 'ProceduralTerrainRoot';

    this.geoHigh = createSkirtedPlaneGeometry(64);
    this.geoMid = createSkirtedPlaneGeometry(32);
    this.geoBase = createSkirtedPlaneGeometry(192);

    // 常驻全图底座（y 微降 0.08m 防止与近景高精度块 Z-fight，视野 > 1200m 时作为主力连续网格）
    this.baseMesh = new THREE.Mesh(this.geoBase, material);
    const w = bounds.maxX - bounds.minX;
    const d = bounds.maxZ - bounds.minZ;
    this.baseMesh.scale.set(w, 1, d);
    this.baseMesh.position.set((bounds.minX + bounds.maxX) * 0.5, -0.06, (bounds.minZ + bounds.maxZ) * 0.5);
    this.baseMesh.receiveShadow = true;
    this.baseMesh.frustumCulled = false;
    this.root.add(this.baseMesh);

    this.poolSize = 25; // 5x5 of 250m tiles = 1250m x 1250m high-detail ring around camera
    this.tiles = [];
    for (let i = 0; i < this.poolSize; i++) {
      const mesh = new THREE.Mesh(this.geoHigh, material);
      mesh.scale.set(250, 1, 250);
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      this.tiles.push(mesh);
    }
  }

  update(center, span, terrainTier = null) {
    const {minX, maxX, minZ, maxZ} = this.bounds;
    this.material.userData.proceduralUniforms.uCameraCenter.value.set(center.x, center.y ?? 0, center.z);
    this.material.userData.proceduralUniforms.uCameraSpan.value = span;

    // 接入 terrainTier 滞回状态；仅当真正切入宏观态时关闭 25 个精细块
    const useMacroOnly = terrainTier ? (terrainTier === 'macro') : (span > 1800);
    if (useMacroOnly) {
      this.baseMesh.position.y = 0;
      for (const mesh of this.tiles) mesh.visible = false;
      return 1;
    }

    // 1500m → 2070m 区间连续平滑调节全图粗底座下沉量 (-2.5m → -0.12m)，消除 1800m 切换瞬时跳闪
    const tRise = Math.max(0.0, Math.min(1.0, (span - 1500.0) / 570.0));
    this.baseMesh.position.y = -2.5 + tRise * (2.5 - 0.12);
    const baseTx = Math.max(2, Math.min(33, Math.floor((center.x - minX) / 250)));
    const baseTz = Math.max(2, Math.min(33, Math.floor((center.z - minZ) / 250)));

    let idx = 0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const tx = baseTx + dx;
        const tz = baseTz + dz;
        const mesh = this.tiles[idx++];
        const isInner = Math.abs(dx) <= 1 && Math.abs(dz) <= 1;
        mesh.geometry = isInner ? this.geoHigh : this.geoMid;
        mesh.position.set(minX + (tx + 0.5) * 250, 0, minZ + (tz + 0.5) * 250);
        mesh.visible = true;
      }
    }
    return 1 + this.poolSize;
  }

  visibleMeshes() {
    const list = [this.baseMesh];
    for (const t of this.tiles) if (t.visible) list.push(t);
    return list;
  }

  dispose() {
    this.geoHigh.dispose();
    this.geoMid.dispose();
    this.geoBase.dispose();
  }
}

/**
 * 根据道路中心线样条控制点动态生成贴地路面带状网格（供编辑器修改道路样条或新增道路实时渲染）。
 */
export function buildCustomRoadRibbonMesh(splines, heightAt, existingMaterial = null) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let vOffset = 0;

  for (const sp of splines) {
    if (!sp.custom && !sp.modified) continue;
    const pts = sp.points;
    if (!Array.isArray(pts) || pts.length < 2) continue;
    const halfW = (sp.width ?? 10) * 0.5;
    let distAccum = 0;

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      let tx = 0, tz = 1;
      if (i < pts.length - 1) {
        tx = pts[i + 1][0] - p[0];
        tz = pts[i + 1][2] - p[2];
      } else {
        tx = p[0] - pts[i - 1][0];
        tz = p[2] - pts[i - 1][2];
      }
      const len = Math.hypot(tx, tz) || 1;
      tx /= len;
      tz /= len;
      const nx = -tz;
      const nz = tx;

      if (i > 0) {
        distAccum += Math.hypot(p[0] - pts[i - 1][0], p[2] - pts[i - 1][2]);
      }
      const lx = p[0] - nx * halfW;
      const lz = p[2] - nz * halfW;
      const rx = p[0] + nx * halfW;
      const rz = p[2] + nz * halfW;
      const ly = (Number.isFinite(heightAt?.(lx, lz)) ? heightAt(lx, lz) : p[1]) + 0.06;
      const ry = (Number.isFinite(heightAt?.(rx, rz)) ? heightAt(rx, rz) : p[1]) + 0.06;

      positions.push(lx, ly, lz, rx, ry, rz);
      normals.push(0, 1, 0, 0, 1, 0);
      const vCoord = distAccum / Math.max(4, sp.width ?? 10);
      uvs.push(0, vCoord, 1, vCoord);

      if (i < pts.length - 1) {
        const a = vOffset + i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        indices.push(a, c, b, b, c, d);
      }
    }
    vOffset += pts.length * 2;
  }

  const geo = new THREE.BufferGeometry();
  if (positions.length > 0) {
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
  }
  const mat = existingMaterial ?? new THREE.MeshStandardMaterial({
    color: 0x4b4e52,
    roughness: 0.85,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  mat.userData.render_role = 2;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'CustomRoadRibbons';
  return mesh;
}

/**
 * 构建 9km 作战区外围「方案 A · 黑曜石珠粒算力沙盘（实装优化版）」（兼容既有 6 参数签名）：
 * 实际构造与每帧/显隐控制委派至 `./外围算力沙盘.mjs`。
 */
export function createMapOutskirtsSkirtMesh(bounds, _macroTintTex, skirtWidth = 5500.0, heightTex = null, _grassFieldTex = null, sharedUniforms = null) {
  return createObsidianOutskirtsSandtableGroup({
    THREE,
    bounds,
    skirtWidth,
    heightTex,
    sharedUniforms,
  });
}
