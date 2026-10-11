import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  addHabit,
  completeHabit,
  evaluateHabitAccountability,
  explainHabitCheck,
  getHabitChecksRequiringReason,
  getHabitProgress,
  invalidateHabitCache,
  loadHabitChecks,
} from "../src/productivity/habitStore";
import { invalidateProductivityEventsCache } from "../src/memory/activityTimeline";

function setup(): void {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-10T08:00:00"));
  const storage = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  });
  vi.stubGlobal("crypto", { randomUUID: () => `id-${Math.random()}` });
  vi.stubGlobal("window", { dispatchEvent: vi.fn(), addEventListener: vi.fn() });
  invalidateHabitCache();
  invalidateProductivityEventsCache();
}

describe("habitStore", () => {
  beforeEach(setup);

  it("reminds at most twice and marks an unanswered habit missed", () => {
    const habit = addHabit({
      title: "Разминка",
      schedule: { daysOfWeek: [1], windowStart: "09:00", windowEnd: "10:00" },
    });
    expect(evaluateHabitAccountability({ now: new Date("2026-10-12T09:00:00"), maxReminders: 2 })[0]).toMatchObject({ kind: "remind", attempt: 1 });
    expect(evaluateHabitAccountability({ now: new Date("2026-10-12T09:10:00"), maxReminders: 2 })[0]?.kind).toBe("none");
    expect(evaluateHabitAccountability({ now: new Date("2026-10-12T09:31:00"), maxReminders: 2 })[0]).toMatchObject({ kind: "remind", attempt: 2 });
    expect(evaluateHabitAccountability({ now: new Date("2026-10-12T09:59:00"), maxReminders: 2 })[0]?.kind).toBe("none");
    expect(evaluateHabitAccountability({ now: new Date("2026-10-12T10:01:00"), maxReminders: 2 })[0]?.kind).toBe("missed");
    expect(loadHabitChecks(habit.id)[0]?.outcome).toBe("missed");
    expect(getHabitChecksRequiringReason()).toHaveLength(1);
  });

  it("tracks streaks from scheduled days and resets on a miss", () => {
    const habit = addHabit({ title: "Чтение" });
    completeHabit(habit.id, new Date("2026-10-10T12:00:00"));
    completeHabit(habit.id, new Date("2026-10-11T12:00:00"));
    expect(getHabitProgress(habit.id, new Date("2026-10-11T20:00:00"))).toMatchObject({
      currentStreak: 2,
      longestStreak: 2,
    });
    evaluateHabitAccountability({ now: new Date("2026-10-12T22:00:00"), maxReminders: 0 });
    expect(getHabitProgress(habit.id, new Date("2026-10-12T22:00:00")).currentStreak).toBe(0);
  });

  it("stores an explanation for missed accountability", () => {
    const habit = addHabit({ title: "Вода", schedule: { windowEnd: "08:00" } });
    evaluateHabitAccountability({ now: new Date("2026-10-12T09:00:00"), maxReminders: 0 });
    const pending = getHabitChecksRequiringReason()[0];
    expect(pending?.habitId).toBe(habit.id);
    explainHabitCheck(pending!.id, "был в дороге");
    expect(getHabitChecksRequiringReason()).toHaveLength(0);
  });

  it("evaluates schedule days in the habit timezone", () => {
    const habit = addHabit({
      title: "Нью-Йорк",
      schedule: {
        daysOfWeek: [0],
        windowStart: "18:00",
        windowEnd: "23:00",
        timeZone: "America/New_York",
      },
    });
    const actions = evaluateHabitAccountability({
      now: new Date("2026-10-12T02:30:00.000Z"),
      maxReminders: 1,
    });
    expect(actions[0]).toMatchObject({ kind: "remind", habit: { id: habit.id } });
  });

  it("keeps a streak across a week boundary in the habit timezone", () => {
    const habit = addHabit({
      title: "Поздняя прогулка",
      schedule: {
        daysOfWeek: [0, 6],
        timeZone: "America/Los_Angeles",
      },
    });
    completeHabit(habit.id, new Date("2026-10-11T06:30:00.000Z"));
    completeHabit(habit.id, new Date("2026-10-12T06:30:00.000Z"));
    expect(
      getHabitProgress(habit.id, new Date("2026-10-12T06:40:00.000Z")),
    ).toMatchObject({ currentStreak: 2, longestStreak: 2 });
  });
});
