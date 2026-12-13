import { randomUUID } from 'node:crypto';
import { object, text, number, list, enumeration, validate, ServiceError, executeOnce } from '../shared/runtime.mjs';

const kinds = enumeration('fact', 'episode', 'preference', 'relationship', 'topic', 'shared_reference');
const evidence = object({ messageId: text, quote: text, observedAt: number }, ['messageId', 'quote']);
const node = object({ id: text, kind: kinds, text, evidence: list(evidence),
  importance: { type: 'number', minimum: 0, maximum: 1 },
  reason: text, tags: list(text), taskIds: list(text), goalIds: list(text),
  status: enumeration('active', 'superseded', 'muted'), supersededBy: text,
}, ['kind', 'text', 'evidence', 'importance', 'reason']);
export const memoryTools = [
  ['memory.browse', 'Read memory candidates and model-authored priority. No linguistic classifier or automatic importance weights. Paginate to inspect more; query is literal text search, tags and linked IDs are exact filters. Rank conversational relevance yourself.', object({ query: text, tag: text, taskId: text, goalId: text, offset: number, limit: { type: 'number', minimum: 1, maximum: 100 }, includeInactive: { type: 'boolean' } }, [])],
  ['memory.remember', 'Create or edit a sourced memory. Evidence must quote actual user turns supplied by the runtime. Choose importance, reason, links and whether this is useful to remember. Never store your own guesses as user facts.', node],
  ['memory.link', 'Connect two memories with a model-authored relation and explanation. Links can express shared context, contradiction, continuation or another meaningful relation.', object({ from: text, to: text, relation: text, reason: text })],
  ['memory.rank', 'Persist a deliberate ranking of memories for future conversations. Importance and explanation are model judgments, not recency/keyword scores.', object({ items: list(object({ id: text, importance: { type: 'number', minimum: 0, maximum: 1 }, reason: text })) })],
  ['memory.touch', 'Record only memories actually used in a delivered reply. Retrieval does not count as confirmation or increase importance.', object({ ids: list(text) })],
  ['memory.forget', 'Permanently remove a memory and its graph edges at the user request.', object({ id: text })],
].map(([name, description, inputSchema]) => ({ name, description, inputSchema }));
export const initialMemory = { version: 1, nodes: [], edges: [], receipts: {} };

export function memoryCommand(state, request, now = Date.now()) {
  const definition = memoryTools.find(tool => tool.name === request.tool);
  if (!definition) throw new ServiceError('Unknown memory tool', 404);
  validate(definition.inputSchema, request.arguments);
  const args = request.arguments;
  const get = id => { const value = state.nodes.find(item => item.id === id); if (!value) throw new ServiceError(`Memory not found: ${id}`, 404); return value; };
  const handlers = {
    'memory.browse': () => {
      const candidates = state.nodes.filter(item => (args.includeInactive || item.status === 'active') &&
        (!args.query || item.text.toLocaleLowerCase().includes(args.query.toLocaleLowerCase())) && (!args.tag || item.tags?.includes(args.tag)) &&
        (!args.taskId || item.taskIds?.includes(args.taskId)) && (!args.goalId || item.goalIds?.includes(args.goalId)))
        .sort((a, b) => b.importance - a.importance || a.id.localeCompare(b.id));
      const offset = Math.floor(args.offset ?? 0), limit = Math.floor(args.limit ?? 40);
      const nodes = candidates.slice(offset, offset + limit);
      return { nodes, edges: state.edges.filter(edge => nodes.some(item => item.id === edge.from || item.id === edge.to)), total: candidates.length,
        nextOffset: offset + limit < candidates.length ? offset + limit : null };
    },
    'memory.remember': () => executeOnce(state, request, () => {
      const existing = args.id ? state.nodes.find(item => item.id === args.id) : undefined;
      if (!args.evidence.length) throw new ServiceError('Source evidence required');
      if (args.supersededBy) get(args.supersededBy);
      const evidence = args.evidence.map(source => ({ ...source,
        observedAt: existing?.evidence.find(item => item.messageId === source.messageId && item.quote === source.quote)?.observedAt ?? now }));
      const value = { ...existing, ...args, evidence, id: existing?.id ?? args.id ?? randomUUID(), status: args.status ?? existing?.status ?? 'active', createdAt: existing?.createdAt ?? now, updatedAt: now };
      state.nodes = [...state.nodes.filter(item => item.id !== value.id), value];
      return value;
    }),
    'memory.link': () => executeOnce(state, request, () => {
      get(args.from); get(args.to);
      const existing = state.edges.find(edge => edge.from === args.from && edge.to === args.to && edge.relation === args.relation);
      const edge = { ...args, id: existing?.id ?? randomUUID(), updatedAt: now };
      state.edges = [...state.edges.filter(item => item.id !== edge.id), edge];
      return edge;
    }),
    'memory.rank': () => executeOnce(state, request, () => {
      args.items.forEach(item => get(item.id));
      for (const item of args.items) Object.assign(get(item.id), { importance: item.importance, reason: item.reason, updatedAt: now });
      return { ranked: args.items.map(item => item.id) };
    }),
    'memory.touch': () => executeOnce(state, request, () => {
      args.ids.forEach(id => get(id));
      for (const id of args.ids) { const item = get(id); item.lastMentionedAt = now; item.mentionCount = (item.mentionCount ?? 0) + 1; }
      return { touched: args.ids };
    }),
    'memory.forget': () => executeOnce(state, request, () => {
      get(args.id); state.nodes = state.nodes.filter(item => item.id !== args.id);
      state.edges = state.edges.filter(edge => edge.from !== args.id && edge.to !== args.id);
      for (const receipt of Object.values(state.receipts)) {
        if ([receipt.result?.id, receipt.result?.from, receipt.result?.to].includes(args.id)) receipt.result = { forgotten: args.id };
      }
      return { forgotten: args.id };
    }),
  };
  return handlers[request.tool]();
}
