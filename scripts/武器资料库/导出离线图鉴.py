"""将 docs/武器资料库/（weapon-vault-v1）打包导出为全内联离线单文件 HTML 图鉴。

输出路径默认：reports/武器资料库/武器资料库-v<vaultVersion>.html
约束：
- 声明 lang="zh-CN"，零外网 CDN / 远程字体 / 外部脚本依赖；
- 内嵌全部结构化 JSON、Markdown 原文与图库 WebP（Base64 Data URI），双击 file:// 即可完整离线交互；
- 严禁写入本机绝对路径（C:\\、E:\\ 等），严禁打包 local-data 原始大文件以控制体积 < 5 MB。
"""
from __future__ import annotations

import argparse
import base64
import html
import io
import json
import re
from pathlib import Path

try:
    from PIL import Image as _PilImage
except Exception:  # noqa: BLE001 - 允许无 Pillow 环境下按原图直出
    _PilImage = None

ROOT = Path(__file__).resolve().parents[2]
VAULT_DIR = ROOT / "docs" / "武器资料库"
INDEX_PATH = VAULT_DIR / "索引.json"
TOKEN_CSS_PATH = ROOT / "src" / "界面规范" / "令牌.css"
APP_CSS_PATH = ROOT / "src" / "武器资料库" / "样式.css"
DEFAULT_OUT_DIR = ROOT / "reports" / "武器资料库"
TARGET_MAX_HTML_BYTES = int(4.70 * 1024 * 1024)
HARD_MAX_HTML_BYTES = 5 * 1024 * 1024
ADAPTIVE_PROFILES = (
    (1024, 76),
    (840, 68),
    (720, 62),
    (640, 56),
    (560, 50),
    (480, 44),
)

ABS_PATH_RE = re.compile(r"(?:[A-Za-z]:[\\/](?:Users|Program Files|项目)[\\/]|file:///)", re.IGNORECASE)


def _encode_webp_data_uri(fp: Path, *, max_side: int | None = None, quality: int | None = None) -> str:
    raw = fp.read_bytes()
    if max_side and quality and _PilImage is not None:
        with _PilImage.open(io.BytesIO(raw)) as im:
            w, h = im.size
            if max(w, h) > max_side:
                scale = max_side / max(w, h)
                im_out = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), _PilImage.Resampling.LANCZOS)
            else:
                im_out = im.copy()
            if im_out.mode not in ("RGB", "RGBA"):
                im_out = im_out.convert("RGB")
            buf = io.BytesIO()
            im_out.save(buf, format="WEBP", quality=quality, method=6)
            reencoded = buf.getvalue()
            if len(reencoded) < len(raw):
                raw = reencoded
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:image/webp;base64,{b64}"


def _json_for_script_tag(obj: object) -> str:
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    return text.replace("</", "<\\/").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def build_offline_bundle(*, max_side: int | None = None, quality: int | None = None) -> tuple[dict, str]:
    if not INDEX_PATH.is_file():
        raise FileNotFoundError(f"缺少武器资料库总索引：{INDEX_PATH}")
    vault = json.loads(INDEX_PATH.read_text(encoding="utf-8"))
    vault_ver = str(vault.get("vaultVersion") or "0.1.0")

    bundles: dict[str, dict] = {}
    images_data_uri: dict[str, str] = {}

    for entry in vault.get("entries") or []:
        wid = str(entry["id"])
        spec_path = ROOT / entry["specPath"]
        refs_path = ROOT / entry["referencesPath"]
        gal_path = ROOT / entry["galleryManifestPath"]
        doc_path = ROOT / entry["docPath"]
        guide_rel = str(entry.get("agentGuidePath") or "")
        guide_path = (ROOT / guide_rel) if guide_rel else None

        spec = json.loads(spec_path.read_text(encoding="utf-8"))
        refs = json.loads(refs_path.read_text(encoding="utf-8"))
        gallery = json.loads(gal_path.read_text(encoding="utf-8"))
        markdown = doc_path.read_text(encoding="utf-8")
        agent_guide = guide_path.read_text(encoding="utf-8") if (guide_path and guide_path.is_file()) else ""

        gal_dir = gal_path.parent
        for item in gallery.get("items") or []:
            img_fp = gal_dir / item["file"]
            if not img_fp.is_file():
                raise FileNotFoundError(f"图库展示图缺失：{img_fp}")
            rel_key = img_fp.relative_to(ROOT).as_posix()
            if rel_key not in images_data_uri:
                images_data_uri[rel_key] = _encode_webp_data_uri(img_fp, max_side=max_side, quality=quality)

        cover_rel = str(entry.get("coverImage") or "")
        if cover_rel and cover_rel not in images_data_uri:
            cover_fp = ROOT / cover_rel
            if cover_fp.is_file():
                images_data_uri[cover_rel] = _encode_webp_data_uri(cover_fp, max_side=max_side, quality=quality)

        bundles[wid] = {
            "entry": entry,
            "spec": spec,
            "refs": refs,
            "gallery": gallery,
            "markdown": markdown,
            "agentGuide": agent_guide,
        }

    payload = {
        "offline": True,
        "vault": vault,
        "bundles": bundles,
        "images": images_data_uri,
    }
    return payload, vault_ver


OFFLINE_EXTRA_CSS = """
.ui-pod {
  background: var(--ui-bg-pod);
  border: 1px solid var(--ui-line-base);
  border-radius: var(--ui-r-surface);
  box-shadow: var(--ui-shadow-pod);
}
.ui-eyebrow {
  font-family: var(--ui-font-mono);
  font-size: var(--ui-fs-2xs);
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--ui-state-select);
}
.ui-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  height: var(--ui-h-compact);
  padding: 0 12px;
  border-radius: var(--ui-r-control);
  border: 1px solid var(--ui-line-base);
  background: var(--ui-bg-slot);
  color: var(--ui-text-primary);
  font-family: var(--ui-font-sans);
  font-size: var(--ui-fs-xs);
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}
.ui-btn:hover {
  border-color: var(--ui-line-strong);
  background: var(--ui-bg-hover);
}
.ui-btn--primary {
  border-color: var(--ui-line-accent);
  background: var(--ui-accent-grad);
  color: var(--ui-text-inverse);
}
.ui-btn--primary:hover {
  filter: brightness(1.06);
}
"""


