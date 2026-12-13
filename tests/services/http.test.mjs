import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';

test('independent processes: auth, gateway dispatch, concurrent writes, restart, backup restore and import', { timeout: 30000 }, async () => {
  const folder = await mkdtemp(join(tmpdir(), 'ari-services-test-'));
  const token = randomBytes(32).toString('hex');
  const children = [];
  async function launch(script, args = [], extra = {}) {
    const child = spawn(process.execPath, [script, ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORT: '0', ARI_SERVICE_TOKEN: token, ARI_DATA_DIR: folder, ...extra } });
    children.push(child);
    const ready = await new Promise((resolve, reject) => {
      let buffer = ''; let stderr = '';
      const timeout = setTimeout(() => reject(new Error('Service readiness timeout')), 10000);
      child.stderr.on('data', data => { stderr += data; });
      child.once('exit', code => { clearTimeout(timeout); reject(new Error(`Service exit ${code}: ${stderr}`)); });
      child.stdout.on('data', data => { buffer += data; if (buffer.includes('\n')) { clearTimeout(timeout); resolve(JSON.parse(buffer.split('\n')[0])); } });
    });
    return { child, url: `http://127.0.0.1:${ready.port}` };
  }
  const stop = child => new Promise(resolve => { if (child.exitCode !== null || child.signalCode) return resolve(); child.once('exit', resolve); child.kill(); });
  try {
    let productivity = await launch('services/worker.mjs', ['productivity']);
    const memory = await launch('services/worker.mjs', ['memory']);
    let gateway = await launch('services/gateway.mjs', [], { PRODUCTIVITY_URL: productivity.url, MEMORY_URL: memory.url });
    const request = async (path, body, headers = {}) => {
      const response = await fetch(`${gateway.url}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      return { status: response.status, body: await response.json() };
    };
    assert.equal((await request('/tools', undefined, { Authorization: 'Bearer invalid' })).status, 401);
    assert.equal((await request('/tools', undefined, { Origin: 'http://malicious.example' })).status, 403);
    assert.ok((await request('/tools')).body.some(item => item.name === 'memory.link'));
    const optionalCall = { requestId: '__proto__', tool: 'productivity.save', arguments: { id: '', kind: 'task', title: 'Пустые необязательные поля', status: 'open', goalId: null, dueAt: null } };
    const optional = await request('/execute', optionalCall);
    assert.equal(optional.status, 200);
    assert.equal((await request('/execute', optionalCall)).body.result.id, optional.body.result.id);
    await request('/execute', { requestId: 'remove-optional', tool: 'productivity.remove', arguments: { id: optional.body.result.id } });
    const calls = Array.from({ length: 10 }, (_, index) => ({ requestId: `task-${index}`, tool: 'productivity.save', arguments: { kind: 'task', title: `Задача ${index}`, status: 'open' } }));
    const results = await Promise.all(calls.map(call => request('/execute', call)));
    assert.ok(results.every(result => result.status === 200));
    assert.equal((await request('/execute', calls[0])).body.result.id, results[0].body.result.id);
    const overview = () => request('/execute', { requestId: randomUUID(), tool: 'productivity.overview', arguments: {} });
    assert.equal((await overview()).body.result.total, 10);
    const invalidMemory = await request('/execute', { requestId: 'invalid-link', tool: 'memory.remember', arguments: { kind: 'topic', text: 'Сад', importance: 0.5, reason: 'Связь с целью', evidence: [{ messageId: 'u1', quote: 'сад' }], goalIds: ['missing-goal'] } });
    assert.equal(invalidMemory.status, 404);
    const snapshot = (await request('/snapshot')).body;
    await stop(gateway.child); await stop(productivity.child);
    productivity = await launch('services/worker.mjs', ['productivity']);
    gateway = await launch('services/gateway.mjs', [], { PRODUCTIVITY_URL: productivity.url, MEMORY_URL: memory.url });
    assert.equal((await overview()).body.result.total, 10);
    assert.equal((await request('/execute', calls[0])).body.result.id, results[0].body.result.id);
    assert.equal((await request('/restore', { ...snapshot, productivity: { ...snapshot.productivity, entities: [] } })).status, 200);
    assert.equal((await overview()).body.result.total, 0);
    assert.equal((await request('/import', snapshot)).status, 200);
    assert.equal((await request('/import', snapshot)).status, 200);
    assert.equal((await overview()).body.result.total, 10);
    assert.equal((await request('/restore', { ...snapshot, memory: { version: 2 } })).status, 400);
    assert.equal((await overview()).body.result.total, 10);
    const dueAt = Date.now() + 200;
    const scheduled = { ...snapshot, productivity: { ...snapshot.productivity,
      entities: [...snapshot.productivity.entities, { id: 'scheduled', kind: 'task', title: 'Автономное напоминание', status: 'open', reminderAt: dueAt }],
      timer: { id: 'timer-scheduled', status: 'running', phase: 'focus', endsAt: dueAt, intention: 'Проверка планировщика' },
    } };
    assert.equal((await request('/restore', scheduled)).status, 200);
    await new Promise(resolve => setTimeout(resolve, 1500));
    // Snapshot only reads state; neither event polling nor a chat tick causes this transition.
    const advanced = (await request('/snapshot')).body.productivity;
    assert.equal(advanced.timer.status, 'completed');
    assert.ok(advanced.events.some(event => event.type === 'reminderAt' && event.data.id === 'scheduled'));
    assert.ok(advanced.events.some(event => event.type === 'focus_completed'));
  } finally {
    await Promise.all(children.map(stop));
    await rm(folder, { recursive: true, force: true });
  }
});
