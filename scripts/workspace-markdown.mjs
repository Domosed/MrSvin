import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { localDay } from '../desktop/service/workspace.mjs';
import { realFile, saveJson } from '../desktop/service/util.mjs';

// Run from the repository root. The source stays in its card folder so
// relative images keep working and the agent can revise the same document.
export async function registerMarkdown(repo, { id, file, name, title, description, category }) {
  const root = path.join(repo, 'workspace');
  const registry = path.join(root, 'workspace.json');
  const source = await readFile(registry, 'utf8');
  const data = JSON.parse(source);
  const day = localDay();
  if (!/^[\w-]+$/.test(id || '') || !name?.trim() || !file) throw new Error('Supply --id, --name and --file workspace/<folder>/<page>.md');
  const parts = file.replaceAll('\\', '/').split('/');
  if (parts.shift() !== 'workspace' || parts.length < 2 || parts.some(p => !p || p.startsWith('.') || /[?#:%]/.test(p)) || !/\.md$/i.test(file)) {
    throw new Error('Expected a local .md file in a Workspace card folder.');
  }
  const folder = parts.shift(), relative = parts.join('/');
  if (folder === '_shared') throw new Error('Choose a card folder.');
  const cardDir = (await realFile(root, folder)).file;
  const page = await realFile(cardDir, relative);
  if (!page.info.isFile() || !/\.md$/i.test(page.file) || page.info.size > 2 * 1024 * 1024) throw new Error('Expected a Markdown document of at most 2 MB.');
  let entity = data.entities.find(item => item.id === id);
  if (!entity) {
    if (!title?.trim() || !description?.trim() || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(category || '')) throw new Error('New cards need --title, --description and --category.');
    if (data.entities.some(item => item.folder.toLowerCase() === folder.toLowerCase())) throw new Error('Use the existing card ID for this folder.');
    entity = { id, title, description, category, folder, type: 'standalone', status: 'active', created: day, steps: [] };
    data.entities.unshift(entity);
  }
  if (entity.folder !== folder) throw new Error('File must be inside the specified card folder.');
  const index = entity.steps.findIndex(step => step.path === relative);
  if (index < 0) {
    if (entity.steps.some(step => step.name === name)) throw new Error('This tab name already points to another file.');
    entity.steps.push({ name, path: relative });
    if (entity.steps.length > 1) entity.type = 'group';
  } else if (entity.steps[index].name !== name || entity.steps[index].viewer) {
    throw new Error('Use the existing Markdown tab name and path.');
  }
  entity.updated = day;
  await saveJson(registry, data, { beforeReplace: async () => {
    if (await readFile(registry, 'utf8') !== source) throw new Error('Workspace changed during registration. Reread it and retry.');
  } });
  return { id, step: index < 0 ? entity.steps.length - 1 : index, file };
}

if (import.meta.main) {
  const options = Object.fromEntries(['id', 'file', 'name', 'title', 'description', 'category'].map(key => [key, { type: 'string' }]));
  const { values } = parseArgs({ options });
  console.log(JSON.stringify(await registerMarkdown(process.cwd(), values)));
}
