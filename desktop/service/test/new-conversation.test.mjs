import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import pty from 'node-pty';
import { inventory } from '../agents.mjs';
import { Sessions } from '../sessions.mjs';

async function fixture(t) {
  const cache = path.resolve(import.meta.dirname, '../../../.cache');
  await mkdir(cache, { recursive: true });
  const repo = await mkdtemp(path.join(cache, 'new-conversation-'));
  const sessions = await new Sessions(repo, path.join(repo, 'state')).init();
  t.after(() => sessions.close());
  const previous = sessions.make({
    id: 'previous', agent: 'claude', name: 'Streaming', cwd: repo, open: true, status: 'exited',
    nativeId: '11111111-2222-4333-8444-555555555555', hasConversation: true, exitCode: 1,
    restoreError: 'Conversation not found', preview: 'Prior reply', unread: true, completionVersion: 4,
    pinned: true, tabColor: '#88d8bf', group: 'Media', tabOrder: 3, bypass: false,
    cols: 99, rows: 29, model: 'sonnet', effort: 'low',
  });
  sessions.items.set(previous.id, previous);
  return { sessions, previous };
}

test('a fresh conversation keeps the tab settings and archives the original screen and ID across restarts', async t => {
  const { sessions, previous } = await fixture(t);
  await sessions.hydrate(previous);
  previous.terminal.write('Old screen');
  sessions.launch = async (session, resumeId, watch, first) => {
    assert.equal(resumeId, undefined);
    assert.equal(watch, undefined);
    assert.equal(first, undefined);
    assert.deepEqual(sessions.active().map(chat => chat.id), [previous.id]);
    session.status = 'running';
  };
  const next = await sessions.newConversation(previous.id);
  for (const key of ['agent', 'name', 'cwd', 'bypass', 'effort', 'model', 'pinned', 'tabColor', 'group', 'tabOrder', 'cols', 'rows']) {
    assert.equal(next[key], previous[key], key);
  }
  assert.notEqual(next.id, previous.id);
  assert.notEqual(next.nativeId, previous.nativeId);
  assert.match(next.nativeId, /^[a-f0-9-]{36}$/);
  assert.equal(next.hasConversation, false);
  assert.equal(next.preview, '');
  assert.equal(next.restoreError, null);
  assert.equal(next.unread, false);
  assert.equal(next.completionVersion, 0);
  const restored = await new Sessions(sessions.repo, sessions.stateDir).init();
  try {
    assert.deepEqual(restored.active().map(chat => chat.id), [next.id]);
    assert.equal(restored.get(next.id).nativeId, next.nativeId);
    assert.equal(restored.get(previous.id).nativeId, previous.nativeId);
    assert.equal(restored.get(previous.id).preview, 'Prior reply');
    assert.match((await restored.read(previous.id)).screen, /Old screen/);
    assert.equal((await restored.read(next.id)).screen.trim(), '');
  } finally { await restored.close(); }
});

test('launch failure, duplicate clicks, concurrent resume and an ineligible tab cannot replace an active chat', async t => {
  const { sessions, previous } = await fixture(t);
  for (const override of [{ agent: 'shell' }, { open: false }, { status: 'running' }, { status: 'starting' }, { process: {} }]) {
    const item = { ...previous, ...override };
    sessions.items.set(item.id, item);
    await assert.rejects(sessions.newConversation(item.id), { status: 409 });
  }
  sessions.items.set(previous.id, previous);
  sessions.launch = async () => { throw new Error('CLI unavailable'); };
  const failed = sessions.newConversation(previous.id);
  await assert.rejects(sessions.newConversation(previous.id), { status: 409 });
  await assert.rejects(sessions.resume(previous.id), { status: 409 });
  await assert.rejects(sessions.remove(previous.id), { status: 409 });
  await assert.rejects(failed, /CLI unavailable/);
  assert.equal(sessions.list().length, 1);
  assert.equal(previous.open, true);
  assert.equal(previous.restoreError, 'Conversation not found');
  sessions.launch = async (session, resumeId) => { assert.equal(resumeId, previous.nativeId); session.status = 'running'; };
  sessions.nativeBoundary = async () => null;
  const reconnect = sessions.resume(previous.id, previous.nativeId);
  await assert.rejects(sessions.newConversation(previous.id), { status: 409 });
  assert.equal((await reconnect).id, previous.id);
});

test('each agent starts clean even at the open tab limit', async t => {
  const { sessions, previous } = await fixture(t);
  for (let i = 1; i < 80; i++) sessions.items.set(String(i), sessions.make({ id: String(i), agent: 'shell', open: true }));
  sessions.launch = async session => { session.status = 'running'; };
  let item = previous;
  for (const agent of ['codex', 'claude', 'claude2', 'antigravity', 'opencode', 'kimi']) {
    Object.assign(item, { agent, status: 'stopped', nativeId: previous.nativeId });
    const next = await sessions.newConversation(item.id);
    assert.equal(next.agent, agent);
    if (agent.startsWith('claude')) assert.notEqual(next.nativeId, previous.nativeId);
    else assert.equal(next.nativeId, null);
    assert.equal(sessions.active().length, 80);
    item = sessions.get(next.id);
  }
});

test('the Claude command uses a new --session-id without --resume', async t => {
  if (!inventory().find(agent => agent.id === 'claude')?.available) return t.skip('Claude CLI is not installed');
  const { sessions, previous } = await fixture(t);
  let command;
  t.mock.method(pty, 'spawn', (_file, args) => {
    command = args.includes('-EncodedCommand') ? Buffer.from(args.at(-1), 'base64').toString('utf16le') : args.join(' ');
    return { onData() {}, onExit() {}, write() {} };
  });
  const next = await sessions.newConversation(previous.id);
  sessions.get(next.id).process = null;
  assert.ok(command.includes('--session-id') && command.includes(next.nativeId));
  assert.ok(!command.includes('--resume') && !command.includes(previous.nativeId));
  assert.ok(!command.includes('--dangerously-skip-permissions'));
});
