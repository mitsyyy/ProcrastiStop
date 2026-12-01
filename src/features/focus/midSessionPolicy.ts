export const MID_SESSION_MIN_DURATION_MINUTES = 90; // >= 90 minutes (5,400s)
export const MID_SESSION_REPEAT_INTERVAL_SECONDS = 90 * 60; // Repeat every 90 minutes
export const MID_SESSION_GRACE_WINDOW_SECONDS = 120; // 2-minute non-intrusive grace window

/**
 * Threshold-Based Mid-Session AI Camera Checkpoint (Version 11):
 * - Sessions < 90 minutes: NEVER trigger mid-session checks (returns null).
 * - Sessions >= 90 minutes: First checkpoint at the 50% halfway mark
 *   (e.g., minute 45 of a 90-minute session), capped at 90 minutes for very long sessions.
 */
export function getFirstMidCheckpointElapsedSeconds(
  plannedDurationMinutes: number,
): number | null {
  if (plannedDurationMinutes < MID_SESSION_MIN_DURATION_MINUTES) {
    return null;
  }
  const plannedSeconds = Math.round(plannedDurationMinutes * 60);
  const halfwaySeconds = Math.round(plannedSeconds / 2);
  return Math.min(halfwaySeconds, MID_SESSION_REPEAT_INTERVAL_SECONDS);
}

/**
 * Computes the next mid-session checkpoint elapsed mark (+90 minutes),
 * returning null if it would fall past the end of the session (leaving at least a 3-min buffer).
 */
export function getNextMidCheckpointElapsedSeconds(
  currentTriggerElapsedSeconds: number,
  plannedDurationMinutes: number,
): number | null {
  if (plannedDurationMinutes < MID_SESSION_MIN_DURATION_MINUTES) {
    return null;
  }
  const plannedSeconds = Math.round(plannedDurationMinutes * 60);
  const next = currentTriggerElapsedSeconds + MID_SESSION_REPEAT_INTERVAL_SECONDS;
  if (next >= plannedSeconds - 180) {
    return null;
  }
  return next;
}
