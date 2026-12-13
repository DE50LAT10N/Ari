import { loadAgentConnection, type ServiceClient } from './serviceClient';
import { loadUserMemory, loadUserMemorySummaries } from '../memory/userMemory';
import { loadEpisodes } from '../memory/episodicMemory';
import { loadTasks } from '../tasks/taskStore';
import { loadGoals } from '../tasks/goalLedger';
import { loadDailyPlans } from '../productivity/dailyPlanStore';
import { loadFocusSessions, getActiveFocusSession } from '../character/focusSession';
import { loadSharedReferences } from '../memory/sharedReferences';
import { loadHabits, loadHabitChecks } from '../productivity/habitStore';

const key = 'desktop-character.service-migration.v1';
// IDs and source history are preserved. No semantic classification is performed.
export async function importLegacyIntoServices(client: ServiceClient): Promise<void> {
  const endpoint = loadAgentConnection().url;
  if (localStorage.getItem(key) === endpoint) return;
  const [facts, episodes, summaries] = await Promise.all([loadUserMemory(), loadEpisodes(), loadUserMemorySummaries()]);
  const goals = loadGoals({ includeDone: true });
  const tasks = loadTasks({ includeDone: true });
  const now = Date.now();
  const nodes = [
    ...facts.map(fact => ({ ...fact, kind: 'fact', importance: fact.importance === 'important' ? 1 : 0.5, status: fact.supersededAt ? 'superseded' : 'active', evidence: fact.evidenceHistory ?? [], reason: 'Импортированная запись; приоритет ещё не пересмотрен агентом', legacy: fact })),
    ...episodes.map(episode => ({ ...episode, kind: 'episode', importance: 0.5, status: 'active', evidence: episode.evidenceHistory ?? [], reason: 'Импортированный эпизод', legacy: episode })),
    ...summaries.map(summary => ({ ...summary, kind: 'episode', importance: 0.5, status: 'active', evidence: [], reason: 'Импортированная сводка; исходные цитаты неизвестны', legacy: summary })),
    ...loadSharedReferences().map(reference => ({ ...reference, kind: 'shared_reference', text: `${reference.label}: ${reference.topic}`, importance: 0.5, status: reference.muted ? 'muted' : 'active', evidence: [{ quote: reference.sourceQuote, messageId: reference.messageId, observedAt: reference.createdAt }], reason: 'Импортированное общее название', legacy: reference })),
  ];
  const entities = [
    ...goals.map(goal => ({ ...goal, kind: 'goal', legacy: goal })),
    ...tasks.map(task => ({ ...task, kind: 'task', legacy: task, legacyKind: task.kind, reminderAt: task.lastRemindedAt ? undefined : task.dueAt, status: task.status === 'proposed' ? 'open' : task.status })),
    ...loadDailyPlans().map(plan => ({ ...plan, title: plan.intention ?? plan.date, kind: 'plan', status: plan.status === 'closed' ? 'done' : 'open', taskIds: plan.topTaskIds })),
    ...loadHabits().map(habit => ({ ...habit, kind: 'habit', status: habit.status === 'archived' ? 'dismissed' : habit.status, legacy: habit })),
    ...loadHabitChecks().map(check => ({ ...check, kind: 'reflection', title: `Отметка привычки: ${check.outcome}`, status: 'done', legacy: check })),
  ];
  const active = getActiveFocusSession();
  await client.importLegacy({ memory: { version: 1, nodes, edges: [], receipts: {} }, productivity: { version: 1, entities,
    sessions: loadFocusSessions().map(session => ({ ...session, status: session.endedAt ? 'completed' : 'stopped' })),
    timer: active ? { ...active, status: 'paused', phase: 'focus', remainingMs: Math.max(0, active.startedAt + active.plannedMinutes * 60000 - now),
      minutes: active.plannedMinutes, intention: active.goal } : null, events: [], receipts: {} } });
  localStorage.setItem(key, endpoint);
}
