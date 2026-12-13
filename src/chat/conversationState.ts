import type { ChatMessage } from "../types/chat";
import { classifyResponseMode, type ResponseMode } from "../character/responseModes";

export type ConversationState = {
  mode: ResponseMode;
  topicAnchor?: string;
  topicStart: number;
  hasTopicBoundary: boolean;
  noAdvice: boolean;
  releasedTask: boolean;
};

const SWITCH = /(?:сменим тему|другая тема|поговорим о другом|забудем про работу|хватит про работу|с работой закончили|давай просто поболтаем)/iu;
const NO_ADVICE = /(?:без советов|советы (?:сейчас )?не нужны|советов не (?:надо|нужно)|не советуй|не (?:надо|нужно|хочу) советов|просто (?:побудь|побудем|поболтаем|хочу компании))/iu;
const HELP = /(?:теперь (?:помоги|подскажи)|нужен совет|нужны советы|можешь посоветовать|дай совет|помоги|покажи (?:код|решение)|объясни (?:код|ошибку)|как (?:исправить|реализовать|сделать))/iu;

/** Replayed from canonical chat history, so reloads, branches and retries agree.
 * No generated assistant text establishes user intentions or topic boundaries.
 */
export function deriveConversationState(history: readonly ChatMessage[]): ConversationState {
  const state: ConversationState = { mode: "casual", topicStart: 0, hasTopicBoundary: false, noAdvice: false, releasedTask: false };
  history.forEach((message, index) => {
    if (message.role !== "user") return;
    const text = message.content.trim();
    if (!text) return;
    const intentText = text.replace(/```[\s\S]*?```|`[^`]*`|[«“"][^»”"]*[»”"]/gu, "");
    const switched = SWITCH.test(intentText);
    if (switched) {
      state.topicStart = index;
      state.hasTopicBoundary = true;
      state.topicAnchor = undefined;
      state.mode = "casual";
      state.releasedTask = true;
    }
    if (HELP.test(intentText)) { state.noAdvice = false; state.releasedTask = false; }
    if (NO_ADVICE.test(intentText)) state.noAdvice = true;
    const mode = classifyResponseMode({ message: text });
    if (mode === "technical_help" && !switched && !state.noAdvice) state.releasedTask = false;
    if (mode !== "casual" || text.length >= 24 || switched) {
      state.mode = switched ? "casual" : mode;
      if (text.length >= 24 && !/^(?:спасибо|ага|понятно|продолжи|а дальше)/iu.test(text)) {
        state.topicAnchor = text.slice(0, 240);
      }
    }
  });
  return state;
}

export function describeConversationState(state: ConversationState): string {
  return [
    `Режим текущего разговора: ${state.mode}.`,
    state.topicAnchor ? `Текущий пользовательский якорь: ${state.topicAnchor}` : "",
    state.noAdvice ? "Пользователь просит общение без советов: не превращай реплику в план или задачу. Новая явная просьба о помощи может изменить это." : "",
    state.releasedTask ? "Пользователь отпустил прежнюю рабочую тему. Не возвращай её сам и не трактуй бытовые реплики как продолжение задачи." : "",
  ].filter(Boolean).join("\n");
}

export function suppressConversationAdvice(history: readonly ChatMessage[], options: {
  proactive?: boolean; proactiveReplyTone?: string; initiativeKind?: string;
}): boolean {
  return Boolean(options.proactive && deriveConversationState(history).noAdvice &&
    (options.proactiveReplyTone === "advice" || ["process_advice", "distraction_nudge", "break_suggestion"].includes(options.initiativeKind ?? "")));
}
