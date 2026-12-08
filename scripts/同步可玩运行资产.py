"""从 local-data/ 精选导出完整可玩运行资产至 public/assets/。

用途：
- 将 9km 地图 B4 单包归档、129 车 V3 流式归档与兵牌/元数据、3 台英雄载具 GLB、
  Three.js 精确闭合运行子集，以及 64 个现役实战与载具循环原样音频同步至 public/assets/；
- 生成纯相对路径的 public/assets/audio/runtime-audio-manifest.json 与
  public/assets/runtime-assets-manifest.json，确保无 local-data/ 的全新克隆环境也能直接运行；
- 音效严格按原文件字节拷贝，不做任何二次压缩或转码；
- 将程序化丧尸 zombies-v1 索引与双包归档三文件同步至 public/assets/zombies-v1/（来源缺失时跳过不断流）；
- 不改动 public/assets/vfx-explosion/ 等既有独立资产目录。
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import re
import secrets
import shutil
import sys
import zlib
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PUBLIC_ASSETS = ROOT / "public" / "assets"

THREE_ROOT = ROOT / "local-data" / "tools" / "three"
MAP_B4_SRC = ROOT / "local-data" / "程序化地图" / "V001-fcf46de3" / "B4-单包归档"
VEH_DATA_SRC = ROOT / "local-data" / "程序化载具" / "V001-b4570e71"
FORMAL_MODEL_SRC = ROOT / "local-data" / "资源库" / "当前资源" / "模型"
ZOM_DATA_SRC = ROOT / "local-data" / "程序化丧尸" / "SCAV-29-zombies-v1-1553a05b"
ZOM_V1_FILES = ("zombies-index.scvi", "zombies-core.scvzom", "zombies-detail.scvzom")

HERO_GLB_SOURCES = {
    "US_M1A2.glb": FORMAL_MODEL_SRC / "地面载具" / "US_M1A2-M1A2-Abrams" / "M1A2-Abrams-256默认.glb",
    "US_AH64D.glb": FORMAL_MODEL_SRC / "空中载具" / "US_AH64D-AH-64D-Apache" / "AH-64D-Apache-256默认.glb",
    "US_A10.glb": FORMAL_MODEL_SRC / "空中载具" / "US_A10-A-10C-Thunderbolt-II" / "A-10C-Thunderbolt-II-256默认.glb",
}

MAP_B4_CORE_FILES = [
    "spatial-index.scvi",
    "startup-base.scvmap",
    "terrain-support-morton.scvmap",
    "modular-kit-morton.scvmap",
    "单包归档清单.json",
]

FRONTEND_SCAN_DIRS = [
    ROOT / "src" / "主入口",
    ROOT / "src" / "程序化地图",
    ROOT / "src" / "程序化载具",
    ROOT / "src" / "交互系统",
    ROOT / "src" / "界面规范",
    ROOT / "src" / "程序化丧尸",
]

ES_IMPORT_RE = re.compile(
    r"""(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)"""
)
ABS_PATH_LEAK_RE = re.compile(
    r"""(?:(?<![A-Za-z0-9_])[A-Za-z]:[/\\]|/Users/|/home/|Administrator|SteamLibrary|steamapps)""",
    re.IGNORECASE,
)


def sha256_file(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def copy_file_clean(src: Path, dst: Path) -> int:
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)
    return dst.stat().st_size


def reset_dir(target: Path) -> None:
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True, exist_ok=True)


def assert_no_abs_path(payload_text: str, label: str) -> None:
    for lineno, line in enumerate(payload_text.splitlines(), 1):
        cleaned = re.sub(r"https?://\S+", "", line)
        hit = ABS_PATH_LEAK_RE.search(cleaned)
        if hit:
            raise ValueError(f"清单 {label} 第 {lineno} 行包含疑似本机绝对路径或隐私标识：{hit.group(0)}")


# 结构化 JSON 的逐值门禁：盘符路径、UNC（\\server\share 或 //host/share）、Unix 绝对路径（含任意多段根路径）、家目录与敏感标识。
JSON_VALUE_LEAK_RE = re.compile(
    r"""(?:(?<![A-Za-z0-9_])[A-Za-z]:[\\/]|\\\\[^\\]|(?<![:/])//[^/\s]+/|(?<![A-Za-z0-9_.~/-])/(?:Users|home|root|private|tmp|var|opt|etc|Volumes|usr|mnt|srv)(?:/|$)|~/|Administrator|SteamLibrary|steamapps)""",
    re.IGNORECASE,
)
# 任意以 / 开头且至少两段的非站内路由绝对路径（含 Unicode 路径段，如 /workspace/alice/a、/工作区/张三/a），在剥离内嵌 http(s) URL 后核查。
JSON_UNIX_ABS_RE = re.compile(
    r"""(?:^|[\s"'(=,:;])/(?!zombies-v1(?:/|$))[^\s"'<>:/\\]+/[^\s"'<>:\\]+"""
)
# 整个字符串值自身就是一条合法 http(s) URL 时才豁免，例如首页或许可证地址。
JSON_VALUE_URL_RE = re.compile(r"^https?://[^\s/?#]+(?::\d+)?(?:[/?#]\S*)?$")
EMBEDDED_URL_RE = re.compile(r"""https?://[^\s"'<>]+""")


