import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeDailyPlan,
  getDailyPlan,
  invalidateDailyPlanCache,
  upsertDailyPlan,
} from "../src/productivity/dailyPlanStore";
import {
  invalidateProductivityEventsCache,
  loadProductivityEvents,
} from "../src/memory/activityTimeline";

describe("dailyPlanStore", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal("crypto", { randomUUID: () => `id-${Math.random()}` });
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    invalidateDailyPlanCache();
    invalidateProductivityEventsCache();
  });

  it("keeps at most three unique top tasks and restores the plan", () => {
    const date = new Date("2026-10-12T09:00:00");
    upsertDailyPlan({ date, intention: "Закрыть отчёт", topTaskIds: ["a", "b", "b", "c", "d"] });
    expect(getDailyPlan(date)).toMatchObject({
      intention: "Закрыть отчёт",
      topTaskIds: ["a", "b", "c"],
      status: "open",
    });
  });

  it("closes the day with factual carry-over", () => {
    const date = new Date("2026-10-12T09:00:00");
    upsertDailyPlan({ date, topTaskIds: ["a", "b"] });
    const closed = closeDailyPlan({ date, summary: "Одно дело готово", carriedTaskIds: ["b"] });
    expect(closed).toMatchObject({ status: "closed", carriedTaskIds: ["b"] });
    expect(loadProductivityEvents().map((event) => event.type)).toContain("daily_plan_closed");
  });
});
