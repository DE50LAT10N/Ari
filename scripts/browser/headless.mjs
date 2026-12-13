import { spawn } from 'node:child_process';
import { readFile, mkdtemp, mkdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
export async function evaluateInBrowser(url, expression) {
  const out = resolve('.agents/evals'); await mkdir(out, { recursive: true });
  const profile = await mkdtemp(join(out, 'agent-browser-'));
  const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, url], { windowsHide: true, stdio: 'ignore' });
  let socket;
  try {
    let port;
    for (let i = 0; i < 200; i++) { try { port = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
    if (!port) throw new Error('Edge did not start');
    let page;
    for (let i = 0; i < 100; i++) {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      page = pages.find(page => page.type === 'page' && page.url.startsWith(url));
      if (page) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!page) throw new Error('Test page did not open');
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    for (let id = 1; id <= 3; id++) {
      try {
        return await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('Browser evaluation timeout')), 60000);
          socket.onmessage = event => { const message = JSON.parse(event.data); if (message.id !== id) return; clearTimeout(timer);
            if (message.error || message.result.exceptionDetails) reject(new Error(JSON.stringify(message))); else resolve(message.result.result.value); };
          socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
        });
      } catch (error) { if (id === 3 || !String(error).includes('Execution context was destroyed')) throw error; }
    }
  } finally { socket?.close(); edge.kill(); }
}
