import {
  createEscStack,
  createUiGlassController,
  createUiMotionController,
  enhanceSegmentedFlip,
  loadUiPrefs,
} from '/ui/交互控件.mjs';

const DOCS_MOUNT = '/weapon-vault-docs/';
const TABS = [
  { id: 'overview', label: '概览与谱系对比' },
  { id: 'sling', label: '吊运与构型规范' },
  { id: 'gallery', label: '分类实拍图库' },
  { id: 'refs', label: '公开手册与文献' },
  { id: 'scavenger', label: 'Scavenger 本仓对照' },
  { id: 'guide', label: 'Agent 阅读指引' },
  { id: 'doc', label: '完整九维档案原文' },
  { id: 'changelog', label: '版本演进' },
];

const state = {
  vault: null,
  selectedId: null,
  activeCategory: '全部',
  searchQuery: '',
  activeTab: 'overview',
  activeBucket: '全部',
  cache: new Map(),
  lightboxItems: [],
  lightboxIndex: -1,
};

const dom = {
  vaultVer: document.getElementById('wv-vault-ver'),
  countBadge: document.getElementById('wv-count-badge'),
  localBadge: document.getElementById('wv-local-badge'),
  search: document.getElementById('wv-search'),
  categoryFilters: document.getElementById('wv-category-filters'),
  entryList: document.getElementById('wv-entry-list'),
  sidebarFoot: document.getElementById('wv-sidebar-foot'),
  main: document.getElementById('wv-main'),
  lightbox: document.getElementById('wv-lightbox'),
  lbBackdrop: document.getElementById('wv-lightbox-backdrop'),
  lbId: document.getElementById('wv-lb-id'),
  lbBucket: document.getElementById('wv-lb-bucket'),
  lbVariant: document.getElementById('wv-lb-variant'),
  lbImg: document.getElementById('wv-lb-img'),
  lbCaption: document.getElementById('wv-lb-caption'),
  lbCallouts: document.getElementById('wv-lb-callouts'),
  lbTech: document.getElementById('wv-lb-tech'),
  lbLocalLink: document.getElementById('wv-lb-local-link'),
  lbSourceLink: document.getElementById('wv-lb-source-link'),
  lbPrev: document.getElementById('wv-lb-prev'),
  lbNext: document.getElementById('wv-lb-next'),
  lbClose: document.getElementById('wv-lb-close'),
};

const escStack = createEscStack();

function escHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function repoToVaultUrl(repoPath) {
  if (!repoPath) return '';
  const prefix = 'docs/武器资料库/';
  const rel = repoPath.startsWith(prefix) ? repoPath.slice(prefix.length) : repoPath;
  return DOCS_MOUNT + rel.split('/').map(encodeURIComponent).join('/');
}

function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function fmtConfigVal(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (Array.isArray(v)) return v.join(', ');
  if (typeof v === 'object') {
    return Object.entries(v)
      .map(([k, val]) => `${k}: ${Array.isArray(val) ? `[${val.join(',')}]` : val}`)
      .join(' · ');
  }
  return String(v);
}

function resolveLabAction(gp) {
  const href = gp?.labRoute || '/dev/airdrop-lab';
  const label = href.includes('air-lab') ? '打开固定翼试飞台' : '打开空运投送试验台';
  return { href, label };
}

function fmtNum(n) {
  if (n === null || n === undefined || n === '') return '—';
  const num = Number(n);
  return Number.isFinite(num) ? num.toLocaleString('zh-CN') : String(n);
}

function syncUrlParams() {
  const url = new URL(window.location.href);
  if (state.selectedId) url.searchParams.set('id', state.selectedId);
  if (state.activeTab && state.activeTab !== 'overview') {
    url.searchParams.set('tab', state.activeTab);
  } else {
    url.searchParams.delete('tab');
  }
  window.history.replaceState(null, '', url.toString());
}

