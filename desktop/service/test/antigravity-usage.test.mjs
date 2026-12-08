import assert from 'node:assert/strict';
import test from 'node:test';
import { AntigravityUsage } from '../antigravity-usage.mjs';

test('native usage keeps grouped windows, including fully exhausted buckets, and shares concurrent reads', async () => {
  const calls = [];
  const quota = new AntigravityUsage({ resolve: () => 'agy', invoke: async (_file, args) => {
    calls.push(args);
    if (args[0] === '--version') return '1.1.11';
    return JSON.stringify({ command: { data: { groups: [{ name: 'Gemini', buckets: [
      { window: '5h', remaining_fraction: 0, reset_time: '2026-12-01T00:00:00Z' },
      { window: 'weekly', remaining_fraction: 1 },
      { window: 'unknown', remaining_fraction: null },
    ] }] } } });
  } });
  const [first, second] = await Promise.all([quota.read(), quota.read(true)]);
  assert.deepEqual(first.groups, [{ name: 'Gemini', buckets: [
    { label: '5-hour limit', window: '5h', usedPercentage: 100, resetsAt: Date.parse('2026-12-01') / 1000, reset: false },
    { label: 'Weekly limit', window: 'weekly', usedPercentage: 0, resetsAt: null, reset: false },
  ] }]);
  assert.deepEqual(first, second);
  assert.deepEqual(await quota.read(), first);
  assert.deepEqual(calls, [['--version'], ['-p', '/usage', '--output-format', 'json']]);
});

test('old and unrecognized CLIs never receive a prompt and failed probes do not expose CLI output', async () => {
  for (const version of ['0.9.20', '1.1.10', 'unknown']) {
    const calls = [];
    const quota = new AntigravityUsage({ resolve: () => 'agy', invoke: async (_file, args) => { calls.push(args); return version; } });
    assert.match((await quota.read()).message, /1\.1\.11/);
    assert.deepEqual(calls, [['--version']]);
  }
  const fail = new AntigravityUsage({ resolve: () => 'agy', invoke: async () => { throw new Error('private output'); } });
  assert.deepEqual((await fail.read()).groups, []);
  assert.doesNotMatch(JSON.stringify(await fail.read()), /private output/);
});
