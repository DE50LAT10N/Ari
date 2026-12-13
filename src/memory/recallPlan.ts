import type { ChatMessage } from "../types/chat";
import type { UserMemoryFact, UserMemorySummary } from "./userMemory";
import type { MemoryEpisode, OpenLoop } from "./episodicMemory";
import { overlapScore, queryWordSet } from "./memoryScoring";

export type RecallPurpose = "none" | "answer" | "preference" | "shared_history" | "continuation" | "initiative";
export type RecallPlan = {
  purpose: RecallPurpose;
  query: string;
  factLimit: number;
  episodeLimit: number;
  summaryLimit: number;
  includeTasks: boolean;
  rationale: string;
};

export function buildRecallPlan(input: {
  message: string; history: readonly ChatMessage[]; proactive?: boolean; anchor?: string;
}): RecallPlan {
  const text = input.message.trim();
  const recall = /(?:помнишь|напомни|что я (?:люблю|предпочитаю|говорил|рассказывал)|како[йеую]+ .*я (?:люблю|предпочитаю)|как мы (?:назвали|придумали)|ты помнишь|как зовут мо|как называется мо)/iu.test(text);
  const shared = /(?:как мы (?:это |его |её )?назвали|наш(?:а|у|е|и|ей|его|ем|их).*?(?:истори|эпизод|шутк|прозвищ)|помнишь.*(?:шутк|прозвищ))/iu.test(text);
  const tiny = /^(?:спасибо|ага|угу|ок(?:ей)?|понятно|хаха|да|нет)[.!? ]*$/iu.test(text);
  const previous = input.history.filter(message => message.role === "user" && message.content.trim() !== text).slice(-2).map(message => message.content);
  const followup = !tiny && /^(?:а (?:это|он|она|с этим|как)|и что|а дальше|продолжи|ещё|еще)/iu.test(text);
  const technicalStandalone = /(?:typescript|react|rust|tauri|\bapi\b|функци|ошибк|код|сборк)/iu.test(text) && !/(?:мой|моей|моего|моя|наш|у меня|проект)/iu.test(text);
  const purpose: RecallPurpose = input.proactive ? "initiative" : tiny || !text || (technicalStandalone && !recall) ? "none" : shared ? "shared_history" : recall ? "answer" : followup ? "continuation" : "preference";
  const query = purpose === "none" ? "" : input.proactive ? input.anchor?.trim() || text :
    [...new Set([text, ...(followup || (recall && text.length < 40) ? [input.anchor, ...previous].filter((value): value is string => Boolean(value && value !== text)) : [])])].join("\n").slice(0, 1200);
  return {
    purpose, query,
    factLimit: purpose === "none" ? 0 : purpose === "answer" ? 6 : purpose === "shared_history" ? 1 : 3,
    episodeLimit: purpose === "shared_history" ? 3 : purpose === "continuation" ? 2 : purpose === "none" ? 0 : 1,
    summaryLimit: purpose === "answer" ? 2 : 0,
    includeTasks: purpose !== "none" && /(?:задач|план|напомин|проект|срок)/iu.test(text),
    rationale: { none: "Нет повода извлекать личную память", answer: "Прямой вопрос о пользователе", preference: "Уместные предпочтения как фон", shared_history: "Общая история или шутка", continuation: "Продолжение текущей нити", initiative: "Только связь с текущим поводом инициативы" }[purpose],
  };
}

function diverse<T>(items: readonly T[], textOf: (item: T) => string, query: string, limit: number, recent: readonly string[], skipRecent = false): T[] {
  const words = queryWordSet(query);
  const candidates = items.map((item, index) => ({ item, text: textOf(item), score: overlapScore(textOf(item), words) + 0.5 / (index + 1) }));
  const selected: T[] = [];
  const texts: string[] = [];
  const similarity = (a: string, b: string) => {
    const left = queryWordSet(a), right = queryWordSet(b);
    if (!left.size || !right.size) return 0;
    return [...left].filter(word => right.has(word)).length / Math.max(left.size, right.size);
  };
  while (candidates.length && selected.length < limit) {
    candidates.sort((a, b) => {
      const score = (entry: typeof a) => entry.score - Math.max(0, ...recent.map(reply => similarity(entry.text, reply))) * 2 - Math.max(0, ...texts.map(text => similarity(entry.text, text))) * 2;
      return score(b) - score(a);
    });
    const candidate = candidates.shift()!;
    if (skipRecent && recent.some(reply => similarity(candidate.text, reply) >= 0.6)) continue;
    if (texts.some(text => similarity(text, candidate.text) >= 0.8)) continue;
    selected.push(candidate.item); texts.push(candidate.text);
  }
  return selected;
}

export function selectRecallContext(plan: RecallPlan, input: {
  facts: UserMemoryFact[]; summaries: UserMemorySummary[]; episodes: MemoryEpisode[]; openLoops: OpenLoop[];
}, recentReplies: readonly string[] = []) {
  const recent = plan.purpose === "answer" || plan.purpose === "shared_history" ? [] : recentReplies;
  return {
    facts: diverse(input.facts.filter(fact => !fact.supersededAt), fact => fact.text, plan.query, plan.factLimit, recent, plan.purpose === "initiative"),
    summaries: input.summaries.slice(0, plan.summaryLimit),
    episodes: diverse(input.episodes, episode => `${episode.title} ${episode.text}`, plan.query, plan.episodeLimit, recent, plan.purpose === "initiative"),
    openLoops: plan.includeTasks ? input.openLoops : [],
  };
}
