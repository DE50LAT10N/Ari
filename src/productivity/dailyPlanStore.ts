import { appendProductivityEvent } from "../memory/activityTimeline";
import { loadJsonArray, saveJsonArray } from "../platform/jsonStorage";

export type DailyPlanStatus = "open" | "closed";

export type DailyPlan = {
  id: string;
  date: string;
  intention?: string;
  topTaskIds: string[];
  habitIds: string[];
  expectedFocusSessions: number;
  status: DailyPlanStatus;
  createdAt: number;
  updatedAt: number;
  closedAt?: number;
  summary?: string;
  carriedTaskIds?: string[];
};

const STORAGE_KEY = "desktop-character.daily-plans.v1";
const MAX_PLANS = 120;
export const DAILY_PLAN_CHANGED_EVENT = "ari-daily-plan-changed";

let cache: DailyPlan[] | null = null;

export function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function loadRaw(): DailyPlan[] {
  if (!cache) cache = loadJsonArray<DailyPlan>(STORAGE_KEY);
  return cache;
}

function saveAll(plans: DailyPlan[]): void {
  cache = plans
    .filter((plan, index, all) => all.findIndex((other) => other.id === plan.id) === index)
    .sort((left, right) => right.date.localeCompare(left.date))
    .slice(0, MAX_PLANS);
  saveJsonArray(STORAGE_KEY, cache, MAX_PLANS);
  window.dispatchEvent(new Event(DAILY_PLAN_CHANGED_EVENT));
}

export function loadDailyPlans(): DailyPlan[] {
  return [...loadRaw()];
}

export function getDailyPlan(date = new Date()): DailyPlan | null {
  const key = localDateKey(date);
  return loadRaw().find((plan) => plan.date === key) ?? null;
}

export function upsertDailyPlan(input: {
  date?: Date;
  intention?: string;
  topTaskIds?: string[];
  habitIds?: string[];
  expectedFocusSessions?: number;
}): DailyPlan {
  const now = Date.now();
  const date = input.date ?? new Date(now);
  const key = localDateKey(date);
  const plans = [...loadRaw()];
  const index = plans.findIndex((plan) => plan.date === key);
  const existing = index >= 0 ? plans[index] : undefined;
  const plan: DailyPlan = {
    id: existing?.id ?? crypto.randomUUID(),
    date: key,
    intention: input.intention?.trim().slice(0, 500) ?? existing?.intention,
    topTaskIds: [...new Set(input.topTaskIds ?? existing?.topTaskIds ?? [])].slice(0, 3),
    habitIds: [...new Set(input.habitIds ?? existing?.habitIds ?? [])].slice(0, 20),
    expectedFocusSessions: Math.max(
      0,
      Math.min(12, Math.round(input.expectedFocusSessions ?? existing?.expectedFocusSessions ?? 1)),
    ),
    status: "open",
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    closedAt: undefined,
    summary: undefined,
    carriedTaskIds: undefined,
  };
  if (index >= 0) plans[index] = plan;
  else plans.unshift(plan);
  saveAll(plans);
  appendProductivityEvent({
    type: "daily_plan_created",
    entityType: "daily_plan",
    entityId: plan.id,
    summary: plan.intention || `План на ${plan.date}`,
    source: "chat",
    metadata: { taskCount: plan.topTaskIds.length, focusSessions: plan.expectedFocusSessions },
  });
  return plan;
}

export function closeDailyPlan(input: {
  date?: Date;
  summary?: string;
  carriedTaskIds?: string[];
} = {}): DailyPlan | null {
  const current = getDailyPlan(input.date);
  if (!current) return null;
  const now = Date.now();
  const closed: DailyPlan = {
    ...current,
    status: "closed",
    summary: input.summary?.trim().slice(0, 1_500),
    carriedTaskIds: [...new Set(input.carriedTaskIds ?? [])].slice(0, 20),
    closedAt: now,
    updatedAt: now,
  };
  saveAll(loadRaw().map((plan) => (plan.id === closed.id ? closed : plan)));
  appendProductivityEvent({
    type: "daily_plan_closed",
    entityType: "daily_plan",
    entityId: closed.id,
    summary: closed.summary || `День ${closed.date} закрыт`,
    outcome: "completed",
    source: "chat",
    metadata: { carriedTasks: closed.carriedTaskIds?.length ?? 0 },
  });
  return closed;
}

export function importDailyPlans(plans: DailyPlan[]): void {
  saveAll([...plans, ...loadRaw()]);
}

export function invalidateDailyPlanCache(): void {
  cache = null;
}