def json_string_leak(text: str) -> str | None:
    """返回单个字符串中的首个疑似泄露片段；无泄露返回 None。"""
    if not text or JSON_VALUE_URL_RE.match(text):
        return None
    stripped = EMBEDDED_URL_RE.sub(" ", text)
    hit = JSON_VALUE_LEAK_RE.search(stripped)
    if hit:
        return hit.group(0)
    unix_hit = JSON_UNIX_ABS_RE.search(stripped)
    return unix_hit.group(0).strip() if unix_hit else None


def assert_no_abs_path_in_json(value, label: str, where: str = "$") -> None:
    """递归遍历 JSON 的全部键名与字符串值逐值检查，不依赖序列化后的文本排版。"""
    if isinstance(value, dict):
        for key, item in value.items():
            assert_no_abs_path_in_json(key, label, f"{where}.{{key}}")
            assert_no_abs_path_in_json(item, label, f"{where}.{key}")
    elif isinstance(value, list):
        for number, item in enumerate(value):
            assert_no_abs_path_in_json(item, label, f"{where}[{number}]")
    elif isinstance(value, str):
        hit = json_string_leak(value)
        if hit:
            raise ValueError(f"清单 {label} 的 {where} 包含疑似本机绝对路径或隐私标识：{hit}")


def audit_exported_jsons() -> int:
    """全量复核 public/assets 下所有导出 JSON 文件，确保零本机路径或隐私信息泄露。"""
    checked = 0
    for fp in sorted(PUBLIC_ASSETS.rglob("*.json")):
        if not fp.is_file():
            continue
        assert_no_abs_path(fp.read_text(encoding="utf-8", errors="ignore"), fp.relative_to(ROOT).as_posix())
        checked += 1
    return checked


