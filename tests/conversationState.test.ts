import { describe, expect, it } from "vitest";
import { deriveConversationState, suppressConversationAdvice } from "../src/chat/conversationState";
import type { ChatMessage } from "../src/types/chat";

const users = (...texts: string[]): ChatMessage[] => texts.map(content => ({ role: "user", content }));

describe("conversation state replay", () => {
  it("does not treat quoted phrases or code as current user intentions", () => {
    const state = deriveConversationState(users('Как реализовать распознавание фразы «без советов»? В тесте есть строка "сменим тему".'));
    expect(state.noAdvice).toBe(false);
    expect(state.releasedTask).toBe(false);
  });
  it("releases an old task on an explicit topic change", () => {
    const state = deriveConversationState(users("Помоги исправить код функции", "Теперь забудем про работу. На кухне квадратный помидор.", "Вот это да"));
    expect(state.releasedTask).toBe(true);
    expect(state.topicStart).toBe(1);
    expect(state.topicAnchor).toContain("помидор");
    expect(state.mode).toBe("casual");
  });

  it("keeps no-advice across turns but honors a later explicit help request", () => {
    const history = users("Устал. Советы сейчас не нужны", "Просто сижу у окна.");
    expect(deriveConversationState(history).noAdvice).toBe(true);
    expect(suppressConversationAdvice(history, { proactive: true, proactiveReplyTone: "advice" })).toBe(true);
    expect(suppressConversationAdvice(history, { proactive: true, initiativeKind: "memory_callback", proactiveReplyTone: "smalltalk" })).toBe(false);
    expect(suppressConversationAdvice(history, { proactive: false })).toBe(false);
    expect(deriveConversationState([...history, ...users("Теперь помоги исправить ошибку")]).noAdvice).toBe(false);
  });

  it("does not infer intentions from Ari and rebuilds identically after reload", () => {
    const history: ChatMessage[] = [...users("Хочу просто немного компании, без советов"), { role: "assistant", content: "Теперь давай займёмся кодом" }];
    expect(deriveConversationState(JSON.parse(JSON.stringify(history)))).toEqual(deriveConversationState(history));
    expect(deriveConversationState(history).noAdvice).toBe(true);
  });
});
