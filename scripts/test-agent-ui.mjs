import { createServer } from 'vite';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { serve } from '../services/shared/runtime.mjs';
import { initialProductivity, productivityTools, productivityCommand } from '../services/productivity/domain.mjs';
import { initialMemory, memoryTools, memoryCommand } from '../services/memory/domain.mjs';
import { evaluateInBrowser } from './browser/headless.mjs';
const token = randomBytes(32).toString('hex');
const productivity = structuredClone(initialProductivity), memory = structuredClone(initialMemory);
const backend = await serve({ port: 0, token, tools: [...productivityTools, ...memoryTools], dispatch: request => request.tool.startsWith('memory.') ? memoryCommand(memory, request) : productivityCommand(productivity, request),
  admin: (action, value) => {
    if (action === 'snapshot') return { productivity, memory };
    if (action === 'restore') { Object.assign(productivity, structuredClone(value.productivity)); Object.assign(memory, structuredClone(value.memory)); }
    return { saved: true };
  } });
const url = `http://127.0.0.1:${backend.address().port}`;
let modelStep = 0;
const server = await createServer({ configFile: false, cacheDir: '.agents/evals/agent-ui-vite-cache', esbuild: { jsx: 'automatic' },
  plugins: [{ name: 'isolated-native-bridge', configureServer(vite) { vite.middlewares.use(middleware); } }],
  resolve: { alias: [{ find: '@tauri-apps/plugin-http', replacement: resolve('scripts/browser/nativeHttpShim.ts') }] },
  optimizeDeps: { include: ['react', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
  server: { host: '127.0.0.1', port: 0, watch: { ignored: ['**/.agents/**'] } },
});
async function middleware(req, res, next) {
  if (req.url === '/agent-test') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(`<script>window.testConnection=${JSON.stringify({ url, token })};window.addEventListener('error',event=>window.testError=event.message);</script><script type="module" src="/scripts/browser/agentUi.tsx"></script>`); return; }
  if (!req.url.startsWith('/native-http?')) return next();
  try {
    const target = new URL(req.url, 'http://test').searchParams.get('url');
    let body = ''; for await (const chunk of req) body += chunk;
    if (target.endsWith('/api/chat')) {
      const messages = JSON.parse(body).messages;
      const step = modelStep++ === 0 ? { kind: 'tool', callId: 'task', tool: 'productivity.save', arguments: { kind: 'task', title: 'Полить базилик', status: 'open', nextAction: 'Проверить землю' } } :
        { kind: 'final', text: 'Базилик в плане. Теперь у него есть шанс пережить эту неделю.', emotion: 'amused', usedMemoryIds: [] };
      if (!messages[0].content.includes('единственная Ари')) throw new Error('Wrong runtime');
      res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ message: { content: JSON.stringify(step) } })); return;
    }
    if (!target.startsWith(`${url}/`)) throw new Error('Unexpected bridge destination');
    const result = await fetch(target, { method: req.method, headers: { Authorization: req.headers.authorization, 'Content-Type': 'application/json' }, ...(body ? { body } : {}) });
    res.statusCode = result.status; res.setHeader('Content-Type', 'application/json'); res.end(await result.text());
  } catch (error) { res.statusCode = 500; res.end(JSON.stringify({ error: String(error) })); }
}
try {
  await server.listen();
  const pageUrl = `http://127.0.0.1:${server.httpServer.address().port}/agent-test`;
  const result = await evaluateInBrowser(pageUrl, `(async()=>{for(let i=0;i<400&&!window.agentUiResult&&!window.testError;i++)await new Promise(r=>setTimeout(r,100));return await window.agentUiResult??{error:window.testError??'Module did not start',href:location.href,resources:performance.getEntriesByType('resource').map(item=>item.name)};})()`);
  await mkdir('.agents/evals', { recursive: true }); await writeFile('.agents/evals/agent-ui.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (result?.error || !result?.checks?.length || result.checks.some(item => !item.pass)) process.exitCode = 1;
} finally { backend.closeAllConnections(); await new Promise(resolve => backend.close(resolve)); await server.close(); }
