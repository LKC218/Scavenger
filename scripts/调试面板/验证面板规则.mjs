/**
 * Scavenger 开发者测试面板纯规则契约单测（Node ESM，零浏览器依赖）。
 * 运行：node --test scripts/调试面板/验证面板规则.mjs
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEV_PANEL_CONTRACT_VERSION,
  DEV_PANEL_ROUTES,
  validateDevTabDefinition,
  registerDevTab,
  unregisterDevTab,
  listDevTabs,
  getDevTab,
  subscribeDevRegistry,
  resolveDevPanelLayout,
} from '../../src/调试面板/注册表与契约.mjs';

test('契约版本号与必填字段校验', () => {
  assert.equal(DEV_PANEL_CONTRACT_VERSION, 'dev-panel-v1');
  assert.throws(() => validateDevTabDefinition(null), TypeError);
  assert.throws(() => validateDevTabDefinition({ id: 'bad id!', title: '非法', render: () => {} }), TypeError);
  assert.throws(() => validateDevTabDefinition({ id: 'ok-id', title: '', render: () => {} }), TypeError);
  assert.throws(() => validateDevTabDefinition({ id: 'ok-id', title: '缺渲染' }), TypeError);
});

test('experimental 生命周期强制要求声明 ownerTask 以防面板膨胀', () => {
  assert.throws(() => validateDevTabDefinition({
    id: 'exp-no-owner',
    title: '无归属实验页',
    lifecycle: 'experimental',
    render: () => {},
  }), /ownerTask/);

  const validExp = validateDevTabDefinition({
    id: 'exp-with-owner',
    title: '带单号实验页',
    lifecycle: 'experimental',
    ownerTask: 'SCAV-40',
    routes: ['play'],
    order: 25,
    render: () => {},
  });
  assert.equal(validExp.lifecycle, 'experimental');
  assert.equal(validExp.ownerTask, 'SCAV-40');
  assert.deepEqual(validExp.routes, ['play']);
});

test('分页注册、按路由过滤、稳定排序、订阅与卸载清理', () => {
  let changes = 0;
  const unsub = subscribeDevRegistry(() => { changes += 1; });
  try {
    registerDevTab({ id: 't-b', title: 'B', order: 20, routes: ['play'], render: () => {} });
    registerDevTab({ id: 't-a', title: 'A', order: 10, routes: ['*'], render: () => {} });
    registerDevTab({ id: 't-c', title: 'C', order: 15, routes: ['armory'], render: () => {} });

    assert.ok(changes >= 3);
    assert.deepEqual(listDevTabs('play').map(t => t.id), ['t-a', 't-b']);
    assert.deepEqual(listDevTabs('armory').map(t => t.id), ['t-a', 't-c']);
    assert.equal(getDevTab('t-b')?.title, 'B');

    assert.equal(unregisterDevTab('t-b'), true);
    assert.equal(getDevTab('t-b'), null);
    assert.equal(unregisterDevTab('t-a'), true);
    assert.equal(unregisterDevTab('t-c'), true);
  } finally {
    unsub();
  }
});

test('三档响应式断点解析（wide / medium / compact）', () => {
  assert.equal(resolveDevPanelLayout(1280, 720), 'wide');
  assert.equal(resolveDevPanelLayout(1680, 720), 'wide');
  assert.equal(resolveDevPanelLayout(1279, 720), 'medium');
  assert.equal(resolveDevPanelLayout(900, 620), 'medium');
  assert.equal(resolveDevPanelLayout(899, 720), 'compact');
  assert.equal(resolveDevPanelLayout(1280, 619), 'compact');
  assert.equal(resolveDevPanelLayout(820, 560), 'compact');
});

test('DEV_PANEL_ROUTES 包含 airdrop-lab 且按路由隔离筛选', () => {
  assert.ok(DEV_PANEL_ROUTES.includes('airdrop-lab'));
  registerDevTab({ id: 'play-only', title: 'Play', order: 10, routes: ['play'], render: () => {} });
  registerDevTab({ id: 'lab-only', title: 'Lab', order: 20, routes: ['airdrop-lab'], render: () => {} });
  try {
    assert.deepEqual(listDevTabs('airdrop-lab').map(t => t.id), ['lab-only']);
    assert.deepEqual(listDevTabs('play').map(t => t.id), ['play-only']);
  } finally {
    unregisterDevTab('play-only');
    unregisterDevTab('lab-only');
  }
});
