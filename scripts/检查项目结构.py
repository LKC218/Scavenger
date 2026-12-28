"""只读检查项目目录边界、文档链接及本地资料排除约定。"""

import importlib.util
import json
import re
import sys
from functools import cache
from pathlib import Path
from urllib.parse import unquote, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SKIP = {
    "local-data", "tmp", "temp", "private", "health-data", ".git",
    "node_modules", "dist", "coverage", ".vite", ".venv", "venv",
    "__pycache__", ".idea", "credentials.local.json", "secrets.local.json",
}
RAW_SUFFIXES = {".bundle", ".unity3d", ".gts", ".gtp", ".exe", ".dll"}
TEXT_SUFFIXES = {".md", ".json", ".py", ".js", ".mjs", ".css", ".html"}
PRIVATE_PATH = re.compile(r"\b[A-Za-z]:[\\/](?:SteamLibrary|Users)[\\/]", re.IGNORECASE)
REMOTE_HTML_DEP = re.compile(r"<(?:script|link)\b[^>]+(?:src|href)\s*=\s*['\"]https?://", re.IGNORECASE)
LINK = re.compile(r"\[[^\]\n]*\]\(([^)\n]+)\)")
UI_SPEC_ADOPTED_MODULES = ["src/界面规范", "src/主入口", "src/程序化地图", "src/程序化载具", "src/交互系统", "src/调试面板", "src/技术资料库", "src/武器资料库", "src/无线电音频库", "src/百科全书", "src/资料库", "src/音效索引", "src/程序化丧尸"]  # 正式全仓防漂移门禁
UI_SEMANTIC_VAR_DEF = re.compile(r"(--ui-(?:ch|state)-[a-z0-9-]+)\s*:")
NATIVE_SELECT_TAG = re.compile(r"<select\b", re.IGNORECASE)
CSS_COMMENT_RE = re.compile(r"/\*.*?\*/", re.DOTALL)
RAW_CUBIC_BEZIER_RE = re.compile(r"\bcubic-bezier\s*\(", re.IGNORECASE)
CONTAINER_SCALE_RE = re.compile(r"\btransform\s*:[^;{}]*\bscale(?:[XYZ]|3d)?\s*\(", re.IGNORECASE)
SILHOUETTE_LITERAL_FINGERPRINT = "M2.2 14.4 L4.2 11.8"
HEIGHT_AT_NULLISH_RE = re.compile(r"\bheightAt\s*(?:\?\.)?\s*\([^)\n]*\)\s*\?\?")
LINE_COMMENT_RE = re.compile(r"(?:^|[ \t])//[^\n]*", re.MULTILINE)


def formal_files(directory):
    """逐层跳过本地数据和缓存，避免扫描游戏与第三方工具。"""
    for path in sorted(directory.iterdir()):
        if path.name in SKIP:
            continue
        if path.name.startswith(".env") and not path.name.endswith(".example"):
            continue
        if path.relative_to(ROOT).as_posix() == ".vscode/settings.json":
            continue
        if path.is_symlink():
            yield path
        elif path.is_dir():
            yield from formal_files(path)
        elif path.is_file():
            yield path


def read_play_entry_bundle_text():
    """读取 9km 主试玩入口 HTML 及其拆解后的 src/程序化地图/实战/*.mjs 模块源码合并视图。"""
    parts = []
    play_html = ROOT / "src/程序化地图/预览入口.html"
    if play_html.is_file():
        parts.append(play_html.read_text(encoding="utf-8"))
    play_dir = ROOT / "src/程序化地图/实战"
    if play_dir.is_dir():
        for mjs in sorted(play_dir.glob("*.mjs")):
            if mjs.is_file():
                parts.append(mjs.read_text(encoding="utf-8"))
    return "\n".join(parts)


def check_preview_categories(preview_root, errors):
    """校验 docs/界面预览/ 下分类目录的命名、README 与总索引登记。"""
    if not preview_root.is_dir():
        return
    index_path = preview_root / "README.md"
    index_text = index_path.read_text(encoding="utf-8") if index_path.is_file() else ""
    for sub in sorted(preview_root.iterdir()):
        if not sub.is_dir() or sub.name in SKIP:
            continue
        if " " in sub.name:
            errors.append(f"界面预览分类目录不得包含空格：{sub.relative_to(ROOT).as_posix()}")
        sub_readme = sub / "README.md"
        if not sub_readme.is_file():
            errors.append(f"界面预览分类目录缺少 README.md：{sub.relative_to(ROOT).as_posix()}")
        elif index_text and f"{sub.name}/README.md" not in index_text:
            errors.append(f"docs/界面预览/README.md 缺少分类目录登记：{sub.name}")


def check_preview_html(path, relative, text, preview_root, errors):
    """校验 docs/ 下 HTML 预览必须归类存放、在 README 登记且离线自包含。"""
    if " " in path.name:
        errors.append(f"界面预览 HTML 文件名不得包含空格：{relative}")
    in_category = path.is_relative_to(preview_root) and len(path.relative_to(preview_root).parts) >= 2
    if not in_category:
        errors.append(f"docs 下的 HTML 预览须放入 docs/界面预览/<分类目录>/：{relative}")
    else:
        category = preview_root / path.relative_to(preview_root).parts[0]
        readme = category / "README.md"
        if readme.is_file() and path.name not in readme.read_text(encoding="utf-8"):
            errors.append(f"界面预览分类 README.md 缺少该预览功能登记：{relative}")
    if 'lang="zh-CN"' not in text and "lang='zh-CN'" not in text:
        errors.append(f"界面预览 HTML 须声明 zh-CN：{relative}")
    if REMOTE_HTML_DEP.search(text):
        errors.append(f"界面预览 HTML 不得引用远程脚本或样式表：{relative}")


def check_ui_copy(errors, nav_text):
    """核对文案规范和高风险误用。只检查当前界面，不扫描归档、注释或资源键。"""
    required = {
        "docs/全局UI文案规范.md": ("出击编队", "在场编制", "快捷编组", "浏览器全屏", "累计击杀"),
        "docs/全局UI-UX规范.md": ("全局UI文案规范.md",),
        "src/界面规范/index.html": ('id="ui-copy"', "全局UI文案规范.md"),
        "src/界面规范/规范页.mjs": ("COMMAND_KEYS",),
        "src/交互系统/操作指南.mjs": ("COMMAND_KEYS", "renderCommandGuide"),
        "src/程序化地图/实战/暂停与系统设置.mjs": ("renderCommandGuide(", "d.killsRecorded"),
        "src/技术资料库/应用.mjs": ("RENDER_STYLE_BASELINE.verticalHeight",),
        "scripts/界面规范/验证全局UI文案.mjs": ("resolveRosterKey", "recordZombieKills", "createCommandPalette"),
    }
    for rel, markers in required.items():
        path = ROOT / rel
        if not path.is_file():
            errors.append(f"全局 UI 文案缺少文件 {rel}")
            continue
        source = path.read_text(encoding="utf-8-sig")
        for marker in markers:
            if marker not in source:
                errors.append(f"{rel} 缺少文案规范或行为入口 {marker}")
    for name in ("全局UI文案规范.md", "操作指南.mjs", "验证全局UI文案.mjs"):
        if name not in nav_text:
            errors.append(f"docs/apps-code-map.md 缺少 {name}")

    # 只拦截有明确替代口径的旧词。区分玩家标签与研发代码中的协议和渲染标识。
    checks = {
        "src/主入口/*": r"至少保留 1 辆主战单位|作战编队|出击队列|129 车|全屏 · lg|主菜单作战指挥刃",
        "src/界面规范/系统设置面板.mjs": r"界面与界面|全屏 540p|界面尺码|HUD 材质|Tier [12] ·|SCAV-24|P31 磷光|原生 CSS",
        "src/界面规范/控件/*.mjs": r"紧凑 680p|均油 |均血 |\} pt</span>|>Bingo |菱盘直出|更多原始参数与基底|↑ 回锁",
        "src/程序化地图/预览入口.html": r"680p|方案 B 战区|发牌侧栏|理财投送|单车全展|返桌|editor\)=",
        "src/程序化地图/实战/*.mjs": r"增援增援|单拍即退|池空待赏|沉没运费|右键返桌|收牌撤编|低油红线告警|净流速",
        "src/百科全书/*": r"本仓 3D|真实实拍|术语全览词典|动态装备横评台",
        "src/技术资料库/*": r"680p|Code SSOT V2\.2",
        "src/工作项看板/应用.mjs": r"680p|Code SSOT V2\.2",
        "scripts/工作项看板/数据库.py": r"stylized-680p-v1|129 车 680p|Code SSOT V2\.2",
        "src/程序化载具/混编演训场.html": r"680p",
    }
    for glob, pattern in checks.items():
        rule = re.compile(pattern)
        for path in sorted(ROOT.glob(glob)):
            if path.suffix not in {".mjs", ".html", ".py"}:
                continue
            source = path.read_text(encoding="utf-8-sig")
            source = re.sub(r"<!--.*?-->|/\*.*?\*/", lambda m: "\n" * m[0].count("\n"), source, flags=re.S)
            for number, line in enumerate(source.splitlines(), 1):
                if line.lstrip().startswith(("//", "import ")):
                    continue
                hit = rule.search(line)
                if hit:
                    errors.append(f"{path.relative_to(ROOT)}:{number} 请按全局 UI 文案规范替换「{hit[0]}」")


