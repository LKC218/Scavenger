/**
 * 百科全书正文渲染器（codex-md-v1）。
 *
 * 将条目 `百科.md`（GitHub 兼容 Markdown + facts / timeline / glossary / ingame 扩展块、
 * `> [!TIP]` / `> [!NOTE]` 提示卡与 `[^n]` 脚注）解析为结构化文章，并按上下文渲染为 HTML。
 * 语法契约见 docs/武器资料库/规范与模板.md 第六节。纯函数、零 DOM 依赖，可在离线导出中复用。
 */

const FENCE_KINDS = new Set(['facts', 'timeline', 'glossary', 'ingame']);
const CJK_RE = /[\u3400-\u9fff]/g;

/** 转义 HTML 特殊字符，确保零 DOM 依赖离线复用时防止文本注入。 */
export function escHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function splitPipes(line) {
  return line.split('|').map((cell) => cell.trim());
}

/** 解析 Markdown 为 { title, lead, facts, glossary, footnotes, sections[], intro[], plainText }。 */
export function parseCodexMarkdown(mdText) {
  const lines = String(mdText || '').replace(/\r\n?/g, '\n').split('\n');
  const doc = { title: '', lead: '', facts: [], glossary: [], footnotes: [], sections: [], intro: [] };
  let current = null;
  const pushBlock = (block) => {
    if (current) current.blocks.push(block);
    else doc.intro.push(block);
  };

  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trimEnd();
    const trimmed = line.trim();

    if (!trimmed) { i += 1; continue; }

    const fence = trimmed.match(/^```\s*([a-z]+)?\s*$/i);
    if (fence) {
      const kind = (fence[1] || '').toLowerCase();
      const body = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        if (lines[i].trim()) body.push(lines[i].trim());
        i += 1;
      }
      i += 1;
      if (kind === 'facts') {
        for (const row of body) {
          const [label, value, note] = splitPipes(row);
          if (label && value) doc.facts.push({ label, value, note: note || '' });
        }
      } else if (kind === 'glossary') {
        for (const row of body) {
          const [term, desc] = splitPipes(row);
          if (term && desc) doc.glossary.push({ term, desc });
        }
      } else if (kind === 'timeline') {
        const items = body.map((row) => {
          const [year, name, desc, image] = splitPipes(row);
          return { year: year || '', name: name || '', desc: desc || '', image: image || '' };
        }).filter((it) => it.name);
        pushBlock({ type: 'timeline', items });
      } else if (kind === 'ingame') {
        const items = body.map((row) => {
          const [unitId, name, desc] = splitPipes(row);
          return { unitId: unitId || '', name: name || '', desc: desc || '' };
        }).filter((it) => it.unitId);
        pushBlock({ type: 'ingame', items });
      } else if (!FENCE_KINDS.has(kind)) {
        pushBlock({ type: 'code', text: body.join('\n') });
      }
      continue;
    }

    const fn = trimmed.match(/^\[\^([^\]]+)\]:\s*(.+)$/);
    if (fn) {
      const text = fn[2];
      const urlMatch = text.match(/(https?:\/\/\S+)\s*$/);
      const label = urlMatch ? text.slice(0, urlMatch.index).replace(/\s*[—-]\s*$/, '').trim() : text;
      doc.footnotes.push({ id: fn[1], text: label, url: urlMatch ? urlMatch[1] : '' });
      i += 1;
      continue;
    }

    const h = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (h) {
      const level = h[1].length;
      if (level === 1) {
        doc.title = h[2].trim();
      } else if (level === 2) {
        current = { id: '', title: h[2].trim(), blocks: [] };
        doc.sections.push(current);
      } else {
        pushBlock({ type: 'h3', text: h[2].trim() });
      }
      i += 1;
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quote = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quote.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const alert = (quote[0] || '').match(/^\[!(TIP|NOTE)\]\s*(.*)$/i);
      if (alert) {
        const rest = [alert[2], ...quote.slice(1)].filter((s) => s.trim());
        pushBlock({ type: alert[1].toLowerCase(), text: rest.join(' ') });
      } else if (!doc.lead && !current && doc.intro.length === 0) {
        doc.lead = quote.join(' ').trim();
      } else {
        pushBlock({ type: 'quote', text: quote.join(' ') });
      }
      continue;
    }

    const img = trimmed.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (img) {
      pushBlock({ type: 'figure', caption: img[1].trim(), src: img[2].trim() });
      i += 1;
      continue;
    }

    if (trimmed.startsWith('|') && i + 1 < lines.length && /^\|[\s:|-]+\|$/.test(lines[i + 1].trim())) {
      const header = splitPipes(trimmed.slice(1, -1));
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        rows.push(splitPipes(lines[i].trim().slice(1, -1)));
        i += 1;
      }
      pushBlock({ type: 'table', header, rows });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const items = [];
      const re = ordered ? /^\d+\.\s+/ : /^[-*]\s+/;
      while (i < lines.length && re.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(re, ''));
        i += 1;
      }
      pushBlock({ type: ordered ? 'ol' : 'ul', items });
      continue;
    }

    const para = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t || /^(#{1,3}\s|>|```|!\[|\||[-*]\s|\d+\.\s|\[\^)/.test(t)) break;
      para.push(t);
      i += 1;
    }
    if (para.length) pushBlock({ type: 'p', text: para.join('') });
    else i += 1;
  }

  // D3：过滤仅包含抽取块（如 glossary/facts）导致正文为空的章节，并按序重排 id
  doc.sections = doc.sections
    .filter((sec) => sec.blocks.length > 0)
    .map((sec, idx) => ({ ...sec, id: `cx-sec-${idx + 1}` }));

  doc.plainText = collectPlainText(doc);
  return doc;
}

