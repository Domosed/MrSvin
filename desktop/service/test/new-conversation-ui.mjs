// Run after npm run build. A temporary workspace, no real CLI processes.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from '@playwright/test';
import { createService } from '../server.mjs';
import { desktopAuth, launchBrowser } from './browser.mjs';

const root = path.resolve(import.meta.dirname, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/new-conversation-ui-'));
const uiDir = path.join(repo, 'ui');
await cp(path.join(root, 'dist'), uiDir, { recursive: true });
for (const name of ['assets', 'fonts']) await cp(path.join(root, 'public', name), path.join(uiDir, name), { recursive: true });
await mkdir(path.join(repo, 'workspace'));
await mkdir(path.join(repo, '.mrmak'));
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const original = '11111111-2222-4333-8444-555555555555';
const chats = [
  { id: 'old', agent: 'claude', name: 'Streaming', nativeId: original, hasConversation: true, model: 'sonnet', effort: 'high' },
  { id: 'other', agent: 'codex', name: 'Other' },
  { id: 'shell', agent: 'shell', name: 'Terminal' },
];
await writeFile(path.join(repo, '.mrmak/sessions.json'), JSON.stringify(chats.map((chat, tabOrder) => ({
  ...chat, tabOrder, open: true, cwd: repo, cols: 90, rows: 32, createdAt: new Date().toISOString(),
}))));
const service = await createService({ repo, uiDir, mcpOptions: { home: repo, env: {} } });
let browser, calls = 0;
const pending = Promise.withResolvers();
try {
  const old = service.sessions.get('old');
  old.status = 'exited';
  old.terminal.write('No conversation found with session ID: ' + original);
  const other = service.sessions.get('other');
  other.status = 'running';
  other.process = { write() {}, resize() {}, kill() {} };
  service.sessions.launch = async (item, resumeId) => {
    assert.equal(resumeId, undefined);
    if (++calls === 1) throw new Error('Test launch failed');
    await pending.promise;
    item.status = 'running';
    item.process = { write() {}, resize() {}, kill() {} };
    item.terminal.write('Ready for a new conversation');
  };
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 980, height: 680 } });
  await desktopAuth(context, service.urls.chats);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/usage*', route => route.fulfill({ json: {} }));
  await page.route('**/api/usage/antigravity*', route => route.fulfill({ json: { groups: [] } }));
  await page.goto(service.urls.chats);
  const pane = id => page.locator(`[data-chat-pane="${id}"]`);
  const tab = id => page.locator(`[data-chat-tab="${id}"] [role=tab]`);
  const button = (id, name) => pane(id).getByRole('button', { name, exact: true });
  const fresh = button('old', 'New conversation'), reconnect = button('old', 'Reconnect');
  await expect(fresh).toBeEnabled();
  await expect(pane('old').locator('.xterm-rows')).toContainText('No conversation found');
  await page.screenshot({ path: path.join(repo, 'single.png') });
  await tab('shell').click();
  await expect(button('shell', 'Reconnect')).toBeVisible();
  await expect(button('shell', 'New conversation')).toHaveCount(0);
  await tab('old').click();
  await page.setViewportSize({ width: 800, height: 680 });
  await page.getByRole('button', { name: 'Split right', exact: true }).click();
  await expect(pane('other')).toBeVisible();
  await expect(button('other', 'New conversation')).toHaveCount(0);
  await expect(fresh).toBeEnabled();
  await expect(fresh).toBeInViewport({ ratio: 1 });
  await expect(reconnect).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: path.join(repo, 'disconnected.png') });
  await reconnect.click();
  await expect(page.getByRole('alert')).toContainText('could not be located');
  await page.getByLabel('Dismiss error').click();
  await fresh.click();
  await expect(page.getByRole('alert')).toContainText('Test launch failed');
  await page.getByLabel('Dismiss error').click();
  await expect(fresh).toBeEnabled();
  await expect(reconnect).toBeEnabled();
  assert.equal(service.sessions.list().length, 3);
  await fresh.click();
  await expect(fresh).toBeDisabled();
  await expect(reconnect).toBeDisabled();
  pending.resolve();
  await expect(pane('old')).toHaveCount(0);
  const next = service.sessions.active()[0];
  assert.equal(calls, 2);
  assert.equal(next.name, 'Streaming');
  assert.notEqual(next.nativeId, original);
  assert.equal(old.nativeId, original);
  assert.equal(old.open, false);
  await expect(pane(next.id)).toHaveClass(/focused/);
  await expect(pane(next.id).locator('.xterm-rows')).toContainText('Ready for a new conversation');
  await expect(pane(next.id).locator('.xterm-rows')).not.toContainText('No conversation found');
  await expect(pane(next.id).locator('.terminal-reconnect')).toHaveCount(0);
  assert.deepEqual(await page.locator('.chat-pane').evaluateAll(nodes => nodes.map(node => node.dataset.chatPane)), ['other', next.id]);
  assert.deepEqual(await page.locator('[data-chat-tab]').evaluateAll(nodes => nodes.map(node => node.dataset.chatTab)), [next.id, 'other', 'shell']);
  await page.getByRole('button', { name: 'History', exact: true }).click();
  await expect(page.locator('.history-open strong', { hasText: 'Streaming' })).toHaveCount(2);
  await page.reload();
  await expect(pane(next.id)).toHaveClass(/focused/);
  await expect(pane('other')).toBeVisible();
  await page.screenshot({ path: path.join(repo, 'fresh.png') });
  // Repeat from the Conversation view without carrying over the old draft.
  await button(next.id, 'Conversation').click();
  await pane(next.id).locator('.conversation-composer textarea').fill('Unsent text');
  const disconnected = service.sessions.get(next.id);
  disconnected.process = null;
  disconnected.status = 'stopped';
  disconnected.restoreError = 'The native conversation could not be located.';
  service.sessions.changed(disconnected);
  await button(next.id, 'New conversation').click();
  await expect(pane(next.id)).toHaveCount(0);
  const clean = service.sessions.active()[0];
  await expect(pane(clean.id).locator('.conversation-composer textarea')).toHaveValue('');
  await expect(pane('other')).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('New conversation passed. Screenshots:', repo);
} catch (error) {
  await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(repo, 'failure.png') }).catch(() => {});
  console.error('Test workspace:', repo);
  throw error;
} finally {
  pending.resolve();
  await browser?.close();
  for (const session of service.sessions.items.values()) session.process = null;
  await service.close();
}
