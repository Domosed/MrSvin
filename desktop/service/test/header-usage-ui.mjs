// Exercises the real header, panel, and settings with intercepted synthetic quota reads.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from '@playwright/test';
import { AGENTS } from '../agents.mjs';
import { createService } from '../server.mjs';
import { desktopAuth, launchBrowser } from './browser.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/header-usage-ui-'));
await mkdir(path.join(repo, 'workspace'));
await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
const service = await createService({ repo, uiDir: path.join(root, 'dist'), claudeUsageOptions: { home: repo, env: {} }, codexHome: path.join(repo, 'codex'), mcpOptions: { home: repo, env: {} } });
let browser;

try {
  const within = seconds => Date.now() / 1000 + seconds;
  const limit = (usedPercentage, resetsAt = within(3600)) => ({ usedPercentage, resetsAt, reset: false });
  const account = (fiveHour, sevenDay) => ({ available: true, enabled: true, customStatusLine: false, fiveHour, sevenDay, spendLimit: null, updatedAt: new Date().toISOString() });
  const standard = { codex: account(limit(20), limit(84)), claude: account(limit(80), limit(10)), claude2: account(limit(81), limit(88)) };
  let quota = {
    updatedAt: new Date().toISOString(),
    groups: [
      { name: 'Gemini fixture', buckets: [{ label: '5-hour limit', window: '5h', ...limit(33) }, { label: 'Weekly limit', window: 'weekly', ...limit(92) }] },
      { name: 'Other fixture', buckets: [{ label: '5-hour limit', window: '5h', ...limit(98) }, { label: 'Weekly limit', window: 'weekly', ...limit(66) }] },
      { name: 'Expired fixture', buckets: [{ label: '5-hour limit', window: '5h', ...limit(100, within(-5)) }, { label: 'Weekly limit', ...limit(100) }] },
    ],
  };
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 }, reducedMotion: 'reduce' });
  await desktopAuth(context, service.urls.chats);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let baseCalls = 0, agyCalls = 0;
  await page.route('**/assets/mak-nose*.svg', route => route.fulfill({ path: path.join(root, 'public/assets', path.basename(new URL(route.request().url()).pathname)) }));
  await page.route('**/api/bootstrap', async route => {
    const response = await route.fetch();
    const data = await response.json();
    await route.fulfill({ json: { ...data, agents: AGENTS.map(agent => ({ ...agent, available: true })) } });
  });
  await page.route('**/api/usage', route => { baseCalls++; return route.fulfill({ json: standard }); });
  await page.route('**/api/usage/antigravity*', route => { agyCalls++; return route.fulfill({ json: quota }); });
  await page.goto(service.urls.chats);
  const header = page.locator('.chats-header');
  const badge = id => header.locator(`[data-provider="${id}"]`);
  const window = (id, name) => badge(id).locator(`[data-window="${name}"]`);
  const check = async (id, name, text, tone) => {
    const item = window(id, name);
    await expect(item).toContainText(text);
    await expect(item).toHaveAttribute('data-tone', tone);
    if (text !== 'Неделя0%') assert.ok((await item.locator('.header-usage-ring').evaluate(node => getComputedStyle(node).backgroundImage)).startsWith('conic-gradient('));
  };
  await expect(header.locator('.chats-brand')).toContainText('Chats');
  await expect(header.locator('.chats-brand + .chats-header-usage .header-usage-badge')).toHaveCount(3);
  const loadedLogos = await page.locator('.chats-header img, .voice-controls img').evaluateAll(nodes => nodes.every(node => node.complete && node.naturalWidth > 0));
  assert.equal(loadedLogos, true);
  await check('codex', '5h', '80%', 'blue');
  const codexLogo = badge('codex').locator('svg.agent-logo');
  await expect(codexLogo).toHaveAttribute('width', '14');
  await expect(codexLogo).toHaveAttribute('aria-hidden', 'true');
  await expect(codexLogo).toHaveCSS('fill', 'rgb(136, 216, 191)');
  const mask = await codexLogo.evaluate(async logo => {
    const url = getComputedStyle(logo).maskImage.match(/url\("(.*)"\)/)?.[1];
    if (!url) return null;
    const image = new Image();
    image.src = url;
    await image.decode();
    return { url, width: image.naturalWidth, height: image.naturalHeight };
  });
  assert.match(mask?.url, /codex-mark-.*\.png$/);
  assert.deepEqual([mask.width, mask.height], [195, 194]);
  await check('claude', '5h', '20%', 'green');
  await check('antigravity', '5h', '2%', 'red');
  await check('antigravity', 'weekly', 'Неделя8%', 'red');
  await expect(badge('antigravity')).toHaveAttribute('title', /5 ч.*Other fixture.*сброс.*Неделя.*Gemini fixture.*сброс/);
  await expect(badge('claude2')).toHaveCount(0);
  await expect(badge('opencode')).toHaveCount(0);
  await expect(window('codex', 'weekly')).toHaveCount(0);
  const baseline = [baseCalls, agyCalls];
  standard.codex.sevenDay = limit(85);
  await badge('codex').press('Enter');
  const panel = page.getByRole('region', { name: 'Usage' });
  await expect(panel.getByRole('group', { name: 'Codex usage' })).toContainText('85% used');
  await check('codex', 'weekly', 'Неделя15%', 'red');
  assert.deepEqual([baseCalls, agyCalls], baseline.map(count => count + 1), 'opening refreshes both views with one read per endpoint');
  await check('codex', '5h', '80%', 'blue');
  await panel.getByText('Show providers').click();
  await panel.getByRole('checkbox', { name: 'Claude 2' }).check();
  await check('claude2', '5h', '19%', 'red');
  await check('claude2', 'weekly', 'Неделя12%', 'red');
  await expect(badge('claude2').locator('.agent-logo')).toHaveAttribute('stroke', '#68a8f5');
  await panel.getByRole('button', { name: 'Close usage' }).click();

  const bounds = await header.boundingBox();
  assert.ok(bounds.height <= 50, 'all providers fit on one row at 1000px');
  await header.screenshot({ path: path.join(repo, 'usage-header-wide.png') });
  for (const width of [380, 420, 520]) {
    await page.setViewportSize({ width, height: 730 });
    const main = await header.boundingBox();
    const voice = await page.locator('.voice-dock.chats .voice-controls').boundingBox();
    const actions = await header.locator('.chats-header-actions').boundingBox();
    const brand = await header.locator('.chats-brand').boundingBox();
    assert.ok(brand.x + brand.width <= voice.x, 'the brand clears the voice dock');
    assert.ok(voice.x + voice.width <= actions.x + 1, 'voice controls clear the header buttons');
    const badges = await header.locator('.header-usage-badge').all();
    const rows = new Set();
    for (const item of badges) {
      const box = await item.boundingBox();
      rows.add(box.y);
      assert.ok(box.y >= voice.y + voice.height, 'badges flow beneath the brand and controls');
      assert.ok(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= main.y + main.height, 'every badge fits inside the header');
    }
    assert.ok(rows.size <= 2, 'the badges use the full width of the header');
    await expect(header.locator('.header-usage-badge')).toHaveCount(4);
  }
  await page.setViewportSize({ width: 380, height: 730 });
  await header.screenshot({ path: path.join(repo, 'usage-header-380.png') });
  await page.getByRole('button', { name: 'Chat appearance' }).click();
  await page.getByLabel('Chat theme', { exact: true }).selectOption('light');
  await page.keyboard.press('Escape');
  await check('codex', '5h', '80%', 'blue');
  await header.screenshot({ path: path.join(repo, 'usage-header-380-light.png') });

  await badge('codex').click();
  await panel.getByText('Show providers').click();
  await panel.getByRole('checkbox', { name: 'Claude 2' }).uncheck();
  await expect(badge('claude2')).toHaveCount(0);
  standard.claude.fiveHour = { ...limit(30), reset: true };
  standard.codex.fiveHour = limit(5, within(-5));
  standard.codex.sevenDay = limit(50);
  quota = { ...quota, groups: [{ name: 'Weekly only', buckets: [{ label: 'Weekly limit', window: 'weekly', ...limit(99) }] }] };
  await panel.getByRole('button', { name: 'Refresh usage' }).click();
  await expect(badge('codex')).toHaveCount(0);
  await expect(badge('claude')).toHaveCount(0);
  await check('antigravity', 'weekly', 'Неделя1%', 'red');
  await expect(window('antigravity', '5h')).toHaveCount(0);
  quota.groups[0].buckets[0].usedPercentage = 100;
  await panel.getByRole('button', { name: 'Refresh usage' }).click();
  await check('antigravity', 'weekly', 'Неделя0%', 'red');
  await expect(window('antigravity', 'weekly')).toHaveAttribute('data-empty', 'true');
  await expect(window('antigravity', 'weekly').locator('.header-usage-ring')).toHaveCSS('background-color', 'rgb(227, 95, 105)');
  await panel.getByRole('checkbox', { name: 'Antigravity' }).uncheck();
  await expect(badge('antigravity')).toHaveCount(0);
  assert.deepEqual(errors, []);
  console.log(`Header usage passed: shared reads, colors and boundaries, weekly threshold, provider visibility, quota groups, expiration, and layout. Screenshots: ${repo}`);
} finally { await browser?.close(); await service.close(); }
