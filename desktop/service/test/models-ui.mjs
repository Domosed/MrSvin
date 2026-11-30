// Isolated UI and fake launches: no provider requests, account or production state.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { createService } from '../server.mjs';
import { launchBrowser, desktopAuth } from './browser.mjs';
import { inventory } from '../agents.mjs';

if (!['codex', 'claude'].every(id => inventory().some(agent => agent.id === id && agent.available))) {
  console.log('Model UI skipped: install Codex and Claude to display all three agent choices.'); process.exit(0);
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/models-ui-')), codexHome = path.join(repo, 'codex');
await mkdir(path.join(repo, 'workspace')); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
await mkdir(codexHome); await writeFile(path.join(codexHome, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-fixture', display_name: 'GPT Fixture', visibility: 'list' }] }));
let service, browser;
const launched = [], errors = [];
try {
  service = await createService({ repo, uiDir: path.join(root, 'dist'), codexHome, mcpOptions: { home: repo, env: {} } });
  service.sessions.nativeBoundary = async () => undefined;
  service.sessions.launch = session => {
    launched.push({ agent: session.agent, model: session.model, effort: session.effort });
    session.status = 'running'; session.process = { resize() {}, write() {}, kill() { session.process = null; } };
    service.sessions.changed(session);
  };
  browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
  await desktopAuth(page.context(), service.urls.chats);
  page.setDefaultTimeout(12000); page.on('pageerror', error => errors.push(error.message));
  await page.goto(service.urls.chats);
  const chooseAgent = async label => {
    await page.getByRole('button', { name: /^Agent:/ }).click();
    await page.getByRole('listbox', { name: 'Agent', exact: true }).getByRole('option', { name: new RegExp(`^${label}`) }).first().click();
  };
  const open = async (label = 'Codex') => {
    await page.getByRole('button', { name: 'New chat', exact: true }).click();
    await chooseAgent(label);
    await page.getByText('More options', { exact: true }).click();
  };
  const picker = page.getByRole('combobox', { name: 'Модель', exact: true });
  const finish = async () => { await page.getByRole('button', { name: /Open chat/ }).click(); await expect(page.locator('.desk-dialog')).toHaveCount(0); };

  await open();
  await expect(picker).toHaveValue('');
  await expect(picker.locator('option[value="gpt-fixture"]')).toHaveCount(1);
  await picker.selectOption('gpt-fixture');
  await page.getByRole('combobox', { name: /Reasoning effort/ }).selectOption('high');
  await finish();
  assert.deepEqual(launched.at(-1), { agent: 'codex', model: 'gpt-fixture', effort: 'high' });

  await open('Claude Code'); await picker.selectOption('opus'); await finish();
  assert.equal(launched.at(-1).model, 'opus');
  await open('Claude 2'); await picker.selectOption('sonnet'); await finish();
  assert.equal(launched.at(-1).model, 'sonnet');
  for (const [label, model] of [['Codex', 'gpt-fixture'], ['Claude Code', 'opus'], ['Claude 2', 'sonnet']]) {
    await open(label); await expect(picker).toHaveValue(model); await page.getByRole('button', { name: 'Close', exact: true }).click();
  }

  await open(); await picker.selectOption('__custom');
  const input = page.getByRole('textbox', { name: 'ID модели', exact: true });
  await input.fill('gpt-custom');
  if (process.env.MRMAK_TEST_SHOT) await page.locator('.desk-dialog').screenshot({ path: process.env.MRMAK_TEST_SHOT });
  await finish(); assert.equal(launched.at(-1).model, 'gpt-custom');
  await page.reload(); await open();
  await expect(input).toHaveValue('gpt-custom');
  await picker.selectOption(''); await finish(); assert.equal(launched.at(-1).model, undefined);
  await open(); await expect(picker).toHaveValue('');
  await page.getByRole('button', { name: /^Agent:/ }).click();
  await page.getByRole('listbox', { name: 'Agent', exact: true }).getByRole('option', { name: /Local terminal/ }).click();
  await expect(picker).toHaveCount(0);
  await finish(); assert.equal(launched.at(-1).model, undefined);

  // The picker and action stay inside the dialog at narrow window widths.
  await page.setViewportSize({ width: 390, height: 780 });
  await open('Claude Code');
  assert.equal(await page.locator('.desk-dialog').evaluate(element => element.scrollWidth <= element.clientWidth), true);
  await page.getByRole('button', { name: /Open chat/ }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('button', { name: /Open chat/ })).toBeInViewport();
  assert.deepEqual(errors, []);
  console.log('Model UI passed: three agents, independent defaults, custom ID, reload, CLI default, shell exclusion and narrow dialog.');
} finally {
  // Fake terminals have no native exit listeners; dispose them before close.
  for (const session of service?.sessions.items.values() || []) session.process = null;
  await browser?.close(); await service?.close();
}
