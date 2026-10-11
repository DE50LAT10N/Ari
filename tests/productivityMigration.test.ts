import { beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateTaskCache } from "../src/tasks/taskStore";
import { invalidateFocusSessionCache } from "../src/character/focusSession";
import {
  invalidateProductivityEventsCache,
  loadProductivityEvents,
} from "../src/memory/activityTimeline";
import {
  migrateLegacyProductivityData,
  resetProductivityMigrationForTests,
} from "../src/productivity/productivityMigration";

describe("productivity migration", () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal("window", { dispatchEvent: vi.fn(), addEventListener: vi.fn() });
    localStorage.setItem("desktop-character.tasks.v1", JSON.stringify([
      {
        id: "task-1",
        title: "Старое дело",
        kind: "task",
        status: "done",
        priority: "normal",
        source: "user",
        createdAt: 1_000,
        updatedAt: 2_000,
        resolvedAt: 2_000,
      },
    ]));
    invalidateTaskCache();
    invalidateFocusSessionCache();
    invalidateProductivityEventsCache();
    resetProductivityMigrationForTests();
  });

  it("is idempotent and preserves factual task outcomes", () => {
    expect(migrateLegacyProductivityData()).toBe(2);
    expect(migrateLegacyProductivityData()).toBe(0);
    const events = loadProductivityEvents();
    expect(events).toHaveLength(2);
    expect(events.find((event) => event.type === "task_completed")).toMatchObject({
      outcome: "completed",
      taskId: "task-1",
    });
  });
});
