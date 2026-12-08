/**
 * 载具详情参数卡（I 键展开）与底栏兵牌悬停摘要卡渲染器。
 */

import {
  VEHICLE_SILHOUETTES,
  WEAPON_ICONS,
  resolveWeaponIconKind,
} from '../图标与标绘.mjs';
import { escapeXmlText } from './常量与基础工具.mjs';

function formatVdClock(sec) {
  const s = Math.max(0, Math.round(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function buildVdVehicleSvg(kind, size = 15) {
  const d = VEHICLE_SILHOUETTES[kind] || VEHICLE_SILHOUETTES.mbt;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`;
}

function buildVdWeaponSvg(rawKind, size = 14) {
  const key = resolveWeaponIconKind(rawKind);
  const d = (WEAPON_ICONS[key] || WEAPON_ICONS.cannon).d;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="${d}"/></svg>`;
}

function buildVdPipsHtml(score, tone = 'select', segments = 5) {
  const segCount = segments === 10 ? 10 : 5;
  const rawScore = Number(score) || 0;
  const lit = segCount === 10
    ? Math.max(1, Math.min(10, Math.round(rawScore)))
    : Math.max(1, Math.min(5, Math.round(rawScore / 2)));
  const t = escapeXmlText(tone || 'select');
  const segAttr = segCount === 10 ? ' data-segments="10"' : '';
  let html = `<span class="ui-vd-pips"${segAttr} aria-label="${Math.round(rawScore)} / 10">`;
  for (let i = 0; i < segCount; i += 1) {
    html += `<i class="${i < lit ? 'is-lit is-on' : ''}" data-tone="${t}"></i>`;
  }
  return `${html}</span>`;
}

/**
 * 渲染共享载具参数详情卡（同时服务 /play 右下舱上浮宽体卡、/armory 右侧档案与 /ui-spec 活体演示）。
 */
export function renderVehicleDetailCard(containerEl, spec, options = {}) {
  if (!containerEl || !spec) return null;
  const {
    narrow = false,
    dossier = false,
    showClose = true,
    hideHead = false,
    foldOpen = false,
    onClose = null,
    onWeaponClick = null,
  } = options;

  const isArmory = spec.mode === 'armory';
  const isDossier = Boolean(dossier);
  const isPlane = Boolean(spec.usesFuel && spec.fuel);
  const channel = spec.channel || 'ground';
  const fuel = isPlane ? spec.fuel : null;
  const fuelIsBingo = Boolean(isPlane && !isArmory && (fuel.bingoState === 'bingo' || fuel.bingoState === 'rtb_bingo'));
  const fuelIsLow = Boolean(isPlane && !isArmory && !fuelIsBingo && fuel.bingoState === 'low');

  let statusLbl = '机体耐久 (HP)';
  let statusVal = '';
  let statusValHtml = '';
  let statusValCls = '';
  let barPct = 100;
  let barColor = `var(--ui-ch-${channel})`;
  let bonusHtml = '';
  let bingoTickHtml = '';

  if (isPlane && fuel) {
    barPct = Math.max(0, Math.min(100, Math.round(fuel.pct ?? 100)));
    const rateTxt = Number(fuel.burnRate || 1).toFixed(2).replace(/\.00$/, '.0');
    statusLbl = isArmory
      ? '战术燃油 · 满油巡航'
      : `战术燃油 · ${escapeXmlText(fuel.modeLabel || '巡航')} ${rateTxt}×`;
    statusVal = isArmory
      ? `100% · ${formatVdClock(fuel.maxSec)} (红线 ${Math.round(fuel.bingoThresholdPct)}%)`
      : `${barPct}% · ${formatVdClock(fuel.remainSec)}${fuelIsBingo ? ' [BINGO]' : ` (红线 ${Math.round(fuel.bingoThresholdPct)}%)`}`;
    statusValHtml = (isDossier && isArmory)
      ? `<strong>100%</strong><span class="ui-vd-unit"> · ${escapeXmlText(formatVdClock(fuel.maxSec))}</span><span class="ui-vd-bingo-pill">Bingo ${Math.round(fuel.bingoThresholdPct)}%</span>`
      : escapeXmlText(statusVal);
    barColor = fuelIsBingo ? 'var(--ui-state-danger)' : (fuelIsLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)');
    statusValCls = fuelIsBingo ? 'is-danger' : (fuelIsLow ? 'is-warn' : 'is-plane');
    const tickLeft = Math.max(5, Math.min(95, Number(fuel.bingoThresholdPct) || 14));
    bingoTickHtml = `<div class="ui-vd-bingo-tick" style="left:${tickLeft}%" title="动态 Bingo 返航红线 ${Math.round(tickLeft)}%"></div>`;
  } else {
    const maxHp = Math.max(1, Number(spec.maxHp) || 100);
    const curHp = Math.max(0, Math.min(maxHp, Number.isFinite(spec.hp) ? spec.hp : maxHp));
    barPct = Math.round((curHp / maxHp) * 100);
    const bonus = Math.max(0, Math.min(40, Number(spec.bonusArmorPct) || 0));
    statusVal = `${curHp} / ${maxHp}${bonus > 0 ? ` +${bonus}%` : ''}`;
    statusValHtml = (isDossier && isArmory)
      ? `<strong>${maxHp}</strong><span class="ui-vd-unit"> HP</span>${bonus > 0 ? `<span class="ui-vd-bonus-pill">+${bonus}% 反应甲</span>` : ''}`
      : escapeXmlText(statusVal);
    barColor = barPct < 25 ? 'var(--ui-state-danger)' : `var(--ui-ch-${channel})`;
    statusValCls = barPct < 25 ? 'is-danger' : '';
    if (bonus > 0) {
      bonusHtml = `<div class="ui-vd-bonus" style="left:${Math.max(0, 100 - bonus)}%;width:${bonus}%"></div>`;
    }
  }

  const extraBadge = (isPlane && !narrow)
    ? `<span class="ui-badge" data-tone="${fuelIsBingo ? 'danger' : (fuelIsLow ? 'warn' : 'plane')}">${fuelIsBingo ? '低油返航' : `整备 ${fuel.rearmCooldownSec}s`}</span>`
    : '';

  const kpis = Array.isArray(spec.kpis) ? spec.kpis.slice(0, 4) : [];
  const caps = Array.isArray(spec.caps) ? spec.caps.slice(0, 3) : [];
  const weapons = Array.isArray(spec.weapons) ? spec.weapons : [];
  const foldMeta = Array.isArray(spec.foldMeta) ? spec.foldMeta : [];
  const sameKindOnly = weapons.length > 1 && weapons.every(w => resolveWeaponIconKind(w.kind) === resolveWeaponIconKind(weapons[0].kind));

  const capsHtml = caps.length
    ? (isDossier
        ? `
    <div class="ui-vd-section">
      <div class="ui-vd-sec-head"><span>战力评估</span><span class="ui-mono">10 分制</span></div>
      <div class="ui-vd-caps">
        ${caps.map(c => `
          <div class="ui-vd-cap">
            <span>${escapeXmlText(c.k)}</span>
            ${buildVdPipsHtml(c.score, c.tone, 10)}
            <b>${Math.round(Number(c.score) || 0)}/10</b>
          </div>
        `).join('')}
      </div>
    </div>`
        : `
    <div class="ui-vd-caps">
      ${caps.map(c => `
        <div class="ui-vd-cap">
          <div class="ui-vd-cap-top"><span>${escapeXmlText(c.k)}</span><b>${Math.round(Number(c.score) || 0)}/10</b></div>
          ${buildVdPipsHtml(c.score, c.tone, 5)}
        </div>
      `).join('')}
    </div>`)
    : '';

  const weaponsListHtml = `
    <div class="ui-vd-weps">
      ${weapons.map((w, idx) => {
        const rangeTxt = w.maxRangeM > 0 ? `${w.minRangeM > 0 ? `${w.minRangeM}–` : ''}${w.maxRangeM}m` : '电子对抗';
        const splashTxt = w.splashOuterM > 0 ? ` · 爆${w.splashInnerM}/${w.splashOuterM}m` : (w.damage > 0 ? ` · 伤${w.damage}` : '');
        const ammoTxt = w.maxAmmo > 0 ? `${w.ammo}/${w.maxAmmo}` : '常驻吊舱';
        const clickable = Boolean(w.clickable && typeof onWeaponClick === 'function');
        const tag = clickable ? 'button' : 'div';
        const typeAttr = clickable ? 'type="button"' : '';
        const wepKind = resolveWeaponIconKind(w.kind);
        const icoElHtml = (isDossier && sameKindOnly)
          ? `<span class="ui-vd-wep-ico is-slot-num">${String(idx + 1).padStart(2, '0')}</span>`
          : `<span class="ui-vd-wep-ico" data-wep-kind="${escapeXmlText(wepKind)}">${buildVdWeaponSvg(w.kind, isDossier ? 15 : 14)}</span>`;
        return `
          <${tag} ${typeAttr} class="ui-vd-wep${clickable ? ' is-clickable' : ''}"
            data-airlab-weapon-id="${escapeXmlText(w.id || '')}"
            data-ammo="${Number(w.ammo) || 0}"
            data-max-ammo="${Number(w.maxAmmo) || 0}"
            data-can-target-air="${String(Boolean(w.canTargetAir))}"
            data-detail-weapon-cmd="${escapeXmlText(w.actionCmd || '')}">
            ${icoElHtml}
            <span class="ui-vd-wep-body">
              <span class="ui-vd-wep-r1">
                <strong>${escapeXmlText(w.name)}</strong>
                <b>${escapeXmlText(ammoTxt)}</b>
              </span>
              <span class="ui-vd-wep-r2">
                <span>${escapeXmlText(`${rangeTxt}${splashTxt}`)}</span>
                <span class="ui-vd-role-tag">${escapeXmlText(w.roleTag || '常规')}</span>
              </span>
            </span>
          </${tag}>`;
      }).join('')}
    </div>`;

  const weaponsBlockHtml = isDossier
    ? `<div class="ui-vd-section">
      <div class="ui-vd-sec-head"><span>武器配置</span><span class="ui-mono">${weapons.length} 项</span></div>
      ${weaponsListHtml}
    </div>`
    : weaponsListHtml;

  const foldItems = isDossier
    ? [...foldMeta, ['规范版本', spec.specVersion || 'ba-source-ssot-v1']]
    : foldMeta;

  const innerHtml = `
    ${hideHead ? '' : `<div class="ui-vd-head">
      <div class="ui-vd-id">
        <span class="ui-vd-ico">${buildVdVehicleSvg(spec.iconKind, 15)}</span>
        <div class="ui-vd-titles">
          <strong>${escapeXmlText(spec.shortName || spec.slug)}</strong>
          <small>${escapeXmlText(spec.subTitle || spec.channelLabel || '')}</small>
        </div>
      </div>
      <div class="ui-vd-badges">
        <span class="ui-badge" data-tone="${escapeXmlText(channel)}">${escapeXmlText(spec.channelLabel || channel)}</span>
        <span class="ui-badge" data-tone="select">${Math.round(Number(spec.cost) || 0)} pt</span>
        ${extraBadge}
        ${showClose ? '<button type="button" class="ui-vd-close" data-vd-close="1" title="收起 [I / Esc]" aria-label="收起载具详情卡">✕</button>' : ''}
      </div>
    </div>`}

    <div class="ui-vd-status">
      <div class="ui-vd-status-head">
        <span class="ui-vd-status-lbl">${statusLbl}</span>
        <span class="ui-vd-status-val ${statusValCls}">${statusValHtml}</span>
      </div>
      <div class="ui-vd-track">
        <div class="ui-vd-fill" style="width:${barPct}%;background:${barColor}"></div>
        ${bonusHtml}
        ${bingoTickHtml}
      </div>
    </div>

    <div class="ui-vd-kpi-row">
      ${kpis.map(it => `<div class="ui-vd-kpi"><span>${escapeXmlText(it.k)}</span><b>${escapeXmlText(it.v)}</b></div>`).join('')}
    </div>

    ${capsHtml}

    ${weaponsBlockHtml}

    ${foldItems.length ? `
    <details class="ui-vd-fold"${foldOpen ? ' open' : ''}>
      <summary>
        <span><span class="ui-vd-fold-caret" aria-hidden="true">▸</span> 更多原始参数与基底</span>
        ${isDossier ? '<span class="ui-vd-fold-hint">展开</span>' : `<span class="ui-mono">${escapeXmlText(spec.specVersion || 'ba-source-ssot-v1')}</span>`}
      </summary>
      <div class="ui-vd-fold-grid">
        ${foldItems.map(([k, v]) => `<div class="ui-vd-fold-row"><span>${escapeXmlText(k)}</span><b>${escapeXmlText(v)}</b></div>`).join('')}
      </div>
    </details>` : ''}
  `;

  const cardEl = containerEl.classList.contains('ui-vd-card')
    ? containerEl
    : (() => {
        let inner = containerEl.querySelector(':scope > .ui-vd-card');
        if (!inner) {
          inner = document.createElement('div');
          inner.className = 'ui-vd-card';
          containerEl.replaceChildren(inner);
        }
        return inner;
      })();

  cardEl.dataset.channel = channel;
  cardEl.classList.toggle('is-narrow', Boolean(narrow));
  cardEl.classList.toggle('ui-vd-card--dossier', isDossier);
  cardEl.classList.toggle('is-fuel-low', fuelIsLow);
  cardEl.classList.toggle('is-bingo', fuelIsBingo);
  cardEl.innerHTML = innerHtml;

  if (typeof onClose === 'function') {
    cardEl.querySelector('[data-vd-close]')?.addEventListener('click', () => onClose());
  }
  if (typeof onWeaponClick === 'function') {
    cardEl.querySelectorAll('.ui-vd-wep.is-clickable').forEach(btn => {
      const wid = btn.getAttribute('data-airlab-weapon-id');
      btn.addEventListener('click', () => {
        const target = weapons.find(it => it.id === wid);
        if (target) onWeaponClick(target);
      });
    });
  }
  return cardEl;
}

/**
 * 渲染共享兵牌悬停精简浮卡（用于 /play 底部单机卡或 ×N 聚合卡悬停速览，以及 /ui-spec 活体演示）。
 */
export function renderVehicleHoverCard(containerEl, spec, options = {}) {
  if (!containerEl || !spec) return null;
  const isGroup = Boolean(options.isGroup && (options.count || 0) > 1);
  const count = Math.max(1, Number(options.count) || 1);
  const isPlane = Boolean(spec.usesFuel && spec.fuel);
  const channel = spec.channel || 'ground';
  const fuel = isPlane ? spec.fuel : null;
  const fuelIsBingo = Boolean(isPlane && (fuel.bingoState === 'bingo' || fuel.bingoState === 'rtb_bingo'));
  const fuelIsLow = Boolean(isPlane && !fuelIsBingo && fuel.bingoState === 'low');

  const barPct = Number.isFinite(options.avgPct)
    ? Math.max(0, Math.min(100, Math.round(options.avgPct)))
    : (isPlane
        ? Math.max(0, Math.min(100, Math.round(fuel.pct ?? 100)))
        : Math.max(0, Math.min(100, Math.round(((spec.hp ?? spec.maxHp ?? 100) / Math.max(1, spec.maxHp ?? 100)) * 100))));

  const barColor = isPlane
    ? (fuelIsBingo ? 'var(--ui-state-danger)' : (fuelIsLow ? 'var(--ui-state-warn)' : 'var(--ui-ch-plane)'))
    : (barPct < 25 ? 'var(--ui-state-danger)' : `var(--ui-ch-${channel})`);

  const rateTxt = isPlane ? Number(fuel.burnRate || 1).toFixed(2).replace(/\.00$/, '.0') : '';
  const statusRight = isPlane
    ? (isGroup
        ? `均油 ${barPct}% · ×${count} 架`
        : `${barPct}% · ${formatVdClock(fuel.remainSec)} (${fuel.modeLabel || '巡航'} ${rateTxt}×)`)
    : (isGroup
        ? `均血 ${barPct}% · 在场 ×${count}`
        : `HP ${spec.hp ?? 0} / ${spec.maxHp ?? 0}`);

  const quickStats = isPlane
    ? [['留空', formatVdClock(fuel.maxSec)], ['红线', `${Math.round(fuel.bingoThresholdPct)}%`], ['整备', `${fuel.rearmCooldownSec}s`]]
    : (Array.isArray(spec.kpis) ? spec.kpis.slice(0, 3).map(it => [String(it.k || '').slice(-2) || it.k, it.v]) : []);

  const topWeapons = Array.isArray(spec.weapons) ? spec.weapons.slice(0, 3) : [];
  const cardEl = containerEl.classList.contains('ui-vd-card')
    ? containerEl
    : (() => {
        let inner = containerEl.querySelector(':scope > .ui-vd-card');
        if (!inner) {
          inner = document.createElement('div');
          inner.className = 'ui-vd-card ui-vd-hover';
          containerEl.replaceChildren(inner);
        }
        return inner;
      })();

  cardEl.classList.add('ui-vd-card', 'ui-vd-hover');
  cardEl.dataset.channel = channel;
  cardEl.classList.toggle('is-fuel-low', fuelIsLow);
  cardEl.classList.toggle('is-bingo', fuelIsBingo);
  cardEl.innerHTML = `
    <div class="ui-vd-head" style="padding-bottom:4px">
      <div class="ui-vd-id">
        <span class="ui-vd-ico" style="width:22px;height:22px">${buildVdVehicleSvg(spec.iconKind, 13)}</span>
        <div class="ui-vd-titles">
          <strong style="font-size:12px">${escapeXmlText(spec.shortName || spec.slug)}${isGroup ? ` ×${count}` : ''}</strong>
          <small>${escapeXmlText(isGroup ? '同型聚合编队 · 点击 ×N 展开单机' : (spec.subTitle || spec.channelLabel || ''))}</small>
        </div>
      </div>
      <span class="ui-badge" data-tone="${escapeXmlText(channel)}">${escapeXmlText(spec.channelLabel || channel)}</span>
    </div>

    <div class="ui-vd-status">
      <div class="ui-vd-status-head" style="font-size:9.5px">
        <span class="ui-vd-status-lbl">${isPlane ? '战术燃油' : '耐久状态'}</span>
        <span class="ui-vd-status-val ${fuelIsBingo ? 'is-danger' : (fuelIsLow ? 'is-warn' : '')}" style="font-size:10px">${escapeXmlText(statusRight)}</span>
      </div>
      <div class="ui-vd-track" style="height:6px">
        <div class="ui-vd-fill" style="width:${barPct}%;background:${barColor}"></div>
        ${isPlane ? `<div class="ui-vd-bingo-tick" style="left:${Math.max(5, Math.min(95, Number(fuel.bingoThresholdPct) || 14))}%"></div>` : ''}
      </div>
    </div>

    <div class="ui-vd-hover-stats">
      ${quickStats.map(([k, v]) => `<span>${escapeXmlText(k)} <b>${escapeXmlText(v)}</b></span>`).join('')}
    </div>

    ${topWeapons.length ? `
    <div class="ui-vd-hover-weps">
      ${topWeapons.map(w => {
        const ammoStr = w.maxAmmo > 0 ? `${w.ammo}/${w.maxAmmo}` : '';
        const rightStr = [ammoStr, w.roleTag].filter(Boolean).join(' · ');
        return `
          <div class="ui-vd-hover-wep">
            <span class="ui-vd-hover-wep-l">
              <span style="color:var(--vd-ch);display:inline-flex">${buildVdWeaponSvg(w.kind, 11)}</span>
              <span>${escapeXmlText(w.name)}</span>
            </span>
            <span class="ui-vd-hover-wep-r">${escapeXmlText(rightStr)}</span>
          </div>`;
      }).join('')}
    </div>` : ''}
  `;
  return cardEl;
}

/**
 * 底部兵牌悬停精简浮卡控制器（180ms 防扫过误闪 + 自动横向边界钳制 + 外部弹窗互斥）。
 */
export function attachDeckHoverCardController({
  deckEl,
  hoverCardEl,
  resolvePayload,
  shouldSuppress = null,
  delayMs = 180,
} = {}) {
  if (!deckEl || !hoverCardEl || typeof resolvePayload !== 'function') {
    return Object.freeze({ hide: () => {}, destroy: () => {} });
  }
  let timer = 0;
  let activeCardEl = null;

  const hide = () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    activeCardEl = null;
    hoverCardEl.hidden = true;
  };

  const showForCard = (cardEl) => {
    if (!cardEl || !document.contains(cardEl) || (shouldSuppress && shouldSuppress())) {
      hide();
      return;
    }
    const payload = resolvePayload(cardEl);
    if (!payload || !payload.spec) {
      hide();
      return;
    }
    renderVehicleHoverCard(hoverCardEl, payload.spec, payload.options || {});
    hoverCardEl.hidden = false;
    const cRect = cardEl.getBoundingClientRect();
    const dRect = deckEl.getBoundingClientRect();
    const hW = hoverCardEl.offsetWidth || 260;
    const rawLeft = (cRect.left - dRect.left) + (cRect.width - hW) * 0.5;
    const maxLeft = Math.max(0, dRect.width - hW);
    const clampedLeft = Math.max(0, Math.min(maxLeft, rawLeft));
    hoverCardEl.style.left = `${Math.round(clampedLeft)}px`;
  };

  const onPointerOver = (e) => {
    if (shouldSuppress && shouldSuppress()) {
      hide();
      return;
    }
    const cardEl = e.target?.closest?.('.scv-unit-card, .ui-banner-card');
    if (!cardEl || !deckEl.contains(cardEl)) return;
    if (cardEl === activeCardEl && !hoverCardEl.hidden) return;
    activeCardEl = cardEl;
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = 0;
      showForCard(cardEl);
    }, Math.max(0, Number(delayMs) || 0));
  };

  const onPointerOut = (e) => {
    if (!activeCardEl) return;
    const rel = e.relatedTarget;
    if (rel && activeCardEl.contains(rel)) return;
    const nextCard = rel?.closest?.('.scv-unit-card, .ui-banner-card');
    if (nextCard && deckEl.contains(nextCard)) return;
    hide();
  };

  const onPointerDown = () => hide();

  deckEl.addEventListener('pointerover', onPointerOver);
  deckEl.addEventListener('pointerout', onPointerOut);
  deckEl.addEventListener('pointerdown', onPointerDown);

  return Object.freeze({
    hide,
    destroy: () => {
      hide();
      deckEl.removeEventListener('pointerover', onPointerOver);
      deckEl.removeEventListener('pointerout', onPointerOut);
      deckEl.removeEventListener('pointerdown', onPointerDown);
    },
  });
}

/* ==========================================================================
   V2.2 全局输入模态切换（键鼠 / PS5 / Xbox · 5 类键帽原语自动无裁切同步）
   ========================================================================== */
