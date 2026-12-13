import JSZip from "jszip";
import { createServiceClient, loadAgentConnection } from '../agent/serviceClient';
import { loadSettings, saveSettings, defaultSettings } from "../settings/appSettings";
import { loadChatHistory, saveChatHistory } from "../chat/chatHistory";
import {
  loadUserMemory,
  loadUserMemorySummaries,
  clearUserMemory,
  importUserMemoryFacts,
  type UserMemoryFact,
} from "../memory/userMemory";
import {
  loadEpisodes,
  loadOpenLoops,
  clearEpisodicMemory,
  addEpisodes,
  addOpenLoops,
} from "../memory/episodicMemory";
import { loadRelationship } from "../character/relationship";
import { loadMood, saveMood, type CharacterMood } from "../character/mood";
import { loadAriSelfMemory } from "../character/selfMemory";
import { loadRagChunks, clearRagChunks } from "../rag/ragStore";
import { loadPreferenceRules, savePreferenceRules } from "../memory/userPreferenceRules";
import { loadFocusSessions, importFocusSessions, invalidateFocusSessionCache } from "../character/focusSession";
import { invalidateGoalCache } from '../tasks/goalLedger';
import { loadTasks, invalidateTaskCache } from "../tasks/taskStore";
import { loadProjectBinders } from "../character/projectBinder";
import { loadPomodoroState } from "../character/pomodoro";
import { APP_VERSION } from "./appVersion";
import type { UserMemorySummary } from "../memory/userMemory";
import { loadSharedReferences, restoreSharedReferences, clearSharedReferences } from "../memory/sharedReferences";
import { loadDialogueReviews, restoreDialogueReviews, clearDialogueReviews, isDialogueCollectionEnabled, setDialogueCollectionEnabled } from "../evaluation/dialogueReviews";
import { importMemorySummaries } from "../memory/userMemory";
import {
  importDailyPlans,
  loadDailyPlans,
  invalidateDailyPlanCache,
} from "../productivity/dailyPlanStore";
import {
  importHabits,
  loadHabitChecks,
  loadHabits,
  invalidateHabitCache,
} from "../productivity/habitStore";
import {
  importProductivityEvents,
  loadProductivityEvents,
} from "../memory/activityTimeline";

export const BACKUP_SCHEMA_VERSION = 3;

