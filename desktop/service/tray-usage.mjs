// The Windows tray shows a ring with what is left of each agent's limit. The
// service sends the figures, so the tray stays current while the windows are hidden.
const lowWeek = 15; // From here Chats also shows the weekly limit in its header.
const plenty = 90; // An agent with more than this left needs no icon.
const every = 30_000;

const left = limit => {
  if (!limit) return null;
  if (limit.reset) return 100;
  const value = Math.round((100 - limit.usedPercentage) * 1e8) / 1e8;
  return Number.isFinite(value) ? Math.floor(Math.min(100, Math.max(0, value))) : null;
};
const time = (limit, options, now) => limit.resetsAt * 1000 > now
  ? ', сброс ' + new Date(limit.resetsAt * 1000).toLocaleString('ru-RU', { hour: '2-digit', minute: '2-digit', ...options }) : '';

// Antigravity reports model groups; the most used one decides, as in the Chats header.
function windows(usage, now) {
  if (!usage?.groups) return usage?.available ? { fiveHour: usage.fiveHour, sevenDay: usage.sevenDay } : {};
  const pick = name => usage.groups.flatMap(group => group.buckets).filter(bucket => bucket.window === name)
    .map(bucket => bucket.resetsAt && bucket.resetsAt * 1000 <= now ? { ...bucket, reset: true, resetsAt: null } : bucket)
    .sort((a, b) => left(a) - left(b))[0] || null;
  return { fiveHour: pick('5h'), sevenDay: pick('weekly') };
}

export function trayItem(id, name, usage, now = Date.now()) {
  // A status line Mr. Свин does not control leaves old figures behind.
  if (usage?.enabled === false || usage?.customStatusLine) return null;
  const { fiveHour, sevenDay } = windows(usage, now), session = left(fiveHour), week = left(sevenDay);
  if (session === null && week === null) return null;
  const weekly = session === null || (week !== null && week <= lowWeek && week < session);
  const title = [name, session !== null && `5 ч: ${session}%${time(fiveHour, {}, now)}`, week !== null && `неделя: ${week}%${time(sevenDay, { weekday: 'short' }, now)}`].filter(Boolean).join(' · ');
  return { id, left: weekly ? week : session, title };
}

export class TrayUsage {
  // sources: { [agent id]: now => usage }
  constructor({ sources, agents, visibility, send }) {
    Object.assign(this, { sources, agents, visibility, send });
  }

  async items(now = Date.now()) {
    const visibility = this.visibility() || {};
    const shown = this.agents().filter(({ id, available }) => this.sources[id] && available && (visibility[id] ?? id !== 'claude2'));
    const items = (await Promise.all(shown.map(async ({ id, label }) =>
      trayItem(id, id === 'claude' ? 'Claude' : label, await Promise.resolve(this.sources[id](now)).catch(() => null), now)))).filter(Boolean);
    // Without any agent to watch, the empty list brings the nose back.
    return items.filter(item => item.left <= plenty);
  }

  // Sent on every check, also unchanged: the app skips what it already shows and
  // repeats what Explorer refused, for example while the taskbar was starting.
  check() {
    this.again = true;
    this.running ||= (async () => {
      while (this.again && !this.stopped) {
        this.again = false;
        const items = await this.items();
        if (!this.again && !this.stopped) this.send({ type: 'tray-usage', items });
      }
    })().finally(() => { this.running = null; });
    return this.running;
  }

  start() {
    const check = () => { this.check().catch(() => { /* The next check retries. */ }); };
    this.timer = setInterval(check, every); this.timer.unref(); check();
  }
  stop() { this.stopped = true; clearInterval(this.timer); }
}