def sync_three_subset() -> dict:
    pin_file = THREE_ROOT / "当前版本.json"
    if not pin_file.is_file():
        raise FileNotFoundError(f"缺少 Three.js 版本指针：{pin_file}")
    pin = json.loads(pin_file.read_text(encoding="utf-8"))
    version = str(pin["version"])
    src_dir = (THREE_ROOT / version).resolve()
    if not src_dir.is_dir():
        raise FileNotFoundError(f"缺少 Three.js 目录：{src_dir}")

    entry_rel = {"build/three.module.js", "build/three.core.js"}
    for folder in FRONTEND_SCAN_DIRS:
        if not folder.is_dir():
            continue
        for fp in list(folder.rglob("*.mjs")) + list(folder.rglob("*.js")) + list(folder.rglob("*.html")):
            txt = fp.read_text(encoding="utf-8", errors="ignore")
            for m in re.findall(r"three/addons/([^\s\"'`]+)", txt):
                entry_rel.add("examples/jsm/" + m)
            for m in re.findall(r"/vendor/([^\s\"'`\)>,;]+)", txt):
                if not m.endswith("/"):
                    entry_rel.add(m)

    visited: set[Path] = set()
    queue: list[Path] = []
    for rel in sorted(entry_rel):
        fp = (src_dir / rel).resolve()
        if fp.is_file() and fp.is_relative_to(src_dir):
            queue.append(fp)

    while queue:
        cur = queue.pop()
        if cur in visited:
            continue
        visited.add(cur)
        txt = cur.read_text(encoding="utf-8", errors="ignore")
        for m in ES_IMPORT_RE.finditer(txt):
            target = m.group(1) or m.group(2)
            nxt = (cur.parent / target).resolve()
            if nxt.is_file() and nxt.is_relative_to(src_dir):
                queue.append(nxt)

    basis_dir = src_dir / "examples" / "jsm" / "libs" / "basis"
    for fp in basis_dir.rglob("*"):
        if fp.is_file():
            visited.add(fp.resolve())
    for extra in ("LICENSE", "package.json"):
        ep = (src_dir / extra).resolve()
        if ep.is_file():
            visited.add(ep)

    out_root = PUBLIC_ASSETS / "vendor" / "three"
    reset_dir(out_root)
    out_ver = out_root / version
    total_bytes = 0
    for src_fp in sorted(visited):
        rel = src_fp.relative_to(src_dir)
        total_bytes += copy_file_clean(src_fp, out_ver / rel)

    out_pin = {
        "version": version,
        "subset": True,
        "file_count": len(visited),
    }
    pin_text = json.dumps(out_pin, ensure_ascii=False, indent=2) + "\n"
    assert_no_abs_path(pin_text, "vendor/three/当前版本.json")
    (out_root / "当前版本.json").write_text(pin_text, encoding="utf-8")
    total_bytes += (out_root / "当前版本.json").stat().st_size

    return {
        "version": version,
        "files": len(visited) + 1,
        "bytes": total_bytes,
    }


def sync_map_b4() -> dict:
    if not MAP_B4_SRC.is_dir():
        raise FileNotFoundError(f"缺少地图 B4 单包归档目录：{MAP_B4_SRC}")
    out_dir = PUBLIC_ASSETS / "map-b4"
    reset_dir(out_dir)

    count = 0
    total_bytes = 0
    max_file = ("", 0)
    for name in MAP_B4_CORE_FILES:
        src = MAP_B4_SRC / name
        if not src.is_file():
            if name == "单包归档清单.json":
                continue
            raise FileNotFoundError(f"缺少地图 B4 核心文件：{src}")
        sz = copy_file_clean(src, out_dir / name)
        count += 1
        total_bytes += sz
        if sz > max_file[1]:
            max_file = (name, sz)

    return {
        "files": count,
        "bytes": total_bytes,
        "max_file": max_file[0],
        "max_bytes": max_file[1],
    }


def sync_vehicles_v3() -> dict:
    out_root = PUBLIC_ASSETS / "vehicles-v3"
    reset_dir(out_root)

    count = 0
    total_bytes = 0
    max_file = ("", 0)

    def copy_tree(src_dir: Path, dst_dir: Path, allow_exts: set[str] | None = None) -> None:
        nonlocal count, total_bytes, max_file
        if not src_dir.is_dir():
            raise FileNotFoundError(f"缺少载具目录：{src_dir}")
        for fp in sorted(src_dir.rglob("*")):
            if not fp.is_file():
                continue
            if allow_exts is not None and fp.suffix.lower() not in allow_exts:
                continue
            rel = fp.relative_to(src_dir)
            sz = copy_file_clean(fp, dst_dir / rel)
            count += 1
            total_bytes += sz
            if sz > max_file[1]:
                max_file = (rel.as_posix(), sz)

    copy_tree(VEH_DATA_SRC / "V3-归档打包", out_root / "v3")
    copy_tree(VEH_DATA_SRC / "V6-兵牌插画", out_root / "portraits")
    if (VEH_DATA_SRC / "V7-银白微浮雕图集").is_dir():
        copy_tree(VEH_DATA_SRC / "V7-银白微浮雕图集", out_root / "portraits-atlas")
    if (VEH_DATA_SRC / "V10-流派B海报图集").is_dir():
        copy_tree(VEH_DATA_SRC / "V10-流派B海报图集", out_root / "posters-atlas", {".webp", ".json"})
    copy_tree(VEH_DATA_SRC / "V2-全库编译" / "meta", out_root / "v2" / "meta", {".json"})

    v2_summary = VEH_DATA_SRC / "V2-全库编译" / "编译汇总.json"
    if v2_summary.is_file():
        sz = copy_file_clean(v2_summary, out_root / "v2" / "编译汇总.json")
        count += 1
        total_bytes += sz

    copy_tree(VEH_DATA_SRC / "V0-基线与规则", out_root / "v0", {".json"})

    for name, src in HERO_GLB_SOURCES.items():
        if not src.is_file():
            raise FileNotFoundError(f"缺少英雄载具 GLB：{src}")
        sz = copy_file_clean(src, out_root / "heroes" / name)
        count += 1
        total_bytes += sz

    return {
        "files": count,
        "bytes": total_bytes,
        "max_file": max_file[0],
        "max_bytes": max_file[1],
    }


