import { parseHHmm } from '@/components/ui/TimeOfDayPicker';
import type { FocusSession } from '@/types/focus';
import type { Task, TaskPriority } from '@/types/task';

export const DEADLINE_BUFFER_HOURS = 24;
export const DEADLINE_BUFFER_MS = DEADLINE_BUFFER_HOURS * 60 * 60 * 1000;
export const SKIP_RESCHEDULE_DELAY_MINUTES = 60;
export const SKIP_RESCHEDULE_DELAY_MS = SKIP_RESCHEDULE_DELAY_MINUTES * 60 * 1000;
export const SNOOZE_DELAY_MINUTES = 30;
export const SNOOZE_DELAY_MS = SNOOZE_DELAY_MINUTES * 60 * 1000;
export const FINAL_HOUR_SKIP_LOCK_MS = 60 * 60 * 1000;
export const POST_SESSION_SAFETY_BUFFER_MS = 3_600_000;
export const AWAY_ABANDON_TIMEOUT_MINUTES = 5;
export const AWAY_ABANDON_TIMEOUT_MS = AWAY_ABANDON_TIMEOUT_MINUTES * 60 * 1000;
export const ALARM_UNTOUCHED_TIMEOUT_MINUTES = 3;
export const ALARM_UNTOUCHED_TIMEOUT_MS = ALARM_UNTOUCHED_TIMEOUT_MINUTES * 60 * 1000;
export const REMINDER_WINDOW_HOURS = 12;
export const REMINDER_WINDOW_MS = REMINDER_WINDOW_HOURS * 60 * 60 * 1000;
export const MIN_DAILY_REMINDERS = 3;
export const MAX_DAILY_REMINDERS = 8;
export const DEFAULT_DAILY_SESSION_TIME = '19:00';
export const DEFAULT_SESSION_DURATION_MINUTES = 45;

/**
 * Resolves the active session duration in milliseconds for unskippable buffer checks,
 * prioritizing an explicit active/selected session duration over task estimatedMinutes.
 */
export function resolveSessionDurationMinutesForLock(
  task: Pick<Task, 'estimatedMinutes'> | null | undefined,
  sessionDurationMinutesOverride?: number | null,
  fallbackDurationMinutes = DEFAULT_SESSION_DURATION_MINUTES,
): number {
  if (
    typeof sessionDurationMinutesOverride === 'number' &&
    Number.isFinite(sessionDurationMinutesOverride) &&
    sessionDurationMinutesOverride >= 1
  ) {
    return Math.min(240, Math.round(sessionDurationMinutesOverride));
  }
  if (task) {
    return getTaskSessionDurationMinutes(task, fallbackDurationMinutes);
  }
  return Math.min(
    240,
    Math.max(1, Math.round(fallbackDurationMinutes || DEFAULT_SESSION_DURATION_MINUTES)),
  );
}

/**
 * Session-Aware Unskippable Buffer (Version 10 Feature 1):
 * Formula: isUnskippable = (task.deadlineTimestamp - nowMs) <= (task.sessionDurationMs + 3,600,000)
 * Ensures the user finishes the chosen session with at least 1 full free hour remaining before the deadline.
 */
export function isTaskUnskippable(
  task: (Pick<Task, 'deadline'> & Partial<Pick<Task, 'estimatedMinutes'>>) | null | undefined,
  nowMs = Date.now(),
  sessionDurationMinutesOverride?: number | null,
  fallbackDurationMinutes = DEFAULT_SESSION_DURATION_MINUTES,
): boolean {
  if (!task?.deadline) return false;
  const deadlineTimestamp = new Date(task.deadline).getTime();
  if (Number.isNaN(deadlineTimestamp)) return false;

  const durationMinutes = resolveSessionDurationMinutesForLock(
    { estimatedMinutes: task.estimatedMinutes ?? null },
    sessionDurationMinutesOverride,
    fallbackDurationMinutes,
  );
  const sessionDurationMs = durationMinutes * 60_000;
  return deadlineTimestamp - nowMs <= sessionDurationMs + POST_SESSION_SAFETY_BUFFER_MS;
}

/**
 * Formats the session-aware unskippable threshold (sessionDuration + 1 hour) for UI notices,
 * e.g., 45 min -> "1h 45m", 60 min -> "2h", 30 min -> "1h 30m".
 */
