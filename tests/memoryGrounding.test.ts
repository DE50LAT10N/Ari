import { describe, expect, it, vi } from "vitest";
import { postprocessConversationMemory } from "../src/memory/conversationPostprocess";
import { shouldPostprocessConversationMemory } from "../src/memory/conversationMemory";
import type { AppSettings } from "../src/settings/appSettings";
import type { OpenLoop } from "../src/memory/episodicMemory";

const { complete } = vi.hoisted(() => ({ complete: vi.fn() }));
vi.mock("../src/llm/llmClient", () => ({ completeLlmJson: complete }));

describe("memory evidence boundary", () => {
  it("only resolves known loops with user evidence, not Ari's declaration", async () => {
    complete.mockResolvedValue({ resolvedLoopIds: [
      "old", { id: "old", evidence: "Ари всё сделала" },
      { id: "unknown", evidence: "Отменяю этот план" },
      { id: "cancelled", evidence: "Отменяю этот план" },
    ] });
    const result = await postprocessConversationMemory(
      "Отменяю этот план", "Ари всё сделала", [{ id: "old" }, { id: "cancelled" }] as OpenLoop[], {} as AppSettings,
    );
    expect(result.resolvedLoopIds).toEqual(["cancelled"]);
  });
  it("requires user evidence for episodes and intentions too", async () => {
    complete.mockResolvedValue({
      episode: { title: "Решение", text: "Начали проект", evidence: "мы начали проект" },
      openLoops: ["Обсудить проект", { text: "Обсудить музыку", evidence: "потом обсудим музыку" }],
    });
    const result = await postprocessConversationMemory(
      "Потом обсудим музыку", "Мы начали проект", [], {} as AppSettings,
    );
    expect(result.episode).toBeNull();
    expect(result.openLoops.map(loop => loop.text)).toEqual(["Обсудить музыку"]);
  });
  it("does not treat Ari's proposed outcome as a user-confirmed event", () => {
    expect(shouldPostprocessConversationMemory("Что послушать?", "Решили: ты любишь джаз.")).toBe(false);
    expect(shouldPostprocessConversationMemory("Получилось, мы выбрали альбом!", "Класс.")).toBe(true);
  });

  it("rejects facts supported only by Ari or missing source evidence", async () => {
    complete.mockResolvedValue({ facts: [
      { text: "Пользователь любит джаз", evidence: "ты любишь джаз", importance: "core", confidence: 1 },
      { text: "Пользователь играет на гитаре", importance: "important", confidence: 1 },
      { text: "Пользователь любит рок", evidence: "мне нравится рок", importance: "useful", confidence: 0.9 },
    ] });
    const result = await postprocessConversationMemory(
      "Запомни: мне нравится рок.", "А я думаю, ты любишь джаз.", [], {} as AppSettings,
    );
    expect(result.facts.map(fact => fact.text)).toEqual(["Пользователь любит рок"]);
    expect(result.facts[0].evidence).toBe("мне нравится рок");
  });
});
