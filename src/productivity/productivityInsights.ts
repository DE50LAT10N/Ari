import { loadProductivityEvents } from "../memory/activityTimeline";

export type ProductivityInsights = {
  windowDays: number;
  completedFocusSessions: number;
  partialFocusSessions: number;
  abandonedFocusSessions: number;
  averageFocusMinutes: number | null;
  bestFocusHour: number | null;
  interruptionCount: number;
  habitCompletionRate: number | null;
  dayPlansCreated: number;
};

export function buildProductivityInsights(
  options: { now?: number; windowDays?: number } = {},
): ProductivityInsights {
  const now = options.now ?? Date.now();
  const windowDays = Math.max(1, Math.min(90, options.windowDays ?? 14));
  const events = loadProductivityEvents({
    since: now - windowDays * 24 * 60 * 60_000,
    until: now + 1,
    limit: 1_000,
  });
  const focus = events.filter((event) => event.type === "focus_finished");
  const durations = focus
    .map((event) => event.metadata?.durationMinutes)
    .filter((value): value is number => typeof value === "number" && value >= 0);
  const hourCounts = new Map<number, number>();
  for (const event of focus.filter((entry) => entry.outcome === "completed")) {
    const hour = new Date(event.at).getHours();
    hourCounts.set(hour, (hourCounts.get(hour) ?? 0) + 1);
  }
  const bestFocusHour = [...hourCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0] - right[0])[0]?.[0] ?? null;
  const habitChecks = events.filter(
    (event) => event.type === "habit_checked" || event.type === "habit_missed",
  );
  const habitDone = habitChecks.filter((event) => event.outcome === "completed").length;
  return {
    windowDays,
    completedFocusSessions: focus.filter((event) => event.outcome === "completed").length,
    partialFocusSessions: focus.filter((event) => event.outcome === "partial").length,
    abandonedFocusSessions: focus.filter((event) => event.outcome === "abandoned").length,
    averageFocusMinutes: durations.length
      ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length)
      : null,
    bestFocusHour,
    interruptionCount: events.filter((event) => event.type === "interruption_recorded").length,
    habitCompletionRate: habitChecks.length ? habitDone / habitChecks.length : null,
    dayPlansCreated: events.filter((event) => event.type === "daily_plan_created").length,
  };
}

export function formatProductivityInsights(insights: ProductivityInsights): string[] {
  return [
    `Фокус: ${insights.completedFocusSessions} завершено, ${insights.partialFocusSessions} частично, ${insights.abandonedFocusSessions} сорвано`,
    `Средняя сессия: ${insights.averageFocusMinutes ?? "—"} мин`,
    `Лучший час старта: ${insights.bestFocusHour === null ? "—" : `${String(insights.bestFocusHour).padStart(2, "0")}:00`}`,
    `Прерывания: ${insights.interruptionCount}`,
    `Привычки: ${insights.habitCompletionRate === null ? "—" : `${Math.round(insights.habitCompletionRate * 100)}%`}`,
    `Дневные планы: ${insights.dayPlansCreated}`,
  ];
}
