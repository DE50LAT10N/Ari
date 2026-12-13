import type { ChatMessage } from "../types/chat";
import { redactSecrets } from "../platform/secretRedaction";

export type DialogueReview = {
  id: string; source: "user_review"; sourceKey: string; createdAt: number; feedback: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  privacyReviewed: boolean;
  scores?: { naturalness?: number; memoryAccuracy?: number; questionFit?: number; unwantedAdvice: boolean; repeatedTopic: boolean; note: string };
};
const KEY = "desktop-character.dialogue-reviews.v1";
// New opt-in key: earlier versions enabled collection implicitly. Synthetic
// evaluation is now the default, including on existing installations.
const ENABLED_KEY = "desktop-character.dialogue-review-collection.v2";
export const DIALOGUE_REVIEWS_CHANGED = "ari-dialogue-reviews-changed";
export function isDialogueCollectionEnabled(): boolean { try { return localStorage.getItem(ENABLED_KEY) === "on"; } catch { return false; } }
export function setDialogueCollectionEnabled(enabled: boolean): void {
  localStorage.setItem(ENABLED_KEY, enabled ? "on" : "off");
  window.dispatchEvent(new Event(DIALOGUE_REVIEWS_CHANGED));
}

export function anonymizeDialogueText(text: string, userName = ""): string {
  let value = redactSecrets(text)
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gu, "[EMAIL]")
    .replace(/(?<!\d)(?:\+?\d[\d ()-]{8,}\d)(?!\d)/gu, "[PHONE]")
    .replace(/(?:[A-Z]:\\|\/(?:home|Users)\/)[^\s"«»]+/giu, "[PATH]");
  if (userName.trim()) value = value.replace(new RegExp(userName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu"), "[USER]");
  return value.slice(0, 2400);
}

export function loadDialogueReviews(): DialogueReview[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter(entry => entry?.source === "user_review" && typeof entry.id === "string" &&
      typeof entry.sourceKey === "string" && Array.isArray(entry.messages) && entry.messages.every((message: { role?: string; content?: string }) =>
        message && ["user", "assistant"].includes(message.role ?? "") && typeof message.content === "string")).slice(-64) : [];
  } catch { return []; }
}

function save(entries: DialogueReview[]): void {
  localStorage.setItem(KEY, JSON.stringify(entries.slice(-64)));
  window.dispatchEvent(new Event(DIALOGUE_REVIEWS_CHANGED));
}

export function recordRatedConversation(history: readonly ChatMessage[], index: number, feedback?: string, userName = ""): boolean {
  const message = history[index];
  if (!message || message.role !== "assistant") return false;
  const hash = [...message.content].reduce((value, char) => Math.imul(value, 31) + char.charCodeAt(0) | 0, 17);
  const key = message.messageId ?? `${index}:${hash}`;
  const entries = loadDialogueReviews();
  if (!feedback) { try { save(entries.filter(entry => entry.sourceKey !== key)); return true; } catch { return false; } }
  if (!isDialogueCollectionEnabled()) return false;
  const turns = history.slice(0, index + 1).filter(turn => turn.role === "user" || turn.role === "assistant").slice(-6)
    .map(turn => ({ role: turn.role as "user" | "assistant", content: anonymizeDialogueText(turn.content, userName) }));
  if (!turns.some(turn => turn.role === "user")) return false;
  const existing = entries.find(entry => entry.sourceKey === key);
  const sameText = existing && JSON.stringify(existing.messages) === JSON.stringify(turns);
  const next: DialogueReview = { id: existing?.id ?? crypto.randomUUID(), source: "user_review", sourceKey: key,
    createdAt: existing?.createdAt ?? Date.now(), feedback, messages: turns,
    privacyReviewed: sameText ? existing.privacyReviewed : false, scores: sameText ? existing.scores : undefined };
  try { save([...entries.filter(entry => entry.sourceKey !== key), next]); return true; } catch { return false; }
}

export function updateDialogueReview(value: DialogueReview): void {
  const messages = value.messages.map(message => ({ ...message, content: anonymizeDialogueText(message.content) })).filter(message => message.content.trim());
  if (!messages.some(message => message.role === "user") || messages[messages.length - 1]?.role !== "assistant") throw new Error("Примеру нужны реплика пользователя и ответ Ари");
  save(loadDialogueReviews().map(entry => entry.id === value.id ? { ...value, messages,
    scores: value.scores ? { ...value.scores, note: anonymizeDialogueText(value.scores.note) } : undefined } : entry));
}
export function deleteDialogueReview(id: string): void { save(loadDialogueReviews().filter(entry => entry.id !== id)); }
export function restoreDialogueReviews(value: unknown): void {
  const entries = Array.isArray(value) ? value.filter(entry => entry?.source === "user_review" && typeof entry.id === "string" && typeof entry.sourceKey === "string" &&
    Array.isArray(entry.messages) && entry.messages.every((message: { role?: string; content?: string }) => message && ["user", "assistant"].includes(message.role ?? "") && typeof message.content === "string")) : [];
  save(entries.map(entry => ({ ...entry, messages: entry.messages.map((message: { role: "user" | "assistant"; content: string }) => ({ ...message, content: anonymizeDialogueText(message.content) })) })));
}
export function clearDialogueReviews(): void {
  localStorage.removeItem(KEY); localStorage.removeItem(ENABLED_KEY);
  window.dispatchEvent(new Event(DIALOGUE_REVIEWS_CHANGED));
}
export function exportDialogueReviews(): string {
  return JSON.stringify({ schemaVersion: 1, source: "user_review", anonymization: "automatic redaction plus manual privacy review; not guaranteed automatic anonymization",
    scenes: loadDialogueReviews().filter(entry => entry.privacyReviewed === true).map(({ sourceKey: _key, ...entry }) => entry) }, null, 2);
}

export function summarizeDialogueReviews(entries = loadDialogueReviews()) {
  const mean = (key: "naturalness" | "memoryAccuracy" | "questionFit") => {
    const values = entries.map(entry => entry.scores?.[key]).filter((value): value is number => typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 5);
    return { count: values.length, mean: values.length ? values.reduce((a, b) => a + b, 0) / values.length : null };
  };
  return { total: entries.length, privacyReviewed: entries.filter(entry => entry.privacyReviewed === true).length,
    naturalness: mean("naturalness"), memoryAccuracy: mean("memoryAccuracy"), questionFit: mean("questionFit"),
    unwantedAdvice: entries.filter(entry => entry.scores?.unwantedAdvice === true).length,
    repeatedTopic: entries.filter(entry => entry.scores?.repeatedTopic === true).length };
}

export function dialogueQualityMarkers(user: string, reply: string) {
  const noAdvice = /(?:без советов|советы.*не нужны|не надо советов)/iu.test(user);
  return {
    questions: (reply.match(/[?？]/gu) ?? []).length,
    possibleUnwantedAdvice: noAdvice && /(?:попробуй|рекомендую|тебе стоит|тебе нужно|следует сделать)/iu.test(reply),
    serviceOpening: /^(?:конечно|безусловно|чем могу помочь|вот несколько советов)/iu.test(reply.trim()),
    metaphorLead: /(?:это как|как будто)/iu.test(reply),
  };
}