OFFLINE_JS = r"""
(() => {
  const DATA = JSON.parse(document.getElementById('wv-offline-data').textContent);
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
    selectedId: DATA.vault.entries[0]?.id || null,
    activeCategory: '全部',
    searchQuery: '',
    activeTab: 'overview',
    activeBucket: '全部',
    lightboxItems: [],
    lightboxIndex: -1,
  };

  const dom = {
    vaultVer: document.getElementById('wv-vault-ver'),
    countBadge: document.getElementById('wv-count-badge'),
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
    lbSourceLink: document.getElementById('wv-lb-source-link'),
    lbPrev: document.getElementById('wv-lb-prev'),
    lbNext: document.getElementById('wv-lb-next'),
    lbClose: document.getElementById('wv-lb-close'),
  };

  function escHtml(text) {
    return String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function imgUri(repoPath) {
    return DATA.images[repoPath] || '';
  }

  function fmtBytes(bytes) {
    const n = Number(bytes || 0);
    if (n >= 1048576) return (n / 1048576).toFixed(2) + ' MB';
    if (n >= 1024) return (n / 1024).toFixed(1) + ' KB';
    return n + ' B';
  }

  function fmtNum(n) {
    if (n === null || n === undefined || n === '') return '—';
    const num = Number(n);
    return Number.isFinite(num) ? num.toLocaleString('zh-CN') : String(n);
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

  function photoRepoPath(bundle, item) {
    return bundle.entry.galleryManifestPath.replace(/\/来源清单\.json$/, '') + '/' + item.file;
  }

  function renderSidebar() {
    const vault = DATA.vault;
    const cats = ['全部', ...(vault.categories || [])];
    dom.categoryFilters.innerHTML = cats.map((cat) => {
      const cnt = cat === '全部' ? vault.entries.length : vault.entries.filter((e) => e.category === cat).length;
      const active = state.activeCategory === cat ? ' is-active' : '';
      return `<button type="button" class="wv-chip-btn${active}" data-cat="${escHtml(cat)}">${escHtml(cat)} (${cnt})</button>`;
    }).join('');

    const q = state.searchQuery.trim().toLowerCase();
    const filtered = vault.entries.filter((e) => {
      if (state.activeCategory !== '全部' && e.category !== state.activeCategory) return false;
      if (!q) return true;
      return [e.id, e.title, e.englishTitle, e.category, e.summary, ...(e.tags || []), ...(e.scavengerUnitIds || [])]
        .join(' ').toLowerCase().includes(q);
    });

    dom.entryList.innerHTML = filtered.length ? filtered.map((e) => {
      const sel = e.id === state.selectedId ? ' is-selected' : '';
      return `
        <button type="button" class="wv-entry-card${sel}" data-id="${escHtml(e.id)}">
          <img class="wv-entry-thumb" src="${imgUri(e.coverImage)}" alt="${escHtml(e.title)}" />
          <div class="wv-entry-info">
            <span class="wv-entry-id">${escHtml(e.id)}</span>
            <span class="wv-entry-title">${escHtml(e.title)}</span>
            <span class="wv-entry-sub"><span>${escHtml(e.category)}</span><span>· v${escHtml(e.entryVersion)}</span><span>· ${escHtml(e.status)}</span></span>
          </div>
        </button>`;
    }).join('') : '<div class="wv-subbox">当前筛选条件下无匹配武器档案。</div>';

    dom.sidebarFoot.innerHTML = `
      <div><span>总库契约：</span><strong class="wv-mono">${escHtml(vault.schemaVersion)} · v${escHtml(vault.vaultVersion)}</strong></div>
      <div><span>离线快照日期：</span><span class="wv-mono">${escHtml(vault.updatedAt)}</span></div>
      <div><span>联机增强版：</span><span class="wv-mono">127.0.0.1:8800/dev/weapon-vault</span></div>
    `;
  }

  function renderPhotoCard(item, bundle) {
    const src = imgUri(photoRepoPath(bundle, item));
    const callouts = (item.callouts || []).map((c) => `<span class="wv-callout-tag">${escHtml(c)}</span>`).join('');
    return `
      <button type="button" class="wv-photo-card" data-photo-id="${escHtml(item.id)}">
        <div class="wv-photo-frame">
          <img src="${src}" alt="${escHtml(item.caption)}" />
          <div class="wv-photo-overlay-tags">
            <span class="wv-photo-tag">${escHtml(item.id)} · ${escHtml(item.bucket)}</span>
            <span class="wv-photo-tag">${item.width}×${item.height} · ${fmtBytes(item.bytes)}</span>
          </div>
        </div>
        <div class="wv-photo-body">
          <div class="wv-photo-variant">${escHtml(item.variant)}</div>
          <p class="wv-photo-caption">${escHtml(item.caption)}</p>
          <div class="wv-callouts-inline">${callouts}</div>
          <div class="wv-photo-foot"><span>${escHtml(item.license)}</span><span>内嵌离线 WebP</span></div>
        </div>
      </button>`;
  }

  function renderInlineMd(raw) {
    let s = escHtml(raw);
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<code>$1 ($2)</code>');
    return s;
  }

  function renderMarkdown(mdText) {
    const lines = String(mdText || '').replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i += 1; continue; }
      if (/^---+$/.test(line.trim())) { out.push('<hr />'); i += 1; continue; }
      const hm = line.match(/^(#{1,3})\s+(.+)$/);
      if (hm) { out.push(`<h${hm[1].length}>${renderInlineMd(hm[2])}</h${hm[1].length}>`); i += 1; continue; }
      if (line.trim().startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
        const headers = line.trim().slice(1, -1).split('|').map((c) => c.trim());
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim()));
          i += 1;
        }
        out.push(`<div class="wv-table-wrap"><table><thead><tr>${headers.map((h) => `<th>${renderInlineMd(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInlineMd(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i])) { items.push(`<li>${renderInlineMd(lines[i].replace(/^[-*]\s+/, ''))}</li>`); i += 1; }
        out.push(`<ul>${items.join('')}</ul>`);
        continue;
      }
      if (/^\d+\.\s+/.test(line)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i])) { items.push(`<li>${renderInlineMd(lines[i].replace(/^\d+\.\s+/, ''))}</li>`); i += 1; }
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

  function renderVariantsMatrix(spec) {
    const variants = spec.variants || [];
    const modelNames = new Set((spec.scavengerMapping?.models || []).map((m) => m.displayName));
    const isHi = (v) => ['CH-53K', 'CH-53E', 'A-10C'].includes(v.code) || modelNames.has(v.name);
    if (Array.isArray(spec.variantColumns) && spec.variantColumns.length) {
      const cols = spec.variantColumns;
      const head = cols.map((c) => `<th>${escHtml(c.label)}${c.unit ? ` <span class="wv-card-sub">(${escHtml(c.unit)})</span>` : ''}</th>`).join('');
      const rows = variants.map((v) => {
        const cells = cols.map((c) => {
          const val = v[c.key];
          if (c.key === 'code') return `<td><strong>${escHtml(val)}</strong>${v.name ? `<br /><span class="wv-card-sub">${escHtml(v.name)}</span>` : ''}</td>`;
          if (val === null || val === undefined || val === '') return '<td class="wv-mono">—</td>';
          if (typeof val === 'number') return `<td class="wv-mono">${fmtNum(val)}</td>`;
          return `<td>${escHtml(val)}</td>`;
        }).join('');
        return `<tr class="${isHi(v) ? 'is-highlight' : ''}">${cells}<td>${escHtml(v.highlights || '—')}</td></tr>`;
      }).join('');
      return `<div class="wv-table-wrap"><table class="wv-table"><thead><tr>${head}<th>核心特征</th></tr></thead><tbody>${rows}</tbody></table></div>${spec.variantDataNote ? `<p class="wv-photo-caption">${escHtml(spec.variantDataNote)}</p>` : ''}`;
    }
    return `<div class="wv-table-wrap"><table class="wv-table"><thead><tr><th>型号</th><th>代际与服役期</th><th>动力配置</th><th>主桨 / 尾桨</th><th>全长×机身×高 / 机舱</th><th>空重 / MTOW</th><th>最大外挂</th><th>巡航 / 航程</th><th>核心辨识特征</th></tr></thead><tbody>${variants.map((v) => `<tr class="${isHi(v) ? 'is-highlight' : ''}"><td><strong>${escHtml(v.code)}</strong><br /><span class="wv-card-sub">${escHtml(v.name)}</span></td><td>${escHtml(v.familyGen)}<br /><span class="wv-card-sub">${escHtml(v.servicePeriod)}</span></td><td>${escHtml(v.engines)}</td><td>${escHtml(v.mainRotor)}<br /><span class="wv-card-sub">${escHtml(v.tailRotor)}</span></td><td class="wv-mono">${v.lengthOverallM} × ${v.fuselageLengthM} × ${v.heightM} m<br /><span class="wv-card-sub">舱内 ${escHtml(v.cabinDimsM)} m</span></td><td class="wv-mono">${fmtNum(v.emptyWeightKg)} / ${fmtNum(v.mtowKg)} kg</td><td class="wv-mono"><strong>${fmtNum(v.maxExternalLiftKg)} kg</strong></td><td class="wv-mono">${v.cruiseSpeedKmh} km/h<br /><span class="wv-card-sub">${fmtNum(v.rangeKm)} km</span></td><td>${escHtml(v.highlights)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function renderTabBody(bundle) {
    const { entry, spec, refs, gallery, markdown, agentGuide } = bundle;
    if (state.activeTab === 'overview') {
      const variants = spec.variants || [];
      const hasLift = variants.some((v) => Number(v.maxExternalLiftKg) > 0);
      const hasMtowDiff = new Set(variants.map((v) => Number(v.mtowKg || 0)).filter((n) => n > 0)).size > 1;
      const maxLift = Math.max(...variants.map((v) => Number(v.maxExternalLiftKg || 0)), 1);
      const maxMtow = Math.max(...variants.map((v) => Number(v.mtowKg || 0)), 1);
      const barBoxes = [];
      if (hasLift) barBoxes.push(`<div class="wv-subbox"><h3>最大外挂起吊能力对比（kg）</h3>${variants.filter((v) => Number(v.maxExternalLiftKg) > 0).map((v) => `<div class="wv-bar-row"><strong>${escHtml(v.code)}</strong><div class="wv-bar-track"><div class="wv-bar-fill" style="width:${Math.max(8, Math.round((Number(v.maxExternalLiftKg || 0) / maxLift) * 100))}%"></div></div><span class="wv-mono">${fmtNum(v.maxExternalLiftKg)} kg</span></div>`).join('')}</div>`);
      if (hasMtowDiff) barBoxes.push(`<div class="wv-subbox"><h3>最大起飞重量 MTOW 对比（kg）</h3>${variants.filter((v) => Number(v.mtowKg) > 0).map((v) => `<div class="wv-bar-row"><strong>${escHtml(v.code)}</strong><div class="wv-bar-track"><div class="wv-bar-fill wv-bar-fill--heli" style="width:${Math.max(8, Math.round((Number(v.mtowKg || 0) / maxMtow) * 100))}%"></div></div><span class="wv-mono">${fmtNum(v.mtowKg)} kg</span></div>`).join('')}</div>`);
      const arm = spec.armamentAndSurvivability || {};
      const paint = spec.paintAndAcoustics || {};
      const acousticHtml = Array.isArray(paint.acousticNotes) && paint.acousticNotes.length
        ? `<div class="wv-subbox"><h3>声学、红外与视听特征</h3><ul class="wv-bullet-list">${paint.acousticNotes.map((n) => `<li><strong>${escHtml(n.label)}</strong>：${escHtml(n.text)}</li>`).join('')}</ul></div>`
        : (paint.acousticAndDownwash
          ? `<div class="wv-subbox"><h3>主桨声学与悬停下洗气流特征</h3><ul class="wv-bullet-list"><li><strong>主桨额定转速</strong>：${escHtml(paint.acousticAndDownwash.mainRotorRpm)}</li><li><strong>声学基频质感</strong>：${escHtml(paint.acousticAndDownwash.bladePassFreqHz)}</li><li><strong>下洗尘暴（Brownout）</strong>：${escHtml(paint.acousticAndDownwash.downwashCharacteristics)}</li></ul></div>`
          : '');
      return `
        <div class="wv-panel">
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>一、子型号谱系与横向对比矩阵</h2><span class="wv-card-sub">高亮行为 Scavenger 实装对应型号</span></div>
            ${renderVariantsMatrix(spec)}
            ${barBoxes.length ? `<div class="wv-bars-grid">${barBoxes.join('')}</div>` : ''}
          </article>
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>二、武器系统、航电飞控与生存防护体系</h2><span class="wv-card-sub">${escHtml(spec.role || '')}</span></div>
            <div class="wv-grid-3">
              <div class="wv-subbox"><h3>武器系统配置</h3><ul class="wv-bullet-list">${(arm.defensiveWeapons || []).map((x) => `<li>${escHtml(x)}</li>`).join('')}</ul></div>
              <div class="wv-subbox"><h3>航电与飞控系统</h3><ul class="wv-bullet-list">${(arm.avionicsAndFbw || []).map((x) => `<li>${escHtml(x)}</li>`).join('')}</ul></div>
              <div class="wv-subbox"><h3>电子对抗与抗毁伤</h3><ul class="wv-bullet-list">${(arm.countermeasures || []).map((x) => `<li>${escHtml(x)}</li>`).join('')}</ul></div>
            </div>
          </article>
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>三、军种涂装色票与声学特征</h2></div>
            <div class="wv-grid-2">${(paint.paintSchemes || []).map((s) => `<div class="wv-subbox"><h3>${escHtml(s.name)}</h3><span class="wv-card-sub">适用型号：${escHtml(s.variants)}</span><div class="wv-swatch-row">${(s.swatches || []).map((c) => `<span class="wv-swatch"><span class="wv-swatch-chip" style="background:${escHtml(c.hex)}"></span><span><strong class="wv-mono">${escHtml(c.code)}</strong> ${escHtml(c.label)}</span></span>`).join('')}</div><p class="wv-photo-caption">${escHtml(s.notes)}</p></div>`).join('')}</div>
            ${acousticHtml}
          </article>
        </div>`;
    }
    if (state.activeTab === 'sling') {
      if (spec.loadoutSpec) {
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
        const weaponPhotos = (gallery.items || []).filter((it) => it.bucket === '武器与挂载');
        return `
          <div class="wv-panel">
            <article class="wv-card ui-pod">
              <div class="wv-card-head"><h2>一、主武器系统：${escHtml(gun.name || '机载主武器')}</h2><span class="wv-card-sub">${escHtml(gun.manufacturer || '')}</span></div>
              <div class="wv-kv-grid">
                <div class="wv-kv-cell"><span>口径与管数</span><strong>${escHtml(gun.caliber)} · ${fmtNum(gun.barrels)} 管</strong></div>
                <div class="wv-kv-cell"><span>射速</span><strong>${fmtNum(gun.rateOfFireRpm)} 发/分</strong></div>
                <div class="wv-kv-cell"><span>典型备弹 / 上限</span><strong>${fmtNum(gun.ammoTypical)} / ${fmtNum(gun.ammoDrumMax)} 发</strong></div>
                <div class="wv-kv-cell"><span>炮口初速</span><strong>${escHtml(gun.muzzleVelocityMps)} m/s</strong></div>
                <div class="wv-kv-cell"><span>平均后坐力</span><strong>${escHtml(gun.recoilForce)}</strong></div>
                <div class="wv-kv-cell"><span>全系统长 / 总重</span><strong>${escHtml(gun.systemLengthM)} m / ${escHtml(gun.systemWeightKg)} kg</strong></div>
                <div class="wv-kv-cell"><span>有效射程</span><strong>${fmtNum(gun.effectiveRangeM)} m</strong></div>
                <div class="wv-kv-cell"><span>典型弹药配比</span><strong>${escHtml(gun.combatMix)}</strong></div>
              </div>
              <div class="wv-grid-2">
                <div class="wv-subbox"><h3>弹种与安装说明</h3><ul class="wv-bullet-list">${(gun.ammoTypes || []).map((a) => `<li><strong class="wv-mono">${escHtml(a.code)}</strong>（${escHtml(a.type)}）：${escHtml(a.note)}</li>`).join('')}</ul>${gun.installationNote ? `<p class="wv-photo-caption">${escHtml(gun.installationNote)}</p>` : ''}</div>
                <div class="wv-subbox"><h3>驱动与瞄准吊舱</h3><p class="wv-photo-caption">${escHtml(gun.operation)}</p><p class="wv-photo-caption">${escHtml(gun.rateOfFireNote)}</p><p class="wv-photo-caption">${escHtml(lo.targetingPods)}</p></div>
              </div>
            </article>
            <article class="wv-card ui-pod">
              <div class="wv-card-head"><h2>二、外挂架站位与典型挂载（最大外挂 ${fmtNum(lo.maxExternalLoadKg)} kg）</h2></div>
              ${lo.hardpointsNote ? `<p class="wv-photo-caption">${escHtml(lo.hardpointsNote)}</p>` : ''}
              <div class="wv-table-wrap"><table class="wv-table"><thead><tr><th>站位号</th><th>位置</th><th>额定载重 (lb)</th><th>典型挂载</th></tr></thead><tbody>${(lo.hardpoints || []).map((hp) => `<tr><td class="wv-mono"><strong>${escHtml(hp.station)}</strong></td><td>${escHtml(hp.position)}</td><td class="wv-mono">${fmtNum(hp.ratedLb)} lb</td><td>${(hp.typicalStores || []).map((s) => escHtml(s)).join(' · ')}</td></tr>`).join('')}</tbody></table></div>
              <div class="wv-grid-2">${(lo.typicalLoadouts || []).map((tl) => `<div class="wv-subbox"><h3>${escHtml(tl.name)}</h3><ul class="wv-bullet-list">${(tl.stores || []).map((s) => `<li>${escHtml(s)}</li>`).join('')}</ul></div>`).join('')}</div>
            </article>
            <article class="wv-card ui-pod"><div class="wv-card-head"><h2>三、武器与挂载实拍</h2></div><div class="wv-gallery-grid">${weaponPhotos.map((it) => renderPhotoCard(it, bundle)).join('')}</div></article>
          </div>`;
      }
      const sling = spec.slingAndCargoSpec || {};
      const rig = sling.riggingReference || {};
      const slingPhotos = (gallery.items || []).filter((it) => it.bucket === '任务与吊运实拍');
      return `
        <div class="wv-panel">
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>${escHtml(sling.hookSystemName || '外挂吊运系统规范')}</h2></div>
            <div class="wv-grid-3">${(sling.hooks || []).map((h) => `<div class="wv-subbox"><h3>${escHtml(h.position)}</h3><div><span class="wv-pill wv-pill--gold wv-mono">${fmtNum(h.ratedLb)} lb / ${fmtNum(h.ratedKg)} kg</span></div><p class="wv-photo-caption">${escHtml(h.usage)}</p></div>`).join('')}</div>
            <div class="wv-grid-2">
              <div class="wv-subbox"><h3>军标吊运手册与索具规范</h3><ul class="wv-bullet-list">${(rig.standardManuals || []).map((m) => `<li>${escHtml(m)}</li>`).join('')}</ul><p class="wv-photo-caption">${escHtml(rig.standardSlings)}</p></div>
              <div class="wv-subbox"><h3>锚点与双机抬吊真实边界</h3><p class="wv-photo-caption">${escHtml(rig.groundClearanceRule)}</p><p class="wv-photo-caption">${escHtml(rig.dualLiftRealWorldNote)}</p></div>
            </div>
          </article>
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>任务与吊运实拍金标准</h2></div>
            <div class="wv-gallery-grid">${slingPhotos.map((it) => renderPhotoCard(it, bundle)).join('')}</div>
          </article>
        </div>`;
    }
    if (state.activeTab === 'gallery') {
      const items = gallery.items || [];
      const buckets = ['全部', ...(gallery.buckets || [])];
      const filtered = state.activeBucket === '全部' ? items : items.filter((it) => it.bucket === state.activeBucket);
      return `
        <div class="wv-panel">
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>分类实拍与线图图库（${items.length} 张全内联离线 WebP）</h2></div>
            <div class="wv-filter-group" id="wv-bucket-filters">${buckets.map((b) => `<button type="button" class="wv-chip-btn${state.activeBucket === b ? ' is-active' : ''}" data-bucket="${escHtml(b)}">${escHtml(b)} (${b === '全部' ? items.length : items.filter((x) => x.bucket === b).length})</button>`).join('')}</div>
            <div class="wv-gallery-grid">${filtered.map((it) => renderPhotoCard(it, bundle)).join('')}</div>
          </article>
        </div>`;
    }
    if (state.activeTab === 'refs') {
      return `<div class="wv-panel">${(refs.groups || []).map((grp) => `
        <article class="wv-card ui-pod">
          <div class="wv-card-head"><h2>${escHtml(grp.title)}</h2><span class="wv-card-sub">${escHtml(grp.description)}</span></div>
          <div class="wv-ref-list">${(grp.items || []).map((it) => `
            <div class="wv-ref-item">
              <div class="wv-ref-top"><div><span class="wv-pill wv-pill--mono">${escHtml(it.id)}</span> <span class="wv-pill">${escHtml(it.access)}</span></div>${it.url ? `<a class="ui-btn" href="${escHtml(it.url)}" target="_blank" rel="noopener">外部公开出处</a>` : ''}</div>
              <div class="wv-ref-title">${escHtml(it.title)}</div>
              <div class="wv-card-sub">${escHtml(it.org)} · ${escHtml(it.year)} · ${escHtml(it.type)}</div>
              <p class="wv-photo-caption">${escHtml(it.takeaway)}</p>
              ${it.localRelPath ? `<div class="wv-card-sub wv-mono">本机离线归档位置：local-data/武器资料库/${escHtml(entry.id)}/${escHtml(it.localRelPath)}（启动 8800 服务可在线直开）</div>` : ''}
            </div>`).join('')}</div>
        </article>`).join('')}</div>`;
    }
    if (state.activeTab === 'scavenger') {
      const map = spec.scavengerMapping || {};
      const gp = map.gameplayConfig || {};
      const srcRefs = [
        gp.configPath && `规则源码：${gp.configPath}`,
        gp.rendererPath && `渲染源码：${gp.rendererPath}`,
        gp.balancePath && `数值基底：${gp.balancePath}`,
        gp.audioPath && `声学源码：${gp.audioPath}`,
      ].filter(Boolean);
      return `
        <div class="wv-panel">
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>本仓 3D 模型实测几何与实机尺度对照</h2></div>
            <div class="wv-grid-2">${(map.models || []).map((m) => `
              <div class="wv-subbox">
                <h3>${escHtml(m.unitId)} · ${escHtml(m.displayName)}</h3>
                <span class="wv-pill wv-pill--safe">${escHtml(m.scaleAccuracyNote)}</span>
                <div class="wv-kv-grid">
                  <div class="wv-kv-cell"><span>实测包围盒</span><strong>${m.measuredBoundsM.width.toFixed(2)}×${m.measuredBoundsM.height.toFixed(2)}×${m.measuredBoundsM.length.toFixed(2)} m</strong></div>
                  <div class="wv-kv-cell"><span>实机对照基准</span><strong>${m.realWorldRefM.width}×${m.realWorldRefM.height}×${m.realWorldRefM.length} m</strong></div>
                  <div class="wv-kv-cell"><span>LOD0/1/2 面数</span><strong>${fmtNum(m.lod0Tris)} / ${fmtNum(m.lod1Tris)} / ${fmtNum(m.lod2Tris)}</strong></div>
                  <div class="wv-kv-cell"><span>原模 / LOD0 DC</span><strong>${fmtNum(m.originalTris)} / ${m.drawCallsLod0} DC</strong></div>
                </div>
                <div class="wv-card-sub wv-mono">${escHtml(m.parts)} · ${escHtml(m.metaPath)}</div>
              </div>`).join('')}</div>
          </article>
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>音频资产与玩法参数映射</h2></div>
            ${(map.audioAssets || []).map((a) => `<div class="wv-audio-box"><div><strong class="wv-mono">${escHtml(a.assetId)}</strong><div class="wv-card-sub">${escHtml(a.format)}</div><div class="wv-card-sub">${escHtml(a.bindingNote)}</div></div><span class="wv-pill wv-pill--mono">${escHtml(a.runtimePath)}</span></div>`).join('')}
            <div class="wv-kv-grid">${Object.entries(gp.currentValues || {}).map(([k, v]) => `<div class="wv-kv-cell"><span>${escHtml(k)}</span><strong>${escHtml(fmtConfigVal(v))}</strong></div>`).join('')}</div>
            <div class="wv-card-sub wv-mono">${escHtml(srcRefs.join(' · '))}</div>
          </article>
          <article class="wv-card ui-pod">
            <div class="wv-card-head"><h2>待 Phase 2 改造台账</h2></div>
            <div class="wv-ref-list">${(map.phase2Backlog || []).map((b) => `
              <div class="wv-ref-item">
                <div class="wv-ref-top"><div><span class="wv-pill ${b.priority === 'P0' ? 'wv-pill--danger' : 'wv-pill--warn'}">${escHtml(b.priority)}</span> <span class="wv-pill wv-pill--mono">${escHtml(b.id)}</span> ${b.status ? `<span class="wv-pill">${escHtml(b.status)}</span>` : ''}</div><span class="wv-card-sub wv-mono">${escHtml(b.location)}</span></div>
                <div class="wv-ref-title">${escHtml(b.title)}</div>
                <p class="wv-photo-caption"><strong>现状证据：</strong>${escHtml(b.evidence)}</p>
                <p class="wv-photo-caption"><strong>拟定方案：</strong>${escHtml(b.plannedFix)}</p>
              </div>`).join('')}</div>
          </article>
        </div>`;
    }
    if (state.activeTab === 'guide') {
      return `<div class="wv-panel"><article class="wv-card ui-pod"><div class="wv-card-head"><h2>Agent 与开发考据阅读指引</h2><span class="wv-card-sub wv-mono">${escHtml(entry.agentGuidePath || '—')}</span></div><div class="wv-markdown">${agentGuide ? renderMarkdown(agentGuide) : '<p>该条目暂未编写 Agent 阅读指引。</p>'}</div></article></div>`;
    }
    if (state.activeTab === 'doc') {
      return `<div class="wv-panel"><article class="wv-card ui-pod"><div class="wv-card-head"><h2>完整九维标准化档案原文</h2><span class="wv-card-sub wv-mono">${escHtml(entry.docPath)}</span></div><div class="wv-markdown">${renderMarkdown(markdown)}</div></article></div>`;
    }
    const renderLogs = (logs, pfx) => (logs || []).map((x) => `<div class="wv-release-item"><div class="wv-ref-top"><strong>${escHtml(pfx)} v${escHtml(x.version)}</strong><span class="wv-pill wv-pill--mono">${escHtml(x.date)}</span></div><p class="wv-photo-caption">${escHtml(x.summary)}</p><ul class="wv-bullet-list">${(x.changes || []).map((c) => `<li>${escHtml(c)}</li>`).join('')}</ul></div>`).join('');
    return `
      <div class="wv-panel">
        <article class="wv-card ui-pod"><div class="wv-card-head"><h2>档案版本演进（${escHtml(entry.id)}）</h2></div><div class="wv-timeline">${renderLogs(spec.changelog, entry.id)}</div></article>
        <article class="wv-card ui-pod"><div class="wv-card-head"><h2>资料库总库演进（weapon-vault-v1）</h2></div><div class="wv-timeline">${renderLogs(DATA.vault.changelog, 'Weapon Vault')}</div></article>
      </div>`;
  }

  function openLightbox(items, idx) {
    if (!items.length) return;
    state.lightboxItems = items;
    state.lightboxIndex = Math.max(0, Math.min(idx, items.length - 1));
    updateLightbox();
    dom.lightbox.hidden = false;
  }

  function closeLightbox() {
    dom.lightbox.hidden = true;
  }

  function updateLightbox() {
    const bundle = DATA.bundles[state.selectedId];
    const item = state.lightboxItems[state.lightboxIndex];
    if (!bundle || !item) return;
    dom.lbId.textContent = `${item.id} (${state.lightboxIndex + 1}/${state.lightboxItems.length})`;
    dom.lbBucket.textContent = item.bucket;
    dom.lbVariant.textContent = item.variant;
    dom.lbImg.src = imgUri(photoRepoPath(bundle, item));
    dom.lbImg.alt = item.caption;
    dom.lbCaption.textContent = item.caption;
    dom.lbCallouts.innerHTML = (item.callouts || []).map((c) => `<li>${escHtml(c)}</li>`).join('');
    if (item.sourcePageUrl) { dom.lbSourceLink.href = item.sourcePageUrl; dom.lbSourceLink.hidden = false; }
    else { dom.lbSourceLink.hidden = true; }
    dom.lbTech.innerHTML = `
      <dt>分辨率</dt><dd class="wv-mono">${item.width} × ${item.height} px (${fmtBytes(item.bytes)})</dd>
      <dt>版权许可</dt><dd>${escHtml(item.license)}</dd>
      <dt>拍摄/来源</dt><dd>${escHtml(item.author || '—')}</dd>
      <dt>拍摄日期</dt><dd class="wv-mono">${escHtml(item.date || '—')}</dd>
      <dt>WebP 摘要</dt><dd class="wv-mono">${escHtml((item.sha256 || '').slice(0, 32))}…</dd>
    `;
  }

  function renderMain() {
    const bundle = DATA.bundles[state.selectedId];
    if (!bundle) return;
    const { entry, spec, gallery } = bundle;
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
          </div>
          <div class="wv-hero-media" id="wv-hero-media">
            <img src="${imgUri(entry.coverImage)}" alt="${escHtml(entry.title)}" />
            <div class="wv-hero-media-cap"><span>主视角封面 · 点击开启离线灯箱</span><span class="wv-mono">${(gallery.items || []).length} 张图</span></div>
          </div>
        </div>
        <div class="wv-kpi-grid">${(spec.headlineMetrics || []).map((m) => `<div class="wv-kpi-cell"><span class="wv-kpi-label">${escHtml(m.label)}</span><strong class="wv-kpi-val">${escHtml(m.value)}</strong><span class="wv-kpi-note">${escHtml(m.note)}</span></div>`).join('')}</div>
      </section>
      <nav class="wv-tabs-bar ui-pod">
        <div class="wv-seg-tabs" id="wv-section-tabs" role="tablist">${TABS.map((t) => `<button type="button" class="wv-tab-btn${t.id === state.activeTab ? ' is-active' : ''}" data-tab="${t.id}">${escHtml(t.id === 'sling' && spec.loadoutSpec ? '武器与挂载规范' : t.label)}${t.id === 'gallery' ? ` (${(gallery.items || []).length})` : ''}</button>`).join('')}</div>
        <span class="wv-card-sub wv-mono">离线导出版 · 核验 ${escHtml(entry.updatedAt)}</span>
      </nav>
      ${renderTabBody(bundle)}
    `;

    document.getElementById('wv-section-tabs')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.wv-tab-btn');
      if (!btn) return;
      state.activeTab = btn.dataset.tab;
      renderMain();
    });
    document.getElementById('wv-hero-media')?.addEventListener('click', () => openLightbox(gallery.items || [], 0));
    document.getElementById('wv-bucket-filters')?.addEventListener('click', (ev) => {
      const btn = ev.target.closest('.wv-chip-btn');
      if (!btn) return;
      state.activeBucket = btn.dataset.bucket || '全部';
      renderMain();
    });
    dom.main.querySelectorAll('.wv-photo-card').forEach((card) => {
      card.addEventListener('click', () => {
        const pid = card.dataset.photoId;
        const ids = Array.from(dom.main.querySelectorAll('.wv-photo-card')).map((el) => el.dataset.photoId);
        const visible = (gallery.items || []).filter((it) => ids.includes(it.id));
        openLightbox(visible, Math.max(0, visible.findIndex((it) => it.id === pid)));
      });
    });
  }

  dom.vaultVer.textContent = `离线单文件快照 v${DATA.vault.vaultVersion}`;
  dom.countBadge.textContent = `${DATA.vault.entries.length} 份档案`;
  dom.search.addEventListener('input', () => { state.searchQuery = dom.search.value; renderSidebar(); });
  dom.categoryFilters.addEventListener('click', (ev) => {
    const btn = ev.target.closest('.wv-chip-btn');
    if (btn) { state.activeCategory = btn.dataset.cat || '全部'; renderSidebar(); }
  });
  dom.entryList.addEventListener('click', (ev) => {
    const card = ev.target.closest('.wv-entry-card');
    if (card) { state.selectedId = card.dataset.id; state.activeBucket = '全部'; renderSidebar(); renderMain(); }
  });
  dom.lbClose.addEventListener('click', closeLightbox);
  dom.lbBackdrop.addEventListener('click', closeLightbox);
  dom.lbPrev.addEventListener('click', () => {
    if (!state.lightboxItems.length) return;
    state.lightboxIndex = (state.lightboxIndex - 1 + state.lightboxItems.length) % state.lightboxItems.length;
    updateLightbox();
  });
  dom.lbNext.addEventListener('click', () => {
    if (!state.lightboxItems.length) return;
    state.lightboxIndex = (state.lightboxIndex + 1) % state.lightboxItems.length;
    updateLightbox();
  });
  window.addEventListener('keydown', (ev) => {
    if (dom.lightbox.hidden) return;
    if (ev.key === 'Escape') closeLightbox();
    else if (ev.key === 'ArrowLeft') dom.lbPrev.click();
    else if (ev.key === 'ArrowRight') dom.lbNext.click();
  });

  renderSidebar();
  renderMain();
})();
"""