def check_field_terminal(errors, doc_text):
    """校验制图终端令牌、活体演示、共享原语与机场大厅。"""
    ui = ROOT / "src/界面规范"

    def read(name):
        path = ui / name
        if path.is_file():
            return path.read_text(encoding="utf-8")
        errors.append(f"V3.0 制图终端缺少文件 {name}")
        return ""

    tokens = read("令牌.css")
    manual = read("制图终端/手册.mjs")
    demo = read("index.html") + read("规范页.mjs") + manual
    sheet_css = read("制图终端/工作台.css")
    sheet_js = read("制图终端/工作台.mjs")
    for marker, source in (("ui-sheet-index", sheet_css), ("ui-sheet-filter", sheet_css),
                           ("setSheetFilter", read("控件/基础控件与偏好.mjs"))):
        if any(marker not in text for text in (source, demo + sheet_js, doc_text)):
            errors.append(f"工作台缺少三向同步 {marker}")
    for path in (
        "../技术资料库/index.html",
        "../武器资料库/index.html",
        "../无线电音频库/index.html",
        "../资料库/index.html",
        "../音效索引/索引验证.html",
        "../音效索引/空战音效对比试听.html",
        "../音效索引/旋翼运输音效对比试听.html",
        "../交互系统/DualSense试验台.html",
        "../程序化丧尸/index.html",
        "../程序化载具/混编演训场.html",
        "../程序化地图/空运投送试验台.html",
        "../界面规范/index.html",
    ):
        page = read(path)
        for marker in ("data-sheet=", "ui-sheet-index", "/ui/制图终端/工作台.css", "/ui/制图终端/工作台.mjs"):
            if marker not in page:
                errors.append(f"{path} 缺少工作台入口 {marker}")
    for path in ("../资料库/app.mjs", "../音效索引/页面.mjs"):
        script = read(path)
        if NATIVE_SELECT_TAG.search(script) or "setSheetFilter" not in script:
            errors.append(f"{path} 应使用共享工作台筛选器")
    combat = read("../程序化地图/预览入口.html")
    if "ui-topbar-fillet" in demo + combat:
        errors.append("顶栏不可恢复旧反圆角贴片")

    # 兼容调用留在业务侧。暂停左右栏仍由实战挂载，规范台只演示可独立复用的面板。
    components = read("组件.css")
    for marker in ("ui-pause-blade", "ui-pause-sitrep-blade"):
        if any(marker not in source for source in (components, combat, doc_text)):
            errors.append(f"实战暂停宿主缺少样式、挂载或规范登记 {marker}")
        if marker in demo:
            errors.append(f"规范台不可单独展示暂停宿主 {marker}，请通过 /play 验证完整转盘")
    retired = ('data-page="debug"', "v22-sfx-toggle", "data-sfx", "playUiSfx", "sfxEnabled",
               "ui-sweep-list", "ui-sweep-row", "--ui-select-sweep", "ui-pause-grid", "ui-cmd-blade",
               "v22-menu-blade-card", "ui-deploy-admin-bar", "ui-deploy-cargo-", "ui-portrait-cargo-",
               "ui-portrait-airdrop", "ui-portrait-add-btn", "v22-deploy-inspect-deal")
    for name, source in (("规范台", demo + read("规范页.css")), ("共享样式", components + tokens),
                         ("全局规范", doc_text)):
        for marker in retired:
            if marker in source:
                errors.append(f"{name}不可恢复已弃用的 UI 示例或复用入口 {marker}")

    for suffix in ("signal", "ink", "paper", "graphite", "registration", "dot-grid",
                   "cut-end", "ease-glide", "ease-shutter", "ease-blade", "ease-lift", "ease-orbit"):
        key = "--ui-" + suffix
        if (key + ":" not in tokens or key not in doc_text
                or (key not in manual and f"'{suffix}'" not in manual)):
            errors.append(f"制图令牌须同步令牌.css、手册与总规范 {key}")
    for module, marker in (
        ("入口.mjs", "installFieldTerminal"), ("kinetics.mjs", "createFieldNeedles"),
        ("转场.mjs", "playFieldGate"), ("光圈.mjs", "playFieldIris"), ("手册.mjs", "mountFieldManual"),
        ("适配.mjs", "dialDay"), ("入口.mjs", "ui-field-trigger"),
        ("罗盘.mjs", "installFieldCompass"), ("表盘.css", ".ui-field-compass"),
        ("触感.mjs", "installFieldTactile"),
        ("适配.mjs", "watchFieldMotion"),
        ("载具标注.mjs", "createVehicleMark"), ("载具标注.mjs", "planVehicleMark"),
        ("载具标注.mjs", "placeVehicleMark"), ("载具标注.mjs", "updateVehicleMark"),
        ("载具标注.mjs", "drawVehicleMark"), ("载具标注.mjs", "placeStackedMark"),
    ):
        if any(marker not in src for src in (read("制图终端/" + module), demo, doc_text)):
            errors.append(f"制图终端未三向同步 {marker}")
    if ("载具标注.css" not in read("场内视觉.css") or ".vehicle-mark" not in read("制图终端/载具标注.css")
            or "vehicle-mark-demo" not in read("index.html") or "载具标注.css" not in doc_text):
        errors.append("载具标注缺少场内样式、规范台示例或全局规范登记")
    for css, marker in (("表盘.css", "ui-field-terminal"), ("门幕.css", "ui-field-wipe")):
        if ("/ui/制图终端/" + css not in demo or marker not in doc_text
                or marker not in read("制图终端/" + ("表盘.mjs" if css == "表盘.css" else "转场.mjs"))):
            errors.append(f"制图终端缺少模态或转场引用 {marker}")
    if "dialDay" not in read("控件/基础控件与偏好.mjs") or "V3.0" not in demo or "V3.0" not in doc_text:
        errors.append("V3.0 规范版本或转盘偏好未同步")
    for name in ("anybody.woff2", "martian-mono.woff2", "field-sc.woff2",
                 "anybody-LICENSE.txt", "martian-mono-LICENSE.txt", "noto-sans-sc-LICENSE.txt"):
        if not (ROOT / "public/assets/ui/field-terminal" / name).is_file():
            errors.append(f"制图终端缺少字体或许可 {name}")
    if "Copyright (c) 2026 YHMX" not in read("制图终端/LICENSE.md"):
        errors.append("制图终端缺少 YHMX 许可")
    home = read("../主入口/index.html")
    entry = read("../主入口/主入口.mjs")
    wordmark = read("大厅字标.mjs")
    if any("createLobbyWordmark" not in source for source in (wordmark, read("../主入口/机场大厅.mjs"), demo, doc_text)):
        errors.append("SCAVENGER 主字标须同步到共享矢量源、机场大厅、规范台与全局 UI 规范")
    letters = re.findall(r'<g\b[^>]*\bdata-letter="([A-Z])"', wordmark)
    if "".join(letters) != "SCAVENGER" or 'aria-label="SCAVENGER"' not in home:
        errors.append("作战大厅字标的字母顺序或标题朗读名称不完整")
    for marker in ("机场大厅.css", 'id="air-scene"', 'id="air-map"', 'id="air-sites"', 'id="lobby-shutter-overlay"'):
        if marker not in home:
            errors.append(f"机场大厅缺少 {marker}")
    sites = read("制图终端/适配.mjs")
    expected = ["airbase_hub", "lakeside_skyline"]
    if (re.findall(r'data-landmark="([^"]+)"', home) != expected
            or re.findall(r"slug:\s*'([^']+)'", sites) != expected or "createAirHome" not in entry):
        errors.append("机场大厅和制图终端须按空军基地、湖岸的顺序挂载两站")
    if ("field-landmarks" not in demo or "AIRBASE_SITES" not in manual
            or "AIRBASE_SITES" not in read("制图终端/战术视窗.mjs") or "AIRBASE_SITES" not in doc_text):
        errors.append("机场地标须同步到战术视窗、规范台和全局 UI 规范")
    for marker in ("主菜单光学背景", "shell-optical-backdrop", "getLobbyOpticsState", "<video", ".mp4"):
        if marker in home + entry + read("../主入口/机场大厅.mjs"):
            errors.append(f"正式大厅不得重新加载旧视频与光学背景 {marker}")
    if (ROOT / "src/主入口/大厅地貌引擎.mjs").exists():
        errors.append("严禁保留旧版外来 YHMX 3D 地貌代码 src/主入口/大厅地貌引擎.mjs")
    for name, markers in (("机场大厅", ("applyStylized540pCanvas", "createDiorama", "composition", "buildAirbase")),
                          ("大厅展件引擎", ("applyStylized540pCanvas", "createDiorama", "composition")),
                          ("机场沙盘", ("SCVMapRangeClient", "机场地形采样.mjs", "LANDMARK_PRESETS")),
                          ("机场地形采样", ("decodeSCVHHeightfield", "decodeSCVBBuildingInstances"))):
        text = read(f"../主入口/{name}.mjs")
        for marker in markers:
            if marker not in text:
                errors.append(f"{name} 缺少 {marker}")
    for mod in ("结构构件库.mjs", "建筑总成与现场白模.mjs", "制图材质与地形.mjs", "场景-空军基地.mjs", "场景-城区湖岸.mjs"):
        if not (ROOT / "src/主入口/地标建模" / mod).is_file():
            errors.append(f"大厅原创地标建模缺少模块 src/主入口/地标建模/{mod}")


def check_brand_assets(icons_text, doc_text, errors):
    """独立首帧、标签图标与文档横幅在模块加载前可见，须逐一核对静态轮廓。"""
    brand = "scavenger-vulture-v2"
    layer = re.search(r"BRAND_LOGO_LAYERS\s*=\s*Object\.freeze\(\{\s*vulture:\s*'([^']+)'", icons_text)
    if not layer or f"id: '{brand}'" not in icons_text or brand not in doc_text:
        errors.append("正式品牌元数据、秃鹫路径或 UI 规范登记缺失")
        return
    glyph = layer.group(1)
    for rel in ("src/界面规范/favicon.svg", "src/资料库/favicon.svg",
                "src/程序化地图/预览入口.html", "docs/assets/readme/banner-scavenger.svg"):
        file = ROOT / rel
        text = file.read_text(encoding="utf-8") if file.is_file() else ""
        if rel.endswith(".html"):
            curtain = re.search(r'<section\s+id="scv-boot-curtain".*?</section>', text, re.S)
            text = curtain.group() if curtain else ""
        if not rel.endswith("favicon.svg"):
            logo = re.search(rf'<svg\b[^>]*data-brand-logo="{brand}"[^>]*>.*?</svg>', text, re.S)
            text = logo.group() if logo else ""
            if 'viewBox="0 0 120 120"' not in text:
                errors.append(f"{rel} 缺少正式秃鹫图标或画幅错误")
        if re.findall(r'<path\b[^>]*\sd="([^"]+)"', text) != [glyph] or 'fill-rule="evenodd"' not in text:
            errors.append(f"{rel} 的品牌轮廓与 BRAND_LOGO_LAYERS.vulture 不同源")
    css = (ROOT / "src/界面规范/组件.css").read_text(encoding="utf-8")
    if not re.search(r'\.ui-portrait-face-back::before\s*\{[^}]*url\("/ui/favicon.svg"\)', css):
        errors.append("部署卡背应复用正式品牌图标 /ui/favicon.svg")


