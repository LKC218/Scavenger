/**
 * Scavenger 技术资料库与 Shader 活体可视化预览台（/dev/tech-vault）
 * 严格遵循单 WebGL Context 复用、Code SSOT V2.3 烟炭双金与 540p 渲染基线对照。
 */

import * as THREE from 'three';
import { RENDER_STYLE_BASELINE } from '/src/程序化地图/渲染基线.mjs';
import {
  enhanceSegmentedFlip,
  loadUiPrefs,
  toggleOverlayMotion,
  UI_PREF_STORAGE_KEY,
} from '/ui/交互控件.mjs';

export const PALETTES = Object.freeze({
  scavenger: Object.freeze({
    key: 'scavenger',
    label: '烟炭双金 (Scavenger)',
    primary: '#f0d372',
    secondary: '#38e5c0',
    accent: '#ffb800',
    fault: '#ff5266',
    bgHex: '#0d0e13',
  }),
  reference: Object.freeze({
    key: 'reference',
    label: '参考冰蓝 (GOB 原色)',
    primary: '#52b2ff',
    secondary: '#74ceff',
    accent: '#3c93ff',
    fault: '#ff4260',
    bgHex: '#0a0b0d',
  }),
});

const FRAG_QUAD_VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const state = {
  indexData: null,
  entries: [],
  filtered: [],
  selectedId: null,
  category: '全部',
  status: '全部',
  query: '',
  resolutionMode: 'hd', // 'hd' | '540p'
  paletteKey: 'scavenger',
  bgMode: 'dark',
  bloomEnabled: true,
  activeTab: 'lab',
  paramValues: {},
  webglContextCount: 0,
  lastFps: 0,
  lastDrawCalls: 0,
  lastCanvasSize: '--',
  lastCompileError: null,
};

const els = {
  countBadge: document.getElementById('tv-count-badge'),
  ctxBadge: document.getElementById('tv-ctx-badge'),
  search: document.getElementById('tv-search'),
  catFilters: document.getElementById('tv-category-filters'),
  statusFilters: document.getElementById('tv-status-filters'),
  entryList: document.getElementById('tv-entry-list'),
  viewport: document.getElementById('tv-viewport'),
  canvas: document.getElementById('tv-webgl-canvas'),
  domStage: document.getElementById('tv-dom-stage'),
  docHero: document.getElementById('tv-doc-hero'),
  stageCaption: document.getElementById('tv-stage-caption'),
  entryMeta: document.getElementById('tv-entry-meta'),
  relatedLinks: document.getElementById('tv-related-links'),
  fps: document.getElementById('tv-fps'),
  dc: document.getElementById('tv-dc'),
  size: document.getElementById('tv-size'),
  cost: document.getElementById('tv-cost'),
  resSeg: document.getElementById('tv-res-seg'),
  paletteSeg: document.getElementById('tv-palette-seg'),
  bgSeg: document.getElementById('tv-bg-seg'),
  bloomToggle: document.getElementById('tv-bloom-toggle'),
  tabsWrap: document.getElementById('tv-tabs'),
  tabs: Array.from(document.querySelectorAll('.tv-tab')),
  panelLab: document.getElementById('tv-panel-lab'),
  panelDoc: document.getElementById('tv-panel-doc'),
  actionsSection: document.getElementById('tv-actions-section'),
  actions: document.getElementById('tv-actions'),
  controlsSection: document.getElementById('tv-controls-section'),
  controls: document.getElementById('tv-controls'),
  copyParams: document.getElementById('tv-copy-params'),
  shaderSection: document.getElementById('tv-shader-section'),
  shaderEditor: document.getElementById('tv-shader-editor'),
  shaderApply: document.getElementById('tv-shader-apply'),
  shaderReset: document.getElementById('tv-shader-reset'),
  shaderCopy: document.getElementById('tv-shader-copy'),
  shaderStatus: document.getElementById('tv-shader-status'),
  labEmpty: document.getElementById('tv-lab-empty'),
  markdown: document.getElementById('tv-markdown'),
  toast: document.getElementById('tv-toast'),
};

