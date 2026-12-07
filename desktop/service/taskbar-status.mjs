import { terminalPrompt } from './terminal-prompt.mjs';

function codexApproval(screen) {
  const prompt = terminalPrompt(screen);
  return prompt?.kind === 'single'
    && prompt.options.some(option => /^Yes, (?:proceed|just this once|grant (?:these permissions|for this turn))\b/.test(option))
    && prompt.options.some(option => /^No\b/.test(option));
}

// Use the service's chat state so minimized and hidden webviews can still notify.
export function publishTaskbarStatus({ sessions, coordinator }, send) {
  const approvals = new WeakSet();
  const pending = new WeakSet();
  let previous;
  const publish = () => {
    let working = coordinator.state === 'working';
    let unread = false;
    let attention = false;
    for (const session of sessions.items.values()) {
      if (session.agent === 'shell') continue;
      const running = session.status === 'running';
      attention ||= (session.waitingFor === 'question' && (running || session.unread))
        || (running && (session.waitingFor === 'permission' || approvals.has(session.process)));
      if (attention) break;
      working ||= running && session.activity === 'working';
      unread ||= Boolean(session.unread);
    }
    let status = 'idle';
    if (attention) status = 'attention';
    else if (working && unread) status = 'working-unread';
    else if (working) status = 'working';
    else if (unread) status = 'unread';
    if (status === previous) return;
    previous = status;
    send({ type: 'taskbar-status', status });
  };
  sessions.on('session', publish);
  sessions.on('removed', publish);
  coordinator.on('state', publish);
  // Codex's interactive approval menu may appear before its transcript gets
  // a result. Read the rendered menu and check again when it is dismissed.
  sessions.on('output', ({ id }) => {
    const session = sessions.items.get(id);
    const process = session?.process;
    if (session?.agent !== 'codex' || !process || pending.has(process)) return;
    pending.add(process);
    setTimeout(async () => {
      pending.delete(process);
      if (sessions.items.get(id)?.process !== process) return;
      const result = await sessions.read(id, 60).catch(() => null);
      if (!result || sessions.items.get(id)?.process !== process) return;
      if (codexApproval(result.screen)) approvals.add(process);
      else approvals.delete(process);
      publish();
    }, 120).unref();
  });
  publish();
}
