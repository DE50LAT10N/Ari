import { beforeEach, describe, expect, it, vi } from "vitest";
import { anonymizeDialogueText, recordRatedConversation, loadDialogueReviews, updateDialogueReview, exportDialogueReviews, setDialogueCollectionEnabled, summarizeDialogueReviews } from "../src/evaluation/dialogueReviews";

describe("real reviewed dialogue collection", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
    vi.stubGlobal("window", { dispatchEvent: () => true });
  });
  it("redacts configured names, secrets and contacts before storing", () => {
    const text = anonymizeDialogueText("Иван, mail@example.com +7 (999) 123-45-67 token=secret-value C:\\Users\\Ivan\\notes.txt", "Иван");
    expect(text).not.toContain("Иван"); expect(text).not.toContain("mail@example.com"); expect(text).not.toContain("secret-value"); expect(text).not.toContain("notes.txt");
  });
  it("collects real ratings idempotently and exports only privacy-reviewed scenes", () => {
    setDialogueCollectionEnabled(true);
    const history = [{ role: "user" as const, content: "Хочу просто поговорить" }, { role: "assistant" as const, content: "Слушаю", messageId: "a1" }];
    recordRatedConversation(history, 1, "👍"); recordRatedConversation(history, 1, "😂");
    expect(loadDialogueReviews()).toHaveLength(1);
    expect(JSON.parse(exportDialogueReviews()).scenes).toEqual([]);
    updateDialogueReview({ ...loadDialogueReviews()[0], privacyReviewed: true });
    expect(JSON.parse(exportDialogueReviews()).scenes).toHaveLength(1);
    expect(summarizeDialogueReviews().naturalness.mean).toBeNull();
    updateDialogueReview({ ...loadDialogueReviews()[0], scores: { naturalness: 4, unwantedAdvice: true, repeatedTopic: false, note: "Слишком много советов" } });
    expect(summarizeDialogueReviews().naturalness).toEqual({ count: 1, mean: 4 });
    expect(summarizeDialogueReviews().unwantedAdvice).toBe(1);
    recordRatedConversation(history, 1);
    expect(loadDialogueReviews()).toEqual([]);
  });
  it("can pause collection", () => {
    setDialogueCollectionEnabled(false);
    expect(recordRatedConversation([{ role: "user", content: "Привет" }, { role: "assistant", content: "Привет" }], 1, "👍")).toBe(false);
    expect(loadDialogueReviews()).toEqual([]);
  });
  it("defaults to synthetic evaluation without inheriting legacy collection consent", () => {
    localStorage.setItem("desktop-character.dialogue-review-collection.v1", "on");
    expect(recordRatedConversation([{ role: "user", content: "Привет" }, { role: "assistant", content: "Привет" }], 1, "👍")).toBe(false);
    expect(loadDialogueReviews()).toEqual([]);
  });
});