let sharedRenderer = null;
let sharedGl = null;
let activeDemoHandle = null;
let activeDemoSpec = null;
let defaultEditableShader = '';
let rafId = 0;
let lastFrameTime = performance.now();
let fpsAccFrames = 0;
let fpsAccStart = performance.now();
let pointerNdc = new THREE.Vector2(0.5, 0.5);
let toastTimer = 0;

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 1800);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderMarkdown(mdText) {
  const lines = String(mdText || '').replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let inCode = false;
  let codeLang = '';
  let codeBuf = [];
  let inList = false;
  let tableBuf = [];

  const flushList = () => {
    if (inList) {
      html += '</ul>';
      inList = false;
    }
  };

  const splitTableRow = (row) =>
    row
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((cell) => cell.trim());

  const isTableSeparator = (row) => {
    const cells = splitTableRow(row);
    return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
  };

  const formatInline = (text) => {
    const codeTokens = [];
    let s = escapeHtml(text);
    // 先占位保护行内代码，避免其中的 ** 或 []() 被误解析
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${code}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
      if (/^https?:\/\//.test(href)) {
        return `<a href="${href}" target="_blank" rel="noopener">${label}</a>`;
      }
      return `<code>${label}</code>`;
    });
    s = s.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || '');
    return s;
  };

  const flushTable = () => {
    if (!tableBuf.length) return;
    if (tableBuf.length >= 2 && isTableSeparator(tableBuf[1])) {
      const headers = splitTableRow(tableBuf[0]);
      const bodyRows = tableBuf.slice(2).map(splitTableRow);
      html += '<div class="tv-table-wrap"><table><thead><tr>';
      html += headers.map((h) => `<th>${formatInline(h)}</th>`).join('');
      html += '</tr></thead><tbody>';
      for (const cells of bodyRows) {
        html += '<tr>';
        html += headers.map((_, i) => `<td>${formatInline(cells[i] || '')}</td>`).join('');
        html += '</tr>';
      }
      html += '</tbody></table></div>';
    } else {
      for (const r of tableBuf) {
        html += `<p>${formatInline(r)}</p>`;
      }
    }
    tableBuf = [];
  };

  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      flushList();
      flushTable();
      if (!inCode) {
        inCode = true;
        codeLang = raw.trim().slice(3);
        codeBuf = [];
      } else {
        inCode = false;
        html += `<pre data-lang="${escapeHtml(codeLang)}"><code>${escapeHtml(codeBuf.join('\n'))}</code></pre>`;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(raw);
      continue;
    }
    const line = raw.trim();
    if (!line) {
      flushList();
      flushTable();
      continue;
    }
    if (/^\|.+\|$/.test(line)) {
      flushList();
      tableBuf.push(line);
      continue;
    }
    flushTable();
    if (/^-{3,}$/.test(line)) {
      flushList();
      html += '<hr />';
    } else if (line.startsWith('### ')) {
      flushList();
      html += `<h3>${formatInline(line.slice(4))}</h3>`;
    } else if (line.startsWith('## ')) {
      flushList();
      html += `<h2>${formatInline(line.slice(3))}</h2>`;
    } else if (line.startsWith('# ')) {
      flushList();
      html += `<h1>${formatInline(line.slice(2))}</h1>`;
    } else if (/^[-*]\s+/.test(line)) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      html += `<li>${formatInline(line.replace(/^[-*]\s+/, ''))}</li>`;
    } else if (/^\d+\.\s+/.test(line)) {
      if (!inList) {
        html += '<ul>';
        inList = true;
      }
      html += `<li>${formatInline(line)}</li>`;
    } else if (line.startsWith('> ')) {
      flushList();
      html += `<p><strong>说明：</strong>${formatInline(line.slice(2))}</p>`;
    } else {
      flushList();
      html += `<p>${formatInline(line)}</p>`;
    }
  }
  flushList();
  flushTable();
  return html;
}

function ensureSharedRenderer() {
  if (sharedRenderer) return sharedRenderer;
  sharedRenderer = new THREE.WebGLRenderer({
    canvas: els.canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  });
  sharedRenderer.toneMapping = THREE.ACESFilmicToneMapping;
  sharedRenderer.toneMappingExposure = 1.05;
  sharedGl = sharedRenderer.getContext();
  state.webglContextCount = 1;
  els.ctxBadge.textContent = `WebGL Context: ${state.webglContextCount}`;
  resizeSharedRenderer();
  return sharedRenderer;
}

