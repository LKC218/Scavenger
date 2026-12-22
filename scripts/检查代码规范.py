"""检查 Scavenger 前端代码架构规范（frontend-arch-v1）：语法、循环依赖、禁 .mjs?v= 与行数水位锁。"""

from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "src"
BASELINE_PATH = ROOT / "docs/代码规范水位基线.json"
SPEC_DOC_PATH = ROOT / "docs/前端代码与模块架构规范.md"

ACTIVE_DIRS = (
    "主入口",
    "程序化地图",
    "程序化载具",
    "程序化丧尸",
    "交互系统",
    "界面规范",
    "调试面板",
    "技术资料库",
    "武器资料库",
    "无线电音频库",
    "百科全书",
    "工作项看板",
    "资料库",
    "音效索引",
    "资源加载",
)
FROZEN_DIRS = {
    "战术演训",
    "载具靶场",
    "地图验证",
    "大地图肃清",
    "丧尸群体测试",
    "地面载具实装",
    "原作群尸",
    "网页资源验证",
}

MJS_SOFT_WARN_LINES = 1200
MJS_HARD_MAX_LINES = 1500
HTML_INLINE_JS_MAX_LINES = 100
CODE_DOC_EXTS = {".mjs", ".js", ".html", ".css", ".md", ".svg", ".json"}

IMPORT_SPEC_RE = re.compile(
    r"""(?:import|export)\s+(?:[^'"\n]+?\s+from\s+)?['"]([^'"\n]+)['"]|import\s*\(\s*['"]([^'"\n]+)['"]\s*\)"""
)
MJS_QUERY_RE = re.compile(r"""(['"])([^'"\n]*\.mjs\?[^'"\n]+)\1""")
SCRIPT_TAG_RE = re.compile(r"<script\b([^>]*)>(.*?)</script>", re.DOTALL | re.IGNORECASE)
IMPORTMAP_TYPE_RE = re.compile(r"""\btype\s*=\s*(['"])importmap\1""", re.IGNORECASE)
SCRIPT_SRC_ATTR_RE = re.compile(r"\bsrc\s*=", re.IGNORECASE)


def count_lines(text: str) -> int:
    if not text:
        return 0
    return len(text.splitlines())


def count_html_inline_js_lines(html_text: str) -> int:
    total = 0
    for attrs, body in SCRIPT_TAG_RE.findall(html_text):
        if IMPORTMAP_TYPE_RE.search(attrs):
            continue
        if SCRIPT_SRC_ATTR_RE.search(attrs) and not body.strip():
            continue
        stripped = body.strip("\r\n")
        if stripped:
            total += len(stripped.splitlines())
    return total


def iter_active_files(suffixes: set[str] | None = None):
    for dname in ACTIVE_DIRS:
        ddir = SRC_DIR / dname
        if not ddir.is_dir():
            continue
        for p in sorted(ddir.rglob("*")):
            if not p.is_file():
                continue
            if suffixes is not None and p.suffix.lower() not in suffixes:
                continue
            yield p


