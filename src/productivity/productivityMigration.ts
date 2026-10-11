import {
  importProductivityEvents,
  loadProductivityEvents,
  type ProductivityEvent,
} from "../memory/activityTimeline";
import { loadFocusSessions } from "../character/focusSession";
import { loadTasks } from "../tasks/taskStore";

const MIGRATION_KEY = "desktop-character.productivity-migration.v1";

/** Builds factual v2 events from existing persisted entities exactly once. */
export function migrateLegacyProductivityData(): number {
  if (localStorage.getItem(MIGRATION_KEY)) return 0;
  if (loadProductivityEvents({ limit: 1 }).length) {
    localStorage.setItem(MIGRATION_KEY, "1");
    return 0;
  }

  const events: ProductivityEvent[] = [];
  for (const task of loadTasks({ includeDone: true })) {
    events.push({
      id: `migration-task-created-${task.id}`,
      type: "task_created",
      at: task.createdAt,
      entityType: "task",
      entityId: task.id,
      taskId: task.id,
      goalId: task.goalId,
      summary: task.title,
      source: "migration",
    });
    if (task.status === "done" && task.resolvedAt) {
      events.push({
        id: `migration-task-completed-${task.id}`,
        type: "task_completed",
        at: task.resolvedAt,
        entityType: "task",
        entityId: task.id,
        taskId: task.id,
        goalId: task.goalId,
        summary: task.title,
        outcome: "completed",
        source: "migration",
      });
    }
  }
  for (const session of loadFocusSessions()) {
    events.push({
      id: `migration-focus-started-${session.id}`,
      type: "focus_started",
      at: session.startedAt,
      entityType: "focus",
      entityId: session.id,
      taskId: session.linkedTaskId,
      goalId: session.linkedGoalId,
      summary: session.goal,
      source: "migration",
      metadata: { plannedMinutes: session.plannedMinutes },
    });
    if (session.endedAt && session.result) {
      events.push({
        id: `migration-focus-finished-${session.id}`,
        type: "focus_finished",
        at: session.endedAt,
        entityType: "focus",
        entityId: session.id,
        taskId: session.linkedTaskId,
        goalId: session.linkedGoalId,
        summary: session.goal,
        outcome: session.result,
        source: "migration",
      });
    }
  }
  if (events.length) importProductivityEvents(events);
  localStorage.setItem(MIGRATION_KEY, "1");
  return events.length;
}

export function resetProductivityMigrationForTests(): void {
  localStorage.removeItem(MIGRATION_KEY);
}