function collectPlainText(doc) {
  const parts = [doc.lead];
  for (const sec of doc.sections) {
    parts.push(sec.title);
    for (const b of sec.blocks) {
      if (b.text) parts.push(b.text);
      if (b.items) parts.push(b.items.map((it) => (typeof it === 'string' ? it : `${it.name} ${it.desc}`)).join(' '));
    }
  }
  return parts.join(' ');
}

/** 中文阅读时长估算（按每分钟约 420 字）。 */
export function estimateReadingMinutes(doc) {
  const text = doc.plainText || '';
  const cjk = (text.match(CJK_RE) || []).length;
  const latinWords = text.replace(CJK_RE, ' ').split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round((cjk + latinWords * 1.5) / 420));
}

function renderInline(raw, ctx) {
  let s = escHtml(raw);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\[\^([^\]]+)\]/g, (_, id) => {
    const n = ctx.footnoteIndex.get(id);
    if (!n) return '';
    return `<sup class="cx-fn-ref"><a href="#cx-fn-${escHtml(id)}" aria-label="参考来源 ${n}">${n}</a></sup>`;
  });
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return applyGlossary(s, ctx);
}

/** 在纯文本切片中匹配尚未标记的术语（按最早位置优先、同位置最长词优先），避免漏掉同段多术语。 */
function highlightTermsInPlainSegment(segment, ctx) {
  let remaining = segment;
  let out = '';
  while (remaining) {
    let bestHit = null;
    for (const g of ctx.glossary) {
      if (ctx.usedTerms.has(g.term)) continue;
      const needle = escHtml(g.term);
      const at = remaining.indexOf(needle);
      if (at < 0) continue;
      if (!bestHit || at < bestHit.at || (at === bestHit.at && needle.length > bestHit.needle.length)) {
        bestHit = { at, needle, item: g };
      }
    }
    if (!bestHit) {
      out += remaining;
      break;
    }
    ctx.usedTerms.add(bestHit.item.term);
    const termIdx = ctx.matchedTerms.length + 1;
    ctx.matchedTerms.push({ index: termIdx, term: bestHit.item.term, desc: bestHit.item.desc });
    const termHtml = bestHit.needle;
    out += remaining.slice(0, bestHit.at);
    out += `<span class="cx-term" tabindex="0" role="button" data-term-idx="${termIdx}" data-term="${termHtml}" aria-label="术语旁注 ${termIdx}：${termHtml}">${termHtml}<sup class="cx-term-sup">${termIdx}</sup><span class="cx-term-pop" role="tooltip"><strong>${termHtml}</strong>${escHtml(bestHit.item.desc)}</span></span>`;
    remaining = remaining.slice(bestHit.at + termHtml.length);
  }
  return out;
}

