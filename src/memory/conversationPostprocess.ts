import { completeLlmJson } from "../llm/llmClient";
import type { AppSettings } from "../settings/appSettings";
import type { ChatMessage } from "../types/chat";
import type { OpenLoop } from "./episodicMemory";
import type { ExtractedMemoryFact } from "./memoryExtractor";

type ConversationPostprocessResponse = {
  facts?: unknown;
  episode?: unknown;
  openLoops?: unknown;
  resolvedLoopIds?: unknown;
};

export type ConversationPostprocessResult = {
  facts: ExtractedMemoryFact[];
  episode: { title: string; text: string; evidence?: string } | null;
  openLoops: Array<{ text: string; dueAt?: number; confidence?: number; evidence?: string }>;
  resolvedLoopIds: string[];
};

function sourceEvidence(value: unknown, userMessage: string): string | null {
  if (!value || typeof value !== "object") return null;
  const evidence = (value as Record<string, unknown>).evidence;
  if (typeof evidence !== "string" || evidence.trim().length < 4) return null;
  const normalize = (text: string) => text.normalize("NFKC").replace(/\s+/g, " ").trim().toLowerCase();
  return normalize(userMessage).includes(normalize(evidence)) ? evidence.trim() : null;
}

function parseFacts(value: unknown, userMessage: string): ExtractedMemoryFact[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .flatMap((entry): ExtractedMemoryFact[] => {
      if (!entry || typeof entry !== "object") {
        return [];
      }
      const fact = entry as Record<string, unknown>;
      const evidence = sourceEvidence(fact, userMessage);
      // A model's own reply or a recalled fact cannot establish a user fact.
      if (!evidence) {
        return [];
      }
      if (typeof fact.text !== "string") {
        return [];
      }
      const importance =
        fact.importance === "trivial" ||
        fact.importance === "useful" ||
        fact.importance === "important" ||
        fact.importance === "core"
          ? fact.importance
          : "useful";
      if (importance === "trivial") {
        return [];
      }
      return [
        {
          text: fact.text.trim(),
          evidence,
          importance,
          confidence:
            typeof fact.confidence === "number"
              ? Math.max(0.1, Math.min(1, fact.confidence))
              : 0.7,
        },
      ];
    })
    .filter(({ text }) => Boolean(text))
    .slice(0, 5);
}

function parseEpisode(
  value: unknown,
  userMessage: string,
): ConversationPostprocessResult["episode"] {
  if (
    !sourceEvidence(value, userMessage) || !value ||
    typeof value !== "object" ||
    typeof (value as { title?: unknown }).title !== "string" ||
    typeof (value as { text?: unknown }).text !== "string"
  ) {
    return null;
  }

  const episode = {
    evidence: sourceEvidence(value, userMessage) ?? undefined,
    title: (value as { title: string }).title.trim(),
    text: (value as { text: string }).text.trim(),
  };
  return episode.text ? episode : null;
}

function parseOpenLoops(
  value: unknown,
  userMessage: string,
): ConversationPostprocessResult["openLoops"] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((entry) => {
    if (
      !sourceEvidence(entry, userMessage) || !entry ||
      typeof entry !== "object" ||
      typeof (entry as { text?: unknown }).text !== "string"
    ) {
      return [];
    }

    const rawDueAt = (entry as { dueAt?: unknown }).dueAt;
    const parsedDueAt =
      typeof rawDueAt === "string"
        ? Date.parse(rawDueAt)
        : typeof rawDueAt === "number"
          ? rawDueAt
          : NaN;
    const rawConfidence = (entry as { confidence?: unknown }).confidence;
    const confidence =
      typeof rawConfidence === "number"
        ? Math.max(0.1, Math.min(1, rawConfidence))
        : undefined;

    return [
      {
        text: (entry as { text: string }).text.trim(),
        evidence: sourceEvidence(entry, userMessage) ?? undefined,
        dueAt: Number.isFinite(parsedDueAt) ? parsedDueAt : undefined,
        confidence,
      },
    ];
  }).filter(({ text }) => Boolean(text));
}