async function fetchJson(url) {
  const resp = await fetch(url, { cache: 'no-cache' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${url}`);
  return resp.json();
}

async function fetchText(url) {
  const resp = await fetch(url, { cache: 'no-cache' });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${url}`);
  return resp.text();
}

async function loadWeaponBundle(entry) {
  if (state.cache.has(entry.id)) return state.cache.get(entry.id);
  const [spec, refs, gallery, markdown, agentGuide, localFiles, audioMap] = await Promise.all([
    fetchJson(repoToVaultUrl(entry.specPath)),
    fetchJson(repoToVaultUrl(entry.referencesPath)),
    fetchJson(repoToVaultUrl(entry.galleryManifestPath)),
    fetchText(repoToVaultUrl(entry.docPath)),
    entry.agentGuidePath
      ? fetchText(repoToVaultUrl(entry.agentGuidePath)).catch(() => '')
      : Promise.resolve(''),
    fetchJson(`/api/weapon-vault/local-files?id=${encodeURIComponent(entry.id)}`).catch(() => ({
      available: false,
      files: [],
    })),
    entry.scavengerUnitIds?.length
      ? fetchJson(`/api/vehicle-audio-map?slugs=${encodeURIComponent(entry.scavengerUnitIds.join(','))}`).catch(() => null)
      : Promise.resolve(null),
  ]);

  const localByRel = new Map();
  for (const f of localFiles?.files || []) {
    if (f?.relPath) localByRel.set(f.relPath, f);
  }
  const bundle = { entry, spec, refs, gallery, markdown, agentGuide, localFiles, localByRel, audioMap };
  state.cache.set(entry.id, bundle);
  return bundle;
}

function renderSidebar() {
  const vault = state.vault;
  if (!vault) return;

  const categories = ['全部', ...(vault.categories || [])];
  dom.categoryFilters.innerHTML = categories
    .map((cat) => {
      const count = cat === '全部'
        ? vault.entries.length
        : vault.entries.filter((e) => e.category === cat).length;
      const active = state.activeCategory === cat ? ' is-active' : '';
      return `<button type="button" class="wv-chip-btn${active}" data-cat="${escHtml(cat)}">${escHtml(cat)} <span>(${count})</span></button>`;
    })
    .join('');

  const q = state.searchQuery.trim().toLowerCase();
  const filtered = vault.entries.filter((entry) => {
    if (state.activeCategory !== '全部' && entry.category !== state.activeCategory) return false;
    if (!q) return true;
    const hay = [
      entry.id,
      entry.title,
      entry.englishTitle,
      entry.category,
      entry.origin,
      entry.summary,
      ...(entry.tags || []),
      ...(entry.scavengerUnitIds || []),
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    dom.entryList.innerHTML = '<div class="wv-subbox">当前筛选条件下无匹配武器档案。</div>';
  } else {
    dom.entryList.innerHTML = filtered
      .map((entry) => {
        const selected = entry.id === state.selectedId ? ' is-selected' : '';
        const thumbUrl = repoToVaultUrl(entry.coverImage);
        return `
          <button type="button" class="wv-entry-card${selected}" role="option" aria-selected="${entry.id === state.selectedId}" data-id="${escHtml(entry.id)}">
            <img class="wv-entry-thumb" src="${escHtml(thumbUrl)}" alt="${escHtml(entry.title)}" loading="lazy" />
            <div class="wv-entry-info">
              <span class="wv-entry-id">${escHtml(entry.id)}</span>
              <span class="wv-entry-title">${escHtml(entry.title)}</span>
              <span class="wv-entry-sub">
                <span>${escHtml(entry.category)}</span>
                <span>· v${escHtml(entry.entryVersion)}</span>
                <span>· ${escHtml(entry.status)}</span>
              </span>
            </div>
          </button>`;
      })
      .join('');
  }

  dom.sidebarFoot.innerHTML = `
    <div><span>总库契约：</span><strong class="wv-mono">${escHtml(vault.schemaVersion)} · v${escHtml(vault.vaultVersion)}</strong></div>
    <div><span>更新日期：</span><span class="wv-mono">${escHtml(vault.updatedAt)}</span></div>
    <div><span>离线导出：</span><span class="wv-mono">reports/武器资料库/武器资料库-v${escHtml(vault.vaultVersion)}.html</span></div>
  `;
}

function renderVariantsMatrix(spec) {
  const variants = spec.variants || [];
  const modelNames = new Set((spec.scavengerMapping?.models || []).map((m) => m.displayName));
  const isHi = (v) => ['CH-53K', 'CH-53E', 'A-10C'].includes(v.code) || modelNames.has(v.name);

  if (Array.isArray(spec.variantColumns) && spec.variantColumns.length) {
    const cols = spec.variantColumns;
    const headHtml = cols
      .map((c) => `<th>${escHtml(c.label)}${c.unit ? ` <span class="wv-card-sub">(${escHtml(c.unit)})</span>` : ''}</th>`)
      .join('');
    const rowsHtml = variants
      .map((v) => {
        const cells = cols
          .map((c) => {
            const val = v[c.key];
            if (c.key === 'code') {
              return `<td><strong>${escHtml(val)}</strong>${v.name ? `<br /><span class="wv-card-sub">${escHtml(v.name)}</span>` : ''}</td>`;
            }
            if (val === null || val === undefined || val === '') return '<td class="wv-mono">—</td>';
            if (typeof val === 'number') return `<td class="wv-mono">${fmtNum(val)}</td>`;
            return `<td>${escHtml(val)}</td>`;
          })
          .join('');
        return `<tr class="${isHi(v) ? 'is-highlight' : ''}">${cells}<td>${escHtml(v.highlights || '—')}</td></tr>`;
      })
      .join('');
    return `
      <div class="wv-table-wrap">
        <table class="wv-table">
          <thead><tr>${headHtml}<th>核心特征</th></tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${spec.variantDataNote ? `<p class="wv-photo-caption">${escHtml(spec.variantDataNote)}</p>` : ''}`;
  }

  const rowsHtml = variants
    .map((v) => `
      <tr class="${isHi(v) ? 'is-highlight' : ''}">
        <td><strong>${escHtml(v.code)}</strong><br /><span class="wv-card-sub">${escHtml(v.name)}</span></td>
        <td>${escHtml(v.familyGen)}<br /><span class="wv-card-sub">${escHtml(v.servicePeriod)}</span></td>
        <td>${escHtml(v.engines)}</td>
        <td>${escHtml(v.mainRotor)}<br /><span class="wv-card-sub">${escHtml(v.tailRotor)}</span></td>
        <td class="wv-mono">${v.lengthOverallM} × ${v.fuselageLengthM} × ${v.heightM} m<br /><span class="wv-card-sub">舱内 ${escHtml(v.cabinDimsM)} m</span></td>
        <td class="wv-mono">${fmtNum(v.emptyWeightKg)} / ${fmtNum(v.mtowKg)} kg</td>
        <td class="wv-mono"><strong>${fmtNum(v.maxExternalLiftKg)} kg</strong></td>
        <td class="wv-mono">${v.cruiseSpeedKmh} km/h<br /><span class="wv-card-sub">${fmtNum(v.rangeKm)} km</span></td>
        <td>${escHtml(v.highlights)}</td>
      </tr>`)
    .join('');
  return `
    <div class="wv-table-wrap">
      <table class="wv-table">
        <thead>
          <tr>
            <th>型号</th><th>代际与服役期</th><th>动力配置</th><th>主桨 / 尾桨</th>
            <th>全长×机身×高 / 机舱</th><th>空重 / MTOW</th><th>最大外挂</th><th>巡航 / 航程</th><th>核心辨识特征</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>`;
}

function renderOverviewTab(bundle) {
  const { spec } = bundle;
  const variants = spec.variants || [];
  const hasLift = variants.some((v) => Number(v.maxExternalLiftKg) > 0);
  const distinctMtow = new Set(variants.map((v) => Number(v.mtowKg || 0)).filter((n) => n > 0));
  const hasMtowDiff = distinctMtow.size > 1;
  const maxLift = Math.max(...variants.map((v) => Number(v.maxExternalLiftKg || 0)), 1);
  const maxMtow = Math.max(...variants.map((v) => Number(v.mtowKg || 0)), 1);

  const barBoxes = [];
  if (hasLift) {
    const liftBars = variants
      .filter((v) => Number(v.maxExternalLiftKg) > 0)
      .map((v) => {
        const pct = Math.max(8, Math.round((Number(v.maxExternalLiftKg || 0) / maxLift) * 100));
        return `
          <div class="wv-bar-row">
            <strong>${escHtml(v.code)}</strong>
            <div class="wv-bar-track"><div class="wv-bar-fill" style="width:${pct}%"></div></div>
            <span class="wv-mono">${fmtNum(v.maxExternalLiftKg)} kg</span>
          </div>`;
      })
      .join('');
    barBoxes.push(`<div class="wv-subbox"><h3>最大外挂起吊能力对比（kg）</h3>${liftBars}</div>`);
  }
  if (hasMtowDiff) {
    const mtowBars = variants
      .filter((v) => Number(v.mtowKg) > 0)
      .map((v) => {
        const pct = Math.max(8, Math.round((Number(v.mtowKg || 0) / maxMtow) * 100));
        return `
          <div class="wv-bar-row">
            <strong>${escHtml(v.code)}</strong>
            <div class="wv-bar-track"><div class="wv-bar-fill wv-bar-fill--heli" style="width:${pct}%"></div></div>
            <span class="wv-mono">${fmtNum(v.mtowKg)} kg</span>
          </div>`;
      })
      .join('');
    barBoxes.push(`<div class="wv-subbox"><h3>最大起飞重量 MTOW 对比（kg）</h3>${mtowBars}</div>`);
  }

  const arm = spec.armamentAndSurvivability || {};
  const paint = spec.paintAndAcoustics || {};
  const paintCards = (paint.paintSchemes || [])
    .map((scheme) => {
      const swatches = (scheme.swatches || [])
        .map((s) => `
          <span class="wv-swatch">
            <span class="wv-swatch-chip" style="background:${escHtml(s.hex)}"></span>
            <span><strong class="wv-mono">${escHtml(s.code)}</strong> ${escHtml(s.label)}</span>
          </span>`)
        .join('');
      return `
        <div class="wv-subbox">
          <h3>${escHtml(scheme.name)}</h3>
          <span class="wv-card-sub">适用型号：${escHtml(scheme.variants)}</span>
          <div class="wv-swatch-row">${swatches}</div>
          <p class="wv-photo-caption">${escHtml(scheme.notes)}</p>
        </div>`;
    })
    .join('');

  const acousticBlock = Array.isArray(paint.acousticNotes) && paint.acousticNotes.length
    ? `<div class="wv-subbox"><h3>声学、红外与视听特征</h3><ul class="wv-bullet-list">${paint.acousticNotes.map((n) => `<li><strong>${escHtml(n.label)}</strong>：${escHtml(n.text)}</li>`).join('')}</ul></div>`
    : (paint.acousticAndDownwash
      ? `<div class="wv-subbox">
          <h3>主桨声学与悬停下洗气流特征</h3>
          <ul class="wv-bullet-list">
            <li><strong>主桨额定转速</strong>：${escHtml(paint.acousticAndDownwash.mainRotorRpm)}</li>
            <li><strong>声学基频质感</strong>：${escHtml(paint.acousticAndDownwash.bladePassFreqHz)}</li>
            <li><strong>下洗尘暴（Brownout）</strong>：${escHtml(paint.acousticAndDownwash.downwashCharacteristics)}</li>
          </ul>
        </div>`
      : '');

  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>一、子型号谱系与横向对比矩阵</h2>
          <span class="wv-card-sub">高亮行为 Scavenger 当前实装对应型号</span>
        </div>
        ${renderVariantsMatrix(spec)}
        ${barBoxes.length ? `<div class="wv-bars-grid">${barBoxes.join('')}</div>` : ''}
      </article>

      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>二、武器系统、航电飞控与生存防护体系</h2>
          <span class="wv-card-sub">${escHtml(spec.role || '武器火力 · 航电飞控 · 电子对抗与抗毁伤')}</span>
        </div>
        <div class="wv-grid-3">
          <div class="wv-subbox">
            <h3>武器系统配置</h3>
            <ul class="wv-bullet-list">${(arm.defensiveWeapons || []).map((x) => `<li>${escHtml(x)}</li>`).join('')}</ul>
          </div>
          <div class="wv-subbox">
            <h3>航电与飞控系统</h3>
            <ul class="wv-bullet-list">${(arm.avionicsAndFbw || []).map((x) => `<li>${escHtml(x)}</li>`).join('')}</ul>
          </div>
          <div class="wv-subbox">
            <h3>电子对抗与抗毁伤</h3>
            <ul class="wv-bullet-list">${(arm.countermeasures || []).map((x) => `<li>${escHtml(x)}</li>`).join('')}</ul>
          </div>
        </div>
      </article>

      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>三、军种涂装色票与声学特征</h2>
          <span class="wv-card-sub">美术材质、音效合成与环境特效直接参照</span>
        </div>
        <div class="wv-grid-2">${paintCards}</div>
        ${acousticBlock}
      </article>
    </div>`;
}

function renderLoadoutTab(bundle) {
  const { spec, gallery } = bundle;
  const lo = spec.loadoutSpec;
  if (lo.stations?.length) {
    return `<div class="wv-panel"><article class="wv-card ui-pod">
      <div class="wv-card-head"><h2>任务设备与安装位置</h2></div>
      <p class="wv-photo-caption">${escHtml(lo.hardpointsNote)}</p>
      <div class="wv-grid-2">${lo.stations.map(station => `
        <div class="wv-subbox"><h3>${escHtml(station.name)} · ${escHtml(station.equipment)}</h3>
        <p class="wv-photo-caption">${escHtml(station.note)}</p></div>`).join('')}</div>
    </article></div>`;
  }
  const gun = lo.gun || {};
  const weaponPhotos = (gallery.items || []).filter((item) => item.bucket === '武器与挂载');
  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>一、主武器系统：${escHtml(gun.name || '机载主武器')}</h2>
          <span class="wv-card-sub">${escHtml(gun.manufacturer || '')}</span>
        </div>
        <div class="wv-kv-grid">
          <div class="wv-kv-cell"><span>口径与管数</span><strong>${escHtml(gun.caliber)} · ${fmtNum(gun.barrels)} 管</strong></div>
          <div class="wv-kv-cell"><span>射速</span><strong>${fmtNum(gun.rateOfFireRpm)} 发/分</strong></div>
          <div class="wv-kv-cell"><span>典型备弹 / 弹鼓上限</span><strong>${fmtNum(gun.ammoTypical)} / ${fmtNum(gun.ammoDrumMax)} 发</strong></div>
          <div class="wv-kv-cell"><span>炮口初速</span><strong>${escHtml(gun.muzzleVelocityMps)} m/s</strong></div>
          <div class="wv-kv-cell"><span>平均后坐力</span><strong>${escHtml(gun.recoilForce)}</strong></div>
          <div class="wv-kv-cell"><span>全系统长 / 总重</span><strong>${escHtml(gun.systemLengthM)} m / ${escHtml(gun.systemWeightKg)} kg</strong></div>
          <div class="wv-kv-cell"><span>有效射程</span><strong>${fmtNum(gun.effectiveRangeM)} m</strong></div>
          <div class="wv-kv-cell"><span>典型弹药配比</span><strong>${escHtml(gun.combatMix)}</strong></div>
        </div>
        <div class="wv-grid-2">
          <div class="wv-subbox">
            <h3>弹种与安装说明</h3>
            <ul class="wv-bullet-list">
              ${(gun.ammoTypes || []).map((a) => `<li><strong class="wv-mono">${escHtml(a.code)}</strong>（${escHtml(a.type)}）：${escHtml(a.note)}</li>`).join('')}
            </ul>
            ${gun.installationNote ? `<p class="wv-photo-caption"><strong>安装偏置：</strong>${escHtml(gun.installationNote)}</p>` : ''}
          </div>
          <div class="wv-subbox">
            <h3>驱动与射速备注</h3>
            <p class="wv-photo-caption"><strong>驱动方式：</strong>${escHtml(gun.operation)}</p>
            <p class="wv-photo-caption"><strong>射速说明：</strong>${escHtml(gun.rateOfFireNote)}</p>
            <p class="wv-photo-caption"><strong>瞄准吊舱：</strong>${escHtml(lo.targetingPods)}</p>
          </div>
        </div>
      </article>

      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>二、外挂架站位表与典型作战挂载（最大外挂 ${fmtNum(lo.maxExternalLoadKg)} kg）</h2>
          <span class="wv-card-sub">左翼尖 1 号至右翼尖 11 号</span>
        </div>
        ${lo.hardpointsNote ? `<p class="wv-photo-caption">${escHtml(lo.hardpointsNote)}</p>` : ''}
        <div class="wv-table-wrap">
          <table class="wv-table">
            <thead><tr><th>站位号</th><th>机身/机翼位置</th><th>额定载重 (lb)</th><th>典型挂载弹药与吊舱</th></tr></thead>
            <tbody>
              ${(lo.hardpoints || []).map((hp) => `
                <tr>
                  <td class="wv-mono"><strong>${escHtml(hp.station)}</strong></td>
                  <td>${escHtml(hp.position)}</td>
                  <td class="wv-mono">${fmtNum(hp.ratedLb)} lb</td>
                  <td>${(hp.typicalStores || []).map((s) => escHtml(s)).join(' · ')}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div class="wv-grid-2">
          ${(lo.typicalLoadouts || []).map((tl) => `
            <div class="wv-subbox">
              <h3>${escHtml(tl.name)}</h3>
              <ul class="wv-bullet-list">${(tl.stores || []).map((s) => `<li>${escHtml(s)}</li>`).join('')}</ul>
            </div>`).join('')}
        </div>
      </article>

      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>三、武器与挂载实拍（点击放大灯箱）</h2>
          <span class="wv-card-sub">共 ${weaponPhotos.length} 张武器实拍与装填对照</span>
        </div>
        <div class="wv-gallery-grid">
          ${weaponPhotos.map((item) => renderPhotoCardHtml(item, bundle)).join('')}
        </div>
      </article>
    </div>`;
}

function renderSlingTab(bundle) {
  if (bundle.spec.loadoutSpec) return renderLoadoutTab(bundle);
  const { spec, gallery } = bundle;
  const sling = spec.slingAndCargoSpec || {};
  const hooks = sling.hooks || [];
  const rig = sling.riggingReference || {};
  const slingPhotos = (gallery.items || []).filter((item) => item.bucket === '任务与吊运实拍');

  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>${escHtml(sling.hookSystemName || '外挂吊运系统规范')}</h2>
          <span class="wv-card-sub">单点 / 双点 / 三点独立挂载 · 直接指导 Phase 2 吊索物理改造</span>
        </div>
        <div class="wv-grid-3">
          ${hooks.map((h) => `
            <div class="wv-subbox">
              <h3>${escHtml(h.position)}</h3>
              <div>
                <span class="wv-pill wv-pill--gold wv-mono">${fmtNum(h.ratedLb)} lb / ${fmtNum(h.ratedKg)} kg</span>
              </div>
              <p class="wv-photo-caption">${escHtml(h.usage)}</p>
            </div>`).join('')}
        </div>
        <div class="wv-grid-2">
          <div class="wv-subbox">
            <h3>军标吊运手册与索具规范</h3>
            <ul class="wv-bullet-list">
              ${(rig.standardManuals || []).map((m) => `<li>${escHtml(m)}</li>`).join('')}
            </ul>
            <p class="wv-photo-caption"><strong>索具质感：</strong>${escHtml(rig.standardSlings)}</p>
          </div>
          <div class="wv-subbox">
            <h3>地面接挂与双机抬吊真实边界</h3>
            <p class="wv-photo-caption"><strong>绑扎锚点硬规：</strong>${escHtml(rig.groundClearanceRule)}</p>
            <p class="wv-photo-caption"><strong>双机协同考据说明：</strong>${escHtml(rig.dualLiftRealWorldNote)}</p>
          </div>
        </div>
      </article>

      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>外挂吊运与空中加油实拍金标准（点击放大灯箱）</h2>
          <span class="wv-card-sub">共 ${slingPhotos.length} 张任务实拍，用于校准吊索细度、垂角与车身吊耳锚点</span>
        </div>
        <div class="wv-gallery-grid">
          ${slingPhotos.map((item) => renderPhotoCardHtml(item, bundle)).join('')}
        </div>
      </article>
    </div>`;
}

function renderPhotoCardHtml(item, bundle) {
  const imgUrl = repoToVaultUrl(
    `${bundle.entry.galleryManifestPath.replace(/\/来源清单\.json$/, '')}/${item.file}`
  );
  const hasLocal = Boolean(item.localOriginalRel && bundle.localByRel.has(item.localOriginalRel));
  const calloutsHtml = (item.callouts || [])
    .map((c) => `<span class="wv-callout-tag">${escHtml(c)}</span>`)
    .join('');

  return `
    <button type="button" class="wv-photo-card" data-photo-id="${escHtml(item.id)}">
      <div class="wv-photo-frame">
        <img src="${escHtml(imgUrl)}" alt="${escHtml(item.caption)}" loading="lazy" />
        <div class="wv-photo-overlay-tags">
          <span class="wv-photo-tag">${escHtml(item.id)} · ${escHtml(item.bucket)}</span>
          <span class="wv-photo-tag">${item.width}×${item.height} · ${fmtBytes(item.bytes)}</span>
        </div>
      </div>
      <div class="wv-photo-body">
        <div class="wv-photo-variant">${escHtml(item.variant)}</div>
        <p class="wv-photo-caption">${escHtml(item.caption)}</p>
        <div class="wv-callouts-inline">${calloutsHtml}</div>
        <div class="wv-photo-foot">
          <span>${escHtml(item.license)}</span>
          <span>${hasLocal ? '✓ 本地含高清原图' : 'WebP 展示图'}</span>
        </div>
      </div>
    </button>`;
}

function renderGalleryTab(bundle) {
  const items = bundle.gallery.items || [];
  const buckets = ['全部', ...(bundle.gallery.buckets || [])];
  const filtered = state.activeBucket === '全部'
    ? items
    : items.filter((item) => item.bucket === state.activeBucket);

  const filterHtml = buckets
    .map((b) => {
      const cnt = b === '全部' ? items.length : items.filter((x) => x.bucket === b).length;
      const active = state.activeBucket === b ? ' is-active' : '';
      return `<button type="button" class="wv-chip-btn${active}" data-bucket="${escHtml(b)}">${escHtml(b)} (${cnt})</button>`;
    })
    .join('');

  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>分类实拍、三视图线图与本仓基线对照图库</h2>
          <span class="wv-card-sub">全库 ${items.length} 张 WebP 展示图（总计 ${fmtBytes(bundle.gallery.totalBytes)}），点击任一卡片开启大图灯箱</span>
        </div>
        <div class="wv-gallery-toolbar">
          <div class="wv-filter-group" id="wv-bucket-filters">${filterHtml}</div>
        </div>
        <div class="wv-gallery-grid" id="wv-gallery-grid">
          ${filtered.map((item) => renderPhotoCardHtml(item, bundle)).join('')}
        </div>
      </article>
    </div>`;
}

function renderRefsTab(bundle) {
  const groups = bundle.refs.groups || [];
  return `
    <div class="wv-panel">
      ${groups.map((grp) => `
        <article class="wv-card ui-pod">
          <div class="wv-card-head">
            <h2>${escHtml(grp.title)}</h2>
            <span class="wv-card-sub">${escHtml(grp.description)}</span>
          </div>
          <div class="wv-ref-list">
            ${(grp.items || []).map((item) => {
              const localRec = item.localRelPath ? bundle.localByRel.get(item.localRelPath) : null;
              const localBtn = localRec
                ? `<a class="ui-btn ui-btn--sm ui-btn--primary" href="${escHtml(localRec.url)}" target="_blank" rel="noopener">打开本地 PDF (${fmtBytes(localRec.bytes)})</a>`
                : (item.localRelPath ? '<span class="wv-pill wv-pill--warn">本地原件未挂载</span>' : '');
              const extBtn = item.url
                ? `<a class="ui-btn ui-btn--sm" href="${escHtml(item.url)}" target="_blank" rel="noopener">公开出处页面</a>`
                : '';
              const shaLine = localRec?.sha256
                ? `<div class="wv-card-sub wv-mono">SHA-256: ${escHtml(localRec.sha256.slice(0, 24))}…</div>`
                : '';
              return `
                <div class="wv-ref-item">
                  <div class="wv-ref-top">
                    <div>
                      <span class="wv-pill wv-pill--mono">${escHtml(item.id)}</span>
                      <span class="wv-pill ${localRec ? 'wv-pill--safe' : ''}">${escHtml(item.access)}</span>
                    </div>
                    <div class="wv-ref-actions">${localBtn}${extBtn}</div>
                  </div>
                  <div class="wv-ref-title">${escHtml(item.title)}</div>
                  <div class="wv-card-sub">${escHtml(item.org)} · ${escHtml(item.year)} · ${escHtml(item.type)}</div>
                  <p class="wv-photo-caption">${escHtml(item.takeaway)}</p>
                  ${shaLine}
                </div>`;
            }).join('')}
          </div>
        </article>`).join('')}
    </div>`;
}

function renderScavengerTab(bundle) {
  const map = bundle.spec.scavengerMapping || {};
  const models = map.models || [];
  const audioAssets = map.audioAssets || [];
  const gp = map.gameplayConfig || {};
  const backlog = map.phase2Backlog || [];
  const labAct = resolveLabAction(gp);

  const liveAudioUrl = (() => {
    const units = bundle.audioMap?.units || bundle.audioMap?.items || bundle.audioMap || {};
    for (const uid of bundle.entry.scavengerUnitIds || []) {
      const rec = units[uid];
      const u = rec && (rec.loopUrl || rec.url || rec.audioUrl || rec.rotorLoopUrl || rec.engine_loop?.url);
      if (u) return u;
    }
    return '';
  })();

  const kvEntries = Object.entries(gp.currentValues || {});
  const srcRefs = [
    gp.configPath && `规则源码：${gp.configPath}`,
    gp.rendererPath && `渲染源码：${gp.rendererPath}`,
    gp.balancePath && `数值基底：${gp.balancePath}`,
    gp.audioPath && `声学源码：${gp.audioPath}`,
  ].filter(Boolean);

  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>本仓 3D 模型实测几何与实机尺度对照</h2>
          <span class="wv-card-sub">源自 public/assets/vehicles-v3/v2/meta/*.json</span>
        </div>
        <div class="wv-grid-2">
          ${models.map((m) => `
            <div class="wv-subbox">
              <div class="wv-ref-top">
                <h3>${escHtml(m.unitId)} · ${escHtml(m.displayName)}</h3>
                <a class="ui-btn ui-btn--sm ui-btn--primary" href="${escHtml(m.armoryRoute)}">在 3D 武器库检视</a>
              </div>
              <span class="wv-pill wv-pill--safe">${escHtml(m.scaleAccuracyNote)}</span>
              <div class="wv-kv-grid">
                <div class="wv-kv-cell"><span>实测包围盒 (宽×高×长)</span><strong>${m.measuredBoundsM.width.toFixed(2)}×${m.measuredBoundsM.height.toFixed(2)}×${m.measuredBoundsM.length.toFixed(2)} m</strong></div>
                <div class="wv-kv-cell"><span>实机对照基准</span><strong>${m.realWorldRefM.width}×${m.realWorldRefM.height}×${m.realWorldRefM.length} m</strong></div>
                <div class="wv-kv-cell"><span>LOD0 / LOD1 / LOD2 面数</span><strong>${fmtNum(m.lod0Tris)} / ${fmtNum(m.lod1Tris)} / ${fmtNum(m.lod2Tris)}</strong></div>
                <div class="wv-kv-cell"><span>原模面数 / LOD0 DC</span><strong>${fmtNum(m.originalTris)} / ${m.drawCallsLod0} DC</strong></div>
              </div>
              <div class="wv-card-sub wv-mono">动件槽位：${escHtml(m.parts)} · 排气热浪挂点：${m.exhaustHardpoints} 处</div>
              <div class="wv-card-sub wv-mono">元数据：${escHtml(m.metaPath)}</div>
            </div>`).join('')}
        </div>
      </article>

      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>音频资产与玩法参数映射</h2>
          <a class="ui-btn ui-btn--sm" href="${escHtml(labAct.href)}">${escHtml(labAct.label)}</a>
        </div>
        ${audioAssets.map((a) => `
          <div class="wv-audio-box">
            <div>
              <strong class="wv-mono">${escHtml(a.assetId)}</strong>
              <div class="wv-card-sub">${escHtml(a.format)}</div>
              <div class="wv-card-sub">${escHtml(a.bindingNote)}</div>
            </div>
            ${a.previewUrl || liveAudioUrl
              ? `<audio controls preload="none" src="${escHtml(a.previewUrl || liveAudioUrl)}"></audio>`
              : `<span class="wv-pill wv-pill--mono">${escHtml(a.runtimePath)}</span>`}
          </div>`).join('')}
        <div class="wv-kv-grid">
          ${kvEntries.map(([k, v]) => `
            <div class="wv-kv-cell">
              <span>${escHtml(k)}</span>
              <strong>${escHtml(fmtConfigVal(v))}</strong>
            </div>`).join('')}
        </div>
        <div class="wv-card-sub wv-mono">${escHtml(srcRefs.join(' · '))}</div>
      </article>

      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>待 Phase 2 专项改造的已知缺口台账（对照实拍沉淀）</h2>
          <span class="wv-card-sub">由武器资料库随单记录，不自动代表实战已排期修改</span>
        </div>
        <div class="wv-ref-list">
          ${backlog.map((b) => `
            <div class="wv-ref-item">
              <div class="wv-ref-top">
                <div>
                  <span class="wv-pill ${b.priority === 'P0' ? 'wv-pill--danger' : 'wv-pill--warn'}">${escHtml(b.priority)}</span>
                  <span class="wv-pill wv-pill--mono">${escHtml(b.id)}</span>
                  ${b.status ? `<span class="wv-pill">${escHtml(b.status)}</span>` : ''}
                </div>
                <span class="wv-card-sub wv-mono">${escHtml(b.location)}</span>
              </div>
              <div class="wv-ref-title">${escHtml(b.title)}</div>
              <p class="wv-photo-caption"><strong>现状证据：</strong>${escHtml(b.evidence)}</p>
              <p class="wv-photo-caption"><strong>拟定方案：</strong>${escHtml(b.plannedFix)}</p>
            </div>`).join('')}
        </div>
      </article>
    </div>`;
}

function renderInlineMd(raw) {
  let s = escHtml(raw);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<code>$1 ($2)</code>');
  return s;
}

function renderMarkdownSafe(mdText) {
  const lines = String(mdText || '').replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    if (/^---+$/.test(line.trim())) {
      out.push('<hr />');
      i += 1;
      continue;
    }
    const hMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      out.push(`<h${level}>${renderInlineMd(hMatch[2])}</h${level}>`);
      i += 1;
      continue;
    }
    if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const headers = line.trim().slice(1, -1).split('|').map((c) => c.trim());
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim()));
        i += 1;
      }
      out.push(
        `<div class="wv-table-wrap"><table><thead><tr>${headers.map((h) => `<th>${renderInlineMd(h)}</th>`).join('')}</tr></thead><tbody>${rows
          .map((r) => `<tr>${r.map((c) => `<td>${renderInlineMd(c)}</td>`).join('')}</tr>`)
          .join('')}</tbody></table></div>`
      );
      continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMd(lines[i].replace(/^[-*]\s+/, ''))}</li>`);
        i += 1;
      }
      out.push(`<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i])) {
        items.push(`<li>${renderInlineMd(lines[i].replace(/^\d+\.\s+/, ''))}</li>`);
        i += 1;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }
    const paras = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,3}\s|[-*]\s|\d+\.\s|\||---+$)/.test(lines[i])) {
      paras.push(renderInlineMd(lines[i]));
      i += 1;
    }
    out.push(`<p>${paras.join('<br />')}</p>`);
  }
  return out.join('\n');
}

