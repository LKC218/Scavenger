"""离线批拍全部 129 辆美军载具兵牌。

支持两种输出模式：
- `--mode atlas`（默认）：生成 **3/4 银白战术微浮雕（白模）** 单张纹理图集
  `local-data/程序化载具/V001-b4570e71/V7-银白微浮雕图集/portraits-atlas.{webp,json}`
  （12×11，单格 168×126，总尺寸 2016×1386），通过 `/portraits/atlas/...` 单请求分发。
- `--mode legacy-single`：保留旧版前斜 3/4 彩色透明底散图输出
  `local-data/程序化载具/V001-b4570e71/V6-兵牌插画/<slug>.webp`。

使用说明：
    python -X utf8 -B scripts/程序化载具/生成兵牌插画.py
    python -X utf8 -B scripts/程序化载具/生成兵牌插画.py --qa-out tmp/.../atlas-qa-sheet.png
    python -X utf8 -B scripts/程序化载具/生成兵牌插画.py --mode legacy-single --only US_A10 US_M1A2
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import sys
import time
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

from PIL import Image, ImageDraw, ImageFilter, ImageOps
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
VEH_DATA_DIR = ROOT / "local-data" / "程序化载具" / "V001-b4570e71"
PORTRAIT_DIR = VEH_DATA_DIR / "V6-兵牌插画"
ATLAS_DIR = VEH_DATA_DIR / "V7-银白微浮雕图集"
SUMMARY_JSON = VEH_DATA_DIR / "V2-全库编译" / "编译汇总.json"

PORTRAIT_W = 192
PORTRAIT_H = 264

ATLAS_COLS = 12
ATLAS_ROWS = 11
ATLAS_CELL_W = 168
ATLAS_CELL_H = 126
ATLAS_GUTTER_PX = 6
ATLAS_W = ATLAS_COLS * ATLAS_CELL_W
ATLAS_H = ATLAS_ROWS * ATLAS_CELL_H
ATLAS_CAPTURE_SIZE = 384

QA_TARGET_SLUGS = [
    "US_M1A2",
    "US_M1A2SEP2",
    "US_M2A2",
    "US_M2A3",
    "US_M3A2",
    "US_M6_Linebacker",
    "US_M7_BFIST",
    "US_M548A3",
    "US_STRYKER_ICV",
    "US_STRYKER_SHORAD",
    "US_M270",
    "US_AH64D",
    "US_UH60M",
    "US_A10",
    "US_F22",
    "US_MQ9",
]


def ensure_server_alive(base_url: str) -> None:
    opener = build_opener(ProxyHandler({}))
    with opener.open(f"{base_url}/healthz", timeout=4) as r:
        if r.status != 200:
            raise RuntimeError(f"主服务健康检查异常: HTTP {r.status}")


def _resolve_qa_slugs(vehicles: list[dict]) -> list[tuple[str, str]]:
    by_slug = {v["slug"]: v for v in vehicles if v.get("slug")}
    all_slugs = sorted(by_slug.keys())
    picked: list[tuple[str, str]] = []
    used: set[str] = set()
    for target in QA_TARGET_SLUGS:
        chosen = target if target in by_slug else None
        if chosen is None:
            low = target.lower()
            chosen = next((s for s in all_slugs if s not in used and low in s.lower()), None)
        if chosen is None:
            prefix = target.rsplit("_", 1)[0].lower()
            chosen = next((s for s in all_slugs if s not in used and s.lower().startswith(prefix)), None)
        if chosen and chosen not in used:
            used.add(chosen)
            picked.append((chosen, str(by_slug[chosen].get("role", "ground"))))
    for s in all_slugs:
        if len(picked) >= 16:
            break
        if s not in used:
            used.add(s)
            picked.append((s, str(by_slug[s].get("role", "ground"))))
    return picked[:16]


def _build_qa_sheet(atlas_img: Image.Image, slots: dict[str, list[int]], vehicles: list[dict], qa_out: Path) -> None:
    """在暗色 Scavenger 卡片底板上拼出 16 辆代表车审验拼贴图。"""
    qa_items = _resolve_qa_slugs(vehicles)
    cols, rows = 4, 4
    card_w, card_h = 216, 176
    pad, gap = 18, 12
    sheet_w = pad * 2 + cols * card_w + (cols - 1) * gap
    sheet_h = pad * 2 + 34 + rows * card_h + (rows - 1) * gap
    sheet = Image.new("RGBA", (sheet_w, sheet_h), (13, 14, 19, 255))
    draw = ImageDraw.Draw(sheet)
    draw.text((pad, 14), f"Scavenger 3/4 Silver-White Clay Atlas QA ({len(slots)} vehicles, {ATLAS_W}x{ATLAS_H})", fill=(240, 211, 114, 255))

    role_colors = {
        "fixed_wing": (177, 151, 252, 255),
        "uav": (177, 151, 252, 255),
        "rotorcraft": (104, 200, 255, 255),
        "ground": (56, 229, 192, 255),
    }

    for idx, (slug, role) in enumerate(qa_items):
        slot = slots.get(slug)
        if not slot:
            continue
        cx = pad + (idx % cols) * (card_w + gap)
        cy = pad + 34 + (idx // cols) * (card_h + gap)
        accent = role_colors.get(role, (56, 229, 192, 255))
        draw.rounded_rectangle((cx, cy, cx + card_w, cy + card_h), radius=8, fill=(20, 24, 34, 255), outline=(54, 61, 78, 255), width=1)
        draw.rectangle((cx + 1, cy + 1, cx + card_w - 1, cy + 3), fill=accent)

        sc, sr = slot
        cell = atlas_img.crop((sc * ATLAS_CELL_W, sr * ATLAS_CELL_H, (sc + 1) * ATLAS_CELL_W, (sr + 1) * ATLAS_CELL_H))
        ox = cx + (card_w - ATLAS_CELL_W) // 2
        oy = cy + 12
        sheet.alpha_composite(cell, (ox, oy))
        draw.text((cx + 10, cy + card_h - 24), f"{slug} [{sc},{sr}]", fill=(235, 239, 246, 255))

    qa_out.parent.mkdir(parents=True, exist_ok=True)
    sheet.convert("RGB").save(qa_out, format="PNG")


def render_atlas(base_url: str, qa_out: Path | None, force: bool) -> dict:
    """批拍全部 129 辆载具为 3/4 银白战术微浮雕（白模）单张纹理图集。"""
    ATLAS_DIR.mkdir(parents=True, exist_ok=True)
    atlas_webp_path = ATLAS_DIR / "portraits-atlas.webp"
    atlas_json_path = ATLAS_DIR / "portraits-atlas.json"

    summary = json.loads(SUMMARY_JSON.read_text(encoding="utf-8-sig"))
    vehicles = sorted(
        [v for v in summary.get("vehicles", []) if v.get("slug")],
        key=lambda v: str(v["slug"]),
    )
    if len(vehicles) > ATLAS_COLS * ATLAS_ROWS:
        raise RuntimeError(f"载具数量 {len(vehicles)} 超出 {ATLAS_COLS}x{ATLAS_ROWS} 图集容量")

    if not force and atlas_webp_path.is_file() and atlas_json_path.is_file() and qa_out is None:
        existing = json.loads(atlas_json_path.read_text(encoding="utf-8"))
        if existing.get("total") == len(vehicles) and existing.get("failed_count") == 0:
            return {**existing, "skipped": len(vehicles), "rendered": 0}

    t0 = time.perf_counter()
    atlas_img = Image.new("RGBA", (ATLAS_W, ATLAS_H), (0, 0, 0, 0))
    slots: dict[str, list[int]] = {}
    failed: list[dict] = []
    rendered = 0
    fit_box = (ATLAS_CELL_W - ATLAS_GUTTER_PX * 2, ATLAS_CELL_H - ATLAS_GUTTER_PX * 2)

    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="chrome",
            headless=True,
            args=[
                "--use-gl=angle",
                "--use-angle=d3d11",
                "--enable-webgl",
                "--ignore-gpu-blocklist",
            ],
        )
        ctx = browser.new_context(viewport={"width": 640, "height": 480})
        page = ctx.new_page()
        page.goto(f"{base_url}/armory", wait_until="domcontentloaded", timeout=30000)

        page.evaluate(
            f"""async () => {{
              const THREE = await import('three');
              const {{ ProceduralVehicleLoader }} = await import('/src/程序化载具/载具流式加载器.mjs');
              const {{ buildVehicleRigHierarchy }} = await import('/src/程序化地图/载具动效控制.mjs');
              const {{ createStylizedVehicleEnvMaps }} = await import('/src/程序化载具/载具风格化材质.mjs');

              const S = {ATLAS_CAPTURE_SIZE};
              const renderer = new THREE.WebGLRenderer({{
                antialias: true,
                alpha: true,
                preserveDrawingBuffer: true,
                powerPreference: 'high-performance',
              }});
              renderer.setPixelRatio(1);
              renderer.setSize(S, S, false);
              renderer.outputColorSpace = THREE.SRGBColorSpace;
              renderer.toneMapping = THREE.ACESFilmicToneMapping;
              renderer.toneMappingExposure = 1.12;
              renderer.setClearColor(0x000000, 0);

              const scene = new THREE.Scene();
              const envMaps = createStylizedVehicleEnvMaps(renderer);

              // 三点雕塑性棚拍布光：冷灰蓝底反压出立体感，适度主光防平顶过曝，强冷银轮廓光勾勒锐利边线
              const hemi = new THREE.HemisphereLight(0xf0f5ff, 0x56647a, 1.25);
              const keyLight = new THREE.DirectionalLight(0xffffff, 1.95);
              keyLight.position.set(18, 26, 16);
              const rimLight = new THREE.DirectionalLight(0xdcecff, 1.85);
              rimLight.position.set(-18, 15, -15);
              const fillLight = new THREE.DirectionalLight(0xd8e4f4, 0.72);
              fillLight.position.set(-12, 9, 18);
              scene.add(hemi, keyLight, rimLight, fillLight);

              const camera = new THREE.PerspectiveCamera(30, 1.0, 0.1, 1000);
              const loader = new ProceduralVehicleLoader(renderer, {{
                mode: 'archive',
                archiveBaseUrl: '/v3',
                baseUrl: '/v2',
                envMap: envMaps.armoryEnv,
                width: S,
                height: S,
              }});
              await loader.loadIndex();

              const stageGroup = new THREE.Group();
              scene.add(stageGroup);

              function makeClayMat(orig) {{
                if (!orig) return orig;
                const isGlass = Boolean(
                  orig.transparent
                  || orig.alphaMode === 'BLEND'
                  || orig.isMeshPhysicalMaterial
                  || /glass|canopy|window|windshield/i.test(orig.name || '')
                );
                if (isGlass) {{
                  if (Number.isFinite(orig.opacity) && orig.opacity < 0.15) {{
                    return new THREE.MeshBasicMaterial({{ visible: false, transparent: true, opacity: 0 }});
                  }}
                  return new THREE.MeshStandardMaterial({{
                    color: 0x354255,
                    roughness: 0.22,
                    metalness: 0.45,
                    transparent: true,
                    opacity: 0.78,
                    side: orig.side,
                    envMap: envMaps.armoryEnv,
                    envMapIntensity: 0.55,
                  }});
                }}
                if (orig.alphaTest > 0.05 && orig.map) {{
                  const m = new THREE.MeshStandardMaterial({{
                    color: 0xe4ebf5,
                    roughness: 0.60,
                    metalness: 0.14,
                    map: orig.map,
                    alphaTest: orig.alphaTest,
                    side: orig.side,
                    envMap: envMaps.armoryEnv,
                    envMapIntensity: 0.22,
                  }});
                  m.customProgramCacheKey = () => 'scv-clay-alpha-v1';
                  m.onBeforeCompile = (shader) => {{
                    shader.fragmentShader = shader.fragmentShader.replace(
                      '#include <map_fragment>',
                      '#include <map_fragment>\\ndiffuseColor.rgb = vec3(0.88, 0.91, 0.96);'
                    );
                  }};
                  return m;
                }}
                return new THREE.MeshStandardMaterial({{
                  color: 0xe4ebf5,
                  roughness: 0.60,
                  metalness: 0.14,
                  normalMap: orig.normalMap || null,
                  normalScale: orig.normalScale ? orig.normalScale.clone() : new THREE.Vector2(1, 1),
                  side: orig.side,
                  envMap: envMaps.armoryEnv,
                  envMapIntensity: 0.22,
                }});
              }}

              function computeVisibleBox(root) {{
                const box = new THREE.Box3();
                const tmp = new THREE.Box3();
                root.traverse((obj) => {{
                  if (!obj.isMesh || !obj.visible) return;
                  let cur = obj;
                  while (cur) {{
                    if (!cur.visible) return;
                    cur = cur.parent;
                  }}
                  if (!obj.geometry) return;
                  if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
                  if (!obj.geometry.boundingBox || obj.geometry.boundingBox.isEmpty()) return;
                  tmp.copy(obj.geometry.boundingBox).applyMatrix4(obj.matrixWorld);
                  box.union(tmp);
                }});
                return box;
              }}

              window.__PORTRAIT_CLAY_SHOOTER__ = {{
                async capture(slug, role) {{
                  while (stageGroup.children.length > 0) stageGroup.remove(stageGroup.children[0]);
                  const parsed = await loader.loadVehicleLod(slug, 0);
                  const rig = buildVehicleRigHierarchy(parsed, parsed.meta || null, {{ THREE, isScvveh: true }});
                  const unitRoot = new THREE.Group();
                  unitRoot.add(rig.rigBodyGroup);

                  if (role === 'fixed_wing' || role === 'uav') {{
                    rig.rigBodyGroup.rotation.set(0.08, 0, -0.30);
                  }} else if (role === 'rotorcraft') {{
                    rig.rigBodyGroup.rotation.set(0.07, 0, -0.08);
                    if (rig.rotorBlurDisc) rig.rotorBlurDisc.visible = false;
                    if (rig.tailBlurDisc) rig.tailBlurDisc.visible = false;
                  }}

                  const createdMats = [];
                  unitRoot.traverse((obj) => {{
                    if (obj.userData?.isStylizedOutline || (obj.name && obj.name.endsWith('_outline'))) {{
                      obj.visible = false;
                      return;
                    }}
                    if (!obj.isMesh) return;
                    if (Array.isArray(obj.material)) {{
                      const nextList = obj.material.map(m => {{
                        const cm = makeClayMat(m);
                        if (cm && cm !== m) createdMats.push(cm);
                        return cm;
                      }});
                      obj.material = nextList;
                      if (nextList.every(m => !m || m.visible === false)) obj.visible = false;
                    }} else if (obj.material) {{
                      const cm = makeClayMat(obj.material);
                      if (cm && cm !== obj.material) createdMats.push(cm);
                      obj.material = cm;
                      if (cm && cm.visible === false) obj.visible = false;
                    }}
                  }});

                  stageGroup.add(unitRoot);
                  unitRoot.updateMatrixWorld(true);

                  let box = computeVisibleBox(unitRoot);
                  if (box.isEmpty()) box = new THREE.Box3().setFromObject(unitRoot);
                  const center = box.getCenter(new THREE.Vector3());

                  const azDeg = (role === 'fixed_wing' || role === 'uav') ? 34 : (role === 'rotorcraft' ? 40 : 36);
                  const elDeg = (role === 'fixed_wing' || role === 'uav') ? 30 : (role === 'rotorcraft' ? 18 : 19);
                  const az = azDeg * Math.PI / 180;
                  const el = elDeg * Math.PI / 180;

                  const dir = new THREE.Vector3(
                    Math.sin(az) * Math.cos(el),
                    Math.sin(el),
                    Math.cos(az) * Math.cos(el)
                  ).normalize();
                  const worldUp = new THREE.Vector3(0, 1, 0);
                  const right = new THREE.Vector3().crossVectors(worldUp, dir).normalize();
                  const camUp = new THREE.Vector3().crossVectors(dir, right).normalize();

                  const tanHalf = Math.tan((camera.fov * Math.PI / 180) * 0.5);
                  const corners = [
                    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
                    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
                    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
                    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
                    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
                    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
                    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
                    new THREE.Vector3(box.max.x, box.max.y, box.max.z),
                  ];
                  let dist = 1.5;
                  for (const c of corners) {{
                    const rel = c.sub(center);
                    const xp = Math.abs(rel.dot(right));
                    const yp = Math.abs(rel.dot(camUp));
                    const zp = rel.dot(dir);
                    const need = zp + (Math.max(xp, yp) * 1.14) / tanHalf;
                    if (need > dist) dist = need;
                  }}

                  camera.position.copy(center).addScaledVector(dir, dist);
                  camera.lookAt(center);
                  camera.updateProjectionMatrix();
                  camera.updateMatrixWorld(true);

                  renderer.render(scene, camera);
                  const dataUrl = renderer.domElement.toDataURL('image/png');
                  stageGroup.remove(unitRoot);
                  for (const cm of createdMats) cm.dispose?.();
                  return dataUrl;
                }},
              }};
            }}"""
        )

        prefix = "data:image/png;base64,"
        for idx, v in enumerate(vehicles):
            slug = str(v["slug"])
            role = str(v.get("role", "ground"))
            col = idx % ATLAS_COLS
            row = idx // ATLAS_COLS
            try:
                data_url = page.evaluate(
                    "async ([s, r]) => await window.__PORTRAIT_CLAY_SHOOTER__.capture(s, r)",
                    [slug, role],
                )
                if not data_url.startswith(prefix):
                    raise ValueError(f"非 PNG dataUrl: {data_url[:40]}")
                raw = base64.b64decode(data_url[len(prefix):])
                frame = Image.open(io.BytesIO(raw)).convert("RGBA")
                bbox = frame.getbbox()
                if not bbox:
                    raise ValueError("渲染结果全透明")
                cropped = frame.crop(bbox)
                if cropped.width < 6 or cropped.height < 6:
                    raise ValueError(f"渲染像素区域过小: {cropped.size}")

                tile = ImageOps.contain(cropped, fit_box, Image.Resampling.LANCZOS)
                r_ch, g_ch, b_ch, a_ch = tile.split()
                rgb = Image.merge("RGB", (r_ch, g_ch, b_ch)).filter(
                    ImageFilter.UnsharpMask(radius=0.8, percent=42, threshold=4)
                )
                r2, g2, b2 = rgb.split()
                tile = Image.merge("RGBA", (r2, g2, b2, a_ch))

                alpha_vals = a_ch.get_flattened_data() if hasattr(a_ch, "get_flattened_data") else a_ch.getdata()
                non_zero_alpha = sum(1 for a in alpha_vals if a > 24)
                if non_zero_alpha < (ATLAS_CELL_W * ATLAS_CELL_H * 0.01):
                    raise ValueError(f"有效像素占比过低: {non_zero_alpha}")

                ox = col * ATLAS_CELL_W + (ATLAS_CELL_W - tile.width) // 2
                oy = row * ATLAS_CELL_H + (ATLAS_CELL_H - tile.height) // 2
                atlas_img.paste(tile, (ox, oy))
                slots[slug] = [col, row]
                rendered += 1
                if (idx + 1) % 20 == 0 or idx + 1 == len(vehicles):
                    print(f"[{idx + 1}/{len(vehicles)}] 已入图集 {slug} -> [{col},{row}] ({tile.width}x{tile.height})", flush=True)
            except Exception as err:
                failed.append({"slug": slug, "error": str(err)})
                print(f"[失败] {slug}: {err}", flush=True)

        browser.close()

    webp_buf = io.BytesIO()
    atlas_img.save(webp_buf, format="WEBP", quality=88, method=6)
    webp_bytes = webp_buf.getvalue()
    atlas_webp_path.write_bytes(webp_bytes)
    version = hashlib.sha256(webp_bytes).hexdigest()[:12]

    if qa_out is not None:
        _build_qa_sheet(atlas_img, slots, vehicles, qa_out)

    elapsed = round(time.perf_counter() - t0, 2)
    manifest = {
        "schema_version": 2,
        "style": "silver-white-clay-3q-v1",
        "version": version,
        "imageFile": "portraits-atlas.webp",
        "imageUrl": f"/portraits/atlas/portraits-atlas.webp?v={version}",
        "atlasWidth": ATLAS_W,
        "atlasHeight": ATLAS_H,
        "cols": ATLAS_COLS,
        "rows": ATLAS_ROWS,
        "cellWidth": ATLAS_CELL_W,
        "cellHeight": ATLAS_CELL_H,
        "gutterPx": ATLAS_GUTTER_PX,
        "total": len(vehicles),
        "rendered": rendered,
        "failed_count": len(failed),
        "failed": failed,
        "bytes": len(webp_bytes),
        "elapsed_sec": elapsed,
        "slots": slots,
    }
    atlas_json_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def render_portraits(base_url: str, only_slugs: list[str] | None, force: bool) -> dict:
    """旧版前斜 3/4 彩色透明底散图模式（兼容保留）。"""
    PORTRAIT_DIR.mkdir(parents=True, exist_ok=True)
    summary = json.loads(SUMMARY_JSON.read_text(encoding="utf-8-sig"))
    vehicles = summary.get("vehicles", [])
    if only_slugs:
        allow = set(only_slugs)
        vehicles = [v for v in vehicles if v.get("slug") in allow]

    pending = [
        v for v in vehicles
        if force or not (PORTRAIT_DIR / f"{v['slug']}.webp").is_file()
    ]
    if not pending:
        return {"total": len(vehicles), "rendered": 0, "skipped": len(vehicles), "failed": []}

    t0 = time.perf_counter()
    rendered = 0
    failed: list[dict] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            channel="chrome",
            headless=True,
            args=[
                "--use-gl=angle",
                "--use-angle=d3d11",
                "--enable-webgl",
                "--ignore-gpu-blocklist",
            ],
        )
        ctx = browser.new_context(viewport={"width": 640, "height": 480})
        page = ctx.new_page()
        page.goto(f"{base_url}/armory", wait_until="domcontentloaded", timeout=30000)

        page.evaluate(
            f"""async () => {{
              const THREE = await import('three');
              const {{ ProceduralVehicleLoader }} = await import('/src/程序化载具/载具流式加载器.mjs');
              const {{ buildVehicleRigHierarchy }} = await import('/src/程序化地图/载具动效控制.mjs');
              const {{ createStylizedVehicleEnvMaps }} = await import('/src/程序化载具/载具风格化材质.mjs');

              const W = {PORTRAIT_W}, H = {PORTRAIT_H};
              const renderer = new THREE.WebGLRenderer({{
                antialias: true,
                alpha: true,
                preserveDrawingBuffer: true,
                powerPreference: 'high-performance',
              }});
              renderer.setPixelRatio(1);
              renderer.setSize(W, H, false);
              renderer.outputColorSpace = THREE.SRGBColorSpace;
              renderer.toneMapping = THREE.ACESFilmicToneMapping;
              renderer.toneMappingExposure = 1.24;
              renderer.setClearColor(0x000000, 0);

              const scene = new THREE.Scene();
              const envMaps = createStylizedVehicleEnvMaps(renderer);

              const hemi = new THREE.HemisphereLight(0xf6f8ee, 0x3b4440, 1.45);
              const keyLight = new THREE.DirectionalLight(0xfff1d6, 3.15);
              keyLight.position.set(16, 22, 18);
              const rimLight = new THREE.DirectionalLight(0x9ec8ff, 1.35);
              rimLight.position.set(-18, 12, -16);
              scene.add(hemi, keyLight, rimLight);

              const camera = new THREE.PerspectiveCamera(30, W / H, 0.1, 800);
              const loader = new ProceduralVehicleLoader(renderer, {{
                mode: 'archive',
                archiveBaseUrl: '/v3',
                baseUrl: '/v2',
                envMap: envMaps.sandboxEnv,
                width: W,
                height: H,
              }});
              await loader.loadIndex();

              const stageGroup = new THREE.Group();
              scene.add(stageGroup);

              window.__PORTRAIT_SHOOTER__ = {{
                async capture(slug, role) {{
                  while (stageGroup.children.length > 0) stageGroup.remove(stageGroup.children[0]);
                  const parsed = await loader.loadVehicleLod(slug, 0);
                  const rig = buildVehicleRigHierarchy(parsed, parsed.meta || null, {{ THREE, isScvveh: true }});
                  const unitRoot = new THREE.Group();
                  unitRoot.add(rig.rigBodyGroup);

                  if (role === 'fixed_wing' || role === 'uav') {{
                    rig.rigBodyGroup.rotation.set(0.10, 0, -0.34);
                  }} else if (role === 'rotorcraft') {{
                    rig.rigBodyGroup.rotation.set(0.09, 0, -0.10);
                    if (rig.rotorBlurDisc) rig.rotorBlurDisc.visible = false;
                    if (rig.tailBlurDisc) rig.tailBlurDisc.visible = false;
                  }}
                  stageGroup.add(unitRoot);
                  unitRoot.updateMatrixWorld(true);

                  const box = new THREE.Box3().setFromObject(unitRoot);
                  const center = box.getCenter(new THREE.Vector3());
                  const size = box.getSize(new THREE.Vector3());
                  const maxDim = Math.max(size.x, size.y, size.z, 1.0);

                  const azDeg = (role === 'fixed_wing' || role === 'uav') ? 34 : (role === 'rotorcraft' ? 40 : 35);
                  const elDeg = (role === 'fixed_wing' || role === 'uav') ? 30 : (role === 'rotorcraft' ? 19 : 18);
                  const az = azDeg * Math.PI / 180;
                  const el = elDeg * Math.PI / 180;

                  const fovRad = camera.fov * Math.PI / 180;
                  const hFovRad = 2 * Math.atan(Math.tan(fovRad * 0.5) * camera.aspect);
                  const projW = size.x * Math.cos(az) + size.z * Math.sin(az);
                  const projH = size.y * Math.cos(el) + Math.max(size.x, size.z) * Math.sin(el) * 0.65;
                  const distW = (projW * 0.46) / Math.tan(hFovRad * 0.5);
                  const distH = (projH * 0.52) / Math.tan(fovRad * 0.5);
                  const dist = Math.max(distW, distH, maxDim * 0.92) * 0.96;

                  camera.position.set(
                    center.x + Math.sin(az) * Math.cos(el) * dist,
                    center.y + Math.sin(el) * dist,
                    center.z + Math.cos(az) * Math.cos(el) * dist,
                  );
                  camera.lookAt(center.x, center.y - size.y * 0.08, center.z);
                  camera.updateProjectionMatrix();
                  camera.updateMatrixWorld(true);

                  renderer.render(scene, camera);
                  const dataUrl = renderer.domElement.toDataURL('image/webp', 0.90);
                  stageGroup.remove(unitRoot);
                  return dataUrl;
                }},
              }};
            }}"""
        )

        for idx, v in enumerate(pending, 1):
            slug = v["slug"]
            role = v.get("role", "ground")
            try:
                data_url = page.evaluate(
                    "async ([s, r]) => await window.__PORTRAIT_SHOOTER__.capture(s, r)",
                    [slug, role],
                )
                prefix = "data:image/webp;base64,"
                if not data_url.startswith(prefix):
                    raise ValueError(f"非 WebP dataUrl: {data_url[:40]}")
                raw = base64.b64decode(data_url[len(prefix):])
                (PORTRAIT_DIR / f"{slug}.webp").write_bytes(raw)
                rendered += 1
                if idx % 20 == 0 or idx == len(pending):
                    print(f"[{idx}/{len(pending)}] 已生成 {slug}.webp ({len(raw)} bytes)", flush=True)
            except Exception as err:
                failed.append({"slug": slug, "error": str(err)})
                print(f"[失败] {slug}: {err}", flush=True)

        browser.close()

    elapsed = round(time.perf_counter() - t0, 2)
    manifest = {
        "schema_version": 1,
        "width": PORTRAIT_W,
        "height": PORTRAIT_H,
        "total": len(vehicles),
        "rendered": rendered,
        "skipped": len(vehicles) - len(pending),
        "failed_count": len(failed),
        "failed": failed,
        "elapsed_sec": elapsed,
    }
    (PORTRAIT_DIR / "兵牌清单.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description="批量渲染 129 车 3/4 银白战术微浮雕单图集或旧版散图")
    parser.add_argument("--base-url", default="http://127.0.0.1:8800", help="主服务地址")
    parser.add_argument("--mode", choices=["atlas", "legacy-single"], default="atlas", help="输出模式（默认 atlas）")
    parser.add_argument("--only", nargs="*", default=None, help="仅 legacy-single 模式有效：指定 slug 列表")
    parser.add_argument("--qa-out", type=Path, default=None, help="atlas 模式下输出 16 车代表车审验拼贴 PNG 路径")
    parser.add_argument("--force", action="store_true", help="强制重新渲染并覆盖输出")
    args = parser.parse_args()

    ensure_server_alive(args.base_url)
    if args.mode == "legacy-single":
        res = render_portraits(args.base_url, args.only, args.force)
    else:
        res = render_atlas(args.base_url, args.qa_out, args.force)
    brief = {k: v for k, v in res.items() if k != "slots"}
    print(json.dumps(brief, ensure_ascii=False))
    return 0 if res.get("failed_count", len(res.get("failed", []))) == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