export type BackupManifest = {
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  includesEmbeddings: boolean;
};

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function exportAriData(
  includeEmbeddings = false,
): Promise<void> {
  const settings = loadSettings();
  const { gigaChatScope: _scope, ...settingsWithoutSecrets } = settings;

  const manifest: BackupManifest = {
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: APP_VERSION,
    exportedAt: new Date().toISOString(),
    includesEmbeddings: includeEmbeddings,
  };

  const zip = new JSZip();
  if (loadAgentConnection().token) zip.file('agent-services.json', JSON.stringify(await createServiceClient().snapshot()));
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  zip.file("settings.json", JSON.stringify(settingsWithoutSecrets, null, 2));
  zip.file("chat-history.json", JSON.stringify(loadChatHistory(), null, 2));
  zip.file("companion-state.json", JSON.stringify({ sharedReferences: loadSharedReferences(), dialogueReviews: loadDialogueReviews(), collectionEnabled: isDialogueCollectionEnabled() }, null, 2));

  const facts = await loadUserMemory();
  const summaries = await loadUserMemorySummaries();
  zip.file(
    "long-term-memory.json",
    JSON.stringify({ facts, summaries }, null, 2),
  );

  zip.file("episodic-memory.json", JSON.stringify(await loadEpisodes(), null, 2));
  zip.file("tasks.json", JSON.stringify(loadTasks({ includeDone: true }), null, 2));
  zip.file(
    "unfinished-threads.json",
    JSON.stringify(await loadOpenLoops(true), null, 2),
  );
  zip.file("relationship.json", JSON.stringify(loadRelationship(), null, 2));
  zip.file("mood.json", JSON.stringify(loadMood(), null, 2));
  zip.file("feedback.json", JSON.stringify(loadAriSelfMemory(), null, 2));
  zip.file(
    "preference-rules.json",
    JSON.stringify(loadPreferenceRules(), null, 2),
  );
  zip.file(
    "focus-sessions.json",
    JSON.stringify(loadFocusSessions(), null, 2),
  );
  zip.file("backlog.json", JSON.stringify([], null, 2));
  zip.file("inbox.json", JSON.stringify([], null, 2));
  zip.file(
    "project-binders.json",
    JSON.stringify(
      {
        projects: loadProjectBinders(),
        activeId: localStorage.getItem("desktop-character.project-binder.active.v1"),
      },
      null,
      2,
    ),
  );
  zip.file("pomodoro.json", JSON.stringify(loadPomodoroState(), null, 2));
  zip.file("daily-plans.json", JSON.stringify(loadDailyPlans(), null, 2));
  zip.file(
    "habits.json",
    JSON.stringify({ habits: loadHabits({ includeInactive: true }), checks: loadHabitChecks() }, null, 2),
  );
  zip.file(
    "productivity-events.json",
    JSON.stringify(loadProductivityEvents({ limit: 1_000 }), null, 2),
  );

  const ragChunks = await loadRagChunks();
  zip.file(
    "rag-metadata.json",
    JSON.stringify(
      ragChunks.map(({ id, source, text, createdAt }) => ({
        id,
        source,
        text,
        createdAt,
      })),
      null,
      2,
    ),
  );

  if (includeEmbeddings) {
    zip.file("rag-embeddings.json", JSON.stringify(ragChunks, null, 2));
  }

  const date = new Date().toISOString().slice(0, 10);
  const blob = await zip.generateAsync({ type: "blob" });
  downloadBlob(blob, `ari-backup-${date}.zip`);
}