function renderAgentGuideTab(bundle) {
  const md = bundle.agentGuide;
  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>Agent 与开发考据阅读指引</h2>
          <span class="wv-card-sub wv-mono">${escHtml(bundle.entry.agentGuidePath || '—')}</span>
        </div>
        <div class="wv-markdown">${md ? renderMarkdownSafe(md) : '<p>该条目暂未编写 Agent 阅读指引。</p>'}</div>
      </article>
    </div>`;
}

function renderDocTab(bundle) {
  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>完整九维标准化档案原文（SSOT Markdown）</h2>
          <span class="wv-card-sub wv-mono">${escHtml(bundle.entry.docPath)}</span>
        </div>
        <div class="wv-markdown">${renderMarkdownSafe(bundle.markdown)}</div>
      </article>
    </div>`;
}

function renderChangelogTab(bundle) {
  const entryLogs = bundle.spec.changelog || [];
  const vaultLogs = state.vault?.changelog || [];
  const renderList = (logs, prefix) => logs
    .map((item) => `
      <div class="wv-release-item">
        <div class="wv-ref-top">
          <strong>${escHtml(prefix)} v${escHtml(item.version)}</strong>
          <span class="wv-pill wv-pill--mono">${escHtml(item.date)}</span>
        </div>
        <p class="wv-photo-caption">${escHtml(item.summary)}</p>
        <ul class="wv-bullet-list">${(item.changes || []).map((c) => `<li>${escHtml(c)}</li>`).join('')}</ul>
      </div>`)
    .join('');

  return `
    <div class="wv-panel">
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>本档案版本演进（${escHtml(bundle.entry.id)}）</h2>
          <span class="wv-card-sub">当前条目版本 v${escHtml(bundle.entry.entryVersion)}</span>
        </div>
        <div class="wv-timeline">${renderList(entryLogs, bundle.entry.id)}</div>
      </article>
      <article class="wv-card ui-pod">
        <div class="wv-card-head">
          <h2>武器资料库总库版本演进（weapon-vault-v1）</h2>
          <span class="wv-card-sub">当前总库版本 v${escHtml(state.vault?.vaultVersion)}</span>
        </div>
        <div class="wv-timeline">${renderList(vaultLogs, 'Weapon Vault')}</div>
      </article>
    </div>`;
}

