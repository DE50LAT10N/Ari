import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  invalidatePomodoroCache,
  loadPomodoroState,
  recordPomodoroOutcome,
  startPomodoroFocus,
  tickPomodoro,
} from "../src/character/pomodoro";
import {
  invalidateProductivityEventsCache,
  loadProductivityEvents,
} from "../src/memory/activityTimeline";

describe("pomodoro outcomes", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-12T09:00:00"));
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    });
    vi.stubGlobal("crypto", { randomUUID: () => `id-${Math.random()}` });
    vi.stubGlobal("window", { dispatchEvent: vi.fn() });
    invalidatePomodoroCache();
    invalidateProductivityEventsCache();
  });

  it("asks for a factual outcome after focus ends", () => {
    const started = startPomodoroFocus(1, 5, { taskId: "task-1" });
    const result = tickPomodoro(started.phaseEndsAt!);
    expect(result).toMatchObject({ kind: "phase_ended", nextPhase: "break" });
    expect(loadPomodoroState().pendingOutcome).toBeTruthy();
    recordPomodoroOutcome("partial");
    expect(loadPomodoroState().pendingOutcome).toBeUndefined();
    expect(loadProductivityEvents().find((event) => event.type === "pomodoro_finished")).toMatchObject({
      outcome: "partial",
      taskId: "task-1",
    });
  });

  it("restores an expired focus phase after a cache reset", () => {
    const started = startPomodoroFocus(1, 5);
    invalidatePomodoroCache();
    expect(loadPomodoroState().phase).toBe("focus");
    tickPomodoro(started.phaseEndsAt! + 1);
    expect(loadPomodoroState()).toMatchObject({ phase: "break" });
  });
});