def _offline_tokens() -> str:
    """保留界面令牌与随附许可，避免 file:// 离线打开时去磁盘根目录查找字体。"""
    folder = ROOT / "public/assets/ui/field-terminal"
    css = TOKEN_CSS_PATH.read_text(encoding="utf-8")
    licenses = []
    for font, license_name in (("anybody", "anybody"), ("martian-mono", "martian-mono"), ("field-sc", "noto-sans-sc")):
        url = f"/public/assets/ui/field-terminal/{font}.woff2"
        if url not in css:
            continue
        encoded = base64.b64encode((folder / f"{font}.woff2").read_bytes()).decode("ascii")
        css = css.replace(url, "data:font/woff2;base64," + encoded)
        license_text = (folder / f"{license_name}-LICENSE.txt").read_text(encoding="utf-8")
        licenses.append(f"/* {font}.woff2\n{license_text}\n*/")
    if re.search(r"url\(\s*['\"]?/", css):
        raise ValueError("离线图鉴存在未内嵌的界面令牌资源")
    return "\n".join([css, *licenses])


def render_html(payload: dict, vault_ver: str) -> str:
    token_css = _offline_tokens()
    app_css = APP_CSS_PATH.read_text(encoding="utf-8")
    data_json = _json_for_script_tag(payload)
    title = html.escape(f"Scavenger 武器研究档案离线单文件图鉴 v{vault_ver}")

    doc = f"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{title}</title>
  <style>
{token_css}
{OFFLINE_EXTRA_CSS}
{app_css}
  </style>