def check_node_syntax(mjs_files: list[Path], errors: list[str]) -> None:
    node_bin = shutil.which("node")
    if not node_bin:
        errors.append("未找到 node 可执行文件，无法校验活跃 .mjs 语法")
        return

    def _run_one(fp: Path) -> tuple[str, str] | None:
        res = subprocess.run(
            [node_bin, "--check", str(fp)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        if res.returncode != 0:
            msg = (res.stderr or res.stdout or "syntax error").strip().splitlines()[0]
            return fp.relative_to(ROOT).as_posix(), msg
        return None

    with ThreadPoolExecutor(max_workers=8) as pool:
        for hit in pool.map(_run_one, mjs_files):
            if hit is not None:
                errors.append(f"JS 语法校验失败（node --check）：{hit[0]} -> {hit[1]}")


def resolve_local_mjs_spec(importer: Path, spec: str, active_map: dict[Path, str]) -> str | None:
    clean = spec.split("?", 1)[0].split("#", 1)[0]
    if not clean.endswith(".mjs"):
        return None
    if clean.startswith("."):
        target = (importer.parent / clean).resolve()
    elif clean.startswith("/src/"):
        target = (ROOT / clean.lstrip("/")).resolve()
    elif clean.startswith("/ui/"):
        target = (SRC_DIR / "界面规范" / clean[len("/ui/") :]).resolve()
    else:
        return None
    return active_map.get(target)


def find_import_cycles(mjs_files: list[Path]) -> list[list[str]]:
    active_map = {p.resolve(): p.relative_to(ROOT).as_posix() for p in mjs_files}
    graph: dict[str, list[str]] = defaultdict(list)

    for p in mjs_files:
        rel = active_map[p.resolve()]
        text = p.read_text(encoding="utf-8", errors="replace")
        seen_targets: set[str] = set()
        for m in IMPORT_SPEC_RE.finditer(text):
            spec = m.group(1) or m.group(2)
            target_rel = resolve_local_mjs_spec(p, spec, active_map)
            if target_rel and target_rel not in seen_targets:
                seen_targets.add(target_rel)
                graph[rel].append(target_rel)

    visited: set[str] = set()
    stack: list[str] = []
    on_stack: set[str] = set()
    cycles: list[list[str]] = []

    def dfs(node: str) -> None:
        visited.add(node)
        stack.append(node)
        on_stack.add(node)
        for nxt in sorted(graph.get(node, ())):
            if nxt in on_stack:
                idx = stack.index(nxt)
                cycles.append(stack[idx:] + [nxt])
            elif nxt not in visited:
                dfs(nxt)
        stack.pop()
        on_stack.remove(node)

    for rel in sorted(active_map.values()):
        if rel not in visited:
            dfs(rel)
    return cycles


def load_baseline(errors: list[str]) -> dict:
    if not BASELINE_PATH.is_file():
        errors.append(f"缺少前端代码规范水位基线：{BASELINE_PATH.relative_to(ROOT).as_posix()}")
        return {}
    try:
        return json.loads(BASELINE_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        errors.append(f"无法解析水位基线 {BASELINE_PATH.relative_to(ROOT).as_posix()}：{exc}")
        return {}


def check_frontend_code_standards(
    errors: list[str],
    warnings: list[str] | None = None,
    *,
    nav_text: str | None = None,
    skip_syntax: bool = False,
) -> dict:
    """供全仓门禁与 CLI 共同调用的前端代码规范检查入口。"""
    warn_list = warnings if warnings is not None else []
    stats = {
        "active_mjs_count": 0,
        "active_html_count": 0,
        "mjs_over_1500": [],
        "html_over_100": [],
    }

    if not SPEC_DOC_PATH.is_file():
        errors.append("缺少前端代码规范文档：docs/前端代码与模块架构规范.md")
    else:
        spec_txt = SPEC_DOC_PATH.read_text(encoding="utf-8")
        if "frontend-arch-v1" not in spec_txt:
            errors.append("docs/前端代码与模块架构规范.md 缺少规范标识 frontend-arch-v1")

    agents_path = ROOT / "AGENTS.md"
    if agents_path.is_file():
        agents_txt = agents_path.read_text(encoding="utf-8")
        if "frontend-arch-v1" not in agents_txt or "docs/前端代码与模块架构规范.md" not in agents_txt:
            errors.append("AGENTS.md 缺少 frontend-arch-v1 前端代码规范强制条款")

    if nav_text is None:
        nav_path = ROOT / "docs/apps-code-map.md"
        nav_text = nav_path.read_text(encoding="utf-8") if nav_path.is_file() else ""
    if nav_text and ("前端代码与模块架构规范.md" not in nav_text or "检查代码规范.py" not in nav_text):
        errors.append("docs/apps-code-map.md 缺少前端代码规范文档或检查脚本登记")

    baseline = load_baseline(errors)
    mjs_limits: dict[str, int] = dict(baseline.get("mjs_max_lines") or {})
    html_limits: dict[str, int] = dict(baseline.get("html_inline_js_max_lines") or {})
    allowed_assets = set(baseline.get("allowed_legacy_assets") or [])

    mjs_files = list(iter_active_files({".mjs"}))
    html_files = list(iter_active_files({".html"}))
    stats["active_mjs_count"] = len(mjs_files)
    stats["active_html_count"] = len(html_files)

    # 1. 语法与零循环依赖
    if not skip_syntax:
        check_node_syntax(mjs_files, errors)
    for cycle in find_import_cycles(mjs_files):
        errors.append("发现活跃 ESM 循环依赖：" + " -> ".join(cycle))

    # 2. 禁止站内 .mjs?v=... 查询参数 + .mjs 行数水位检查
    for fp in mjs_files:
        rel = fp.relative_to(ROOT).as_posix()
        txt = fp.read_text(encoding="utf-8", errors="replace")
        for m in MJS_QUERY_RE.finditer(txt):
            errors.append(f"禁止在活跃代码导入 .mjs 时附带版本查询参数（防 ESM 双实例分裂）：{rel} -> {m.group(2)}")

        lines = count_lines(txt)
        if lines > MJS_HARD_MAX_LINES:
            stats["mjs_over_1500"].append((rel, lines))
            limit = mjs_limits.get(rel)
            if limit is None:
                errors.append(
                    f"活跃 .mjs 文件超过硬上限 {MJS_HARD_MAX_LINES} 行且未在水位基线豁免：{rel}（{lines} 行）"
                )
            elif lines > int(limit):
                errors.append(
                    f"存量超标 .mjs 行数突破水位锁上限（严禁只增不减）：{rel}（当前 {lines} > 上限 {limit}）"
                )
        elif rel in mjs_limits:
            errors.append(f"存量水位基线未及时收紧（文件已降至 {lines} <= {MJS_HARD_MAX_LINES} 行，请移除基线条目）：{rel}")
        elif lines > MJS_SOFT_WARN_LINES:
            warn_list.append(f"活跃 .mjs 超过软提醒线 {MJS_SOFT_WARN_LINES} 行，建议按职责拆分：{rel}（{lines} 行）")

    # 3. 活跃 HTML 内联 JS 行数水位检查与禁 .mjs?v=
    for fp in html_files:
        rel = fp.relative_to(ROOT).as_posix()
        txt = fp.read_text(encoding="utf-8", errors="replace")
        for m in MJS_QUERY_RE.finditer(txt):
            errors.append(f"禁止在 HTML 中引用带版本查询参数的 .mjs：{rel} -> {m.group(2)}")

        inline_lines = count_html_inline_js_lines(txt)
        if inline_lines > HTML_INLINE_JS_MAX_LINES:
            stats["html_over_100"].append((rel, inline_lines))
            limit = html_limits.get(rel)
            if limit is None:
                errors.append(
                    f"活跃 HTML 内联 <script> 超过硬上限 {HTML_INLINE_JS_MAX_LINES} 行：{rel}（{inline_lines} 行）"
                )
            elif inline_lines > int(limit):
                errors.append(
                    f"存量 HTML 内联脚本行数突破水位锁上限（严禁只增不减）：{rel}（当前 {inline_lines} > 上限 {limit}）"
                )
        elif rel in html_limits:
            errors.append(
                f"存量 HTML 水位基线未及时收紧（内联 JS 已降至 {inline_lines} <= {HTML_INLINE_JS_MAX_LINES} 行，请移除）：{rel}"
            )

    # 4. 禁止在活跃 src/ 目录新增二进制/非代码资产
    for fp in iter_active_files(None):
        if fp.suffix.lower() not in CODE_DOC_EXTS:
            rel = fp.relative_to(ROOT).as_posix()
            if rel not in allowed_assets:
                errors.append(f"禁止向活跃 src/ 新增非代码二进制资产（应放 public/assets/）：{rel}")

    # 5. 检查基线中是否残留已删除的幽灵条目
    for rel in sorted(mjs_limits):
        if not (ROOT / rel).is_file():
            errors.append(f"代码规范水位基线包含不存在的文件：{rel}")
    for rel in sorted(html_limits):
        if not (ROOT / rel).is_file():
            errors.append(f"代码规范水位基线包含不存在的 HTML 文件：{rel}")
    for rel in sorted(allowed_assets):
        if not (ROOT / rel).is_file():
            errors.append(f"代码规范基线允许的遗留资产文件不存在：{rel}")

    return stats


def tighten_baseline_file() -> dict:
    existing = json.loads(BASELINE_PATH.read_text(encoding="utf-8")) if BASELINE_PATH.is_file() else {}
    old_mjs = dict(existing.get("mjs_max_lines") or {})
    old_html = dict(existing.get("html_inline_js_max_lines") or {})
    allowed_assets = list(existing.get("allowed_legacy_assets") or ["src/主入口/战区实景底图.jpg"])

    new_mjs: dict[str, int] = {}
    for fp in iter_active_files({".mjs"}):
        rel = fp.relative_to(ROOT).as_posix()
        lines = count_lines(fp.read_text(encoding="utf-8", errors="replace"))
        if lines > MJS_HARD_MAX_LINES:
            prev = old_mjs.get(rel)
            new_mjs[rel] = min(lines, int(prev)) if prev is not None else lines

    new_html: dict[str, int] = {}
    for fp in iter_active_files({".html"}):
        rel = fp.relative_to(ROOT).as_posix()
        inline_lines = count_html_inline_js_lines(fp.read_text(encoding="utf-8", errors="replace"))
        if inline_lines > HTML_INLINE_JS_MAX_LINES:
            prev = old_html.get(rel)
            new_html[rel] = min(inline_lines, int(prev)) if prev is not None else inline_lines

    payload = {
        "schema": "frontend-arch-v1-ratchet",
        "policy": {
            "mjs_soft_warn_lines": MJS_SOFT_WARN_LINES,
            "mjs_hard_max_lines": MJS_HARD_MAX_LINES,
            "html_inline_js_max_lines": HTML_INLINE_JS_MAX_LINES,
            "frozen_dirs": sorted(FROZEN_DIRS),
            "note": "存量超标文件只降不增；拆解至硬上限内后自动移出基线。",
        },
        "mjs_max_lines": dict(sorted(new_mjs.items(), key=lambda kv: (-kv[1], kv[0]))),
        "html_inline_js_max_lines": dict(sorted(new_html.items(), key=lambda kv: (-kv[1], kv[0]))),
        "allowed_legacy_assets": sorted(set(allowed_assets)),
    }
    BASELINE_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tighten-baseline", action="store_true", help="按当前实际行数收紧水位基线（只降不增）")
    parser.add_argument("--skip-syntax", action="store_true", help="跳过 node --check（仅用于内部调试）")
    parser.add_argument("--json", action="store_true", help="以 JSON 输出检查结果")
    args = parser.parse_args()

    if args.tighten_baseline:
        payload = tighten_baseline_file()
        if args.json:
            print(json.dumps(payload, ensure_ascii=False, indent=2))
        else:
            print(
                f"已收紧代码规范水位基线：mjs={len(payload['mjs_max_lines'])} 项，"
                f"html={len(payload['html_inline_js_max_lines'])} 项 -> {BASELINE_PATH.relative_to(ROOT).as_posix()}"
            )
        return 0

    errors: list[str] = []
    warnings: list[str] = []
    stats = check_frontend_code_standards(errors, warnings, skip_syntax=args.skip_syntax)

    if args.json:
        print(
            json.dumps(
                {
                    "ok": len(errors) == 0,
                    "errors": errors,
                    "warnings": warnings,
                    "stats": stats,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
    else:
        if errors:
            print("前端代码规范检查未通过：\n" + "\n".join(f"- {e}" for e in errors))
        else:
            print(
                f"前端代码规范检查通过：活跃 .mjs {stats['active_mjs_count']} 个、活跃 .html {stats['active_html_count']} 个，"
                f"零循环依赖、零 .mjs?v=、水位锁受控（{len(stats['mjs_over_1500'])} 个存量 .mjs / {len(stats['html_over_100'])} 个存量 HTML 待渐进拆解）。"
            )
            if warnings:
                print(f"软提醒（不阻断，共 {len(warnings)} 条）：")
                for w in warnings[:10]:
                    print(f"  * {w}")
                if len(warnings) > 10:
                    print(f"  * ... 其余 {len(warnings) - 10} 条略")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