function openLightbox(items, startIndex) {
  if (!items.length) return;
  state.lightboxItems = items;
  state.lightboxIndex = Math.max(0, Math.min(startIndex, items.length - 1));
  updateLightboxView();
  dom.lightbox.hidden = false;
}

function closeLightbox() {
  if (dom.lightbox.hidden) return;
  dom.lightbox.hidden = true;
}

function updateLightboxView() {
  const bundle = state.cache.get(state.selectedId);
  const item = state.lightboxItems[state.lightboxIndex];
  if (!bundle || !item) return;

  const imgUrl = repoToVaultUrl(
    `${bundle.entry.galleryManifestPath.replace(/\/来源清单\.json$/, '')}/${item.file}`
  );
  dom.lbId.textContent = `${item.id} (${state.lightboxIndex + 1}/${state.lightboxItems.length})`;
  dom.lbBucket.textContent = item.bucket;
  dom.lbVariant.textContent = item.variant;
  dom.lbImg.src = imgUrl;
  dom.lbImg.alt = item.caption;
  dom.lbCaption.textContent = item.caption;
  dom.lbCallouts.innerHTML = (item.callouts || []).map((c) => `<li>${escHtml(c)}</li>`).join('');

  const localRec = item.localOriginalRel ? bundle.localByRel.get(item.localOriginalRel) : null;
  if (localRec?.url) {
    dom.lbLocalLink.href = localRec.url;
    dom.lbLocalLink.textContent = `打开本地高清原图 (${fmtBytes(localRec.bytes)})`;
    dom.lbLocalLink.hidden = false;
  } else {
    dom.lbLocalLink.hidden = true;
  }

  if (item.sourcePageUrl) {
    dom.lbSourceLink.href = item.sourcePageUrl;
    dom.lbSourceLink.hidden = false;
  } else {
    dom.lbSourceLink.hidden = true;
  }

  dom.lbTech.innerHTML = `
    <dt>分辨率</dt><dd class="wv-mono">${item.width} × ${item.height} px (${fmtBytes(item.bytes)})</dd>
    <dt>版权许可</dt><dd>${escHtml(item.license)}</dd>
    <dt>拍摄/来源</dt><dd>${escHtml(item.author || '—')}</dd>
    <dt>拍摄日期</dt><dd class="wv-mono">${escHtml(item.date || '—')}</dd>
    <dt>WebP 摘要</dt><dd class="wv-mono">${escHtml((item.sha256 || '').slice(0, 32))}…</dd>
  `;
}

