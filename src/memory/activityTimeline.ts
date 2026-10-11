import { dayKey as formatDayKey } from "../character/datetime";
import { loadJsonArray, saveJsonArray } from "../platform/jsonStorage";

export type TimelineEventKind =
  | "pomodoro"
  | "focus"
  | "memory"
  | "reminder"
  | "action"
  | "vision"
  | "window_switch"
  | "distraction"
  | "chat_command"
  | "review"
  | "backlog";

export type TimelineEvent = {
  id: string;
  kind: TimelineEventKind;
  time: number;
  summary: string;
  payloadRef?: string;
  projectId?: string;
};

export type ProductivityEventKind =
  | "task_created"
  | "task_completed"
  | "task_snoozed"
  | "focus_started"
  | "focus_finished"
  | "pomodoro_started"
  | "pomodoro_finished"
  | "pomodoro_phase_changed"
  | "interruption_recorded"
  | "daily_plan_created"
  | "daily_plan_closed"
  | "habit_created"
  | "habit_checked"
  | "habit_missed"
  | "habit_reminded";

export type ProductivityEventOutcome =
  | "completed"
  | "partial"
  | "abandoned"
  | "extended"
  | "skipped"
  | "missed";

/**
 * A factual productivity record. Unlike the legacy timeline summary, this
 * shape separates an action (started) from an outcome (completed).
 */
export type ProductivityEvent = {
  id: string;
  type: ProductivityEventKind;
  at: number;
  entityType: "task" | "focus" | "pomodoro" | "daily_plan" | "habit";
  entityId: string;
  summary: string;
  outcome?: ProductivityEventOutcome;
  goalId?: string;
  taskId?: string;
  source?: "chat" | "board" | "runtime" | "migration";
  metadata?: Record<string, string | number | boolean>;
};

const STORAGE_KEY = "desktop-character.activity-timeline.v1";
const PRODUCTIVITY_STORAGE_KEY = "desktop-character.productivity-events.v2";
const MAX_EVENTS = 500;
const MAX_PRODUCTIVITY_EVENTS = 1_000;

let productivityCache: ProductivityEvent[] | null = null;

function notify(): void {
  window.dispatchEvent(new Event("ari-timeline-changed"));
}

function loadAll(): TimelineEvent[] {
  return loadJsonArray<TimelineEvent>(STORAGE_KEY);
}

function saveAll(events: TimelineEvent[]): void {
  saveJsonArray(STORAGE_KEY, events, MAX_EVENTS);
  notify();
}

export function appendTimelineEvent(input: {
  kind: TimelineEventKind;
  summary: string;
  payloadRef?: string;
  projectId?: string;
  time?: number;
}): TimelineEvent {
  const event: TimelineEvent = {
    id: crypto.randomUUID(),
    kind: input.kind,
    time: input.time ?? Date.now(),
    summary: input.summary.trim().slice(0, 500),
    payloadRef: input.payloadRef,
    projectId: input.projectId,
  };
  const events = loadAll();
  events.unshift(event);
  saveAll(events);
  return event;
}

export function loadTimelineEvents(sinceMs?: number, limit = 80): TimelineEvent[] {
  const events = loadAll();
  const filtered = sinceMs
    ? events.filter((event) => event.time >= sinceMs)
    : events;
  return filtered.slice(0, limit);
}

export function loadTimelineForDay(dateKey?: string): TimelineEvent[] {
  const key = dateKey ?? formatDayKey();
  const start = new Date(`${key}T00:00:00`).getTime();
  const end = start + 24 * 60 * 60 * 1000;
  return loadAll().filter((event) => event.time >= start && event.time < end);
}

function loadProductivityRaw(): ProductivityEvent[] {
  if (productivityCache) return productivityCache;
  productivityCache = loadJsonArray<ProductivityEvent>(PRODUCTIVITY_STORAGE_KEY)
    .filter((event) => event && typeof event.type === "string" && typeof event.at === "number")
    .sort((left, right) => right.at - left.at);
  return productivityCache;
}

export function appendProductivityEvent(
  input: Omit<ProductivityEvent, "id" | "at"> & { id?: string; at?: number },
): ProductivityEvent {
  const event: ProductivityEvent = {
    ...input,
    id: input.id ?? crypto.randomUUID(),
    at: input.at ?? Date.now(),
    summary: input.summary.trim().slice(0, 500),
  };
  const events = [event, ...loadProductivityRaw()]
    .filter(
      (candidate, index, all) =>
        all.findIndex((other) => other.id === candidate.id) === index,
    )
    .slice(0, MAX_PRODUCTIVITY_EVENTS);
  productivityCache = events;
  saveJsonArray(PRODUCTIVITY_STORAGE_KEY, events, MAX_PRODUCTIVITY_EVENTS);
  window.dispatchEvent(new Event("ari-productivity-events-changed"));
  return event;
}

export function loadProductivityEvents(options: {
  since?: number;
  until?: number;
  types?: ProductivityEventKind[];
  limit?: number;
} = {}): ProductivityEvent[] {
  const { since, until, types, limit = 300 } = options;
  return loadProductivityRaw()
    .filter((event) => (since === undefined || event.at >= since))
    .filter((event) => (until === undefined || event.at < until))
    .filter((event) => !types?.length || types.includes(event.type))
    .slice(0, Math.max(0, limit));
}

export function loadProductivityEventsForDay(date = new Date()): ProductivityEvent[] {
  const start = new Date(date);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return loadProductivityEvents({ since: start.getTime(), until: end.getTime(), limit: 1_000 });
}

export function importProductivityEvents(events: ProductivityEvent[]): void {
  const merged = [...events, ...loadProductivityRaw()]
    .filter(
      (candidate, index, all) =>
        candidate &&
        typeof candidate.id === "string" &&
        all.findIndex((other) => other.id === candidate.id) === index,
    )
    .sort((left, right) => right.at - left.at)
    .slice(0, MAX_PRODUCTIVITY_EVENTS);
  productivityCache = merged;
  saveJsonArray(PRODUCTIVITY_STORAGE_KEY, merged, MAX_PRODUCTIVITY_EVENTS);
  window.dispatchEvent(new Event("ari-productivity-events-changed"));
}

export function invalidateProductivityEventsCache(): void {
  productivityCache = null;
}