def check_ui_spec_sync(errors, nav_text):
    """校验全局 UI/UX 共享设计源、文档注册表与已接入模块的同源一致性。"""
    doc_path = ROOT / "docs/全局UI-UX规范.md"
    readme_path = ROOT / "docs/README.md"
    tokens_path = ROOT / "src/界面规范/令牌.css"
    icons_path = ROOT / "src/界面规范/图标与标绘.mjs"
    spec_html = ROOT / "src/界面规范/index.html"
    spec_css = ROOT / "src/界面规范/规范页.css"
    spec_js = ROOT / "src/界面规范/规范页.mjs"
    ctrl_js = ROOT / "src/界面规范/交互控件.mjs"

    if doc_path.is_file():
        if "全局UI-UX规范.md" not in nav_text:
            errors.append("docs/apps-code-map.md 缺少全局 UI/UX 规范文档登记：全局UI-UX规范.md")
        if readme_path.is_file() and "全局UI-UX规范.md" not in readme_path.read_text(encoding="utf-8"):
            errors.append("docs/README.md 缺少全局 UI/UX 规范文档入口：全局UI-UX规范.md")

    doc_text = doc_path.read_text(encoding="utf-8") if doc_path.is_file() else ""
    check_field_terminal(errors, doc_text)
    if tokens_path.is_file():
        tokens_text = tokens_path.read_text(encoding="utf-8")
        semantic_vars = sorted(set(UI_SEMANTIC_VAR_DEF.findall(tokens_text)))
        if not semantic_vars:
            errors.append("src/界面规范/令牌.css 未定义核心语义色令牌（--ui-ch-* / --ui-state-*）")
        for var_name in semantic_vars:
            if doc_text and var_name not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少语义令牌登记：{var_name}")

    if icons_path.is_file():
        icons_text = icons_path.read_text(encoding="utf-8")
        if "evenodd" not in icons_text:
            errors.append("src/界面规范/图标与标绘.mjs 必须使用 fill-rule='evenodd' 负空间剪影")
        block = re.search(r"VEHICLE_SILHOUETTES\s*=\s*Object\.freeze\(\{(.*?)\}\)", icons_text, flags=re.DOTALL)
        keys = re.findall(r"^\s*([a-z0-9_]+)\s*:", block.group(1), flags=re.MULTILINE) if block else []
        for req_key in ("tank", "supply", "heli", "plane", "mbt", "ifv", "recon", "arty", "aa", "atgm", "attack_heli", "trans_heli", "cas", "fighter", "uav", "special_bot"):
            if req_key not in keys:
                errors.append(f"src/界面规范/图标与标绘.mjs 缺少必备军事剪影键：{req_key}")
        for key in keys:
            if doc_text and key not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少军事剪影键登记：{key}")
        for haz_key in ("biohazard", "radiation", "gasmask", "horde"):
            if haz_key not in icons_text:
                errors.append(f"src/界面规范/图标与标绘.mjs 缺少情景警示图标键：{haz_key}")
            elif doc_text and haz_key not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少情景警示图标键登记：{haz_key}")
        wep_block = re.search(r"WEAPON_ICONS\s*=\s*Object\.freeze\(\{(.*?)\n\}\);", icons_text, flags=re.DOTALL)
        wep_keys = re.findall(r"^\s*([a-z0-9_]+)\s*:\s*Object\.freeze", wep_block.group(1), flags=re.MULTILINE) if wep_block else []
        for wep_key in ("cannon", "rocket", "missile", "bomb"):
            if wep_key not in wep_keys:
                errors.append(f"src/界面规范/图标与标绘.mjs 缺少固定 4 大通用武器剪影键：{wep_key}")
            elif doc_text and wep_key not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少通用武器剪影键登记：{wep_key}")
        for brand_api in (
            "BRAND_IDENTITY",
            "BRAND_LOGO_LAYERS",
            "createBrandLogoSvg",
            "createBrandLockup",
            "buildBrandFaviconSvgString",
            "drawBrandLogoCanvas",
        ):
            if brand_api not in icons_text:
                errors.append(f"src/界面规范/图标与标绘.mjs 缺少品牌标识程序化导出：{brand_api}")
            elif doc_text and brand_api not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少品牌标识导出登记：{brand_api}")
        check_brand_assets(icons_text, doc_text, errors)
        for wep_api in ("resolveWeaponIconKind", "createWeaponIconSvg"):
            if wep_api not in icons_text:
                errors.append(f"src/界面规范/图标与标绘.mjs 缺少通用武器图标工厂导出：{wep_api}")
            elif doc_text and wep_api not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少通用武器图标函数登记：{wep_api}")
        hud_block = re.search(r"HUD_ICONS\s*=\s*Object\.freeze\(\{(.*?)\}\)", icons_text, flags=re.DOTALL)
        hud_keys = re.findall(r"^\s*([A-Za-z0-9_]+)\s*:", hud_block.group(1), flags=re.MULTILINE) if hud_block else []
        for req_hud in ("flare", "altitude", "evacuate", "sprint", "autofire", "follow", "wheel", "stop", "focus", "eye", "airdrop"):
            if req_hud not in hud_keys:
                errors.append(f"src/界面规范/图标与标绘.mjs 缺少命令面板升级功能图标键：{req_hud}")
            elif doc_text and req_hud not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少命令面板功能图标键登记：{req_hud}")

    if spec_html.is_file():
        html_text = spec_html.read_text(encoding="utf-8")
        for ref in ("/ui/令牌.css", "/ui/组件.css", "/ui/场内视觉.css"):
            if ref not in html_text:
                errors.append(f"活体规范页缺少共享样式同源引用 {ref}：src/界面规范/index.html")
        if "640px" in html_text or "ui-pod--chamfer" in html_text:
            errors.append("活体规范页禁止保留已淘汰的 640px 基线或 ui-pod--chamfer 死类名：src/界面规范/index.html")
    if spec_js.is_file():
        js_text = spec_js.read_text(encoding="utf-8")
        if "图标与标绘.mjs" not in js_text:
            errors.append("活体规范页脚本必须同源导入 图标与标绘.mjs：src/界面规范/规范页.mjs")
        if "交互控件.mjs" not in js_text:
            errors.append("活体规范页脚本必须同源导入 交互控件.mjs：src/界面规范/规范页.mjs")
        # 核心源新增的实战基元、视距标绘原语与偏好键必须在 /ui-spec 与总规范文档同步呈现
        spec_combined = (spec_html.read_text(encoding="utf-8") if spec_html.is_file() else "") + "\n" + js_text
        recon_ctrl = ROOT / "src/界面规范/控件/输入模式与焦点导航.mjs"
        recon_source = recon_ctrl.read_text(encoding="utf-8") if recon_ctrl.is_file() else ""
        for state, mode in (("recon", "recon_point"), ("reconSweep", "recon_sweep"),
                            ("sideHold", "side_hold"), ("sidePoint", "side_point")):
            if not all(mode in text for text in (recon_source, js_text, doc_text)) or f'data-ctx-state="{state}"' not in spec_combined:
                errors.append(f"手柄空中任务操作 {mode} 需同步交互控件、活体规范台和全局 UI/UX 规范")
        for state, mode in (("bombLine", "drag_line"), ("bombPlan", "multi_point")):
            if (f'data-ctx-state="{state}"' not in spec_combined
                    or not all("airAction" in text and mode in text for text in (recon_source, spec_combined, doc_text))):
                errors.append(f"手柄航弹操作 {mode} 需同步交互控件、活体规范台和全局 UI/UX 规范")
        ctrl_text = ctrl_js.read_text(encoding="utf-8") if ctrl_js.is_file() else ""
        for comp_cls in ("ui-brand-lockup", "ui-banner-card", "ui-veh-sprite", "ui-veh-sprite-stage", "ui-rating-pips", "ui-cmd-shell-paged", "ui-cmd-viewport", "ui-cmd-pager", "ui-cmd-pager-indicator", "ui-cmd-wep-grid", "ui-cmd-wep-card", "ui-cmd-util-bar", "ui-cmd-util-btn", "ui-cmd-diamond-hub", "ui-gp-context-bar", "ui-card-cg-badge", "ui-card-min-tick", "is-gp-live-focal", "ui-wheel-svg", "ui-back-home", "ui-vd-card", "ui-vd-card--dossier", "ui-vd-hover", "ui-topbar-tri", "ui-topbar-notch", "ui-topbar-rail", "ui-topbar-ops", "ui-topbar-center", "ui-topbar-ring", "ui-zone-chip", "ui-topbar-sys", "ui-topbar-drawer", "ui-topbar-sat", "ui-topbar-arc-handle", "ui-fps-whisper", "ui-hud-toast", "ui-scroll", "ui-deploy-trigger", "ui-deploy-tray", "ui-deploy-cat-pill", "ui-deploy-section-bar", "ui-portrait-card", "ui-portrait-info-btn", "ui-deploy-inspect-pane", "ui-deploy-pick-banner", "ui-deploy-qty-seg", "ui-deploy-recall-veil", "ui-card-recall-btn", "ui-card-inbound-badge", "ui-pause-drawer", "ui-ctrl-grid", "ui-dev-modal", "ui-settings-shell", "ui-flip-strip", "ui-flip-ink", "is-flip-enhanced", "ui-slot-roll", "ui-slot-roll-track", "ui-reticle-brackets", "ui-spotlight", "ui-motion-card", "ui-motion-drawer", "ui-motion-modal"):
            if comp_cls not in spec_combined:
                errors.append(f"活体规范台缺少现行实战基元演示（防滞后门禁）：{comp_cls}")
            if doc_text and comp_cls not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少现行实战基元登记：{comp_cls}")
        for brand_ref in ("BRAND_IDENTITY", "BRAND_LOGO_LAYERS", "scavenger-vulture-v2", "createBrandLogoSvg",
                          "createBrandLockup", "buildBrandFaviconSvgString", "drawBrandLogoCanvas"):
            if brand_ref not in spec_combined:
                errors.append(f"活体规范台缺少品牌标识程序化体系同步引用（防滞后门禁）：{brand_ref}")
        for ctrl_api in ("syncCmdPagerIndicator", "runCmdPageTransition", "animatePanelHeight", "resolveCardWeightProfile", "createHeavyCardAnimator", "runDeployCardsFlipEntrance", "runDeployInspectPaneMotion", "renderTacticalWheel", "resolveWheelSectorFromVector", "clampWheelVisualCenter", "renderVehicleDetailCard", "renderVehicleHoverCard", "attachDeckHoverCardController", "createInputModeController", "applyInputKeycaps", "createFocusNavigator", "resolveGamepadContextHints", "renderGamepadContextBar", "UI_MOTION_SPEC", "UI_GLASS_LABELS", "createUiMotionController", "createUiGlassController", "toggleOverlayMotion", "enhanceSegmentedFlip", "attachFlipIndicator", "attachPointerSpotlight", "animateNumberDelta", "scrambleText", "ensurePortraitAtlasLoaded", "getPosterAtlasState", "createVehiclePortraitEl"):
            if ctrl_api not in ctrl_text:
                errors.append(f"src/界面规范/交互控件.mjs 缺少交互/动效工具导出：{ctrl_api}")
            if ctrl_api not in js_text:
                errors.append(f"活体规范台脚本缺少交互/动效工具调用（防滞后门禁）：{ctrl_api}")
            if doc_text and ctrl_api not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少交互/动效工具登记：{ctrl_api}")
        for gp_ref in ("GAMEPAD_GLYPHS", "resolveGamepadGlyphKey", "createGamepadGlyphSvg", "buildGamepadGlyphMarkup", "resolveInputPromptLabel"):
            if gp_ref not in spec_combined:
                errors.append(f"活体规范台缺少双套手柄矢量键标同步引用（防滞后门禁）：{gp_ref}")
            if doc_text and gp_ref not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少手柄键标导出登记：{gp_ref}")
        for wep_ref in ("WEAPON_ICONS", "createWeaponIconSvg", "resolveWeaponIconKind"):
            if wep_ref not in spec_combined:
                errors.append(f"活体规范台缺少 4 大通用武器图标同步引用（防滞后门禁）：{wep_ref}")
        for prim_fn in ("resolveZoomIconTier", "clusterScreenUnits", "drawZoomTierUnitIcon", "drawGroundOrbitZone", "drawAirTurnArc"):
            if prim_fn not in js_text:
                errors.append(f"活体规范台脚本缺少 V2.2 标绘原语同源演练（防滞后门禁）：{prim_fn}")
            if doc_text and prim_fn not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少 V2.2 标绘原语登记：{prim_fn}")
        for pref_key in ("motionLevel", "hudGlassMode", "vehicleAudioEnabled", "dofMode", "minimapThemeMode", "inputPromptMode", "psConfirmSwap", "dualsenseTriggerIntensity", "dualsenseHapticIntensity", "dualsenseGyroEnabled", "dualsenseSpeakerEnabled"):
            if pref_key not in spec_combined:
                errors.append(f"活体规范台缺少偏好键演示（防滞后门禁）：{pref_key}")
            if doc_text and pref_key not in doc_text:
                errors.append(f"docs/全局UI-UX规范.md 缺少偏好键登记：{pref_key}")
    for p in (spec_html, spec_css, spec_js, ctrl_js):
        if not p.is_file():
            continue
        rel = p.relative_to(ROOT).as_posix()
        txt = p.read_text(encoding="utf-8")
        if UI_SEMANTIC_VAR_DEF.search(txt):
            errors.append(f"活体规范页禁止私自重定义核心语义色令牌：{rel}")
        if SILHOUETTE_LITERAL_FINGERPRINT in txt:
            errors.append(f"活体规范页禁止内联硬编码载具剪影路径：{rel}")

    for mod_rel in UI_SPEC_ADOPTED_MODULES:
        mod_dir = ROOT / mod_rel
        if not mod_dir.is_dir():
            errors.append(f"已接入 UI 规范白名单目录不存在：{mod_rel}")
            continue
        mod_html = mod_dir / "index.html"
        if mod_html.is_file() and "/ui/令牌.css" not in mod_html.read_text(encoding="utf-8"):
            errors.append(f"已接入模块 index.html 必须同源引入 /ui/令牌.css：{mod_rel}/index.html")
        for req_mod, req_files in (
            ("src/主入口", [ROOT / "src/主入口/index.html", ROOT / "src/主入口/主入口.mjs"]),
            ("src/程序化地图", [ROOT / "src/程序化地图/预览入口.html", *sorted((ROOT / "src/程序化地图/实战").glob("*.mjs"))]),
        ):
            if mod_rel == req_mod and all(p.is_file() for p in req_files):
                req_txt = "\n".join(p.read_text(encoding="utf-8") for p in req_files)
                req_rel = req_files[0].relative_to(ROOT).as_posix()
                for ui_ref in ("/ui/令牌.css", "/ui/组件.css", "/ui/场内视觉.css", "/ui/交互控件.mjs", "/ui/图标与标绘.mjs"):
                    if ui_ref not in req_txt:
                        errors.append(f"正式运行入口缺少 UI 规范同源引用 {ui_ref}：{req_rel}")
        for f in sorted(mod_dir.rglob("*")):
            if not f.is_file() or f.name in SKIP:
                continue
            f_rel = f.relative_to(ROOT).as_posix()
            if f.suffix.lower() == ".html":
                if NATIVE_SELECT_TAG.search(f.read_text(encoding="utf-8")):
                    errors.append(f"已接入模块禁止裸用浏览器原生 <select>（须用 .ui-select）：{f_rel}")
            if f.suffix.lower() == ".css" and f.name != "令牌.css":
                css_raw = f.read_text(encoding="utf-8")
                if UI_SEMANTIC_VAR_DEF.search(css_raw):
                    errors.append(f"已接入模块非共享令牌样式表禁止重定义通道/状态令牌：{f_rel}")
                if f.name != "组件.css":
                    css_clean = CSS_COMMENT_RE.sub("", css_raw)
                    if RAW_CUBIC_BEZIER_RE.search(css_clean):
                        errors.append(f"已接入模块禁止散装 cubic-bezier(...) 缓动硬编码（须复用 /ui/令牌.css 动效令牌）：{f_rel}")
                    if CONTAINER_SCALE_RE.search(css_clean):
                        errors.append(f"已接入模块禁止容器 transform: scale(...) 缩放写法（严守原生物理尺码与零缩放规范）：{f_rel}")
            if f.suffix.lower() in {".mjs", ".js"} and f.name != "图标与标绘.mjs":
                f_txt = f.read_text(encoding="utf-8")
                if "UNIT_SYMBOLS" in f_txt or SILHOUETTE_LITERAL_FINGERPRINT in f_txt:
                    errors.append(f"已接入模块禁止私自声明 UNIT_SYMBOLS 或硬编码载具剪影路径：{f_rel}")


