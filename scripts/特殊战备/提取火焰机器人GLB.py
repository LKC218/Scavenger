"""从单页 Three.js + Manifold HTML 自动导出 ZHONGYA-04 火焰外观 GLB。

用法：
  python -X utf8 -B scripts/特殊战备/提取火焰机器人GLB.py \
    --html "<源HTML文件路径>" \
    --out "tmp/特殊战备喷火机器人入库-V001-abf6f78e/ZHONGYA-04-火焰外观-raw.glb"
"""
from __future__ import annotations

import argparse
import functools
import http.server
import pathlib
import socketserver
import threading
from playwright.sync_api import sync_playwright


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return


def serve_single_file_dir(directory: pathlib.Path):
    handler = functools.partial(QuietHandler, directory=str(directory))
    httpd = socketserver.TCPServer(("127.0.0.1", 0), handler)
    port = httpd.server_address[1]
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, port


def main() -> None:
    parser = argparse.ArgumentParser(description="提取 ZHONGYA-04 火焰外观 GLB")
    parser.add_argument("--html", required=True, help="源 HTML 文件路径")
    parser.add_argument("--out", required=True, help="导出的原始 GLB 路径")
    args = parser.parse_args()

    html_path = pathlib.Path(args.html).resolve()
    out_path = pathlib.Path(args.out).resolve()
    if not html_path.is_file():
        raise FileNotFoundError(f"找不到源 HTML：{html_path}")
    out_path.parent.mkdir(parents=True, exist_ok=True)

    httpd, port = serve_single_file_dir(html_path.parent)
    url = f"http://127.0.0.1:{port}/{html_path.name}"
    print(f"[提取] 临时回环加载: {url}")

    try:
        with sync_playwright() as p:
            launch_args = [
                "--enable-webgl",
                "--ignore-gpu-blocklist",
            ]
            browser = None
            for ch in ("chrome", "msedge"):
                try:
                    browser = p.chromium.launch(channel=ch, headless=True, args=launch_args)
                    break
                except Exception:
                    continue
            if browser is None:
                browser = p.chromium.launch(headless=True, args=launch_args)
            context = browser.new_context(accept_downloads=True, viewport={"width": 1280, "height": 720})
            page = context.new_page()
            page.on("pageerror", lambda err: print(f"[PAGEERROR] {err}"))
            page.goto(url, wait_until="domcontentloaded", timeout=60000)

            # 等待 Manifold WASM 构建完成
            page.wait_for_function(
                "() => document.querySelector('[data-ready=\"true\"]') !== null || (window.review && window.review.state)",
                timeout=120000,
            )
            print("[提取] 模型构建就绪")

            # 切换到火焰武器/外观 (ember)
            flame_btn = page.locator('[data-weapon="ember"]')
            if flame_btn.count() > 0:
                flame_btn.first.click()
                page.wait_for_function("() => window.review && window.review.state && window.review.state.ember === true", timeout=30000)
            else:
                raise RuntimeError("页面中未找到 [data-weapon=\"ember\"] 切换按钮")

            info = page.evaluate("""() => ({
                state: window.review?.state || null,
                clips: window.review?.clips || null,
                spec: window.review?.spec || null,
            })""")
            print("[提取] 当前状态 ember =", info["state"].get("ember"), "weapon =", info["state"].get("weapon"))
            print("[提取] 动画列表 =", info["clips"])
            print("[提取] spec =", info["spec"])

            # 点击导出 GLB 并捕获下载
            with page.expect_download(timeout=120000) as dl_info:
                page.locator("button.save").first.click()
            dl = dl_info.value
            dl.save_as(str(out_path))
            size_kb = out_path.stat().st_size / 1024.0
            print(f"[提取] 成功导出: {dl.suggested_filename} -> {out_path} ({size_kb:.1f} KiB)")

            browser.close()
    finally:
        httpd.shutdown()
        httpd.server_close()


if __name__ == "__main__":
    main()