function resizeSharedRenderer() {
  if (!sharedRenderer) return { width: 0, height: 0, dpr: 1 };
  const rect = els.viewport.getBoundingClientRect();
  const cssW = Math.max(240, Math.round(rect.width));
  const cssH = Math.max(240, Math.round(rect.height));

  if (state.resolutionMode === '540p') {
    const aspect = cssW / cssH;
    const renderH = RENDER_STYLE_BASELINE.verticalHeight;
    const renderW = Math.max(320, Math.round(renderH * aspect));
    sharedRenderer.setPixelRatio(1);
    sharedRenderer.setSize(renderW, renderH, false);
    els.canvas.classList.add('is-540p');
    state.lastCanvasSize = `${renderW}×${renderH} (540p)`;
  } else {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    sharedRenderer.setPixelRatio(dpr);
    sharedRenderer.setSize(cssW, cssH, false);
    els.canvas.classList.remove('is-540p');
    state.lastCanvasSize = `${Math.round(cssW * dpr)}×${Math.round(cssH * dpr)} (HD)`;
  }
  els.size.textContent = state.lastCanvasSize;
  return {
    width: els.canvas.width,
    height: els.canvas.height,
    cssWidth: cssW,
    cssHeight: cssH,
  };
}

function testCompileFragmentShader(fragmentSource) {
  if (!sharedGl) ensureSharedRenderer();
  const gl = sharedGl;
  const shader = gl.createShader(gl.FRAGMENT_SHADER);
  const prelude = fragmentSource.trimStart().startsWith('#version')
    ? fragmentSource
    : `precision highp float;\n${fragmentSource}`;
  gl.shaderSource(shader, prelude);
  gl.compileShader(shader);
  const ok = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
  const log = ok ? '' : (gl.getShaderInfoLog(shader) || 'GLSL 编译失败');
  gl.deleteShader(shader);
  return { ok, log: log.trim() };
}

