/**
 * Scavenger 无线电音频库活体试听工作台前端应用（radio-vault-v1 · Code SSOT V2.3）。
 */

import {
  bindUiSelect,
  createEscStack,
  enhanceSegmentedFlip,
} from '/ui/交互控件.mjs';
import { RadioVaultPlayer } from './电台混音引擎.mjs';

const INDEX_URL = `/radio-vault-docs/${encodeURIComponent('索引.json')}`;
const STATUS_URL = '/api/radio-vault/status';

const CATEGORY_LABELS = {
  all: '全部类别',
  selection: '点选回执',
  maneuver: '机动回执',
  airlift: '空运报话',
  report: '战况与告警',
  outcome: '指令结果',
};

const PHASE_LABELS = {
  all: '全部批次',
  '第1轮-已接入v002': '第1轮 · v002已上线 (12)',
  '第2轮-战况与告警': '第2轮 · 战况告警 (12)',
  '第3轮-机动与结果': '第3轮 · 机动结果 (26)',
};

function encodeRelPath(prefix, relPath) {
  const parts = String(relPath || '')
    .split('/')
    .filter(Boolean)
    .map(p => encodeURIComponent(p));
  return `${prefix}/${parts.join('/')}`;
}

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function fmtSec(sec) {
  return `${Number(sec || 0).toFixed(2)}s`;
}

