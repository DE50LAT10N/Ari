import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { durableStore, serve, ServiceError } from './shared/runtime.mjs';
import { productivityCommand, productivityTools, initialProductivity, advanceProductivity } from './productivity/domain.mjs';
import { memoryCommand, memoryTools, initialMemory } from './memory/domain.mjs';

const name = process.argv[2];
const services = {
  productivity: { command: productivityCommand, tools: productivityTools, initial: initialProductivity, port: 4322 },
  memory: { command: memoryCommand, tools: memoryTools, initial: initialMemory, port: 4323 },
};
const config = services[name];
if (!config) throw new Error('Expected productivity or memory service');
const root = process.env.ARI_DATA_DIR ?? fileURLToPath(new URL('../.ari-services/', import.meta.url));
const store = durableStore(join(root, `${name}.json`), config.initial);
if (name === 'productivity') setInterval(() => {
  void store.transact(state => advanceProductivity(state, Date.now())).catch(() => console.error('Scheduler persistence failed'));
}, 1000).unref();
function validateSnapshot(value) {
  if (!value || value.version !== 1 || !value.receipts || typeof value.receipts !== 'object' || Array.isArray(value.receipts)) throw new ServiceError('Invalid snapshot');
  if (Object.keys(value).some(key => !Object.hasOwn(config.initial, key))) throw new ServiceError('Unknown snapshot field');
  const arrays = name === 'memory' ? ['nodes', 'edges'] : ['entities', 'sessions', 'events'];
  for (const field of arrays) {
    if (!Array.isArray(value[field]) || value[field].some(item => !item || typeof item.id !== 'string')) throw new ServiceError(`Invalid snapshot ${field}`);
    if (new Set(value[field].map(item => item.id)).size !== value[field].length) throw new ServiceError(`Duplicate ${field} IDs`);
  }
  if (name === 'memory' && value.nodes.some(item => typeof item.text !== 'string' || !Number.isFinite(item.importance))) throw new ServiceError('Invalid memory nodes');
  if (name === 'memory' && value.nodes.some(item => !Array.isArray(item.evidence) || item.evidence.some(source => typeof source.quote !== 'string') || !['active', 'superseded', 'muted'].includes(item.status))) throw new ServiceError('Invalid memory sources or status');
  if (name === 'memory' && value.edges.some(edge => !value.nodes.some(item => item.id === edge.from) || !value.nodes.some(item => item.id === edge.to))) throw new ServiceError('Dangling memory edge');
  if (name === 'productivity' && value.entities.some(item => typeof item.title !== 'string' || !['goal', 'task', 'plan', 'habit', 'reflection', 'experiment'].includes(item.kind) || !['open', 'active', 'paused', 'done', 'dismissed'].includes(item.status))) throw new ServiceError('Invalid entities');
  if (name === 'productivity' && value.timer !== null && (!value.timer || typeof value.timer.id !== 'string' || !['running', 'paused', 'completed', 'stopped'].includes(value.timer.status))) throw new ServiceError('Invalid timer');
  if (name === 'productivity' && value.timer?.status === 'running' && !Number.isFinite(value.timer.endsAt)) throw new ServiceError('Running timer requires endsAt');
  if (name === 'productivity' && value.timer?.status === 'paused' && !(Number.isFinite(value.timer.remainingMs) && value.timer.remainingMs >= 0)) throw new ServiceError('Paused timer requires remainingMs');
}
const server = await serve({ port: Number(process.env.PORT ?? config.port), host: process.env.ARI_BIND_HOST ?? '127.0.0.1', token: process.env.ARI_SERVICE_TOKEN,
  admin: async (action, value) => {
    if (action === 'snapshot') return store.read();
    validateSnapshot(value);
    if (action === 'validate') return { valid: true };
    return store.transact(state => {
      if (action === 'restore') { for (const key of Object.keys(state)) delete state[key]; Object.assign(state, value); }
      if (action === 'import') {
        for (const field of name === 'memory' ? ['nodes', 'edges'] : ['entities', 'sessions']) {
          for (const item of value[field]) if (!state[field].some(existing => existing.id === item.id)) state[field].push(item);
        }
        if (name === 'productivity' && !state.timer && value.timer) state.timer = value.timer;
      }
      return { saved: true };
    });
  },
  tools: config.tools, dispatch: request => store.transact(state => config.command(state, request)) });
console.log(JSON.stringify({ ready: name, port: server.address().port }));