/** 正文中术语首次出现处加悬停与旁注联动标记（跳过标签内部）。 */
function applyGlossary(html, ctx) {
  if (!ctx.glossary.length) return html;
  const segments = html.split(/(<[^>]+>)/);
  let insideSkip = 0;
  for (let k = 0; k < segments.length; k += 1) {
    const seg = segments[k];
    if (seg.startsWith('<')) {
      if (/^<(?:a|sup|code)\b/.test(seg)) insideSkip += 1;
      else if (/^<\/(?:a|sup|code)>/.test(seg)) insideSkip = Math.max(0, insideSkip - 1);
      continue;
    }
    if (insideSkip) continue;
    segments[k] = highlightTermsInPlainSegment(seg, ctx);
  }
  return segments.join('');
}

function renderFigure(block, ctx) {
  const img = ctx.resolveImage(block.src);
  if (!img) return '';
  const index = ctx.figures.length;
  const isBp = Boolean(img.isBlueprint);
  ctx.figures.push({ ...img, isBlueprint: isBp, caption: block.caption });
  const credit = img.credit ? `<span class="cx-figure-credit">${escHtml(img.credit)}</span>` : '';
  const ratio = img.width && img.height ? ` style="aspect-ratio:${img.width} / ${img.height}"` : '';
  const bpClass = isBp ? ' is-blueprint' : '';
  const bpTag = isBp ? '<span class="cx-figure-tag">蓝图线稿 · 点击放大</span>' : '';
  return `
    <figure class="cx-figure${bpClass}">
      <button type="button" class="cx-figure-btn" data-figure-index="${index}" aria-label="放大查看：${escHtml(block.caption)}">
        ${bpTag}
        <img src="${escHtml(img.url)}" alt="${escHtml(block.caption)}" loading="lazy" decoding="async"${ratio} />
      </button>
      <figcaption><span>${escHtml(block.caption)}</span>${credit}</figcaption>
    </figure>`;
}

function renderTimeline(block, ctx) {
  const cards = block.items.map((it) => {
    const img = it.image ? ctx.resolveImage(it.image) : null;
    let media = '';
    if (img) {
      const index = ctx.figures.length;
      const isBp = Boolean(img.isBlueprint);
      ctx.figures.push({ ...img, isBlueprint: isBp, caption: `${it.year} · ${it.name}：${it.desc}` });
      media = `<button type="button" class="cx-tl-media${isBp ? ' is-blueprint' : ''}" data-figure-index="${index}" aria-label="放大查看 ${escHtml(it.name)}"><img src="${escHtml(img.url)}" alt="${escHtml(it.name)}" loading="lazy" decoding="async" /></button>`;
    }
    return `
      <li class="cx-tl-card">
        ${media}
        <div class="cx-tl-body">
          <span class="cx-tl-year">${escHtml(it.year)}</span>
          <strong class="cx-tl-name">${escHtml(it.name)}</strong>
          <p>${renderInline(it.desc, ctx)}</p>
        </div>
      </li>`;
  }).join('');
  return `<ol class="cx-timeline" aria-label="型号演进时间轴">${cards}</ol>`;
}

function renderIngame(block, ctx) {
  const cards = block.items.map((it) => `
    <div class="cx-ingame-card">
      <div class="cx-ingame-text">
        <span class="cx-ingame-tag">SCAVENGER 游戏单位</span>
        <strong>${escHtml(it.name)}</strong>
        <p>${renderInline(it.desc, ctx)}</p>
      </div>
      ${ctx.offline ? '' : `<a class="ui-btn ui-btn--sm ui-btn--primary" href="/armory?unit=${encodeURIComponent(it.unitId)}">在武器库查看 3D</a>`}
    </div>`).join('');
  const compareHtml = ctx.compareHtml && !ctx.compareInserted ? (ctx.compareInserted = true, ctx.compareHtml) : '';
  return `<div class="cx-ingame">${cards}</div>${compareHtml}`;
}

