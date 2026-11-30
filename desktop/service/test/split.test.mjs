import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
await mkdir(path.join(root, '.cache'), { recursive: true });
const until = async check => { for (let i = 0; i < 150; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 10)); } throw new Error('Timed out waiting for socket event'); };

test('desktop split streams two chats, bounds subscriptions, unsubscribes and keeps legacy replacement', async () => {
  const repo = await mkdtemp(path.join(root, '.cache/split-service-'));
  await mkdir(path.join(repo, 'workspace')); await mkdir(path.join(repo, 'ui'));
  await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  await writeFile(path.join(repo, 'ui/index.html'), '<html>Split fixture</html>');
  const service = await createService({ repo, uiDir: path.join(repo, 'ui'), mcpOptions: { home: repo, env: {} } });
  const sockets = [];
  async function connect(surface) {
    const ws = new WebSocket(service.origin.replace('http:', 'ws:') + '/events', { origin: service.origin }), messages = [];
    sockets.push(ws); ws.on('message', raw => messages.push(JSON.parse(raw)));
    await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
    ws.send(JSON.stringify({ type: 'auth', token: service.token, surface }));
    await until(() => messages.some(item => item.type === 'connected'));
    return { ws, messages };
  }
  async function send(client, message) {
    const count = client.messages.filter(item => item.type === 'pong').length;
    client.ws.send(JSON.stringify(message)); client.ws.send('{"type":"ping"}');
    await until(() => client.messages.filter(item => item.type === 'pong').length > count);
  }
  function output(id) { service.sessions.emit('output', { id, sequence: 1, data: `output:${id}` }); }
  try {
    for (const id of ['a', 'b', 'c']) {
      const item = service.sessions.make({ id, agent: 'codex', cwd: repo, open: true, status: 'stopped' });
      service.sessions.items.set(id, item); await service.sessions.hydrate(item);
    }
    const chats = await connect('chats');
    for (const id of ['a', 'b']) { await send(chats, { type: 'subscribe', id, additive: true }); await until(() => chats.messages.some(item => item.type === 'snapshot' && item.session.id === id)); }
    output('a'); output('b');
    await until(() => chats.messages.filter(item => item.type === 'output').length === 2);
    assert.deepEqual(chats.messages.filter(item => item.type === 'output').map(item => item.id), ['a', 'b']);
    await send(chats, { type: 'subscribe', id: 'c', additive: true });
    await until(() => chats.messages.some(item => item.type === 'service-error'));
    await send(chats, { type: 'unsubscribe', id: 'b' });
    let count = chats.messages.filter(item => item.type === 'output').length;
    output('b'); await send(chats, { type: 'ping' });
    assert.equal(chats.messages.filter(item => item.type === 'output').length, count);
    await send(chats, { type: 'subscribe', id: 'c', additive: true });
    await until(() => chats.messages.some(item => item.type === 'snapshot' && item.session.id === 'c'));
    await send(chats, { type: 'subscribe', id: 'b' });
    await until(() => chats.messages.filter(item => item.type === 'snapshot' && item.session.id === 'b').length === 2);
    count = chats.messages.length; output('a'); output('b'); output('c');
    await send(chats, { type: 'ping' });
    assert.deepEqual(chats.messages.slice(count).filter(item => item.type === 'output').map(item => item.id), ['b']);

    // An obsolete asynchronous snapshot cannot revive a removed pane.
    const original = service.sessions.snapshot.bind(service.sessions);
    let release;
    service.sessions.snapshot = id => id === 'a' ? new Promise(resolve => { release = () => original(id).then(resolve); }) : original(id);
    await send(chats, { type: 'subscribe', id: 'a', additive: true });
    await until(() => !!release);
    await send(chats, { type: 'unsubscribe', id: 'a' });
    count = chats.messages.length; await release(); await send(chats, { type: 'ping' });
    assert.equal(chats.messages.slice(count).some(item => item.type === 'snapshot' && item.session.id === 'a'), false);
    service.sessions.snapshot = original;

    const workspace = await connect('workspace');
    for (const id of ['a', 'b']) { await send(workspace, { type: 'subscribe', id, additive: true }); await until(() => workspace.messages.some(item => item.type === 'snapshot' && item.session.id === id)); }
    output('a'); output('b'); await send(workspace, { type: 'ping' });
    assert.deepEqual(workspace.messages.filter(item => item.type === 'output').map(item => item.id), ['b']);
  } finally { sockets.forEach(ws => ws.terminate()); await service.close(); }
});