function bindWorkspaceEvents(bundle) {
  const tabsEl = document.getElementById('wv-section-tabs');
  if (tabsEl) {
    enhanceSegmentedFlip(tabsEl, {
      buttonSelector: '.wv-tab-btn',
      activeClass: 'is-active',
    });
    tabsEl.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.wv-tab-btn');
      if (!btn) return;
      const tab = btn.dataset.tab;
      if (tab && tab !== state.activeTab) {
        state.activeTab = tab;
        syncUrlParams();
        renderWorkspace(bundle);
      }
    });
  }

  const heroMedia = document.getElementById('wv-hero-media');
  if (heroMedia) {
    heroMedia.addEventListener('click', () => openLightbox(bundle.gallery.items || [], 0));
  }

  const bucketFilters = document.getElementById('wv-bucket-filters');
  if (bucketFilters) {
    bucketFilters.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.wv-chip-btn');
      if (!btn) return;
      state.activeBucket = btn.dataset.bucket || '全部';
      renderWorkspace(bundle);
    });
  }

  dom.main.querySelectorAll('.wv-photo-card').forEach((card) => {
    card.addEventListener('click', () => {
      const photoId = card.dataset.photoId;
      const visibleIds = Array.from(dom.main.querySelectorAll('.wv-photo-card')).map((el) => el.dataset.photoId);
      const visibleItems = (bundle.gallery.items || []).filter((it) => visibleIds.includes(it.id));
      const idx = visibleItems.findIndex((it) => it.id === photoId);
      openLightbox(visibleItems, Math.max(0, idx));
    });
  });
}