export async function importAriData(
  file: File,
  options: { reindexRag?: boolean } = {},
): Promise<string[]> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const warnings: string[] = [];
  window.dispatchEvent(new Event('ari-agent-reset-start'));
  const serviceSnapshot = await zip.file('agent-services.json')?.async('string');
  if (serviceSnapshot) {
    if (!loadAgentConnection().token) throw new Error('Для восстановления памяти и планов сначала подключи сервисы');
    await createServiceClient().restore(JSON.parse(serviceSnapshot));
    localStorage.setItem('desktop-character.service-migration.v1', loadAgentConnection().url);
  } else {
    localStorage.removeItem('desktop-character.service-migration.v1');
    if (loadAgentConnection().token) warnings.push('В старой копии нет сервисного snapshot: записи legacy будут добавлены к текущим данным сервисов.');
  }

  const manifestRaw = await zip.file("manifest.json")?.async("string");
  if (manifestRaw) {
    const manifest = JSON.parse(manifestRaw) as BackupManifest;
    if (manifest.schemaVersion > BACKUP_SCHEMA_VERSION) {
      warnings.push(
        "Резервная копия создана более новой версией Ari. Импорт может быть неполным.",
      );
    }
  }

  const settingsRaw = await zip.file("settings.json")?.async("string");
  if (settingsRaw) {
    saveSettings({ ...defaultSettings, ...JSON.parse(settingsRaw) });
  }

  const historyRaw = await zip.file("chat-history.json")?.async("string");
  if (historyRaw) {
    saveChatHistory(JSON.parse(historyRaw));
  }
  const companionRaw = await zip.file("companion-state.json")?.async("string");
  if (companionRaw) {
    const companion = JSON.parse(companionRaw) as { sharedReferences?: unknown; dialogueReviews?: unknown; collectionEnabled?: boolean };
    restoreSharedReferences(companion.sharedReferences);
    restoreDialogueReviews(companion.dialogueReviews);
    setDialogueCollectionEnabled(companion.collectionEnabled !== false);
  } else { clearSharedReferences(); clearDialogueReviews(); }

  const memoryRaw = await zip.file("long-term-memory.json")?.async("string");
  if (memoryRaw) {
    await clearUserMemory();
    const { facts, summaries } = JSON.parse(memoryRaw) as {
      facts: Array<Partial<UserMemoryFact>>;
      summaries: unknown[];
    };
    if (facts?.length) {
      await importUserMemoryFacts(facts);
    }
    if (summaries?.length) {
      await importMemorySummaries(summaries as UserMemorySummary[]);
    }
  }

  const focusRaw = await zip.file("focus-sessions.json")?.async("string");
  if (focusRaw) {
    const sessions = JSON.parse(focusRaw) as ReturnType<typeof loadFocusSessions>;
    if (sessions.length) {
      importFocusSessions(sessions);
    }
  }

  const tasksRaw = await zip.file("tasks.json")?.async("string");
  const backlogRaw = await zip.file("backlog.json")?.async("string");
  const inboxRaw = await zip.file("inbox.json")?.async("string");
  const threadsRaw = await zip.file("unfinished-threads.json")?.async("string");

  if (tasksRaw) {
    localStorage.setItem("desktop-character.tasks.v1", tasksRaw);
    localStorage.setItem("desktop-character.tasks-migrated.v1", "1");
    invalidateTaskCache();
  }

  if (!tasksRaw && (backlogRaw || inboxRaw || threadsRaw)) {
    localStorage.removeItem("desktop-character.tasks-migrated.v1");
  }

  if (backlogRaw) {
    localStorage.setItem(
      "desktop-character.ari-backlog.v1",
      backlogRaw,
    );
  }

  if (inboxRaw) {
    localStorage.setItem("desktop-character.ari-inbox.v1", inboxRaw);
  }

  const binderRaw = await zip.file("project-binders.json")?.async("string");
  if (binderRaw) {
    const parsed = JSON.parse(binderRaw) as {
      projects?: unknown[];
      activeId?: string | null;
    };
    if (parsed.projects) {
      localStorage.setItem(
        "desktop-character.project-binder.v1",
        JSON.stringify(parsed.projects),
      );
    }
    if (parsed.activeId) {
      localStorage.setItem(
        "desktop-character.project-binder.active.v1",
        parsed.activeId,
      );
    }
  }

  const pomodoroRaw = await zip.file("pomodoro.json")?.async("string");
  if (pomodoroRaw) {
    localStorage.setItem("desktop-character.pomodoro.v1", pomodoroRaw);
  }

  const dailyPlansRaw = await zip.file("daily-plans.json")?.async("string");
  if (dailyPlansRaw) {
    importDailyPlans(JSON.parse(dailyPlansRaw));
  }

  const habitsRaw = await zip.file("habits.json")?.async("string");
  if (habitsRaw) {
    const parsed = JSON.parse(habitsRaw) as {
      habits?: ReturnType<typeof loadHabits>;
      checks?: ReturnType<typeof loadHabitChecks>;
    };
    importHabits(parsed.habits ?? [], parsed.checks ?? []);
  }

  const productivityRaw = await zip.file("productivity-events.json")?.async("string");
  if (productivityRaw) {
    importProductivityEvents(JSON.parse(productivityRaw));
  }

  const episodesRaw = await zip.file("episodic-memory.json")?.async("string");
  if (episodesRaw) {
    await clearEpisodicMemory();
    const episodes = JSON.parse(episodesRaw) as Array<{
      title: string;
      text: string;
    }>;
    if (episodes.length) await addEpisodes(episodes);
  }

  if (threadsRaw && !tasksRaw) {
    const loops = JSON.parse(threadsRaw) as Array<{
      text: string;
      dueAt?: number;
    }>;
    if (loops.length) await addOpenLoops(loops);
  }

  const relationshipRaw = await zip.file("relationship.json")?.async("string");
  if (relationshipRaw) {
    localStorage.setItem(
      "desktop-character.ari-relationship.v1",
      relationshipRaw,
    );
  }

  const moodRaw = await zip.file("mood.json")?.async("string");
  if (moodRaw) {
    saveMood(JSON.parse(moodRaw) as CharacterMood);
  }

  const feedbackRaw = await zip.file("feedback.json")?.async("string");
  if (feedbackRaw) {
    localStorage.setItem(
      "desktop-character.ari-self-memory.v1",
      feedbackRaw,
    );
  }

  const rulesRaw = await zip.file("preference-rules.json")?.async("string");
  if (rulesRaw) {
    savePreferenceRules(JSON.parse(rulesRaw));
  }

  const ragRaw = await zip.file("rag-metadata.json")?.async("string");
  const embeddingsRaw = await zip.file("rag-embeddings.json")?.async("string");
  if (embeddingsRaw && !options.reindexRag) {
    warnings.push(
      "RAG-векторы не импортированы. Включите reindex или добавьте файлы заново.",
    );
  } else if (options.reindexRag && ragRaw) {
    warnings.push(
      "Метаданные RAG импортированы. Запустите переиндексацию в настройках.",
    );
  }

  window.dispatchEvent(new Event('ari-agent-history-restored'));
  return warnings;
}