@cache
def frontend_checker():
    path = ROOT / "scripts/检查代码规范.py"
    spec = importlib.util.spec_from_file_location("scv_code_standards", path)
    if not path.is_file() or not spec or not spec.loader:
        raise RuntimeError("无法加载 scripts/检查代码规范.py")
    checker = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(checker)
    return checker


def check_current_guidance(errors):
    """限定到新任务的入口和模板。旧批准件、截图说明和历史文件名保留原值。"""
    for name in ("AGENTS.md", "README.md", "docs/README.md", "docs/项目结构与开发约定.md",
                 "docs/大地图肃清-正式策划书.md", "docs/大地图肃清-开发目标与人工验收.md"):
        path = ROOT / name
        intro = path.read_text(encoding="utf-8") if path.is_file() else ""
        if "127.0.0.1:8800/play" not in intro:
            errors.append(f"主线指引缺少正式实战入口 127.0.0.1:8800/play：{name}")
        if re.search(r"正式游戏主题和玩法仍待确认|后续所有目标.{0,10}在战术演训原型", intro):
            errors.append(f"主线指引仍沿用旧原型开发要求：{name}")

    # 仅核对用于新建、执行、提测和入库的现行文本，排除链接中的历史文件名。
    for name in (
        ".agents/skills/workboard-item-create/SKILL.md",
        ".agents/skills/workboard-item-create/references/工作项编写规范与模板.md",
        ".agents/skills/workboard-item-exec/SKILL.md",
        ".agents/skills/workboard-item-exec/references/状态流转与协作规程.md",
        "docs/开发者测试面板规范.md", "docs/研发协作/多Agent协同工作流规程-V2.md",
        "docs/技术资料库/规范与模板.md", "docs/技术资料库/README.md",
        "src/工作项看板/应用.mjs", "scripts/工作项看板/数据库.py",
    ):
        path = ROOT / name
        if not path.is_file():
            errors.append(f"缺少协作入口：{name}")
            continue
        current = re.sub(r"\]\([^)\n]*\)", "]", path.read_text(encoding="utf-8"))
        if re.search(r"(?<!\d)680p(?![a-zA-Z0-9])|Code SSOT V2\.[23](?!\d)", current):
            errors.append(f"新任务模板或规范引用了旧的画幅或界面版本：{name}")


