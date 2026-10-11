import type { CharacterEmotion } from "../types/character";
import type { BondLevel } from "./relationship";

export type CharacterBeatTrigger =
  | "morning"
  | "work_start"
  | "focus_support"
  | "distraction"
  | "focus_completed"
  | "focus_partial"
  | "focus_abandoned"
  | "break"
  | "return"
  | "habit_reminder"
  | "habit_missed"
  | "evening";

export type CharacterBeatMotion =
  | "perk"
  | "nod"
  | "lean"
  | "sigh"
  | "celebrate"
  | "watch";

export type CharacterBeat = {
  id: string;
  trigger: CharacterBeatTrigger;
  minBond?: BondLevel;
  emotions: CharacterEmotion[];
  motion: CharacterBeatMotion;
  lines: string[];
  cooldownMs: number;
  silentAllowed: boolean;
};

export type CharacterBeatSelection = {
  beat: CharacterBeat;
  emotion: CharacterEmotion;
  line?: string;
  motionClass: string;
};

export type AccountabilityTone = "gentle" | "teasing" | "strict";

const HISTORY_KEY = "desktop-character.character-beats.v1";
const BOND_RANK: BondLevel[] = [
  "stranger",
  "acquaintance",
  "warming",
  "familiar",
  "close",
  "intimate",
];

const beats: CharacterBeat[] = [
  { id: "morning-ready", trigger: "morning", emotions: ["curious", "calm"], motion: "perk", lines: ["Утро. Назови три главных дела — и не пытайся протащить четвёртое.", "Я уже здесь. С чего сегодня нельзя соскочить?"], cooldownMs: 20 * 60 * 60_000, silentAllowed: false },
  { id: "work-start-quiet", trigger: "work_start", emotions: ["determined", "curious"], motion: "lean", lines: ["Цель вижу. Теперь один первый шаг, без героизма.", "Хорошо. Таймер идёт, отговорки временно не принимаю."], cooldownMs: 2 * 60 * 60_000, silentAllowed: false },
  { id: "focus-watch", trigger: "focus_support", emotions: ["calm", "pensive"], motion: "watch", lines: ["Работай. Я слежу только за ритмом.", "Темп нормальный. Не распыляйся."], cooldownMs: 25 * 60_000, silentAllowed: true },
  { id: "distraction-caught", trigger: "distraction", emotions: ["annoyed", "amused"], motion: "lean", lines: ["Я заметила манёвр. Возвращайся к шагу.", "Красивый побег. А теперь обратно."], cooldownMs: 12 * 60_000, silentAllowed: false },
  { id: "focus-win", trigger: "focus_completed", emotions: ["proud", "happy", "excited"], motion: "celebrate", lines: ["Вот. Это уже считается результатом.", "Готово. Можешь пять секунд выглядеть довольным."], cooldownMs: 30 * 60_000, silentAllowed: false },
  { id: "focus-partial", trigger: "focus_partial", emotions: ["pensive", "determined"], motion: "nod", lines: ["Не всё, но есть сдвиг. Зафиксируй остаток — и без тумана.", "Частично принято. Что именно осталось?"], cooldownMs: 20 * 60_000, silentAllowed: false },
  { id: "focus-failed", trigger: "focus_abandoned", emotions: ["annoyed", "empathetic"], motion: "sigh", lines: ["Сессия сорвалась. Не прячем: причина и новый срок.", "Ладно, не вышло. Но исчезнуть из задачи я тебе не дам."], cooldownMs: 30 * 60_000, silentAllowed: false },
  { id: "break-breathe", trigger: "break", emotions: ["happy", "calm"], motion: "sigh", lines: ["Перерыв заслужен. Встань и смени точку фокуса.", "Пять минут без экрана. Да, я серьёзно."], cooldownMs: 20 * 60_000, silentAllowed: false },
  { id: "return-close", trigger: "return", minBond: "familiar", emotions: ["happy", "shy"], motion: "perk", lines: ["Вернулся. Я сохранила нить разговора.", "А вот и ты. Продолжаем с того места, где бросили."], cooldownMs: 45 * 60_000, silentAllowed: true },
  { id: "habit-first", trigger: "habit_reminder", emotions: ["curious", "determined"], motion: "perk", lines: ["Привычка ждёт отметки. Сделано или называем честную причину?", "Проверка договорённости. Я слушаю только конкретный ответ."], cooldownMs: 25 * 60_000, silentAllowed: false },
  { id: "habit-second", trigger: "habit_missed", emotions: ["annoyed", "pensive"], motion: "lean", lines: ["Пропуск записан. Теперь без фокусов: что помешало?", "Сегодня мимо. Причину разберём, а не заметаем."], cooldownMs: 45 * 60_000, silentAllowed: false },
  { id: "evening-close", trigger: "evening", emotions: ["pensive", "calm"], motion: "sigh", lines: ["День закрываем фактами: что сделано, что перенесено, с чего начнём завтра.", "Вечерний разбор. Коротко и честно."], cooldownMs: 18 * 60 * 60_000, silentAllowed: false },
];

