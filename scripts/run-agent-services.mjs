import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const folder = resolve(process.env.ARI_DATA_DIR ?? '.ari-services');
await mkdir(folder, { recursive: true });
const tokenFile = resolve(folder, 'token');
let token = process.env.ARI_SERVICE_TOKEN;
if (!token) {
  try { token = (await readFile(tokenFile, 'utf8')).trim(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; token = randomBytes(32).toString('hex'); await writeFile(tokenFile, token, { mode: 0o600 }); }
}
const children = [];
const env = { ...process.env, ARI_DATA_DIR: folder, ARI_SERVICE_TOKEN: token };
const launch = (args, childEnv = env) => {
  const child = spawn(process.execPath, args, { env: childEnv, stdio: 'inherit', windowsHide: true });
  children.push(child);
  child.on('exit', code => { if (!stopping) stop(code || 1); });
};
let stopping = false;
function stop(code = 0) { if (stopping) return; stopping = true; children.forEach(child => child.kill()); process.exitCode = code; }
process.on('SIGINT', () => stop()); process.on('SIGTERM', () => stop());
launch(['services/worker.mjs', 'productivity']);
launch(['services/worker.mjs', 'memory']);
launch(['services/gateway.mjs']);
if (process.argv.includes('--dev')) launch(['node_modules/vite/bin/vite.js'], { ...env, VITE_ARI_SERVICE_URL: 'http://127.0.0.1:4321', VITE_ARI_SERVICE_TOKEN: token });
else console.log('Connection: http://127.0.0.1:4321; credential file: .ari-services/token (keep private)');