def check_render_table(errors, doc_text):
    """从冻结参数表逐行读取标准值，忽略排版和括号内的说明。"""
    expected = {"固定垂直渲染高度": "540", "16:9标准输出": "960×540", "21:9标准输出": "1280×540"}
    rows = {}
    for line in doc_text.splitlines():
        if not line.lstrip().startswith("|"):
            continue
        cells = re.sub(r"[\s`*]", "", line).split("|")
        if len(cells) >= 3 and cells[1] in expected:
            value = re.split(r"[（(]", cells[2], maxsplit=1)[0]
            rows.setdefault(cells[1], []).append(value)
    for key, value in expected.items():
        if rows.get(key) != [value]:
            errors.append(f"渲染规范表中 {key} 应只登记一次且为 {value}，实际为 {rows.get(key, [])}")


def check_render_baseline_sync(errors, nav_text):
    """校验唯一 540p + 复古微缩 Stylized 渲染基线文档、代码配置源与主试玩入口的强制同步性。"""
    spec_doc = ROOT / "docs/渲染风格与分辨率基线规范.md"
    src_cfg = ROOT / "src/程序化地图/渲染基线.mjs"
    play_html = ROOT / "src/程序化地图/预览入口.html"
    agents_doc = ROOT / "AGENTS.md"

    for p in (spec_doc, src_cfg, play_html):
        if not p.is_file():
            errors.append(f"缺少渲染基线核心文件：{p.relative_to(ROOT).as_posix()}")
            return

    doc_text = spec_doc.read_text(encoding="utf-8")
    cfg_text = src_cfg.read_text(encoding="utf-8")
    check_render_table(errors, doc_text)
    # 与文档标识核对分开，避免注释、标签和其他画幅中相同的数字掩盖参数错误。
    try:
        for message in frontend_checker().run_module_probe("render", cfg_text):
            errors.append(f"渲染基线.mjs 配置或画幅异常：{message}")
    except RuntimeError as exc:
        errors.append(f"渲染基线.mjs 执行检查失败：{exc}")
    html_text = read_play_entry_bundle_text()
    agents_text = agents_doc.read_text(encoding="utf-8") if agents_doc.is_file() else ""

    for token in ("stylized-540p-v1", "a1-tactical-diorama-v2", "540", "960", "1280", "pixelated", "exposure: 1.05", "antialias: true", "msaaSamples: 2", "shadowMapSize: 1024", "bloomThreshold", "tiltShiftDof", "dioramaGrade"):
        if token not in cfg_text:
            errors.append(f"渲染基线配置源缺少冻结参数 {token}：src/程序化地图/渲染基线.mjs")
        if token not in doc_text:
            errors.append(f"docs/渲染风格与分辨率基线规范.md 缺少冻结参数登记：{token}")

    if "渲染基线.mjs" not in html_text or ("applyStylized540pCanvas" not in html_text and "applyStylized680pCanvas" not in html_text):
        errors.append("主试玩入口必须同源导入并调用 渲染基线.mjs：src/程序化地图/预览入口.html")
    if "btn-res-1080" in html_text or "btn-res-640" in html_text:
        errors.append("主试玩入口禁止保留旧 1080p/640×364 多分辨率切换按钮：src/程序化地图/预览入口.html")
    if "渲染风格与分辨率基线规范.md" not in nav_text:
        errors.append("docs/apps-code-map.md 缺少渲染基线规范登记：docs/渲染风格与分辨率基线规范.md")
    if "docs/渲染风格与分辨率基线规范.md" not in agents_text or "stylized-540p-v1" not in agents_text:
        errors.append("AGENTS.md 缺少 540p 复古微缩 Stylized 强制渲染基线条款")


def check_balance_scales_sync(errors, nav_text):
    """校验全局数值基底与倍率规范（GLOBAL_BALANCE_SCALES）文档、代码 SSOT 与固定翼底座的同步性。"""
    spec_doc = ROOT / "docs/地图与载具/数值基底与全局倍率规范.md"
    src_cfg = ROOT / "src/程序化地图/数值基底与倍率规范.mjs"
    fw_base = ROOT / "src/程序化地图/固定翼底座.mjs"
    agents_doc = ROOT / "AGENTS.md"

    for p in (spec_doc, src_cfg, fw_base):
        if not p.is_file():
            errors.append(f"缺少数值基底规范核心文件：{p.relative_to(ROOT).as_posix()}")
            return

    doc_text = spec_doc.read_text(encoding="utf-8")
    cfg_text = src_cfg.read_text(encoding="utf-8")
    fw_text = fw_base.read_text(encoding="utf-8")
    agents_text = agents_doc.read_text(encoding="utf-8") if agents_doc.is_file() else ""

    for token in ("GLOBAL_BALANCE_SCALES", "ba-source-ssot-v1", "projectileSpeedScale", "fuelDurationScale", "rearmCooldownScale", "FIXED_WING_FUEL_PROFILES", "FOG_RECON_PROFILES", "transport_airdrop", "deriveAircraftStatsFromSourceRef", "deriveWeaponStatsFromSourceRef", "deriveUnitReconProfile"):
        if token not in cfg_text:
            errors.append(f"数值基底配置源缺少核心符号 {token}：src/程序化地图/数值基底与倍率规范.mjs")
    # 机体由底座派生，武器按实际工厂分别校验，不能靠底座里未使用的导入通过检查。
    if "GLOBAL_BALANCE_SCALES" not in fw_text:
        errors.append("固定翼底座缺少 GLOBAL_BALANCE_SCALES")
    factories = ("固定翼首批武器工厂.mjs", "战术支援武器工厂.mjs", "无人机任务配置.mjs", "AC130J侧射.mjs")
    for path in (fw_base, *(fw_base.with_name(name) for name in factories)):
        source = path.read_text(encoding="utf-8") if path.is_file() else ""
        symbol = "deriveAircraftStatsFromSourceRef" if path == fw_base else "deriveWeaponStatsFromSourceRef"
        if path != fw_base and not re.search(rf"""import\s*\{{[^}}]+\}}\s*from\s*['"]\./{re.escape(path.name)}['"]""", fw_text):
            errors.append(f"固定翼底座未导入武器工厂 {path.name}")
        imported = re.search(rf"""import\s*\{{[^}}]*\b{symbol}\b[^}}]*\}}\s*from\s*['"]\./数值基底与倍率规范\.mjs['"]""", source)
        if not imported or not re.search(rf"\b{symbol}\s*\(", source):
            errors.append(f"固定翼机体与武器必须同源导入并调用 {symbol}：{path.relative_to(ROOT).as_posix()}")

    for token in ("GLOBAL_BALANCE_SCALES", "ba-source-ssot-v1", "brokenarrowstats.com", "projectileSpeedScale", "fuelDurationScale", "rearmCooldownScale", "FIXED_WING_FUEL_PROFILES", "FOG_RECON_PROFILES", "transport_airdrop", "deriveUnitReconProfile"):
        if token not in doc_text:
            errors.append(f"docs/地图与载具/数值基底与全局倍率规范.md 缺少规范登记：{token}")

    if "数值基底与倍率规范.mjs" not in nav_text or "数值基底与全局倍率规范.md" not in nav_text:
        errors.append("docs/apps-code-map.md 缺少数值基底与全局倍率规范登记")
    if "GLOBAL_BALANCE_SCALES" not in agents_text or "docs/地图与载具/数值基底与全局倍率规范.md" not in agents_text:
        errors.append("AGENTS.md 缺少 GLOBAL_BALANCE_SCALES 全局数值基底强制条款")


def check_dev_panel_sync(errors, nav_text):
    """校验多页响应式开发者测试面板（dev-panel-v1）规范、核心源码、主入口挂载与协作条款同步性。"""
    spec_doc = ROOT / "docs/开发者测试面板规范.md"
    entry_src = ROOT / "src/调试面板/引导入口.mjs"
    reg_src = ROOT / "src/调试面板/注册表与契约.mjs"
    shell_src = ROOT / "src/调试面板/面板外壳.mjs"
    play_html = ROOT / "src/程序化地图/预览入口.html"
    main_js = ROOT / "src/主入口/主入口.mjs"
    agents_doc = ROOT / "AGENTS.md"

    for p in (spec_doc, entry_src, reg_src, shell_src):
        if not p.is_file():
            errors.append(f"缺少开发者测试面板核心文件：{p.relative_to(ROOT).as_posix()}")
            return

    doc_text = spec_doc.read_text(encoding="utf-8")
    reg_text = reg_src.read_text(encoding="utf-8")
    entry_text = entry_src.read_text(encoding="utf-8")
    agents_text = agents_doc.read_text(encoding="utf-8") if agents_doc.is_file() else ""

    for token in ("dev-panel-v1", "registerDevTab", "persistent", "experimental", "resolveDevPanelLayout"):
        if token not in reg_text:
            errors.append(f"src/调试面板/注册表与契约.mjs 缺少核心契约符号：{token}")
        if token not in doc_text:
            errors.append(f"docs/开发者测试面板规范.md 缺少核心契约登记：{token}")

    if "mountDevPanelEntry" not in entry_text or "__SCV_DEV_PANEL__" not in entry_text:
        errors.append("src/调试面板/引导入口.mjs 缺少 mountDevPanelEntry 或 __SCV_DEV_PANEL__ 公开接口")
    if "面板外壳.mjs" in entry_text and "import('./面板外壳.mjs')" not in entry_text:
        errors.append("src/调试面板/引导入口.mjs 必须通过动态 import('./面板外壳.mjs') 懒加载外壳以保证关闭态零开销")
    if play_html.is_file() and "mountDevPanelEntry" not in read_play_entry_bundle_text():
        errors.append("主实战入口未挂载开发者测试面板引导入口：src/程序化地图/预览入口.html")
    if main_js.is_file() and "mountDevPanelEntry" not in main_js.read_text(encoding="utf-8"):
        errors.append("主入口未挂载开发者测试面板引导入口：src/主入口/主入口.mjs")
    if "开发者测试面板规范.md" not in nav_text or "引导入口.mjs" not in nav_text:
        errors.append("docs/apps-code-map.md 缺少开发者测试面板规范或引导入口登记")
    if "dev-panel-v1" not in agents_text or "docs/开发者测试面板规范.md" not in agents_text:
        errors.append("AGENTS.md 缺少 dev-panel-v1 开发者测试面板协作条款")


