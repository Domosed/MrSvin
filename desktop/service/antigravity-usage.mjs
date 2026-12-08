import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { commandPath, wrapCommand } from './agents.mjs';
import { processSpawnOptions } from './platform.mjs';

const execute = promisify(execFile);
const cacheMs = 5 * 60_000;

function quotaGroups(reply) {
  const groups = [];
  for (const group of Array.isArray(reply?.command?.data?.groups) ? reply.command.data.groups : []) {
    if (typeof group?.name !== 'string' || !group.name.trim() || !Array.isArray(group.buckets)) continue;
    const buckets = [];
    for (const bucket of group.buckets) {
      const left = bucket?.remaining_fraction;
      if (!Number.isFinite(left) || left < 0 || left > 1) continue;
      const window = ['5h', 'weekly'].includes(bucket.window) ? bucket.window : null;
      const label = { '5h': '5-hour limit', weekly: 'Weekly limit' }[window] || bucket.name;
      if (typeof label !== 'string' || !label.trim()) continue;
      const reset = Date.parse(bucket.reset_time);
      buckets.push({ label, ...(window && { window }), usedPercentage: (1 - left) * 100, resetsAt: Number.isFinite(reset) ? reset / 1000 : null, reset: false });
    }
    if (buckets.length) groups.push({ name: group.name, buckets });
  }
  return groups;
}

async function run(file, args) {
  const cmd = wrapCommand(file, args);
  const { stdout } = await execute(cmd.file, cmd.args, {
    ...processSpawnOptions(), cwd: os.homedir(), timeout: 20_000, maxBuffer: 512 * 1024,
    env: { ...process.env, AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
  });
  return stdout;
}

export class AntigravityUsage {
  constructor({ resolve = () => commandPath('agy'), invoke = run } = {}) {
    this.resolve = resolve;
    this.invoke = invoke;
  }

  read(force = false) {
    if (this.pending) return this.pending;
    if (this.result && Date.now() - this.checkedAt < (force ? 5000 : this.ttl)) return this.result;
    this.pending = this.query().catch(() => ({ groups: [], message: 'Could not read Antigravity limits. Check your sign-in with agy, then refresh.' }))
      .then(result => {
        this.checkedAt = Date.now();
        this.ttl = result.groups.length ? cacheMs : 60_000;
        this.result = { ...result, updatedAt: result.groups.length ? new Date(this.checkedAt).toISOString() : null };
        return this.result;
      }).finally(() => { this.pending = null; });
    return this.pending;
  }

  async query() {
    const file = this.resolve();
    if (!file) return { groups: [], message: 'Install Antigravity CLI to view its limits.' };
    // Earlier releases may submit /usage as a model prompt instead of handling the command.
    const version = (await this.invoke(file, ['--version'])).trim().match(/^(?:agy\s+)?v?(\d+)\.(\d+)\.(\d+)$/i);
    if (!version || !(+version[1] > 1 || (+version[1] === 1 && (+version[2] > 1 || (+version[2] === 1 && +version[3] >= 11))))) {
      return { groups: [], message: 'Antigravity CLI 1.1.11 or later is required to read usage.' };
    }
    const groups = quotaGroups(JSON.parse(await this.invoke(file, ['-p', '/usage', '--output-format', 'json'])));
    return { groups, message: groups.length ? null : 'Antigravity reported no quota limits for this account.' };
  }
}
