import { describe, expect, it } from "vitest";
import { parseEmotionFromContent, stripEmotionMarkup } from "../src/character/emotionTags";
import { processModelReply } from "../src/character/replyPipeline";

describe("emotion parsing after reasoning markup", () => {
  it("recovers missing presentation metadata without rejecting coherent prose", () => {
    const options = { responseMode: "casual" as const,
      validationContext: { hasVision: false, hasMemory: false, hasRag: false } };
    const reply = processModelReply("У него явно завышенные требования к соседям.", options);
    expect(reply.content).toBe("У него явно завышенные требования к соседям.");
    expect(reply.validation.valid).toBe(true);
    expect(reply.emotion).toBeTruthy();
    expect(processModelReply("", options).validation.issues).toContain("empty reply");
    expect(processModelReply("Я вижу твой экран.", options).validation.issues).toContain("vision claim without observation");
  });
  it("maps observed provider synonyms to existing sprites and removes their markup", () => {
    expect(parseEmotionFromContent("</think>\n<nostalgic>\nСтарый плеер.")).toBe("pensive");
    expect(stripEmotionMarkup("</think>\n<nostalgic>\nСтарый плеер.")).toBe("Старый плеер.");
    expect(parseEmotionFromContent("relaxed\nХорошо сидим.")).toBe("calm");
    expect(stripEmotionMarkup("<skeptical>\nСомневаюсь.")).toBe("Сомневаюсь.");
    expect(parseEmotionFromContent("<warm>\nЯ рядом.")).toBe("empathetic");
    expect(stripEmotionMarkup("<sincere>\nЯ рядом.")).toBe("Я рядом.");
  });
  it("parses the same emotion that the visible-text cleanup removes", () => {
    for (const raw of ["</think>\n\namused\nВот это поворот.", "<think>hidden</think>\nhappy\nВот это поворот."]) {
      expect(parseEmotionFromContent(raw)).not.toBeNull();
      expect(stripEmotionMarkup(raw)).toBe("Вот это поворот.");
      const reply = processModelReply(raw, {
        responseMode: "casual",
        validationContext: { hasVision: false, hasMemory: false, hasRag: false },
      });
      expect(reply.validation.issues).not.toContain("missing emotion tag");
    }
  });

  it("does not treat hidden analysis emotion as the visible reply emotion", () => {
    expect(parseEmotionFromContent("<think>happy\nanalysis</think>\nsad\nЖаль.")).toBe("sad");
    expect(parseEmotionFromContent("<think>happy\nunfinished")).toBeNull();
  });
});
