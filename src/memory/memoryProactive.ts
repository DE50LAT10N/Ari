import type { AppSettings } from "../settings/appSettings";
import { wasMemoryCallbackSent } from "./memoryCallbackHistory";
import { overlapScore, queryWordSet } from "./memoryScoring";
import { buildRecallPlan, selectRecallContext } from "./recallPlan";
import {
  selectUserMemoryContext,
  type UserMemoryFact,
} from "./userMemory";
import { selectOpenTaskContext } from "../tasks/taskStore";
import {
  selectEpisodicContext,
  type MemoryEpisode,
} from "./episodicMemory";
import { canUseInitiativeKind } from "../character/initiativeKinds";
import { getActiveFocusSession } from "../character/focusSession";
import {
  buildProactiveInitiativePackage,
  type MemorySnippet,
  type ProactiveInitiativePackage,
  type ProactivePackageOptions,
} from "../character/initiativeContext";

export type { MemorySnippet };

export function pickMemorySnippet(
  facts: UserMemoryFact[],
  episodes: MemoryEpisode[],
  openTasks: ReturnType<typeof selectOpenTaskContext>,
  query: string,
  now = Date.now(),
): MemorySnippet | null {
  const words = queryWordSet(query);
  const scoreText = (text: string): number => {
    return wasMemoryCallbackSent(text, now) ? 0 : overlapScore(text, words);
  };

  const rankedFacts = facts
    .filter((entry) => !entry.supersededAt && entry.text.length >= 8)
    .map((fact) => ({ fact, score: scoreText(fact.text) }))
    .sort((left, right) => right.score - left.score);
  if (rankedFacts[0]?.score > 0) {
    const best = rankedFacts[0];
    if (best) {
      return { text: best.fact.text, kind: "fact" };
    }
  }

  const rankedEpisodes = episodes
    .map((episode) => ({
      episode,
      score: scoreText(`${episode.title}: ${episode.text}`),
    }))
    .sort((left, right) => right.score - left.score);
  if (rankedEpisodes[0]?.score > 0) {
    const best = rankedEpisodes[0];
    return {
      text: `${best.episode.title}: ${best.episode.text}`.slice(0, 240),
      kind: "episode",
    };
  }

  const loop = openTasks
    .filter(task => scoreText(task.notes ?? task.title) > 0)
    .sort((left, right) => scoreText(right.notes ?? right.title) - scoreText(left.notes ?? left.title))[0];
  if (loop) {
    return { text: loop.notes ?? loop.title, kind: "loop" };
  }

  return null;
}

export async function buildMemoryCallbackPackage(
  settings: AppSettings,
  queryHint = "",
  bundleOptions: ProactivePackageOptions = {},
): Promise<ProactiveInitiativePackage | null> {
  if (!settings.userMemoryEnabled || !canUseInitiativeKind("memory_callback")) {
    return null;
  }

  const query =
    queryHint.trim() ||
    bundleOptions.recentUserMessage?.trim() || bundleOptions.conversationTopics?.[0]?.trim() || "";
  if (!query) return null;
  const plan = buildRecallPlan({ message: query, history: [], proactive: true, anchor: query });

  const [{ facts, summaries }, episodic] = await Promise.all([
    selectUserMemoryContext(query, 6, 2, settings),
    selectEpisodicContext(query, settings),
  ]);

  const selected = selectRecallContext(plan, { facts, summaries, episodes: episodic.episodes, openLoops: [] },
    bundleOptions.recentChatTurns?.filter(turn => turn.role === "assistant").slice(-5).map(turn => turn.content));
  const snippet = pickMemorySnippet(
    selected.facts,
    selected.episodes,
    plan.includeTasks ? selectOpenTaskContext(query) : [],
    query,
  );
  if (!snippet) {
    return null;
  }

  return buildProactiveInitiativePackage(settings, "memory_callback", {
    ...bundleOptions,
    memorySnippet: snippet,
  });
}

export function buildDistractionPackage(
  settings: AppSettings,
  input: {
    app: string;
    title?: string;
    interruptionCount?: number;
    distractionCountToday?: number;
  },
  bundleOptions: ProactivePackageOptions = {},
): ProactiveInitiativePackage | null {
  if (!canUseInitiativeKind("distraction_nudge")) {
    return null;
  }

  const session = getActiveFocusSession();
  const place = [input.app, input.title].filter(Boolean).join(" — ");

  return buildProactiveInitiativePackage(settings, "distraction_nudge", {
    ...bundleOptions,
    distractionPlace: [
      place.slice(0, 120),
      session?.goal ? `Цель фокуса: «${session.goal.slice(0, 120)}».` : "",
      input.distractionCountToday && input.distractionCountToday > 1
        ? `Это уже ${input.distractionCountToday}-я отвлечка на ${input.app} сегодня.`
        : "",
      input.interruptionCount && input.interruptionCount > 2
        ? `Прерываний в сессии: ${input.interruptionCount}.`
        : "",
    ]
      .filter(Boolean)
      .join(" "),
  });
}
