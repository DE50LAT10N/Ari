import type { ChatMessage } from "../types/chat";
import { queryWordSet, overlapScore } from "./memoryScoring";
import { redactSecrets } from "../platform/secretRedaction";

export type SharedReference = {
  id: string; label: string; sourceQuote: string; topic: string; messageId?: string;
  createdAt: number; lastMentionedAt?: number; mentionCount: number;
  muted?: boolean;
};
const KEY = "desktop-character.shared-references.v1";
const MAX = 24;
export const SHARED_REFERENCES_CHANGED = "ari-shared-references-changed";
function notify(): void { if (typeof window !== "undefined") window.dispatchEvent(new Event(SHARED_REFERENCES_CHANGED)); }

export function restoreSharedReferences(value: unknown): void {
  const entries = Array.isArray(value) ? value.filter(entry => entry && typeof entry.id === "string" && typeof entry.label === "string" &&
    typeof entry.sourceQuote === "string" && typeof entry.topic === "string" && Number.isFinite(entry.createdAt)).slice(-MAX) : [];
  localStorage.setItem(KEY, JSON.stringify(entries));
  notify();
}
export function clearSharedReferences(): void { localStorage.removeItem(KEY); notify(); }
export function forgetSharedReference(id: string): void {
  localStorage.setItem(KEY, JSON.stringify(loadSharedReferences().filter(entry => entry.id !== id)));
  notify();
}
export function setSharedReferenceMuted(id: string, muted: boolean): void {
  localStorage.setItem(KEY, JSON.stringify(loadSharedReferences().map(entry => entry.id === id ? { ...entry, muted } : entry)));
  notify();
}

export function loadSharedReferences(): SharedReference[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter(entry => entry && typeof entry.label === "string" &&
      typeof entry.sourceQuote === "string" && typeof entry.topic === "string" && Number.isFinite(entry.createdAt) &&
      typeof entry.id === "string").slice(-MAX) : [];
  } catch { return []; }
}

function matchesLabel(text: string, label: string): boolean {
  const words = queryWordSet(label);
  return words.size > 0 && overlapScore(text, words) >= Math.max(1, words.size * 0.7);
}

export function recordSharedReferenceExchange(history: readonly ChatMessage[], reply: string, now = Date.now()): void {
  const userTurns = history.filter(message => message.role === "user");
  const current = userTurns[userTurns.length - 1];
  if (!current) return;
  const entries = loadSharedReferences();
  const before = JSON.stringify(entries);
  const lastAssistant = [...history].reverse().find(message => message.role === "assistant")?.content ?? "";
  const stop = /(?:не вспоминай|не повторяй|не надо.*вспоминать)/iu.test(current.content);
  const resume = /(?:можешь.*вспоминать|верн[её]м.*шутк)/iu.test(current.content);
  if (stop || resume) for (const entry of entries) {
    if (matchesLabel(current.content, entry.label) || matchesLabel(lastAssistant, entry.label) || (entries.length === 1 && /(?:шутк|прозвищ)/iu.test(current.content))) entry.muted = stop;
  }
  const named = current.content.match(/^(?:ну[, ]+|давай\s+)?(?:назов[её]м|будем называть)\s+(?:это|его|её|ее)\s+[«"]?([^\n.!?«»"]{4,80})/iu);
  if (named && userTurns.length >= 2) {
    const label = redactSecrets(named[1].trim());
    if (!label.includes("[REDACTED]") && !entries.some(entry => matchesLabel(label, entry.label))) {
      entries.push({ id: crypto.randomUUID(), label, sourceQuote: redactSecrets(current.content).slice(0, 400),
        topic: redactSecrets(userTurns[userTurns.length - 2].content).slice(0, 240), messageId: current.messageId,
        createdAt: now, mentionCount: 0 });
    }
  }
  for (const entry of entries) {
    if (matchesLabel(reply, entry.label)) { entry.lastMentionedAt = now; entry.mentionCount = (entry.mentionCount ?? 0) + 1; }
  }
  const after = JSON.stringify(entries.slice(-MAX));
  if (before !== after) try { localStorage.setItem(KEY, after); notify(); } catch { /* A delivered reply must survive storage exhaustion. */ }
}

export function selectSharedReferences(query: string, now = Date.now()): SharedReference[] {
  const explicit = /(?:помнишь|как мы назвали|наша шутка|наш[еу] прозвищ)/iu.test(query);
  return loadSharedReferences().map(entry => ({ entry, score: overlapScore(`${entry.label} ${entry.topic}`, queryWordSet(query)) }))
    .filter(({ entry, score }) => score > 0 && (explicit || (!entry.muted && (!entry.lastMentionedAt || now - entry.lastMentionedAt >= 6 * 60 * 60 * 1000))))
    .sort((a, b) => b.score - a.score || (a.entry.lastMentionedAt ?? 0) - (b.entry.lastMentionedAt ?? 0)).slice(0, explicit ? 2 : 1).map(({ entry }) => entry);
}

export function describeSharedReferences(query: string): string {
  const entries = selectSharedReferences(query);
  return entries.map(entry => `Общее название: ${entry.label}. Пользователь сказал: «${entry.sourceQuote}». Контекст: ${entry.topic}`).join("\n");
}
