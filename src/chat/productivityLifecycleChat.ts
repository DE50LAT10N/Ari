import type { CharacterEmotion } from "../types/character";
import {
  addTask,
  getTaskById,
  loadTasks,
  type Task,
} from "../tasks/taskStore";
import {
  closeDailyPlan,
  getDailyPlan,
  upsertDailyPlan,
} from "../productivity/dailyPlanStore";
import {
  addHabit,
  completeHabit,
  explainHabitCheck,
  findHabit,
  getHabitCheck,
  getHabitChecksRequiringReason,
  getHabitProgress,
  getHabitsForDate,
  loadHabits,
  skipHabit,
  updateHabit,
} from "../productivity/habitStore";
import { formatDailyReview, buildDailyReview } from "../memory/reviewAggregator";
import { wrapCommandReply } from "./commandCharacterWrap";
import { endFocusSession, getActiveFocusSession } from "../character/focusSession";
import {
  requestPomodoroOutcome,
  recordPomodoroOutcome,
  stopPomodoro,
} from "../character/pomodoro";

export type ProductivityLifecycleOutcome =
  | { handled: false }
  | {
      handled: true;
      reply: string;
      command: string;
      emotion: CharacterEmotion;
    };

function handled(command: string, body: string): ProductivityLifecycleOutcome {
  const wrapped = wrapCommandReply(command, body);
  return {
    handled: true,
    command,
    reply: wrapped.reply,
    emotion: wrapped.emotion,
  };
}

function getOrCreateTask(title: string): Task {
  const normalized = title.trim().toLowerCase();
  const existing = loadTasks({ status: "open" }).find(
    (task) => task.title.toLowerCase() === normalized,
  );
  return (
    existing ??
    addTask({
      title,
      kind: "task",
      status: "open",
      priority: "normal",
      source: "user",
    })
  );
}

function parseHabitSchedule(input: string): {
  title: string;
  daysOfWeek?: number[];
  windowStart?: string;
  windowEnd?: string;
} {
  const timeMatch = input.match(/(?:с\s*)?(\d{1,2}:\d{2})\s*(?:до|[-–—])\s*(\d{1,2}:\d{2})/i);
  let title = input.replace(timeMatch?.[0] ?? "", "");
  let daysOfWeek: number[] | undefined;
  if (/по будням|будни/i.test(title)) {
    daysOfWeek = [1, 2, 3, 4, 5];
    title = title.replace(/по будням|будни/gi, "");
  } else if (/по выходным|выходные/i.test(title)) {
    daysOfWeek = [0, 6];
    title = title.replace(/по выходным|выходные/gi, "");
  } else {
    title = title.replace(/каждый день|ежедневно/gi, "");
  }
  return {
    title: title.replace(/\s+/g, " ").trim(),
    daysOfWeek,
    windowStart: timeMatch?.[1],
    windowEnd: timeMatch?.[2],
  };
}

function formatToday(): string {
  const plan = getDailyPlan();
  const plannedTasks = (plan?.topTaskIds ?? [])
    .map((id) => getTaskById(id))
    .filter((task): task is Task => Boolean(task));
  const habits = getHabitsForDate();
  const lines = [
    "Сегодня:",
    plan?.intention ? `Намерение: ${plan.intention}` : "Намерение пока не выбрано.",
    "",
    "Главное:",
    ...(plannedTasks.length
      ? plannedTasks.map((task) => `${task.status === "done" ? "✓" : "•"} ${task.title}`)
      : ["• выбери до трёх задач"]),
    "",
    "Привычки:",
    ...(habits.length
      ? habits.map(({ habit, check, progress }) =>
          `${check?.outcome === "done" ? "✓" : check ? "—" : "•"} ${habit.title} · серия ${progress.currentStreak}`,
        )
      : ["• пока нет"]),
  ];
  return lines.join("\n");
}

