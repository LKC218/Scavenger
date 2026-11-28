"""SCAV-31 门禁：zombies-v1 同步入仓、8800 主服务路由与 680p 视觉姿态验证。

用法（项目根目录）：
- --static   无端口零 socket 自测。以 UnifiedServer.__new__ / UnifiedHandler.__new__ 加 BytesIO 直接驱动
             启动主服务.py 的真实路由、Range 与缓存逻辑，并在内存合成的归档上核对同步脚本；不启动 8800，不写仓库文件。
- 默认       完整联调。进程内以 UnifiedServer(("127.0.0.1", 0)) 临时端口拉起主服务（不触碰 8800），完成全条目
             Range 与磁盘切片逐字节比对、纯仓内回退与穿越反例，再用 Playwright 消费 window.zombieLab 断言 680p 双画幅、
             14 款四预设视角剪影、暗部亮度、四个主动作与四个别名的帧差，以及 death 末帧钳制。证据默认写入
             local-data/程序化丧尸/SCAV-31-视觉验收-1553a05b，可用 --out 改写。
- --selftest 用内存合成归档与桩页走通完整联调链路，供检视台合入前验证本脚本自身。
"""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import io
import json
from itertools import combinations
import os
import re
import socketserver
import struct
import subprocess
import sys
import tempfile
import threading
import time
import zlib
from contextlib import contextmanager, redirect_stdout
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

from 公共配置 import (
    ARCHIVE_ALIGNMENT,
    ARCHIVE_HEADER,
    ARCHIVE_MAGIC,
    ARCHIVES,
    ASSET_PREFIX,
    BATCH_ID,
    CACHE_KEY,
    CORE_CLIP_COUNT,
    FLAG_ZLIB,
    INDEX_ENTRY,
    INDEX_FILE,
    INDEX_FLAGS,
    INDEX_HEADER,
    INDEX_MAGIC,
    KIND_KTX2,
    KIND_LOD1,
    KIND_LOD2,
    KIND_POSE,
    ROLE_ALIASES,
    ROLE_CLIPS,
    ROLE_COUNT,
    SAMPLE_ROLE,
    SCHEMA,
    SWARM_ROLE,
    VERSION,
)

ROOT = Path(__file__).resolve().parents[2]
SERVER_SCRIPT = ROOT / "scripts" / "启动主服务.py"
SYNC_SCRIPT = ROOT / "scripts" / "同步可玩运行资产.py"
BASELINE_SCRIPT = ROOT / "src" / "程序化地图" / "渲染基线.mjs"
DEFAULT_OUT_DIR = ROOT / "local-data" / "程序化丧尸" / "SCAV-31-视觉验收-1553a05b"
KTX2_MAGIC = b"\xabKTX 20\xbb\r\n\x1a\n"

# 检视台句柄契约见规格契约“Wave 2 接口”。四个预设视角与检视台 setView 接受的名字一致，缺任何一个都判失败。
LAB_METHODS = ("snapshot", "setAspect", "setView", "setCount", "setMix", "setClip", "dispose")
VIEWS = ("front", "back", "side", "iso")
MAIN_CLIPS = ("idle", "move", "attack", "death")
INSTANCE_COUNT = 12
IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
# --selftest 的合成夹具角色：四个带别名的角色全部在内，另含一个基准角色。
FIXTURE_ROLES = (SAMPLE_ROLE, "ZOM_Spitter1", "ZOM_Spitter2", "ZOM_CorpseThrowers1", "ZOM_ArmouredZombie1")

# 门限：剪影与背景的逐通道差、剪影最少像素、暗部均值与纯黑占比、动作帧差。
DIFF_THRESH = 10
MIN_FOREGROUND = 200
MIN_LUMA = 20.0
MAX_BLACK_RATIO = 0.005
BLACK_MAX = 1
MIN_FRAME_DIFF = 40
CLIP_SAMPLE_GAP = 0.15
SAMPLE_COUNT = 4
VIEW_CONTRAST_RATIO = 1.4
ALIAS_IDLE_CONTRAST = 1.15
CLAMP_MARGIN = 0.40
CLAMP_RECHECK = 0.50

TRAVERSAL_PATHS = {
    "明文 .. 穿越父目录": (
        "/zombies-v1/../canary.txt",
        "/zombies-v1/../../canary.txt",
        "/dev/zombies-lab/../canary.txt",
    ),
    "百分号编码穿越": (
        "/zombies-v1/%2e%2e%2fcanary.txt",
        "/zombies-v1/.%2e/canary.txt",
        "/zombies-v1/%2e%2e/%2e%2e/canary.txt",
        "/public/assets/zombies-v1/%2e%2e%2fcanary.txt",
    ),
    "反斜杠、盘符与空字节": (
        "/zombies-v1/..%5ccanary.txt",
        "/zombies-v1/C:%5cWindows%5cwin.ini",
        "/zombies-v1/%00.scvzom",
        "/zombies-v1/canary.txt%00.scvzom",
    ),
}
CANARY = b"SCAV31-CANARY-NEVER-SERVED"

