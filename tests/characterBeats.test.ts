import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyAccountabilityTone,
  getCharacterBeatCatalog,
  resetCharacterBeatHistoryForTests,
  selectCharacterBeat,
} from "../src/character/characterBeats";

describe("characterBeats", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    resetCharacterBeatHistoryForTests();
  });

  it("selects a contextual beat and respects its cooldown", () => {
    const first = selectCharacterBeat({ trigger: "focus_completed", now: 10_000_000, random: 0 });
    expect(first?.motionClass).toBe("character-beat-celebrate");
    expect(first?.line).toBeTruthy();
    expect(selectCharacterBeat({ trigger: "focus_completed", now: 10_001_000, random: 0 })).toBeNull();
  });

  it("removes speech from silent beats", () => {
    const selection = selectCharacterBeat({ trigger: "focus_support", now: 10_000_000, silent: true, random: 0 });
    expect(selection?.line).toBeUndefined();
    expect(selection?.emotion).toBeTruthy();
  });

  it("has beats for the complete daily loop", () => {
    const triggers = new Set(getCharacterBeatCatalog().map((beat) => beat.trigger));
    for (const trigger of ["morning", "work_start", "focus_completed", "habit_reminder", "evening"]) {
      expect(triggers.has(trigger as never)).toBe(true);
    }
  });

  it("applies accountability tone without changing the selected beat", () => {
    const selection = selectCharacterBeat({
      trigger: "habit_missed",
      now: 10_000_000,
      random: 0,
    });
    expect(selection).not.toBeNull();
    const strict = applyAccountabilityTone(selection!, "strict");
    expect(strict.beat.id).toBe(selection!.beat.id);
    expect(strict.line).toContain("конкретный срок");
  });
});