def sync_runtime_audio() -> dict:
    for p in (str(ROOT / "scripts" / "断箭"), str(ROOT / "scripts")):
        if p not in sys.path:
            sys.path.insert(0, p)
    from 资料库核心 import current  # noqa: PLC0415
    from 资源优化.运行资源接入 import library  # noqa: PLC0415

    pointer, catalog, routes, _ = current()
    holder = type("LibHolder", (), {"catalog": catalog, "routes": routes})()
    library(holder)
    lib_catalog = holder.catalog
    lib_routes = holder.routes

    # 1. 收集前端硬编码的 /media/* 音频引用
    hardcoded_urls: set[str] = set()
    for folder in FRONTEND_SCAN_DIRS:
        if not folder.is_dir():
            continue
        for fp in list(folder.rglob("*.mjs")) + list(folder.rglob("*.js")) + list(folder.rglob("*.html")):
            txt = fp.read_text(encoding="utf-8", errors="ignore")
            for m in re.findall(r"['\"`](/media/[0-9a-f]+\.[a-z0-9]+)['\"`]", txt):
                hardcoded_urls.add(m)

    # 2. 构建与 启动主服务.py 完全一致的 129 车循环音效映射
    loop_by_model: dict[str, tuple[dict, str]] = {}
    for a in lib_catalog.get("audio", []):
        if a.get("kind") != "derived_loop":
            continue
        is_v2 = (a.get("extensions") or {}).get("loop_version") == "v2"
        if a.get("url") not in lib_routes:
            continue
        for b in a.get("bindings", []):
            if b.get("field") != "MoveEvent":
                continue
            mid = b.get("model_id")
            if not mid:
                continue
            prev = loop_by_model.get(mid)
            if prev is None or (is_v2 and (prev[0].get("extensions") or {}).get("loop_version") != "v2"):
                loop_by_model[mid] = (a, b.get("evidence", ""))

    meta_dir = VEH_DATA_SRC / "V2-全库编译" / "meta"
    vehicles: dict[str, dict] = {}
    unique_loop_urls: set[str] = set()
    unique_audio_ids: set[str] = set()
    for mp in sorted(meta_dir.glob("*.json")):
        mj = json.loads(mp.read_text(encoding="utf-8"))
        slug = mj.get("slug") or mp.stem
        mid = mj.get("id") or ("model:" + slug)
        hit = loop_by_model.get(mid) or loop_by_model.get("model:" + slug)
        if not hit:
            continue
        a, evidence = hit
        chk = a.get("check") or {}
        unique_audio_ids.add(a["id"])
        unique_loop_urls.add(a["url"])
        vehicles[slug] = {
            "slug": slug,
            "model_id": mid,
            "role": mj.get("role", "ground"),
            "audio_id": a["id"],
            "url": a["url"],
            "sha256": a["sha256"],
            "bytes": a["bytes"],
            "duration_seconds": chk.get("duration_seconds", 6.38),
            "sample_rate": chk.get("sample_rate", 48000),
            "channels": chk.get("channels", 1),
            "source_audio_id": a.get("source_audio_id", ""),
            "source_name": (a.get("aliases") or [a.get("name", "")])[0],
            "evidence": evidence,
        }

    # 3. 逐字节原样拷贝全部命中音频到 public/assets/audio/media/<filename>
    out_root = PUBLIC_ASSETS / "audio"
    reset_dir(out_root)
    media_out = out_root / "media"
    media_out.mkdir(parents=True, exist_ok=True)

    all_urls = sorted(hardcoded_urls | unique_loop_urls)
    media_routes: dict[str, str] = {}
    total_bytes = 0
    missing_urls: list[str] = []
    for url in all_urls:
        rec = lib_routes.get(url)
        if not rec:
            missing_urls.append(url)
            continue
        src_fp = Path(rec["path"]).resolve()
        if not src_fp.is_file():
            missing_urls.append(url)
            continue
        fname = Path(url).name
        total_bytes += copy_file_clean(src_fp, media_out / fname)
        media_routes[url] = f"media/{fname}"

    if missing_urls:
        raise FileNotFoundError(f"以下运行时音频在正式资料库中缺失：{missing_urls}")

    vehicle_audio_map = {
        "schema_version": 1,
        "revision": pointer.get("revision"),
        "asset_library_revision": lib_catalog.get("asset_library_revision", 1),
        "total_vehicles": len(vehicles),
        "unique_loops": len(unique_audio_ids),
        "vehicles": vehicles,
    }
    manifest = {
        "schema_version": 1,
        "source_revision": pointer.get("revision"),
        "audio_compression": "none-original-bytes",
        "hardcoded_scene_audio_count": len(hardcoded_urls),
        "vehicle_loop_audio_count": len(unique_loop_urls),
        "total_audio_files": len(media_routes),
        "media_routes": media_routes,
        "vehicle_audio_map": vehicle_audio_map,
    }
    manifest_text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    assert_no_abs_path(manifest_text, "audio/runtime-audio-manifest.json")
    manifest_path = out_root / "runtime-audio-manifest.json"
    manifest_path.write_text(manifest_text, encoding="utf-8")
    total_bytes += manifest_path.stat().st_size

    return {
        "files": len(media_routes) + 1,
        "audio_files": len(media_routes),
        "hardcoded_scene_audio": len(hardcoded_urls),
        "vehicle_loop_audio": len(unique_loop_urls),
        "mapped_vehicles": len(vehicles),
        "bytes": total_bytes,
    }


