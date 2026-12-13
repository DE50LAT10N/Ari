import { fetch } from '@tauri-apps/plugin-http';

export type ToolDefinition = { name: string; description: string; inputSchema: Record<string, unknown> };
export type ToolCall = { requestId: string; tool: string; arguments: Record<string, unknown> };
export type Connection = { url: string; token: string };
const key = 'desktop-character.agent-connection.v1';
export function loadAgentConnection(): Connection {
  const env = (import.meta as ImportMeta & { env?: Record<string, string> }).env ?? {};
  try { const saved = JSON.parse(localStorage.getItem(key) ?? 'null'); if (saved?.url && saved?.token) return saved; } catch { /* Show setup instead. */ }
  return { url: env.VITE_ARI_SERVICE_URL ?? 'http://127.0.0.1:4321', token: env.DEV ? env.VITE_ARI_SERVICE_TOKEN ?? '' : '' };
}
export function saveAgentConnection(connection: Connection) {
  const url = new URL(connection.url);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Нужен адрес HTTP(S) сервиса');
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error('Для удалённого сервиса нужен HTTPS');
  if (connection.token.length < 24) throw new Error('Ключ сервиса слишком короткий');
  localStorage.setItem(key, JSON.stringify({ ...connection, url: url.origin }));
}
export function createServiceClient(connection = loadAgentConnection()) {
  const request = async <T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> => {
    if (!connection.token) throw new Error('Подключи сервисы в настройках чата');
    const response = await fetch(`${connection.url}${path}`, { method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Сервис недоступен (${response.status})`);
    return result as T;
  };
  return {
    snapshot: (signal?: AbortSignal) => request<Record<string, unknown>>('/snapshot', undefined, signal),
    restore: (snapshot: unknown, signal?: AbortSignal) => request('/restore', snapshot, signal),
    importLegacy: (snapshot: unknown, signal?: AbortSignal) => request('/import', snapshot, signal),
    catalog: (signal?: AbortSignal) => request<ToolDefinition[]>('/tools', undefined, signal),
    async execute(call: ToolCall, signal?: AbortSignal) {
      const result = (await request<{ result: unknown }>('/execute', call, signal)).result;
      if (typeof window !== 'undefined' && call.tool.startsWith('productivity.')) {
        const value = result as { timer?: unknown };
        const timer = call.tool === 'productivity.focus' ? result : value?.timer;
        if (timer !== undefined) window.dispatchEvent(new CustomEvent('ari-agent-timer', { detail: timer }));
      }
      return result;
    },
  };
}
export type ServiceClient = ReturnType<typeof createServiceClient>;