# 仅 --selftest 使用：实现同一句柄契约的桩页，不依赖 Three.js。
STUB_LAB_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>zombies-lab 桩页</title>
<style>html,body{margin:0;background:#171c16}canvas{display:block}</style></head>
<body><canvas id="c"></canvas>
<script>
(() => {
  const W = { '16:9': 1208, '21:9': 1588 }, H = 680;
  const cv = document.getElementById('c'), g = cv.getContext('2d');
  const lab = window.zombieLab = { ready: false, views: ['front', 'back', 'side', 'iso'] };
  const VIEW_W = { front: 1, back: 0.8, side: 0.5, iso: 0.6 };
  let roles = [], aspect = '16:9', view = 'front', count = 12, mix = {}, clip = 'idle', clipStart = 0, bytes = 0, source = '';
  function instances() {
    const picked = roles.filter(r => r.renderable && (mix[r.id] || 0) > 0);
    const pool = picked.length ? picked : roles.filter(r => r.renderable);
    const w = pool.map(r => (picked.length ? mix[r.id] : 1)), total = w.reduce((a, b) => a + b, 0);
    const out = [];
    for (let i = 0; i < count; i++) {
      let acc = 0, pick = pool[0];
      for (let j = 0; j < pool.length; j++) { acc += w[j]; if ((i + 0.5) * total / count < acc) { pick = pool[j]; break; } }
      out.push(pick);
    }
    return out;
  }
  function duration(role, id) { const c = role.clips.find(c => c.id === id); return c ? c.duration : 1; }
  function offset(role, t) {
    // 与检视台一致：snapshot().clip 保留传入的别名，动画按别名解析后的真实动作播放。
    const real = (role.aliases || {})[clip] || clip;
    if (clip === 'idle') return Math.sin(t * 6) * 1.5;
    if (real === 'move') return Math.sin(t * 9) * 14;
    if (clip === 'moveFast') return Math.sin(t * 14) * 20;
    if (real === 'attack') return Math.sin(t * 12) * 22;
    return -Math.min(t, duration(role, 'death')) * 42;
  }
  function frame(now) {
    const t = now / 1000 - clipStart, inst = instances();
    const bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#2a3328'); bg.addColorStop(1, '#171c16');
    g.fillStyle = bg; g.fillRect(0, 0, cv.width, H);
    const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, inst.length) * cv.width / H))), rows = Math.ceil(Math.max(1, inst.length) / cols);
    const wv = VIEW_W[view];
    g.fillStyle = '#b09a6c';
    inst.forEach((role, i) => {
      const cx = (i % cols + 0.5) * cv.width / cols, cy = (Math.floor(i / cols) + 0.5) * H / rows, dy = offset(role, t);
      g.fillRect(cx - 26 * wv, cy - 60 + dy, 52 * wv, 100);
      g.beginPath(); g.arc(cx, cy - 74 + dy, 16, 0, Math.PI * 2); g.fill();
    });
    requestAnimationFrame(frame);
  }
  lab.snapshot = () => ({
    renderBaseline: 'stylized-680p-v1', aspect, drawW: cv.width, drawH: cv.height, assetSource: source,
    activeBatches: new Set(instances().map(r => r.id)).size,
    lodCounts: { lod1: Math.floor(count / 2), lod2: count - Math.floor(count / 2) },
    bytesFetched: bytes, clip, view,
  });
  lab.setAspect = a => { if (!W[a]) throw new Error('unknown aspect ' + a); aspect = a; cv.width = W[a]; cv.height = H; };
  lab.setView = v => { if (!(v in VIEW_W)) throw new Error('unknown view ' + v); view = v; };
  lab.setCount = n => { count = Math.max(0, n | 0); };
  lab.setMix = m => { mix = Object.assign({}, m); };
  lab.setClip = c => {
    const active = instances(), lacking = active.length && active.some(r => !r.clips.some(x => x.id === c) && !(r.aliases || {})[c]);
    clip = lacking ? 'idle' : c;
    clipStart = performance.now() / 1000;
  };
  lab.dispose = () => { lab.ready = false; };
  (async () => {
    const hz = await (await fetch('/healthz')).json(); source = hz.effective_assets.zombies_v1;
    const buf = new Uint8Array(await (await fetch('/zombies-v1/zombies-index.scvi')).arrayBuffer()); bytes += buf.length;
    const metaBytes = new DataView(buf.buffer).getUint32(16, true);
    const stream = new Blob([buf.subarray(buf.length - metaBytes)]).stream().pipeThrough(new DecompressionStream('deflate'));
    roles = JSON.parse(await new Response(stream).text()).roles;
    const ranged = await fetch('/zombies-v1/zombies-core.scvzom', { headers: { Range: 'bytes=0-15' } }); bytes += (await ranged.arrayBuffer()).byteLength;
    lab.setAspect(aspect); lab.ready = true; requestAnimationFrame(frame);
  })().catch(e => console.error(e));
})();
</script></body></html>
"""


# ---------- 模块载入、合成夹具与结果记录 ----------


def load_script_module(name: str, path: Path):
    """按文件路径载入脚本模块，不占用 sys.path 模块名，也不执行其 main()。"""
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def build_fixture(meta_patch: dict | None = None) -> tuple[dict[str, bytes], dict[str, bytes]]:
    """在内存中合成一份符合规格契约的最小 zombies-v1 归档，返回（三文件字节，条目键 → 原始负载）。"""
    roles = []
    for role_id in FIXTURE_ROLES:
        move, attack = ROLE_CLIPS[role_id]
        specs = (("idle", "ZombieIdle", 1.6), ("move", move, 0.8), ("attack", attack, 1.2), ("death", "ZombieDying", 1.5))
        clips, row = [], 0
        for cid, source, duration in specs:
            clips.append({"id": cid, "source": source, "duration": duration, "loop": cid != "death", "hz": 24, "subdiv": 1, "rowStart": row, "frameCount": 25})
            row += 25
        roles.append({
            "id": role_id, "kind": "skinned", "renderable": True, "boneCount": 4,
            "lods": [], "pose": {}, "clips": clips, "aliases": dict(ROLE_ALIASES.get(role_id, {})),
        })
    roles.append(dict(SWARM_ROLE))

    archives = {aid: bytearray(ARCHIVE_HEADER.pack(ARCHIVE_MAGIC, VERSION, aid, 0)) for aid in ARCHIVES}
    table: list[tuple[int, int, int, int, int, int]] = []
    keys: list[str] = []
    raw_store: dict[str, bytes] = {}

    def payload(seed: bytes, size: int) -> bytes:
        return (hashlib.sha256(seed).digest() * (size // 32 + 1))[:size]

    def append(archive_id: int, key: str, raw: bytes, kind: int, role_index: int) -> None:
        kind_flags = kind | (FLAG_ZLIB if kind in (KIND_LOD1, KIND_LOD2, KIND_POSE) else 0)
        data = zlib.compress(raw, 6) if kind_flags & FLAG_ZLIB else raw
        buf = archives[archive_id]
        buf.extend(b"\x00" * ((-len(buf)) % ARCHIVE_ALIGNMENT))
        offset = len(buf)
        buf.extend(data)
        table.append((zlib.crc32(key.encode("utf-8")) & 0xFFFFFFFF, archive_id, offset, len(data), kind_flags, role_index))
        keys.append(key)
        raw_store[key] = raw

    tex_key = "tex/0123456789abcdef.ktx2"
    for role_index, role in enumerate(roles):
        if not role["renderable"]:
            continue
        name = role["id"]
        lod2_key, lod1_key, pose_key = f"models/{name}/lod2.glb", f"models/{name}/lod1.glb", f"poses/{name.lower()}.rgba16f"
        append(0, lod2_key, b"glTF" + struct.pack("<I", 2) + payload(lod2_key.encode(), 300), KIND_LOD2, role_index)
        append(1, lod1_key, b"glTF" + struct.pack("<I", 2) + payload(lod1_key.encode(), 300), KIND_LOD1, role_index)
        append(0, pose_key, payload(pose_key.encode(), 200), KIND_POSE, 0xFFFFFFFF)
        role["lods"] = [{"level": 2, "key": lod2_key, "materials": [{"baseColorTexture": tex_key}]}, {"level": 1, "key": lod1_key, "materials": []}]
    append(0, tex_key, KTX2_MAGIC + payload(tex_key.encode(), 64), KIND_KTX2, 0xFFFFFFFF)
    for row in table:
        archive_id = row[1]
        struct.pack_into("<4sIII", archives[archive_id], 0, ARCHIVE_MAGIC, VERSION, archive_id, sum(1 for r in table if r[1] == archive_id))

    meta = {
        "schema": SCHEMA, "version": VERSION, "cacheKey": CACHE_KEY, "batchId": BATCH_ID,
        "archives": [{"id": aid, "file": ARCHIVES[aid], "bytes": len(buf)} for aid, buf in archives.items()],
        "entries": keys,
        "roles": roles,
    }
    meta.update(meta_patch or {})
    tail = zlib.compress(json.dumps(meta, ensure_ascii=False, separators=(",", ":")).encode("utf-8"), 9)
    index = (
        INDEX_HEADER.pack(INDEX_MAGIC, VERSION, len(roles), len(table), len(tail), INDEX_FLAGS)
        + b"".join(INDEX_ENTRY.pack(*row) for row in table)
        + tail
    )
    return {INDEX_FILE: bytes(index), ARCHIVES[0]: bytes(archives[0]), ARCHIVES[1]: bytes(archives[1])}, raw_store


def load_render_baseline() -> tuple[str, dict[str, tuple[int, int]]]:
    """从唯一渲染基线配置源读取基线 ID 与双画幅尺寸，不在本脚本另存一份常量。"""
    text = BASELINE_SCRIPT.read_text(encoding="utf-8")
    baseline = re.search(r"\bid:\s*'([^']+)'", text)
    aspects = {
        key: (int(width), int(height))
        for key, width, height in re.findall(r"key:\s*'([^']+)'.*?width:\s*(\d+),\s*height:\s*(\d+)", text, re.S)
        if ":" in key
    }
    if not baseline or set(aspects) != {"16:9", "21:9"}:
        raise ValueError(f"无法从渲染基线解析双画幅：{baseline.group(1) if baseline else None} {sorted(aspects)}")
    return baseline.group(1), aspects


class Report:
    def __init__(self, title: str) -> None:
        self.title = title
        self.rows: list[dict] = []
        self.skipped: list[str] = []
        self.socket_events = 0
        self.metrics: dict = {}
        self.notes: list[str] = []

    def check(self, name: str, ok: object, detail: str = "") -> bool:
        passed = bool(ok)
        self.rows.append({"name": name, "ok": passed, "detail": detail})
        print(f"[{'PASS' if passed else 'FAIL'}] {name}" + (f" | {detail}" if detail else ""))
        return passed

    def raises(self, name: str, fn, exc: type[Exception] = Exception) -> bool:
        try:
            fn()
        except exc as error:
            return self.check(name, True, f"{type(error).__name__}: {str(error)[:96]}")
        return self.check(name, False, "未抛出异常")

    def skip(self, name: str, detail: str = "") -> None:
        self.skipped.append(name)
        print(f"[SKIP] {name}" + (f" | {detail}" if detail else ""))

    def info(self, message: str) -> None:
        """如实记录执行状态说明，不计入通过数。"""
        self.notes.append(message)
        print(f"[INFO] {message}")

    @property
    def failures(self) -> list[str]:
        return [row["name"] for row in self.rows if not row["ok"]]

    def summary(self) -> int:
        failed = self.failures
        skipped = f"，跳过 {len(self.skipped)}" if self.skipped else ""
        print(f"[{self.title}] 通过 {len(self.rows) - len(failed)}/{len(self.rows)}{skipped}" + (f" | 失败：{'；'.join(failed)}" if failed else ""))
        return 1 if failed else 0


def path_label(path: Path) -> str:
    """报告里只写仓内相对路径，仓外路径仅给出目录名。"""
    try:
        return path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        return path.name


def write_files(target: Path, files: dict[str, bytes]) -> None:
    target.mkdir(parents=True, exist_ok=True)
    for name, data in files.items():
        (target / name).write_bytes(data)


@contextmanager
def patched(module, **values):
    sentinel = object()
    old = {key: getattr(module, key, sentinel) for key in values}
    for key, value in values.items():
        setattr(module, key, value)
    try:
        yield
    finally:
        for key, value in old.items():
            if value is sentinel:
                delattr(module, key)
            else:
                setattr(module, key, value)


_MISSING = object()


@contextmanager
def patched_globals(**values):
    """给本模块的全局名打补丁；脚本按文件路径载入、不在 sys.modules 里时也能定位自身。"""
    namespace = globals()
    old = {key: namespace.get(key, _MISSING) for key in values}
    namespace.update(values)
    try:
        yield
    finally:
        for key, value in old.items():
            if value is _MISSING:
                namespace.pop(key, None)
            else:
                namespace[key] = value


# ---------- --static：零 socket 自测 ----------


def make_server(mod, assets_source: str):
    """执行真实 UnifiedServer.__init__，仅把标准库的端口绑定换成空操作，保证零 socket。"""
    with patched(socketserver.TCPServer, __init__=lambda self, *args, **kwargs: None):
        server = mod.UnifiedServer(("127.0.0.1", 0), mod.UnifiedHandler, run_mode="fixture", assets_source=assets_source)
    server.server_port = 0
    return server


def guarded(report: Report, name: str, fn, *args) -> None:
    """把段内非预期异常记为一条失败，而不是让门禁以 traceback 中断。"""
    try:
        fn(*args)
    except Exception as error:  # noqa: BLE001
        report.check(name, False, f"异常 {type(error).__name__}: {error}")


def serve(mod, server, path: str, headers: dict | None = None, method: str = "GET") -> dict:
    """以 BytesIO 顶替连接，直接调用真实处理方法并解析响应。"""
    handler = mod.UnifiedHandler.__new__(mod.UnifiedHandler)
    handler.server = server
    handler.path = path
    handler.command = method
    handler.requestline = f"{method} {path} HTTP/1.1"
    handler.request_version = "HTTP/1.1"
    handler.headers = dict(headers or {})
    handler.rfile = io.BytesIO(b"")
    handler.wfile = io.BytesIO()
    handler.client_address = ("127.0.0.1", 0)
    handler.close_connection = True
    getattr(handler, "do_" + method)()
    head, _, body = handler.wfile.getvalue().partition(b"\r\n\r\n")
    lines = head.decode("iso-8859-1").split("\r\n")
    resp_headers = {}
    for line in lines[1:]:
        key, _, value = line.partition(":")
        resp_headers[key.strip().lower()] = value.strip()
    return {"status": int(lines[0].split()[1]), "headers": resp_headers, "body": body}


def static_contract_checks(report: Report, mod, sync) -> None:
    report.check(
        "同步脚本 ZOM_DATA_SRC 与主服务 ZOM_DATA_DIR 为同一 local-data 目录",
        sync.ZOM_DATA_SRC == mod.ZOM_DATA_DIR and mod.ZOM_DATA_DIR.is_relative_to(ROOT / "local-data" / "程序化丧尸"),
    )
    report.check("ZOM_V1_FILES 即契约索引与双包三文件", sync.ZOM_V1_FILES == (INDEX_FILE, ARCHIVES[0], ARCHIVES[1]))
    report.check("public/assets/zombies-v1 两端一致", sync.PUBLIC_ASSETS / "zombies-v1" == mod.PUBLIC_ZOM_DIR)
    report.check("检视台目录为 src/程序化丧尸", mod.ZOM_APP_DIR == ROOT / "src" / "程序化丧尸")
    report.check("CONTENT_TYPES 注册 .scvzom", mod.CONTENT_TYPES.get(".scvzom") == "application/octet-stream")
    report.check(
        "ROUTE_ALIASES、快捷动作与路由解析一致",
        mod.ROUTE_ALIASES.get("zombies-lab") == "/dev/zombies-lab"
        and "zombies-lab" in mod.QUICK_ROUTE_ACTIONS
        and "zombies-lab" in mod.ALL_ACTIONS
        and mod.resolve_route_path("zombies-lab") == "/dev/zombies-lab",
    )
    report.check("FRONTEND_SCAN_DIRS 含 src/程序化丧尸", ROOT / "src" / "程序化丧尸" in sync.FRONTEND_SCAN_DIRS)
    report.check("主服务与同步脚本的 zombies-v1 三文件名单一致", tuple(mod.ZOM_V1_FILES) == tuple(sync.ZOM_V1_FILES) == (INDEX_FILE, ARCHIVES[0], ARCHIVES[1]))
    report.check("门禁预设视角为 front/back/side/iso，桩页公开同一组", VIEWS == ("front", "back", "side", "iso") and "views: ['front', 'back', 'side', 'iso']" in STUB_LAB_HTML, "、".join(VIEWS))
    report.check("合成夹具覆盖契约内全部四个别名角色", set(ROLE_ALIASES) <= set(FIXTURE_ROLES), "、".join(ROLE_ALIASES))

    buffer = io.StringIO()
    code = None
    with patched(sys, argv=["同步可玩运行资产.py", "--help"]), redirect_stdout(buffer):
        try:
            sync.main()
        except SystemExit as exit_code:
            code = exit_code.code
    report.check("同步 CLI 提供 --zombies-src 与 --dry-run", code == 0 and {"--zombies-src", "--dry-run"} <= set(buffer.getvalue().split()), f"--help 退出码 {code}")

    try:
        baseline, aspects = load_render_baseline()
        report.check("渲染基线解析出 16:9 与 21:9 且 Hor+ 高度一致", len({h for _, h in aspects.values()}) == 1, f"{baseline} {aspects}")
    except (OSError, ValueError) as error:
        report.check("渲染基线解析出 16:9 与 21:9 且 Hor+ 高度一致", False, str(error))


def static_sync_checks(report: Report, sync, fixture: dict[str, bytes], entry_count: int, workspace: Path) -> None:
    out_dir = sync.PUBLIC_ASSETS / "zombies-v1"

    def plant_existing() -> None:
        write_files(out_dir, {**{name: b"OLD" for name in sync.ZOM_V1_FILES}, "keep.txt": b"KEEP"})

    def directory_state() -> dict[str, bytes]:
        return {fp.name: fp.read_bytes() for fp in sorted(out_dir.iterdir())}

    def skipped_without_damage(label: str, src: Path) -> None:
        plant_existing()
        before = directory_state()
        result = sync.sync_zombies_v1(src)
        try:
            sync.assert_no_abs_path(json.dumps(result, ensure_ascii=False), "skipped")
            clean = True
        except ValueError:
            clean = False
        report.check(
            label,
            result.get("files") == 0 and result.get("bytes") == 0 and bool(result.get("skipped")) and directory_state() == before and clean,
            str(result.get("skipped")),
        )

    try:
        info = sync.validate_zombies_v1(fixture)
        fixture_ok = info["entries"] == entry_count and info["roles"] == len(FIXTURE_ROLES) + 1
        detail = json.dumps(info, ensure_ascii=False)
    except ValueError as error:
        fixture_ok, detail = False, str(error)
    report.check("合成夹具通过契约校验", fixture_ok, detail)

    benign = {
        "homepage": "https://example.com/zombies-v1?from=/home/page", "route": "/zombies-v1/", "key": "models/ZOM_Walker1/lod2.glb",
        "credit": "数值整理自 https://example.com/stats 的公开条目",
    }
    try:
        sync.validate_zombies_v1(build_fixture(benign)[0])
        report.check("尾段含整值 URL、内嵌链接的说明文字、站内相对路径与路由前缀：放行", True)
    except ValueError as error:
        report.check("尾段含整值 URL、内嵌链接的说明文字、站内相对路径与路由前缀：放行", False, str(error))

    skipped_without_damage("来源目录缺失：跳过且既有 public 目录原样保留", workspace / "absent")
    partial = workspace / "partial"
    write_files(partial, {INDEX_FILE: fixture[INDEX_FILE]})
    skipped_without_damage("三文件不齐：跳过且既有 public 目录原样保留", partial)

    outside = workspace / "outside"
    write_files(outside, fixture)
    (outside / ARCHIVES[0]).unlink()
    plant_existing()
    before = directory_state()
    result = sync.sync_zombies_v1(outside)
    report.check("仓外来源缺文件：跳过且不泄露路径", result.get("files") == 0 and outside.name not in json.dumps(result) and directory_state() == before, str(result.get("skipped")))

    bad_cases = {
        "索引魔数损坏": {**fixture, INDEX_FILE: b"SCVX" + fixture[INDEX_FILE][4:]},
        "归档魔数损坏": {**fixture, ARCHIVES[0]: b"SCVX" + fixture[ARCHIVES[0]][4:]},
        "索引 schema 非 zombies-v1": build_fixture({"schema": "zombies-v2"})[0],
        "索引尾段 version 非 1": build_fixture({"version": 2})[0],
        "索引超过 16 KiB": build_fixture({"note": os.urandom(24000).hex()})[0],
        "尾段 archives[].file 与双包不一致": build_fixture({"archives": [{"id": 0, "file": "zombies-other.scvzom", "bytes": 1}, {"id": 1, "file": ARCHIVES[1], "bytes": len(fixture[ARCHIVES[1]])}]})[0],
        "尾段含本机绝对路径": build_fixture({"note": "/home/someone/Desktop/x"})[0],
        "条目键 CRC32 不符": build_fixture({"entries": ["models/x/lod2.glb"] * entry_count})[0],
    }
    # 二进制条目越界/零长度/首字节损坏反例（直接变异真实合成二进制）
    bad_zero_entry = bytearray(fixture[INDEX_FILE])
    first_row = list(INDEX_ENTRY.unpack_from(bad_zero_entry, INDEX_HEADER.size))
    first_row[2], first_row[3] = 0, 0
    INDEX_ENTRY.pack_into(bad_zero_entry, INDEX_HEADER.size, *first_row)
    bad_cases["归档偏移 0 的零长度条目"] = {**fixture, INDEX_FILE: bytes(bad_zero_entry)}

    parsed_fx = sync.parse_zombies_index(fixture[INDEX_FILE])
    first_core_entry = next(e for e in parsed_fx["entries"] if e["archiveId"] == 0)
    bad_corrupt_core = bytearray(fixture[ARCHIVES[0]])
    bad_corrupt_core[first_core_entry["offset"]] ^= 0xFF
    bad_cases["归档首个负载字节损坏"] = {**fixture, ARCHIVES[0]: bytes(bad_corrupt_core)}

    bad_kind_index = bytearray(fixture[INDEX_FILE])
    bad_kind_row = list(INDEX_ENTRY.unpack_from(bad_kind_index, INDEX_HEADER.size))
    bad_kind_row[4] = (bad_kind_row[4] & 0x80) | 126
    INDEX_ENTRY.pack_into(bad_kind_index, INDEX_HEADER.size, *bad_kind_row)
    bad_cases["归档条目类型码非法（126）"] = {**fixture, INDEX_FILE: bytes(bad_kind_index)}

    # 异构盲审实测抓到的绕过样例，以及同类的逐值门禁反例。
    backslash = chr(92)
    bad_cases.update({
        "盲审绕过①尾段含 Unix 绝对路径 /private/": build_fixture({"note": "/private/var/folders/01/abc/T/scav31"})[0],
        "盲审绕过②尾段含 Windows UNC 路径": build_fixture({"note": backslash * 2 + "server" + backslash + "share" + backslash + "a"})[0],
        "盲审绕过③单行 JSON 中 URL 字段后紧跟 /tmp/": build_fixture({"url": "https://example.com/zombies", "note": "/tmp/scav31/compile.log"})[0],
        "盲审绕过④尾段含任意多段 Unix 根路径 /workspace/": build_fixture({"note": "/workspace/alice/a"})[0],
        "盲审绕过⑤尾段含非 ASCII 多段根路径 /工作区/": build_fixture({"note": "/工作区/张三/a"})[0],
        "尾段含 //host/share 形式 UNC": build_fixture({"note": "//fileserver/share/zombies"})[0],
        "尾段嵌套数组含盘符路径": build_fixture({"provenance": [{"host": "WIN-01", "path": "D:/Games/Broken Arrow/Content"}]})[0],
        "尾段键名含 /Users/": build_fixture({"/Users/someone/clip": 1})[0],
        "尾段含 ~/ 家目录": build_fixture({"note": "~/Documents/batch"})[0],
        "尾段说明文字内嵌链接后接 /var/": build_fixture({"note": "https://example.com/a and /var/log/x"})[0],
        "尾段含敏感账号名": build_fixture({"owner": "Administrator"})[0],
        "尾段含 SteamLibrary": build_fixture({"library": "x/SteamLibrary/y"})[0],
        "尾段含 /etc/": build_fixture({"note": "see /etc/hosts"})[0],
    })
    for number, (label, bad) in enumerate(bad_cases.items()):
        src = workspace / "bad" / str(number)
        write_files(src, bad)
        plant_existing()
        before = directory_state()
        report.raises(f"{label}：拒绝同步", lambda src=src: sync.sync_zombies_v1(src), ValueError)
        report.check(f"{label}：既有 public 目录未被改写", directory_state() == before)

    def leftovers() -> list[str]:
        parent_extra = [fp.name for fp in out_dir.parent.iterdir() if fp.name != out_dir.name]
        inner_tmp = [fp.name for fp in out_dir.iterdir() if ".tmp-" in fp.name or ".rb-" in fp.name] if out_dir.is_dir() else []
        return sorted(parent_extra + inner_tmp)

    good = workspace / "good"
    write_files(good, fixture)
    plant_existing()
    try:
        result = sync.sync_zombies_v1(good)
        report.check(
            "合法来源：原位原子替换三文件且保留目录内无关文件（无临时残留）",
            result.get("files") == 3 and result.get("bytes") == sum(len(data) for data in fixture.values())
            and {name: (out_dir / name).read_bytes() for name in sync.ZOM_V1_FILES} == fixture
            and (out_dir / "keep.txt").read_bytes() == b"KEEP"
            and not leftovers(),
            json.dumps(result, ensure_ascii=False),
        )
    except (ValueError, OSError) as error:
        report.check("合法来源：原位原子替换三文件且保留目录内无关文件（无临时残留）", False, f"{type(error).__name__}: {error}")

    def publishes_fixture() -> bool:
        try:
            return sync.sync_zombies_v1(good).get("files") == 3 and {name: (out_dir / name).read_bytes() for name in sync.ZOM_V1_FILES} == fixture and not leftovers()
        except (ValueError, OSError):
            return False

    # 发布的必须是已通过校验的内存字节：校验一结束就改写来源文件，结果仍应是校验时的那一份。
    real_validate = sync.validate_zombies_v1

    def validate_then_mutate(payloads: dict[str, bytes]) -> dict:
        info = real_validate(payloads)
        write_files(good, {name: bytes([data[0] ^ 0xFF]) + data[1:] for name, data in payloads.items()})
        return info

    with patched(sync, validate_zombies_v1=validate_then_mutate):
        mutated = publishes_fixture()
    write_files(good, fixture)
    report.check("来源在校验后被改动：发布的仍是已校验的内存字节", mutated)

    # 替换全过程无 404 空窗：在每次 os.replace 前后，目标目录与三文件均持续可读。
    window_ok = True
    real_replace = os.replace

    def observed_replace(src_p, dst_p):
        nonlocal window_ok
        if not (out_dir.is_dir() and all((out_dir / name).is_file() for name in sync.ZOM_V1_FILES)):
            window_ok = False
        res = real_replace(src_p, dst_p)
        if not (out_dir.is_dir() and all((out_dir / name).is_file() for name in sync.ZOM_V1_FILES)):
            window_ok = False
        return res

    plant_existing()
    with patched(os, replace=observed_replace):
        no_gap_ok = publishes_fixture() and window_ok
    report.check("发布切换全程零 404 空窗（目标目录与三文件始终存在）", no_gap_ok)

    fsync_calls = []
    real_fsync = os.fsync

    def flaky_fsync(fd: int) -> None:
        fsync_calls.append(fd)
        if len(fsync_calls) == 2:
            raise OSError(28, "注入：第 2 个文件写盘出错")
        real_fsync(fd)

    plant_existing()
    before = directory_state()
    with patched(os, fsync=flaky_fsync):
        report.raises("写盘中途出错：发布中止并抛出", lambda: sync.sync_zombies_v1(good), OSError)
    report.check("写盘中途出错：既有三文件原样且无临时残留", len(fsync_calls) == 2 and directory_state() == before and not leftovers(), f"fsync 调用 {len(fsync_calls)} 次，残留 {leftovers()}")

    replace_calls = 0

    def refused_second_replace(src_p, dst_p):
        nonlocal replace_calls
        if ".tmp-" in Path(src_p).name:
            replace_calls += 1
            if replace_calls == 2:
                raise PermissionError(13, "注入：第 2 个文件原子替换被拒")
        return real_replace(src_p, dst_p)

    plant_existing()
    before = directory_state()
    with patched(os, replace=refused_second_replace):
        report.raises("第 2 个文件 os.replace 被拒：回滚并抛出", lambda: sync.sync_zombies_v1(good), OSError)
    report.check("替换中途被拒：已替换文件完整回滚、无关文件保留且无临时残留", directory_state() == before and not leftovers(), f"残留 {leftovers()}")

    def refused_first_replace(src_p, dst_p):
        if ".tmp-" in Path(src_p).name:
            raise PermissionError(13, "注入：首个文件替换被拒")
        return real_replace(src_p, dst_p)

    plant_existing()
    before = directory_state()
    with patched(os, replace=refused_first_replace):
        report.raises("首个文件替换即被拒：旧版原地不动且抛出", lambda: sync.sync_zombies_v1(good), OSError)
    report.check("首替换被拒：旧版与无关文件原样且无临时残留", directory_state() == before and not leftovers(), f"残留 {leftovers()}")
    report.check("中断后再次同步：仍能完整发布且无残留", publishes_fixture())
    report.check("合法来源重复同步：幂等且无残留", publishes_fixture())


def static_route_checks(report: Report, mod, fixture: dict[str, bytes]) -> None:
    index, core, detail = fixture[INDEX_FILE], fixture[ARCHIVES[0]], fixture[ARCHIVES[1]]
    index_url, core_url, detail_url = (ASSET_PREFIX + name for name in (INDEX_FILE, ARCHIVES[0], ARCHIVES[1]))
    octet, immutable = "application/octet-stream", IMMUTABLE_CACHE
    auto, forced_public, forced_local = (make_server(mod, source) for source in ("auto", "public", "local"))
    n = len(core)

    def expect_range(label: str, server, path: str, header: str, start: int, end: int, data: bytes, method: str = "GET") -> None:
        resp = serve(mod, server, path, {"Range": header}, method)
        report.check(
            label,
            resp["status"] == 206
            and resp["headers"].get("content-range") == f"bytes {start}-{end}/{len(data)}"
            and resp["headers"].get("content-type") == octet
            and resp["headers"].get("cache-control") == immutable
            and resp["body"] == (data[start : end + 1] if method == "GET" else b""),
            f"HTTP {resp['status']} {resp['headers'].get('content-range', '')}",
        )

    def expect_416(label: str, server, path: str, header: str, total: int) -> None:
        resp = serve(mod, server, path, {"Range": header})
        report.check(label, resp["status"] == 416 and resp["headers"].get("content-range") == f"bytes */{total}" and not resp["body"], f"HTTP {resp['status']}")

    resp = serve(mod, auto, index_url)
    report.check(
        "/zombies-v1/zombies-index.scvi 200 且字节与 local 来源一致",
        resp["status"] == 200 and resp["body"] == index and resp["headers"].get("content-type") == octet and resp["headers"].get("content-length") == str(len(index)),
        f"HTTP {resp['status']} {len(resp['body'])} B",
    )
    expect_range("core Range bytes=0-15 → 206", auto, core_url, "bytes=0-15", 0, 15, core)
    expect_range("core Range 显式闭区间 → 206", auto, core_url, f"bytes={n - 16}-{n - 1}", n - 16, n - 1, core)
    expect_range("core Range 后缀 bytes=-16 → 206", auto, core_url, "bytes=-16", n - 16, n - 1, core)
    expect_range("core Range 终点越界自动截断 → 206", auto, core_url, f"bytes={n - 8}-{n + 99}", n - 8, n - 1, core)
    expect_range("detail Range bytes=0-7 → 206", auto, detail_url, "bytes=0-7", 0, 7, detail)
    expect_range("HEAD + Range → 206 无响应体", auto, core_url, "bytes=0-15", 0, 15, core, method="HEAD")
    expect_416("Range 起点越界 → 416", auto, core_url, f"bytes={n}-", n)
    expect_416("Range bytes=-0 → 416", auto, core_url, "bytes=-0", n)
    expect_416("Range 语法非法 → 416", auto, core_url, "bytes=abc", n)
    expect_416("Range 起点大于终点 → 416", auto, core_url, "bytes=5-2", n)

    for label, server, path, want in (
        ("core 归档 .scvzom 双命中 → immutable", auto, core_url, immutable),
        ("detail 归档 .scvzom 双命中 → immutable", auto, detail_url, immutable),
        ("仅扩展名命中 /public/assets/zombies-v1/*.scvzom → no-cache", auto, "/public/assets/zombies-v1/" + ARCHIVES[0], "no-cache"),
        ("仅前缀命中 /zombies-v1/probe.txt → no-cache", auto, "/zombies-v1/probe.txt", "no-cache"),
        ("两者皆未命中 /public/assets/zombies-v1/probe.txt → no-cache", auto, "/public/assets/zombies-v1/probe.txt", "no-cache"),
    ):
        resp = serve(mod, server, path)
        report.check(label, resp["status"] == 200 and resp["headers"].get("cache-control") == want, f"HTTP {resp['status']} {resp['headers'].get('cache-control')}")

    public_core = (mod.PUBLIC_ZOM_DIR / ARCHIVES[0]).read_bytes()
    expect_range("assets_source=public：改由 public 目录供给", forced_public, core_url, f"bytes={n}-", n, n, public_core)
    off = mod.ZOM_DATA_DIR.with_name("local-off")
    mod.ZOM_DATA_DIR.rename(off)
    try:
        expect_range("auto 且 local-data 缺失：回退 public 目录", auto, core_url, f"bytes={n}-", n, n, public_core)
        report.check("assets_source=local 且 local-data 缺失：404", serve(mod, forced_local, core_url)["status"] == 404)
        healthz_live = json.loads(serve(mod, auto, "/healthz")["body"])
        report.check("运行中移走 local 后，原实例 /healthz 实时回退 zombies_v1=public", healthz_live["effective_assets"].get("zombies_v1") == "public")
        healthz = json.loads(serve(mod, make_server(mod, "auto"), "/healthz")["body"])
        report.check("/healthz auto 回退时公布 zombies_v1=public", healthz["effective_assets"].get("zombies_v1") == "public")
    finally:
        off.rename(mod.ZOM_DATA_DIR)

    # 残缺本地目录不得遮蔽三文件齐全的仓内目录：缺一个文件、含 0 字节文件两种残缺形态都验证。
    broken_sets = {
        "缺 1 个文件": {INDEX_FILE: index, ARCHIVES[1]: detail},
        "含 0 字节归档": {INDEX_FILE: index, ARCHIVES[0]: b"", ARCHIVES[1]: detail},
    }
    for number, (label, broken) in enumerate(broken_sets.items()):
        partial = mod.ZOM_DATA_DIR.with_name(f"local-partial-{number}")
        write_files(partial, broken)
        with patched(mod, ZOM_DATA_DIR=partial):
            for source in ("auto", "local", "public"):
                server = make_server(mod, source)
                healthz = json.loads(serve(mod, server, "/healthz")["body"])
                resp = serve(mod, server, core_url)
                expect = "missing" if source == "local" else "public"
                report.check(
                    f"残缺本地目录（{label}）+ 齐全 public，assets_source={source}：公布 {expect} 且供给与之一致",
                    healthz["effective_assets"].get("zombies_v1") == expect
                    and (resp["status"] == 404 if source == "local" else resp["status"] == 200 and resp["body"] == public_core),
                    f"/healthz={healthz['effective_assets'].get('zombies_v1')}，core HTTP {resp['status']}",
                )
    both_broken = mod.ZOM_DATA_DIR.with_name("local-partial-both")
    write_files(both_broken, {INDEX_FILE: index})
    with patched(mod, ZOM_DATA_DIR=both_broken, PUBLIC_ZOM_DIR=mod.PUBLIC_ZOM_DIR.with_name("public-partial")):
        write_files(mod.PUBLIC_ZOM_DIR, {INDEX_FILE: index})
        for source in ("auto", "local", "public"):
            server = make_server(mod, source)
            healthz = json.loads(serve(mod, server, "/healthz")["body"])
            report.check(
                f"本地与仓内均残缺，assets_source={source}：公布 missing 且 404",
                healthz["effective_assets"].get("zombies_v1") == "missing" and serve(mod, server, core_url)["status"] == 404,
                f"/healthz={healthz['effective_assets'].get('zombies_v1')}",
            )

    for source, server, want in (("auto", auto, "local"), ("public", forced_public, "public"), ("local", forced_local, "local")):
            healthz = json.loads(serve(mod, server, "/healthz")["body"])
            report.check(
                f"/healthz（{source}）公布 zombies_v1={want} 且 routes 含 /dev/zombies-lab",
                healthz["effective_assets"].get("zombies_v1") == want
                and "/dev/zombies-lab" in healthz["routes"]
                and "/dev/dualsense-lab" in healthz["routes"]
                and {"three", "map_b4", "vehicles_v3", "audio", "zombies_v1"} <= set(healthz["effective_assets"]),
            )

    entry = mod.ZOM_APP_DIR / "index.html"
    handler = mod.UnifiedHandler.__new__(mod.UnifiedHandler)
    resolved = {handler._resolve_static(path) for path in ("/dev/zombies-lab", "/dev/zombies-lab/")}
    resp = serve(mod, auto, "/dev/zombies-lab")
    report.check("/dev/zombies-lab 与尾斜杠均解析到 src/程序化丧尸/index.html", resolved == {entry}, "、".join(sorted(p.name for p in resolved)))
    report.check(
        "检视台入口可达性如实反映",
        resp["status"] == (200 if entry.is_file() else 404),
        f"HTTP {resp['status']}，{'入口已合入' if entry.is_file() else '检视台尚未合入本工作区，完整联调留待合并后'}",
    )
    report.check("不存在的归档名 → 404", serve(mod, auto, ASSET_PREFIX + "zombies-core.scvzom"[:-1])["status"] == 404)
    report.check("空相对路径 /zombies-v1/ 与无尾斜杠 /zombies-v1 → 404", all(serve(mod, auto, path)["status"] == 404 for path in (ASSET_PREFIX, ASSET_PREFIX[:-1])))

    control = serve(mod, auto, ASSET_PREFIX + "canary.txt")
    report.check("对照：canary 经正规路径可直读", control["status"] == 200 and control["body"] == CANARY)
    for label, paths in TRAVERSAL_PATHS.items():
        resps = [serve(mod, server, path) for path in paths for server in (auto, forced_public)]
        report.check(f"路径穿越（{label}）→ 全部 404 且无 canary 泄露", all(r["status"] == 404 for r in resps) and not any(CANARY in r["body"] for r in resps), f"{len(resps)} 次请求")


def static_cli_checks(report: Report, sync, fixture: dict[str, bytes], workspace: Path) -> None:
    """进程内驱动同步 CLI（夹具目录位于系统临时目录），核对 dry-run 与 manifest 模块摘要。"""
    unrelated = {name: (lambda: {"files": 1, "bytes": 1}) for name in ("sync_three_subset", "sync_map_b4", "sync_vehicles_v3", "sync_runtime_audio")}
    # 全量 JSON 泄露巡检假定 public/assets 位于仓库内，临时目录不满足该前提，此处一并替换。
    unrelated["audit_exported_jsons"] = lambda: 0
    absent = workspace / "absent-src"
    present = workspace / "good"

    def run_cli(argv: list[str]) -> tuple[object, str]:
        buffer = io.StringIO()
        code = None
        with patched(sys, argv=["同步可玩运行资产.py", *argv]), redirect_stdout(buffer):
            try:
                code = sync.main()
            except SystemExit as exit_code:
                code = exit_code.code
        return code, buffer.getvalue()

    def manifest() -> dict:
        return json.loads((sync.PUBLIC_ASSETS / "runtime-assets-manifest.json").read_text(encoding="utf-8"))

    with patched(sync, ZOM_DATA_SRC=absent, **unrelated):
        for label, argv in (("默认来源", ["--dry-run"]), ("仓外不存在的 --zombies-src", ["--dry-run", "--zombies-src", str(Path(tempfile.gettempdir()) / "scav31-nope")])):
            code, out = run_cli(argv)
            lines = [line for line in out.splitlines() if line.startswith("[check] 丧尸 zombies-v1/")]
            report.check(f"同步 --dry-run（{label}）退出码 0 且列出三文件", code == 0 and len(lines) == 3, f"退出码 {code}，{len(lines)} 行")

        code, out = run_cli([])
        zombie = manifest()["modules"].get("zombies_v1") if (sync.PUBLIC_ASSETS / "runtime-assets-manifest.json").is_file() else None
        report.check(
            "正式同步：来源缺失时 zombies_v1 模块优雅跳过并写入 manifest",
            code == 0 and isinstance(zombie, dict) and zombie.get("files") == 0 and zombie.get("bytes") == 0 and bool(zombie.get("skipped")) and "zombies_v1" in out,
            json.dumps(zombie, ensure_ascii=False),
        )
        code, out = run_cli(["--zombies-src", str(present)])
        zombie = manifest()["modules"].get("zombies_v1")
        copied = sync.PUBLIC_ASSETS / "zombies-v1"
        report.check(
            "正式同步：--zombies-src 指向合法来源时写入三文件摘要",
            code == 0 and isinstance(zombie, dict) and zombie.get("files") == 3 and zombie.get("bytes") == sum(len(data) for data in fixture.values())
            and {name: (copied / name).read_bytes() for name in (INDEX_FILE, *ARCHIVES.values())} == fixture,
            json.dumps(zombie, ensure_ascii=False),
        )

    proc = subprocess.run(
        [sys.executable, "-X", "utf8", "-B", str(SYNC_SCRIPT), "--dry-run"],
        cwd=ROOT, capture_output=True, text=True, encoding="utf-8", timeout=60,
    )
    lines = [line for line in proc.stdout.splitlines() if line.startswith("[check] 丧尸 zombies-v1/")]
    report.check("真实命令行 --dry-run 退出码 0 且列出丧尸三文件", proc.returncode == 0 and len(lines) == 3 and not proc.stderr.strip(), f"退出码 {proc.returncode}，{len(lines)} 行")


def static_http_checks(report: Report, mod, sync, fixture: dict[str, bytes]) -> None:
    """以内存传输执行真实 http_stage：auto 与 public 两种来源全部通过，再逐项篡改 KTX2 的 Range 响应确认必报失败。"""
    index = sync.parse_zombies_index(fixture[INDEX_FILE])
    ktx = next(entry for entry in index["entries"] if entry["kindFlags"] & 0x7F == KIND_KTX2)
    ktx_range = f"bytes {ktx['offset']}-{ktx['offset'] + ktx['storedBytes'] - 1}/{len(fixture[ARCHIVES[ktx['archiveId']]])}"

    # 路由自测用的 public 目录故意多 1 字节以区分来源，通不过整包契约复核；这里换一份契约完整的副本。
    valid_public = mod.ZOM_DATA_DIR.with_name("public-valid")
    write_files(valid_public, fixture)

    def run(source: str, tamper=None) -> list[dict]:
        with patched(mod, **({"PUBLIC_ZOM_DIR": valid_public} if source == "public" else {})):
            server = make_server(mod, source)

            def fetch(base: str, path: str, headers: dict | None = None) -> dict:
                resp = serve(mod, server, path, headers)
                return tamper(resp) if tamper else resp

            probe = Report("内存 HTTP 阶段")
            with redirect_stdout(io.StringIO()):
                http_stage(probe, mod, sync, "http://memory", source, strict=False, fetch=fetch)
        return probe.rows

    for source in ("auto", "public"):
        rows = run(source)
        report.check(
            f"内存 HTTP 阶段（assets_source={source}）：真实 http_stage 逐项通过",
            bool(rows) and all(row["ok"] for row in rows),
            f"{len(rows)} 项，失败 {[row['name'] for row in rows if not row['ok']]}",
        )

    def is_ktx_range(resp: dict) -> bool:
        return resp["status"] == 206 and resp["headers"].get("content-range") == ktx_range

    def flip_one_byte(resp: dict) -> dict:
        return {**resp, "body": bytes([resp["body"][0] ^ 0x01]) + resp["body"][1:]} if is_ktx_range(resp) else resp

    def truncate_one_byte(resp: dict) -> dict:
        return {**resp, "body": resp["body"][:-1]} if is_ktx_range(resp) else resp

    def rewrite_content_range(resp: dict) -> dict:
        return {**resp, "headers": {**resp["headers"], "content-range": "bytes 1-2/3"}} if is_ktx_range(resp) else resp

    def drop_immutable(resp: dict) -> dict:
        return {**resp, "headers": {**resp["headers"], "cache-control": "no-cache"}} if is_ktx_range(resp) else resp

    for label, tamper, needle in (
        ("KTX2 Range 响应体被篡改 1 字节", flip_one_byte, "磁盘切片不一致"),
        ("KTX2 Range 响应体被截短 1 字节", truncate_one_byte, "长度"),
        ("KTX2 Range 响应 Content-Range 被改写", rewrite_content_range, "Content-Range"),
        ("KTX2 Range 响应丢失 immutable 缓存头", drop_immutable, "immutable"),
    ):
        row = next((row for row in run("auto", tamper) if row["name"].endswith(RANGE_CHECK_NAME)), None)
        report.check(
            f"负向：{label} → http_stage 必报失败",
            row is not None and not row["ok"] and needle in row["detail"],
            (row["detail"][:160] if row else "未到达 Range 比对") if not (row and row["ok"]) else "误判为通过",
        )


def static_entry_checks(report: Report, mod, sync, workspace: Path) -> None:
    """完整联调入口：--out 默认值非空、支持 --base-url、失败阶段不误报通过、超时等异常仍保底写出报告。"""
    default_args = build_parser().parse_args([])
    default_out = default_args.out
    report.check(
        "完整联调默认入口：--out 默认为非空 Path 且位于 local-data",
        isinstance(default_out, Path) and default_out == DEFAULT_OUT_DIR and default_out.is_relative_to(ROOT / "local-data"),
        repr(default_out) if not isinstance(default_out, Path) else path_label(default_out),
    )
    base_url_args = build_parser().parse_args(["--base-url", "http://127.0.0.1:8800/"])
    report.check(
        "完整联调 CLI 支持 --base-url 复用既有服务",
        default_args.base_url is None and base_url_args.base_url == "http://127.0.0.1:8800/",
        str(base_url_args.base_url),
    )

    def refuse(*_args, **_kwargs):
        raise FileNotFoundError("静态自测：拒绝建立任何端口")

    def attempt(name: str, source: str, public: Path | None = None) -> dict:
        out = workspace / "entry-out" / name
        args = build_parser().parse_args(["--assets-source", source, "--out", str(out)])
        with patched(mod, **({"PUBLIC_ZOM_DIR": public} if public else {})), patched_globals(temporary_server=refuse), redirect_stdout(io.StringIO()):
            code = run_integration(args, selftest=False, mod=mod, sync=sync)
        return {"code": code, **json.loads((out / "验证报告.json").read_text(encoding="utf-8"))}

    for name, source, public, want_row, want_skipped, want_stage in (
        ("auto-ready", "auto", None, "assets_source=auto 主服务启动", "assets_source=public 临时端口联调", "未执行"),
        ("auto-public-missing", "auto", mod.ZOM_DATA_DIR.with_name("public-incomplete"), "assets_source=auto 主服务启动", PUBLIC_STAGE_SKIP, "未执行"),
        ("public-missing", "public", mod.ZOM_DATA_DIR.with_name("public-incomplete"), PUBLIC_STAGE_CHECK, None, "未执行"),
        ("public-ready", "public", None, "assets_source=public 主服务启动", None, "未执行"),
    ):
        if name in ("auto-public-missing", "public-missing"):
            write_files(public, {INDEX_FILE: (mod.ZOM_DATA_DIR / INDEX_FILE).read_bytes()})
        try:
            result = attempt(name, source, public)
        except Exception as error:  # noqa: BLE001
            report.check(f"默认入口（{name}）不崩溃", False, f"异常 {type(error).__name__}: {error}")
            continue
        failed = [row["name"] for row in result["checks"] if not row["ok"]]
        passed_leak = [row["name"] for row in result["checks"] if row["ok"] and any(word in row["name"] for word in ("回退校验", "临时端口联调"))]
        report.check(
            f"默认入口（{name}）：不出现 AttributeError，明确失败并如实记录纯仓内状态",
            result["code"] == 1
            and want_row in failed
            and (want_skipped in result["skipped"] if want_skipped else True)
            and not passed_leak
            and result["public_stage"].startswith(want_stage)
            and result["port"] is None,
            f"退出码 {result['code']}，失败 {failed}，跳过 {result['skipped']}，纯仓内状态 {result['public_stage']}",
        )

    # 负向：http_stage 内部记入失败但仍返回 roles 时，public_stage 必须报“已执行但未通过”而非“已执行并通过”。
    @contextmanager
    def fake_server(_mod, _source: str):
        yield "http://memory", 0

    def failing_http_stage(rep: Report, *_args, **_kwargs):
        rep.check("注入：Range 缓存头缺失", False, "no-cache")
        return [{"id": SAMPLE_ROLE, "renderable": True, "clips": []}]

    for source in ("auto", "public"):
        out = workspace / "entry-out" / f"http-fail-{source}"
        args = build_parser().parse_args(["--assets-source", source, "--out", str(out)])
        with patched_globals(temporary_server=fake_server, http_stage=failing_http_stage, lab_stage=lambda *a, **k: None), redirect_stdout(io.StringIO()):
            code = run_integration(args, selftest=False, mod=mod, sync=sync)
        saved = json.loads((out / "验证报告.json").read_text(encoding="utf-8"))
        report.check(
            f"负向（{source}）：http_stage 含失败项但返回 roles 时，public_stage 必报已执行但未通过",
            code == 1 and saved["public_stage"] == "已执行但未通过",
            f"退出码 {code}，public_stage={saved['public_stage']}",
        )

    # 负向：HTTP 超时等非 FileNotFoundError 异常仍必须记录失败并写出验证报告.json。
    def timeout_http_stage(*_args, **_kwargs):
        raise TimeoutError("注入：HTTP 请求超时")

    out_to = workspace / "entry-out" / "http-timeout"
    args_to = build_parser().parse_args(["--base-url", "http://127.0.0.1:8800", "--assets-source", "public", "--out", str(out_to)])
    with patched_globals(http_stage=timeout_http_stage), redirect_stdout(io.StringIO()):
        code_to = run_integration(args_to, selftest=False, mod=mod, sync=sync)
    report_file = out_to / "验证报告.json"
    saved_to = json.loads(report_file.read_text(encoding="utf-8")) if report_file.is_file() else {}
    report.check(
        "负向：--base-url 下发生 TimeoutError 仍保底写出验证报告且标记失败",
        code_to == 1 and saved_to.get("passed") is False and saved_to.get("port") == 8800 and saved_to.get("public_stage") == "已执行但未通过",
        f"退出码 {code_to}，port={saved_to.get('port')}，public_stage={saved_to.get('public_stage')}",
    )


def run_static() -> int:
    report = Report("SCAV-31 --static")

    def audit(event, args) -> None:
        if event in ("socket.__new__", "socket.bind", "socket.connect"):
            report.socket_events += 1

    sys.addaudithook(audit)
    mod = load_script_module("scav31_server", SERVER_SCRIPT)
    sync = load_script_module("scav31_sync", SYNC_SCRIPT)
    fixture, raw_store = build_fixture()
    guarded(report, "契约一致性自测段", static_contract_checks, report, mod, sync)
    with tempfile.TemporaryDirectory(prefix="scav31-static-") as tmp:
        workspace = Path(tmp)
        local, public = workspace / "local", workspace / "public" / "assets" / "zombies-v1"
        write_files(local, {**fixture, "canary.txt": CANARY, "probe.txt": b"probe"})
        write_files(public, {**fixture, ARCHIVES[0]: fixture[ARCHIVES[0]] + b"\x00", "probe.txt": b"probe"})
        write_files(workspace, {"canary.txt": CANARY})
        write_files(workspace / "public" / "assets", {"canary.txt": CANARY})
        # Three.js 与丧尸路由无关：静态自测把它固定到仓内副本，使无 local-data 的隔离工作区也能执行真实 __init__。
        server_patches = dict(
            ZOM_DATA_DIR=local, PUBLIC_ZOM_DIR=public, PUBLIC_ASSETS_DIR=workspace / "public" / "assets",
            _resolve_three_dir=lambda assets_source="auto": (mod.PUBLIC_THREE_DIR, "public"),
        )
        with patched(mod, **server_patches), patched(sync, PUBLIC_ASSETS=workspace / "sync-public"):
            guarded(report, "同步脚本自测段", static_sync_checks, report, sync, fixture, len(raw_store), workspace)
            guarded(report, "主服务路由自测段", static_route_checks, report, mod, fixture)
            guarded(report, "同步命令行自测段", static_cli_checks, report, sync, fixture, workspace)
            guarded(report, "HTTP 阶段内存自测段", static_http_checks, report, mod, sync, fixture)
            guarded(report, "默认联调入口自测段", static_entry_checks, report, mod, sync, workspace)
    report.check("全程零 socket 创建、绑定与连接", report.socket_events == 0, f"审计事件 {report.socket_events} 次")
    return report.summary()


# ---------- 完整联调与 --selftest ----------


_OPENER = build_opener(ProxyHandler({}))


def http_get(base: str, path: str, headers: dict | None = None) -> dict:
    request = Request(base + path, headers={"Connection": "close", **(headers or {})})
    try:
        with _OPENER.open(request, timeout=20) as resp:
            return {"status": resp.status, "headers": {k.lower(): v for k, v in resp.getheaders()}, "body": resp.read()}
    except HTTPError as error:
        return {"status": error.code, "headers": {k.lower(): v for k, v in error.headers.items()}, "body": error.read()}


@contextmanager
def temporary_server(mod, assets_source: str):
    """进程内临时端口实例，端口由系统分配，与正式 8800 端口无关。"""
    server = mod.UnifiedServer(("127.0.0.1", 0), mod.UnifiedHandler, run_mode="fixture", assets_source=assets_source)
    if server.server_port == mod.DEFAULT_PORT:
        server.server_close()
        raise RuntimeError("临时端口与正式端口冲突，拒绝继续")
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}", server.server_port
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


RANGE_CHECK_NAME = "全条目 Range 206、Content-Range、immutable、响应体与磁盘切片逐字节一致、解压、魔数与对齐"


def range_problems(entry: dict, name: str, archive: bytes, resp: dict) -> list[str]:
    """核对单条 Range 响应：206、Content-Range、immutable，且响应体与磁盘归档的精确切片逐字节一致；再做解压与魔数复核。"""
    start, size = entry["offset"], entry["storedBytes"]
    body = resp["body"]
    problems = []
    if resp["status"] != 206:
        problems.append(f"HTTP {resp['status']}")
    if resp["headers"].get("content-range") != f"bytes {start}-{start + size - 1}/{len(archive)}":
        problems.append("Content-Range")
    if resp["headers"].get("cache-control") != IMMUTABLE_CACHE:
        problems.append("Cache-Control 非 immutable")
    if body != archive[start : start + size]:
        problems.append(f"{name} 响应体与磁盘切片不一致" if len(body) == size else f"{name} 长度 {len(body)} B")
        return problems
    payload = body
    try:
        if entry["kindFlags"] & FLAG_ZLIB:
            payload = zlib.decompress(body)
    except zlib.error:
        return problems + ["zlib"]
    kind = entry["kindFlags"] & 0x7F
    magic = KTX2_MAGIC if kind == KIND_KTX2 else (b"glTF" if kind in (KIND_LOD1, KIND_LOD2) else None)
    if magic and not payload.startswith(magic):
        problems.append("魔数")
    if start % ARCHIVE_ALIGNMENT:
        problems.append("对齐")
    return problems


def http_stage(report: Report, mod, sync, base: str, source: str, strict: bool, fetch=None) -> list[dict] | None:
    """HTTP 阶段。fetch 默认是真实网络请求；--static 注入内存实现，在零 socket 下跑同一段判定。"""
    fetch = fetch or http_get
    label = f"[assets_source={source}]"
    health = fetch(base, "/healthz")
    healthz = json.loads(health["body"]) if health["status"] == 200 else {}
    want = mod._zom_assets_origin(source)
    if not report.check(
        f"{label} /healthz 就绪并公布 zombies_v1={want}",
        healthz.get("effective_assets", {}).get("zombies_v1") == want
        and "/dev/zombies-lab" in healthz.get("routes", [])
        and {"three", "map_b4", "vehicles_v3", "audio", "zombies_v1"} <= set(healthz.get("effective_assets", {})),
        json.dumps(healthz.get("effective_assets"), ensure_ascii=False),
    ):
        return None

    disk_dir = mod._pick_zom_asset_dir(source)
    if not report.check(f"{label} 主服务供给目录三文件齐全", disk_dir is not None, path_label(disk_dir) if disk_dir else "未找到三文件齐全的目录"):
        return None
    disk = {name: (disk_dir / name).read_bytes() for name in (INDEX_FILE, *ARCHIVES.values())}
    files: dict[str, bytes | None] = {}
    statuses = []
    for name in disk:
        resp = fetch(base, ASSET_PREFIX + name)
        files[name] = resp["body"] if resp["status"] == 200 and resp["headers"].get("content-type") == "application/octet-stream" else None
        statuses.append(f"{name}: HTTP {resp['status']}")
    if not report.check(f"{label} 三文件整包 200 且 MIME 为 application/octet-stream", all(data is not None for data in files.values()), "；".join(statuses)):
        return None
    payloads = {name: data for name, data in files.items() if data is not None}
    try:
        info = sync.validate_zombies_v1(payloads)
        report.check(f"{label} 整包契约复核（魔数、schema、CRC32、范围、对齐、零泄露）", True, json.dumps(info, ensure_ascii=False))
    except ValueError as error:
        report.check(f"{label} 整包契约复核（魔数、schema、CRC32、范围、对齐、零泄露）", False, str(error)[:96])
        return None
    report.check(f"{label} 整包 HTTP 响应与磁盘文件逐字节一致", all(payloads[name] == disk[name] for name in disk))
    report.metrics.setdefault("http", {})[source] = {
        name: {"bytes": len(disk[name]), "sha256": hashlib.sha256(disk[name]).hexdigest(), "http_sha256": hashlib.sha256(payloads[name]).hexdigest()} for name in disk
    }

    index = sync.parse_zombies_index(payloads[INDEX_FILE])
    meta = index["meta"]
    roles = meta["roles"]
    if strict:
        renderable = [role for role in roles if role.get("renderable")]
        report.check("索引含 14 款可渲染角色且顺序与契约一致", index["roleCount"] == ROLE_COUNT and [r["id"] for r in renderable] == list(ROLE_CLIPS) and roles[-1]["id"] == SWARM_ROLE["id"], f"{index['roleCount']} 个角色记录")
        report.check("索引含 58 段核心片段", sum(len(r["clips"]) for r in renderable) == CORE_CLIP_COUNT, f"{sum(len(r['clips']) for r in renderable)} 段")

    bad, kinds, archive_ids = [], set(), set()
    for entry, key in zip(index["entries"], meta["entries"]):
        name = ARCHIVES[entry["archiveId"]]
        resp = fetch(base, ASSET_PREFIX + name, {"Range": f"bytes={entry['offset']}-{entry['offset'] + entry['storedBytes'] - 1}"})
        problems = range_problems(entry, name, disk[name], resp)
        if problems:
            bad.append(f"{key}:{','.join(problems)}")
        kinds.add(entry["kindFlags"] & 0x7F)
        archive_ids.add(entry["archiveId"])
    report.check(f"{label} {RANGE_CHECK_NAME}", not bad, f"{len(index['entries'])} 条" + (f"，失败 {bad[:3]}" if bad else ""))
    report.check(
        f"{label} Range 比对覆盖 GLB(LOD1/LOD2)、pose、KTX2 与 core/detail 双归档",
        {KIND_LOD1, KIND_LOD2, KIND_POSE, KIND_KTX2} <= kinds and set(ARCHIVES) <= archive_ids,
        f"类型 {sorted(kinds)}，归档 {sorted(archive_ids)}",
    )

    resp = fetch(base, ASSET_PREFIX + ARCHIVES[0], {"Range": "bytes=0-15"})
    report.check(f"{label} .scvzom 双命中启用 immutable 长期缓存", resp["status"] == 206 and resp["headers"].get("cache-control") == IMMUTABLE_CACHE, resp["headers"].get("cache-control", ""))
    if (mod.PUBLIC_ASSETS_DIR / "zombies-v1" / ARCHIVES[0]).is_file():
        resp = fetch(base, "/public/assets/zombies-v1/" + ARCHIVES[0])
        report.check(f"{label} 仅扩展名命中回落 no-cache", resp["status"] == 200 and resp["headers"].get("cache-control") == "no-cache", resp["headers"].get("cache-control", ""))
    for name, paths in TRAVERSAL_PATHS.items():
        resps = [fetch(base, path) for path in paths]
        report.check(f"{label} 路径穿越（{name}）→ 全部 404", all(r["status"] == 404 for r in resps), f"{len(resps)} 次请求")
    return roles


def settle(page, timeout_ms: int = 5000) -> None:
    """等待两帧 requestAnimationFrame 落稳，带独立超时防止后台节流或异常页死挂。"""
    page.evaluate(
        """ms => new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error(`settle rAF 超时 (${ms}ms)`)), ms);
            requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(timer); resolve(); }));
        })""",
        timeout_ms,
    )


def wait_until(deadline: float) -> None:
    """按时间戳差值等待到截止时刻，不做累计休眠计时。"""
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return
        time.sleep(min(remaining, 0.02))


def launch_browser(pw, headed: bool):
    args = ["--enable-unsafe-swiftshader", "--disable-gpu-vsync"]
    try:
        return pw.chromium.launch(channel="chrome", headless=not headed, args=args)
    except Exception:
        return pw.chromium.launch(headless=not headed, args=args)


def build_contact_sheet(tiles: dict, death_tiles: dict, role_ids: list[str], out_png: Path) -> None:
    from PIL import Image

    tw, th = 302, 170
    canvas = Image.new("RGB", (tw * 4, th * max(1, len(role_ids))), (18, 20, 18))
    for row, role_id in enumerate(role_ids):
        start, end = death_tiles.get(role_id, (None, None))
        for col, frame in enumerate((tiles.get((role_id, "16:9")), tiles.get((role_id, "21:9")), start, end)):
            if frame is not None:
                canvas.paste(Image.fromarray(frame).resize((tw, th), Image.Resampling.BILINEAR), (col * tw, row * th))
    out_png.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_png)


def lab_stage(report: Report, mod, base: str, source: str, roles: list[dict], out_dir: Path, headed: bool, strict: bool) -> None:
    import numpy as np
    from PIL import Image
    from playwright.sync_api import sync_playwright

    renderable = [role for role in roles if role.get("renderable")]
    role_ids = [role["id"] for role in renderable]
    baseline, aspects = load_render_baseline()
    expected_source = mod._zom_assets_origin(source)

    def snapshot(page) -> dict:
        return page.evaluate("() => window.zombieLab.snapshot()")

    def capture(page) -> "np.ndarray":
        """直接截取 3D <canvas> 元素，彻底排除侧栏 HUD 按钮高亮等 UI 状态变化对画面帧差的干扰。"""
        raw = page.locator("canvas").first.screenshot(type="png", timeout=15000)
        return np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"))

    def foreground(frame, plate) -> "np.ndarray":
        return np.abs(frame.astype(np.int16) - plate.astype(np.int16)).max(axis=2) > DIFF_THRESH

    def diff_pixels(a, b) -> int:
        return int(foreground(a, b).sum())

    def burst_timed(t0: float, count: int, gap: float) -> list[tuple[float, "np.ndarray"]]:
        """自 t0 起按时间戳截止点等间隔取 count 帧并记录采集时间戳，截图耗时不会累计到下一帧。"""
        timed = []
        for step in range(count):
            if step:
                wait_until(t0 + step * gap)
                settle(page)
            timed.append((time.monotonic(), capture(page)))
        return timed

    def burst(t0: float, count: int, gap: float) -> list:
        return [frame for _, frame in burst_timed(t0, count, gap)]

    def spread(frames: list) -> int:
        return max(diff_pixels(a, b) for a, b in combinations(frames, 2))

    def darkness(frame, mask) -> tuple[float, float]:
        pixels = frame[mask].astype(np.float32)
        if not len(pixels):
            return 0.0, 0.0
        return float((pixels @ np.array([0.299, 0.587, 0.114], dtype=np.float32)).mean()), float((pixels.max(axis=1) <= BLACK_MAX).mean())

    def isolate(page, role_id: str) -> None:
        page.evaluate("([r, n]) => { window.zombieLab.setMix({ [r]: 1 }); window.zombieLab.setCount(n); }", [role_id, INSTANCE_COUNT])
        settle(page)

    def render_stats_valid(state: dict) -> bool:
        """检视台没有静默无响应：批次与 LOD 计数是有效整数且确有可见实例。"""
        lod_values = state.get("lodCounts")
        return (
            isinstance(state.get("activeBatches"), int) and state["activeBatches"] >= 1
            and isinstance(lod_values, dict) and all(isinstance(v, int) and v >= 0 for v in lod_values.values()) and sum(lod_values.values()) >= 1
        )

    tiles: dict = {}
    death_tiles: dict = {}
    idle_frames: dict[str, list] = {}
    idle_spreads: dict[str, int] = {}
    target_idle_apart: dict[tuple[str, str], int] = {}
    with sync_playwright() as pw:
        browser = launch_browser(pw, headed)
        try:
            first_w, first_h = aspects["16:9"]
            context = browser.new_context(viewport={"width": first_w, "height": first_h}, device_scale_factor=1)
            page = context.new_page()
            page.set_default_timeout(20000)
            problems: list[str] = []
            page.on("pageerror", lambda err: problems.append(f"pageerror {err}"))
            page.on("response", lambda r: problems.append(f"HTTP {r.status} {r.url.replace(base, '')}") if r.status >= 400 else None)
            page.goto(base + "/dev/zombies-lab", wait_until="domcontentloaded", timeout=30000)
            page.wait_for_function("() => window.zombieLab && window.zombieLab.ready === true", timeout=60000)

            missing = page.evaluate("names => names.filter(n => typeof window.zombieLab[n] !== 'function')", list(LAB_METHODS))
            report.check("window.zombieLab 就绪且暴露句柄全部方法", not missing, f"缺失 {missing}" if missing else "")

            snapshots = {}
            for aspect, (width, height) in aspects.items():
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate("a => window.zombieLab.setAspect(a)", aspect)
                settle(page)
                snapshots[aspect] = snapshot(page)
                report.check(
                    f"setAspect({aspect}) → {baseline} {width}×{height}",
                    snapshots[aspect].get("renderBaseline") == baseline and snapshots[aspect].get("aspect") == aspect
                    and (snapshots[aspect].get("drawW"), snapshots[aspect].get("drawH")) == (width, height),
                    json.dumps(snapshots[aspect], ensure_ascii=False)[:150],
                )
            report.check("Hor+：双画幅垂直高度一致且 21:9 更宽", len({s.get("drawH") for s in snapshots.values()}) == 1 and snapshots["21:9"].get("drawW") > snapshots["16:9"].get("drawW"))
            report.check("snapshot() 含 clip 与 view", all(s.get("clip") is not None and s.get("view") is not None for s in snapshots.values()))
            report.check("assetSource 与主服务实际来源一致", all(s.get("assetSource") == expected_source for s in snapshots.values()), f"期望 {expected_source}")

            page.evaluate("n => window.zombieLab.setCount(n)", 0)
            settle(page)
            empty = snapshot(page)
            isolate(page, role_ids[0])
            shown = snapshot(page)
            report.check(
                "setCount/setMix：清空后无可见批次，恢复后实例与 LOD 计数有效",
                isinstance(empty.get("activeBatches"), int) and empty["activeBatches"] == 0
                and render_stats_valid(shown)
                and isinstance(shown.get("bytesFetched"), (int, float)) and shown["bytesFetched"] > 0,
                json.dumps(shown, ensure_ascii=False)[:150],
            )

            published = page.evaluate("() => { const l = window.zombieLab; return l && Array.isArray(l.views) ? l.views : null; }")
            if published is not None:
                report.check("检视台公开的 views 与门禁预设视角一致", [str(v) for v in published] == list(VIEWS), f"公开 {[str(v) for v in published]}，预设 {list(VIEWS)}")
            # 四个预设视角逐一切换：无效视角的异常如实记为失败，绝不吞掉。
            accepted = []
            for view in VIEWS:
                try:
                    page.evaluate("v => window.zombieLab.setView(v)", view)
                    settle(page)
                    seen = snapshot(page).get("view")
                    report.check(f"setView({view}) 切换成功", seen == view, f"snapshot.view={seen!r}")
                    accepted.append(view)
                except Exception as error:  # noqa: BLE001
                    report.check(f"setView({view}) 切换成功", False, f"异常 {type(error).__name__}: {str(error)[:120]}")
            report.check(
                "四个预设视角全部切换成功（front/back/side/iso）",
                accepted == list(VIEWS),
                f"接受 {accepted}" + (f"；未切换 {[v for v in VIEWS if v not in accepted]}，斜视角等漏验" if accepted != list(VIEWS) else ""),
            )

            contrast = {}
            for aspect, (width, height) in aspects.items():
                page.set_viewport_size({"width": width, "height": height})
                page.evaluate("a => window.zombieLab.setAspect(a)", aspect)
                page.evaluate("n => window.zombieLab.setCount(n)", 0)
                settle(page)
                plate = capture(page)
                ratios = []
                for role_id in role_ids:
                    isolate(page, role_id)
                    bursts, stats = {}, []
                    for view in accepted:
                        page.evaluate("v => window.zombieLab.setView(v)", view)
                        settle(page)
                        timed_frames = burst_timed(time.monotonic(), 2, CLIP_SAMPLE_GAP)
                        frames = [frame for _, frame in timed_frames]
                        mask = foreground(frames[0], plate)
                        bursts[view] = timed_frames
                        stats.append((int(mask.sum()), *darkness(frames[0], mask)))
                    tiles[(role_id, aspect)] = bursts[accepted[0]][0][1] if accepted else plate
                    report.check(
                        f"{aspect} {role_id}：四视角剪影均非空",
                        len(stats) == len(VIEWS) and min(s[0] for s in stats) >= MIN_FOREGROUND,
                        f"{len(stats)}/{len(VIEWS)} 视角，最少前景 {min((s[0] for s in stats), default=0)} px",
                    )
                    report.check(
                        f"{aspect} {role_id}：暗部防发黑",
                        len(stats) == len(VIEWS) and min(s[1] for s in stats) >= MIN_LUMA and max(s[2] for s in stats) <= MAX_BLACK_RATIO,
                        f"最低均值 {min((s[1] for s in stats), default=0):.1f}/255，最高纯黑占比 {max((s[2] for s in stats), default=1):.3%}",
                    )
                    if len(bursts) > 1:
                        # 仅基于纯 3D <canvas> 帧对比：取时间戳最接近的跨视角帧对与视角内最大动画帧差求比。
                        temporal = max(spread([f for _, f in tf]) for tf in bursts.values())
                        pair_diffs = []
                        for tfa, tfb in combinations(bursts.values(), 2):
                            _, fa, _, fb = min(((abs(ta - tb), a, tb, b) for ta, a in tfa for tb, b in tfb), key=lambda item: item[0])
                            pair_diffs.append(diff_pixels(fa, fb))
                        ratios.append(min(pair_diffs) / max(temporal, 1))
                contrast[aspect] = min(ratios, default=0.0)
            for aspect, ratio in contrast.items():
                report.check(
                    f"{aspect}：setView 各视角 3D 画布画面确实变化（视角间帧差 ≥ {VIEW_CONTRAST_RATIO:g}× 视角内动画帧差）",
                    ratio >= VIEW_CONTRAST_RATIO,
                    f"全部角色与全部视角对的最小比值 {ratio:.2f}",
                )

            page.set_viewport_size({"width": first_w, "height": first_h})
            page.evaluate("a => window.zombieLab.setAspect(a)", "16:9")
            if accepted:
                page.evaluate("v => window.zombieLab.setView(v)", VIEWS[0])
            for role in renderable:
                role_id = role["id"]
                clip_ids = [clip["id"] for clip in role["clips"]]
                durations = {clip["id"]: float(clip["duration"]) for clip in role["clips"]}
                report.check(f"{role_id}：具备 idle/move/attack/death 四个主动作", all(cid in clip_ids for cid in MAIN_CLIPS), ",".join(clip_ids))
                isolate(page, role_id)
                later = {}
                for cid in MAIN_CLIPS + (("moveFast",) if "moveFast" in clip_ids else ()):
                    if cid not in clip_ids:
                        continue
                    page.evaluate("c => window.zombieLab.setClip(c)", cid)
                    settle(page)
                    clip_seen = snapshot(page).get("clip")
                    samples = burst(time.monotonic(), SAMPLE_COUNT, CLIP_SAMPLE_GAP)
                    # 周期动作的两帧可能恰好同相位，所以取多帧两两帧差的最大值。
                    alive = spread(samples)
                    report.check(f"{role_id} setClip({cid})：播放验真", alive >= MIN_FRAME_DIFF and clip_seen == cid, f"最大帧差 {alive} px，snapshot.clip={clip_seen}")
                    later[cid] = samples
                    if cid == "death":
                        wait_until(time.monotonic() + durations[cid] + CLAMP_MARGIN)
                        settle(page)
                        end = capture(page)
                        wait_until(time.monotonic() + CLAMP_RECHECK)
                        settle(page)
                        again = capture(page)
                        fell, drift = spread(samples + [end]), diff_pixels(end, again)
                        death_tiles[role_id] = (samples[0], end)
                        report.check(f"{role_id} death：末帧钳制", fell >= MIN_FRAME_DIFF and drift <= max(MIN_FRAME_DIFF, 0.02 * fell), f"起末帧差 {fell} px，末帧后漂移 {drift} px")
                if "idle" in later:
                    idle_frames[role_id] = later["idle"]
                    idle_spreads[role_id] = spread(later["idle"])
                for cid in [c for c in later if c not in ("idle", "death")]:
                    apart = max(diff_pixels(c, i) for c in later[cid] for i in later["idle"])
                    target_idle_apart[(role_id, cid)] = apart
                    report.check(f"{role_id} {cid} 与 idle 可区分", apart >= MIN_FRAME_DIFF, f"最大帧差 {apart} px")

            present = set(role_ids)
            aliases = [(role_id, alias, real) for role_id, mapping in ROLE_ALIASES.items() if role_id in present for alias, real in mapping.items()]
            # 检视台在 setClip(别名) 后让 snapshot().clip 保留传入的别名；同时要求与 idle 帧差显著高于 idle 自身动画帧差且贴近目标动作，防止静默回落到 idle。
            for role_id, alias, real in aliases:
                before, error = len(problems), None
                try:
                    isolate(page, role_id)
                    page.evaluate("c => window.zombieLab.setClip(c)", alias)
                    settle(page)
                except Exception as err:  # noqa: BLE001
                    error = err
                state = snapshot(page)
                clip_seen = state.get("clip")
                alias_samples = burst(time.monotonic(), SAMPLE_COUNT, CLIP_SAMPLE_GAP) if error is None else []
                alive = spread(alias_samples) if alias_samples else 0
                base_idle = idle_frames.get(role_id, [])
                idle_sp = idle_spreads.get(role_id, 0)
                ref_apart = target_idle_apart.get((role_id, real), 0)
                apart_need = max(MIN_FRAME_DIFF, int(idle_sp * ALIAS_IDLE_CONTRAST), int(ref_apart * 0.85))
                apart_idle = max((diff_pixels(a, i) for a in alias_samples for i in base_idle), default=0) if real != "idle" else apart_need
                report.check(
                    f"{role_id} 别名 {alias} → {real}：解析、播放、非 idle 回落与渲染统计验真",
                    error is None
                    and clip_seen in (alias, real)
                    and alive >= MIN_FRAME_DIFF
                    and apart_idle >= apart_need
                    and len(problems) == before
                    and render_stats_valid(state),
                    f"最大帧差 {alive} px，距 idle 最大差 {apart_idle} px（门槛 {apart_need} px，idle 自身 {idle_sp} px，目标动作参考 {ref_apart} px），snapshot.clip={clip_seen!r}"
                    + (f"，异常 {type(error).__name__}: {str(error)[:100]}" if error else "")
                    + (f"，页面报错 {problems[before:before + 2]}" if len(problems) > before else ""),
                )
            expected_aliases = sum(len(mapping) for role_id, mapping in ROLE_ALIASES.items() if role_id in present)
            report.check("索引内全部别名逐一覆盖" if strict else "合成夹具内全部别名逐一覆盖", len(aliases) == expected_aliases and expected_aliases > 0, f"{len(aliases)} 个")

            page.evaluate("() => { window.zombieLab.dispose(); window.zombieLab.dispose(); }")
            report.check("dispose() 可重复调用且 ready 置 false", page.evaluate("() => window.zombieLab.ready") is False)
            report.check("页面零 pageerror 与零 4xx/5xx", not problems, "；".join(problems[:3]))
        finally:
            browser.close()
    build_contact_sheet(tiles, death_tiles, role_ids, out_dir / "检视联系表.png")
    report.metrics["lab"] = {"baseline": baseline, "aspects": aspects, "views": accepted, "instance_count": INSTANCE_COUNT, "roles": role_ids}


def finish(report: Report, out_dir: Path, extra: dict) -> int:
    out_dir.mkdir(parents=True, exist_ok=True)
    payload = {"schema_version": 1, "passed": not report.failures, "skipped": report.skipped, "notes": report.notes, "checks": report.rows, "metrics": report.metrics, **extra}
    (out_dir / "验证报告.json").write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"证据目录：{path_label(out_dir)}")
    return report.summary()


PUBLIC_STAGE_CHECK = "纯仓内 assets_source=public：仓内 public/assets/zombies-v1 三文件齐全"
PUBLIC_STAGE_SKIP = "auto 模式下的纯仓内 assets_source=public 回退校验"
PUBLIC_STAGE_PASSED = "已执行并通过"


def run_integration(args, *, selftest: bool, mod, sync) -> int:
    report = Report("SCAV-31 --selftest" if selftest else "SCAV-31 完整联调")
    out_dir = args.out.resolve()
    main_source = args.assets_source
    base_url = (getattr(args, "base_url", None) or "").rstrip("/")
    public_stage = "未执行"
    port: int | None = None

    def run_http_checked(base: str, source: str, strict: bool) -> tuple[list[dict] | None, bool]:
        fails_before = len(report.failures)
        roles = http_stage(report, mod, sync, base, source, strict=strict)
        return roles, roles is not None and len(report.failures) == fails_before

    def auxiliary(source: str) -> str:
        """辅助来源的临时端口联调，返回 passed、failed 或“未执行”说明。"""
        try:
            with temporary_server(mod, source) as (base, _):
                _, ok = run_http_checked(base, source, strict=False)
                return "passed" if ok else "failed"
        except FileNotFoundError as error:
            report.skip(f"assets_source={source} 临时端口联调", str(error)[:96])
            return "未执行（主服务未能启动）"
        except Exception as error:  # noqa: BLE001
            report.check(f"assets_source={source} 临时端口联调", False, f"异常 {type(error).__name__}: {str(error)[:160]}")
            return "已执行但未通过"

    try:
        public_ok = mod._zom_dir_complete(mod.PUBLIC_ZOM_DIR)
        if main_source == "public":
            ready = report.check(PUBLIC_STAGE_CHECK, public_ok, "" if public_ok else "仓内目录缺失或三文件不齐，纯仓内验证无法执行")
            public_stage = "" if ready else "未执行（仓内三文件不齐）"
        elif base_url:
            public_stage = "未执行（--base-url 复用既有运行中服务）"
        elif public_ok:
            state = auxiliary("public")
            public_stage = {"passed": PUBLIC_STAGE_PASSED, "failed": "已执行但未通过"}.get(state, state)
        else:
            # auto 模式下仓内目录不齐：如实记为未执行，绝不折算成“已通过纯仓内验证”。
            public_stage = "未执行（仓内 public/assets/zombies-v1 缺失或三文件不齐）"
            report.skip(PUBLIC_STAGE_SKIP, public_stage)
        if selftest and not base_url and main_source != "local":
            auxiliary("local")

        entry = mod.ZOM_APP_DIR / "index.html"

        def run_main_against(base: str) -> None:
            nonlocal public_stage
            roles, http_ok = run_http_checked(base, main_source, strict=not selftest)
            if main_source == "public":
                public_stage = PUBLIC_STAGE_PASSED if http_ok else "已执行但未通过"
            if roles is not None:
                if entry.is_file():
                    try:
                        lab_stage(report, mod, base, main_source, roles, out_dir, args.headed, strict=not selftest)
                    except Exception as error:  # noqa: BLE001
                        report.check("检视台视觉与姿态段执行", False, f"异常 {type(error).__name__}: {str(error)[:200]}")
                else:
                    report.check("检视台入口 src/程序化丧尸/index.html 已合入", False, "检视台尚未合入，视觉与姿态段留待合并后执行")

        if base_url:
            parsed_base = urlsplit(base_url)
            port = parsed_base.port or (443 if parsed_base.scheme == "https" else 80)
            try:
                run_main_against(base_url)
            except Exception as error:  # noqa: BLE001
                report.check(f"既有服务 {base_url} 联调执行", False, f"异常 {type(error).__name__}: {str(error)[:200]}")
                if main_source == "public":
                    public_stage = "已执行但未通过"
        else:
            try:
                with temporary_server(mod, main_source) as (base, port):
                    run_main_against(base)
            except FileNotFoundError as error:
                report.check(f"assets_source={main_source} 主服务启动", False, str(error)[:96])
                if main_source == "public":
                    public_stage = "未执行（主服务未能启动）"
            except Exception as error:  # noqa: BLE001
                report.check(f"assets_source={main_source} 临时服务联调执行", False, f"异常 {type(error).__name__}: {str(error)[:200]}")
                if main_source == "public":
                    public_stage = "已执行但未通过"
    except Exception as error:  # noqa: BLE001
        report.check("完整联调前置与主流程执行", False, f"异常 {type(error).__name__}: {str(error)[:200]}")
        if main_source == "public":
            public_stage = "已执行但未通过"
    finally:
        report.info(f"纯仓内 assets_source=public 验证：{public_stage}")
        exit_code = finish(
            report,
            out_dir,
            {"mode": "selftest" if selftest else "full", "assets_source": main_source, "base_url": base_url or None, "port": port, "public_stage": public_stage},
        )
    return exit_code


def run_selftest(args) -> int:
    mod = load_script_module("scav31_server", SERVER_SCRIPT)
    sync = load_script_module("scav31_sync", SYNC_SCRIPT)
    fixture, _ = build_fixture()
    with tempfile.TemporaryDirectory(prefix="scav31-selftest-") as tmp:
        workspace = Path(tmp)
        local, public, app = workspace / "local", workspace / "public" / "assets" / "zombies-v1", workspace / "app"
        write_files(local, fixture)
        write_files(public, fixture)
        write_files(app, {"index.html": STUB_LAB_HTML.encode("utf-8")})
        args.out = (workspace / "out" if args.out == DEFAULT_OUT_DIR else args.out).resolve()
        with patched(mod, ZOM_DATA_DIR=local, PUBLIC_ZOM_DIR=public, PUBLIC_ASSETS_DIR=public.parent, ZOM_APP_DIR=app):
            return run_integration(args, selftest=True, mod=mod, sync=sync)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--static", action="store_true", help="无端口零 socket 自测（隔离 worktree 默认验证）")
    parser.add_argument("--selftest", action="store_true", help="用内存合成归档与桩页走通完整联调链路")
    parser.add_argument("--assets-source", choices=("auto", "local", "public"), default="auto", help="资产来源；public 即纯仓内回退校验")
    parser.add_argument("--base-url", type=str, default=None, help="复用既有运行中的服务地址（如 http://127.0.0.1:8800），省略则启临时端口")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT_DIR, help="证据输出目录（默认 local-data/程序化丧尸/SCAV-31-视觉验收-1553a05b）")
    parser.add_argument("--headed", action="store_true", help="显示浏览器窗口")
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.static and args.selftest:
        parser.error("--static 与 --selftest 不能同时使用")
    if args.static:
        return run_static()
    if args.selftest:
        return run_selftest(args)
    return run_integration(args, selftest=False, mod=load_script_module("scav31_server", SERVER_SCRIPT), sync=load_script_module("scav31_sync", SYNC_SCRIPT))


if __name__ == "__main__":
    raise SystemExit(main())