function mountFragmentDemo(spec) {
  const renderer = ensureSharedRenderer();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geo = new THREE.PlaneGeometry(2, 2);
  const palette = PALETTES[state.paletteKey];

  const uniforms = {
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(els.canvas.width || 800, els.canvas.height || 500) },
    uMouse: { value: pointerNdc.clone() },
    uPrimary: { value: new THREE.Color(palette.primary) },
    uSecondary: { value: new THREE.Color(palette.secondary) },
    uFault: { value: new THREE.Color(palette.fault) },
    uBloomBoost: { value: state.bloomEnabled ? 1.0 : 0.0 },
  };
  for (const [k, v] of Object.entries(spec.defaultUniforms || {})) {
    uniforms[k] = { value: v };
  }

  let mat = new THREE.ShaderMaterial({
    vertexShader: FRAG_QUAD_VERTEX,
    fragmentShader: spec.fragmentShader,
    uniforms,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  scene.add(mesh);

  return {
    mode: 'webgl',
    update(dt, currentState) {
      uniforms.uTime.value += dt;
      uniforms.uResolution.value.set(els.canvas.width, els.canvas.height);
      uniforms.uMouse.value.copy(pointerNdc);
      const pal = PALETTES[currentState.paletteKey];
      uniforms.uPrimary.value.set(pal.primary);
      uniforms.uSecondary.value.set(pal.secondary);
      uniforms.uFault.value.set(pal.fault);
      uniforms.uBloomBoost.value = currentState.bloomEnabled ? 1.0 : 0.0;
      for (const [k, v] of Object.entries(currentState.paramValues)) {
        if (uniforms[k]) uniforms[k].value = v;
      }
      renderer.setClearColor(0x000000, 0);
      renderer.render(scene, camera);
    },
    onAction(actionId) {
      spec.onAction?.(actionId, uniforms, state.paramValues);
    },
    rebuildShader(nextFrag) {
      const check = testCompileFragmentShader(nextFrag);
      if (!check.ok) return check;
      const nextMat = new THREE.ShaderMaterial({
        vertexShader: FRAG_QUAD_VERTEX,
        fragmentShader: nextFrag,
        uniforms,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      mesh.material = nextMat;
      mat.dispose();
      mat = nextMat;
      return { ok: true, log: '' };
    },
    getStats() {
      return { drawCalls: renderer.info.render.calls };
    },
    dispose() {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
    },
  };
}

function disposeActiveDemo() {
  if (activeDemoHandle) {
    try {
      activeDemoHandle.dispose?.();
    } catch (err) {
      console.warn('[tech-vault] dispose error:', err);
    }
    activeDemoHandle = null;
  }
  activeDemoSpec = null;
  els.domStage.innerHTML = '';
}

function renderFilterChips() {
  const categories = ['全部', ...(state.indexData?.categories || [])];
  const statuses = ['全部', ...(state.indexData?.statuses || [])];

  els.catFilters.innerHTML = categories
    .map((c) => `<button type="button" class="tv-chip ${state.category === c ? 'is-active' : ''}" data-cat="${escapeHtml(c)}">${escapeHtml(c)}</button>`)
    .join('');

  els.statusFilters.innerHTML = statuses
    .map((s) => `<button type="button" class="tv-chip ${state.status === s ? 'is-active' : ''}" data-status="${escapeHtml(s)}">${escapeHtml(s)}</button>`)
    .join('');
}

function filterEntries() {
  const q = state.query.trim().toLowerCase();
  state.filtered = state.entries.filter((e) => {
    if (state.category !== '全部' && e.category !== state.category) return false;
    if (state.status !== '全部' && e.status !== state.status) return false;
    if (!q) return true;
    const hay = `${e.id} ${e.title} ${e.summary} ${(e.tags || []).join(' ')} ${(e.targets || []).join(' ')}`.toLowerCase();
    return hay.includes(q);
  });

  els.countBadge.textContent = `已归档 ${state.entries.length} 条 · 当前显示 ${state.filtered.length} 条`;

  if (!state.filtered.length) {
    els.entryList.innerHTML = '<div class="tv-empty-hint">未匹配到符合条件的技术条目，请清空筛选条件重试。</div>';
    return;
  }

  els.entryList.innerHTML = state.filtered
    .map((e) => {
      const selected = e.id === state.selectedId ? 'is-selected' : '';
      const previewBadge =
        e.previewType === 'none'
          ? '<span class="tv-badge">文档</span>'
          : `<span class="tv-badge tv-badge--live">${escapeHtml(e.previewType.toUpperCase())} 活体</span>`;
      const statusCls = e.status === '已实装' ? 'tv-badge--done' : e.status === '待预研' ? 'tv-badge--warn' : '';
      return `
        <button type="button" class="tv-entry-item ${selected}" role="option" aria-selected="${e.id === state.selectedId}" data-id="${escapeHtml(e.id)}">
          <div class="tv-entry-top">
            <span class="tv-entry-id">${escapeHtml(e.id)}</span>
            <span class="tv-entry-badges">
              ${previewBadge}
              <span class="tv-badge ${statusCls}">${escapeHtml(e.status)}</span>
            </span>
          </div>
          <div class="tv-entry-title">${escapeHtml(e.title)}</div>
          <div class="tv-entry-summary">${escapeHtml(e.summary)}</div>
        </button>
      `;
    })
    .join('');
}

function renderInspectorForDemo(spec) {
  const actions = spec?.actions || [];
  const controls = spec?.controls || [];
  const editable = spec?.type === 'fragment' ? spec.fragmentShader : (spec?.editableShader || '');

  state.paramValues = {};
  for (const ctrl of controls) {
    state.paramValues[ctrl.key] = ctrl.defaultValue;
  }

  if (actions.length) {
    els.actionsSection.hidden = false;
    els.actions.innerHTML = actions
      .map((a) => `<button type="button" class="ui-btn ui-btn--sm ${a.primary ? 'ui-btn--primary' : ''}" data-action="${escapeHtml(a.id)}">${escapeHtml(a.label)}</button>`)
      .join('');
  } else {
    els.actionsSection.hidden = true;
    els.actions.innerHTML = '';
  }

  if (controls.length) {
    els.controlsSection.hidden = false;
    els.controls.innerHTML = controls
      .map((c) => `
        <div class="tv-control-row">
          <div class="tv-control-head">
            <label for="ctrl-${escapeHtml(c.key)}">${escapeHtml(c.label)}</label>
            <output id="out-${escapeHtml(c.key)}">${Number(c.defaultValue).toFixed(c.precision ?? 2)}${escapeHtml(c.unit || '')}</output>
          </div>
          <input
            id="ctrl-${escapeHtml(c.key)}"
            class="tv-range"
            type="range"
            min="${c.min}"
            max="${c.max}"
            step="${c.step}"
            value="${c.defaultValue}"
            data-key="${escapeHtml(c.key)}"
            data-precision="${c.precision ?? 2}"
            data-unit="${escapeHtml(c.unit || '')}"
          />
        </div>
      `)
      .join('');
  } else {
    els.controlsSection.hidden = true;
    els.controls.innerHTML = '';
  }

  if (editable) {
    defaultEditableShader = editable;
    els.shaderEditor.value = editable;
    els.shaderStatus.textContent = 'GLSL 编译正常 · 修改后按 Ctrl+Enter 或点击「热编译」';
    els.shaderStatus.classList.remove('is-error');
    state.lastCompileError = null;
    toggleOverlayMotion(null, els.shaderSection, true);
  } else {
    defaultEditableShader = '';
    els.shaderEditor.value = '';
    toggleOverlayMotion(null, els.shaderSection, false);
  }

  els.labEmpty.hidden = Boolean(actions.length || controls.length || editable);
}

let tvTabAnimTimer = 0;
function setActiveTab(tabKey) {
  state.activeTab = tabKey;
  for (const btn of els.tabs) {
    const active = btn.dataset.tab === tabKey;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  const activePanel = tabKey === 'lab' ? els.panelLab : els.panelDoc;
  els.panelLab.hidden = tabKey !== 'lab';
  els.panelDoc.hidden = tabKey !== 'doc';
  if (tvTabAnimTimer) {
    window.clearTimeout(tvTabAnimTimer);
    tvTabAnimTimer = 0;
  }
  if (activePanel) {
    activePanel.classList.remove('is-entering');
    void activePanel.offsetWidth;
    activePanel.classList.add('is-entering');
    tvTabAnimTimer = window.setTimeout(() => {
      tvTabAnimTimer = 0;
      activePanel.classList.remove('is-entering');
    }, 240);
  }
}

function renderDocHero(entry) {
  const sourcesHtml = (entry.sourcePaths || []).length
    ? `<div class="tv-source-chips">${entry.sourcePaths.map((p) => `<span class="tv-source-chip">${escapeHtml(p)}</span>`).join('')}</div>`
    : '';
  const relatedButtons = (entry.relatedIds || [])
    .map((rid) => {
      const target = state.entries.find((x) => x.id === rid);
      if (!target) return '';
      return `<button type="button" class="ui-btn ui-btn--sm ${target.previewType !== 'none' ? 'ui-btn--primary' : ''}" data-jump-id="${escapeHtml(rid)}">${escapeHtml(rid)} · ${escapeHtml(target.title.slice(0, 18))}</button>`;
    })
    .join('');

  els.docHero.innerHTML = `
    <div class="tv-doc-hero-card">
      <span class="ui-eyebrow">${escapeHtml(entry.id)} · ${escapeHtml(entry.category)} · ${escapeHtml(entry.status)}</span>
      <h2>${escapeHtml(entry.title)}</h2>
      <p>${escapeHtml(entry.summary)}</p>
      ${sourcesHtml}
      ${relatedButtons ? `<div class="tv-actions">${relatedButtons}</div>` : ''}
    </div>
  `;
}

async function selectEntry(id, { pushUrl = true } = {}) {
  const entry = state.entries.find((e) => e.id === id);
  if (!entry) return;
  state.selectedId = entry.id;
  filterEntries();

  if (pushUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set('id', entry.id);
    window.history.replaceState(null, '', url.toString());
  }

  els.cost.textContent = entry.costRating || '--';
  els.entryMeta.innerHTML = `
    <span class="tv-entry-id">${escapeHtml(entry.id)}</span>
    <span>分类：${escapeHtml(entry.category)}</span>
    <span>状态：${escapeHtml(entry.status)}</span>
    <span>适用：${escapeHtml((entry.targets || []).join(' · '))}</span>
  `;

  els.relatedLinks.innerHTML = (entry.relatedIds || [])
    .map((rid) => `<button type="button" class="tv-chip" data-jump-id="${escapeHtml(rid)}">关联 ${escapeHtml(rid)}</button>`)
    .join('');

  // 加载同源 Markdown 归档说明
  const relDoc = entry.docPath.replace(/^docs\/技术资料库\//, '');
  const encodedDoc = relDoc.split('/').map(encodeURIComponent).join('/');
  els.markdown.innerHTML = '<p>正在加载归档文档…</p>';
  fetch(`/tech-vault-docs/${encodedDoc}`)
    .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((md) => {
      if (state.selectedId === entry.id) {
        els.markdown.innerHTML = renderMarkdown(md);
      }
    })
    .catch((err) => {
      if (state.selectedId === entry.id) {
        els.markdown.innerHTML = `<p>无法加载归档文档：${escapeHtml(err.message)}</p>`;
      }
    });

  // 清理旧 Demo 并挂载新 Demo
  disposeActiveDemo();
  els.canvas.hidden = true;
  els.domStage.hidden = true;
  els.docHero.hidden = true;

  if (entry.previewType === 'none' || !entry.demoPath) {
    renderInspectorForDemo(null);
    renderDocHero(entry);
    els.docHero.hidden = false;
    els.stageCaption.textContent = `${entry.id} · 归档档案（右侧可阅完整文档，或点关联卡片直达活体 Demo）`;
    els.dc.textContent = '0';
    els.size.textContent = 'DOM';
    setActiveTab('doc');
    return;
  }

  setActiveTab('lab');
  try {
    const modUrl = `/${entry.demoPath.split('/').map(encodeURIComponent).join('/')}`;
    const mod = await import(modUrl);
    const spec = mod.default;
    activeDemoSpec = spec;
    renderInspectorForDemo(spec);

    if (spec.type === 'fragment') {
      els.canvas.hidden = false;
      ensureSharedRenderer();
      resizeSharedRenderer();
      activeDemoHandle = mountFragmentDemo(spec);
      els.stageCaption.textContent = spec.caption || `${entry.id} · 2D 片元 Shader 沙盒（移动鼠标交互，右侧支持 GLSL 热编译）`;
    } else if (spec.type === 'three') {
      els.canvas.hidden = false;
      const renderer = ensureSharedRenderer();
      resizeSharedRenderer();
      activeDemoHandle = spec.mount({
        THREE,
        renderer,
        canvas: els.canvas,
        palettes: PALETTES,
        getState: () => state,
        testCompileFragmentShader,
      });
      els.stageCaption.textContent = spec.caption || `${entry.id} · 3D Three.js 活体沙盒（拖拽旋转 / 滚轮缩放）`;
    } else if (spec.type === 'dom') {
      els.domStage.hidden = false;
      activeDemoHandle = spec.mount(els.domStage, {
        palettes: PALETTES,
        getState: () => state,
        notify: showToast,
      });
      els.stageCaption.textContent = spec.caption || `${entry.id} · 交互组件活体沙盒`;
      els.size.textContent = 'DOM';
    }
  } catch (err) {
    console.error('[tech-vault] failed to mount demo:', err);
    els.docHero.hidden = false;
    els.docHero.innerHTML = `<div class="tv-doc-hero-card"><h2>Demo 加载失败</h2><p>${escapeHtml(err.message || String(err))}</p></div>`;
  }
}

function applyEditedShader() {
  if (!activeDemoHandle?.rebuildShader) return;
  const code = els.shaderEditor.value;
  const result = activeDemoHandle.rebuildShader(code);
  if (result?.ok) {
    state.lastCompileError = null;
    els.shaderStatus.textContent = `热编译成功（${new Date().toLocaleTimeString()}）`;
    els.shaderStatus.classList.remove('is-error');
    showToast('GLSL 热编译已生效');
  } else {
    state.lastCompileError = result?.log || '编译失败';
    els.shaderStatus.textContent = state.lastCompileError;
    els.shaderStatus.classList.add('is-error');
  }
}

function startMainLoop() {
  const tick = (now) => {
    rafId = window.requestAnimationFrame(tick);
    if (document.hidden) {
      lastFrameTime = now;
      return;
    }
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameTime) / 1000));
    lastFrameTime = now;

    if (activeDemoHandle?.update) {
      activeDemoHandle.update(dt, state);
      const stats = activeDemoHandle.getStats?.();
      if (stats && typeof stats.drawCalls === 'number') {
        state.lastDrawCalls = stats.drawCalls;
        els.dc.textContent = String(stats.drawCalls);
      }
    }

    fpsAccFrames += 1;
    if (now - fpsAccStart >= 450) {
      const fps = Math.round((fpsAccFrames * 1000) / (now - fpsAccStart));
      state.lastFps = fps;
      els.fps.textContent = String(fps);
      fpsAccFrames = 0;
      fpsAccStart = now;
    }
  };
  rafId = window.requestAnimationFrame(tick);
}

function bindEvents() {
  els.search.addEventListener('input', () => {
    state.query = els.search.value;
    filterEntries();
  });

  els.catFilters.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cat]');
    if (!btn) return;
    state.category = btn.dataset.cat;
    renderFilterChips();
    filterEntries();
  });

  els.statusFilters.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-status]');
    if (!btn) return;
    state.status = btn.dataset.status;
    renderFilterChips();
    filterEntries();
  });

  els.entryList.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-id]');
    if (!btn) return;
    selectEntry(btn.dataset.id);
  });

  document.addEventListener('click', (ev) => {
    const jump = ev.target.closest('[data-jump-id]');
    if (!jump) return;
    state.category = '全部';
    state.status = '全部';
    state.query = '';
    els.search.value = '';
    renderFilterChips();
    selectEntry(jump.dataset.jumpId);
  });

  els.resSeg.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-res]');
    if (!btn) return;
    state.resolutionMode = btn.dataset.res;
    for (const b of els.resSeg.querySelectorAll('.tv-seg-btn')) {
      b.classList.toggle('is-active', b === btn);
    }
    resizeSharedRenderer();
    activeDemoHandle?.onResize?.();
  });

  els.paletteSeg.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-palette]');
    if (!btn) return;
    state.paletteKey = btn.dataset.palette;
    for (const b of els.paletteSeg.querySelectorAll('.tv-seg-btn')) {
      b.classList.toggle('is-active', b === btn);
    }
    activeDemoHandle?.onThemeChange?.(PALETTES[state.paletteKey]);
  });

  els.bgSeg.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-bg]');
    if (!btn) return;
    state.bgMode = btn.dataset.bg;
    els.viewport.dataset.bg = state.bgMode;
    for (const b of els.bgSeg.querySelectorAll('.tv-seg-btn')) {
      b.classList.toggle('is-active', b === btn);
    }
  });

  els.bloomToggle.addEventListener('click', () => {
    state.bloomEnabled = !state.bloomEnabled;
    els.bloomToggle.setAttribute('aria-pressed', String(state.bloomEnabled));
    els.bloomToggle.textContent = `Bloom 模拟: ${state.bloomEnabled ? '开' : '关'}`;
  });

  for (const btn of els.tabs) {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab));
  }

  els.actions.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn) return;
    activeDemoHandle?.onAction?.(btn.dataset.action);
  });

  els.controls.addEventListener('input', (ev) => {
    const input = ev.target.closest('input[data-key]');
    if (!input) return;
    const key = input.dataset.key;
    const val = Number(input.value);
    state.paramValues[key] = val;
    const out = document.getElementById(`out-${key}`);
    if (out) {
      out.textContent = `${val.toFixed(Number(input.dataset.precision || 2))}${input.dataset.unit || ''}`;
    }
    activeDemoHandle?.onParamChange?.(key, val, state.paramValues);
  });

  els.copyParams.addEventListener('click', async () => {
    const payload = JSON.stringify({
      id: state.selectedId,
      resolutionMode: state.resolutionMode,
      palette: state.paletteKey,
      bloomEnabled: state.bloomEnabled,
      params: state.paramValues,
    }, null, 2);
    try {
      await navigator.clipboard.writeText(payload);
      showToast('已复制当前参数 JSON');
    } catch {
      showToast('剪贴板不可用，已输出到控制台');
      console.log(payload);
    }
  });

  els.shaderApply.addEventListener('click', applyEditedShader);
  els.shaderEditor.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      applyEditedShader();
    }
  });

  els.shaderReset.addEventListener('click', () => {
    if (!defaultEditableShader) return;
    els.shaderEditor.value = defaultEditableShader;
    applyEditedShader();
    showToast('已重置为默认 GLSL');
  });

  els.shaderCopy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(els.shaderEditor.value);
      showToast('已复制 GLSL 片元代码');
    } catch {
      showToast('剪贴板不可用');
    }
  });

  els.canvas.addEventListener('pointermove', (ev) => {
    const rect = els.canvas.getBoundingClientRect();
    pointerNdc.set(
      (ev.clientX - rect.left) / Math.max(1, rect.width),
      1 - (ev.clientY - rect.top) / Math.max(1, rect.height),
    );
  });

  window.addEventListener('resize', () => {
    resizeSharedRenderer();
    activeDemoHandle?.onResize?.();
  });

  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(rafId);
    disposeActiveDemo();
    sharedRenderer?.dispose();
  });
}

