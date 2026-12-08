#!/usr/bin/env python3
"""
Scavenger 尸群 8 方向 × 8 帧带法线动画广告牌离线确定性烘焙工具（SCAV-50 · M3）。

直接读取项目正式 `/zombies-v1/` 归档（7 款写实人形 Walker1~4 / Runner1~3 的 LOD2 骨骼网格、
KTX2 贴图与 RGBA16F 双四元数姿态），在 Edge 硬件 WebGL 下按 38° 战术俯视倾角确定性烘焙：
  - public/assets/horde-impostor/horde-impostor-albedo.png  (2048×1024 RGBA：未受光原始反照率 + Alpha)
  - public/assets/horde-impostor/horde-impostor-normal.png  (2048×1024 RGBA：世界/物体法线 RGB + Alpha)
  - public/assets/horde-impostor/manifest.json              (布局、角色表与 SHA-256 校验元数据)

图集布局（32 列 × 16 行，每格 64×64 px）：
  - 共 8 个 512×512 角色块（上排 4 块：Walker1~4；下排 4 块：Runner1~3 + Walker1 待机补位）；
  - 每个角色块内：列 = 8 帧循环奔跑/步态动画（frame 0..7），行 = 8 个水平方位角（dir 0..7，每 45° 一档）。
"""

from __future__ import annotations

import base64
import hashlib
import http.server
import json
import pathlib
import socketserver
import sys
import threading
from typing import Any

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "public" / "assets" / "horde-impostor"
ROLES = [
    ("ZOM_Walker1", "move"),
    ("ZOM_Walker2", "move"),
    ("ZOM_Walker3", "move"),
    ("ZOM_Walker4", "move"),
    ("ZOM_Runner1", "move"),
    ("ZOM_Runner2", "move"),
    ("ZOM_Runner3", "move"),
    ("ZOM_Walker1", "idle"),
]
TILE_PX = 64
DIRS = 8
FRAMES = 8
ATLAS_W = 4 * FRAMES * TILE_PX  # 2048
ATLAS_H = 2 * DIRS * TILE_PX    # 1024
ELEVATION_DEG = 38.0

BAKER_HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>Horde Impostor Atlas Baker</title>
<script type="importmap">
{
  "imports": {
    "three": "/vendor/build/three.module.js",
    "three/addons/": "/vendor/examples/jsm/"
  }
}
</script>
</head>
<body style="margin:0;background:#000;overflow:hidden">
<script type="module">
import * as THREE from 'three';
import { ZombieArchiveLoader } from '/src/程序化丧尸/丧尸流式加载器.mjs';
import { prepareClip, writeClipSample } from '/src/程序化丧尸/归档与姿态契约.mjs';

const SKIN_DECL = /* glsl */ `
  uniform highp sampler2D uZombiePose;
  uniform vec3 uPoseRow;
  attribute vec4 skinIndex;
  attribute vec4 skinWeight;

  mat3 zRot(vec4 q) {
    vec3 t = 2.0 * q.xyz;
    float xx = q.x * t.x, yy = q.y * t.y, zz = q.z * t.z;
    float xy = q.x * t.y, xz = q.x * t.z, yz = q.y * t.z;
    float wx = q.w * t.x, wy = q.w * t.y, wz = q.w * t.z;
    return mat3(1.0 - yy - zz, xy + wz, xz - wy,
                xy - wz, 1.0 - xx - zz, yz + wx,
                xz + wy, yz - wx, 1.0 - xx - yy);
  }

  void zSample(int x, vec3 rows, out vec4 qr, out vec4 qd) {
    int r0 = int(rows.x);
    int r1 = int(rows.y);
    vec4 qr0 = texelFetch(uZombiePose, ivec2(x, r0), 0);
    vec4 qd0 = texelFetch(uZombiePose, ivec2(x + 1, r0), 0);
    vec4 qr1 = texelFetch(uZombiePose, ivec2(x, r1), 0);
    vec4 qd1 = texelFetch(uZombiePose, ivec2(x + 1, r1), 0);
    if (dot(qr0, qr1) < 0.0) { qr1 = -qr1; qd1 = -qd1; }
    qr = mix(qr0, qr1, rows.z);
    qd = mix(qd0, qd1, rows.z);
  }

  void zAccum(float joint, float weight, inout mat3 rot, inout vec3 tr) {
    if (weight <= 0.0) return;
    int x = int(joint) * 2;
    vec4 qr, qd;
    zSample(x, uPoseRow, qr, qd);
    float invLen = 1.0 / max(1e-6, length(qr));
    qr *= invLen; qd *= invLen;
    qd -= dot(qr, qd) * qr;
    vec3 t = 2.0 * (qr.w * qd.xyz - qd.w * qr.xyz - cross(qd.xyz, qr.xyz));
    rot += weight * zRot(qr);
    tr += weight * t;
  }
`;