function renderWorkspace(bundle) {
  const { entry, spec, gallery, localFiles } = bundle;
  const coverUrl = repoToVaultUrl(entry.coverImage);
  const localCount = (localFiles?.files || []).length;
  dom.localBadge.textContent = localFiles?.available
    ? `本地原件: 已挂载 ${localCount} 份 (${fmtBytes(localFiles.totalBytes)})`
    : '本地原件: 未挂载（已降级为仓库轻量版）';

  const codexBtn = entry.codexSlug
    ? `<a class="ui-btn ui-btn--sm ui-btn--primary" href="/codex/${encodeURIComponent(entry.codexSlug)}">在百科全书阅读</a>`
    : '';
  const unitBtns = (entry.scavengerUnitIds || [])
    .map((uid) => `<a class="ui-btn ui-btn--sm" href="/armory?unit=${encodeURIComponent(uid)}">3D 武器库：${escHtml(uid)}</a>`)
    .join('');
  const labAct = resolveLabAction(spec.scavengerMapping?.gameplayConfig);

  const kpiHtml = (spec.headlineMetrics || [])
    .map((m) => `
      <div class="wv-kpi-cell">
        <span class="wv-kpi-label">${escHtml(m.label)}</span>
        <strong class="wv-kpi-val">${escHtml(m.value)}</strong>
        <span class="wv-kpi-note">${escHtml(m.note)}</span>
      </div>`)
    .join('');

  const tabsHtml = TABS
    .map((t) => {
      const active = t.id === state.activeTab ? ' is-active' : '';
      const label = t.id === 'sling' && spec.loadoutSpec ? '武器与挂载规范' : t.label;
      const extra = t.id === 'gallery' ? ` (${(gallery.items || []).length})` : '';
      return `<button type="button" class="wv-tab-btn${active}" role="tab" aria-selected="${t.id === state.activeTab}" data-tab="${t.id}">${escHtml(label)}${extra}</button>`;
    })
    .join('');

  let tabBody = '';
  if (state.activeTab === 'overview') tabBody = renderOverviewTab(bundle);
  else if (state.activeTab === 'sling') tabBody = renderSlingTab(bundle);
  else if (state.activeTab === 'gallery') tabBody = renderGalleryTab(bundle);
  else if (state.activeTab === 'refs') tabBody = renderRefsTab(bundle);
  else if (state.activeTab === 'scavenger') tabBody = renderScavengerTab(bundle);
  else if (state.activeTab === 'guide') tabBody = renderAgentGuideTab(bundle);
  else if (state.activeTab === 'doc') tabBody = renderDocTab(bundle);
  else if (state.activeTab === 'changelog') tabBody = renderChangelogTab(bundle);

  dom.main.innerHTML = `
    <section class="wv-hero ui-pod">
      <div class="wv-hero-banner">
        <div class="wv-hero-info">
          <div class="wv-hero-badges">
            <span class="wv-pill wv-pill--gold wv-mono">${escHtml(entry.id)}</span>
            <span class="wv-pill wv-pill--heli">${escHtml(entry.category)}</span>
            <span class="wv-pill wv-pill--safe">${escHtml(entry.status)} · v${escHtml(entry.entryVersion)}</span>
            <span class="wv-pill">${escHtml(entry.era)}</span>
            <span class="wv-pill">${escHtml(entry.origin)}</span>
          </div>
          <h2 class="wv-hero-title">${escHtml(entry.title)}</h2>
          <p class="wv-hero-en">${escHtml(entry.englishTitle)}</p>
          <p class="wv-hero-summary">${escHtml(entry.summary)}</p>
          <div class="wv-hero-actions">
            ${codexBtn}
            ${unitBtns}
            <a class="ui-btn ui-btn--sm" href="${escHtml(labAct.href)}">${escHtml(labAct.label)}</a>
          </div>
        </div>
        <div class="wv-hero-media" id="wv-hero-media" title="点击放大检视全库 ${(gallery.items || []).length} 张图">
          <img src="${escHtml(coverUrl)}" alt="${escHtml(entry.title)}" />
          <div class="wv-hero-media-cap">
            <span>主视角封面 · 点击开启高清灯箱</span>
            <span class="wv-mono">${(gallery.items || []).length} 张图</span>
          </div>
        </div>
      </div>
      <div class="wv-kpi-grid">${kpiHtml}</div>
    </section>

    <nav class="wv-tabs-bar ui-pod" aria-label="档案维度导航">
      <div class="wv-seg-tabs" id="wv-section-tabs" role="tablist">${tabsHtml}</div>
      <span class="wv-card-sub wv-mono">最近核验：${escHtml(entry.updatedAt)}</span>
    </nav>

    ${tabBody}
  `;

  bindWorkspaceEvents(bundle);
}