export function formatUnskippableWindowLabel(sessionDurationMinutes: number): string {
  const totalMins = Math.max(1, Math.round(sessionDurationMinutes)) + 60;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

/**
 * Returns true only when the task is NOT inside the session-aware unskippable lock window
 * ((deadline - now) > (sessionDurationMs + 3,600,000)).
 */
export function canSkipAndRescheduleTask(
  task: (Pick<Task, 'deadline'> & Partial<Pick<Task, 'estimatedMinutes'>>) | null | undefined,
  nowMs = Date.now(),
  sessionDurationMinutesOverride?: number | null,
  fallbackDurationMinutes = DEFAULT_SESSION_DURATION_MINUTES,
): boolean {
  return !isTaskUnskippable(
    task,
    nowMs,
    sessionDurationMinutesOverride,
    fallbackDurationMinutes,
  );
}

const PRIORITY_RANK: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function normalizeDailyReminderCount(count?: number | null): number {
  if (typeof count !== 'number' || !Number.isFinite(count)) {
    return MIN_DAILY_REMINDERS;
  }
  return Math.min(MAX_DAILY_REMINDERS, Math.max(MIN_DAILY_REMINDERS, Math.round(count)));
}

/**
 * Returns true if the task has a valid deadline that has already been reached or passed.
 * Past-due tasks must never trigger alarms, auto-starts, or +1 hour retries.
 */
export function isTaskPastDue(task: Pick<Task, 'deadline'>, nowMs = Date.now()): boolean {
  if (!task.deadline) return false;
  const deadlineMs = new Date(task.deadline).getTime();
  if (Number.isNaN(deadlineMs)) return false;
  return nowMs >= deadlineMs;
}

/**
 * Returns true when a task has a valid explicit rescheduled attempt (+1h after skip
 * or untouched 3-min alarm) that is still strictly before the task's deadline.
 */
export function hasActiveRescheduledAttempt(
  task: Pick<Task, 'rescheduledStartAt' | 'deadline'>,
  nowMs = Date.now(),
): boolean {
  if (!task.rescheduledStartAt) return false;
  const reschedMs = new Date(task.rescheduledStartAt).getTime();
  if (Number.isNaN(reschedMs)) return false;
  if (isTaskPastDue(task, nowMs)) return false;
  if (task.deadline) {
    const deadlineMs = new Date(task.deadline).getTime();
    if (!Number.isNaN(deadlineMs) && reschedMs >= deadlineMs) return false;
  }
  return true;
}

export function isTaskClosedOrTerminal(
  task: Pick<Task, 'status'> & Partial<Pick<Task, 'rescheduledStartAt' | 'deadline'>>,
  nowMs = Date.now(),
): boolean {
  if (task.status === 'completed' || task.status === 'cancelled') {
    return true;
  }
  if (task.status === 'missed') {
    return !hasActiveRescheduledAttempt(
      {
        rescheduledStartAt: task.rescheduledStartAt ?? null,
        deadline: task.deadline ?? null,
      },
      nowMs,
    );
  }
  return false;
}

/**
 * Resolves the session duration in minutes used for overlap detection, window expiration,
 * and auto-start scheduling.
 */
export function getTaskSessionDurationMinutes(
  task: Pick<Task, 'estimatedMinutes'>,
  fallbackDurationMinutes = DEFAULT_SESSION_DURATION_MINUTES,
): number {
  const est = task.estimatedMinutes;
  if (typeof est === 'number' && Number.isFinite(est) && est >= 1) {
    return Math.min(240, Math.round(est));
  }
  return Math.min(240, Math.max(1, Math.round(fallbackDurationMinutes || DEFAULT_SESSION_DURATION_MINUTES)));
}

/**
 * Automatically schedules target completion at least 1 full day (24 hours)
 * ahead of the actual deadline so users never cram at the last minute.
 */
export function computeTargetCompletionIso(deadlineIso: string | null): string | null {
  if (!deadlineIso) return null;
  const deadlineMs = new Date(deadlineIso).getTime();
  if (Number.isNaN(deadlineMs)) return null;
  return new Date(deadlineMs - DEADLINE_BUFFER_MS).toISOString();
}

export function hasSufficientDeadlineBuffer(
  deadlineIso: string | null,
  nowMs = Date.now(),
): boolean {
  if (!deadlineIso) return false;
  const deadlineMs = new Date(deadlineIso).getTime();
  if (Number.isNaN(deadlineMs)) return false;
  return deadlineMs - nowMs >= DEADLINE_BUFFER_MS;
}

export function getDeadlineBufferHoursRemaining(
  deadlineIso: string | null,
  nowMs = Date.now(),
): number | null {
  if (!deadlineIso) return null;
  const deadlineMs = new Date(deadlineIso).getTime();
  if (Number.isNaN(deadlineMs)) return null;
  return (deadlineMs - nowMs) / (60 * 60 * 1000);
}

/**
 * Shifts a tight deadline forward so it keeps at least a full 24-hour anti-procrastination buffer.
 */
export function buildBufferedDeadlineIso(
  currentDeadlineIso: string | null,
  nowMs = Date.now(),
): string {
  const minSafeMs = nowMs + DEADLINE_BUFFER_MS + 60 * 60 * 1000;
  if (!currentDeadlineIso) {
    const fallback = new Date(nowMs + 2 * DEADLINE_BUFFER_MS);
    fallback.setHours(19, 0, 0, 0);
    return fallback.toISOString();
  }
  const existingMs = new Date(currentDeadlineIso).getTime();
  if (Number.isNaN(existingMs) || existingMs < nowMs) {
    return new Date(minSafeMs).toISOString();
  }
  return new Date(Math.max(existingMs + DEADLINE_BUFFER_MS, minSafeMs)).toISOString();
}

export function getSessionDateForDay(baseDay: Date, hhmm: string): Date {
  const { hour24, minute } = parseHHmm(hhmm);
  const next = new Date(baseDay);
  next.setHours(hour24, minute, 0, 0);
  return next;
}

/**
 * Computes the next upcoming session Date from an "HH:mm" time string relative to `now`.
 */
export function computeUpcomingSessionDateFromTime(
  hhmm: string,
  now = new Date(),
): Date {
  const todaySession = getSessionDateForDay(now, hhmm);
  if (todaySession.getTime() > now.getTime()) {
    return todaySession;
  }
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return getSessionDateForDay(tomorrow, hhmm);
}

export function formatMinutesOfDayLabel(totalMinutes: number): string {
  const wrapped = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const suffix = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

export interface SessionOverlapConflict {
  conflictingTask: Task;
  conflictRangeLabel: string;
  earliestAvailableLabel: string;
  errorMessage: string;
}

export interface SessionOverlapCandidate {
  excludeTaskId?: string;
  dailySessionStartTime: string;
  estimatedMinutes: number | null;
  deadline: string | null;
}

/**
 * Strict full-duration session time-slot overlap guard:
 * Rejects creating/editing any task where `newStart < existingEnd && newEnd > existingStart`
 * against any active scheduled task (accounting for full session duration, midnight rollover,
 * and active +1h skip-rescheduled slots).
 */
export function findScheduledSessionOverlap(
  candidate: SessionOverlapCandidate,
  existingTasks: Task[],
  options?: {
    fallbackHHmm?: string;
    fallbackDurationMinutes?: number;
    now?: Date;
  },
): SessionOverlapConflict | null {
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const fallbackHHmm = options?.fallbackHHmm ?? DEFAULT_DAILY_SESSION_TIME;
  const fallbackDur = options?.fallbackDurationMinutes ?? DEFAULT_SESSION_DURATION_MINUTES;

  const newDuration = getTaskSessionDurationMinutes(
    { estimatedMinutes: candidate.estimatedMinutes },
    fallbackDur,
  );
  const parsedNew = parseHHmm(candidate.dailySessionStartTime || fallbackHHmm);
  const newStartMin = parsedNew.hour24 * 60 + parsedNew.minute;
  const newEndMin = newStartMin + newDuration;

  const candidateUpcomingStart = computeUpcomingSessionDateFromTime(
    candidate.dailySessionStartTime || fallbackHHmm,
    now,
  );
  const candidateUpcomingStartMs = candidateUpcomingStart.getTime();
  const candidateUpcomingEndMs = candidateUpcomingStartMs + newDuration * 60_000;

  const excludeId = candidate.excludeTaskId?.trim();

  for (const existing of existingTasks) {
    if (excludeId && existing.id === excludeId) continue;
    if (isTaskClosedOrTerminal(existing, nowMs)) continue;
    if (isTaskPastDue(existing, nowMs)) continue;

    const existingDur = getTaskSessionDurationMinutes(existing, fallbackDur);

    // 1. Check daily recurring focus slot ONLY for active/pending tasks.
    //    When a task's status is 'skipped' (or 'missed'), its original scheduled time slot is
    //    immediately released (e.g., 9:30 PM skipped -> 9:40 PM new task is allowed), while
    //    Check #2 below still protects its new +1h rescheduled slot (10:30 PM - 11:15 PM).
    if (existing.status !== 'skipped' && existing.status !== 'missed') {
      const existingHHmm = existing.dailySessionStartTime || fallbackHHmm;
      const parsedExisting = parseHHmm(existingHHmm);
      const existingStartMin = parsedExisting.hour24 * 60 + parsedExisting.minute;
      const existingEndMin = existingStartMin + existingDur;

      for (const dayShift of [-1440, 0, 1440]) {
        const shiftedStart = existingStartMin + dayShift;
        const shiftedEnd = existingEndMin + dayShift;
        if (newStartMin < shiftedEnd && newEndMin > shiftedStart) {
          const conflictRangeLabel = `${formatMinutesOfDayLabel(existingStartMin)} – ${formatMinutesOfDayLabel(existingEndMin)}`;
          const earliestAvailableLabel = formatMinutesOfDayLabel(existingEndMin);
          return {
            conflictingTask: existing,
            conflictRangeLabel,
            earliestAvailableLabel,
            errorMessage: `Conflicts with "${existing.title}" (${conflictRangeLabel}). Earliest available slot: ${earliestAvailableLabel}.`,
          };
        }
      }
    }

    // 2. Check any active future +1h skip-rescheduled window
    if (existing.rescheduledStartAt) {
      const reschedStartMs = new Date(existing.rescheduledStartAt).getTime();
      const reschedEndMs = reschedStartMs + existingDur * 60_000;
      if (!Number.isNaN(reschedStartMs) && reschedEndMs > nowMs) {
        if (candidateUpcomingStartMs < reschedEndMs && candidateUpcomingEndMs > reschedStartMs) {
          const conflictRangeLabel = `${formatTimeShort(new Date(reschedStartMs))} – ${formatTimeShort(new Date(reschedEndMs))}`;
          const earliestAvailableLabel = formatTimeShort(new Date(reschedEndMs));
          return {
            conflictingTask: existing,
            conflictRangeLabel,
            earliestAvailableLabel,
            errorMessage: `Conflicts with rescheduled "${existing.title}" (${conflictRangeLabel}). Earliest available slot: ${earliestAvailableLabel}.`,
          };
        }
      }
    }
  }

  return null;
}

/**
 * Returns the next upcoming focus session Date for an open task, honoring any active
 * explicit 1-hour reschedule timestamp (from skip or 3-min untouched alarm) before falling
 * back to the daily start time.
 * Enforces Past Due Date Cutoff: once `now >= task.deadline`, returns null permanently.
 */
export function computeNextDailySessionDate(
  task: Task,
  fallbackHHmm = DEFAULT_DAILY_SESSION_TIME,
  now = new Date(),
): Date | null {
  const nowMs = now.getTime();
  if (isTaskClosedOrTerminal(task, nowMs) || isTaskPastDue(task, nowMs)) {
    return null;
  }

  const deadlineMs = task.deadline ? new Date(task.deadline).getTime() : null;
  const hasValidDeadline = deadlineMs !== null && !Number.isNaN(deadlineMs);

  // Explicit +1h reschedule timestamp takes precedence (strictly before dueDate)
  if (task.rescheduledStartAt) {
    const rescheduledMs = new Date(task.rescheduledStartAt).getTime();
    if (!Number.isNaN(rescheduledMs) && rescheduledMs > nowMs) {
      if (!hasValidDeadline || rescheduledMs < deadlineMs) {
        return new Date(rescheduledMs);
      }
      return null;
    }
  }

  // A Missed task only stays active for its explicit +1h retry; never fall back to daily repeats
  if (task.status === 'missed') {
    return null;
  }

  const hhmm = task.dailySessionStartTime || fallbackHHmm;
  const todaySession = getSessionDateForDay(now, hhmm);
  if (todaySession.getTime() > nowMs) {
    if (!hasValidDeadline || todaySession.getTime() < deadlineMs) {
      return todaySession;
    }
    return null;
  }

  // Hard cutoff for today's passed session: move to tomorrow only if strictly before dueDate
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const tomorrowSession = getSessionDateForDay(tomorrow, hhmm);
  if (hasValidDeadline && tomorrowSession.getTime() >= deadlineMs) {
    return null;
  }
  return tomorrowSession;
}

export interface DailyNudgeOptions {
  /**
   * When true (used in task setup schedule previews), returns the full 12-hour window
   * schedule regardless of the current wall-clock time. When false (default, used for
   * OS scheduling), returns only upcoming timestamps strictly after referenceNow.
   */
  includeElapsedInWindow?: boolean;
}

/**
 * Full-Day 12-Hour Pre-Session Reminder Spacing (Minimum 3 Reminders):
 * Spreads N reminders evenly across the 12-hour window leading up to T_start so nudges
 * never cluster inside the same hour.
 *
 * Example: T_start = 7:00 PM, 12-hour window starts at 7:00 AM, N = 3:
 *   step = 12h / 3 = 4h, final reminder = T_start - 1h (6:00 PM)
 *   -> 10:00 AM, 2:00 PM, 6:00 PM.
 *
 * Strictly enforces R_i < T_start so zero reminders fire at or after session start.
 */
export function computeDailyNudgeDates(
  sessionDate: Date,
  reminderCount?: number,
  referenceNow = new Date(),
  options?: DailyNudgeOptions,
): Date[] {
  const count = normalizeDailyReminderCount(reminderCount);
  const nowMs = referenceNow.getTime();
  const startMs = sessionDate.getTime();
  const includeElapsed = Boolean(options?.includeElapsedInWindow);

  if (!includeElapsed && startMs - nowMs <= 60_000) {
    return [];
  }

  const stepMs = REMINDER_WINDOW_MS / count;
  const leadBeforeStartMs = Math.min(60 * 60 * 1000, Math.floor(stepMs / 2));
  const windowStartMs = startMs - REMINDER_WINDOW_MS;
  const nudges: Date[] = [];

  for (let i = 0; i < count; i++) {
    const stepsBeforeLast = count - 1 - i;
    const timestampMs = Math.round(startMs - leadBeforeStartMs - stepsBeforeLast * stepMs);
    if (timestampMs >= windowStartMs && timestampMs < startMs) {
      if (includeElapsed || timestampMs > nowMs + 2000) {
        nudges.push(new Date(timestampMs));
      }
    }
  }

  return nudges;
}

/**
 * Computes the exact pre-session alert timestamp (scheduledSessionTime minus leadMinutes).
 */
export function computePreSessionAlertDate(sessionDate: Date, leadMinutes: number): Date {
  const safeLead = Math.max(1, Math.round(leadMinutes));
  return new Date(sessionDate.getTime() - safeLead * 60 * 1000);
}

export function formatTimeShort(date: Date): string {
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export interface MissedTaskTransition {
  taskId: string;
  reason: 'past_due' | 'window_passed_unstarted';
  todayKey: string;
}

/**
 * Identifies tasks that must immediately transition to "Missed" with ZERO +1h reschedule:
 * 1) Past Due Date Cutoff: currentTime >= task.deadline
 * 2) Unstarted Session Window Passed (e.g., app uninstalled/reinstalled or closed past window)
 *
 * Strictly protects tasks with an active future +1h `rescheduledStartAt` from being
 * prematurely marked Missed by the old daily session window check.
 */
export function findTasksToMarkMissed(
  tasks: Task[],
  activeSession: FocusSession | null,
  fallbackHHmm = DEFAULT_DAILY_SESSION_TIME,
  fallbackDurationMinutes = DEFAULT_SESSION_DURATION_MINUTES,
  now = new Date(),
): MissedTaskTransition[] {
  const nowMs = now.getTime();
  const todayKey = getLocalDateKey(now);
  const activeTaskId =
    activeSession &&
    (activeSession.status === 'active' ||
      activeSession.status === 'paused' ||
      activeSession.status === 'checkpoint')
      ? activeSession.taskId
      : null;

  const transitions: MissedTaskTransition[] = [];

  for (const task of tasks) {
    if (isTaskClosedOrTerminal(task, nowMs)) continue;
    if (task.id === activeTaskId) continue;

    // 1. Past Due Date Cutoff: once currentTime >= dueDate, permanently mark Missed
    if (isTaskPastDue(task, nowMs)) {
      transitions.push({ taskId: task.id, reason: 'past_due', todayKey });
      continue;
    }

    const durationMs = getTaskSessionDurationMinutes(task, fallbackDurationMinutes) * 60_000;

    // 2. Active +1h rescheduled slot: ONLY evaluate the rescheduled window and NEVER fall
    //    through to today's old daily overdue check (fixes premature Missed bug).
    if (task.rescheduledStartAt) {
      const reschedMs = new Date(task.rescheduledStartAt).getTime();
      if (!Number.isNaN(reschedMs)) {
        if (nowMs >= reschedMs + durationMs) {
          transitions.push({ taskId: task.id, reason: 'window_passed_unstarted', todayKey });
        }
        continue;
      }
    }

    // 3. Unstarted daily scheduled session whose full window passed today -> Missed (no auto-start, no +1h!)
    if (task.autoStartEnabled !== false && task.lastAutoStartedDate !== todayKey) {
      const hhmm = task.dailySessionStartTime || fallbackHHmm;
      const todaySessionMs = getSessionDateForDay(now, hhmm).getTime();
      const createdMs = new Date(task.createdAt).getTime();
      const existedBeforeSession = Number.isNaN(createdMs) || createdMs < todaySessionMs;
      if (existedBeforeSession && nowMs >= todaySessionMs + durationMs) {
        transitions.push({ taskId: task.id, reason: 'window_passed_unstarted', todayKey });
      }
    }
  }

  return transitions;
}

/**
 * Determines whether any open task is CURRENTLY INSIDE its active scheduled session window
 * without being started or completed today.
 * Strictly ignores past-due tasks, closed Missed tasks, and already-elapsed windows.
 */
export function findTaskDueForAutoStart(
  tasks: Task[],
  activeSession: FocusSession | null,
  fallbackHHmm = DEFAULT_DAILY_SESSION_TIME,
  now = new Date(),
  fallbackDurationMinutes = DEFAULT_SESSION_DURATION_MINUTES,
): Task | null {
  if (
    activeSession &&
    (activeSession.status === 'active' ||
      activeSession.status === 'paused' ||
      activeSession.status === 'checkpoint')
  ) {
    return null;
  }

  const todayKey = getLocalDateKey(now);
  const nowMs = now.getTime();

  const candidates = tasks.filter((task) => {
    if (isTaskClosedOrTerminal(task, nowMs)) return false;
    if (isTaskPastDue(task, nowMs)) return false;
    if (task.autoStartEnabled === false) return false;

    const durationMs = getTaskSessionDurationMinutes(task, fallbackDurationMinutes) * 60_000;

    // Prioritize an explicit 1-hour rescheduled alarm ONLY while inside its active window.
    // If a task was skipped (e.g. at 6:26 PM -> rescheduled to 7:26 PM), reopening at 6:29 PM
    // returns false here because nowMs < rescheduledMs, and NEVER falls through to daily time.
    if (task.rescheduledStartAt) {
      const rescheduledMs = new Date(task.rescheduledStartAt).getTime();
      if (!Number.isNaN(rescheduledMs)) {
        return nowMs >= rescheduledMs && nowMs < rescheduledMs + durationMs;
      }
    }

    // Skipped or Missed tasks without a currently due rescheduledStartAt must NEVER re-trigger
    if (task.status === 'skipped' || task.status === 'missed') return false;
    if (task.lastSkippedAt) {
      const lastSkipMs = new Date(task.lastSkippedAt).getTime();
      if (!Number.isNaN(lastSkipMs) && nowMs - lastSkipMs < SKIP_RESCHEDULE_DELAY_MS) {
        return false;
      }
    }
    if (task.lastAutoStartedDate === todayKey) return false;

    const hhmm = task.dailySessionStartTime || fallbackHHmm;
    const todaySession = getSessionDateForDay(now, hhmm);
    const sessionMs = todaySession.getTime();

    // Only auto-start while inside today's active session window [sessionMs, sessionMs + durationMs)
    if (nowMs < sessionMs || nowMs >= sessionMs + durationMs) return false;

    // Do not immediately ambush-launch a task created after today's scheduled time already started
    const createdMs = new Date(task.createdAt).getTime();
    if (!Number.isNaN(createdMs) && createdMs > sessionMs) return false;

    return true;
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const aDeadline = a.deadline ? new Date(a.deadline).getTime() : Number.MAX_SAFE_INTEGER;
    const bDeadline = b.deadline ? new Date(b.deadline).getTime() : Number.MAX_SAFE_INTEGER;
    if (aDeadline !== bDeadline) return aDeadline - bDeadline;
    return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  });

  return candidates[0];
}