export async function resetOnlyMemory(): Promise<void> {
  window.dispatchEvent(new Event('ari-agent-reset-start'));
  if (loadAgentConnection().token) {
    const client = createServiceClient(); const state = await client.snapshot();
    await client.restore({ ...state, memory: { version: 1, nodes: [], edges: [], receipts: {} } });
  }
  await clearUserMemory();
  await clearEpisodicMemory();
}

export async function resetOnlyRag(): Promise<void> {
  await clearRagChunks();
}

export function resetRelationshipAndMood(): void {
  localStorage.removeItem("desktop-character.ari-relationship.v1");
  localStorage.removeItem("desktop-character.ari-mood.v1");
}

export async function resetAllLocalData(): Promise<void> {
  window.dispatchEvent(new Event('ari-agent-reset-start'));
  if (loadAgentConnection().token) await createServiceClient().restore({
    memory: { version: 1, nodes: [], edges: [], receipts: {} },
    productivity: { version: 1, entities: [], timer: null, sessions: [], events: [], receipts: {} },
  });
  localStorage.removeItem('desktop-character.service-migration.v1');
  clearSharedReferences(); clearDialogueReviews();
  await resetOnlyMemory();
  await resetOnlyRag();
  resetRelationshipAndMood();
  saveChatHistory([]);
  saveSettings(defaultSettings);
  localStorage.removeItem("desktop-character.ari-self-memory.v1");
  localStorage.removeItem("desktop-character.user-preference-rules.v1");
  localStorage.removeItem("desktop-character.work-sessions.v1");
  localStorage.removeItem("desktop-character.tasks.v1");
  localStorage.removeItem("desktop-character.tasks-migrated.v1");
  localStorage.removeItem("desktop-character.ari-memory-inbox.v1");
  localStorage.removeItem("desktop-character.daily-plans.v1");
  localStorage.removeItem("desktop-character.habits.v1");
  localStorage.removeItem("desktop-character.habit-checks.v1");
  localStorage.removeItem("desktop-character.habit-reminders.v1");
  localStorage.removeItem("desktop-character.productivity-events.v2");
  for (const key of ['desktop-character.goals.v1', 'desktop-character.focus-sessions.v2', 'desktop-character.active-focus-session.v1']) localStorage.removeItem(key);
  invalidateTaskCache(); invalidateGoalCache(); invalidateFocusSessionCache(); invalidateDailyPlanCache(); invalidateHabitCache();
  if (loadAgentConnection().token) localStorage.setItem('desktop-character.service-migration.v1', loadAgentConnection().url);
  window.dispatchEvent(new Event('ari-agent-history-restored'));
  window.dispatchEvent(new Event('ari-agent-data-changed'));
}

export async function backupBeforeUpdate(): Promise<void> {
  await exportAriData(false);
}