function normQuery(str) {
  return String(str || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .trim();
}

const state = {
  index: null,
  localReady: false,
  activeView: 'entries',
  phase: 'all',
  category: 'all',
  voice: 'all',
  reviewStatus: 'all',
  sort: 'library',
  query: '',
  mixVariantOverride: 'default',
  queueRunning: false,
  queueToken: 0,
  queueMode: 'mix',
};

const dom = {
  eyebrow: document.getElementById('rv-eyebrow'),
  verBadge: document.getElementById('rv-vault-ver'),
  countBadge: document.getElementById('rv-count-badge'),
  localBadge: document.getElementById('rv-local-badge'),
  runtimeBadge: document.getElementById('rv-runtime-badge'),
  viewTabs: document.getElementById('rv-view-tabs'),
  search: document.getElementById('rv-search'),
  phaseFilters: document.getElementById('rv-phase-filters'),
  categoryFilters: document.getElementById('rv-category-filters'),
  statusFilters: document.getElementById('rv-status-filters'),
  voiceSelect: document.getElementById('rv-voice-select'),
  voiceMenu: document.getElementById('rv-voice-menu'),
  sortSelect: document.getElementById('rv-sort-select'),
  variantSeg: document.getElementById('rv-variant-seg'),
  volRange: document.getElementById('rv-vol-range'),
  volVal: document.getElementById('rv-vol-val'),
  queueBtn: document.getElementById('rv-queue-btn'),
  stopAllBtn: document.getElementById('rv-stop-all-btn'),
  resetBtn: document.getElementById('rv-reset-filters'),
  entryOnlyControls: document.getElementById('rv-entry-only-controls'),
  resultSummary: document.getElementById('rv-result-summary'),
  nowPlaying: document.getElementById('rv-now-playing'),
  grid: document.getElementById('rv-grid'),
};

const escStack = createEscStack();
let voiceSelectHandle = null;
let sortSelectHandle = null;
let viewTabsFlip = null;
let variantSegFlip = null;

function updateCardProgressUi(evt) {
  if (!evt) return;
  if (evt.active || evt.statusText) {
    dom.nowPlaying.textContent = evt.statusText
      ? `${evt.key} · ${evt.statusText}${evt.duration ? ` (${fmtSec(evt.elapsed)} / ${fmtSec(evt.duration)})` : ''}`
      : '频道空闲';
  } else {
    dom.nowPlaying.textContent = '频道空闲';
  }
  const cards = dom.grid.querySelectorAll('[data-card-key]');
  for (const card of cards) {
    const matched = card.dataset.cardKey === evt.key;
    card.classList.toggle('is-playing', Boolean(matched && evt.active));
    const statusEl = card.querySelector('[data-card-status]');
    const barEl = card.querySelector('[data-card-progress]');
    const btns = card.querySelectorAll('[data-play-mode]');
    for (const btn of btns) {
      const isThisBtn = matched && evt.active && btn.dataset.playMode === evt.mode;
      btn.classList.toggle('is-active', isThisBtn);
      btn.textContent = isThisBtn ? '■ 停止' : btn.dataset.idleLabel;
    }
    if (matched) {
      if (statusEl) statusEl.textContent = evt.statusText || '';
      if (barEl) {
        const pct = evt.duration > 0 ? Math.min(100, (evt.elapsed / evt.duration) * 100) : 0;
        barEl.style.width = `${evt.active || evt.finishedNaturally ? pct : 0}%`;
      }
    } else {
      if (statusEl && statusEl.textContent) statusEl.textContent = '';
      if (barEl) barEl.style.width = '0%';
    }
  }
}

const player = new RadioVaultPlayer({ onStateChange: updateCardProgressUi });

function getFilteredEntries() {
  const all = state.index?.entries || [];
  const terms = normQuery(state.query).split(/\s+/).filter(Boolean);
  const filtered = all.filter(item => {
    if (state.phase !== 'all' && item.runtimePhase !== state.phase) return false;
    if (state.category !== 'all' && item.category !== state.category) return false;
    if (state.voice !== 'all' && item.voice !== state.voice) return false;
    if (state.reviewStatus !== 'all' && item.reviewStatus !== state.reviewStatus) return false;
    if (terms.length) {
      const hay = normQuery([
        item.id,
        item.event,
        item.speaker,
        item.trigger,
        item.english,
        item.chinese,
        item.voice,
        item.runtimePhase,
      ].join(' '));
      if (!terms.every(t => hay.includes(t))) return false;
    }
    return true;
  });

  if (state.sort === 'dry-asc') {
    filtered.sort((a, b) => a.dryDurationSec - b.dryDurationSec);
  } else if (state.sort === 'dry-desc') {
    filtered.sort((a, b) => b.dryDurationSec - a.dryDurationSec);
  } else if (state.sort === 'radio-desc') {
    filtered.sort((a, b) => b.estimatedRadioDurationSec - a.estimatedRadioDurationSec);
  }
  return filtered;
}

function renderFilterButtons() {
  const entries = state.index?.entries || [];
  const phaseCounts = new Map([['all', entries.length]]);
  const catCounts = new Map([['all', entries.length]]);
  const statusCounts = new Map([['all', entries.length]]);
  for (const e of entries) {
    phaseCounts.set(e.runtimePhase, (phaseCounts.get(e.runtimePhase) || 0) + 1);
    catCounts.set(e.category, (catCounts.get(e.category) || 0) + 1);
    statusCounts.set(e.reviewStatus, (statusCounts.get(e.reviewStatus) || 0) + 1);
  }

  dom.phaseFilters.innerHTML = Object.entries(PHASE_LABELS)
    .map(([val, label]) => `
      <button type="button" class="rv-chip ${state.phase === val ? 'is-active' : ''}" data-phase="${escapeHtml(val)}">
        <span>${escapeHtml(label)}</span>
      </button>
    `)
    .join('');

  dom.categoryFilters.innerHTML = Object.entries(CATEGORY_LABELS)
    .map(([val, label]) => `
      <button type="button" class="rv-chip ${state.category === val ? 'is-active' : ''}" data-cat="${escapeHtml(val)}">
        <span>${escapeHtml(label)}</span>
        <small>${catCounts.get(val) || 0}</small>
      </button>
    `)
    .join('');

  const idxStatuses = state.index?.statuses?.length
    ? state.index.statuses
    : ['已试听通过', '已技术核验', '待复核'];
  const statuses = [
    ['all', '全部审核状态'],
    ...idxStatuses.map(s => [s, s]),
  ];
  dom.statusFilters.innerHTML = statuses
    .map(([val, label]) => `
      <button type="button" class="rv-chip ${state.reviewStatus === val ? 'is-active' : ''}" data-rstatus="${escapeHtml(val)}">
        <span>${escapeHtml(label)}</span>
        <small>${statusCounts.get(val) || 0}</small>
      </button>
    `)
    .join('');
}

function renderEntriesView() {
  const rows = getFilteredEntries();
  dom.resultSummary.textContent = `显示 ${rows.length} / ${(state.index?.entries || []).length} 条报话`;
  if (!rows.length) {
    dom.grid.innerHTML = `
      <div class="rv-empty ui-pod">
        <p>没有匹配当前筛选条件的报话条目。</p>
        <button type="button" class="ui-btn ui-btn--sm ui-btn--primary" id="rv-empty-reset">清空全部筛选</button>
      </div>
    `;
    return;
  }

  const voiceMap = new Map((state.index?.voices || []).map(v => [v.id, v]));
  const silRule = state.index?.radio?.durationRules?.silence_max_ms || {};
  const maxLead = Number(silRule.leading ?? 100);
  const maxTrail = Number(silRule.trailing ?? 150);
  const maxInternal = Number(silRule.internal ?? 250);

  dom.grid.innerHTML = rows.map(item => {
    const vInfo = voiceMap.get(item.voice);
    const sil = item.silenceStats || {};
    const leadMs = Number(sil.leadingMs || 0);
    const trailMs = Number(sil.trailingMs || 0);
    const internalMs = Number(sil.maxInternalMs || 0);
    const silWarn = leadMs > maxLead || trailMs > maxTrail || internalMs > maxInternal;
    const internalTip = internalMs > maxInternal ? ` · 句内 ${internalMs}ms` : '';
    const isLive = item.runtimeVersion === 'v002' || item.runtimeVersion === 'v001';
    const dryDisabled = state.localReady ? '' : 'disabled title="本机未挂载 local-data/无线电音频库"';
    const v2Btn = item.runtimeVersion === 'v002' && item.runtimeFile
      ? `<button type="button" class="ui-btn ui-btn--sm" data-play-mode="v002" data-idle-label="▶ v002 线上">▶ v002 线上</button>`
      : '';
    const v1Rel = item.runtimeV1File || (item.runtimeVersion === 'v001' ? item.runtimeFile : null);
    const v1Btn = v1Rel
      ? `<button type="button" class="ui-btn ui-btn--sm" data-play-mode="v001" data-idle-label="▶ v001 对照">▶ v001 对照</button>`
      : '';

    return `
      <article class="rv-card ui-pod" data-card-key="${escapeHtml(item.event)}" data-entry-id="${escapeHtml(item.id)}">
        <div class="rv-card-head">
          <div class="rv-card-title">
            <span class="rv-id-tag">${escapeHtml(item.id)}</span>
            <h3>${escapeHtml(item.event)}</h3>
          </div>
          <div class="rv-badges">
            <span class="rv-badge ${isLive ? 'rv-badge--live' : ''}">${escapeHtml(item.runtimePhase)}</span>
            <span class="rv-badge ${item.reviewStatus === '已试听通过' ? 'rv-badge--ok' : ''}">${escapeHtml(item.reviewStatus)}</span>
            <span class="rv-badge rv-badge--mono">${escapeHtml(item.mixVariant || 'v001')}</span>
          </div>
        </div>

        <p class="rv-trigger">
          <strong>${escapeHtml(item.speaker)}</strong>
          <span class="rv-sep">·</span>
          <span>${escapeHtml(vInfo?.name || item.voice)}</span>
          <span class="rv-sep">·</span>
          <span>${escapeHtml(item.trigger)}</span>
        </p>

        <div class="rv-lines">
          <div class="rv-en">${escapeHtml(item.english)}</div>
          <div class="rv-zh">${escapeHtml(item.chinese)}</div>
        </div>

        <div class="rv-metrics">
          <span>干声 <strong>${fmtSec(item.dryDurationSec)}</strong></span>
          <span>电台 <strong>${fmtSec(item.runtimeDurationSec ?? item.estimatedRadioDurationSec)}</strong></span>
          <span class="${silWarn ? 'rv-warn-text' : ''}">首尾静音 <strong>${leadMs}/${trailMs}ms${internalTip}</strong></span>
          <span>配置 <strong>${escapeHtml(item.profile)}</strong></span>
        </div>

        <div class="rv-progress-track"><div class="rv-progress-fill" data-card-progress></div></div>

        <div class="rv-card-actions">
          <button type="button" class="ui-btn ui-btn--sm" data-play-mode="dry" data-idle-label="▶ 干声" ${dryDisabled}>▶ 干声</button>
          <button type="button" class="ui-btn ui-btn--sm ui-btn--primary" data-play-mode="mix" data-idle-label="▶ 电台混音" ${dryDisabled}>▶ 电台混音</button>
          ${v2Btn}
          ${v1Btn}
          <span class="rv-card-status" data-card-status></span>
        </div>

        <details class="rv-details">
          <summary>指纹与存储详情</summary>
          <dl class="rv-dl">
            <dt>干声路径</dt><dd><code>${escapeHtml(item.dryRelPath)}</code></dd>
            <dt>干声 SHA-256</dt><dd><code>${escapeHtml(item.drySha256)}</code></dd>
            <dt>干声规格</dt><dd>${item.sampleRateHz} Hz · ${item.channels}ch · ${item.frames} 帧 · ${item.dryBytes} B</dd>
            ${item.runtimeVersion === 'v002' && item.runtimeFile ? `<dt>v002 成片</dt><dd><code>${escapeHtml(item.runtimeFile)}</code></dd>` : ''}
            ${v1Rel ? `<dt>v001 对照</dt><dd><code>${escapeHtml(v1Rel)}</code></dd>` : ''}
          </dl>
        </details>
      </article>
    `;
  }).join('');
}

function renderVoicesView() {
  const voices = state.index?.voices || [];
  const entries = state.index?.entries || [];
  dom.resultSummary.textContent = `共 ${voices.length} 套声线母版`;
  dom.grid.innerHTML = voices.map(v => {
    const count = entries.filter(e => e.voice === v.id).length;
    const dryDisabled = state.localReady ? '' : 'disabled';
    return `
      <article class="rv-card ui-pod" data-card-key="${escapeHtml(v.id)}">
        <div class="rv-card-head">
          <div class="rv-card-title">
            <span class="rv-id-tag">${escapeHtml(v.id)}</span>
            <h3>${escapeHtml(v.name)}</h3>
          </div>
          <span class="rv-badge rv-badge--live">${count} 条报话</span>
        </div>
        <p class="rv-trigger">${escapeHtml(v.direction)}</p>
        <div class="rv-metrics">
          <span>参考时长 <strong>${fmtSec(v.durationSec)}</strong></span>
          <span>采样率 <strong>${v.sampleRateHz} Hz</strong></span>
          <span>体积 <strong>${(v.bytes / 1024).toFixed(1)} KB</strong></span>
        </div>
        <div class="rv-progress-track"><div class="rv-progress-fill" data-card-progress></div></div>
        <div class="rv-card-actions">
          <button type="button" class="ui-btn ui-btn--sm ui-btn--primary" data-play-mode="voice-master" data-idle-label="▶ 试听声线母版" ${dryDisabled}>▶ 试听声线母版</button>
          <button type="button" class="ui-btn ui-btn--sm" data-filter-voice="${escapeHtml(v.id)}">查看名下 ${count} 条报话</button>
          <span class="rv-card-status" data-card-status></span>
        </div>
        <details class="rv-details">
          <summary>母版校验摘要</summary>
          <dl class="rv-dl">
            <dt>路径</dt><dd><code>${escapeHtml(v.dryRelPath)}</code></dd>
            <dt>SHA-256</dt><dd><code>${escapeHtml(v.sha256)}</code></dd>
          </dl>
        </details>
      </article>
    `;
  }).join('');
}

function renderEffectsView() {
  const effects = state.index?.effects || [];
  const radio = state.index?.radio || {};
  dom.resultSummary.textContent = `共 ${effects.length} 项自研电台效果（${state.index?.effectsSource || 'scavenger-synth-v2'} · 零外部 Demo 采样）`;

  const effectCards = effects.map(eff => {
    const disabled = state.localReady ? '' : 'disabled';
    return `
      <article class="rv-card ui-pod" data-card-key="${escapeHtml(eff.id)}">
        <div class="rv-card-head">
          <div class="rv-card-title">
            <span class="rv-id-tag">${escapeHtml(eff.id)}</span>
            <h3>${escapeHtml(eff.name)}</h3>
          </div>
          <span class="rv-badge rv-badge--ok">${escapeHtml(eff.origin)}</span>
        </div>
        <p class="rv-trigger">${escapeHtml(eff.use)}</p>
        <div class="rv-metrics">
          <span>时长 <strong>${fmtSec(eff.durationSec)}</strong></span>
          <span>采样率 <strong>${eff.sampleRateHz} Hz</strong></span>
          <span>体积 <strong>${(eff.bytes / 1024).toFixed(1)} KB</strong></span>
        </div>
        <div class="rv-progress-track"><div class="rv-progress-fill" data-card-progress></div></div>
        <div class="rv-card-actions">
          <button type="button" class="ui-btn ui-btn--sm ui-btn--primary" data-play-mode="effect" data-idle-label="▶ 试听单效" ${disabled}>▶ 试听单效</button>
          <span class="rv-card-status" data-card-status></span>
        </div>
        <details class="rv-details">
          <summary>文件与校验摘要</summary>
          <dl class="rv-dl">
            <dt>路径</dt><dd><code>${escapeHtml(eff.relPath)}</code></dd>
            <dt>SHA-256</dt><dd><code>${escapeHtml(eff.sha256)}</code></dd>
          </dl>
        </details>
      </article>
    `;
  }).join('');

  const profiles = radio.profiles || {};
  const recipeCard = `
    <article class="rv-card rv-card--wide ui-pod">
      <div class="rv-card-head">
        <div class="rv-card-title">
          <span class="rv-id-tag">DSP</span>
          <h3>实时电台混音配方与时序（48 kHz · 3 阶 SOS 双向零相位滤波 440–2650 Hz）</h3>
        </div>
        <span class="rv-badge rv-badge--live">target RMS ${radio.voiceFilter?.target_rms_dbfs} dBFS · peak ${radio.voiceFilter?.peak_dbfs} dBFS</span>
      </div>
      <div class="rv-recipe-grid">
        <div>
          <h4>公共时间轴</h4>
          <ul class="rv-recipe-list">
            <li>按键开台（key_on）：<code>${radio.keyOnAtMs} ms</code></li>
            <li>接通音与底噪起音：<code>${radio.connectToneAtMs} ms</code>（开口前 ${radio.connectToneGapMs} ms 淡出）</li>
            <li>开台短杂音（仅 report）：<code>${radio.staticAtMs} ms</code></li>
            <li>收台静噪尾气（key_off）：人声结束后 <code>${radio.keyOffAfterVoiceMs} ms</code></li>
          </ul>
        </div>
        <div>
          <h4>两类配置（reply vs report）</h4>
          <ul class="rv-recipe-list">
            <li><strong>单位回执（reply）</strong>：前导 <code>${profiles.reply?.lead_ms} ms</code> · 收尾 <code>${profiles.reply?.tail_ms} ms</code></li>
            <li><strong>战况报话（report）</strong>：前导 <code>${profiles.report?.lead_ms} ms</code> · 收尾 <code>${profiles.report?.tail_ms} ms</code></li>
            <li><strong>v002 增强变体</strong>：提高开台/收台与静噪尾气清晰度（全部战况报告 report 与旋翼停止/到位启用）</li>
          </ul>
        </div>
      </div>
    </article>
  `;

  dom.grid.innerHTML = effectCards + recipeCard;
}

function syncQueueButtonState() {
  if (state.queueRunning) {
    dom.queueBtn.disabled = false;
    dom.queueBtn.title = '停止连续试听';
    return;
  }
  if (state.activeView !== 'entries') {
    dom.queueBtn.disabled = true;
    dom.queueBtn.title = '请切换到报话台词库视图后使用连续试听';
    return;
  }
  if (state.localReady) {
    const cnt = getFilteredEntries().length;
    dom.queueBtn.disabled = cnt === 0;
    dom.queueBtn.title = cnt ? '' : '当前筛选列表为空';
  } else {
    const playable = getFilteredEntries().filter(item => Boolean(item.runtimeFile)).length;
    dom.queueBtn.disabled = playable === 0;
    dom.queueBtn.title = playable
      ? `本地干声离线，将连续试听 ${playable} 条已上线成片`
      : '当前列表无离线可播成片';
  }
}

function renderActiveView() {
  const isEntries = state.activeView === 'entries';
  dom.entryOnlyControls.hidden = !isEntries;
  if (isEntries) {
    renderFilterButtons();
    renderEntriesView();
  } else if (state.activeView === 'voices') {
    renderVoicesView();
  } else {
    renderEffectsView();
  }
  syncQueueButtonState();
  const lastEvt = player.getLastState();
  if (lastEvt?.active) updateCardProgressUi(lastEvt);
}

function switchView(viewName, { stopPlayback = true } = {}) {
  state.queueRunning = false;
  state.queueToken += 1;
  dom.queueBtn.textContent = '连续试听当前列表';
  if (stopPlayback) {
    player.stop();
    dom.nowPlaying.textContent = '频道空闲';
  }
  state.activeView = viewName;
  for (const b of dom.viewTabs.querySelectorAll('[data-view]')) {
    const active = b.dataset.view === viewName;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  }
  viewTabsFlip?.update?.();
  renderActiveView();
}

async function handleCardPlay(cardKey, mode) {
  const index = state.index;
  if (!index) return;
  try {
    if (mode === 'dry') {
      const entry = index.entries.find(e => e.event === cardKey);
      if (!entry) return;
      await player.playSingleUrl({
        key: cardKey,
        mode,
        url: encodeRelPath('/radio-vault-local', entry.dryRelPath),
        statusLabel: '播放干声',
      });
    } else if (mode === 'v002') {
      const entry = index.entries.find(e => e.event === cardKey);
      if (!entry?.runtimeFile) return;
      await player.playSingleUrl({
        key: cardKey,
        mode,
        url: `/${entry.runtimeFile}`,
        statusLabel: '播放 v002 线上成片',
      });
    } else if (mode === 'v001') {
      const entry = index.entries.find(e => e.event === cardKey);
      const v1Path = entry?.runtimeV1File || (entry?.runtimeVersion === 'v001' ? entry?.runtimeFile : null);
      if (!v1Path) return;
      await player.playSingleUrl({
        key: cardKey,
        mode,
        url: `/${v1Path}`,
        statusLabel: '播放 v001 对照成片',
      });
    } else if (mode === 'mix') {
      const entry = index.entries.find(e => e.event === cardKey);
      if (!entry) return;
      const effectsMap = Object.fromEntries((index.effects || []).map(e => [e.id, e]));
      await player.playRealtimeRadioMix({
        key: cardKey,
        entry,
        radioConfig: index.radio,
        effectsMap,
        variantOverride: state.mixVariantOverride,
      });
    } else if (mode === 'voice-master') {
      const voice = (index.voices || []).find(v => v.id === cardKey);
      if (!voice) return;
      await player.playSingleUrl({
        key: cardKey,
        mode,
        url: encodeRelPath('/radio-vault-local', voice.dryRelPath),
        statusLabel: '播放声线母版',
      });
    } else if (mode === 'effect') {
      const eff = (index.effects || []).find(e => e.id === cardKey);
      if (!eff) return;
      await player.playSingleUrl({
        key: cardKey,
        mode,
        url: encodeRelPath('/radio-vault-local', eff.relPath),
        statusLabel: '播放自研音效',
      });
    }
  } catch (err) {
    dom.nowPlaying.textContent = `播放失败：${err.message || err}`;
  }
}

async function runContinuousAudition() {
  if (state.queueRunning) {
    state.queueRunning = false;
    state.queueToken += 1;
    player.stop('连播已中止', 1200);
    dom.queueBtn.textContent = '连续试听当前列表';
    syncQueueButtonState();
    return;
  }
  const allRows = getFilteredEntries();
  const rows = state.localReady ? allRows : allRows.filter(item => Boolean(item.runtimeFile));
  if (!rows.length) {
    dom.nowPlaying.textContent = state.localReady ? '当前筛选列表为空' : '当前列表无离线可播成片';
    return;
  }
  const myToken = ++state.queueToken;
  state.queueRunning = true;
  dom.queueBtn.textContent = '停止连续试听';
  syncQueueButtonState();
  const effectsMap = Object.fromEntries((state.index.effects || []).map(e => [e.id, e]));

  try {
    for (const entry of rows) {
      if (!state.queueRunning || state.queueToken !== myToken || state.activeView !== 'entries') break;
      const cardEl = dom.grid.querySelector(`[data-card-key="${CSS.escape(entry.event)}"]`);
      cardEl?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      const res = state.localReady
        ? await player.playRealtimeRadioMix({
            key: entry.event,
            entry,
            radioConfig: state.index.radio,
            effectsMap,
            variantOverride: state.mixVariantOverride,
          })
        : await player.playSingleUrl({
            key: entry.event,
            mode: entry.runtimeVersion === 'v002' ? 'v002' : 'v001',
            url: `/${entry.runtimeFile}`,
            statusLabel: `连续试听 ${entry.runtimeVersion || '线上'} 成片`,
          });
      if (!res?.finished || !state.queueRunning || state.queueToken !== myToken) break;
      await new Promise(r => setTimeout(r, 320));
    }
  } catch (err) {
    dom.nowPlaying.textContent = `连播失败：${err.message || err}`;
  } finally {
    if (state.queueToken === myToken) {
      state.queueRunning = false;
      dom.queueBtn.textContent = '连续试听当前列表';
      syncQueueButtonState();
    }
  }
}

function populateVoiceSelect() {
  const voices = state.index?.voices || [];
  dom.voiceMenu.innerHTML = [
    `<button type="button" class="ui-select-option" role="option" data-val="all" aria-selected="true"><span class="ui-select-option-title">全部声线 (${voices.length})</span></button>`,
    ...voices.map(v => `
      <button type="button" class="ui-select-option" role="option" data-val="${escapeHtml(v.id)}" aria-selected="false">
        <span class="ui-select-option-title">${escapeHtml(v.name)} (${escapeHtml(v.id)})</span>
      </button>
    `),
  ].join('');

  voiceSelectHandle = bindUiSelect(dom.voiceSelect, {
    escStack,
    escId: 'rv-voice-select',
    onChange: val => {
      state.voice = val || 'all';
      renderActiveView();
    },
  });
}

function wireEvents() {
  viewTabsFlip = enhanceSegmentedFlip(dom.viewTabs, { selector: '.rv-tab' });
  variantSegFlip = enhanceSegmentedFlip(dom.variantSeg, { selector: '.rv-seg-btn' });

  sortSelectHandle = bindUiSelect(dom.sortSelect, {
    escStack,
    escId: 'rv-sort-select',
    onChange: val => {
      state.sort = val || 'library';
      renderActiveView();
    },
  });

  dom.viewTabs.addEventListener('click', e => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    switchView(btn.dataset.view, { stopPlayback: true });
  });

  dom.search.addEventListener('input', () => {
    state.query = dom.search.value;
    renderActiveView();
  });

  dom.phaseFilters.addEventListener('click', e => {
    const btn = e.target.closest('[data-phase]');
    if (!btn) return;
    state.phase = btn.dataset.phase;
    renderActiveView();
  });

  dom.categoryFilters.addEventListener('click', e => {
    const btn = e.target.closest('[data-cat]');
    if (!btn) return;
    state.category = btn.dataset.cat;
    renderActiveView();
  });

  dom.statusFilters.addEventListener('click', e => {
    const btn = e.target.closest('[data-rstatus]');
    if (!btn) return;
    state.reviewStatus = btn.dataset.rstatus;
    renderActiveView();
  });

  dom.variantSeg.addEventListener('click', e => {
    const btn = e.target.closest('[data-variant]');
    if (!btn) return;
    const nextVariant = btn.dataset.variant;
    if (state.mixVariantOverride === nextVariant) return;
    state.mixVariantOverride = nextVariant;
    for (const b of dom.variantSeg.querySelectorAll('[data-variant]')) {
      b.classList.toggle('is-active', b === btn);
    }
    variantSegFlip?.update?.();
    const active = player.activePlayback;
    if (state.activeView === 'entries' && !state.queueRunning && active?.mode === 'mix' && active.key) {
      const activeKey = active.key;
      player.stop();
      handleCardPlay(activeKey, 'mix');
    }
  });

  dom.volRange.addEventListener('input', () => {
    const pct = Number(dom.volRange.value);
    dom.volVal.textContent = `${pct}%`;
    player.setVolume(pct / 100);
  });

  dom.queueBtn.addEventListener('click', runContinuousAudition);
  dom.stopAllBtn.addEventListener('click', () => {
    state.queueRunning = false;
    state.queueToken += 1;
    dom.queueBtn.textContent = '连续试听当前列表';
    player.stop('已停止', 1000);
    syncQueueButtonState();
  });

  const resetFilters = () => {
    state.phase = 'all';
    state.category = 'all';
    state.voice = 'all';
    state.reviewStatus = 'all';
    state.sort = 'library';
    state.query = '';
    dom.search.value = '';
    if (voiceSelectHandle) dom.voiceSelect.value = 'all';
    if (sortSelectHandle) dom.sortSelect.value = 'library';
    renderActiveView();
  };
  dom.resetBtn.addEventListener('click', resetFilters);

  dom.grid.addEventListener('click', e => {
    if (e.target.id === 'rv-empty-reset') {
      resetFilters();
      return;
    }
    const voiceJump = e.target.closest('[data-filter-voice]');
    if (voiceJump) {
      state.voice = voiceJump.dataset.filterVoice;
      if (voiceSelectHandle) dom.voiceSelect.value = state.voice;
      switchView('entries', { stopPlayback: true });
      return;
    }
    const playBtn = e.target.closest('[data-play-mode]');
    const card = e.target.closest('[data-card-key]');
    if (playBtn && card) {
      state.queueRunning = false;
      state.queueToken += 1;
      dom.queueBtn.textContent = '连续试听当前列表';
      syncQueueButtonState();
      handleCardPlay(card.dataset.cardKey, playBtn.dataset.playMode);
    }
  });

  document.addEventListener('keydown', e => {
    if (escStack.handleKeydown(e)) return;
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'Escape' && document.activeElement === dom.search && dom.search.value) {
      e.preventDefault();
      state.query = '';
      dom.search.value = '';
      renderActiveView();
      return;
    }
    if (e.key === '/' && !e.target.closest('input, textarea, [contenteditable]')) {
      e.preventDefault();
      dom.search.focus();
    }
  });

  window.addEventListener('pagehide', () => {
    state.queueRunning = false;
    player.stop();
  });
}

