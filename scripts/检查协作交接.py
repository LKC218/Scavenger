"""只读提示跨机交接风险。候选需人工复核，不更改文件或阻止提交。"""

import argparse
from collections import defaultdict
from html.parser import HTMLParser
from pathlib import Path
import re
import subprocess
from urllib.parse import unquote, urlsplit

from 检查代码规范 import ACTIVE_DIRS, FROZEN_DIRS
from 检查项目结构 import LINK, ROOT, SKIP, formal_files


def without_fences(text):
    return re.sub(r'~~~.*?~~~|```.*?```', lambda m: "\n" * m[0].count("\n"), text, flags=re.S)


def anchors(text):
    text = without_fences(text)
    titles = re.findall(r"^#{1,6}\s+(.+)$", text, flags=re.M)
    result = {re.sub(r"[^\w -]", "", t.strip().lower()).replace(" ", "-") for t in titles}
    result.update(re.findall(r"""\b(?:id|name)=['"]([^'"]+)['"]""", text))
    return result


class PreviewResources(HTMLParser):
    """检查常见资源属性。脚本运行后发出的请求还需离线实测。"""

    def __init__(self):
        super().__init__()
        self.hits = set()

    def handle_starttag(self, tag, attrs):
        for attr, value in attrs:
            if not value or value.startswith(("#", "data:")) or tag == "a":
                continue
            if attr in ("src", "srcset", "poster", "href"):
                self.hits.add(f"{tag}.{attr} 第 {self.getpos()[0]} 行")


def check_tracking(git, targets):
    def paths(*args):
        raw = subprocess.check_output(
            [git, "ls-files", "-z", *args], cwd=ROOT, timeout=30, stderr=subprocess.PIPE,
        )
        return set(raw.decode("utf-8").split("\0"))

    try:
        tracked = paths("--cached")
        untracked = paths("--others", "--exclude-standard")
    except (OSError, subprocess.SubprocessError, UnicodeError):
        print("未能核对 Git 跟踪状态，可用 --git 指定本机 Git 可执行文件。")
        return
    pending = set(targets) & untracked
    print(f"链接目标中有 {len(pending)} 个尚未跟踪。索引状态不能证明已推送或已传给其他电脑。")
    for target in sorted(set(targets) - tracked - untracked):
        print(f"仅本机可见或被忽略的链接目标 {target}，见 {targets[target][0]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--git", default="git", help="Git 可执行文件名或路径")
    args = parser.parse_args()
    extras = {d.name for d in (ROOT / "src").iterdir() if d.is_dir()} - set(ACTIVE_DIRS) - FROZEN_DIRS - SKIP
    for name in sorted(extras):
        print(f"请确认新增目录的活跃或冻结分类 src/{name}")
    for page in sorted((ROOT / "src/调试面板/分页").glob("*.mjs")):
        source = page.read_text(encoding="utf-8")
        mode = re.search(r"""^\s*lifecycle:\s*['"](persistent|experimental)['"]""", source, re.M)
        if not mode or (mode[1] == "experimental" and not re.search(r"^\s*ownerTask\s*:", source, re.M)):
            print(f"请复核调试分页生命周期与负责人 {page.name}")

    docs = {}
    targets = defaultdict(list)
    previews = 0
    for path in formal_files(ROOT):
        if path.suffix == ".md":
            docs[path] = path.read_text(encoding="utf-8-sig")
        elif path.suffix == ".html" and path.is_relative_to(ROOT / "docs/界面预览"):
            previews += 1
            resources = PreviewResources()
            resources.feed(path.read_text(encoding="utf-8"))
            resources.close()
            if resources.hits:
                print(f"请复核预览离线依赖 {path.relative_to(ROOT).as_posix()}，{sorted(resources.hits)}")
    sections = {path: anchors(text) for path, text in docs.items()}
    fragments = 0
    for path, text in docs.items():
        body = without_fences(text)
        for match in LINK.finditer(body):
            url = urlsplit(match[1].strip().strip("<>"))
            if url.scheme or url.netloc:
                continue
            dest = (path.parent / unquote(url.path)).resolve() if url.path else path
            if not dest.is_relative_to(ROOT) or any(p in SKIP for p in dest.relative_to(ROOT).parts):
                continue
            if not dest.is_file():
                continue  # 路径存在性由结构检查负责
            location = f"{path.relative_to(ROOT).as_posix()} 第 {body.count(chr(10), 0, match.start()) + 1} 行"
            targets[dest.relative_to(ROOT).as_posix()].append(location)
            if url.fragment and dest in sections:
                fragments += 1
                if unquote(url.fragment) not in sections[dest]:
                    print(f"请在目标阅读器复核章节链接 {location}")
    print(f"只读交接核对覆盖 {len(docs)} 份文档、{fragments} 处章节链接、{previews} 个预览。")
    check_tracking(args.git, targets)


if __name__ == "__main__":
    main()
