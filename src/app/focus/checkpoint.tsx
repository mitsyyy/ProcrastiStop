import { type CameraType, type CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CheckpointCameraFrame } from '@/components/checkpoint/CheckpointCameraFrame';
import { AppIcon } from '@/components/ui/AppIcon';
import { PermissionExplainer } from '@/components/ui/PermissionExplainer';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import {
  evaluateLiveVisionFrame,
  getCheckpointItemOption,
  type LiveFrameEvaluation,
} from '@/features/checkpoints/checkpointAnalyzer';
import {
  ALARM_UNTOUCHED_TIMEOUT_MS,
  canSkipAndRescheduleTask,
  formatTimeShort,
  formatUnskippableWindowLabel,
  getLocalDateKey,
  getTaskSessionDurationMinutes,
  isTaskClosedOrTerminal,
  isTaskPastDue,
} from '@/features/tasks/antiProcrastinationScheduler';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  startFocusAlarmSound,
  stopFocusAlarmSound,
} from '@/services/native/focusAlarmAudio';
import {
  clearPendingAlarmIntent,
  disableAlarmExitLock,
  enableAlarmExitLock,
  setNativeKeepScreenOn,
  suppressExitLockForPermissionDialog,
} from '@/services/native/focusExitLock';
import {
  isNativeLiveCameraAvailable,
  subscribeToLiveCameraStatus,
  subscribeToLiveVisionFrames,
} from '@/services/native/focusVisionBridge';
import {
  clearStaleLastNotificationResponse,
  dismissDeliveredNotifications,
} from '@/services/notifications/notificationService';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTaskStore } from '@/store/taskStore';
import type { CheckpointTargetItem } from '@/types/task';

const REQUIRED_CONSECUTIVE_FRAMES = 2;
const SKIP_UNLOCK_HOVER_SECONDS = 30;

function readSingleParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return typeof value === 'string' ? value : undefined;
}

