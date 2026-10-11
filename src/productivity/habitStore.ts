import { appendProductivityEvent } from "../memory/activityTimeline";
import { loadJsonArray, saveJsonArray } from "../platform/jsonStorage";
import { localDateKey } from "./dailyPlanStore";

export type HabitSchedule = {
  daysOfWeek: number[];
  windowStart: string;
  windowEnd: string;
  timeZone: string;
};

export type HabitStatus = "active" | "paused" | "archived";
export type HabitCheckOutcome = "done" | "skipped" | "missed";

export type Habit = {
  id: string;
  title: string;
  schedule: HabitSchedule;
  status: HabitStatus;
  goalId?: string;
  createdAt: number;
  updatedAt: number;
};

export type HabitCheck = {
  id: string;
  habitId: string;
  date: string;
  outcome: HabitCheckOutcome;
  at: number;
  reason?: string;
};

export type HabitProgress = {
  currentStreak: number;
  longestStreak: number;
  completed: number;
  missed: number;
  skipped: number;
};

export type HabitAccountabilityAction =
  | { kind: "remind"; habit: Habit; attempt: number }
  | { kind: "missed"; habit: Habit; check: HabitCheck }
  | { kind: "none" };

const HABITS_KEY = "desktop-character.habits.v1";
const CHECKS_KEY = "desktop-character.habit-checks.v1";
const REMINDERS_KEY = "desktop-character.habit-reminders.v1";
const MAX_HABITS = 100;
const MAX_CHECKS = 2_000;
const REMINDER_GAP_MS = 30 * 60_000;

export const HABITS_CHANGED_EVENT = "ari-habits-changed";

let habitCache: Habit[] | null = null;
let checkCache: HabitCheck[] | null = null;

type ReminderState = Record<string, { count: number; lastAt: number }>;

function loadHabitsRaw(): Habit[] {
  if (!habitCache) {
    habitCache = loadJsonArray<Habit>(HABITS_KEY).map((habit) => ({
      ...habit,
      schedule: normalizeSchedule(habit.schedule),
    }));
  }
  return habitCache;
}

function loadChecksRaw(): HabitCheck[] {
  if (!checkCache) checkCache = loadJsonArray<HabitCheck>(CHECKS_KEY);
  return checkCache;
}

function saveHabits(habits: Habit[]): void {
  habitCache = habits
    .filter((habit, index, all) => all.findIndex((other) => other.id === habit.id) === index)
    .slice(0, MAX_HABITS);
  saveJsonArray(HABITS_KEY, habitCache, MAX_HABITS);
  window.dispatchEvent(new Event(HABITS_CHANGED_EVENT));
}

function saveChecks(checks: HabitCheck[]): void {
  checkCache = checks
    .filter(
      (check, index, all) =>
        all.findIndex(
          (other) => other.habitId === check.habitId && other.date === check.date,
        ) === index,
    )
    .sort((left, right) => right.at - left.at)
    .slice(0, MAX_CHECKS);
  saveJsonArray(CHECKS_KEY, checkCache, MAX_CHECKS);
  window.dispatchEvent(new Event(HABITS_CHANGED_EVENT));
}

function validTime(value: string, fallback: string): string {
  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return fallback;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return fallback;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function normalizeSchedule(input?: Partial<HabitSchedule>): HabitSchedule {
  const days = [...new Set(input?.daysOfWeek ?? [0, 1, 2, 3, 4, 5, 6])]
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
    .sort((left, right) => left - right);
  return {
    daysOfWeek: days.length ? days : [0, 1, 2, 3, 4, 5, 6],
    windowStart: validTime(input?.windowStart ?? "09:00", "09:00"),
    windowEnd: validTime(input?.windowEnd ?? "21:00", "21:00"),
    timeZone: validTimeZone(input?.timeZone),
  };
}

function validTimeZone(value?: string): string {
  const fallback = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (!value) return fallback;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return value;
  } catch {
    return fallback;
  }
}

function zonedParts(date: Date, timeZone: string): {
  dateKey: string;
  dayOfWeek: number;
  minuteOfDay: number;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const weekdays: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    dateKey: `${value("year")}-${value("month")}-${value("day")}`,
    dayOfWeek: weekdays[value("weekday")] ?? date.getDay(),
    minuteOfDay: Number(value("hour")) * 60 + Number(value("minute")),
  };
}