</head>
<body class="wv-body">
  <header class="wv-topbar">
    <div class="wv-brand">
      <div class="wv-brand-text">
        <span class="ui-eyebrow">SCAVENGER RESEARCH ARCHIVE · OFFLINE STANDALONE SNAPSHOT</span>
        <h1>Scavenger 武器研究档案 · 离线单文件图鉴</h1>
      </div>
    </div>
    <div class="wv-topbar-meta">
      <span class="wv-pill wv-pill--gold" id="wv-vault-ver">v{html.escape(vault_ver)}</span>
      <span class="wv-pill" id="wv-count-badge">0 份档案</span>
      <span class="wv-pill wv-pill--safe">零外网 CDN · 全图内嵌可离线查阅</span>
    </div>
  </header>

  <main class="wv-shell">
    <aside class="wv-sidebar ui-pod" aria-label="武器资料库目录">
      <div class="wv-sidebar-head">
        <input id="wv-search" class="wv-search" type="search" placeholder="搜索代号、型号、标签或本仓单位…" autocomplete="off" />
        <div class="wv-filter-group" id="wv-category-filters" role="group" aria-label="按装备分类筛选"></div>
      </div>
      <div class="wv-entry-list" id="wv-entry-list" role="listbox" aria-label="已入库武器档案"></div>
      <div class="wv-sidebar-foot" id="wv-sidebar-foot"></div>
    </aside>
    <section class="wv-main" id="wv-main" aria-label="武器档案详情"></section>
  </main>

  <div class="wv-lightbox" id="wv-lightbox" hidden role="dialog" aria-modal="true" aria-label="离线图库大图检视">
    <div class="wv-lightbox-backdrop" id="wv-lightbox-backdrop"></div>
    <div class="wv-lightbox-dialog ui-pod">
      <div class="wv-lightbox-head">
        <div class="wv-lightbox-title-wrap">
          <span class="wv-pill wv-pill--gold" id="wv-lb-id">IMG-01</span>
          <span class="wv-pill" id="wv-lb-bucket">外观全景</span>
          <strong id="wv-lb-variant"></strong>
        </div>
        <div class="wv-lightbox-actions">
          <a class="ui-btn" id="wv-lb-source-link" href="#" target="_blank" rel="noopener" hidden>外部出处</a>
          <button type="button" class="ui-btn" id="wv-lb-prev">← 上一张</button>
          <button type="button" class="ui-btn" id="wv-lb-next">下一张 →</button>
          <button type="button" class="ui-btn ui-btn--primary" id="wv-lb-close">关闭 (ESC)</button>
        </div>
      </div>
      <div class="wv-lightbox-body">
        <div class="wv-lightbox-stage"><img id="wv-lb-img" alt="" /></div>
        <aside class="wv-lightbox-meta">
          <p class="wv-lb-caption" id="wv-lb-caption"></p>
          <div class="wv-lb-section"><span class="ui-eyebrow">关键观测点</span><ul class="wv-callout-list" id="wv-lb-callouts"></ul></div>
          <div class="wv-lb-section"><span class="ui-eyebrow">版权与校验信息</span><dl class="wv-meta-dl" id="wv-lb-tech"></dl></div>
        </aside>
      </div>
    </div>
  </div>

  <script id="wv-offline-data" type="application/json">{data_json}</script>
  <script>{OFFLINE_JS}</script>
