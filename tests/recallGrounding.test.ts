import { describe, expect, it, vi } from "vitest";
import { validateCharacterReply } from "../src/character/responseValidation";
import { runReplyRevisionPipeline } from "../src/app/replyRevisionPipeline";
import { defaultSettings } from "../src/settings/appSettings";

const context = { hasMemory: false, hasVision: false, hasRag: false, recallRequested: true, hasRecallEvidence: false };
describe("requested recall without a source", () => {
  it("rejects invented episodes and unjustified claims about everything the user ever said", () => {
    expect(validateCharacterReply("В тот раз мы смотрели сериал вместе.", context).issues).toContain("unsupported recall claim");
    expect(validateCharacterReply("Не помню. Ты никогда об этом не говорила.", context).issues).toContain("unsupported recall claim");
    expect(validateCharacterReply("Сейчас не хватает деталей. Напомни название?", context).issues).not.toContain("unsupported recall claim");
  });
  it("does not ban fictional continuation or a known memory", () => {
    expect(validateCharacterReply("Мы назвали его музыкальной картошкой.", { ...context, hasRecallEvidence: true }).issues).not.toContain("unsupported recall claim");
    expect(validateCharacterReply("Мы устроили концерт для цветов.", { ...context, recallRequested: false }).issues).not.toContain("unsupported recall claim");
  });
  it("keeps teasing about a situation and rejects demeaning address", () => {
    expect(validateCharacterReply("Ну ты и хамка!", { hasMemory: false, hasVision: false, hasRag: false }).issues).toContain("demeaning address");
    expect(validateCharacterReply("У этого кактуса завышенные требования к соседям.", context).issues).not.toContain("demeaning address");
    expect(validateCharacterReply("В реплике «ты идиот» есть оскорбление.", context).issues).not.toContain("demeaning address");
  });
  it("does not deliver a fabricated memory when model correction still fails", async () => {
    const result = await runReplyRevisionPipeline({ reply: "В тот раз мы смотрели сериал вместе.", fittedHistory: [{ role: "user", content: "Помнишь нашу шутку?" }],
      runtimeContext: { recallRequested: true }, processReplyOptions: { responseMode: "casual", validationContext: context },
      settings: defaultSettings, ollamaOnline: true, activeWindow: null, responseMode: "casual", proactive: false,
      runStream: vi.fn().mockResolvedValue("Мы тогда смотрели кино."), clearVisibleStreamDraft: vi.fn(), logError: vi.fn(), ariLog: vi.fn() });
    expect(result.processed.content).toContain("Напомни");
    expect(result.processed.content).not.toContain("смотрели");
  });
});