def check_daily_worklog_naming(errors):
    """校验每日开发日志目录、总看板入口与按月归档 JSON 命名规范。"""
    worklog_root = ROOT / "reports/开发日志"
    if not worklog_root.exists():
        return
    board_html = worklog_root / "每日开发看板.html"
    data_root = worklog_root / "数据"
    if not board_html.is_file():
        errors.append("缺少每日开发日志唯一总看板入口：reports/开发日志/每日开发看板.html")
    if not data_root.is_dir():
        errors.append("缺少每日开发日志按月数据目录：reports/开发日志/数据/")

    for child in sorted(worklog_root.iterdir()):
        if child.name not in {"每日开发看板.html", "数据"}:
            errors.append(
                f"reports/开发日志/ 根层仅允许 每日开发看板.html 与 数据/，发现多余条目：{child.relative_to(ROOT).as_posix()}"
            )

    month_re = re.compile(r"^\d{4}-\d{2}$")
    day_re = re.compile(r"^(\d{4}-\d{2}-\d{2})-开发日志\.json$")
    if data_root.is_dir():
        for mdir in sorted(data_root.iterdir()):
            rel_m = mdir.relative_to(ROOT).as_posix()
            if not mdir.is_dir() or not month_re.fullmatch(mdir.name):
                errors.append(f"开发日志数据目录仅允许 YYYY-MM 按月子目录：{rel_m}")
                continue
            for item in sorted(mdir.iterdir()):
                rel_f = item.relative_to(ROOT).as_posix()
                match = day_re.fullmatch(item.name)
                if not item.is_file() or not match:
                    errors.append(f"每日开发日志数据文件必须命名为 YYYY-MM-DD-开发日志.json：{rel_f}")
                    continue
                date_str = match.group(1)
                if not date_str.startswith(mdir.name + "-"):
                    errors.append(f"开发日志日期与所在月份目录不匹配：{rel_f}")
                    continue
                try:
                    payload = json.loads(item.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError) as exc:
                    errors.append(f"每日开发日志 JSON 无法解析：{rel_f}（{exc}）")
                    continue
                if payload.get("date") != date_str:
                    errors.append(f"开发日志 JSON 内 date 字段与文件名不一致：{rel_f}")
                if payload.get("mode") not in {"curated", "auto-draft"}:
                    errors.append(f"开发日志 JSON 内 mode 仅允许 curated 或 auto-draft：{rel_f}")


