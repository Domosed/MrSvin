// Use the service's chat state so minimized and hidden webviews can still notify.
export function publishTaskbarStatus({ sessions, coordinator }, send) {
  let previous;
  const publish = () => {
    let working = coordinator.state === 'working';
    let unread = false;
    let attention = false;
    for (const session of sessions.list()) {
      // A closed chat has no tab to open, so its unread mark must not hold the badge.
      if (session.agent === 'shell' || !session.open) continue;
      const running = session.status === 'running';
      attention ||= (session.waitingFor === 'question' && (running || session.unread))
        || (running && session.waitingFor === 'permission');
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
  publish();
}
