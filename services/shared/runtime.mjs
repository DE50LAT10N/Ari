import { createServer } from 'node:http';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createHash, timingSafeEqual } from 'node:crypto';

export class ServiceError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
export const text = { type: 'string', minLength: 1, maxLength: 4000 };
export const number = { type: 'number', minimum: 0 };
export const list = items => ({ type: 'array', items, maxItems: 500 });
export const enumeration = (...values) => ({ type: 'string', enum: values });

// Canonicalize absent optional values according to the schema, not user language.
export function normalizeArguments(schema, value) {
  if (schema.type === 'array' && Array.isArray(value)) return value.map(item => normalizeArguments(schema.items, item));
  if (schema.type !== 'object' || !value || typeof value !== 'object' || Array.isArray(value)) return value;
  const result = Object.create(null);
  for (const [key, item] of Object.entries(value)) {
    const property = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (property && !(schema.required ?? []).includes(key) && (item === null || (item === '' && property.minLength > 0))) continue;
    result[key] = property ? normalizeArguments(property, item) : item;
  }
  return result;
}

// Structural validation only. Interpretation of language belongs to the agent.
export function validate(schema, value, path = '$') {
  if (schema.anyOf) {
    for (const alternative of schema.anyOf) { try { validate(alternative, value, path); return; } catch { /* Try another structural type. */ } }
    throw new ServiceError(`${path}: no matching schema`);
  }
  if (schema.enum && !schema.enum.includes(value)) throw new ServiceError(`${path}: invalid enum`);
  if (schema.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ServiceError(`${path}: expected object`);
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) throw new ServiceError(`${path}.${key}: required`);
    for (const [key, item] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, key)) throw new ServiceError(`${path}.${key}: unknown field`);
      validate(schema.properties[key], item, `${path}.${key}`);
    }
  } else if (schema.type === 'array') {
    if (!Array.isArray(value) || value.length > (schema.maxItems ?? Infinity)) throw new ServiceError(`${path}: invalid array`);
    value.forEach((item, i) => validate(schema.items, item, `${path}[${i}]`));
  } else {
    if (typeof value !== schema.type || (schema.type === 'number' && !Number.isFinite(value))) throw new ServiceError(`${path}: expected ${schema.type}`);
    if (schema.type === 'number' && (value < (schema.minimum ?? -Infinity) || value > (schema.maximum ?? Infinity))) throw new ServiceError(`${path}: out of range`);
    if (schema.type === 'string' && (value.length < (schema.minLength ?? 0) || value.length > (schema.maxLength ?? Infinity))) throw new ServiceError(`${path}: invalid length`);
    if (schema.format === 'date-time' && (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u.test(value) || !Number.isFinite(Date.parse(value)))) throw new ServiceError(`${path}: expected ISO 8601 timestamp with timezone`);
  }
}

export function durableStore(path, initial) {
  let state;
  let tail = Promise.resolve();
  const load = async () => {
    if (!state) {
      try { state = JSON.parse(await readFile(path, 'utf8')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; state = structuredClone(initial); }
    }
    return state;
  };
  return {
    read: async () => { await tail; return structuredClone(await load()); },
    transact(operation) {
      const next = tail.then(async () => {
        const draft = structuredClone(await load());
        const result = await operation(draft);
        const serialized = JSON.stringify(draft);
        if (serialized === JSON.stringify(state)) return result;
        await mkdir(dirname(path), { recursive: true });
        await writeFile(`${path}.tmp`, serialized, { mode: 0o600 });
        await rename(`${path}.tmp`, path);
        state = draft;
        return result;
      });
      tail = next.catch(() => {});
      return next;
    },
  };
}

export function executeOnce(state, request, operation) {
  const fingerprint = createHash('sha256').update(JSON.stringify([request.tool, request.arguments])).digest('hex');
  const receipt = Object.hasOwn(state.receipts, request.requestId) ? state.receipts[request.requestId] : undefined;
  if (receipt) {
    if (receipt.fingerprint !== fingerprint) throw new ServiceError('requestId reused with different arguments', 409);
    return receipt.result;
  }
  const result = operation();
  Object.defineProperty(state.receipts, request.requestId, { value: { fingerprint, result: structuredClone(result) }, enumerable: true, writable: true, configurable: true });
  // Receipts are deliberately persistent: replaying an old call cannot repeat a mutation.
  return result;
}

export const requestSchema = object({ requestId: { ...text, maxLength: 200 }, tool: text, arguments: { type: 'object', properties: {} } });

export async function serve({ port, host = '127.0.0.1', token, dispatch, tools, admin }) {
  if (!token || token.length < 24) throw new Error('ARI_SERVICE_TOKEN must contain at least 24 characters');
  const server = createServer(async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
    try {
      // No browser-origin requests; desktop uses its native HTTP bridge.
      if (req.headers.origin) throw new ServiceError('Browser origin not permitted', 403);
      const supplied = Buffer.from(req.headers.authorization ?? '');
      const expected = Buffer.from(`Bearer ${token}`);
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new ServiceError('Unauthorized', 401);
      if (req.method === 'GET' && req.url === '/health') return send(200, { ready: true });
      const catalog = async () => typeof tools === 'function' ? tools() : tools;
      if (req.method === 'GET' && req.url === '/tools') return send(200, await catalog());
      if (req.method === 'GET' && req.url === '/snapshot' && admin) return send(200, await admin('snapshot'));
      if (req.method !== 'POST' || !['/execute', '/restore', '/import', '/validate'].includes(req.url)) throw new ServiceError('Not found', 404);
      let body = '';
      for await (const chunk of req) { body += chunk; if (Buffer.byteLength(body) > 2_000_000) throw new ServiceError('Payload too large', 413); }
      const request = JSON.parse(body);
      if (req.url !== '/execute') {
        if (!admin) throw new ServiceError('Not found', 404);
        return send(200, await admin(req.url.slice(1), request));
      }
      if (!request || typeof request.requestId !== 'string' || !request.requestId || request.requestId.length > 200 || typeof request.tool !== 'string') throw new ServiceError('Invalid envelope');
      const definition = (await catalog()).find(tool => tool.name === request.tool);
      if (!definition) throw new ServiceError('Unknown tool', 404);
      request.arguments = normalizeArguments(definition.inputSchema, request.arguments);
      validate(definition.inputSchema, request.arguments);
      send(200, { result: await dispatch(request) });
    } catch (error) { send(error.status ?? 500, { error: error.status ? error.message : 'Service request failed' }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return server;
}