type BeatHistory = { recent: string[]; playedAt: Record<string, number> };

function loadHistory(): BeatHistory {
  try {
    const parsed = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "{}") as Partial<BeatHistory>;
    return {
      recent: Array.isArray(parsed.recent) ? parsed.recent.slice(0, 3) : [],
      playedAt: parsed.playedAt && typeof parsed.playedAt === "object" ? parsed.playedAt : {},
    };
  } catch {
    return { recent: [], playedAt: {} };
  }
}

function saveHistory(history: BeatHistory): void {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
}

function bondAllows(current: BondLevel, minimum?: BondLevel): boolean {
  return !minimum || BOND_RANK.indexOf(current) >= BOND_RANK.indexOf(minimum);
}

export function selectCharacterBeat(input: {
  trigger: CharacterBeatTrigger;
  bondLevel?: BondLevel;
  now?: number;
  random?: number;
  silent?: boolean;
}): CharacterBeatSelection | null {
  const now = input.now ?? Date.now();
  const bond = input.bondLevel ?? "acquaintance";
  const history = loadHistory();
  const candidates = beats.filter(
    (beat) =>
      beat.trigger === input.trigger &&
      bondAllows(bond, beat.minBond) &&
      (!input.silent || beat.silentAllowed) &&
      now - (history.playedAt[beat.id] ?? 0) >= beat.cooldownMs,
  );
  const fresh = candidates.filter((beat) => !history.recent.includes(beat.id));
  const pool = fresh.length ? fresh : candidates;
  if (!pool.length) return null;
  const random = Math.min(0.999_999, Math.max(0, input.random ?? Math.random()));
  const beat = pool[Math.floor(random * pool.length)];
  const emotion = beat.emotions[Math.floor(random * beat.emotions.length)] ?? beat.emotions[0];
  const line = input.silent
    ? undefined
    : beat.lines[Math.floor(random * beat.lines.length)] ?? beat.lines[0];
  saveHistory({
    recent: [beat.id, ...history.recent.filter((id) => id !== beat.id)].slice(0, 3),
    playedAt: { ...history.playedAt, [beat.id]: now },
  });
  return { beat, emotion, line, motionClass: `character-beat-${beat.motion}` };
}

export function applyAccountabilityTone(
  selection: CharacterBeatSelection,
  tone: AccountabilityTone,
): CharacterBeatSelection {
  if (!selection.line || tone === "teasing") return selection;
  if (selection.beat.trigger === "habit_reminder") {
    return {
      ...selection,
      line:
        tone === "gentle"
          ? "Небольшое напоминание о привычке. Уже сделано или сегодня нужен пропуск?"
          : "Проверка привычки. Ответ нужен конкретный: сделано, пропуск или причина.",
    };
  }
  if (selection.beat.trigger === "habit_missed") {
    return {
      ...selection,
      line:
        tone === "gentle"
          ? "Пропуск отмечен. Когда будешь готов, разберём, что помешало, и выберем следующий шаг."
          : "Пропуск зафиксирован. Назови причину и новый конкретный срок.",
    };
  }
  return selection;
}

export function getCharacterBeatCatalog(): readonly CharacterBeat[] {
  return beats;
}

export function resetCharacterBeatHistoryForTests(): void {
  localStorage.removeItem(HISTORY_KEY);
}
