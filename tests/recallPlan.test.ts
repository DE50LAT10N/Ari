import { describe, expect, it } from "vitest";
import { buildRecallPlan, selectRecallContext } from "../src/memory/recallPlan";
import type { UserMemoryFact } from "../src/memory/userMemory";

const fact = (id: string, text: string): UserMemoryFact => ({ id, text, importance: "useful", confidence: 0.9, createdAt: 1, updatedAt: 1, lastSeenAt: 1, source: "manual" });
describe("purpose-based memory selection", () => {
  it("does not retrieve for acknowledgments or drag tasks into personal conversation", () => {
    const plan = buildRecallPlan({ message: "спасибо", history: [] });
    expect(plan.purpose).toBe("none");
    expect(selectRecallContext(plan, { facts: [fact("1", "Любит чай")], episodes: [], summaries: [], openLoops: [] }).facts).toEqual([]);
    expect(buildRecallPlan({ message: "Как тебе музыка вечером?", history: [] }).includeTasks).toBe(false);
  });

  it("expands a short continuation only with the current scoped history", () => {
    const plan = buildRecallPlan({ message: "А с этим?", history: [{ role: "user", content: "Обсуждаем жасминовый чай" }, { role: "user", content: "А с этим?" }] });
    expect(plan.purpose).toBe("continuation");
    expect(plan.query).toContain("жасминовый чай");
  });

  it("selects diverse facts and prefers an unmentioned preference for implicit recall", () => {
    const facts = [fact("a", "Любит музыку рок"), fact("b", "Любит музыку рок"), fact("c", "Любит музыку джаз")];
    const plan = buildRecallPlan({ message: "Поговорим про музыку", history: [] });
    const selected = selectRecallContext(plan, { facts, episodes: [], summaries: [], openLoops: [] }, ["Любит музыку рок"]);
    expect(selected.facts[0].id).toBe("c");
    expect(selected.facts).toHaveLength(2);
    const initiative = buildRecallPlan({ message: "Музыка", history: [], proactive: true, anchor: "Музыка" });
    expect(selectRecallContext(initiative, { facts: [facts[0]], episodes: [], summaries: [], openLoops: [] }, ["Любит музыку рок"]).facts).toEqual([]);
  });

  it("does not hide the answer to an explicit recall just because it was mentioned", () => {
    const plan = buildRecallPlan({ message: "Помнишь какой чай я люблю?", history: [] });
    expect(plan.purpose).toBe("answer");
    const selected = selectRecallContext(plan, { facts: [fact("tea", "Любит жасминовый чай")], episodes: [], summaries: [], openLoops: [] }, ["Любит жасминовый чай"]);
    expect(selected.facts[0].id).toBe("tea");
  });
});
