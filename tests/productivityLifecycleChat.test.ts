import { beforeEach, describe, expect, it, vi } from "vitest";
import { tryHandleProductivityLifecycleCommand } from "../src/chat/productivityLifecycleChat";
import { invalidateTaskCache } from "../src/tasks/taskStore";
import { invalidateGoalCache } from "../src/tasks/goalLedger";
import { invalidateDailyPlanCache, getDailyPlan } from "../src/productivity/dailyPlanStore";
import { getHabitsForDate, invalidateHabitCache } from "../src/productivity/habitStore";
import { invalidateProductivityEventsCache } from "../src/memory/activityTimeline";

describe("productivity lifecycle chat", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal("crypto", { randomUUID: () => `id-${Math.random()}` });
    vi.stubGlobal("window", { dispatchEvent: vi.fn(), addEventListener: vi.fn() });
    invalidateTaskCache();
    invalidateGoalCache();
    invalidateDailyPlanCache();
    invalidateHabitCache();
    invalidateProductivityEventsCache();
  });

  it("creates a three-task daily plan from natural language", () => {
    const result = tryHandleProductivityLifecycleCommand("план дня: отчёт; письмо; тренировка; лишнее");
    expect(result.handled).toBe(true);
    expect(getDailyPlan()?.topTaskIds).toHaveLength(3);
  });

  it("creates and completes a habit from chat", () => {
    expect(tryHandleProductivityLifecycleCommand("добавь привычку разминка каждый день с 00:00 до 23:59").handled).toBe(true);
    const habit = getHabitsForDate()[0]?.habit;
    expect(habit?.title).toBe("разминка");
    const result = tryHandleProductivityLifecycleCommand("привычка готова: разминка");
    expect(result.handled).toBe(true);
    expect(getHabitsForDate()[0]?.check?.outcome).toBe("done");
  });
});