function makeBakeMaterial(asset, mode) {
  const poseU = { value: asset.pose };
  const rowU = { value: new THREE.Vector3(0, 0, 0) };
  const hasMap = Boolean(asset.material?.map);
  const mapU = { value: asset.material?.map || null };
  const colorU = { value: asset.material?.color ? asset.material.color.clone() : new THREE.Color(0xffffff) };
  const mat = new THREE.ShaderMaterial({
    transparent: false,
    depthTest: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uZombiePose: poseU,
      uPoseRow: rowU,
      uMap: mapU,
      uHasMap: { value: hasMap ? 1.0 : 0.0 },
      uBaseColor: colorU,
      uMode: { value: mode === 'normal' ? 1.0 : 0.0 },
    },
    vertexShader: SKIN_DECL + /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        vUv = uv;
        mat3 rot = mat3(0.0);
        vec3 tr = vec3(0.0);
        zAccum(skinIndex.x, skinWeight.x, rot, tr);
        zAccum(skinIndex.y, skinWeight.y, rot, tr);
        zAccum(skinIndex.z, skinWeight.z, rot, tr);
        zAccum(skinIndex.w, skinWeight.w, rot, tr);
        vec3 pos = rot * position + tr;
        vec3 nrm = normalize(rot * normal);
        vWorldNormal = normalize(mat3(modelMatrix) * nrm);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform float uHasMap;
      uniform vec3 uBaseColor;
      uniform float uMode;
      varying vec2 vUv;
      varying vec3 vWorldNormal;
      void main() {
        vec4 tex = uHasMap > 0.5 ? texture2D(uMap, vUv) : vec4(1.0);
        if (tex.a < 0.25) discard;
        if (uMode > 0.5) {
          vec3 n = normalize(vWorldNormal) * 0.5 + 0.5;
          gl_FragColor = vec4(n, 1.0);
        } else {
          // 存储 sRGB 近似反照率，供运行时解码后接受实时方向光与压暗档位统一调色
          vec3 col = clamp(tex.rgb * uBaseColor, 0.0, 1.0);
          gl_FragColor = vec4(col, 1.0);
        }
      }
    `,
  });
  return { mat, rowU };
}

window.__BAKE_IMPOSTOR_ATLAS__ = async function(spec) {
  const { roles, tilePx, dirs, frames, atlasW, atlasH, elevationDeg } = spec;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(tilePx, tilePx, false);
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const loader = new ZombieArchiveLoader(renderer, { baseUrl: '/zombies-v1' });
  await loader.loadCore();

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = atlasW;
  albedoCanvas.height = atlasH;
  const albedoCtx = albedoCanvas.getContext('2d');
  albedoCtx.clearRect(0, 0, atlasW, atlasH);

  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = atlasW;
  normalCanvas.height = atlasH;
  const normalCtx = normalCanvas.getContext('2d');
  normalCtx.clearRect(0, 0, atlasW, atlasH);

  const scene = new THREE.Scene();
  // 正交视锥：覆盖宽 1.38m × 高 2.10m，底部留白极少使脚底贴近 tile 底边
  const halfH = 1.06;
  const halfW = 1.06;
  const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 30);
  const elevRad = (elevationDeg * Math.PI) / 180;
  const camDist = 6.0;
  const camY = Math.sin(elevRad) * camDist;
  const camHoriz = Math.cos(elevRad) * camDist;

  const rowBuf = new Float32Array(3);
  const leases = new Map();

  for (let slotIdx = 0; slotIdx < roles.length; slotIdx++) {
    const [roleId, clipName] = roles[slotIdx];
    let lease = leases.get(roleId);
    if (!lease) {
      lease = await loader.acquire(roleId, 2);
      leases.set(roleId, lease);
    }
    const asset = lease.asset;
    const rawClip = asset.role.clips.find(c => c.id === clipName) || asset.role.clips[0];
    const clip = prepareClip(rawClip);

    const albedoMat = makeBakeMaterial(asset, 'albedo');
    const normalMat = makeBakeMaterial(asset, 'normal');
    const mesh = new THREE.Mesh(asset.geometry, albedoMat.mat);
    mesh.frustumCulled = false;
    scene.add(mesh);

    const blockCol = slotIdx % 4;
    const blockRow = Math.floor(slotIdx / 4);
    const baseX = blockCol * frames * tilePx;
    const baseY = blockRow * dirs * tilePx;

    for (let d = 0; d < dirs; d++) {
      // dir 0 = 从 +Z 正面看向角色（角色面朝相机）；顺时针步进 45°
      const azim = (d / dirs) * Math.PI * 2;
      camera.position.set(Math.sin(azim) * camHoriz, 0.94 + camY, Math.cos(azim) * camHoriz);
      camera.lookAt(0, 0.94, 0);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld(true);

      for (let f = 0; f < frames; f++) {
        const sampleT = (f / frames) * clip.duration;
        writeClipSample(clip, sampleT, rowBuf, 0);
        albedoMat.rowU.value.set(rowBuf[0], rowBuf[1], rowBuf[2]);
        normalMat.rowU.value.set(rowBuf[0], rowBuf[1], rowBuf[2]);

        const dx = baseX + f * tilePx;
        const dy = baseY + d * tilePx;

        mesh.material = albedoMat.mat;
        renderer.clear();
        renderer.render(scene, camera);
        albedoCtx.drawImage(renderer.domElement, dx, dy);

        mesh.material = normalMat.mat;
        renderer.clear();
        renderer.render(scene, camera);
        normalCtx.drawImage(renderer.domElement, dx, dy);
      }
    }

    scene.remove(mesh);
    albedoMat.mat.dispose();
    normalMat.mat.dispose();
  }

  for (const lease of leases.values()) lease.release();
  loader.dispose();
  renderer.dispose();

  return {
    albedoPng: albedoCanvas.toDataURL('image/png'),
    normalPng: normalCanvas.toDataURL('image/png'),
  };
};
</script>
</body>
</html>
"""


def make_static_server() -> tuple[socketserver.TCPServer, int]:
    sys.path.insert(0, str(ROOT / "scripts"))
    import 启动主服务 as main_srv

    class BakerHandler(main_srv.UnifiedHandler):
        def do_GET(self):
            if self.path.split("?", 1)[0] == "/__bake_impostor__.html":
                body = BAKER_HTML.encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            return super().do_GET()

    srv = main_srv.UnifiedServer(("127.0.0.1", 0), BakerHandler)
    port = srv.server_address[1]
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    return srv, port


def decode_data_url(data_url: str) -> bytes:
    header, b64 = data_url.split(",", 1)
    assert "image/png" in header
    return base64.b64decode(b64)


def bake() -> dict[str, Any]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    srv, port = make_static_server()
    base_url = f"http://127.0.0.1:{port}"
    errors: list[str] = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                channel="msedge",
                headless=True,
                args=["--use-gl=angle", "--use-angle=d3d11", "--enable-webgl", "--ignore-gpu-blocklist"],
            )
            page = browser.new_page(viewport={"width": 256, "height": 256})
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
            page.on("console", lambda m: errors.append(f"console.{m.type}: {m.text}") if m.type == "error" else None)
            page.goto(f"{base_url}/__bake_impostor__.html", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("() => typeof window.__BAKE_IMPOSTOR_ATLAS__ === 'function'", timeout=20000)
            result = page.evaluate(
                "(spec) => window.__BAKE_IMPOSTOR_ATLAS__(spec)",
                {
                    "roles": ROLES,
                    "tilePx": TILE_PX,
                    "dirs": DIRS,
                    "frames": FRAMES,
                    "atlasW": ATLAS_W,
                    "atlasH": ATLAS_H,
                    "elevationDeg": ELEVATION_DEG,
                },
            )
            browser.close()
    finally:
        srv.shutdown()
        srv.server_close()

    if errors:
        raise RuntimeError(f"烘焙页存在错误: {errors}")

    albedo_bytes = decode_data_url(result["albedoPng"])
    normal_bytes = decode_data_url(result["normalPng"])
    albedo_path = OUT_DIR / "horde-impostor-albedo.png"
    normal_path = OUT_DIR / "horde-impostor-normal.png"
    albedo_path.write_bytes(albedo_bytes)
    normal_path.write_bytes(normal_bytes)

    # 校验图像尺寸与非空像素覆盖率
    im_a = Image.open(albedo_path).convert("RGBA")
    im_n = Image.open(normal_path).convert("RGBA")
    assert im_a.size == (ATLAS_W, ATLAS_H), f"albedo 尺寸错误: {im_a.size}"
    assert im_n.size == (ATLAS_W, ATLAS_H), f"normal 尺寸错误: {im_n.size}"
    alpha_band = im_a.getchannel("A")
    opaque_px = sum(1 for v in alpha_band.getdata() if v > 32)
    coverage = opaque_px / (ATLAS_W * ATLAS_H)
    assert coverage > 0.05, f"图集有效覆盖率过低: {coverage:.4f}"

    manifest = {
        "schema": "horde-impostor-atlas-v1",
        "atlasWidth": ATLAS_W,
        "atlasHeight": ATLAS_H,
        "tilePx": TILE_PX,
        "gridCols": 4,
        "gridRows": 2,
        "dirs": DIRS,
        "frames": FRAMES,
        "elevationDeg": ELEVATION_DEG,
        "roles": [{"slot": idx, "roleId": r, "clip": c} for idx, (r, c) in enumerate(ROLES)],
        "files": {
            "albedo": {
                "path": "horde-impostor-albedo.png",
                "bytes": len(albedo_bytes),
                "sha256": hashlib.sha256(albedo_bytes).hexdigest(),
            },
            "normal": {
                "path": "horde-impostor-normal.png",
                "bytes": len(normal_bytes),
                "sha256": hashlib.sha256(normal_bytes).hexdigest(),
            },
        },
        "opaqueCoverage": round(coverage, 5),
    }
    manifest_path = OUT_DIR / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


if __name__ == "__main__":
    info = bake()
    print(json.dumps(info, ensure_ascii=False, indent=2))
