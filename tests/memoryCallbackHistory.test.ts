import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordMemoryCallbackSent, wasMemoryCallbackSent } from "../src/memory/memoryCallbackHistory";
import { pickMemorySnippet } from "../src/memory/memoryProactive";
import type { UserMemoryFact } from "../src/memory/userMemory";

describe("memory callback variety", () => {
  beforeEach(() => {
    const data = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
  });

  it("does not consume candidates until sent; rotates and permits silence", () => {
    const facts = ["Любит музыку рок", "Любит музыку джаз"].map((text, index) => ({
      id: String(index), text, createdAt: 1, updatedAt: 1, lastSeenAt: 1,
      source: "manual", importance: "useful", confidence: 1,
    } as UserMemoryFact));
    const first = pickMemorySnippet(facts, [], [], "музыку", 1000)!;
    expect(pickMemorySnippet(facts, [], [], "музыку", 1000)).toEqual(first);
    recordMemoryCallbackSent(first.text, 1000);
    const second = pickMemorySnippet(facts, [], [], "музыку", 1001)!;
    expect(second.text).not.toBe(first.text);
    recordMemoryCallbackSent(second.text, 1001);
    expect(pickMemorySnippet(facts, [], [], "музыку", 1002)).toBeNull();
    expect(pickMemorySnippet(facts, [], [], "музыку", 1000 + 86_400_000)).toEqual(first);
  });

  it("matches the truncated sent anchor and leaves unrelated topics available", () => {
    const text = "Рок музыка " + "интересная деталь ".repeat(20);
    recordMemoryCallbackSent(text.slice(0, 120), 1000);
    expect(wasMemoryCallbackSent(text, 1001)).toBe(true);
    expect(wasMemoryCallbackSent("Другая тема", 1001)).toBe(false);
  });
});
