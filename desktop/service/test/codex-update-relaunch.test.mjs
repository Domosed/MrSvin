import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Sessions, codexUpdated } from '../sessions.mjs';

const UPDATE_SCREEN = `Updating Codex via \`npm install -g @openai/codex\`...
changed 2 packages in 5s

🎉 Update ran successfully! Please restart Codex.`;

async function codexChat(fields = {}) {
  const repo = await mkdtemp(path.join(os.tmpdir(), 'mrmak-codex-relaunch-'));
  const sessions = await new Sessions(repo, repo).init();
  const item = sessions.make({ id: randomUUID(), agent: 'codex', cwd: repo, open: true, hasConversation: false, ...fields });
  sessions.items.set(item.id, item);
  const launches = [];
  sessions.launch = async (session, resumeId) => { launches.push(resumeId || null); };
  return { sessions, item, launches };
}

test('Codex update message is recognised, also when the terminal wraps it', () => {
  assert.equal(codexUpdated(UPDATE_SCREEN), true);
  assert.equal(codexUpdated('Update ran successfully!\n Please restart\nCodex.'), true);
  assert.equal(codexUpdated('Updating Codex via `npm install -g @openai/codex`...'), false);
  assert.equal(codexUpdated(''), false);
  // A chat that only quotes the sentence, then quits.
  assert.equal(codexUpdated(UPDATE_SCREEN + '\nTo continue this session, run codex resume 019a0000-0000-7000-8000-000000000000'), false);
});

test('The Enter that accepts the Codex update does not count as a conversation', async () => {
  const { sessions, item, launches } = await codexChat();
  try {
    item.process = { write() {} };
    sessions.input(item.id, '\r');
    assert.equal(item.hasConversation, false);
    item.process = null;
    await sessions.resume(item.id);
    assert.deepEqual(launches, [null]);
  } finally { await sessions.close(); }
});

test('After its update Codex starts again in the same tab, once, and not in a closed tab', async () => {
  const { sessions, item, launches } = await codexChat();
  sessions.read = async () => ({ screen: UPDATE_SCREEN });
  try {
    assert.equal(await sessions.codexExited(item), true);
    assert.deepEqual(launches, [null]);
    // The same message right away would be a loop; it is ignored.
    assert.equal(await sessions.codexExited(item), false);
    assert.equal(launches.length, 1);
    item.updateRelaunchAt = 0; item.open = false;
    assert.equal(await sessions.codexExited(item), false);
    assert.equal(launches.length, 1);
  } finally { await sessions.close(); }
});

test('An updated Codex that was resuming a conversation resumes the same one', async () => {
  const nativeId = randomUUID();
  const { sessions, item, launches } = await codexChat({ nativeId, hasConversation: true });
  sessions.read = async () => ({ screen: UPDATE_SCREEN });
  sessions.recoverNative = async () => {};
  try {
    await sessions.codexExited(item);
    assert.deepEqual(launches, [nativeId]);
  } finally { await sessions.close(); }
});

test('A lost conversation is refused with the way out, and nothing starts', async () => {
  const { sessions, item, launches } = await codexChat({ hasConversation: true });
  sessions.recoverNative = async () => {};
  try {
    await assert.rejects(sessions.resume(item.id), error => error.status === 409 && /New conversation/.test(error.message));
    assert.equal(launches.length, 0);
  } finally { await sessions.close(); }
});
