export type MemoryEvidence = {
  kind: "user_statement" | "manual_confirmation";
  quote: string;
  observedAt: number;
  messageId?: string;
};

/** Bounded provenance, independent of retrieval/last-used timestamps. */
export function mergeMemoryEvidence(...groups: Array<readonly MemoryEvidence[] | undefined>): MemoryEvidence[] {
  const entries = new Map<string, MemoryEvidence>();
  for (const entry of groups.flatMap(group => group ?? [])) {
    if (!entry || !["user_statement", "manual_confirmation"].includes(entry.kind) ||
      typeof entry.quote !== "string" || !entry.quote.trim() || !Number.isFinite(entry.observedAt) || entry.observedAt < 0) continue;
    const value = { ...entry, quote: entry.quote.trim().slice(0, 1000),
      messageId: typeof entry.messageId === "string" ? entry.messageId.slice(0, 200) : undefined };
    const identity = JSON.stringify([value.kind, value.quote, value.messageId, value.messageId ? undefined : value.observedAt]);
    if (!entries.has(identity)) entries.set(identity, value);
  }
  return [...entries.values()].sort((a, b) => a.observedAt - b.observedAt).slice(-8);
}
