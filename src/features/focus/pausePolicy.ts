export const PAUSE_INITIAL_LOCKOUT_SECONDS = 300; // 5 minutes before Pause unlocks
export const PAUSE_MAX_DURATION_SECONDS = 300; // 5 minutes max break duration
export const PAUSE_WARNING_ELAPSED_SECONDS = 240; // 04:00 (1 minute left on break)
export const PAUSE_RESCHEDULE_DEFAULT_MINUTES = 30;
export const PAUSE_RESCHEDULE_FALLBACK_MINUTES = 15;

/**
 * Duration-Based Pause Allowance (Version 11):
 * - Session <= 45 min (up to 60 min): 1 pause maximum
 * - Session > 60 min (61–119 min): 2 pauses maximum
 * - Session >= 120 min: 3 pauses (+1 pause per additional 60 minutes)
 */
export function getMaxPausesAllowed(plannedDurationMinutes: number): number {
  const mins = Math.max(1, Math.floor(plannedDurationMinutes));
  if (mins <= 60) {
    return 1;
  }
  if (mins < 120) {
    return 2;
  }
  return 3 + Math.floor((mins - 120) / 60);
}

/**
 * Seconds remaining until the Pause button unlocks (0 once elapsedSeconds >= 300).
 */
export function getPauseLockoutRemainingSeconds(elapsedSeconds: number): number {
  return Math.max(0, PAUSE_INITIAL_LOCKOUT_SECONDS - Math.max(0, Math.floor(elapsedSeconds)));
}

export function formatMinSec(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Computes a rescheduled start timestamp after Pause Timeout (+30m preferred, +15m fallback),
 * returning null if pushing remainingMinutes to that slot would cross the task's hard deadline.
 */
export function computeSafePauseRescheduleIso(
  deadlineIso: string | null | undefined,
  remainingMinutes: number,
  nowMs: number = Date.now(),
): { rescheduledIso: string; offsetMinutes: number } | null {
  const safeRemainingMs = Math.max(1, remainingMinutes) * 60_000;
  const deadlineMs = deadlineIso ? new Date(deadlineIso).getTime() : null;
  const hasValidDeadline = deadlineMs !== null && !Number.isNaN(deadlineMs);

  const candidates = [PAUSE_RESCHEDULE_DEFAULT_MINUTES, PAUSE_RESCHEDULE_FALLBACK_MINUTES];
  for (const offsetMinutes of candidates) {
    const startMs = nowMs + offsetMinutes * 60_000;
    if (!hasValidDeadline || startMs + safeRemainingMs <= deadlineMs) {
      return {
        rescheduledIso: new Date(startMs).toISOString(),
        offsetMinutes,
      };
    }
  }
  return null;
}
