import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { expect } from '@playwright/test';
import { registerMarkdown } from '../../../scripts/workspace-markdown.mjs';
import { createService } from '../server.mjs';
import { launchBrowser, clipboardPermissions, desktopAuth } from './browser.mjs';

const root = path.resolve(import.meta.dirname, '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const repo = await mkdtemp(path.join(root, '.cache/markdown-ui-'));
const registry = path.join(repo, 'workspace/workspace.json');
const folder = path.join(repo, 'workspace/test');
await mkdir(folder, { recursive: true });
await writeFile(registry, '{"entities":[]}');
const notes = [
  '# Руководство по проекту', 'Пример **страницы** Markdown. [К итогам](#итоги-1) · [Приложение](notes.md)',
  '> [!TIP]\n> Используйте вкладки для связанных документов.',
  '## Подготовка', '- [x] Настроить проект\n- [ ] Проверить результат',
  '| Файл | Статус | Размер |\n| --- | :---: | ---: |\n| plan.md | Готов | 12 КБ |\n| notes.md | В работе | 4 КБ |',
  '~~~ts\nconst title = "Пример"\n~~~', '> Это цитата.',
  '![Пример](demo.png)', '## Итоги', '~~~text\n' + 'wide'.repeat(90) + '\n~~~',
  '## Итоги', 'Завершено.', '<script>window.injected=true</script>', '[bad](javascript:alert%281%29)'
].join('\n\n');
await writeFile(path.join(folder, 'plan.md'), notes);
await writeFile(path.join(folder, 'notes.md'), '# Приложение');
await writeFile(path.join(folder, 'demo.png'), await readFile(path.join(root, 'src/desktop/codex-mark.png')));
execFileSync(process.execPath, [path.join(root, 'scripts/workspace-markdown.mjs'), '--id', 'test', '--name', 'План', '--title', 'Проект', '--description', 'Пример', '--category', 'dev', '--file', 'workspace/test/plan.md'], { cwd: repo });
assert.equal(JSON.parse(await readFile(registry, 'utf8')).entities[0].type, 'standalone');
const tab = { id: 'test', name: 'Заметки', file: 'workspace/test/notes.md' };
for (let i = 0; i < 2; i++) assert.equal((await registerMarkdown(repo, tab)).step, 1);
await assert.rejects(registerMarkdown(repo, { ...tab, file: 'workspace/test/../other.md' }));
assert.equal(JSON.parse(await readFile(registry, 'utf8')).entities[0].steps.length, 2);

const service = await createService({ repo, uiDir: process.env.MRMAK_UI_DIR || path.join(root, 'dist'), mcpOptions: { home: repo, env: {} } });
let browser;
try {
  browser = await launchBrowser();
  const context = await browser.newContext({ permissions: clipboardPermissions });
  await desktopAuth(context, service.urls.workspace);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(7000);
  await page.goto(service.urls.workspace + '#/test/0');
  const doc = page.locator('.mak-markdown').first();
  const preview = page.locator('.file-preview');
  const close = () => preview.getByRole('button', { name: 'Close file preview' }).click();
  await expect(doc.locator('h1')).toHaveText('Руководство по проекту');
  await expect(doc.locator('.md-tip')).toContainText('Совет');
  await expect(doc.locator('.hljs-keyword')).toHaveText('const');
  await expect(doc.locator('input:checked')).toHaveCount(1);
  await expect(doc.locator('table tr')).toHaveCount(3);
  assert.equal(await doc.locator('script,a[href^="javascript:"]').count(), 0);
  await expect(doc.locator('[data-section="итоги-1"]')).toHaveCount(1);
  for (const theme of ['dark', 'light']) {
    await page.getByLabel('Toggle settings', { exact: true }).click();
    await page.getByLabel('Workspace theme', { exact: true }).selectOption(theme);
    await page.getByLabel('Close settings', { exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-workspace-theme', theme);
    for (const width of [1280, 768, 390]) {
      await page.setViewportSize({ width, height: 860 });
      await doc.evaluate(el => el.parentElement.scrollTop = 0);
      assert.ok(await doc.evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth + 1));
      await page.screenshot({ path: path.join(repo, theme + width + '.png') });
    }
  }
  await doc.getByText('К итогам').click();
  assert.ok(await page.locator('.markdown-reader').evaluate(el => el.scrollTop > 0));
  assert.equal(new URL(page.url()).hash, '#/test/0');
  await doc.getByLabel('Копировать код').first().click();
  await expect(doc.getByText('Скопировано')).toBeVisible();
  await doc.locator('img').click();
  await expect(page.locator('dialog img')).toHaveJSProperty('complete', true);
  await expect(page.locator('dialog').getByText('Download')).toBeVisible();
  await page.locator('dialog').getByText('Close', { exact: true }).click();
  await doc.getByText('Приложение').click();
  await expect(preview.locator('h1')).toHaveText('Приложение');
  await close();
  await page.getByRole('tab', { name: 'Заметки' }).click();
  await expect(doc.locator('h1')).toHaveText('Приложение');
  const chooser = page.waitForEvent('filechooser');
  await page.getByLabel('Открыть Markdown', { exact: true }).click();
  await (await chooser).setFiles({ name: 'Диск.MD', mimeType: 'text/markdown', buffer: Buffer.from(notes) });
  await expect(preview.locator('h1')).toHaveText('Руководство по проекту');
  await expect(preview.getByText('Только чтение')).toBeVisible();
  await preview.getByText('К итогам').click();
  assert.ok(await preview.locator('.markdown-reader').evaluate(el => el.scrollTop > 0));
  await close();
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.getByLabel('Toggle files', { exact: true }).click();
  await page.getByLabel('Folder path').fill(path.join(folder, 'plan.md'));
  await page.getByLabel('Folder path').press('Enter');
  await expect(preview.locator('h1')).toHaveText('Руководство по проекту');
  await expect(preview.getByText('Edit', { exact: true })).toBeVisible();
  assert.deepEqual(errors, []);
  console.log('Markdown UI passed. Screenshots in ' + repo);
} finally {
  await browser?.close();
  await service.close();
}