function renderBlock(block, ctx) {
  switch (block.type) {
    case 'p': {
      const cls = !ctx.openingMarked ? (ctx.openingMarked = true, ' class="cx-p is-opening"') : ' class="cx-p"';
      return `<p${cls}>${renderInline(block.text, ctx)}</p>`;
    }
    case 'h3': return `<h3>${renderInline(block.text, ctx)}</h3>`;
    case 'ul': return `<ul>${block.items.map((t) => `<li>${renderInline(t, ctx)}</li>`).join('')}</ul>`;
    case 'ol': return `<ol>${block.items.map((t) => `<li>${renderInline(t, ctx)}</li>`).join('')}</ol>`;
    case 'quote': return `<blockquote>${renderInline(block.text, ctx)}</blockquote>`;
    case 'tip': return `<aside class="cx-callout cx-callout--tip"><span class="cx-callout-label">FIELD DISPATCH // 你知道吗</span><p>${renderInline(block.text, ctx)}</p></aside>`;
    case 'note': return `<aside class="cx-callout cx-callout--note"><span class="cx-callout-label">TECHNICAL NOTE // 说明</span><p>${renderInline(block.text, ctx)}</p></aside>`;
    case 'figure': return renderFigure(block, ctx);
    case 'timeline': return renderTimeline(block, ctx);
    case 'ingame': return renderIngame(block, ctx);
    case 'table': return `
      <div class="cx-table-wrap"><table class="cx-table">
        <thead><tr>${block.header.map((c) => `<th>${renderInline(c, ctx)}</th>`).join('')}</tr></thead>
        <tbody>${block.rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c, ctx)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></div>`;
    case 'code': return `<pre class="cx-code">${escHtml(block.text)}</pre>`;
    default: return '';
  }
}

/**
 * 渲染文章主体。
 * @param {ReturnType<typeof parseCodexMarkdown>} doc
 * @param {{ resolveImage: (rel: string) => ({url: string, credit?: string, width?: number, height?: number, isBlueprint?: boolean} | null), offline?: boolean, compareHtml?: string }} options
 * @returns {{ sectionsHtml: string, figures: object[], toc: {id: string, title: string}[], matchedTerms: {index: number, term: string, desc: string}[], unmatchedTerms: {term: string, desc: string}[] }}
 */
export function renderCodexBody(doc, options) {
  const ctx = {
    resolveImage: options.resolveImage,
    offline: Boolean(options.offline),
    compareHtml: options.compareHtml || '',
    compareInserted: false,
    openingMarked: false,
    glossary: [...doc.glossary].sort((a, b) => b.term.length - a.term.length),
    usedTerms: new Set(),
    matchedTerms: [],
    footnoteIndex: new Map(doc.footnotes.map((f, idx) => [f.id, idx + 1])),
    figures: [],
  };
  const introHtml = doc.intro.map((b) => renderBlock(b, ctx)).join('');
  const sectionsHtml = doc.sections.map((sec, idx) => `
    <section class="cx-section" id="${sec.id}" data-cx-spy="${sec.id}" aria-labelledby="${sec.id}-h">
      <h2 id="${sec.id}-h"><span class="cx-sec-num">${String(idx + 1).padStart(2, '0')}</span>${escHtml(sec.title)}</h2>
      ${sec.blocks.map((b) => renderBlock(b, ctx)).join('')}
    </section>`).join('');

  const unmatchedTerms = doc.glossary.filter((g) => !ctx.usedTerms.has(g.term));

  return {
    sectionsHtml: introHtml + sectionsHtml,
    figures: ctx.figures,
    toc: doc.sections.map((s) => ({ id: s.id, title: s.title })),
    matchedTerms: ctx.matchedTerms,
    unmatchedTerms,
  };
}
