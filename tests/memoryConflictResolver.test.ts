import { describe, expect, it } from "vitest";
import { resolveMemoryConflict } from "../src/memory/memoryConflictResolver";
import type { UserMemoryFact } from "../src/memory/userMemory";

function fact(id: string, text: string): UserMemoryFact {
  return { id, text, createdAt: 1, updatedAt: 1, lastSeenAt: 1,
    source: "manual", importance: "useful", confidence: 0.8 };
}

describe("memory corrections", () => {
  it("replaces only the matching subject, not unrelated preferences", () => {
    const result = resolveMemoryConflict("Пользователь теперь не любит корицу в кофе", [
      fact("coffee", "Пользователь любит корицу в кофе"),
      fact("music", "Пользователь любит музыку рок"),
      fact("buns", "Пользователь любит корицу в булочках"),
    ]);
    expect(result.resolution).toBe("replace");
    expect(result.conflictingFactIds).toEqual(["coffee"]);
  });

  it("does not merge opposite preferences without an explicit update", () => {
    expect(resolveMemoryConflict("Пользователь не любит корицу в кофе", [
      fact("coffee", "Пользователь любит корицу в кофе"),
    ]).resolution).toBe("ask_user");
  });

  it("merges exact repeats instead of superseding them on each extraction", () => {
    expect(resolveMemoryConflict("Пользователь предпочитает короткие ответы", [
      fact("style", "Пользователь предпочитает короткие ответы"),
    ]).resolution).toBe("merge");
  });
});