</body>
</html>
"""
    if ABS_PATH_RE.search(doc):
        raise ValueError("离线导出 HTML 检测到疑似本机绝对路径泄露，已中止写盘")
    return doc


def main() -> int:
    parser = argparse.ArgumentParser(description="导出 Scavenger 武器资料库离线单文件 HTML 图鉴")
    parser.add_argument("--output", type=str, default="", help="自定义输出 HTML 路径（默认写入 reports/武器资料库/武器资料库-v<版本>.html）")
    args = parser.parse_args()

    payload, vault_ver = build_offline_bundle()
    out_path = Path(args.output) if args.output else (DEFAULT_OUT_DIR / f"武器资料库-v{vault_ver}.html")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    html_text = render_html(payload, vault_ver)
    html_bytes = len(html_text.encode("utf-8"))
    used_profile = None
    if html_bytes > TARGET_MAX_HTML_BYTES and _PilImage is not None:
        for max_side, quality in ADAPTIVE_PROFILES:
            payload, vault_ver = build_offline_bundle(max_side=max_side, quality=quality)
            html_text = render_html(payload, vault_ver)
            html_bytes = len(html_text.encode("utf-8"))
            used_profile = (max_side, quality)
            if html_bytes <= TARGET_MAX_HTML_BYTES:
                break
    if html_bytes >= HARD_MAX_HTML_BYTES:
        raise RuntimeError(f"离线导出 HTML 体积超 5 MB 红线：{html_bytes / (1024 * 1024):.2f} MB")

    out_path.write_text(html_text, encoding="utf-8")

    size_mb = html_bytes / (1024 * 1024)
    profile_note = f", 内存重编码={used_profile[0]}px/q{used_profile[1]}" if used_profile else ""
    print(f"[导出完成] {out_path.relative_to(ROOT).as_posix()} ({size_mb:.2f} MB, 档案 {len(payload['bundles'])} 份, 内嵌图 {len(payload['images'])} 张{profile_note})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