async function init() {
  try {
    const [idxRes, statusRes] = await Promise.all([
      fetch(INDEX_URL),
      fetch(STATUS_URL).catch(() => null),
    ]);
    if (!idxRes.ok) throw new Error(`索引加载失败 (${idxRes.status})`);
    state.index = await idxRes.json();

    const statusData = statusRes && statusRes.ok ? await statusRes.json() : { available: false };
    state.localReady = Boolean(statusData.available);

    if (dom.eyebrow && state.index?.effectsSource) {
      dom.eyebrow.textContent = `RADIO AUDIO VAULT · ${String(state.index.effectsSource).toUpperCase()}`;
    }
    dom.verBadge.textContent = `v${state.index.vaultVersion} · ${state.index.effectsSource}`;
    dom.countBadge.textContent = `${state.index.entries.length} 条报话 · ${state.index.voices.length} 声线`;
    const activePkg = state.index.runtimePackages?.v002 || state.index.runtimePackages?.v001;
    const activeVer = state.index.runtimePackages?.v002 ? 'v002' : 'v001';
    dom.runtimeBadge.textContent = `${activeVer} 已上线 ${activePkg?.trackCount || 0} 条`;
    dom.localBadge.textContent = state.localReady
      ? `本地干声在线 (${statusData.dryCount}/${state.index.entries.length})`
      : '本地干声离线（支持文本与 v002/v001 成片试听）';
    dom.localBadge.classList.toggle('rv-pill--live', state.localReady);

    populateVoiceSelect();
    wireEvents();
    renderActiveView();
  } catch (err) {
    dom.grid.innerHTML = `<div class="rv-empty ui-pod"><p>无线电音频库加载失败：${escapeHtml(err.message || err)}</p></div>`;
  }
}

init();
