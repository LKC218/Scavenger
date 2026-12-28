// 由 Python 检查入口通过标准输入调用。业务模块只解析，只有无依赖的渲染配置需要求值。
import { readFileSync } from 'node:fs';
import { SourceTextModule, createContext } from 'node:vm';

function staticImports(files) {
  const result = Object.create(null);
  for (const [path, source] of Object.entries(files)) {
    try {
      const mod = new SourceTextModule(source, { identifier: path });
      result[path] = mod.moduleRequests?.map(request => request.specifier) ?? mod.dependencySpecifiers;
    } catch (error) {
      throw new Error(path + ' 解析失败，' + error.message);
    }
  }
  return result;
}

async function checkRender(source) {
  const mod = new SourceTextModule(source, {
    identifier: '渲染基线.mjs',
    context: createContext({}, { codeGeneration: { strings: false, wasm: false } }),
  });
  await mod.link(spec => { throw new Error('渲染基线应可独立验证，发现依赖 ' + spec); });
  await mod.evaluate({ timeout: 1500 });
  const { RENDER_STYLE_BASELINE: cfg, getStandardAspectSpec, applyStylized540pCanvas } = mod.namespace;
  const errors = [];
  function check(key, actual, expected) {
    if (actual !== expected) errors.push(key + ' 应为 ' + expected + '，实际为 ' + actual);
  }
  const expected = {
    id: 'stylized-540p-v1', styleRevision: 'a1-tactical-diorama-v2',
    verticalHeight: 540, defaultAspect: 'full', uiLayerIsolation: true,
    'webgl.antialias': true, 'webgl.pixelRatio': 1, 'webgl.toneMapping': 'ACESFilmic',
    'webgl.exposure': 1.05, 'postprocess.msaaSamples': 2, 'postprocess.shadowMapSize': 1024,
    'postprocess.shimmerHalfResLazy': true, 'postprocess.dioramaGrade.enabled': true,
    'canvasStyle.imageRendering': 'pixelated', 'canvasStyle.filter': 'none',
  };
  for (const [key, value] of Object.entries(expected)) {
    check(key, key.split('.').reduce((obj, k) => obj?.[k], cfg), value);
  }
  for (const [key, width] of [['16:9', 960], ['21:9', 1280], ['full', 960]]) {
    check('aspects.' + key + '.width', cfg.aspects[key]?.width, width);
    check('aspects.' + key + '.height', cfg.aspects[key]?.height, 540);
  }
  // 固定画幅与相反比例的视口交叉测试，防止误用窗口尺寸。模拟渲染器只核对传参。
  for (const [key, viewport, width] of [
    ['16:9', 2560, 960], ['21:9', 1920, 1280], ['full', 1920, 960], ['full', 2560, 1280],
  ]) {
    const label = key + ' @' + viewport + '×1080 ';
    const spec = getStandardAspectSpec(key, viewport, 1080);
    check(label + 'width', spec.width, width);
    check(label + 'height', spec.height, 540);
    const canvas = { width: 0, height: 0, style: {}, dataset: {} };
    let ratio = 2;
    applyStylized540pCanvas({
      domElement: canvas,
      getPixelRatio: () => ratio,
      setPixelRatio: value => { ratio = value; },
      setSize(w, h) { canvas.width = w * ratio; canvas.height = h * ratio; },
    }, key, viewport, 1080);
    check(label + 'pixelRatio', ratio, 1);
    check(label + 'canvas.width', canvas.width, width);
    check(label + 'canvas.height', canvas.height, 540);
    check(label + 'imageRendering', canvas.style.imageRendering, 'pixelated');
    check(label + 'filter', canvas.style.filter, 'none');
  }
  return errors;
}

try {
  const input = readFileSync(0, 'utf8');
  const mode = process.argv[2];
  if (mode === 'imports') process.stdout.write(JSON.stringify(staticImports(JSON.parse(input))));
  else if (mode === 'render') process.stdout.write(JSON.stringify(await checkRender(input)));
  else throw new Error('应指定 imports 或 render');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