async function selectWeapon(id) {
  const entry = state.vault?.entries.find((e) => e.id === id) || state.vault?.entries[0];
  if (!entry) return;
  state.selectedId = entry.id;
  state.activeBucket = '全部';
  renderSidebar();
  syncUrlParams();
  try {
    const bundle = await loadWeaponBundle(entry);
    renderWorkspace(bundle);
  } catch (err) {
    dom.main.innerHTML = `<div class="wv-loading-card ui-pod">加载档案失败：${escHtml(err.message)}</div>`;
  }
}

function bindGlobalEvents() {
  dom.search.addEventListener('input', () => {
    state.searchQuery = dom.search.value;
    renderSidebar();
  });

  dom.categoryFilters.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.wv-chip-btn');
    if (!btn) return;
    state.activeCategory = btn.dataset.cat || '全部';
    renderSidebar();
  });

  dom.entryList.addEventListener('click', (ev) => {
    const card = ev.target.closest('.wv-entry-card');
    if (!card) return;
    selectWeapon(card.dataset.id);
  });

  dom.lbClose.addEventListener('click', closeLightbox);
  dom.lbBackdrop.addEventListener('click', closeLightbox);
  dom.lbPrev.addEventListener('click', () => {
    if (!state.lightboxItems.length) return;
    state.lightboxIndex = (state.lightboxIndex - 1 + state.lightboxItems.length) % state.lightboxItems.length;
    updateLightboxView();
  });
  dom.lbNext.addEventListener('click', () => {
    if (!state.lightboxItems.length) return;
    state.lightboxIndex = (state.lightboxIndex + 1) % state.lightboxItems.length;
    updateLightboxView();
  });

  escStack.register('wv-lightbox', () => !dom.lightbox.hidden, closeLightbox);

  window.addEventListener('keydown', (ev) => {
    if (escStack.handleKeydown(ev)) return;
    if (dom.lightbox.hidden) return;
    if (ev.key === 'ArrowLeft') dom.lbPrev.click();
    else if (ev.key === 'ArrowRight') dom.lbNext.click();
  });
}

async function init() {
  const prefs = loadUiPrefs();
  createUiMotionController(document.documentElement, { defaultLevel: prefs.uiMotion || 'spring' });
  createUiGlassController(document.documentElement, { defaultMode: prefs.uiGlass || 'glass' });
  bindGlobalEvents();

  try {
    const vault = await fetchJson(`${DOCS_MOUNT}${encodeURIComponent('索引.json')}`);
    state.vault = vault;
    dom.vaultVer.textContent = `Weapon Vault v${vault.vaultVersion}`;
    dom.countBadge.textContent = `${vault.entries.length} 份档案`;

    const params = new URLSearchParams(window.location.search);
    const reqTab = params.get('tab');
    if (reqTab && TABS.some((t) => t.id === reqTab)) state.activeTab = reqTab;
    const reqId = params.get('id');
    await selectWeapon(reqId || vault.entries[0]?.id);
  } catch (err) {
    dom.main.innerHTML = `<div class="wv-loading-card ui-pod">武器资料库索引加载失败：${escHtml(err.message)}</div>`;
  }
}

init();