function syncMotionPrefFromStorage(incoming = null) {
  const prefs = incoming || loadUiPrefs();
  document.documentElement.dataset.uiMotion = prefs.motionLevel || 'spring';
}

async function boot() {
  syncMotionPrefFromStorage();
  window.addEventListener('scv-ui-prefs-change', (e) => syncMotionPrefFromStorage(e?.detail));
  window.addEventListener('storage', (e) => {
    if (!e || e.key === null || e.key === UI_PREF_STORAGE_KEY) syncMotionPrefFromStorage();
  });

  bindEvents();
  const resFlip = enhanceSegmentedFlip(els.resSeg);
  const palFlip = enhanceSegmentedFlip(els.paletteSeg);
  const bgFlip = enhanceSegmentedFlip(els.bgSeg);
  const tabsFlip = enhanceSegmentedFlip(els.tabsWrap);
  resFlip?.update();
  palFlip?.update();
  bgFlip?.update();
  tabsFlip?.update();

  const res = await fetch('/tech-vault-docs/%E7%B4%A2%E5%BC%95.json');
  if (!res.ok) {
    throw new Error(`索引加载失败 (HTTP ${res.status})`);
  }
  state.indexData = await res.json();
  state.entries = state.indexData.entries || [];
  renderFilterChips();
  filterEntries();

  const reqId = new URLSearchParams(window.location.search).get('id');
  const firstId = state.entries.some((e) => e.id === reqId)
    ? reqId
    : (state.entries[0]?.id || null);

  if (firstId) {
    await selectEntry(firstId, { pushUrl: false });
  }
  startMainLoop();

  // 暴露只读与受控测试句柄（方便自动化回归验证）
  window.__SCAV_TECH_VAULT__ = Object.freeze({
    getState: () => ({
      selectedId: state.selectedId,
      entryCount: state.entries.length,
      motionLevel: document.documentElement.dataset.uiMotion || 'spring',
      resolutionMode: state.resolutionMode,
      paletteKey: state.paletteKey,
      bloomEnabled: state.bloomEnabled,
      webglContextCount: state.webglContextCount,
      lastDrawCalls: state.lastDrawCalls,
      lastCanvasSize: state.lastCanvasSize,
      lastCompileError: state.lastCompileError,
      paramValues: { ...state.paramValues },
    }),
    selectEntry: (id) => selectEntry(id),
    setResolutionMode: (mode) => {
      const btn = els.resSeg.querySelector(`[data-res="${mode}"]`);
      btn?.click();
    },
    setPalette: (pal) => {
      const btn = els.paletteSeg.querySelector(`[data-palette="${pal}"]`);
      btn?.click();
    },
    triggerAction: (actionId) => activeDemoHandle?.onAction?.(actionId),
    compileShader: (src) => {
      els.shaderEditor.value = src;
      applyEditedShader();
      return state.lastCompileError === null;
    },
  });
}

boot().catch((err) => {
  console.error('[tech-vault] boot failed:', err);
  els.entryList.innerHTML = `<div class="tv-empty-hint">初始化失败：${escapeHtml(err.message || String(err))}</div>`;
});