def check_tech_vault_sync(errors, nav_text):
    """校验技术资料库索引、卡片、可视化 Demo 与文档导航的同源一致性。"""
    vault_root = ROOT / "docs/技术资料库"
    readme_path = vault_root / "README.md"
    index_path = vault_root / "索引.json"
    spec_path = vault_root / "规范与模板.md"
    docs_readme = ROOT / "docs/README.md"

    if not index_path.is_file():
        errors.append("缺少技术资料库单一索引：docs/技术资料库/索引.json")
        return

    if "技术资料库/README.md" not in nav_text:
        errors.append("docs/apps-code-map.md 缺少技术资料库入口登记：技术资料库/README.md")
    if docs_readme.is_file() and "技术资料库/README.md" not in docs_readme.read_text(encoding="utf-8"):
        errors.append("docs/README.md 缺少技术资料库入口登记：技术资料库/README.md")

    try:
        payload = json.loads(index_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        errors.append(f"docs/技术资料库/索引.json 无法解析：{exc}")
        return

    valid_cats = set(payload.get("categories") or [])
    valid_statuses = set(payload.get("statuses") or [])
    valid_previews = set(payload.get("previewTypes") or [])
    readme_text = readme_path.read_text(encoding="utf-8") if readme_path.is_file() else ""
    id_re = re.compile(r"^(?:SHD|UX|PERF|REF)-\d{3}$")
    seen_ids = set()

    for entry in payload.get("entries") or []:
        eid = str(entry.get("id") or "")
        if not id_re.fullmatch(eid):
            errors.append(f"技术资料库条目 ID 不符合规范（SHD/UX/PERF/REF-NNN）：{eid}")
            continue
        if eid in seen_ids:
            errors.append(f"技术资料库条目 ID 重复：{eid}")
        seen_ids.add(eid)

        if entry.get("category") not in valid_cats:
            errors.append(f"技术资料库条目分类非法（{eid}）：{entry.get('category')}")
        if entry.get("status") not in valid_statuses:
            errors.append(f"技术资料库条目状态非法（{eid}）：{entry.get('status')}")
        preview_type = entry.get("previewType")
        if preview_type not in valid_previews:
            errors.append(f"技术资料库条目 previewType 非法（{eid}）：{preview_type}")

        doc_rel = str(entry.get("docPath") or "")
        card = ROOT / doc_rel
        if (not doc_rel.startswith("docs/技术资料库/") or " " in doc_rel
                or not card.resolve().is_relative_to(ROOT / "docs/技术资料库")):
            errors.append(f"技术资料库卡片路径不合规（{eid}）：{doc_rel}")
        elif not card.is_file():
            errors.append(f"技术资料库卡片文件缺失（{eid}）：{doc_rel}")
        elif eid == "SHD-004":
            title = str(entry.get("title") or "")
            if "540p" not in title or title not in readme_text or "680p基线" in (entry.get("tags") or []):
                errors.append("SHD-004 的技术索引、索引页与 540p 渲染规范不一致")
            body = card.read_text(encoding="utf-8")
            if not body.startswith(f"# {eid} {title}\n") or re.search(r"(?<!\d)680px\b", body):
                errors.append("SHD-004 技术卡的标题或画布高度与 540p 基线不一致")

        demo_rel = entry.get("demoPath")
        if preview_type != "none":
            if not demo_rel or not str(demo_rel).startswith("src/技术资料库/demos/") or " " in str(demo_rel):
                errors.append(f"技术资料库活体 Demo 路径不合规（{eid}）：{demo_rel}")
            elif not (ROOT / str(demo_rel)).is_file():
                errors.append(f"技术资料库活体 Demo 文件缺失（{eid}）：{demo_rel}")

        if entry.get("status") == "已实装" and not (entry.get("sourcePaths") or []):
            errors.append(f"技术资料库已实装条目必须回填 sourcePaths（{eid}）")
        for src_rel in entry.get("sourcePaths") or []:
            if not (ROOT / str(src_rel)).exists():
                errors.append(f"技术资料库关联源码路径不存在（{eid}）：{src_rel}")

        if readme_text and f"`{eid}`" not in readme_text:
            errors.append(f"docs/技术资料库/README.md 缺少条目登记：{eid}")

    if not spec_path.is_file():
        errors.append("缺少技术资料库规范与模板：docs/技术资料库/规范与模板.md")


def check_weapon_vault_sync(errors, nav_text):
    """校验武器资料库索引、九维档案、规格、图库轻量化预算与文档导航的同源一致性。"""
    vault_root = ROOT / "docs/武器资料库"
    readme_path = vault_root / "README.md"
    index_path = vault_root / "索引.json"
    spec_tpl_path = vault_root / "规范与模板.md"
    docs_readme = ROOT / "docs/README.md"

    if not index_path.is_file():
        errors.append("缺少武器资料库单一索引：docs/武器资料库/索引.json")
        return

    if "武器资料库/README.md" not in nav_text:
        errors.append("docs/apps-code-map.md 缺少武器资料库入口登记：武器资料库/README.md")
    if "百科全书/README.md" not in nav_text:
        errors.append("docs/apps-code-map.md 缺少百科全书入口登记：百科全书/README.md")
    if docs_readme.is_file() and "武器资料库/README.md" not in docs_readme.read_text(encoding="utf-8"):
        errors.append("docs/README.md 缺少武器资料库入口登记：武器资料库/README.md")

    try:
        payload = json.loads(index_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        errors.append(f"docs/武器资料库/索引.json 无法解析：{exc}")
        return

    if payload.get("schemaVersion") != "weapon-vault-v1":
        errors.append(f"docs/武器资料库/索引.json schemaVersion 必须为 weapon-vault-v1：{payload.get('schemaVersion')}")
    if not re.fullmatch(r"\d+\.\d+\.\d+", str(payload.get("vaultVersion") or "")):
        errors.append(f"docs/武器资料库/索引.json vaultVersion 非法 SemVer：{payload.get('vaultVersion')}")

    valid_cats = set(payload.get("categories") or [])
    valid_statuses = set(payload.get("statuses") or [])
    readme_text = readme_path.read_text(encoding="utf-8") if readme_path.is_file() else ""
    id_re = re.compile(r"^WPN-(?:AIR|GND|NAV|UAV|ORD|EQP)-[A-Z0-9]+-[^\s/\\]+$")
    ver_re = re.compile(r"^\d+\.\d+\.\d+$")
    slug_re = re.compile(r"^[a-z0-9-]+$")
    abs_leak_re = re.compile(r"[A-Za-z]:[\\/](?:Users|Program Files|项目)[\\/]", re.IGNORECASE)
    sha_leak_re = re.compile(r"[0-9a-f]{40,}", re.IGNORECASE)
    seen_ids = set()
    seen_slugs = set()

    for entry in payload.get("entries") or []:
        eid = str(entry.get("id") or "")
        if not id_re.fullmatch(eid):
            errors.append(f"武器资料库条目 ID 不符合规范（WPN-<DOMAIN>-<CODE>-<名称>）：{eid}")
            continue
        if eid in seen_ids:
            errors.append(f"武器资料库条目 ID 重复：{eid}")
        seen_ids.add(eid)

        if entry.get("category") not in valid_cats:
            errors.append(f"武器资料库条目分类非法（{eid}）：{entry.get('category')}")
        if entry.get("status") not in valid_statuses:
            errors.append(f"武器资料库条目状态非法（{eid}）：{entry.get('status')}")
        entry_ver = str(entry.get("entryVersion") or "")
        if not ver_re.fullmatch(entry_ver):
            errors.append(f"武器资料库条目 entryVersion 非法（{eid}）：{entry_ver}")

        if not str(entry.get("shortTitle") or "").strip():
            errors.append(f"武器资料库条目缺少百科短标题 shortTitle（{eid}）")
        if not str(entry.get("teaser") or "").strip():
            errors.append(f"武器资料库条目缺少百科导语 teaser（{eid}）")
        cslug = str(entry.get("codexSlug") or "")
        if not slug_re.fullmatch(cslug):
            errors.append(f"武器资料库条目 codexSlug 非法（{eid}）：{cslug}")
        elif cslug in seen_slugs:
            errors.append(f"武器资料库条目 codexSlug 重复：{cslug}")
        else:
            seen_slugs.add(cslug)

        for field_key in ("coverImage", "docPath", "specPath", "referencesPath", "galleryManifestPath", "codexPath", "agentGuidePath"):
            rel = str(entry.get(field_key) or "")
            if not rel.startswith("docs/武器资料库/") or " " in rel:
                errors.append(f"武器资料库路径不合规（{eid}.{field_key}）：{rel}")
            elif not (ROOT / rel).is_file():
                errors.append(f"武器资料库文件缺失（{eid}.{field_key}）：{rel}")

        spec_fp = ROOT / str(entry.get("specPath") or "")
        if spec_fp.is_file():
            try:
                spec_raw = spec_fp.read_text(encoding="utf-8")
                if abs_leak_re.search(spec_raw):
                    errors.append(f"武器资料库规格文件包含疑似本机绝对路径（{eid}）：{entry.get('specPath')}")
                spec_obj = json.loads(spec_raw)
                if str(spec_obj.get("entryVersion") or "") != entry_ver:
                    errors.append(f"武器资料库条目版本不一致（{eid}）：索引 {entry_ver} != 规格 {spec_obj.get('entryVersion')}")
            except (OSError, json.JSONDecodeError) as exc:
                errors.append(f"武器资料库规格无法解析（{eid}）：{exc}")

        registered_files = set()
        gal_fp = ROOT / str(entry.get("galleryManifestPath") or "")
        if gal_fp.is_file():
            try:
                gal_obj = json.loads(gal_fp.read_text(encoding="utf-8"))
                gal_dir = gal_fp.parent
                for img in gal_obj.get("items") or []:
                    fname = str(img.get("file") or "")
                    registered_files.add(fname)
                    img_fp = gal_dir / fname
                    if not fname.endswith(".webp"):
                        errors.append(f"武器资料库展示图须为 .webp 格式（{eid}/{fname}）")
                    if not img_fp.is_file():
                        errors.append(f"武器资料库图库文件缺失（{eid}/{fname}）")
                    elif img_fp.stat().st_size > 250 * 1024:
                        errors.append(f"武器资料库展示图超过 250 KB 轻量化硬上限（{eid}/{fname}）：{img_fp.stat().st_size} B")
            except (OSError, json.JSONDecodeError) as exc:
                errors.append(f"武器资料库图库清单无法解析（{eid}）：{exc}")

        codex_fp = ROOT / str(entry.get("codexPath") or "")
        if codex_fp.is_file():
            try:
                codex_text = codex_fp.read_text(encoding="utf-8")
                if abs_leak_re.search(codex_text):
                    errors.append(f"百科正文包含本机绝对路径（{eid}）")
                if sha_leak_re.search(codex_text):
                    errors.append(f"百科正文禁止出现 SHA 哈希摘要（{eid}）")
                if "local-data/" in codex_text:
                    errors.append(f"百科正文禁止出现 local-data/ 路径（{eid}）")
                if re.search(r"WPN-[A-Z]", codex_text):
                    errors.append(f"百科正文禁止出现内部 WPN- 编号（{eid}）")
                codex_imgs = list(re.findall(r"!\[[^\]]*\]\(([^)\s]+)\)", codex_text))
                for tl_body in re.findall(r"```timeline\s*\n(.*?)```", codex_text, flags=re.DOTALL):
                    for line in tl_body.splitlines():
                        parts = [c.strip() for c in line.split("|")]
                        if len(parts) >= 4 and parts[3]:
                            codex_imgs.append(parts[3])
                for img_rel in codex_imgs:
                    clean_rel = img_rel.removeprefix("./")
                    img_path = codex_fp.parent / clean_rel
                    if not clean_rel.startswith("图库/") or not img_path.is_file():
                        errors.append(f"百科正文引用图片不存在或不合规（{eid}）：{img_rel}")
                    elif registered_files and img_path.name not in registered_files:
                        errors.append(f"百科正文引用图片未登记于图库来源清单（{eid}）：{img_rel}")
            except (UnicodeError, OSError) as exc:
                errors.append(f"百科正文读取失败（{eid}）：{exc}")

        if readme_text and f"`{eid}`" not in readme_text:
            errors.append(f"docs/武器资料库/README.md 缺少条目登记：{eid}")

    if not spec_tpl_path.is_file():
        errors.append("缺少武器资料库规范与模板：docs/武器资料库/规范与模板.md")


def check_radio_vault_sync(errors, nav_text):
    """校验仓内无线电音频库索引、台词规范 SHA256 与文档导航的同源一致性。"""
    vault_root = ROOT / "docs/无线电音频库"
    index_path = vault_root / "索引.json"
    spec_path = ROOT / "docs/音效与渲染/无线电报话规范.md"
    docs_readme = ROOT / "docs/README.md"

    if not index_path.is_file():
        errors.append("缺少无线电音频库单一索引：docs/无线电音频库/索引.json")
        return

    if "无线电音频库/README.md" not in nav_text:
        errors.append("docs/apps-code-map.md 缺少无线电音频库入口登记：无线电音频库/README.md")
    if docs_readme.is_file() and "无线电音频库/README.md" not in docs_readme.read_text(encoding="utf-8"):
        errors.append("docs/README.md 缺少无线电音频库入口登记：无线电音频库/README.md")

    try:
        raw_text = index_path.read_text(encoding="utf-8")
        payload = json.loads(raw_text)
    except (OSError, json.JSONDecodeError) as exc:
        errors.append(f"docs/无线电音频库/索引.json 无法解析：{exc}")
        return

    abs_leak_re = re.compile(r"[A-Za-z]:[\\/](?:Users|Program Files|项目)[\\/]", re.IGNORECASE)
    if abs_leak_re.search(raw_text):
        errors.append("docs/无线电音频库/索引.json 包含疑似本机绝对路径")
    if payload.get("schemaVersion") != "radio-vault-v1":
        errors.append(f"docs/无线电音频库/索引.json schemaVersion 必须为 radio-vault-v1：{payload.get('schemaVersion')}")
    if payload.get("effectsSource") != "scavenger-synth-v2":
        errors.append(f"docs/无线电音频库/索引.json effectsSource 必须为 scavenger-synth-v2：{payload.get('effectsSource')}")

    if spec_path.is_file():
        import hashlib
        spec_bytes = spec_path.read_bytes()
        spec_sha = hashlib.sha256(spec_bytes).hexdigest()
        if payload.get("scriptSha256") != spec_sha:
            errors.append("docs/无线电音频库/索引.json 的 scriptSha256 与 docs/音效与渲染/无线电报话规范.md 不同步")
        spec_lines = spec_bytes.decode("utf-8").splitlines()
        entries = payload.get("entries") or []
        seen_events = set()
        for entry in entries:
            ev = str(entry.get("event") or "")
            if ev in seen_events:
                errors.append(f"docs/无线电音频库/索引.json 事件重复：{ev}")
            seen_events.add(ev)
            row_line = "| " + " | ".join([
                ev,
                str(entry.get("speaker") or ""),
                str(entry.get("trigger") or ""),
                str(entry.get("english") or ""),
                str(entry.get("chinese") or ""),
            ]) + " |"
            if row_line not in spec_lines:
                errors.append(f"docs/无线电音频库/索引.json 台词条目与无线电报话规范不同步：{ev}")
        if len(entries) != 50:
            errors.append(f"docs/无线电音频库/索引.json 应收录 50 条报话，实际 {len(entries)} 条")

        v2_manifest_path = ROOT / "public/assets/radio/v002/manifest.json"
        if not v2_manifest_path.is_file():
            errors.append("缺少战场无线电运行包清单：public/assets/radio/v002/manifest.json")
        else:
            try:
                v2_manifest = json.loads(v2_manifest_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as exc:
                errors.append(f"public/assets/radio/v002/manifest.json 无法解析：{exc}")
            else:
                if v2_manifest.get("version") != "v002":
                    errors.append(f"public/assets/radio/v002/manifest.json version 必须为 v002：{v2_manifest.get('version')}")
                if v2_manifest.get("effects") != "scavenger-synth-v2":
                    errors.append(f"public/assets/radio/v002/manifest.json effects 必须为 scavenger-synth-v2：{v2_manifest.get('effects')}")
                if v2_manifest.get("scriptSha256") != spec_sha:
                    errors.append("public/assets/radio/v002/manifest.json 的 scriptSha256 与 无线电报话规范.md 不同步")
                v2_tracks = v2_manifest.get("tracks") or {}
                if len(v2_tracks) != 12:
                    errors.append(f"public/assets/radio/v002/manifest.json 应收录 12 条运行音轨，实际 {len(v2_tracks)} 条")
                pkg_v2 = (payload.get("runtimePackages") or {}).get("v002") or {}
                if pkg_v2.get("trackCount") != 12:
                    errors.append(f"docs/无线电音频库/索引.json runtimePackages.v002.trackCount 应为 12，实际 {pkg_v2.get('trackCount')}")


def check_runtime_nan_safety(errors):
    """校验运行代码禁止对 heightAt() 使用 ?? 兜底（防止越界 NaN 漏过）及关键防卡死防线完整。"""
    for base_dir in (ROOT / "src/程序化地图", ROOT / "src/交互系统"):
        if not base_dir.is_dir():
            continue
        for path in sorted(base_dir.rglob("*")):
            if not path.is_file():
                continue
            rel_parts = path.relative_to(ROOT).parts
            if any(part in SKIP for part in rel_parts):
                continue
            if path.suffix.lower() not in {".mjs", ".html"}:
                continue
            relative = path.relative_to(ROOT).as_posix()
            try:
                text = path.read_text(encoding="utf-8")
            except (UnicodeError, OSError) as exc:
                errors.append(f"无法按 UTF-8 读取 {relative}：{exc}")
                continue
            stripped = CSS_COMMENT_RE.sub("", text)
            stripped = LINE_COMMENT_RE.sub("", stripped)
            if HEIGHT_AT_NULLISH_RE.search(stripped):
                errors.append(
                    f"禁止对 heightAt() 使用 ?? 兜底（越界 NaN 会漏过）：{relative}，请改用 safeTerrainHeightAt / safeHeightAt 或显式 Number.isFinite 校验"
                )

    support_path = ROOT / "src/程序化地图/高度支撑.mjs"
    if support_path.is_file():
        support_text = support_path.read_text(encoding="utf-8")
        if "safeHeightAt(" not in support_text or "export function safeTerrainHeightAt" not in support_text:
            errors.append("src/程序化地图/高度支撑.mjs 缺少 safeHeightAt 或 safeTerrainHeightAt 越界安全高程接口")

    audio_path = ROOT / "src/程序化地图/载具空间音效.mjs"
    if audio_path.is_file():
        audio_text = audio_path.read_text(encoding="utf-8")
        if "nonFinitePositionSkips" not in audio_text or "Number.isFinite(dist)" not in audio_text:
            errors.append("src/程序化地图/载具空间音效.mjs 缺少非有限坐标/距离防毒墙守卫（nonFinitePositionSkips / Number.isFinite(dist)）")

    entry_path = ROOT / "src/程序化地图/预览入口.html"
    if entry_path.is_file():
        entry_text = read_play_entry_bundle_text()
        has_telemetry = "runtimeFrameErrors" in entry_text and "getRuntimeFrameErrors" in entry_text
        has_finally_raf = bool(
            re.search(
                r"finally\s*\{(?:[^{}]*\{[^{}]*)?requestAnimationFrame\s*\(\s*animate\s*\)",
                entry_text,
                re.DOTALL,
            )
        )
        if not has_telemetry or not has_finally_raf:
            errors.append("src/程序化地图/预览入口.html 主循环缺少 runtimeFrameErrors 显式遥测或 finally { requestAnimationFrame(animate) } 保活")


def main():
    errors = []
    required = [
        "AGENTS.md", "README.md", ".gitignore", "docs/apps-code-map.md",
        "docs/项目结构与开发约定.md", "docs/界面预览/README.md",
        "docs/全局UI-UX规范.md", "docs/渲染风格与分辨率基线规范.md",
        "docs/地图与载具/数值基底与全局倍率规范.md",
        "docs/开发者测试面板规范.md",
        "docs/技术资料库/README.md", "docs/技术资料库/索引.json", "docs/技术资料库/规范与模板.md",
        "docs/武器资料库/README.md", "docs/武器资料库/索引.json", "docs/武器资料库/规范与模板.md",
        "docs/无线电音频库/README.md", "docs/无线电音频库/索引.json",
        "docs/前端代码与模块架构规范.md", "docs/代码规范水位基线.json",
        "scripts/检查代码规范.py",
        "scripts/核验前端模块.mjs", "scripts/验证规范检查.py", "scripts/检查协作交接.py",
        "scripts/无线电音频库/整理无线电音频库.py", "scripts/无线电音频库/README.md",
        "scripts/武器资料库/导出离线图鉴.py", "scripts/武器资料库/README.md",
        "src/技术资料库/index.html", "src/技术资料库/样式.css", "src/技术资料库/应用.mjs", "src/技术资料库/README.md",
        "src/武器资料库/index.html", "src/武器资料库/样式.css", "src/武器资料库/应用.mjs", "src/武器资料库/README.md",
        "src/无线电音频库/index.html", "src/无线电音频库/样式.css", "src/无线电音频库/应用.mjs", "src/无线电音频库/电台混音引擎.mjs", "src/无线电音频库/README.md",
        "src/百科全书/index.html", "src/百科全书/百科.css", "src/百科全书/应用.mjs", "src/百科全书/正文渲染.mjs", "src/百科全书/检索与横评.mjs", "src/百科全书/README.md",
        "src/调试面板/引导入口.mjs", "src/调试面板/注册表与契约.mjs",
        "src/调试面板/标准积木.mjs", "src/调试面板/面板外壳.mjs",
        "src/调试面板/面板样式.css", "src/调试面板/默认分页装配.mjs",
        "src/调试面板/README.md",
        "src/程序化地图/渲染基线.mjs",
        "src/程序化地图/数值基底与倍率规范.mjs",
        "src/界面规范/令牌.css", "src/界面规范/组件.css", "src/界面规范/场内视觉.css",
        "src/界面规范/图标与标绘.mjs", "src/界面规范/favicon.svg", "src/界面规范/交互控件.mjs", "src/界面规范/index.html",
        "src/界面规范/规范页.css", "src/界面规范/规范页.mjs", "src/界面规范/README.md",
        "scripts/界面规范/启动规范路由.py", "scripts/界面规范/验证界面规范.py", "scripts/界面规范/README.md",
        "scripts/脚本维护说明.md", "reports/报告维护说明.md",
        "research/断箭/来源台账.json", "research/断箭/观察记录.md",
        "research/断箭/目录核验.json",
    ]
    for name in required:
        if not (ROOT / name).is_file():
            errors.append(f"缺少入口或说明：{name}")
    ignore = ROOT / ".gitignore"
    rules = ignore.read_text(encoding="utf-8").splitlines() if ignore.is_file() else []
    for rule in ["/local-data/", "/tmp/", "/temp/", "__pycache__/", ".env", ".env.*", "*.key"]:
        if rule not in rules:
            errors.append(f"缺少本地资料排除规则：{rule}")
    navigation = ROOT / "docs/apps-code-map.md"
    nav_text = navigation.read_text(encoding="utf-8") if navigation.is_file() else ""
    preview_root = ROOT / "docs/界面预览"
    check_preview_categories(preview_root, errors)
    check_ui_spec_sync(errors, nav_text)
    check_ui_copy(errors, nav_text)
    check_current_guidance(errors)
    check_render_baseline_sync(errors, nav_text)
    check_balance_scales_sync(errors, nav_text)
    check_dev_panel_sync(errors, nav_text)
    check_tech_vault_sync(errors, nav_text)
    check_weapon_vault_sync(errors, nav_text)
    check_radio_vault_sync(errors, nav_text)
    check_daily_worklog_naming(errors)
    check_runtime_nan_safety(errors)
    try:
        frontend_checker().check_frontend_code_standards(errors, [], nav_text=nav_text)
    except RuntimeError as exc:
        errors.append(f"前端代码检查失败：{exc}")
    paths = list(formal_files(ROOT))
    links = 0
    scripts = 0
    for path in paths:
        relative = path.relative_to(ROOT).as_posix()
        if path.is_symlink():
            errors.append(f"正式目录包含符号链接，请明确其输入边界：{relative}")
            continue
        if path.suffix.lower() in RAW_SUFFIXES:
            errors.append(f"原始游戏资源或第三方程序应存入本地目录：{relative}")
        if path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeError, OSError) as error:
            errors.append(f"无法按 UTF-8 读取 {relative}：{error}")
            continue
        if PRIVATE_PATH.search(text):
            errors.append(f"正式文本包含本机 Steam 或用户目录绝对路径：{relative}")
        if path.suffix.lower() == ".html" and path.is_relative_to(ROOT / "docs"):
            check_preview_html(path, relative, text, preview_root, errors)
        if path.suffix == ".py" and path.is_relative_to(ROOT / "scripts"):
            scripts += 1
            if f"../{relative})" not in nav_text:
                errors.append(f"Python 脚本缺少文件导航：{relative}")
        if path.suffix != ".md":
            continue
        # 代码块中的示例链接不作为文档引用处理。
        markdown = re.sub(r"```.*?```", "", text, flags=re.DOTALL)
        for match in LINK.finditer(markdown):
            url = match.group(1).strip().strip("<>")
            target = urlsplit(url)
            if target.scheme or target.netloc or not target.path:
                continue
            links += 1
            destination = (path.parent / unquote(target.path)).resolve()
            if not destination.is_relative_to(ROOT):
                errors.append(f"文档链接超出项目：{relative} → {url}")
            elif any(part in SKIP for part in destination.relative_to(ROOT).parts):
                errors.append(f"正式文档链接依赖本地数据或缓存：{relative} → {url}")
            elif not destination.exists():
                errors.append(f"文档本地链接不存在：{relative} → {url}")
    if errors:
        print("项目结构检查未通过：\n" + "\n".join(f"- {error}" for error in errors))
        return 1
    print(f"项目结构检查通过：{len(paths)} 个正式文件、{scripts} 个 Python 脚本、{links} 条本地文档链接。")
    print("仅检查目录、导航和排除约定，不代表游戏资源提取或模型验收通过。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
