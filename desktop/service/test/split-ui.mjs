// Isolated synthetic chats and transcripts; never starts an agent or provider turn.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { createService } from '../server.mjs';
import { launchBrowser, desktopAuth } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/split-ui-'));
await mkdir(path.join(repo, 'workspace')); await mkdir(path.join(repo, '.mrmak'));
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
for (const name of ['assets', 'fonts']) await cp(path.join(root, 'public', name), path.join(root, 'dist', name), { recursive: true });
await writeFile(path.join(repo, 'notes.md'), '# Split attachment fixture');
const ids = ['split-a', 'split-b', 'split-c'];
await writeFile(path.join(repo, '.mrmak/sessions.json'), JSON.stringify(ids.map((id, index) => ({ id, tabOrder: index, name: ['Frontend', 'Backend', 'Review'][index], agent: 'codex', cwd: repo, open: true, status: 'stopped', cols: 100, rows: 30, createdAt: '2026-11-02T10:00:00Z', updatedAt: '2026-11-02T10:00:00Z' }))));
const writes = [], sizes = [], errors = [], picked = [];
const service = await createService({ repo, uiDir: path.join(root, 'dist'), mcpOptions: { home: repo, env: {} }, native: event => { if (event.type === 'pick-files') picked.push(event); } });
let browser;
try {
  for (const session of service.sessions.items.values()) {
    await service.sessions.hydrate(session);
    session.status = 'running'; session.restoreError = null;
    const exits = new Set();
    session.process = { write: data => writes.push({ id: session.id, data }), resize: (cols, rows) => sizes.push({ id: session.id, cols, rows }), onExit: listener => { exits.add(listener); return { dispose: () => exits.delete(listener) }; }, kill() { session.process = null; for (const listener of [...exits]) listener({ exitCode: 0 }); } };
    service.sessions.changed(session);
  }
  service.mobile.transcripts.read = async session => ({ supported: true, messages: [
    { id: 'user', role: 'user', text: `Inspect ${session.name}`, at: '2026-11-02T10:00:00Z' },
    { id: 'reply', role: 'assistant', text: `## ${session.name} ready\n\nThe changes are ready for review.\n\n- Independent input and output\n- Live terminal and saved drafts\n\n\`\`\`ts\nconst ready = true\n\`\`\``, at: '2026-11-02T10:00:10Z' },
  ], activity: [] });
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await desktopAuth(context, service.urls.chats);
  await context.addInitScript(() => {
    const Native = window.WebSocket;
    window.testSockets = [];
    window.WebSocket = class extends Native { constructor(...args) { super(...args); window.testSockets.push(this); } };
  });
  const page = await context.newPage(); page.setDefaultTimeout(12000);
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/usage', route => route.fulfill({ json: {} }));
  await page.route('**/api/usage/antigravity*', route => route.fulfill({ json: { groups: [], updatedAt: null } }));
  await page.goto(service.urls.chats);
  const pane = id => page.locator(`[data-chat-pane="${id}"]`);
  const tab = id => page.locator(`[data-chat-tab="${id}"] [role=tab]`);
  async function sides(left, right) {
    await expect.poll(() => page.locator('.chat-pane').evaluateAll(elements => elements.map(element => element.dataset.chatPane))).toEqual([left, right]);
    const leftBox = await pane(left).boundingBox(), rightBox = await pane(right).boundingBox();
    assert.ok(rightBox.x > leftBox.x + leftBox.width, 'Split right puts the command target physically to the right');
    await expect(pane(right)).toHaveClass(/focused/);
  }
  const headers = { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' };
  async function emit(id, text) {
    const session = service.sessions.get(id), data = `\r\n${text}\r\n`;
    await new Promise(resolve => session.terminal.write(data, resolve));
    session.pendingOutput += data; service.sessions.flushOutput(session);
  }
  const screen = id => pane(id).locator('.xterm-rows');
  const input = id => pane(id).getByRole('combobox', { name: 'Message Codex' });
  await tab(ids[0]).click();
  await emit(ids[0], 'FRONTEND LIVE');
  await expect(screen(ids[0])).toContainText('FRONTEND LIVE');
  // Regression: invoking Split right on the current tab must move that tab right.
  await tab(ids[0]).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Split right' }).click();
  await sides(ids[1], ids[0]);
  await pane(ids[0]).getByRole('button', { name: 'Закрыть разделение', exact: true }).click();
  await expect(page.locator('.chat-pane')).toHaveCount(1);
  // The toolbar and pane options use the same current-chat semantics.
  await page.getByRole('button', { name: 'Split right', exact: true }).click();
  await sides(ids[1], ids[0]);
  await pane(ids[0]).getByRole('button', { name: 'Закрыть разделение', exact: true }).click();
  await pane(ids[0]).getByTitle('Chat options', { exact: true }).click();
  await pane(ids[0]).getByRole('button', { name: 'Split right', exact: true }).click();
  await sides(ids[1], ids[0]);
  await pane(ids[0]).getByRole('button', { name: 'Закрыть разделение', exact: true }).click();
  // Choosing a different tab for the right pane still preserves the current chat on the left.
  await tab(ids[1]).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Split right' }).click();
  await expect(page.locator('.chat-pane')).toHaveCount(2);
  await sides(ids[0], ids[1]);
  // A command on the left chat of an existing split swaps the two sides.
  await tab(ids[0]).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Split right' }).click();
  await sides(ids[1], ids[0]);
  await tab(ids[1]).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Split right' }).click();
  await sides(ids[0], ids[1]);
  for (const [index, id] of ids.slice(0, 2).entries()) {
    const usage = { usedTokens: (index + 1) * 10000, limitTokens: 100000, source: 'codex' };
    service.sessions.nativeEvent(service.sessions.get(id), { kind: 'context-usage', usage });
    const display = pane(id).getByRole('status', { name: 'Session context usage' });
    await expect(display).toHaveCount(1);
    await expect(display).toContainText(index === 0 ? '10% used' : '20% used');
  }
  await page.screenshot({ path: path.join(repo, 'split-context.png'), animations: 'disabled' });
  await emit(ids[0], 'LEFT STREAM'); await emit(ids[1], 'RIGHT STREAM');
  await expect(screen(ids[0])).toContainText('LEFT STREAM'); await expect(screen(ids[1])).toContainText('RIGHT STREAM');
  await expect(screen(ids[0])).not.toContainText('RIGHT STREAM');
  // Merely focusing the other pane must not rebuild its terminal or lose scroll.
  await screen(ids[0]).evaluate(element => { element.dataset.retained = 'yes'; });
  await pane(ids[0]).locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('left-only');
  await pane(ids[1]).locator('.xterm-helper-textarea').focus();
  await page.keyboard.type('right-only');
  assert.equal(writes.filter(item => item.id === ids[0]).map(item => item.data).join('').includes('left-only'), true);
  assert.equal(writes.filter(item => item.id === ids[0]).map(item => item.data).join('').includes('right-only'), false);
  assert.equal(writes.filter(item => item.id === ids[1]).map(item => item.data).join('').includes('right-only'), true);
  await expect(screen(ids[0])).toHaveAttribute('data-retained', 'yes');
  const divider = page.getByRole('separator', { name: 'Ширина панелей чатов' });
  const before = (await pane(ids[0]).boundingBox()).width;
  const box = await divider.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + 100); await page.mouse.down(); await page.mouse.move(box.x + 170, box.y + 100, { steps: 8 }); await page.mouse.up();
  await expect.poll(async () => (await pane(ids[0]).boundingBox()).width).toBeGreaterThan(before + 100);
  assert.ok(sizes.some(item => item.id === ids[0]) && sizes.some(item => item.id === ids[1]));
  await divider.focus(); await page.keyboard.press('ArrowLeft');
  assert.ok(Number(await divider.getAttribute('aria-valuenow')) < 64);
  await divider.dblclick(); await expect(divider).toHaveAttribute('aria-valuenow', '50');
  await pane(ids[0]).getByRole('button', { name: 'Conversation', exact: true }).click();
  await input(ids[0]).fill('Frontend draft');
  await pane(ids[1]).getByRole('button', { name: 'Conversation', exact: true }).click();
  await input(ids[1]).fill('Backend draft');
  await expect(input(ids[0])).toHaveValue('Frontend draft');
  assert.notEqual(await input(ids[0]).getAttribute('aria-controls'), await input(ids[1]).getAttribute('aria-controls'));
  await expect.poll(() => Date.now() - Date.parse(service.sessions.get(ids[1]).lastInputAt || 0)).toBeGreaterThan(2500);
  await pane(ids[1]).getByRole('button', { name: 'Send', exact: true }).click();
  await expect(input(ids[1])).toHaveValue('');
  assert.ok(writes.some(item => item.id === ids[1] && item.data.includes('Backend draft')));
  assert.equal(writes.some(item => item.id === ids[0] && item.data.includes('Backend draft')), false);
  await input(ids[1]).fill('Keep backend');
  await tab(ids[2]).click();
  await expect(pane(ids[2])).toHaveCount(1); await expect(pane(ids[0])).toHaveCount(1); await expect(pane(ids[1])).toHaveCount(0);
  await tab(ids[1]).click(); await expect(input(ids[1])).toHaveValue('Keep backend');
  await expect(input(ids[0])).toHaveValue('Frontend draft');
  await pane(ids[1]).getByRole('button', { name: 'Terminal', exact: true }).click();
  // One native picker request must reach only its initiating pane.
  let pickCount = 0;
  await page.route('**/api/files/pick', async route => {
    pickCount++;
    const { requestId } = route.request().postDataJSON();
    await route.fulfill({ json: { requested: true } });
    await page.evaluate(({ requestId, file }) => window.dispatchEvent(new CustomEvent('mrmak-picked-files', { detail: { requestId, paths: [file] } })), { requestId, file: path.join(repo, 'notes.md') });
  });
  await pane(ids[0]).getByRole('button', { name: 'Attach files', exact: true }).click();
  await expect(pane(ids[0]).locator('.conversation-chips')).toContainText('notes.md');
  assert.equal(pickCount, 1);
  await pane(ids[1]).getByRole('button', { name: 'Attach files', exact: true }).click();
  await expect.poll(() => writes.some(item => item.id === ids[1] && item.data.includes('notes.md'))).toBe(true);
  assert.equal(pickCount, 2);
  assert.equal(writes.some(item => item.id === ids[0] && item.data.includes('notes.md')), false);
  await page.screenshot({ path: path.join(repo, 'split-desktop.png') });
  await page.reload(); await expect(page.locator('.chat-pane')).toHaveCount(2);
  await expect(input(ids[0])).toHaveValue('Frontend draft');
  await expect(divider).toHaveAttribute('aria-valuenow', '50');
  // A lost socket restores both live subscriptions, including Conversation.
  await page.evaluate(() => window.testSockets.at(-1).close());
  await expect.poll(() => page.evaluate(() => window.testSockets.length)).toBeGreaterThan(1);
  await expect.poll(() => page.evaluate(() => window.testSockets.at(-1).readyState)).toBe(1);
  await emit(ids[1], 'AFTER RECONNECT'); await expect(screen(ids[1])).toContainText('AFTER RECONNECT');
  for (const width of [1000, 760]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.locator('.chats-surface').evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await expect(input(ids[0])).toBeVisible(); await expect(screen(ids[1])).toBeVisible();
  }
  await divider.focus(); await page.keyboard.press('End');
  await pane(ids[1]).locator('.model-menu-chip').click();
  const modelMenu = pane(ids[1]).getByRole('dialog', { name: 'Model and effort' });
  const modelBounds = await modelMenu.boundingBox(), paneBounds = await pane(ids[1]).boundingBox();
  assert.ok(modelBounds.x >= paneBounds.x && modelBounds.x + modelBounds.width <= paneBounds.x + paneBounds.width, 'The footer model menu stays inside the narrow pane');
  await modelMenu.getByRole('button', { name: /open .* picker/i }).hover();
  await page.keyboard.press('Escape');
  for (const id of ids.slice(0, 2)) {
    const display = pane(id).getByRole('status', { name: 'Session context usage' });
    await expect(display).toHaveCount(1);
    const toolbar = pane(id).locator(':scope > .chat-context');
    await expect(toolbar.locator('.chat-context-usage + .chat-view-toggle')).toHaveCount(1);
    await expect(toolbar.getByRole('button', { name: 'Conversation', exact: true })).toBeVisible();
    await expect(toolbar.getByRole('button', { name: 'Terminal', exact: true })).toBeVisible();
    const [contextBounds, toggleBounds, toolbarBounds] = await Promise.all([display.boundingBox(), toolbar.locator('.chat-view-toggle').boundingBox(), toolbar.boundingBox()]);
    assert.ok(contextBounds.x + contextBounds.width <= toggleBounds.x && toggleBounds.x + toggleBounds.width <= toolbarBounds.x + toolbarBounds.width);
    assert.equal(await display.evaluate(node => node.scrollWidth <= node.clientWidth), true, 'the context indicator fits each narrow pane');
  }
  await divider.dblclick();
  await page.screenshot({ path: path.join(repo, 'split-narrow.png') });
  await pane(ids[1]).getByRole('button', { name: 'Закрыть разделение', exact: true }).click();
  await expect(page.locator('.chat-pane')).toHaveCount(1); await expect(pane(ids[1])).toHaveCount(1);
  assert.equal(service.sessions.active().length, 3);
  await page.getByRole('button', { name: 'Split right', exact: true }).click();
  await expect(page.locator('.chat-pane')).toHaveCount(2);
  // Close a chat, rather than a pane: preserve the other chat and collapse safely.
  const visible = await page.locator('.chat-pane').evaluateAll(elements => elements.map(element => element.dataset.chatPane));
  await page.locator(`[data-chat-tab="${visible[1]}"] .chat-tab-close`).click();
  await expect(page.locator('.chat-pane')).toHaveCount(1); await expect(pane(visible[0])).toHaveCount(1);
  await expect.poll(() => service.sessions.active().length).toBe(2);
  const bootstrap = await (await fetch(service.origin + '/api/bootstrap', { headers })).json();
  assert.equal(bootstrap.selectedId, visible[0]);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ ok: true, fixture: repo, screenshots: repo, checks: ['two live streams', 'input isolation', 'stable terminal on focus', 'drag and keyboard resize', 'independent views and drafts', 'tab replacement in focused pane', 'reload and reconnect', '760/1000/1440px layout', 'unsplit preserves chats', 'close chat preserves other pane'] }));
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  await page?.screenshot({ path: path.join(repo, 'failure.png') }).catch(() => {});
  console.error(`Split fixture: ${repo}`); throw error;
} finally {
  await browser?.close(); for (const session of service.sessions.items.values()) session.process = null; await service.close();
}
