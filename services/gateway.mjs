import { serve, ServiceError } from './shared/runtime.mjs';
const services = { productivity: process.env.PRODUCTIVITY_URL ?? 'http://127.0.0.1:4322', memory: process.env.MEMORY_URL ?? 'http://127.0.0.1:4323' };
let tail = Promise.resolve();
function exclusive(operation) {
  const result = tail.then(operation); tail = result.catch(() => {}); return result;
}
async function remote(name, path, value) {
  const response = await fetch(`${services[name]}${path}`, { method: value === undefined ? 'GET' : 'POST', headers: { Authorization: `Bearer ${process.env.ARI_SERVICE_TOKEN}`, 'Content-Type': 'application/json' },
    ...(value === undefined ? {} : { body: JSON.stringify(value) }), signal: AbortSignal.timeout(15000) });
  const body = await response.json();
  if (!response.ok) throw new ServiceError(body.error ?? 'Service failed', response.status);
  return body;
}
const server = await serve({ port: Number(process.env.PORT ?? 4321), host: process.env.ARI_BIND_HOST ?? '127.0.0.1', token: process.env.ARI_SERVICE_TOKEN,
  admin: (action, value) => exclusive(async () => {
    if (action === 'snapshot') return Object.fromEntries(await Promise.all(Object.keys(services).map(async name => [name, await remote(name, '/snapshot')])));
    if (!value || Object.keys(services).some(name => !value[name])) throw new ServiceError('Both service snapshots required');
    await Promise.all(Object.keys(services).map(name => remote(name, '/validate', value[name])));
    if (action === 'validate') return { valid: true };
    // Restore is explicit and stops on error. On failure restore the previous
    // snapshots; if rollback fails surface the failure for operator recovery.
    const previous = Object.fromEntries(await Promise.all(Object.keys(services).map(async name => [name, await remote(name, '/snapshot')])));
    try { for (const name of Object.keys(services)) await remote(name, `/${action}`, value[name]); }
    catch (error) {
      const rollback = await Promise.allSettled(Object.keys(services).map(name => remote(name, '/restore', previous[name])));
      if (rollback.some(item => item.status === 'rejected')) throw new ServiceError('Restore failed; rollback incomplete. Recover from the original service backup.', 503);
      throw error;
    }
    return { saved: true };
  }),
  tools: async () => {
    const results = await Promise.allSettled(Object.keys(services).map(name => remote(name, '/tools')));
    return results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
  },
  dispatch: request => exclusive(async () => {
    const url = services[request.tool.split('.')[0]];
    if (!url) throw new ServiceError('Unknown service', 404);
    if (request.tool === 'memory.remember') {
      for (const [field, kind] of [['taskIds', 'task'], ['goalIds', 'goal']]) {
        for (const id of request.arguments[field] ?? []) {
          const result = await remote('productivity', '/execute', { requestId: `reference:${request.requestId}:${id}`, tool: 'productivity.get', arguments: { id } });
          if (result.result.kind !== kind) throw new ServiceError(`Invalid ${kind} reference`, 409);
        }
      }
    }
    const response = await fetch(`${url}/execute`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.ARI_SERVICE_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(request), signal: AbortSignal.timeout(15000) });
    const body = await response.json();
    if (!response.ok) throw new ServiceError(body.error ?? 'Tool failed', response.status);
    return body.result;
  }),
});
console.log(JSON.stringify({ ready: 'gateway', port: server.address().port }));