def zombies_src_label(src: Path) -> str:
    """返回可写入清单的仓内相对来源标签；仓外路径只给出占位，不泄露本机路径。"""
    try:
        return src.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return "--zombies-src"


_ZOM_CONTRACT = None


def load_zom_contract():
    """只读载入已冻结的 zombies-v1 契约模块并缓存，不改动契约文件，也不占用 sys.path 模块名。"""
    global _ZOM_CONTRACT
    if _ZOM_CONTRACT is not None:
        return _ZOM_CONTRACT
    path = ROOT / "scripts" / "程序化丧尸" / "公共配置.py"
    spec = importlib.util.spec_from_file_location("scav_zom_contract", path)
    if spec is None or spec.loader is None:
        raise ImportError(f"无法载入 zombies-v1 契约：{path.relative_to(ROOT).as_posix()}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    _ZOM_CONTRACT = module
    return module


def parse_zombies_index(data: bytes) -> dict:
    """解析 SCVI 索引为 {version, roleCount, entries, meta}；魔数、布局或大小不符时抛 ValueError。"""
    contract = load_zom_contract()
    if len(data) < contract.INDEX_HEADER.size:
        raise ValueError(f"zombies-index.scvi 小于 {contract.INDEX_HEADER.size} B 头")
    magic, version, role_count, entry_count, meta_bytes, flags = contract.INDEX_HEADER.unpack_from(data)
    if magic != contract.INDEX_MAGIC:
        raise ValueError("zombies-index.scvi 魔数不是 SCVI")
    if version != contract.VERSION:
        raise ValueError(f"zombies-index.scvi 版本异常：{version}")
    if flags != contract.INDEX_FLAGS:
        raise ValueError(f"zombies-index.scvi flags 不支持 zlib 尾段：{flags}")
    table_end = contract.INDEX_HEADER.size + entry_count * contract.INDEX_ENTRY.size
    tail_end = table_end + meta_bytes
    if tail_end != len(data):
        raise ValueError("zombies-index.scvi 头部声明长度与实际文件大小不一致")
    entries = [
        dict(zip(("keyCRC32", "archiveId", "offset", "storedBytes", "kindFlags", "roleIndex"), contract.INDEX_ENTRY.unpack_from(data, off)))
        for off in range(contract.INDEX_HEADER.size, table_end, contract.INDEX_ENTRY.size)
    ]
    try:
        meta = json.loads(zlib.decompress(data[table_end:tail_end]).decode("utf-8"))
    except (zlib.error, UnicodeDecodeError, ValueError) as error:
        raise ValueError("zombies-index.scvi 尾段不是 RFC 1950 zlib 压缩的 UTF-8 JSON") from error
    if not isinstance(meta, dict):
        raise ValueError("zombies-index.scvi 尾段不是 JSON 对象")
    return {"version": version, "roleCount": role_count, "entries": entries, "meta": meta}


def validate_zombies_v1(payloads: dict[str, bytes]) -> dict:
    """按规格契约校验 zombies-v1 三文件字节，全部通过才返回统计；任一不符抛 ValueError。"""
    contract = load_zom_contract()
    if set(payloads) != set(ZOM_V1_FILES):
        raise ValueError(f"zombies-v1 文件集合不符：{sorted(payloads)}")
    index_bytes = payloads[contract.INDEX_FILE]
    if len(index_bytes) > contract.INDEX_MAX_BYTES:
        raise ValueError(f"zombies-index.scvi 为 {len(index_bytes)} B，超过上限 {contract.INDEX_MAX_BYTES} B")
    index = parse_zombies_index(index_bytes)
    meta = index["meta"]
    if meta.get("schema") != contract.SCHEMA:
        raise ValueError(f"索引 schema 不是 {contract.SCHEMA}：{meta.get('schema')}")
    if meta.get("version") != contract.VERSION:
        raise ValueError(f"索引尾段 version 不是 {contract.VERSION}：{meta.get('version')}")
    if meta.get("cacheKey") != contract.CACHE_KEY:
        raise ValueError(f"索引尾段 cacheKey 不是 {contract.CACHE_KEY}：{meta.get('cacheKey')}")
    assert_no_abs_path_in_json(meta, "zombies-v1 索引尾段")

    archives = meta.get("archives")
    if not isinstance(archives, list) or sorted(str(a.get("file")) for a in archives) != sorted(contract.ARCHIVES.values()):
        raise ValueError("索引尾段 archives[].file 与 zombies-v1 双包文件名不一致")
    sizes: dict[int, int] = {}
    header_counts: dict[int, int] = {}
    archive_bytes: dict[int, bytes] = {}
    for arch in archives:
        data = payloads[arch["file"]]
        if len(data) < contract.ARCHIVE_HEADER.size:
            raise ValueError(f"{arch['file']} 小于 {contract.ARCHIVE_HEADER.size} B 头")
        magic, version, archive_id, entry_count = contract.ARCHIVE_HEADER.unpack_from(data)
        if magic != contract.ARCHIVE_MAGIC:
            raise ValueError(f"{arch['file']} 魔数不是 SCVZ")
        if version != contract.VERSION or archive_id != arch["id"]:
            raise ValueError(f"{arch['file']} 头部版本或 archiveId 与索引不一致")
        if len(data) != arch["bytes"]:
            raise ValueError(f"{arch['file']} 实际 {len(data)} B 与索引声明 {arch['bytes']} B 不一致")
        sizes[archive_id] = len(data)
        header_counts[archive_id] = entry_count
        archive_bytes[archive_id] = data

    keys = meta.get("entries")
    if not isinstance(keys, list) or len(keys) != len(index["entries"]) or index["roleCount"] != len(meta.get("roles") or []):
        raise ValueError("索引二进制条目表与尾段 entries/roles 数量不一致")
    index_counts: dict[int, int] = {}
    spans: dict[int, list[tuple[int, int, str]]] = {aid: [] for aid in sizes}
    ktx2_magic = b"\xabKTX 20\xbb\r\n\x1a\n"
    for entry, key in zip(index["entries"], keys):
        if not isinstance(key, str) or zlib.crc32(key.encode("utf-8")) & 0xFFFFFFFF != entry["keyCRC32"]:
            raise ValueError(f"索引条目键 CRC32 不一致：{key!r}")
        aid, offset, stored = entry["archiveId"], entry["offset"], entry["storedBytes"]
        if aid not in sizes or offset % contract.ARCHIVE_ALIGNMENT or offset < contract.ARCHIVE_HEADER.size:
            raise ValueError(f"索引条目 {key} 归档编号、头偏移或对齐异常")
        if stored <= 0 or offset + stored > sizes[aid]:
            raise ValueError(f"索引条目 {key} 长度非法或范围越出归档")
        chunk = archive_bytes[aid][offset : offset + stored]
        if entry["kindFlags"] & contract.FLAG_ZLIB:
            try:
                raw = zlib.decompress(chunk)
            except zlib.error as error:
                raise ValueError(f"索引条目 {key} zlib 负载损坏") from error
        else:
            raw = chunk
        kind = entry["kindFlags"] & 0x7F
        if kind in (contract.KIND_LOD1, contract.KIND_LOD2):
            if not raw.startswith(b"glTF"):
                raise ValueError(f"索引条目 {key} GLB 魔数损坏")
        elif kind == contract.KIND_KTX2:
            if not raw.startswith(ktx2_magic):
                raise ValueError(f"索引条目 {key} KTX2 魔数损坏")
        elif kind == contract.KIND_POSE:
            if not raw or len(raw) % 8 != 0:
                raise ValueError(f"索引条目 {key} 姿态 RGBA16F 字节长度异常")
        else:
            raise ValueError(f"索引条目 {key} 类型码不在 zombies-v1 契约内：{kind}")
        spans[aid].append((offset, offset + stored, key))
        index_counts[aid] = index_counts.get(aid, 0) + 1
    for aid, items in spans.items():
        items.sort()
        for prev, curr in zip(items, items[1:]):
            if prev[1] > curr[0]:
                raise ValueError(f"归档 {aid} 条目重叠：{prev[2]} 与 {curr[2]}")
    if index_counts != header_counts:
        raise ValueError(f"索引条目分布 {index_counts} 与归档头条目数 {header_counts} 不一致")
    return {
        "roles": len(meta["roles"]),
        "entries": len(index["entries"]),
        "index_bytes": len(index_bytes),
        "archives": len(archives),
    }


def _write_temp_verified(path: Path, data: bytes) -> None:
    """将已校验字节写入临时文件、fsync 并回读核验，防止写盘截断。"""
    with path.open("xb") as stream:
        stream.write(data)
        stream.flush()
        os.fsync(stream.fileno())
    if path.read_bytes() != data:
        raise OSError(f"{path.name} 暂存回读与已校验字节不一致")


def publish_zombies_v1(payloads: dict[str, bytes]) -> int:
    """把已通过契约校验的内存字节原位原子替换到 public/assets/zombies-v1/。

    先在目标目录内写满 3 个隐藏临时文件并 fsync+回读校验，再按“先双归档、后索引”的顺序逐个 os.replace 覆盖；
    不删除目录也不做双步目录改名，彻底消除 404 空窗并保留目录内其他无关文件；任一替换失败立即按内存旧快照回滚。
    """
    out_dir = PUBLIC_ASSETS / "zombies-v1"
    out_dir.mkdir(parents=True, exist_ok=True)
    stamp = f"{os.getpid()}-{secrets.token_hex(4)}"
    publish_order = (ZOM_V1_FILES[1], ZOM_V1_FILES[2], ZOM_V1_FILES[0])
    previous: dict[str, bytes | None] = {
        name: ((out_dir / name).read_bytes() if (out_dir / name).is_file() else None)
        for name in publish_order
    }
    staged_paths: dict[str, Path] = {}
    replaced: list[str] = []
    try:
        total_bytes = 0
        for name in publish_order:
            tmp_path = out_dir / f".{name}.tmp-{stamp}"
            staged_paths[name] = tmp_path
            _write_temp_verified(tmp_path, payloads[name])
            total_bytes += len(payloads[name])
        for name in publish_order:
            os.replace(staged_paths[name], out_dir / name)
            staged_paths.pop(name, None)
            replaced.append(name)
        return total_bytes
    except BaseException as exc:
        rollback_errors: list[str] = []
        for name in reversed(replaced):
            old_bytes = previous[name]
            target = out_dir / name
            try:
                if old_bytes is None:
                    if target.exists():
                        target.unlink()
                else:
                    rb_path = out_dir / f".{name}.rb-{stamp}"
                    try:
                        _write_temp_verified(rb_path, old_bytes)
                        os.replace(rb_path, target)
                    finally:
                        if rb_path.exists():
                            rb_path.unlink(missing_ok=True)
            except OSError as rb_err:
                rollback_errors.append(f"{name}: {rb_err}")
        if rollback_errors:
            raise OSError(f"zombies-v1 发布失败且回滚未完成（{'; '.join(rollback_errors)}），原错误：{exc}") from exc
        raise
    finally:
        for leftover in staged_paths.values():
            leftover.unlink(missing_ok=True)


def sync_zombies_v1(src: Path) -> dict:
    """同步 zombies-v1 三文件；来源缺失时跳过，契约校验全部通过后才把已校验的字节整组发布到 public/assets/zombies-v1/。"""
    src = Path(src)
    if not src.is_dir():
        return {"files": 0, "bytes": 0, "skipped": f"缺少来源目录：{zombies_src_label(src)}"}
    missing = [name for name in ZOM_V1_FILES if not (src / name).is_file()]
    if missing:
        return {"files": 0, "bytes": 0, "skipped": "缺少文件：" + "、".join(missing)}
    payloads = {name: (src / name).read_bytes() for name in ZOM_V1_FILES}
    info = validate_zombies_v1(payloads)
    total_bytes = publish_zombies_v1(payloads)
    return {
        "files": len(ZOM_V1_FILES),
        "bytes": total_bytes,
        "roles": info["roles"],
        "entries": info["entries"],
        "index_bytes": info["index_bytes"],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="仅检查源目录存在性，不写入 public/assets/")
    parser.add_argument("--zombies-src", type=Path, default=None, help="zombies-v1 三文件来源目录（默认取 local-data 内 SCAV-29 输出）")
    args = parser.parse_args()

    if args.dry_run:
        for label, p in [
            ("Three.js", THREE_ROOT / "当前版本.json"),
            ("地图 B4", MAP_B4_SRC),
            ("载具 V3", VEH_DATA_SRC / "V3-归档打包"),
            ("载具 V6 兵牌", VEH_DATA_SRC / "V6-兵牌插画"),
            ("载具 V7 银白兵牌图集", VEH_DATA_SRC / "V7-银白微浮雕图集"),
            ("载具 V10 流派 B 海报图集", VEH_DATA_SRC / "V10-流派B海报图集"),
        ]:
            print(f"[check] {label}: {'OK' if p.exists() else 'MISSING'} -> {p.relative_to(ROOT)}")
        zom_src = args.zombies_src or ZOM_DATA_SRC
        for name in ZOM_V1_FILES:
            print(f"[check] 丧尸 zombies-v1/{name}: {'OK' if (zom_src / name).is_file() else 'MISSING'} -> {zombies_src_label(zom_src)}")
        return 0

    PUBLIC_ASSETS.mkdir(parents=True, exist_ok=True)
    summary = {
        "schema_version": 1,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "modules": {
            "three": sync_three_subset(),
            "map_b4": sync_map_b4(),
            "vehicles_v3": sync_vehicles_v3(),
            "audio": sync_runtime_audio(),
            "zombies_v1": sync_zombies_v1(args.zombies_src or ZOM_DATA_SRC),
        },
    }
    total_files = sum(m["files"] for m in summary["modules"].values())
    total_bytes = sum(m["bytes"] for m in summary["modules"].values())
    summary["total_files"] = total_files
    summary["total_bytes"] = total_bytes
    summary["total_mib"] = round(total_bytes / (1024 * 1024), 2)

    out_manifest = PUBLIC_ASSETS / "runtime-assets-manifest.json"
    text = json.dumps(summary, ensure_ascii=False, indent=2) + "\n"
    assert_no_abs_path(text, "runtime-assets-manifest.json")
    out_manifest.write_text(text, encoding="utf-8")
    checked_jsons = audit_exported_jsons()

    print(f"[同步可玩运行资产] 完成！总计 {total_files} 个文件，{summary['total_mib']:.2f} MiB（复核 {checked_jsons} 份 JSON 零绝对路径泄露）")
    for k, m in summary["modules"].items():
        print(f"  - {k:12s}: {m['files']:4d} files | {m['bytes'] / (1024 * 1024):6.2f} MiB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