export default function CameraCheckpointScreen() {
  // Version 11 Fix 3: Keep display strictly awake throughout camera scanning & transition
  useKeepAwake();

  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const cameraRef = useRef<CameraView | null>(null);
  const [permission, requestPermission, getPermission] = useCameraPermissions();

  const rawParams = useLocalSearchParams<{
    mode?: string | string[];
    taskId?: string | string[];
    duration?: string | string[];
    item?: string | string[];
    alarm?: string | string[];
  }>();

  const mode = readSingleParam(rawParams.mode);
  const paramTaskId = readSingleParam(rawParams.taskId);
  const paramDuration = readSingleParam(rawParams.duration);
  const paramItem = readSingleParam(rawParams.item);
  const paramAlarm = readSingleParam(rawParams.alarm);

  const tasks = useTaskStore((s) => s.tasks);
  const updateTask = useTaskStore((s) => s.updateTask);
  const preferences = useSettingsStore((s) => s.preferences);
  const showToast = useSettingsStore((s) => s.showToast);
  const hideToast = useSettingsStore((s) => s.hideToast);

  const activeSession = useFocusStore((s) => s.activeSession);
  const startSession = useFocusStore((s) => s.startSession);
  const recordCheckpointResult = useFocusStore((s) => s.recordCheckpointResult);
  const recordMidCheckpointResult = useFocusStore((s) => s.recordMidCheckpointResult);
  const exitCheckpointToActive = useFocusStore((s) => s.exitCheckpointToActive);
  const skipTaskBeforeStart = useFocusStore((s) => s.skipTaskBeforeStart);
  const missUntouchedAlarmAndReschedule = useFocusStore(
    (s) => s.missUntouchedAlarmAndReschedule,
  );

  const isMidSessionMode = mode === 'mid' && Boolean(activeSession);
  const isGateMode = !isMidSessionMode && (mode === 'gate' || !activeSession);
  const isAlarmMode = isGateMode && paramAlarm === '1';

  // Hold native FLAG_KEEP_SCREEN_ON throughout camera verification so screen never sleeps at verification
  useEffect(() => {
    void setNativeKeepScreenOn(true);
  }, []);

  const linkedTask = useMemo(() => {
    const id = paramTaskId || activeSession?.taskId || null;
    return id ? tasks.find((t) => t.id === id) ?? null : null;
  }, [paramTaskId, activeSession?.taskId, tasks]);

  // Strictly read-only target item resolved synchronously from task/session setup configuration
  const itemOption = useMemo(() => {
    const cleanParam =
      typeof paramItem === 'string' && paramItem.trim().length > 0 ? paramItem.trim() : null;
    return getCheckpointItemOption(cleanParam ?? linkedTask?.requiredCheckpointItem ?? 'book');
  }, [paramItem, linkedTask?.requiredCheckpointItem]);

  const targetItem: CheckpointTargetItem = itemOption.key;
  const targetShortLabel = itemOption.shortLabel || 'Book';
  const sessionBindKey = `${mode ?? 'gate'}::${paramTaskId ?? activeSession?.id ?? 'open'}::${targetItem}`;

  const [facing, setFacing] = useState<CameraType>('back');
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [mountError, setMountError] = useState<string | null>(null);
  const [alarmRinging, setAlarmRinging] = useState(isAlarmMode);
  const [consecutiveMatches, setConsecutiveMatches] = useState(0);
  const [verified, setVerified] = useState(false);
  const [exitHandled, setExitHandled] = useState(false);
  const [liveEval, setLiveEval] = useState<LiveFrameEvaluation | null>(null);
  const [cameraInstanceKey, setCameraInstanceKey] = useState(0);
  const [isScreenFocused, setIsScreenFocused] = useState(true);
  const [isAppActive, setIsAppActive] = useState(() => AppState.currentState === 'active');
  const [hoverElapsedSeconds, setHoverElapsedSeconds] = useState(0);
  const [nowClockMs, setNowClockMs] = useState(() => Date.now());

  // Refs for race-free real-time frame evaluation, untouched alarm tracking & strict navigation lock
  const activeTargetRef = useRef<CheckpointTargetItem>(targetItem);
  const consecutiveMatchesRef = useRef(0);
  const blurGraceUsedRef = useRef(false);
  const verifiedLockRef = useRef(false);
  const allowExitRef = useRef(false);
  const lastLockWarningAtRef = useRef(0);
  const canShowSkipRef = useRef(false);
  const canSkipByDeadlineRef = useRef(true);
  const lastUserTouchAtRef = useRef(0);
  const prevSessionBindKeyRef = useRef(sessionBindKey);

  const plannedMinutes = useMemo(() => {
    const parsed = Number(paramDuration);
    if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 240) {
      return Math.round(parsed);
    }
    if (linkedTask) {
      return getTaskSessionDurationMinutes(linkedTask, preferences.focusDefaultMinutes);
    }
    return preferences.focusDefaultMinutes || 45;
  }, [paramDuration, linkedTask, preferences.focusDefaultMinutes]);

  const unskippableWindowLabel = useMemo(
    () => formatUnskippableWindowLabel(plannedMinutes),
    [plannedMinutes],
  );

  // Version 10 Feature 1: Hide & block Skip when (deadline - now) <= (sessionDurationMs + 1 hour)
  const canSkipByDeadline = useMemo(
    () =>
      canSkipAndRescheduleTask(
        linkedTask,
        nowClockMs,
        plannedMinutes,
        preferences.focusDefaultMinutes,
      ),
    [linkedTask, nowClockMs, plannedMinutes, preferences.focusDefaultMinutes],
  );
  const canShowSkipButton =
    isGateMode && hoverElapsedSeconds >= SKIP_UNLOCK_HOVER_SECONDS && canSkipByDeadline;

  useEffect(() => {
    activeTargetRef.current = targetItem;
  }, [targetItem]);

  useEffect(() => {
    canShowSkipRef.current = canShowSkipButton;
    canSkipByDeadlineRef.current = canSkipByDeadline;
  }, [canShowSkipButton, canSkipByDeadline]);

  const nativeStreamAvailable = isNativeLiveCameraAvailable();

  const recordUserTouch = useCallback(() => {
    lastUserTouchAtRef.current = Date.now();
  }, []);

  // Immediately clear any status-bar/heads-up alarm banners when the AI Camera Gate mounts
  useEffect(() => {
    void dismissDeliveredNotifications();
  }, []);

  // Keep wall-clock timestamp updated every 1s on Gate Mode so the 1-hour deadline lock stays exact
  useEffect(() => {
    if (!isGateMode || !isScreenFocused) return;
    const clockId = setInterval(() => {
      setNowClockMs(Date.now());
    }, 1000);
    return () => clearInterval(clockId);
  }, [isGateMode, isScreenFocused]);

  // Reset detector tracking and 30-second skip timer ONLY when switching to a fresh session
  useEffect(() => {
    lastUserTouchAtRef.current = Date.now();
    if (prevSessionBindKeyRef.current === sessionBindKey) {
      return;
    }
    prevSessionBindKeyRef.current = sessionBindKey;
    consecutiveMatchesRef.current = 0;
    verifiedLockRef.current = false;
    allowExitRef.current = false;
    const resetTimer = setTimeout(() => {
      setConsecutiveMatches(0);
      setVerified(false);
      setExitHandled(false);
      setLiveEval(null);
      setMountError(null);
      setTorchEnabled(false);
      setAlarmRinging(isAlarmMode);
      setHoverElapsedSeconds(0);
      setNowClockMs(Date.now());
      setCameraInstanceKey((k) => k + 1);
    }, 0);
    return () => {
      clearTimeout(resetTimer);
    };
  }, [sessionBindKey, isAlarmMode]);

  // Track foreground app state and refresh camera permission when returning from Settings
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      setIsAppActive(active);
      if (active) {
        setNowClockMs(Date.now());
        void getPermission();
      }
    });
    return () => sub.remove();
  }, [getPermission]);

  // Fix 1: Detect stale/already-skipped alarm intents (e.g. reopened from Android Recents)
  const isStaleSkippedAlarm = useMemo(() => {
    if (!isAlarmMode || !linkedTask || verified || exitHandled) return false;
    if (isTaskClosedOrTerminal(linkedTask, nowClockMs) || isTaskPastDue(linkedTask, nowClockMs)) {
      return true;
    }
    if (linkedTask.rescheduledStartAt) {
      const nextMs = new Date(linkedTask.rescheduledStartAt).getTime();
      if (!Number.isNaN(nextMs) && nextMs > nowClockMs) return true;
    }
    if (linkedTask.status === 'skipped') {
      return true;
    }
    return false;
  }, [isAlarmMode, linkedTask, verified, exitHandled, nowClockMs]);

  useEffect(() => {
    if (!isStaleSkippedAlarm) return;
    allowExitRef.current = true;
    const nextMs = linkedTask?.rescheduledStartAt
      ? new Date(linkedTask.rescheduledStartAt).getTime()
      : 0;
    void (async () => {
      await stopFocusAlarmSound();
      await disableAlarmExitLock();
      await clearPendingAlarmIntent(linkedTask?.id ?? null, Number.isNaN(nextMs) ? 0 : nextMs);
      await clearStaleLastNotificationResponse();
      if (router.canDismiss()) {
        router.dismissAll();
      }
      router.replace('/(tabs)/home');
    })();
  }, [isStaleSkippedAlarm, linkedTask?.id, linkedTask?.rescheduledStartAt]);

  // Strictly scope bottom-swipe / screen-pinning exit lock ONLY to AI Camera Gate while
  // actively mounted, focused, and awaiting verification (never after verified or skipped).
  useEffect(() => {
    if (
      !isAlarmMode ||
      isStaleSkippedAlarm ||
      !isScreenFocused ||
      verified ||
      exitHandled ||
      !permission?.granted
    ) {
      return;
    }
    void enableAlarmExitLock(linkedTask?.id ?? null, targetItem);
    return () => {
      void disableAlarmExitLock();
    };
  }, [
    isAlarmMode,
    isStaleSkippedAlarm,
    isScreenFocused,
    verified,
    exitHandled,
    permission?.granted,
    linkedTask?.id,
    targetItem,
  ]);

  // Anti-trap safety guardrail: unconditionally tear down all exit locks on unmount
  useEffect(() => {
    return () => {
      allowExitRef.current = true;
      void disableAlarmExitLock();
    };
  }, []);

  // Track active camera hover time on AI Camera Gate; unlock Skip button strictly after 30 seconds
  const isCameraHoverActive =
    isGateMode &&
    Boolean(permission?.granted) &&
    !mountError &&
    !verified &&
    isScreenFocused &&
    isAppActive;

  useEffect(() => {
    if (!isCameraHoverActive || hoverElapsedSeconds >= SKIP_UNLOCK_HOVER_SECONDS) {
      return;
    }
    const intervalId = setInterval(() => {
      setHoverElapsedSeconds((prev) =>
        prev >= SKIP_UNLOCK_HOVER_SECONDS ? SKIP_UNLOCK_HOVER_SECONDS : prev + 1,
      );
    }, 1000);
    return () => {
      clearInterval(intervalId);
    };
  }, [isCameraHoverActive, hoverElapsedSeconds]);

  // Play native looping alarm sound + vibration while waiting for scan on auto-start alarm
  useEffect(() => {
    if (!isAlarmMode || isStaleSkippedAlarm) return;
    lastUserTouchAtRef.current = Date.now();
    void startFocusAlarmSound();
    return () => {
      void stopFocusAlarmSound();
    };
  }, [isAlarmMode, isStaleSkippedAlarm]);

  const silenceAlarm = useCallback(async () => {
    setAlarmRinging(false);
    await stopFocusAlarmSound();
  }, []);

  /**
   * Immediately tears down all native exit locks (stopLockTask, system bars, window flags,
   * scoped lifecycle callbacks) and navigation gesture interceptors BEFORE leaving AI Camera Gate.
   */
  const releaseAllGateLocks = useCallback(async () => {
    allowExitRef.current = true;
    const nav = navigation as unknown as {
      setOptions?: (options: Record<string, unknown>) => void;
    };
    nav.setOptions?.({ gestureEnabled: true });
    await disableAlarmExitLock();
  }, [navigation]);

  const clearGateWarningToast = useCallback(() => {
    const currentToast = useSettingsStore.getState().toast;
    if (
      currentToast?.message.startsWith('Hover over your ') ||
      currentToast?.message.startsWith('1 hour or less ') ||
      currentToast?.message.startsWith('Unskippable window')
    ) {
      hideToast();
    }
  }, [hideToast]);

  const notifyGateLocked = useCallback(() => {
    if (allowExitRef.current || verifiedLockRef.current) return;
    const now = Date.now();
    if (now - lastLockWarningAtRef.current < 1600) return;
    lastLockWarningAtRef.current = now;
    const label = getCheckpointItemOption(activeTargetRef.current).shortLabel.toLowerCase();
    if (!canSkipByDeadlineRef.current) {
      showToast(
        `Unskippable window (≤ ${unskippableWindowLabel} before deadline) — skipping is locked. Scan your ${label} to start.`,
        'warning',
      );
      return;
    }
    showToast(
      canShowSkipRef.current
        ? `Hover over your ${label} to auto-start, or tap Skip & Reschedule (+1 hour).`
        : `Hover over your ${label} inside the guide box to start your session.`,
      'warning',
    );
  }, [showToast, unskippableWindowLabel]);

  // Untouched Alarm Auto-Miss (3 continuous minutes untouched -> stop alarm, release lock, mark Missed)
  const handleUntouchedAlarmTimeout = useCallback(async () => {
    if (verifiedLockRef.current) return;
    verifiedLockRef.current = true;
    setExitHandled(true);
    setTorchEnabled(false);
    setHoverElapsedSeconds(0);
    await releaseAllGateLocks();
    await silenceAlarm();
    await clearStaleLastNotificationResponse();
    clearGateWarningToast();

    const { rescheduledForIso } = await missUntouchedAlarmAndReschedule(
      linkedTask?.id ?? null,
      linkedTask?.title ?? 'Scheduled Focus Session',
      plannedMinutes,
    );
    await clearPendingAlarmIntent(
      linkedTask?.id ?? null,
      rescheduledForIso ? new Date(rescheduledForIso).getTime() : 0,
    );

    if (rescheduledForIso) {
      const nextLabel = formatTimeShort(new Date(rescheduledForIso));
      showToast(
        `Alarm untouched for 3 min — marked Missed & rescheduled for ${nextLabel} (+1 hr).`,
        'warning',
      );
    } else {
      showToast(
        'Alarm untouched for 3 min — marked Missed (within 1h of due date).',
        'warning',
      );
    }

    router.replace('/focus/completed');
  }, [
    releaseAllGateLocks,
    silenceAlarm,
    clearGateWarningToast,
    missUntouchedAlarmAndReschedule,
    linkedTask?.id,
    linkedTask?.title,
    plannedMinutes,
    showToast,
  ]);

  useEffect(() => {
    if (!isAlarmMode || !alarmRinging || verified || !isScreenFocused) {
      return;
    }
    if (lastUserTouchAtRef.current === 0) {
      lastUserTouchAtRef.current = Date.now();
    }
    const intervalId = setInterval(() => {
      if (verifiedLockRef.current) return;
      if (Date.now() - lastUserTouchAtRef.current >= ALARM_UNTOUCHED_TIMEOUT_MS) {
        void handleUntouchedAlarmTimeout();
      }
    }, 1000);
    return () => {
      clearInterval(intervalId);
    };
  }, [isAlarmMode, alarmRinging, verified, isScreenFocused, handleUntouchedAlarmTimeout]);

  // Focus-scoped Android hardware Back & swipe-back lock (strictly active ONLY while awaiting verification)
  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      setNowClockMs(Date.now());
      lastUserTouchAtRef.current = Date.now();

      const nav = navigation as unknown as {
        isFocused?: () => boolean;
        setOptions: (options: Record<string, unknown>) => void;
        addListener: (
          event: 'beforeRemove',
          callback: (e: { preventDefault: () => void }) => void,
        ) => () => void;
      };

      const shouldBlockNav = isGateMode && !verified && !exitHandled;
      nav.setOptions({ gestureEnabled: !shouldBlockNav });

      const beforeRemoveSub = shouldBlockNav
        ? nav.addListener('beforeRemove', (e) => {
            if (allowExitRef.current) return;
            e.preventDefault();
            notifyGateLocked();
          })
        : null;

      const backSub =
        shouldBlockNav && Platform.OS === 'android'
          ? BackHandler.addEventListener('hardwareBackPress', () => {
              if (allowExitRef.current || nav.isFocused?.() === false) {
                return false;
              }
              notifyGateLocked();
              return true;
            })
          : null;

      return () => {
        setIsScreenFocused(false);
        setTorchEnabled(false);
        nav.setOptions({ gestureEnabled: true });
        void disableAlarmExitLock();
        beforeRemoveSub?.();
        backSub?.remove();
        clearGateWarningToast();
      };
    }, [isGateMode, verified, exitHandled, navigation, notifyGateLocked, clearGateWarningToast]),
  );

  const unlockAndStartFocusSession = useCallback(
    async (evaluation: LiveFrameEvaluation) => {
      setExitHandled(true);
      setHoverElapsedSeconds(0);
      setTorchEnabled(false);
      // Immediately tear down all exit locks, screen pinning, and navigation interceptors BEFORE leaving
      await releaseAllGateLocks();
      await clearPendingAlarmIntent(linkedTask?.id ?? null, 0);
      await silenceAlarm();
      await clearStaleLastNotificationResponse();
      clearGateWarningToast();
      if (Platform.OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      }

      const activeOpt = getCheckpointItemOption(activeTargetRef.current);
      const detectedObjects =
        evaluation.matchedObjects.length > 0 ? evaluation.matchedObjects : [activeOpt.shortLabel];

      if (isMidSessionMode) {
        await recordMidCheckpointResult(true, {
          detectedObjects,
          confidence: evaluation.confidence,
        });
        showToast(
          `${activeOpt.shortLabel} verified (${Math.round(evaluation.confidence * 100)}%) — mid-session check passed!`,
          'success',
        );
        router.replace('/focus/active');
        return;
      }

      if (isGateMode) {
        if (linkedTask) {
          await updateTask(linkedTask.id, {
            lastAutoStartedDate: getLocalDateKey(new Date()),
            lastSkippedAt: null,
            rescheduledStartAt: null,
            status: 'in_progress',
          });
        }

        await startSession({
          taskId: linkedTask?.id ?? null,
          taskTitleSnapshot: linkedTask?.title ?? 'Verified Focus Session',
          plannedDurationMinutes: plannedMinutes,
          checkpointEnabled: true,
        });

        await recordCheckpointResult({
          detectedObjects,
          verificationResult: 'passed',
          confidence: evaluation.confidence,
        });

        showToast(
          `${activeOpt.shortLabel} verified (${Math.round(evaluation.confidence * 100)}%) — focus timer started!`,
          'success',
        );
        router.replace('/focus/active');
        return;
      }

      await recordCheckpointResult({
        detectedObjects,
        verificationResult: 'passed',
        confidence: evaluation.confidence,
      });
      await exitCheckpointToActive();
      router.replace('/focus/active');
    },
    [
      releaseAllGateLocks,
      silenceAlarm,
      clearGateWarningToast,
      isMidSessionMode,
      recordMidCheckpointResult,
      isGateMode,
      linkedTask,
      updateTask,
      startSession,
      plannedMinutes,
      recordCheckpointResult,
      showToast,
      exitCheckpointToActive,
    ],
  );

  // Subscribe to continuous native CameraX + center-ROI MediaPipe 3D Object Detector frames (~2.5 FPS)
  useEffect(() => {
    if (!permission?.granted || !nativeStreamAvailable) return;

    const statusSub = subscribeToLiveCameraStatus((status) => {
      if (status.error) {
        setMountError(status.error);
      } else if (status.ready) {
        setMountError(null);
      }
    });

    const frameSub = subscribeToLiveVisionFrames((frame) => {
      if (verifiedLockRef.current) return;

      const currentTarget = activeTargetRef.current;
      if (frame.targetItem && frame.targetItem !== currentTarget) {
        return;
      }

      const latestPrefs = useSettingsStore.getState().preferences;
      const evalResult = evaluateLiveVisionFrame(frame, currentTarget, {
        mediaPipeThreshold: latestPrefs.aiMediaPipeThreshold,
        fineClassThreshold: latestPrefs.aiCheckpointConfidenceThreshold,
      });
      setLiveEval(evalResult);

      if (evalResult.matched) {
        blurGraceUsedRef.current = false;
        const nextCount = consecutiveMatchesRef.current + 1;
        consecutiveMatchesRef.current = nextCount;
        setConsecutiveMatches(nextCount);

        if (nextCount >= REQUIRED_CONSECUTIVE_FRAMES) {
          verifiedLockRef.current = true;
          setVerified(true);
          void unlockAndStartFocusSession(evalResult);
        }
      } else if (evalResult.hardRejected || blurGraceUsedRef.current) {
        blurGraceUsedRef.current = false;
        if (consecutiveMatchesRef.current !== 0) {
          consecutiveMatchesRef.current = 0;
          setConsecutiveMatches(0);
        }
      } else if (consecutiveMatchesRef.current > 0) {
        // Allow 1 transitional autofocus-blur frame before resetting match streak
        blurGraceUsedRef.current = true;
      }
    });

    return () => {
      statusSub.remove();
      frameSub.remove();
    };
  }, [permission?.granted, nativeStreamAvailable, unlockAndStartFocusSession]);

  const handleToggleTorch = () => {
    recordUserTouch();
    if (facing === 'front') {
      setFacing('back');
      setTorchEnabled(true);
      return;
    }
    setTorchEnabled((prev) => !prev);
  };

  const handleFlipCamera = () => {
    recordUserTouch();
    setFacing((current) => {
      const next = current === 'back' ? 'front' : 'back';
      if (next === 'front') {
        setTorchEnabled(false);
      }
      return next;
    });
  };

  const handleSkipGate = async () => {
    if (verifiedLockRef.current) return;
    recordUserTouch();
    // Version 10 Feature 1: Strictly block skipping when (deadline - now) <= (sessionDurationMs + 1h)
    if (
      !canSkipAndRescheduleTask(
        linkedTask,
        Date.now(),
        plannedMinutes,
        preferences.focusDefaultMinutes,
      )
    ) {
      showToast(
        `Unskippable window (≤ ${unskippableWindowLabel} before deadline) — Skip & Reschedule is disabled.`,
        'warning',
      );
      return;
    }

    verifiedLockRef.current = true;
    setExitHandled(true);
    setTorchEnabled(false);
    setHoverElapsedSeconds(0);
    hideToast();

    // Immediately release all exit locks, screen pinning, and navigation interceptors BEFORE leaving
    await releaseAllGateLocks();
    await silenceAlarm();
    await clearStaleLastNotificationResponse();

    // Fix 1: Atomically persist Skipped + lastSkippedAt + rescheduledStartAt AND clear stale
    // Android launch Intent extras (setIntent(Intent())) before navigating away.
    const { rescheduledForIso, markedMissed } = await skipTaskBeforeStart(
      linkedTask?.id ?? null,
      linkedTask?.title ?? 'Scheduled Focus Session',
      plannedMinutes,
    );

    await clearPendingAlarmIntent(
      linkedTask?.id ?? null,
      rescheduledForIso ? new Date(rescheduledForIso).getTime() : 0,
    );
    await disableAlarmExitLock();

    if (markedMissed || !rescheduledForIso) {
      showToast(
        'Due date reached — marked Missed with zero +1h retries.',
        'warning',
      );
    } else {
      const nextLabel = formatTimeShort(new Date(rescheduledForIso));
      showToast(
        `Marked Skipped — rescheduled for ${nextLabel} (+1 hr) with 5-min warning & alarm.`,
        'warning',
      );
    }
    if (router.canDismiss()) {
      router.dismissAll();
    }
    router.replace('/focus/completed');
  };

  const handleReturnMidSession = async () => {
    recordUserTouch();
    setExitHandled(true);
    setTorchEnabled(false);
    await releaseAllGateLocks();
    clearGateWarningToast();
    if (!isMidSessionMode) {
      await exitCheckpointToActive();
    }
    router.replace('/focus/active');
  };

  const overlayLabel = verified
    ? `Verified: ${targetShortLabel} · Auto-starting ✓`
    : consecutiveMatches > 0
      ? `Locking on ${targetShortLabel} (${consecutiveMatches}/${REQUIRED_CONSECUTIVE_FRAMES})...`
      : `Aim at: ${targetShortLabel}`;

  return (
    <ScreenBackground variant="checkpoint">
      <View style={styles.flexOne} onTouchStart={recordUserTouch}>
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: insets.top + Spacing.md,
              paddingBottom: insets.bottom + Spacing.xxl,
            },
          ]}
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
        >
          <View style={styles.inner}>
            {/* Top Bar: X close button intentionally removed in Gate Mode so user cannot bypass */}
            <View style={styles.topRow}>
              {isGateMode ? (
                <View style={styles.lockBadge}>
                  <AppIcon name="lock" size={16} color="#55dda0" />
                </View>
              ) : (
                <Pressable
                  onPress={() => void handleReturnMidSession()}
                  accessibilityLabel="Return to focus"
                  style={styles.topBtn}
                >
                  <AppIcon name="close" size={20} color="#ffffff" />
                </Pressable>
              )}
              <Text style={[Typography.h3, { color: '#ffffff' }]}>
                {isGateMode ? 'AI Camera Gate' : 'AI Visual Checkpoint'}
              </Text>
              <View style={styles.topSpacer} />
            </View>

            {/* Active Ringing Alarm Banner */}
            {alarmRinging ? (
              <View style={styles.alarmBanner}>
                <AppIcon name="bell" size={18} color="#ffc83d" />
                <View style={styles.alarmCopy}>
                  <Text style={[Typography.bodySemiBold, { color: '#ffc83d' }]}>
                    Focus Alarm Active · Exit Locked
                  </Text>
                  <Text style={[Typography.small, { color: 'rgba(255,255,255,0.88)' }]}>
                    Center your physical {targetShortLabel.toLowerCase()} inside the brackets to
                    silence the alarm and unlock {linkedTask ? `"${linkedTask.title}"` : 'focus'}.
                  </Text>
                </View>
              </View>
            ) : null}

            {!permission ? (
              <View style={styles.centerBox}>
                <Text style={[Typography.body, { color: 'rgba(255,255,255,0.72)' }]}>
                  Checking camera permissions...
                </Text>
              </View>
            ) : !permission.granted ? (
              <View style={styles.explainerWrap}>
                <PermissionExplainer
                  icon="camera"
                  title={`Hover over your ${targetShortLabel} to start`}
                  description={
                    permission.canAskAgain
                      ? `Allow camera access so offline MediaPipe 3D Object AI can verify your ${targetShortLabel.toLowerCase()} hands-free before starting.`
                      : 'Camera access was previously denied. Open Android App Settings to allow Camera permission, then return here.'
                  }
                  privacyNote="Offline MediaPipe 3D Object AI · Frame deleted immediately (imagePath: null)."
                  primaryLabel={
                    permission.canAskAgain ? 'Allow Camera Access' : 'Open App Settings'
                  }
                  onPrimaryPress={() => {
                    recordUserTouch();
                    void suppressExitLockForPermissionDialog(20_000);
                    if (permission.canAskAgain) {
                      void requestPermission();
                    } else {
                      void Linking.openSettings();
                    }
                  }}
                  secondaryLabel={
                    isGateMode
                      ? canShowSkipButton
                        ? 'Skip & Reschedule (+1 hour)'
                        : undefined
                      : 'Return to Focus'
                  }
                  onSecondaryPress={
                    isGateMode
                      ? canShowSkipButton
                        ? () => void handleSkipGate()
                        : undefined
                      : () => void handleReturnMidSession()
                  }
                />
                {permission.canAskAgain ? (
                  <Pressable
                    onPress={() => {
                      recordUserTouch();
                      void suppressExitLockForPermissionDialog(20_000);
                      void Linking.openSettings();
                    }}
                    style={styles.settingsShortcut}
                  >
                    <Text
                      style={[Typography.small, { color: palette.accentMint, fontWeight: '700' }]}
                    >
                      Permission blocked? Open App Settings
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              <View style={styles.cameraFlow}>
                {/* Active Required Target Card (Read-Only from Task/Setup Configuration) */}
                <View style={styles.targetBanner}>
                  <View style={styles.targetIconBox}>
                    <AppIcon name="target" size={18} color="#55dda0" />
                  </View>
                  <View style={styles.alarmCopy}>
                    <Text style={[Typography.small, { color: 'rgba(255,255,255,0.62)' }]}>
                      {linkedTask ? linkedTask.title : `${plannedMinutes} min focus session`}
                    </Text>
                    <Text style={[Typography.bodySemiBold, { color: '#ffffff' }]}>
                      Required: {itemOption.label}
                    </Text>
                  </View>
                </View>

                {/* Hands-Free Continuous Hover Camera Frame */}
                <CheckpointCameraFrame
                  cameraRef={cameraRef}
                  facing={facing}
                  targetItem={targetItem}
                  active={!verified}
                  cameraInstanceKey={cameraInstanceKey}
                  torchEnabled={torchEnabled}
                  onToggleTorch={handleToggleTorch}
                  onFlipCamera={handleFlipCamera}
                  mountError={mountError}
                  onMountError={setMountError}
                  detectedOverlayLabel={overlayLabel}
                  consecutiveMatches={consecutiveMatches}
                  requiredMatches={REQUIRED_CONSECUTIVE_FRAMES}
                  isVerified={verified}
                  liveConfidence={liveEval?.confidence ?? 0}
                />

                {/* Real-Time Hands-Free 3D Object Readout */}
                <View
                  style={[
                    styles.liveStatusCard,
                    {
                      borderColor: verified
                        ? '#55dda0'
                        : consecutiveMatches > 0
                          ? '#ffc83d'
                          : 'rgba(255,255,255,0.14)',
                      backgroundColor: verified
                        ? 'rgba(34, 181, 115, 0.22)'
                        : 'rgba(255,255,255,0.07)',
                    },
                  ]}
                >
                  <View style={styles.liveHeaderRow}>
                    <AppIcon
                      name={verified ? 'check' : 'camera'}
                      size={18}
                      color={verified ? '#55dda0' : '#ffc83d'}
                    />
                    <Text style={[Typography.bodySemiBold, { color: '#ffffff', flex: 1 }]}>
                      {verified
                        ? `Hovering... Auto-starting ✓`
                        : !nativeStreamAvailable
                          ? 'Offline 3D Object AI requires the Android APK'
                          : consecutiveMatches > 0
                            ? `Hold steady (${consecutiveMatches}/${REQUIRED_CONSECUTIVE_FRAMES} frames matched)...`
                            : `Hover camera over your ${targetShortLabel.toLowerCase()}`}
                    </Text>
                  </View>

                  <Text
                    style={[Typography.small, { color: 'rgba(255,255,255,0.78)', lineHeight: 18 }]}
                  >
                    {!nativeStreamAvailable
                      ? 'Rebuild your Android APK with EAS to run offline MediaPipe EfficientDet-Lite2 3D object detection.'
                      : liveEval?.statusMessage || itemOption.promptHint}
                  </Text>

                  {liveEval && liveEval.topLabels.length > 0 ? (
                    <View style={styles.tagChipsRow}>
                      {liveEval.topLabels.slice(0, 3).map((lbl) => (
                        <View key={lbl.text} style={styles.liveTagPill}>
                          <Text style={[Typography.small, { color: '#d7f3e4', fontSize: 11 }]}>
                            {lbl.text} · {Math.round(lbl.confidence * 100)}%
                          </Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>

                {/* Skip & Reschedule (+1 hour): hidden until 30s AND strictly disabled when <= 1h to deadline */}
                {isGateMode ? (
                  canShowSkipButton ? (
                    <SecondaryButton
                      title="Skip & Reschedule (+1 hour)"
                      variant="dangerOutline"
                      compact
                      fullWidth
                      onPress={() => void handleSkipGate()}
                    />
                  ) : hoverElapsedSeconds >= SKIP_UNLOCK_HOVER_SECONDS && !canSkipByDeadline ? (
                    <View style={styles.finalHourLockPill}>
                      <AppIcon name="lock" size={14} color="#ffc83d" />
                      <Text style={[Typography.small, styles.finalHourLockText]}>
                        Within {unskippableWindowLabel} of deadline ({plannedMinutes}m session + 1h buffer) — Skip is locked.
                      </Text>
                    </View>
                  ) : null
                ) : (
                  <SecondaryButton
                    title="Return to Focus"
                    variant="ghost"
                    compact
                    fullWidth
                    onPress={() => void handleReturnMidSession()}
                  />
                )}

                <View style={styles.privacyFooter}>
                  <AppIcon name="lock" size={13} color="rgba(255,255,255,0.5)" />
                  <Text style={[Typography.small, styles.privacyText]}>
                    Offline MediaPipe 3D Object AI · Frame deleted immediately (imagePath: null).
                  </Text>
                </View>
              </View>
            )}
          </View>
        </ScrollView>
      </View>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: Spacing.xl,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: Layout.maxContentWidth,
    flex: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.md,
  },
  lockBadge: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(85, 221, 160, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(85, 221, 160, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(255,255,255,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topSpacer: {
    width: 40,
  },
  alarmBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radii.lg,
    backgroundColor: 'rgba(255, 138, 36, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255, 200, 61, 0.55)',
    marginBottom: Spacing.md,
  },
  alarmCopy: {
    flex: 1,
    gap: 2,
  },
  targetBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radii.lg,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  targetIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(85, 221, 160, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  explainerWrap: {
    marginTop: Spacing.xl,
    gap: Spacing.md,
  },
  settingsShortcut: {
    alignItems: 'center',
    paddingVertical: Spacing.sm,
  },
  cameraFlow: {
    gap: Spacing.md + 2,
  },
  liveStatusCard: {
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: Spacing.md + 2,
    gap: Spacing.sm,
  },
  liveHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  tagChipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 2,
  },
  liveTagPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: Radii.full,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  finalHourLockPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: Spacing.md,
    borderRadius: Radii.md,
    backgroundColor: 'rgba(255, 200, 61, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 200, 61, 0.35)',
  },
  finalHourLockText: {
    color: '#ffc83d',
    fontWeight: '600',
  },
  privacyFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: Spacing.xs,
  },
  privacyText: {
    color: 'rgba(255,255,255,0.56)',
  },
});
