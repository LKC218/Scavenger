"""在独立无头浏览器内对照外围三次绘制、空计时和零顶点提交。仅输出统计。"""
import argparse
import math

from playwright.sync_api import sync_playwright


# 只在本次 Playwright 页面注入。按 Shader 特征识别程序，不依赖材质编译顺序。
HOOK = """
(() => {
  const proto = WebGL2RenderingContext.prototype;
  const shaders = new WeakMap(), programs = new WeakMap(), current = new WeakMap();
  let gl, ext;
  const pending = [], pool = [];
  const probe = window.outskirtsProbe = { mode: 'off', frame: 0, rows: [], invalid: 0 };
  function observe(name, callback) {
    const original = proto[name];
    proto[name] = function(...args) {
      callback.call(this, ...args);
      return original.apply(this, args);
    };
  }
  observe('shaderSource', (shader, src) => {
    if (src.includes('aRimPart')) shaders.set(shader, 'rim');
    else if (src.includes('vSkirtWorldPos')) shaders.set(shader, 'sea');
    else if (src.includes('aCellIndex') && src.includes('scvOutDist')) shaders.set(shader, 'float');
  });
  observe('attachShader', (program, shader) => {
    if (shaders.has(shader)) programs.set(program, shaders.get(shader));
  });
  observe('useProgram', function(program) { current.set(this, programs.get(program)); });
  for (const name of ['drawElements', 'drawElementsInstanced', 'drawArrays', 'drawArraysInstanced']) {
    const original = proto[name];
    proto[name] = function(...args) {
      const layer = current.get(this);
      if (!layer) return original.apply(this, args);
      if (!gl) {
        gl = this;
        ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        probe.renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '未公开';
      }
      const { mode, frame } = probe;
      if (mode === 'off' || gl !== this || !ext) return original.apply(this, args);
      const query = pool.pop() || gl.createQuery();
      if (mode === 'zero') args[name.startsWith('drawElements') ? 1 : 2] = 0;
      gl.beginQuery(ext.TIME_ELAPSED_EXT, query);
      if (mode !== 'empty') original.apply(this, args);
      gl.endQuery(ext.TIME_ELAPSED_EXT);
      if (mode === 'empty') original.apply(this, args);
      pending.push({ query, frame, layer });
    };
  }
  // 异步回收，避免逐帧同步读取 GPU。时钟失效后丢弃所有在途结果。
  function collect() {
    if (!pending.length) return;
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      probe.invalid++;
      for (const item of pending.splice(0)) gl.deleteQuery(item.query);
      return;
    }
    while (pending.length && gl.getQueryParameter(pending[0].query, gl.QUERY_RESULT_AVAILABLE)) {
      const { query, frame, layer } = pending.shift();
      probe.rows.push([frame, layer, gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6]);
      pool.push(query);
    }
  }
  probe.sample = async ([mode, count]) => {
    const raf = () => new Promise(requestAnimationFrame);
    for (let i=0; i<24; i++) await raf();
    if (!ext) throw Error('未检测到外围绘制或 WebGL2 异步 GPU 计时扩展');
    probe.rows = [];
    probe.invalid = 0;
    const intervals = [];
    let last = await raf();
    probe.mode = mode;
    for (probe.frame=0; probe.frame<count; probe.frame++) {
      const now = await raf();
      intervals.push(now - last);
      last = now;
      if (probe.frame % 12 === 11) collect();
    }
    probe.mode = 'off';
    const start = performance.now();
    while (pending.length && performance.now() - start < 3000) {
      await raf();
      collect();
    }
    if (pending.length) throw Error('GPU 计时结果超时');
    return { rows: probe.rows, intervals, invalid: probe.invalid, renderer: probe.renderer };
  };
})();
"""


def stats(values):
    ordered = sorted(values)
    return [round(ordered[math.ceil(len(ordered) * q) - 1], 5) for q in (0.50, 0.95, 0.99, 1)]


def measure(page, count):
    page.add_init_script(HOOK)
    page.goto("http://127.0.0.1:8800/play?noboot=1&fastboot=1", wait_until="domcontentloaded")
    page.wait_for_function("window.__SCV_MAP__?.isCoreReady() && !window.__SCV_MAP__.isBootCurtainVisible()", timeout=60000)
    print("单位 ms，各列依次为 P50 / P95 / P99 / 峰值。帧间隔来自 requestAnimationFrame。")
    for aspect, width, coords in [("16:9", 1280, [-4500, -380, 2650, 0]), ("21:9", 1680, [75, 350, 9000, .8])]:
        page.set_viewport_size({"width": width, "height": 720})
        camera = page.evaluate("""async ([aspect, coords]) => {
            const m = window.__SCV_MAP__;
            m.setAspectProfile(aspect);
            await m.setCameraView(...coords);
            return m.getCameraState();
        }""", [aspect, coords])
        print(aspect, camera)
        for mode in ("off", "timed", "empty", "zero"):
            data = page.evaluate("args => window.outskirtsProbe.sample(args)", [mode, count])
            if mode == "off":
                print(data["renderer"], "关闭计时，帧间隔", stats(data["intervals"]))
                continue
            groups = {}
            for index, layer, value in data["rows"]:
                groups.setdefault(index, []).append((layer, value))
            layers = ("rim", "sea", "float")
            complete = [dict(row) for row in groups.values()
                        if len(row) == 3 and {k for k, _ in row} == set(layers)]
            samples = [sum(row.values()) for row in complete]
            if len(samples) < count * 0.9:
                raise RuntimeError(f"{mode} 有效帧不足 {len(samples)}/{count}，时钟失效 {data['invalid']} 次")
            print(mode, len(samples), "GPU", stats(samples), "超过 0.6ms", sum(t > .6 for t in samples),
                  "时钟失效", data["invalid"], "帧间隔", stats(data["intervals"]))
            for layer in layers:
                values = [row[layer] for row in complete]
                print("  ", layer, stats(values), "单层超过 0.6ms", sum(t > .6 for t in values))
        errors = page.evaluate("window.__SCV_MAP__.getRuntimeFrameErrors()")
        if errors["count"]:
            raise RuntimeError(errors)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--channel", choices=["msedge", "chrome"], default="msedge")
    parser.add_argument("--frames", type=int, default=360)
    args = parser.parse_args()
    if args.frames < 60:
        parser.error("每组至少采样 60 帧")
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=args.channel, headless=True, args=["--enable-webgl"])
        try:
            measure(browser.new_page(), args.frames)
        finally:
            browser.close()
