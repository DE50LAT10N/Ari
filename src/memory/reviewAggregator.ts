import {
  loadProductivityEvents,
  loadProductivityEventsForDay,
  loadTimelineEvents,
} from "./activityTimeline";
import { loadDecisionRecords } from "./decisionRecords";
import { getNextTask, loadTasks } from "../tasks/taskStore";
import { getActiveFocusSession, countFocusSessionsToday } from "../character/focusSession";
import { dayKey } from "../character/datetime";
import { getDailyPlan } from "../productivity/dailyPlanStore";
import { getHabitsForDate } from "../productivity/habitStore";

export type DailyReview = {
  date: string;
  done: string[];
  stuck: string[];
  carry: string[];
  decisions: string[];
  nextStep: string;
  highlights: string[];
  habits: string[];
  evidence: Array<{ text: string; eventId: string }>;
};

export type WeeklyReview = {
  weekStart: string;
  themes: string[];
  blockers: string[];
  focusWindows: string[];
  reminderNoise: string[];
  staleItems: string[];
};

function weekStartKey(date = new Date()): string {
  const copy = new Date(date);
  const day = copy.getDay();
  copy.setDate(copy.getDate() + (day === 0 ? -6 : 1 - day));
  return dayKey(copy);
}

export function buildDailyReview(date = new Date()): DailyReview {
  const key = dayKey(date);
  const productivity = loadProductivityEventsForDay(date);
  const focus = getActiveFocusSession();
  const completed = productivity.filter(
    (event) =>
      event.type === "task_completed" ||
      (event.type === "focus_finished" && event.outcome === "completed") ||
      (event.type === "pomodoro_finished" && event.outcome === "completed"),
  );
  const done = completed.map((event) => event.summary).slice(0, 8);
  const failed = productivity
    .filter(
      (event) =>
        (event.type === "focus_finished" || event.type === "pomodoro_finished") &&
        (event.outcome === "partial" || event.outcome === "abandoned"),
    )
    .map((event) => event.summary);
  const stuck = [...(focus?.blockers ?? []), ...failed].slice(0, 5);
  const plan = getDailyPlan(date);
  const allTasks = loadTasks({ includeDone: true });
  const plannedCarry = (plan?.topTaskIds ?? [])
    .map((id) => allTasks.find((task) => task.id === id))
    .filter((task) => task?.status === "open")
    .map((task) => task?.title ?? "");
  const carry = [
    ...plannedCarry,
    ...(focus?.tasks?.filter((task) => task.status !== "done").map((task) => task.title) ?? []),
  ].filter(Boolean).slice(0, 6);
  const decisions = loadDecisionRecords()
    .filter((record) => record.decidedAt && dayKey(new Date(record.decidedAt)) === key)
    .map((record) => `${record.title}: ${record.decision ?? "—"}`)
    .slice(0, 5);
  const nextItem = getNextTask();
  const highlights = productivity.slice(0, 6).map((event) => `[${event.type}] ${event.summary}`);
  const habits = getHabitsForDate(date).map(({ habit, check }) =>
    `${habit.title}: ${check?.outcome ?? "не отмечено"}`,
  );

  return {
    date: key,
    done: done.length ? done : [`Фокус-сессий сегодня: ${countFocusSessionsToday(date.getTime())}`],
    stuck,
    carry,
    decisions,
    nextStep: nextItem?.title ?? "Следующий шаг не выбран.",
    highlights,
    habits,
    evidence: completed.map((event) => ({ text: event.summary, eventId: event.id })),
  };
}

export function buildWeeklyReview(date = new Date()): WeeklyReview {
  const startKey = weekStartKey(date);
  const startMs = new Date(`${startKey}T00:00:00`).getTime();
  const productivity = loadProductivityEvents({ since: startMs, limit: 1_000 });
  const legacyEvents = loadTimelineEvents(startMs, 300);
  const kindCounts = new Map<string, number>();
  const sources = productivity.length
    ? productivity.map((event) => event.type)
    : legacyEvents.map((event) => event.kind);
  for (const kind of sources) kindCounts.set(kind, (kindCounts.get(kind) ?? 0) + 1);
  const themes = [...kindCounts.entries()]
    .sort((left, right) => right[1] - left[1])
    .slice(0, 5)
    .map(([kind, count]) => `${kind}: ${count}`);
  const blockers = getActiveFocusSession()?.blockers?.slice(0, 6) ?? [];
  const focusWindows = productivity
    .filter((event) => event.type === "focus_finished" || event.type === "pomodoro_finished")
    .map((event) => `${new Date(event.at).toLocaleString()} — ${event.outcome ?? "без итога"}`)
    .slice(0, 8);
  const reminderNoise = productivity
    .filter((event) => event.type === "habit_reminded")
    .map((event) => event.summary)
    .slice(0, 8);
  const staleItems = [
    ...loadTasks({ status: "proposed" }).map((task) => task.title),
    ...loadTasks({ status: "open" })
      .filter((task) => task.dueAt && task.dueAt < Date.now())
      .map((task) => task.title),
  ].slice(0, 10);
  return {
    weekStart: startKey,
    themes: themes.length ? themes : ["Неделя пока без явных тем."],
    blockers,
    focusWindows,
    reminderNoise,
    staleItems,
  };
}

export function formatDailyReview(review: DailyReview): string {
  return [
    `Обзор дня — ${review.date}`,
    "", "Сделано:", ...review.done.map((line) => `• ${line}`),
    "", "Застряло:", ...(review.stuck.length ? review.stuck.map((line) => `• ${line}`) : ["• пока ничего"]),
    "", "На потом:", ...(review.carry.length ? review.carry.map((line) => `• ${line}`) : ["• пока пусто"]),
    "", "Привычки:", ...(review.habits.length ? review.habits.map((line) => `• ${line}`) : ["• пока нет"]),
    "", "Решения:", ...(review.decisions.length ? review.decisions.map((line) => `• ${line}`) : ["• не зафиксировано"]),
    "", `Следующий шаг: ${review.nextStep}`,
  ].join("\n");
}

export function formatWeeklyReview(review: WeeklyReview): string {
  return [
    `Неделя с ${review.weekStart}`,
    "", "Темы:", ...review.themes.map((line) => `• ${line}`),
    "", "Блокеры:", ...(review.blockers.length ? review.blockers.map((line) => `• ${line}`) : ["• пока нет"]),
    "", "Окна фокуса:", ...(review.focusWindows.length ? review.focusWindows.map((line) => `• ${line}`) : ["• не отмечено"]),
    "", "Напоминания:", ...(review.reminderNoise.length ? review.reminderNoise.map((line) => `• ${line}`) : ["• тихо"]),
    "", "Отложенное:", ...(review.staleItems.length ? review.staleItems.map((line) => `• ${line}`) : ["• всё актуально"]),
  ].join("\n");
}