function parseResolvedLoopIds(value: unknown, userMessage: string, existingLoops: OpenLoop[]): string[] {
  if (!Array.isArray(value)) return [];
  const knownIds = new Set(existingLoops.map(loop => loop.id));
  return [...new Set(value.flatMap(entry => {
    if (!sourceEvidence(entry, userMessage) || typeof entry.id !== "string" || !knownIds.has(entry.id)) return [];
    return [entry.id as string];
  }))];
}

export async function postprocessConversationMemory(
  userMessage: string,
  assistantReply: string,
  existingLoops: OpenLoop[],
  settings: AppSettings,
): Promise<ConversationPostprocessResult> {
  const response = await completeLlmJson<ConversationPostprocessResponse>(
    [
      {
        role: "system",
        content: [
          "Extract durable user memory and episodic conversation updates in one pass.",
          "Write fact text, episode title/text, and loop text in the language of User message (Russian for Russian input). Never translate Russian facts into English. Evidence remains an exact original quote.",
          "Preserve negation, scope, and explicit change markers such as теперь or больше не in fact text. Do not drop qualifiers such as only in coffee or only with meat.",
          "facts: stable facts about the user such as preferences, habits, work style, long-term goals, projects, constraints, or explicit remember requests.",
          "Every fact must include evidence: an exact quote from User message supporting that fact. Ari reply is context only, never evidence about the user. Do not turn Ari's suggestions, recalled memories, or assumptions into user facts.",
          "An episode must describe a new event confirmed by the user, not Ari claiming success or retelling an old memory. Open loops must originate from the user's explicit intention, never from an unsolicited suggestion by Ari.",
          "Every episode and openLoop must also include evidence: an exact quote from User message confirming the new event or intention. Without such evidence return null episode or no loop. Social events and shared jokes may be meaningful episodes too; do not restrict episodes to productivity.",
          "Do not save passwords, keys, addresses, payment data, medical data, or one-off tasks without reusable meaning.",
          "importance must be trivial, useful, important, or core. Return trivial only when it should be discarded.",
          "episode: save only if a concrete shared event happened: solved a problem, made a decision, started or finished meaningful work.",
          "openLoops: promises, plans, questions, reminders, or checks that are reasonable to revisit later.",
          "dueAt must be an ISO 8601 local datetime only when the user gave a time or asked for a reminder. Do not invent due dates.",
          "resolvedLoopIds: objects with id and evidence (exact user quote), existing loop ids only when the user explicitly reported a result or cancelled the loop.",
          'Return strict JSON: {"facts":[{"text":"","evidence":"exact user quote","importance":"useful","confidence":0.8}],"episode":{"title":"","text":"","evidence":"exact user quote"}|null,"openLoops":[{"text":"","evidence":"exact user quote","dueAt":null,"confidence":0.7}],"resolvedLoopIds":[{"id":"existing id","evidence":"exact user quote"}]}.',
          "If nothing should be saved, return empty arrays and null episode.",
        ].join("\n"),
      },
      {
        role: "user",
        content: [
          `User message:\n${userMessage}`,
          `Ari reply:\n${assistantReply}`,
          `Local date/time:\n${new Date().toString()}`,
          "Existing open loops:",
          existingLoops.length
            ? existingLoops.map(({ id, text }) => `${id}: ${text}`).join("\n")
            : "none",
        ].join("\n\n"),
      },
    ] satisfies ChatMessage[],
    settings,
    650,
    "memoryExtraction",
  );

  return {
    facts: parseFacts(response.facts, userMessage),
    episode: parseEpisode(response.episode, userMessage),
    openLoops: parseOpenLoops(response.openLoops, userMessage),
    resolvedLoopIds: parseResolvedLoopIds(response.resolvedLoopIds, userMessage, existingLoops),
  };
}
