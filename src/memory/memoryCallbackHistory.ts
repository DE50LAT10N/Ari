import { normalizeComparableText } from "../platform/textNormalize";

const KEY = "desktop-character.memory-callback-history.v1";
const COOLDOWN_MS = 24 * 60 * 60 * 1000;

function key(text: string): string {
  return normalizeComparableText(text.slice(0, 120));
}

function load(now: number): Array<{ key: string; at: number }> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter(entry =>
      entry && typeof entry.key === "string" && Number.isFinite(entry.at) &&
      entry.at <= now && now - entry.at < COOLDOWN_MS,
    ).slice(-32) : [];
  } catch {
    return [];
  }
}

export function wasMemoryCallbackSent(text: string, now = Date.now()): boolean {
  return load(now).some(entry => entry.key === key(text));
}

export function recordMemoryCallbackSent(text: string, now = Date.now()): void {
  const normalized = key(text);
  if (!normalized) return;
  try {
    const entries = load(now).filter(entry => entry.key !== normalized);
    localStorage.setItem(KEY, JSON.stringify([...entries, { key: normalized, at: now }].slice(-32)));
  } catch {
    // Storage unavailability must not fail a delivered reply.
  }
}
