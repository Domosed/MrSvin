import os from 'node:os';
import path from 'node:path';
import { readJson } from './util.mjs';

export const modelAgents = ['codex', 'claude', 'claude2'];

// Model IDs are single CLI arguments, including provider IDs and context suffixes.
export function chatModel(agent, value) {
  if (value == null || value === '') return undefined;
  if (!modelAgents.includes(agent)) throw Object.assign(new Error('Model selection is available for Codex and Claude chats.'), { status: 400 });
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._:/@+\[\]-]{0,199}$/i.test(value.trim())) throw Object.assign(new Error('Enter a model ID of up to 200 characters without spaces.'), { status: 400 });
  return value.trim();
}

export async function modelOptions(agent, { codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex') } = {}) {
  if (agent === 'claude' || agent === 'claude2') return ['opus', 'sonnet', 'haiku', 'fable'].map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) }));
  if (agent !== 'codex') return [];
  // Use only the CLI's public model metadata; no authentication or network call.
  const cache = await readJson(path.join(codexHome, 'models_cache.json'), null);
  const seen = new Set();
  return (Array.isArray(cache?.models) ? cache.models : []).flatMap(model => {
    if (model?.visibility !== 'list') return [];
    let id;
    try { id = chatModel('codex', model.slug); } catch { return []; }
    if (!id || seen.has(id)) return [];
    seen.add(id);
    return [{ id, label: typeof model.display_name === 'string' ? model.display_name : id }];
  });
}
