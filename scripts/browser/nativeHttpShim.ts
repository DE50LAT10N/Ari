export function fetch(url: string, options?: RequestInit): Promise<Response> {
  return globalThis.fetch(`/native-http?url=${encodeURIComponent(url)}`, options);
}
