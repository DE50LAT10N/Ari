// Real agent loop + real service processes. All scene data is synthetic.
import { createServer } from 'vite';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
const args = process.argv.slice(2);
const option = (key, fallback) => args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const limit = Number(option('--limit', '30'));
const suite = JSON.parse(await readFile(option('--input', 'evals/companion-regression.json'), 'utf8'));
const folder = await mkdtemp(join(tmpdir(), 'ari-agent-eval-'));
const token = randomBytes(32).toString('hex');
const children = [];
async function launch(script, params, extra = {}) {
  const child = spawn(process.execPath, [script, ...params], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ARI_DATA_DIR: folder, ARI_SERVICE_TOKEN: token, PORT: '0', ...extra } }); children.push(child);
  return await new Promise((resolve, reject) => { let buffer = ''; let stderr = '';
    child.stderr.on('data', data => { stderr += data; });
    child.on('error', reject); child.once('exit', code => reject(new Error(`Service exit ${code}: ${stderr}`)));
    child.stdout.on('data', data => { buffer += data; if (buffer.includes('\n')) resolve(`http://127.0.0.1:${JSON.parse(buffer.split('\n')[0]).port}`); });
  });
}
let server;
try {
  const productivity = await launch('services/worker.mjs', ['productivity']);
  const memory = await launch('services/worker.mjs', ['memory']);
  const gateway = await launch('services/gateway.mjs', [], { PRODUCTIVITY_URL: productivity, MEMORY_URL: memory });
  const request = async (path, body) => {
    const response = await fetch(`${gateway}${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const result = await response.json(); if (!response.ok) throw new Error(result.error); return result;
  };
  server = await createServer({ configFile: false, cacheDir: '.agents/evals/agent-vite-cache', optimizeDeps: { noDiscovery: true, entries: [] }, server: { middlewareMode: true, watch: { ignored: ['**/.agents/**'] } } });
  const { runCompanionAgent } = await server.ssrLoadModule('/src/agent/companionAgent.ts');
  const report = { source: 'synthetic', model: option('--model', process.env.OLLAMA_MODEL ?? 'hf.co/Qwen/Qwen3-14B-GGUF:Q5_K_M'), scenes: [], limitations: 'Live model and independent HTTP services, isolated state. Character quality requires review; no heuristic semantic pass score.' };
  const ollama = option('--ollama', 'http://127.0.0.1:11434');
  const output = option('--output', '.agents/evals/agent-live.json');
  const only = option('--only', '').split(',').filter(Boolean);
  for (const scene of suite.scenes.filter(scene => !only.length || only.includes(scene.id)).slice(0, limit)) {
    await request('/restore', { memory: { version: 1, nodes: [], edges: [], receipts: {} }, productivity: { version: 1, entities: [], sessions: [], events: [], receipts: {}, timer: null } });
    for (const text of scene.facts ?? []) await request('/execute', { requestId: randomUUID(), tool: 'memory.remember', arguments: { kind: 'fact', text, importance: 0.7, reason: 'Synthetic fixture', evidence: [{ messageId: 'fixture', quote: text }] } });
    const history = [...scene.history ?? [], { role: 'user', content: scene.user }].map((message, index) => ({ ...message, messageId: `${scene.id}-${index}` }));
    const calls = [], trace = [];
    const started = Date.now();
    try {
      const result = await runCompanionAgent({ runId: randomUUID(), history, context: { synthetic: true }, proactive: scene.proactive, memoryEnabled: true, signal: AbortSignal.timeout(240000),
        onStep: event => trace.push(event),
        services: { catalog: () => request('/tools'), execute: async call => {
          const record = { ...call }; calls.push(record);
          try { const body = await request('/execute', call); record.success = true; return body.result; }
          catch (error) { record.error = String(error); throw error; }
        } },
        model: async (messages, signal) => {
          const response = await fetch(`${ollama}/api/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: report.model, messages, stream: false, think: false, format: 'json', options: { num_ctx: 16384, num_predict: 1800, temperature: 0.6, seed: 42 } }), signal });
          const body = await response.json(); if (!response.ok) throw new Error(body.error); return JSON.parse(body.message.content);
        } });
      const missingTools = (scene.requiredTools ?? []).filter(name => !calls.some(call => call.tool === name && call.success));
      report.scenes.push({ id: scene.id, rubric: scene.rubric, result, calls, trace, missingTools, state: await request('/snapshot'), durationMs: Date.now() - started });
      console.log(`${scene.id}: ${result.kind === 'final' ? result.text : 'silent'}`);
    } catch (error) { report.scenes.push({ id: scene.id, error: String(error), calls, trace }); console.log(`${scene.id}: ERROR ${error}`); }
    await mkdir('.agents/evals', { recursive: true }); await writeFile(output, JSON.stringify(report, null, 2));
  }
  const failures = report.scenes.filter(scene => scene.error || scene.missingTools?.length).length;
  console.log(`${report.scenes.length} synthetic scenes, ${failures} runtime failures.`);
  if (failures) process.exitCode = 1;
} finally {
  children.forEach(child => child.kill());
  await Promise.all(children.map(child => child.exitCode !== null || child.signalCode ? undefined : new Promise(resolve => child.once('exit', resolve))));
  await server?.close(); await rm(folder, { recursive: true, force: true });
}
