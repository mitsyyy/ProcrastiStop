import { NativeModules, Platform } from 'react-native';

interface FocusExitLockNativeModule {
  enableAlarmExitLock: (taskId: string, targetItem: string) => Promise<boolean>;
  disableAlarmExitLock: () => Promise<boolean>;
  suppressExitLockTemporarily: (durationMs: number) => Promise<boolean>;
  clearPendingAlarmIntent?: (taskId: string, nextScheduledStartMs: number) => Promise<boolean>;
  setKeepScreenOn?: (keepAwake: boolean) => Promise<boolean>;
}

const nativeExitLock = NativeModules.FocusExitLock as FocusExitLockNativeModule | undefined;

/**
 * Activates Android Lock Task / Screen Pinning, immersive sticky system bars, and foreground
 * re-anchoring during an automatic session alarm so bottom-swipe, Home, Recents, and Back
 * cannot exit the Alarm Gate while the alarm is active.
 */
export async function enableAlarmExitLock(
  taskId: string | null,
  targetItem: string,
): Promise<void> {
  if (Platform.OS !== 'android' || !nativeExitLock?.enableAlarmExitLock) return;
  try {
    await nativeExitLock.enableAlarmExitLock(taskId ?? '', targetItem || 'book');
  } catch {
    // Non-fatal fallback
  }
}

/**
 * Releases Lock Task / Screen Pinning, restores system bars, and stops foreground re-anchoring
 * immediately upon object verification, explicit Skip, untouched-alarm timeout, or session end.
 */
export async function disableAlarmExitLock(): Promise<void> {
  if (Platform.OS !== 'android' || !nativeExitLock?.disableAlarmExitLock) return;
  try {
    await nativeExitLock.disableAlarmExitLock();
  } catch {
    // Non-fatal fallback
  }
}

/**
 * Clears any pending alarm trigger from native persistent state AND clears the Android
 * Activity's stale launch Intent extras (setIntent(Intent())) so reopening ProcrastiStop
 * from Android Recents never re-triggers an already-skipped or consumed AI Camera Gate.
 */
export async function clearPendingAlarmIntent(
  taskId: string | null,
  nextScheduledStartMs = 0,
): Promise<void> {
  if (Platform.OS !== 'android' || !nativeExitLock?.clearPendingAlarmIntent) return;
  try {
    await nativeExitLock.clearPendingAlarmIntent(
      taskId ?? '',
      Number.isFinite(nextScheduledStartMs) && nextScheduledStartMs > 0 ? nextScheduledStartMs : 0,
    );
  } catch {
    // Non-fatal fallback
  }
}

/**
 * Temporarily pauses foreground re-anchoring while the user grants a system permission dialog.
 */
export async function suppressExitLockForPermissionDialog(durationMs = 15_000): Promise<void> {
  if (Platform.OS !== 'android' || !nativeExitLock?.suppressExitLockTemporarily) return;
  try {
    await nativeExitLock.suppressExitLockTemporarily(durationMs);
  } catch {
    // Non-fatal fallback
  }
}

/**
 * Version 11 Fix 3: Keeps Android WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON active
 * throughout AI Camera Gate scanning and transition into the Active Focus Timer so the
 * screen never abruptly turns off or locks right after object verification.
 */
export async function setNativeKeepScreenOn(keepAwake: boolean): Promise<void> {
  if (Platform.OS !== 'android' || !nativeExitLock?.setKeepScreenOn) return;
  try {
    await nativeExitLock.setKeepScreenOn(keepAwake);
  } catch {
    // Non-fatal fallback
  }
}
