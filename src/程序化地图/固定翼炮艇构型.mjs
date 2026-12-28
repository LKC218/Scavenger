import { GUNSHIP_GUNS } from './固定翼炮艇档案.mjs';

// 机身价格取 AC-130 默认 150 点和 Spooky II 加价。沿用已实装的飞行、视野与耐久基线。
const url = 'https://brokenarrowstats.com/unit/ac-130-301/';
const ghostrider = Object.freeze({ url, bodyId: 2071, cost: 150, speedKmh: 480, hp: 32, opticsM: 3500 });
const spooky = Object.freeze({ url, bodyId: 2072, cost: ghostrider.cost + 10, speedKmh: 460, hp: 32, opticsM: 3400 });
export const GUNSHIP_AIRFRAMES = Object.freeze({
  US_AC130J: ghostrider, US_AC130_Base: ghostrider, US_AC130U: spooky,
});

// Base 仍能载入原机体。购买、复飞资格与整备计时按同一构型查找。
export function canonicalFixedWingSlug(slug) {
  const key = String(slug || '').replace(/^model:/i, '').trim();
  return /^(US_AC130_Base|US_AC130J)$/i.test(key) ? 'US_AC130J' : key;
}

function gunshipDetail(slug) {
  const u = slug === 'US_AC130U';
  return Object.freeze({
    ...GUNSHIP_AIRFRAMES[slug], fuelArchetype: 'cas_gunship',
    shortName: u ? 'AC-130U Spooky II' : 'AC-130J Ghostrider',
    subTitle: u ? '三炮侧射 · 持续压制' : '双炮侧射 · 驻区支援',
    sourceBadge: slug === 'US_AC130_Base' ? '兼容 J 型' : '左舷光电火控',
    capLabels: ['持续压制', '对地爆破', '驻区支援'],
    weapons: Object.freeze(GUNSHIP_GUNS[slug].map(g => Object.freeze({
      ...g, roleTag: g.shortLabel,
    }))),
  });
}

export const GUNSHIP_DETAILS = Object.freeze(
  Object.fromEntries(Object.keys(GUNSHIP_AIRFRAMES).map(slug => [slug, gunshipDetail(slug)])),
);

// 只消除旧标识与默认构型的重复，不动其他机型的次序或编队策略。
export function canonicalRoster(list) {
  const result = [];
  for (const item of list) {
    const slug = canonicalFixedWingSlug(item);
    if (!slug || (slug === 'US_AC130J' && result.includes(slug))) continue;
    result.push(slug);
  }
  return result.slice(0, 6);
}
