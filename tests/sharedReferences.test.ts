import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadSharedReferences, recordSharedReferenceExchange, selectSharedReferences } from "../src/memory/sharedReferences";
import { describeCompanionCanon } from "../src/character/companionCanon";

describe("companion canon and shared references", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
  });
  it("does not turn Ari's invention into a shared memory", () => {
    recordSharedReferenceExchange([{ role: "user", content: "У меня старый плеер" }], "Назовём его музыкальной картошкой", 100);
    expect(loadSharedReferences()).toEqual([]);
  });
  it("keeps user-authored names, cools off unsolicited callbacks and answers direct recalls", () => {
    recordSharedReferenceExchange([{ role: "user", content: "Плеер выключался от холода" }, { role: "user", content: "Назовём его музыкальной картошкой", messageId: "u1" }], "Музыкальная картошка", 100);
    expect(loadSharedReferences()).toHaveLength(1);
    expect(loadSharedReferences()[0].messageId).toBe("u1");
    expect(selectSharedReferences("старый плеер", 200)).toEqual([]);
    expect(selectSharedReferences("Помнишь как назвали плеер?", 200)).toHaveLength(1);
    expect(selectSharedReferences("старый плеер", 100 + 6 * 60 * 60 * 1000)).toHaveLength(1);
    recordSharedReferenceExchange([{ role: "assistant", content: "Музыкальная картошка" }, { role: "user", content: "Не повторяй нашу шутку" }], "Хорошо", 300);
    expect(selectSharedReferences("старый плеер", 100 + 12 * 60 * 60 * 1000)).toEqual([]);
    expect(selectSharedReferences("Помнишь как назвали плеер?", 400)).toHaveLength(1);
  });
  it("keeps authored tastes stable and avoids irrelevant biography prompts", () => {
    expect(describeCompanionCanon("Игры мне нравятся за достижения")).toContain("исследование");
    expect(describeCompanionCanon("Игры мне нравятся за атмосферу")).toContain("исследование");
    expect(describeCompanionCanon("Как исправить функцию sort?")).toBe("");
  });
});