export function tryHandleProductivityLifecycleCommand(
  rawInput: string,
): ProductivityLifecycleOutcome {
  const input = rawInput.trim();
  const lower = input.toLowerCase().replace(/\s+/g, " ");

  const focusOutcomeMatch = input.match(
    /^(?:итог фокуса|заверши(?:ть)? фокус|стоп фокус)[:\s]+(готово|выполнено|частично|сорвалось|не вышло|продлить)/i,
  );
  if (focusOutcomeMatch) {
    const token = focusOutcomeMatch[1].toLowerCase();
    const outcome = /готово|выполнено/.test(token)
      ? "completed"
      : token === "частично"
        ? "partial"
        : token === "продлить"
          ? "extended"
          : "abandoned";
    recordPomodoroOutcome(outcome);
    if (outcome === "extended") {
      return handled("focus-outcome", "Продлила фокус на пять минут. Теперь используй их, а не любуйся таймером.");
    }
    const ended = endFocusSession(outcome);
    if (outcome === "abandoned") stopPomodoro();
    return handled(
      "focus-outcome",
      ended
        ? `Итог «${ended.goal}»: ${outcome}. Зафиксировано честно.`
        : `Итог фокуса: ${outcome}.`,
    );
  }

  if (/^(?:стоп фокус|заверши(?:ть)? фокус|закончить фокус)$/i.test(lower)) {
    if (!getActiveFocusSession()) return handled("focus-outcome", "Активной фокус-сессии нет.");
    requestPomodoroOutcome();
    return handled(
      "focus-outcome",
      "Таймер поставила на паузу. Но сначала итог: «итог фокуса: готово», «частично», «сорвалось» или «продлить».",
    );
  }

  const planMatch = input.match(/^(?:план дня|главное сегодня)[:\s]+(.+)/i);
  if (planMatch) {
    const titles = planMatch[1]
      .split(/[;\n]/)
      .map((title) => title.replace(/^\s*\d+[.)]\s*/, "").trim())
      .filter(Boolean)
      .slice(0, 3);
    if (!titles.length) return handled("day-plan", "Назови до трёх конкретных дел через точку с запятой.");
    const tasks = titles.map(getOrCreateTask);
    const plan = upsertDailyPlan({ topTaskIds: tasks.map((task) => task.id) });
    return handled(
      "day-plan",
      `Зафиксировала главное на сегодня: ${tasks.map((task) => `«${task.title}»`).join(", ")}. План на ${plan.expectedFocusSessions} фокус-сессию. Четвёртое не протаскивай.`,
    );
  }

  const intentionMatch = input.match(/^намерение дня[:\s]+(.+)/i);
  if (intentionMatch) {
    const plan = upsertDailyPlan({ intention: intentionMatch[1] });
    return handled("day-intention", `Намерение дня: «${plan.intention}». Я напомню, если начнёшь распыляться.`);
  }

  if (/^(?:что сегодня|план на сегодня|мой день)$/i.test(lower)) {
    return handled("day-status", formatToday());
  }

  if (/^(?:закрой день|заверши день|итог дня)$/i.test(lower)) {
    const plan = getDailyPlan();
    const carried = (plan?.topTaskIds ?? []).filter((id) => getTaskById(id)?.status === "open");
    closeDailyPlan({
      summary: `Закрыто дел: ${(plan?.topTaskIds ?? []).length - carried.length}; перенесено: ${carried.length}`,
      carriedTaskIds: carried,
    });
    return handled("day-close", formatDailyReview(buildDailyReview()));
  }

  const addHabitMatch = input.match(/^(?:добавь|создай) привычку[:\s]+(.+)/i);
  if (addHabitMatch) {
    const parsed = parseHabitSchedule(addHabitMatch[1]);
    if (!parsed.title) return handled("habit-add", "Как называется привычка?");
    const habit = addHabit({
      title: parsed.title,
      schedule: {
        daysOfWeek: parsed.daysOfWeek,
        windowStart: parsed.windowStart,
        windowEnd: parsed.windowEnd,
      },
    });
    return handled(
      "habit-add",
      `Привычка «${habit.title}»: ${habit.schedule.windowStart}–${habit.schedule.windowEnd}. Я проверю договорённость — два исчезновения не считаются ответом.`,
    );
  }

  if (/^(?:привычки|мои привычки|что по привычкам)$/i.test(lower)) {
    const habits = loadHabits();
    if (!habits.length) return handled("habit-list", "Привычек пока нет. Добавь: «добавь привычку разминка с 09:00 до 11:00». ");
    return handled(
      "habit-list",
      [
        "Привычки:",
        ...habits.map((habit) => {
          const progress = getHabitProgress(habit.id);
          const today = getHabitCheck(habit.id);
          return `• ${habit.title} · ${habit.schedule.windowStart}–${habit.schedule.windowEnd} · серия ${progress.currentStreak}${today ? ` · ${today.outcome}` : ""}`;
        }),
      ].join("\n"),
    );
  }

  const habitDoneMatch = input.match(/^(?:привычка готова|выполнил(?:а)? привычку|готово привычка)[:\s]+(.+)/i);
  if (habitDoneMatch) {
    const habit = findHabit(habitDoneMatch[1]);
    if (!habit) return handled("habit-done", "Не нашла такую привычку.");
    completeHabit(habit.id);
    const progress = getHabitProgress(habit.id);
    return handled("habit-done", `«${habit.title}» — готово. Серия: ${progress.currentStreak}. Вот так уже убедительнее.`);
  }

  const habitSkipMatch = input.match(/^(?:пропусти привычку|пропуск привычки)[:\s]+(.+)/i);
  if (habitSkipMatch) {
    const [titlePart, ...reasonParts] = habitSkipMatch[1].split(/\s+(?:потому что|причина[:\s])\s*/i);
    const habit = findHabit(titlePart);
    if (!habit) return handled("habit-skip", "Не нашла такую привычку.");
    const reason = reasonParts.join(" ").trim();
    skipHabit(habit.id, reason || undefined);
    return handled(
      "habit-skip",
      reason
        ? `Пропуск «${habit.title}» записан. Причина: ${reason}. Завтра проверю снова.`
        : `Пропуск записан. Но «не получилось» — не причина. Скажи: «причина привычки ${habit.title}: …».`,
    );
  }

  const reasonMatch = input.match(/^причина привычки[:\s]+(.+?)[:\s]+(.+)/i);
  if (reasonMatch) {
    const habit = findHabit(reasonMatch[1]);
    if (!habit) return handled("habit-reason", "Не нашла такую привычку.");
    const pending = getHabitChecksRequiringReason().find((check) => check.habitId === habit.id);
    if (!pending) return handled("habit-reason", "Для этой привычки нет пропуска без причины.");
    explainHabitCheck(pending.id, reasonMatch[2]);
    return handled("habit-reason", `Причину записала. Теперь нужен не саморазбор на час, а следующий реальный шанс выполнить «${habit.title}».`);
  }

  const pauseMatch = input.match(/^(?:пауза привычки|приостанови привычку)[:\s]+(.+)/i);
  if (pauseMatch) {
    const habit = findHabit(pauseMatch[1]);
    if (!habit) return handled("habit-pause", "Не нашла такую привычку.");
    updateHabit(habit.id, { status: "paused" });
    return handled("habit-pause", `«${habit.title}» на паузе. Это решение, а не тихий слив — принято.`);
  }

  return { handled: false };
}
