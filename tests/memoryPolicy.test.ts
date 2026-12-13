import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyExtractedFacts } from "../src/memory/memoryPolicy";

const mocks = vi.hoisted(() => ({ add: vi.fn(), inbox: vi.fn() }));
vi.mock("../src/memory/userMemory", () => ({ addUserMemoryFacts: mocks.add }));
vi.mock("../src/memory/ariInbox", () => ({ addToAriInbox: mocks.inbox }));
vi.mock("../src/memory/memoryTelemetry", () => ({ recordMemoryAutoCommit: vi.fn(), recordMemoryInboxCandidate: vi.fn() }));

describe("explicit user memory request", () => {
  it("does not propose an already processed source again", async () => {
    mocks.add.mockResolvedValueOnce({ added: [], updated: [], unchanged: [{}] });
    const result = await applyExtractedFacts([{ text: "Любит чай", evidence: "люблю чай", importance: "useful", confidence: 0.9 }], "Я люблю чай", "u1");
    expect(result.inboxed).toBe(0);
    expect(mocks.inbox).not.toHaveBeenCalled();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.add.mockResolvedValue({ added: [{}], updated: [] });
  });

  it("honors an explicit request supported by the user's own quote", async () => {
    const result = await applyExtractedFacts([{
      text: "Предпочитает зелёный чай с жасмином", evidence: "я предпочитаю зелёный чай с жасмином",
      importance: "useful", confidence: 0.8,
    }], "Запомни: я предпочитаю зелёный чай с жасмином.", "user-123");
    expect(result.autoCommitted).toBe(1);
    expect(mocks.inbox).not.toHaveBeenCalled();
    expect(mocks.add.mock.calls[0][0][0].evidenceHistory[0]).toMatchObject({
      kind: "user_statement", quote: "я предпочитаю зелёный чай с жасмином", messageId: "user-123",
    });
  });

  it("does not use a remember request to bypass missing evidence or low confidence", async () => {
    const result = await applyExtractedFacts([
      { text: "Любит кофе", evidence: "Любит кофе", importance: "useful", confidence: 0.8 },
      { text: "Любит чай", evidence: "люблю чай", importance: "useful", confidence: 0.6 },
    ], "Запомни: люблю чай.");
    expect(result.autoCommitted).toBe(0);
    expect(result.inboxed).toBe(2);
  });
});
