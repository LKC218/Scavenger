/**
 * 武器库 ↔ 百科全书动态条目映射（懒加载 /weapon-vault-docs/索引.json，支持失败降级）。
 */
const INDEX_URL = `/weapon-vault-docs/${encodeURIComponent('索引.json')}`;

let indexPromise = null;

function loadCodexUnitMap() {
  if (!indexPromise) {
    indexPromise = fetch(INDEX_URL, { cache: 'no-cache' })
      .then((resp) => (resp.ok ? resp.json() : null))
      .then((data) => {
        const map = new Map();
        for (const entry of data?.entries || []) {
          if (!entry?.codexSlug) continue;
          for (const unitId of entry.scavengerUnitIds || []) {
            if (unitId && !map.has(unitId)) {
              map.set(unitId, {
                slug: entry.codexSlug,
                shortTitle: entry.shortTitle || entry.title || entry.codexSlug,
              });
            }
          }
        }
        return map;
      })
      .catch(() => new Map());
  }
  return indexPromise;
}

/** 根据当前选中的武器库载具 slug，同步右侧「装备百科条目」按钮显隐与跳转链接。 */
export function syncArmoryCodexButton(btnEl, unitSlug) {
  if (!btnEl) return;
  btnEl.dataset.pendingUnit = unitSlug || '';
  if (!unitSlug) {
    btnEl.hidden = true;
    return;
  }
  loadCodexUnitMap().then((map) => {
    if (btnEl.dataset.pendingUnit !== unitSlug) return;
    const hit = map.get(unitSlug);
    if (!hit) {
      btnEl.hidden = true;
      return;
    }
    const labelEl = btnEl.querySelector('#armory-codex-label');
    const pathEl = btnEl.querySelector('#armory-codex-path');
    btnEl.href = `/codex/${encodeURIComponent(hit.slug)}`;
    if (labelEl) labelEl.textContent = `装备百科：${hit.shortTitle}`;
    if (pathEl) pathEl.textContent = `/codex/${hit.slug} →`;
    btnEl.hidden = false;
  });
}