function timeMinutes(value: string): number {
  const [hours, minutes] = value.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function dateKeyDayOfWeek(dateKey: string): number {
  return new Date(`${dateKey}T12:00:00.000Z`).getUTCDay();
}

function nextDateKey(dateKey: string): string {
  const date = new Date(`${dateKey}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function reminderKey(habitId: string, date: string): string {
  return `${habitId}:${date}`;
}

function loadReminderState(): ReminderState {
  try {
    const parsed = JSON.parse(localStorage.getItem(REMINDERS_KEY) ?? "{}") as ReminderState;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveReminderState(state: ReminderState): void {
  const entries = Object.entries(state).slice(-300);
  localStorage.setItem(REMINDERS_KEY, JSON.stringify(Object.fromEntries(entries)));
}

export function loadHabits(options: { includeInactive?: boolean } = {}): Habit[] {
  return loadHabitsRaw().filter(
    (habit) => options.includeInactive || habit.status === "active",
  );
}

export function loadHabitChecks(habitId?: string): HabitCheck[] {
  return loadChecksRaw().filter((check) => !habitId || check.habitId === habitId);
}

export function addHabit(input: {
  title: string;
  schedule?: Partial<HabitSchedule>;
  goalId?: string;
}): Habit {
  const title = input.title.trim().slice(0, 200);
  const duplicate = loadHabitsRaw().find(
    (habit) => habit.status !== "archived" && habit.title.toLowerCase() === title.toLowerCase(),
  );
  if (duplicate) return duplicate;
  const now = Date.now();
  const habit: Habit = {
    id: crypto.randomUUID(),
    title,
    schedule: normalizeSchedule(input.schedule),
    status: "active",
    goalId: input.goalId,
    createdAt: now,
    updatedAt: now,
  };
  saveHabits([habit, ...loadHabitsRaw()]);
  appendProductivityEvent({
    type: "habit_created",
    entityType: "habit",
    entityId: habit.id,
    summary: habit.title,
    goalId: habit.goalId,
    source: "chat",
  });
  return habit;
}

export function updateHabit(
  id: string,
  patch: Partial<Pick<Habit, "title" | "schedule" | "status" | "goalId">>,
): Habit | null {
  const habits = [...loadHabitsRaw()];
  const index = habits.findIndex((habit) => habit.id === id);
  if (index < 0) return null;
  const current = habits[index];
  const updated: Habit = {
    ...current,
    ...patch,
    title: patch.title?.trim().slice(0, 200) ?? current.title,
    schedule: patch.schedule ? normalizeSchedule(patch.schedule) : current.schedule,
    updatedAt: Date.now(),
  };
  habits[index] = updated;
  saveHabits(habits);
  return updated;
}

export function findHabit(fragment: string): Habit | null {
  const normalized = fragment.trim().toLowerCase();
  if (!normalized) return null;
  return (
    loadHabits().find((habit) => habit.title.toLowerCase() === normalized) ??
    loadHabits().find((habit) => habit.title.toLowerCase().includes(normalized)) ??
    null
  );
}

export function isHabitScheduledForDate(habit: Habit, date = new Date()): boolean {
  const parts = zonedParts(date, habit.schedule.timeZone);
  return habit.status === "active" && habit.schedule.daysOfWeek.includes(parts.dayOfWeek);
}

export function getHabitCheck(habitId: string, date = new Date()): HabitCheck | null {
  const habit = loadHabitsRaw().find((candidate) => candidate.id === habitId);
  const key = habit ? zonedParts(date, habit.schedule.timeZone).dateKey : localDateKey(date);
  return loadChecksRaw().find((check) => check.habitId === habitId && check.date === key) ?? null;
}

function recordCheck(
  habitId: string,
  outcome: HabitCheckOutcome,
  options: { date?: Date; reason?: string; at?: number } = {},
): HabitCheck | null {
  const habit = loadHabitsRaw().find((candidate) => candidate.id === habitId);
  if (!habit) return null;
  const date = options.date ?? new Date(options.at ?? Date.now());
  const at = options.at ?? Date.now();
  const check: HabitCheck = {
    id: getHabitCheck(habitId, date)?.id ?? crypto.randomUUID(),
    habitId,
    date: zonedParts(date, habit.schedule.timeZone).dateKey,
    outcome,
    at,
    reason: options.reason?.trim().slice(0, 500),
  };
  saveChecks([check, ...loadChecksRaw()]);
  const reminders = loadReminderState();
  delete reminders[reminderKey(habitId, check.date)];
  saveReminderState(reminders);
  appendProductivityEvent({
    type: outcome === "missed" ? "habit_missed" : "habit_checked",
    entityType: "habit",
    entityId: habitId,
    summary: habit.title,
    outcome: outcome === "done" ? "completed" : outcome,
    goalId: habit.goalId,
    source: outcome === "missed" ? "runtime" : "board",
    metadata: check.reason ? { reason: check.reason } : undefined,
    at,
  });
  return check;
}

export function completeHabit(habitId: string, date = new Date()): HabitCheck | null {
  return recordCheck(habitId, "done", { date });
}

export function skipHabit(
  habitId: string,
  reason?: string,
  date = new Date(),
): HabitCheck | null {
  return recordCheck(habitId, "skipped", { date, reason });
}

export function explainHabitCheck(checkId: string, reason: string): HabitCheck | null {
  const checks = [...loadChecksRaw()];
  const index = checks.findIndex((check) => check.id === checkId);
  if (index < 0) return null;
  checks[index] = { ...checks[index], reason: reason.trim().slice(0, 500) };
  saveChecks(checks);
  return checks[index];
}

export function getHabitProgress(habitId: string, now = new Date()): HabitProgress {
  const habit = loadHabitsRaw().find((candidate) => candidate.id === habitId);
  if (!habit) return { currentStreak: 0, longestStreak: 0, completed: 0, missed: 0, skipped: 0 };
  const checks = loadHabitChecks(habitId);
  const byDate = new Map(checks.map((check) => [check.date, check]));
  let currentStreak = 0;
  let longestStreak = 0;
  let running = 0;
  const firstDateKey = zonedParts(new Date(habit.createdAt), habit.schedule.timeZone).dateKey;
  const lastDateKey = zonedParts(now, habit.schedule.timeZone).dateKey;
  for (let dateKey = firstDateKey; dateKey <= lastDateKey; dateKey = nextDateKey(dateKey)) {
    if (!habit.schedule.daysOfWeek.includes(dateKeyDayOfWeek(dateKey))) continue;
    const check = byDate.get(dateKey);
    if (check?.outcome === "done") {
      running += 1;
      longestStreak = Math.max(longestStreak, running);
    } else if (check?.outcome === "missed") {
      running = 0;
    }
  }
  currentStreak = running;
  return {
    currentStreak,
    longestStreak,
    completed: checks.filter((check) => check.outcome === "done").length,
    missed: checks.filter((check) => check.outcome === "missed").length,
    skipped: checks.filter((check) => check.outcome === "skipped").length,
  };
}

export function getHabitsForDate(date = new Date()): Array<{
  habit: Habit;
  check: HabitCheck | null;
  progress: HabitProgress;
}> {
  return loadHabits()
    .filter((habit) => isHabitScheduledForDate(habit, date))
    .map((habit) => ({ habit, check: getHabitCheck(habit.id, date), progress: getHabitProgress(habit.id, date) }));
}

export function getHabitChecksRequiringReason(): HabitCheck[] {
  return loadChecksRaw().filter(
    (check) => (check.outcome === "missed" || check.outcome === "skipped") && !check.reason,
  );
}

export function evaluateHabitAccountability(input: {
  now?: Date;
  maxReminders?: number;
} = {}): HabitAccountabilityAction[] {
  const now = input.now ?? new Date();
  const maxReminders = Math.max(0, Math.min(5, input.maxReminders ?? 2));
  const reminders = loadReminderState();
  const actions: HabitAccountabilityAction[] = [];

  for (const habit of loadHabits()) {
    if (!isHabitScheduledForDate(habit, now) || getHabitCheck(habit.id, now)) continue;
    const zoned = zonedParts(now, habit.schedule.timeZone);
    const minuteOfDay = zoned.minuteOfDay;
    const key = zoned.dateKey;
    const start = timeMinutes(habit.schedule.windowStart);
    const end = timeMinutes(habit.schedule.windowEnd);
    const stateKey = reminderKey(habit.id, key);
    const state = reminders[stateKey] ?? { count: 0, lastAt: 0 };

    if (minuteOfDay > end) {
      const check = recordCheck(habit.id, "missed", { date: now, at: now.getTime() });
      if (check) actions.push({ kind: "missed", habit, check });
      continue;
    }
    if (
      minuteOfDay >= start &&
      state.count < maxReminders &&
      now.getTime() - state.lastAt >= REMINDER_GAP_MS
    ) {
      const next = { count: state.count + 1, lastAt: now.getTime() };
      reminders[stateKey] = next;
      appendProductivityEvent({
        type: "habit_reminded",
        entityType: "habit",
        entityId: habit.id,
        summary: habit.title,
        source: "runtime",
        metadata: { attempt: next.count },
        at: now.getTime(),
      });
      actions.push({ kind: "remind", habit, attempt: next.count });
    }
  }
  saveReminderState(reminders);
  return actions.length ? actions : [{ kind: "none" }];
}

export function importHabits(habits: Habit[], checks: HabitCheck[] = []): void {
  saveHabits([...habits, ...loadHabitsRaw()]);
  saveChecks([...checks, ...loadChecksRaw()]);
}

export function invalidateHabitCache(): void {
  habitCache = null;
  checkCache = null;
}
