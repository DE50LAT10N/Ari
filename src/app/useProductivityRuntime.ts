import { useEffect, useRef } from "react";
import {
  loadPomodoroState,
  POMODORO_OUTCOME_EVENT,
  tickPomodoro,
  type PomodoroState,
  type PomodoroTickResult,
} from "../character/pomodoro";
import {
  applyAccountabilityTone,
  selectCharacterBeat,
  type CharacterBeatSelection,
} from "../character/characterBeats";
import { getBondLevel, loadRelationship } from "../character/relationship";
import { isSpokenInitiativeSuppressed } from "../character/initiativeScoring";
import {
  canUseInitiativeKind,
  markInitiativeKind,
  type InitiativeKind,
} from "../character/initiativeKinds";
import {
  evaluateHabitAccountability,
  type HabitAccountabilityAction,
} from "../productivity/habitStore";
import type { AppSettings } from "../settings/appSettings";
import { useStableCallbackRef } from "./useStableCallbackRef";
import { migrateLegacyProductivityData } from "../productivity/productivityMigration";

export type ProductivityRuntimeBeatEvent = {
  selection: CharacterBeatSelection;
  source: "pomodoro" | "habit";
  habitAction?: HabitAccountabilityAction;
  pomodoroResult?: PomodoroTickResult;
};

export function useProductivityRuntime(input: {
  settings: AppSettings;
  forceSilent?: boolean;
  onPomodoroState: (state: PomodoroState) => void;
  onBeat: (event: ProductivityRuntimeBeatEvent) => void;
}): void {
  const onPomodoroStateRef = useStableCallbackRef(input.onPomodoroState);
  const onBeatRef = useStableCallbackRef(input.onBeat);
  const settingsRef = useStableCallbackRef(() => input.settings);
  const forceSilentRef = useStableCallbackRef(() => Boolean(input.forceSilent));
  const lastHabitMinuteRef = useRef("");

  useEffect(() => {
    migrateLegacyProductivityData();
    const run = () => {
      const settings = settingsRef.current();
      const now = new Date();
      const silent = forceSilentRef.current() || isSpokenInitiativeSuppressed(now.getTime());

      if (settings.pomodoroEnabled) {
        const result = tickPomodoro(now.getTime());
        onPomodoroStateRef.current(loadPomodoroState());
        if (result.kind === "support_moment" || result.kind === "phase_ended") {
          const initiativeKind: InitiativeKind =
            result.kind === "support_moment"
              ? "focus_support"
              : result.nextPhase === "break"
                ? "focus_support"
                : "focus_support";
          const spokenAllowed = canUseInitiativeKind(initiativeKind, { now: now.getTime() });
          const trigger =
            result.kind === "support_moment"
              ? "focus_support"
              : result.nextPhase === "break"
                ? "break"
                : "work_start";
          const selection = selectCharacterBeat({
            trigger,
            bondLevel: getBondLevel(loadRelationship()),
            now: now.getTime(),
            silent: silent || !spokenAllowed,
          });
          if (selection) {
            if (selection.line) markInitiativeKind(initiativeKind);
            onBeatRef.current({ selection, source: "pomodoro", pomodoroResult: result });
          }
        }
      }

      const minuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
      if (lastHabitMinuteRef.current === minuteKey) return;
      lastHabitMinuteRef.current = minuteKey;
      if (
        now.getHours() < settings.accountabilityStartHour ||
        now.getHours() >= settings.accountabilityEndHour
      ) {
        return;
      }

      const blocked = settings.accountabilityBlockedTopics
        .split(",")
        .map((topic) => topic.trim().toLowerCase())
        .filter(Boolean);
      const actions = evaluateHabitAccountability({
        now,
        maxReminders: settings.habitMaxReminders,
      });
      for (const action of actions) {
        if (action.kind === "none") continue;
        if (blocked.some((topic) => action.habit.title.toLowerCase().includes(topic))) continue;
        const spokenAllowed = canUseInitiativeKind("habit_check", { now: now.getTime() });
        const selection = selectCharacterBeat({
          trigger: action.kind === "missed" ? "habit_missed" : "habit_reminder",
          bondLevel: getBondLevel(loadRelationship()),
          now: now.getTime(),
          silent: silent || !spokenAllowed,
        });
        if (selection) {
          if (selection.line) markInitiativeKind("habit_check");
          onBeatRef.current({
            selection: applyAccountabilityTone(selection, settings.accountabilityTone),
            source: "habit",
            habitAction: action,
          });
        }
      }
    };

    run();
    const handleOutcome = (event: Event) => {
      const outcome = (event as CustomEvent<{ outcome?: string }>).detail?.outcome;
      const trigger =
        outcome === "completed"
          ? "focus_completed"
          : outcome === "partial"
            ? "focus_partial"
            : outcome === "extended"
              ? "work_start"
              : "focus_abandoned";
      const initiativeKind: InitiativeKind = outcome === "completed" ? "celebration" : "focus_support";
      const now = Date.now();
      const spokenAllowed = canUseInitiativeKind(initiativeKind, { now });
      const selection = selectCharacterBeat({
        trigger,
        bondLevel: getBondLevel(loadRelationship()),
        now,
        silent: forceSilentRef.current() || isSpokenInitiativeSuppressed(now) || !spokenAllowed,
      });
      if (!selection) return;
      if (selection.line) markInitiativeKind(initiativeKind);
      onBeatRef.current({ selection, source: "pomodoro" });
    };
    window.addEventListener(POMODORO_OUTCOME_EVENT, handleOutcome);
    const timer = window.setInterval(run, 1_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(POMODORO_OUTCOME_EVENT, handleOutcome);
    };
  }, [forceSilentRef, onBeatRef, onPomodoroStateRef, settingsRef]);
}
