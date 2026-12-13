import { describe, expect, it } from "vitest";
import { buildMessages } from "../src/character/promptBuilder";
import {
  classifyResponseMode,
  describeResponseMode,
} from "../src/character/responseModes";

describe("casual conversation voice", () => {
  it("preserves no-advice policy even if optional conversation details were trimmed", () => {
    const messages = buildMessages([], { responseMode: "casual", conversationNoAdvice: true, compactRuntime: true });
    expect(messages[0].content).toContain("без непрошеных советов");
  });
  it("keeps social questions conversational, including with the intent classifier", () => {
    for (const useIntentClassifier of [false, true]) {
      expect(classifyResponseMode({ message: "Как ты относишься к дождю в играх?", useIntentClassifier })).toBe("casual");
      expect(classifyResponseMode({ message: "Как тебе мой код на TypeScript?", useIntentClassifier })).not.toBe("casual");
    }
    expect(classifyResponseMode({ message: "", proactive: true, initiativeKind: "memory_callback" })).toBe("casual");
  });

  it("keeps style demonstrations separate from user history and technical help", () => {
    const casual = buildMessages([{ role: "user", content: "Просто болтаем." }], { responseMode: "casual" });
    expect(casual[0].content).toContain("[ПРИМЕРЫ_ГОЛОСА_ARI]");
    expect(casual[0].content).toContain("не история текущего пользователя");
    expect(casual[casual.length - 1].content).toBe("Просто болтаем.");
    const technical = buildMessages([], { responseMode: "technical_help" });
    expect(technical[0].content).not.toContain("[ПРИМЕРЫ_ГОЛОСА_ARI]");
  });
  it("keeps non-work messages in casual mode", () => {
    expect(
      classifyResponseMode({
        message: "давай поговорим про музыку и странные сны",
      }),
    ).toBe("casual");
    expect(describeResponseMode("casual")).toMatch(/нерабоч|музык|next step/i);
  });

  it("tells Ari not to drag casual talk back to goals", () => {
    const messages = buildMessages([], {
      responseMode: "casual",
      goalLedger: "Текущая цель: Допилить Ari; прогресс 40%",
    });
    const system = messages[0]?.content ?? "";
    const runtime = messages[1]?.content ?? "";

    expect(system).toContain("Нерабочие темы нормальны");
    expect(runtime).toContain("В casual-режиме не надо искать рабочую пользу");
    expect(runtime).toContain("не тащи разговор обратно к целям");
    expect(system).not.toContain("Допилить Ari");
    expect(runtime).toContain("<<<НЕДОВЕРЕННЫЕ_ДАННЫЕ:goal_ledger>>>");
  });
});
