import test from 'node:test';
import assert from 'node:assert/strict';
import { TrayUsage, trayItem } from '../tray-usage.mjs';

const now = Date.parse('2026-12-22T01:00:00Z'), at = minutes => now / 1000 + minutes * 60;
const limit = (usedPercentage, minutes = 60) => ({ usedPercentage, resetsAt: at(minutes), reset: false });
const usage = (fiveHour, sevenDay = null) => ({ available: true, fiveHour, sevenDay });
const agent = (id, label = id, available = true) => ({ id, label, available });

test('the ring follows the 5-hour limit until the week runs low', () => {
  const item = trayItem('claude', 'Claude', usage(limit(8), limit(22, 3000)), now);
  assert.equal(item.left, 92);
  assert.match(item.title, /^Claude · 5 ч: 92%, сброс \d\d:\d\d · неделя: 78%, сброс .+\d\d:\d\d$/);
  assert.equal(trayItem('claude', 'Claude', usage(limit(8), limit(84)), now).left, 92); // 16% of the week left
  assert.equal(trayItem('claude', 'Claude', usage(limit(8), limit(85)), now).left, 15);
  assert.equal(trayItem('claude', 'Claude', usage(limit(95), limit(90)), now).left, 5); // the session is tighter
  assert.equal(trayItem('codex', 'Codex', usage(null, limit(40)), now).left, 60); // a plan with a weekly limit only
  assert.equal(trayItem('codex', 'Codex', usage(limit(99.6)), now).left, 0);
  assert.equal(trayItem('codex', 'Codex', usage(limit(130)), now).left, 0);
});

test('a reset limit counts as full and missing or foreign data gives no icon', () => {
  const reset = { usedPercentage: 0, resetsAt: null, reset: true };
  assert.deepEqual(trayItem('codex', 'Codex', usage(reset, limit(38, 3000)), now).left, 100);
  assert.match(trayItem('codex', 'Codex', usage(reset), now).title, /^Codex · 5 ч: 100%$/);
  assert.equal(trayItem('codex', 'Codex', { available: false, fiveHour: null, sevenDay: null }, now), null);
  assert.equal(trayItem('claude', 'Claude', { ...usage(limit(10)), customStatusLine: true }, now), null);
  assert.equal(trayItem('claude', 'Claude', { ...usage(limit(10)), enabled: false }, now), null);
  assert.equal(trayItem('claude', 'Claude', null, now), null);
});

test('Antigravity shows its most used group, and a passed reset time as full', () => {
  const bucket = (window, used, minutes) => ({ window, ...limit(used, minutes) });
  const quota = { groups: [{ name: 'Gemini', buckets: [bucket('5h', 10), bucket('weekly', 30)] }, { name: 'Claude', buckets: [bucket('5h', 70), { label: 'Other', usedPercentage: 99, resetsAt: null }] }] };
  assert.equal(trayItem('antigravity', 'Antigravity', quota, now).left, 30);
  assert.equal(trayItem('antigravity', 'Antigravity', { groups: [{ name: 'Gemini', buckets: [bucket('5h', 70, -1)] }] }, now).left, 100);
  assert.equal(trayItem('antigravity', 'Antigravity', { groups: [], message: 'Sign in' }, now), null);
});

test('icons follow Show providers and hide while more than 90% is left', async () => {
  let visibility, claude = usage(limit(10), limit(22)), codex = usage(limit(9), limit(38));
  const sent = [], read = [];
  const source = (id, value) => () => { read.push(id); return value(); };
  const tray = new TrayUsage({
    sources: { claude: source('claude', () => claude), claude2: source('claude2', () => usage(limit(50))), codex: source('codex', async () => codex), antigravity: source('antigravity', () => { throw new Error('agy is offline'); }) },
    agents: () => [agent('codex', 'Codex'), agent('claude', 'Claude Code'), agent('claude2', 'Claude 2'), agent('antigravity', 'Antigravity', false), agent('shell')],
    visibility: () => visibility, send: event => sent.push(event),
  });
  const ids = async () => (await tray.items(now)).map(item => [item.id, item.left]);
  assert.deepEqual(await ids(), [['claude', 90]]); // Codex has 91% left
  codex = usage(limit(40), limit(38));
  assert.deepEqual(read, ['codex', 'claude'], 'hidden and missing agents are not read');
  assert.deepEqual(await ids(), [['codex', 60], ['claude', 90]]);
  visibility = { claude2: true, codex: false };
  assert.deepEqual(await ids(), [['claude', 90], ['claude2', 50]]);
  visibility = { claude: true, codex: true };
  claude = usage(limit(0), limit(22)); codex = usage(limit(0), limit(38));
  assert.deepEqual(await ids(), []);
  claude = usage(limit(0), limit(90));
  assert.deepEqual(await ids(), [['claude', 10]]);
  codex = Promise.reject(new Error('unreadable'));
  assert.deepEqual(await ids(), [['claude', 10]]);
  await tray.check();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'tray-usage');
  tray.stop();
  await tray.check();
  assert.equal(sent.length, 1);
});

test('a change during a check sends only the newest state', async () => {
  let release, visibility = {};
  const sent = [];
  const tray = new TrayUsage({
    sources: { claude: () => new Promise(resolve => { release = () => resolve(usage(limit(8))); }), codex: () => usage(limit(40)) },
    agents: () => [agent('claude', 'Claude Code'), agent('codex', 'Codex')], visibility: () => visibility, send: event => sent.push(event.items.map(item => item.id)),
  });
  const first = tray.check();
  visibility = { claude: false };
  tray.check();
  release();
  await first;
  assert.deepEqual(sent, [['codex']]);
});
