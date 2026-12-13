import { describe, expect, it } from "vitest";
import { mergeMemoryEvidence } from "../src/memory/memoryEvidence";

describe("memory provenance", () => {
  it("keeps original quotes alongside later manual confirmations", () => {
    const quote = { kind: "user_statement" as const, quote: "Я люблю чай", observedAt: 10, messageId: "u1" };
    const confirm = { kind: "manual_confirmation" as const, quote: "Предпочитает чай", observedAt: 20 };
    expect(mergeMemoryEvidence([quote], [quote, confirm])).toEqual([quote, confirm]);
    expect(mergeMemoryEvidence([quote], [{ ...quote, observedAt: 30 }])).toEqual([quote]);
    expect(mergeMemoryEvidence(undefined)).toEqual([]);
  });

  it("bounds source history while preserving the newest confirmations", () => {
    const evidence = Array.from({ length: 20 }, (_, observedAt) => ({ kind: "user_statement" as const, quote: String(observedAt), observedAt }));
    expect(mergeMemoryEvidence(evidence).map(entry => entry.observedAt)).toEqual([12, 13, 14, 15, 16, 17, 18, 19]);
  });
});
