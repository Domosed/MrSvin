import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chatModel, modelOptions } from '../models.mjs';
import { terminalCommand } from '../agents.mjs';
import { Sessions } from '../sessions.mjs';
import { createService } from '../server.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const fixture = async () => { await mkdir(path.join(root, '.cache'), { recursive: true }); return mkdtemp(path.join(root, '.cache/models-test-')); };

test('model menus read visible Codex cache entries and support a missing or malformed cache', async () => {
  const codexHome = await fixture();
  assert.deepEqual(await modelOptions('codex', { codexHome }), []);
  await writeFile(path.join(codexHome, 'models_cache.json'), JSON.stringify({ models: [
    { slug: 'gpt-fixture', display_name: 'GPT Fixture', visibility: 'list', private_fixture_field: 'not returned' },
    { slug: 'gpt-hidden', visibility: 'hide' }, { slug: 'gpt-fixture', visibility: 'list' },
    { slug: '--not-a-model', visibility: 'list' }, null,
  ] }));
  assert.deepEqual(await modelOptions('codex', { codexHome }), [{ id: 'gpt-fixture', label: 'GPT Fixture' }]);
  await writeFile(path.join(codexHome, 'models_cache.json'), '{broken');
  assert.deepEqual(await modelOptions('codex', { codexHome }), []);
  assert.deepEqual(await modelOptions('claude'), await modelOptions('claude2'));
  assert.ok((await modelOptions('claude')).some(model => model.id === 'opus'));
  assert.deepEqual(await modelOptions('shell'), []);
});

test('models reach each supported CLI as literal arguments on new chats and resume', async () => {
  const bin = await fixture(), previous = process.env.PATH;
  for (const name of ['codex', 'claude']) await writeFile(path.join(bin, process.platform === 'win32' ? `${name}.exe` : name), '', { mode: 0o755 });
  process.env.PATH = bin;
  try {
    for (const [agent, model] of [['codex', 'gpt-fixture'], ['claude', 'opus[1m]'], ['claude2', 'sonnet']]) {
      for (const resumeId of [undefined, '019a0000-1111-4222-8333-444455556666']) {
        const command = terminalCommand(agent, { model, effort: 'high', resumeId });
        assert.deepEqual(command.args.slice(command.args.indexOf('--model'), command.args.indexOf('--model') + 2), ['--model', model]);
        if (resumeId) assert.ok(command.args.includes(resumeId));
      }
      assert.equal(terminalCommand(agent).args.includes('--model'), false);
    }
    for (const model of ['--other-option', 'two words', 'line\nbreak', 'x'.repeat(201), 42]) assert.throws(() => terminalCommand('codex', { model }), /model ID/);
    assert.throws(() => chatModel('shell', 'opus'), /Codex and Claude/);
    assert.equal(chatModel('codex', ''), undefined);
  } finally { process.env.PATH = previous; }
});

test('new chat models survive serialization and reopening without forcing a model onto older chats', async () => {
  const repo = await fixture(), stateDir = path.join(repo, 'state');
  const sessions = await new Sessions(repo, stateDir).init();
  sessions.nativeBoundary = async () => undefined;
  sessions.launch = session => { assert.equal(typeof session.model, 'string'); };
  try {
    for (const agent of ['codex', 'claude', 'claude2']) {
      const session = await sessions.create({ agent, model: agent === 'codex' ? 'gpt-fixture' : 'opus', name: 'Model Fixture' });
      assert.equal(session.model, agent === 'codex' ? 'gpt-fixture' : 'opus');
    }
    await assert.rejects(sessions.create({ agent: 'codex', model: '--bad-option' }), /model ID/);
  } finally { await sessions.close(); }
  const restored = await new Sessions(repo, stateDir).init();
  try {
    assert.equal(restored.list().length, 3);
    for (const session of restored.list()) assert.equal(session.model, session.agent === 'codex' ? 'gpt-fixture' : 'opus');
    assert.equal(restored.make({ agent: 'codex' }).model, undefined);
  } finally { await restored.close(); }
});

test('model defaults are independent per agent, validate input and persist across service restarts', async () => {
  const repo = await fixture(), codexHome = path.join(repo, 'codex');
  await mkdir(path.join(repo, 'workspace')); await writeFile(path.join(repo, 'workspace/workspace.json'), '{"entities":[]}');
  await mkdir(codexHome); await writeFile(path.join(codexHome, 'models_cache.json'), '{"models":[{"slug":"gpt-fixture","visibility":"list"}]}');
  let service = await createService({ repo, uiDir: path.join(repo, 'ui'), codexHome, mcpOptions: { home: repo, env: {} } });
  const request = (route, data) => fetch(service.origin + '/api' + route, { method: data === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${service.token}`, 'Content-Type': 'application/json' }, body: data === undefined ? undefined : JSON.stringify(data) });
  try {
    assert.deepEqual(await (await request('/models?agent=codex')).json(), { models: [{ id: 'gpt-fixture', label: 'gpt-fixture' }] });
    for (const [agent, model] of [['codex', 'gpt-fixture'], ['claude', 'opus'], ['claude2', 'sonnet']]) assert.equal((await request('/settings', { defaultModels: { [agent]: model } })).status, 200);
    assert.equal((await request('/settings', { defaultModels: { claude: '--invalid' } })).status, 400);
    await service.close();
    service = await createService({ repo, uiDir: path.join(repo, 'ui'), codexHome, mcpOptions: { home: repo, env: {} } });
    assert.deepEqual((await (await request('/bootstrap')).json()).settings.defaultModels, { codex: 'gpt-fixture', claude: 'opus', claude2: 'sonnet' });
    assert.equal((await request('/settings', { defaultModels: { codex: '' } })).status, 200);
    assert.deepEqual(JSON.parse(await readFile(path.join(repo, '.mrmak/settings.json'), 'utf8')).defaultModels, { codex: '', claude: 'opus', claude2: 'sonnet' });
  } finally { await service.close(); }
});
