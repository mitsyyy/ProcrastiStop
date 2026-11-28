import { NativeModules, Platform } from 'react-native';

interface FocusExitLockNativeModule {
  enableAlarmExitLock: (taskId: string, targetItem: string) => Promise<boolean>;
  disableAlarmExitLock: () => Promise<boolean>;
  suppressExitLockTemporarily: (durationMs: number) => Promise<boolean>;
}

const nativeExitLock = NativeModules.FocusExitLock as FocusExitLockNativeModule | undefined;

/**
 * Activates the Play-Protect-safe foreground re-anchor guard during an automatic session alarm
 * so Home, Recents, and Back cannot exit the Alarm Gate while the alarm is ringing.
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
 * Releases the foreground re-anchor lock immediately upon object verification,
 * explicit Skip, untouched-alarm timeout, or session end.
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
