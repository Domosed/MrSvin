// Status line command for Claude chats started by Mr. Mak. Claude Code passes
// session data on stdin; its rate_limits fields are recorded for the Usage panel
// and summarized in one short row, and each chat's context window is recorded
// for the context meter (context-usage.mjs). It must never interrupt the CLI.
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

const target = process.argv[2];
const file = /-usage\.json$/.test(target || '') ? target : null;
const footer = process.argv[3] || (target && path.basename(path.dirname(target)) === 'claude-status' ? target : null);
const limit = value => {
  const usedPercentage = Number(value?.used_percentage), resetsAt = Number(value?.resets_at);
  return value && Number.isFinite(usedPercentage) && Number.isFinite(resetsAt) ? { usedPercentage, resetsAt } : null;
};
const read = target => { try { return JSON.parse(readFileSync(target, 'utf8')); } catch { return null; } };

function save(target, value, stamp = true) {
  mkdirSync(path.dirname(target), { recursive: true });
  const temp = `${target}.${randomBytes(5).toString('hex')}.tmp`;
  writeFileSync(temp, JSON.stringify(stamp ? { ...value, updatedAt: new Date().toISOString() } : value, null, 2) + '\n');
  try { renameSync(temp, target); } catch { try { unlinkSync(temp); } catch { /* Already gone. */ } }
}

// An idle chat redraws its status line with the limits of its own last reply, so
// its figures may be older than the ones another chat has already recorded.
function outdated(name, value, previous) {
  if (!Number.isFinite(previous?.usedPercentage) || !Number.isFinite(previous?.resetsAt)) return false;
  if (!value) return previous.resetsAt * 1000 > Date.now();
  if (value.resetsAt !== previous.resetsAt) return value.resetsAt < previous.resetsAt;
  // Use only grows within a window; a raised spend limit lowers its percentage.
  return name !== 'spendLimit' && value.usedPercentage < previous.usedPercentage;
}

function record(usage) {
  const previous = read(file), names = ['fiveHour', 'sevenDay', 'spendLimit'];
  const kept = names.filter(name => outdated(name, usage[name], previous?.[name]));
  const next = Object.fromEntries(names.map(name => [name, kept.includes(name) ? previous[name] : usage[name]]));
  const same = previous && names.every(name => JSON.stringify(previous[name] ?? null) === JSON.stringify(next[name]));
  // Every Claude chat reports the same account limits; skip redundant writes.
  // Outdated figures do not renew the time of the update either.
  if (same && (kept.length || Date.now() - Date.parse(previous.updatedAt) < 60000)) return;
  save(file, next);
}

// <state>/claude-usage.json keeps its chats' windows in <state>/claude-context/<session id>.json.
function recordContext(data) {
  const id = data?.session_id, window = data?.context_window, size = Number(window?.context_window_size);
  if (!/-usage\.json$/.test(file || '') || typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || !(size > 0)) return;
  // The same input-only sum as used_percentage; current_usage is null after /compact until the next reply.
  const current = window.current_usage;
  const used = current ? ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((sum, key) => sum + (Number(current[key]) || 0), 0) : null;
  const percent = Number(window.used_percentage);
  const value = { window: size, used, usedPercentage: window.used_percentage != null && Number.isFinite(percent) ? percent : null, model: typeof data.model?.id === 'string' ? data.model.id : null };
  const target = path.join(file.replace(/-usage\.json$/, '-context'), `${id}.json`), previous = read(target);
  if (previous && Object.keys(value).every(key => previous[key] === value[key])) return;
  save(target, value);
}

setTimeout(() => process.exit(0), 5000).unref();
try {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > 2_000_000) process.exit(0);
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (footer) {
    // Only what the footer shows; no paths, names or transcript locations.
    const state = {
      at: Date.now(),
      sessionId: typeof data.session_id === 'string' ? data.session_id : null,
      version: typeof data.version === 'string' ? data.version : null,
      model: { id: typeof data.model?.id === 'string' ? data.model.id : null, displayName: typeof data.model?.display_name === 'string' ? data.model.display_name : null },
      effort: typeof data.effort?.level === 'string' ? data.effort.level : null,
    };
    try { save(footer, state, false); } catch { /* The next update retries. */ }
  }
  if (!file) process.exit(0);
  try { recordContext(data); } catch { /* The next update retries. */ }
  const limits = data?.rate_limits;
  const usage = { fiveHour: limit(limits?.five_hour), sevenDay: limit(limits?.seven_day), spendLimit: limit(limits?.spend_limit) };
  const parts = [['5h', usage.fiveHour], ['7d', usage.sevenDay], ['spend', usage.spendLimit]].filter(([, value]) => value).map(([label, value]) => `${label} ${Math.round(value.usedPercentage)}%`);
  if (parts.length) {
    if (file) { try { record(usage); } catch { /* The next update retries. */ } }
    process.stdout.write(`\x1b[2m${parts.join(' · ')}\x1b[0m\n`);
  }
} catch { /* Claude Code shows an empty status line. */ }
