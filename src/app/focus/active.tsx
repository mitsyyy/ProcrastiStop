import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppBlockingSettingsModal } from '@/components/blocker/AppBlockingSettingsModal';
import { BlockedAppShieldModal } from '@/components/blocker/BlockedAppShieldModal';
import { FocusTimer } from '@/components/focus/FocusTimer';
import { SessionControlBar } from '@/components/focus/SessionControlBar';
import { AppIcon } from '@/components/ui/AppIcon';
import { ConfirmationModal } from '@/components/ui/ConfirmationModal';
import { EmptyState } from '@/components/ui/EmptyState';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import {
  formatMinSec,
  getMaxPausesAllowed,
  getPauseLockoutRemainingSeconds,
} from '@/features/focus/pausePolicy';
import {
  canSkipAndRescheduleTask,
  formatTimeShort,
  formatUnskippableWindowLabel,
  getLocalDateKey,
  SKIP_RESCHEDULE_DELAY_MS,
} from '@/features/tasks/antiProcrastinationScheduler';
import { useFocusTicker } from '@/hooks/useFocusTicker';
import { setNativeKeepScreenOn } from '@/services/native/focusExitLock';
import { useBlockerStore } from '@/store/blockerStore';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTaskStore } from '@/store/taskStore';

export default function ActiveFocusScreen() {
  useKeepAwake();

  const insets = useSafeAreaInsets();
  const {
    taskId: alarmTaskId,
    autoStart,
    blockedPkg,
    blockedName,
    blockedTs,
  } = useLocalSearchParams<{
    taskId?: string;
    autoStart?: string;
    blockedPkg?: string;
    blockedName?: string;
    blockedTs?: string;
  }>();
  const [endModalVisible, setEndModalVisible] = useState(false);
  const [appBlockingModalVisible, setAppBlockingModalVisible] = useState(false);
  const [nextRetryLabel, setNextRetryLabel] = useState('1 hour from now');
  const autoStartTriggeredRef = useRef(false);
  const lastHandledBlockedRef = useRef<string | null>(null);

  const tasks = useTaskStore((s) => s.tasks);
  const activeSession = useFocusStore((s) => s.activeSession);
  const lastCompletedSession = useFocusStore((s) => s.lastCompletedSession);
  const remainingSeconds = useFocusStore((s) => s.remainingSeconds);
  const pauseRemainingSeconds = useFocusStore((s) => s.pauseRemainingSeconds);
  const midCheckpointGraceEndsAtMs = useFocusStore((s) => s.midCheckpointGraceEndsAtMs);
  const midCheckpointGraceRemainingSeconds = useFocusStore(
    (s) => s.midCheckpointGraceRemainingSeconds,
  );
  const midCheckpointStatus = useFocusStore((s) => s.midCheckpointStatus);
  const startSession = useFocusStore((s) => s.startSession);
  const pauseSession = useFocusStore((s) => s.pauseSession);
  const resumeSession = useFocusStore((s) => s.resumeSession);
  const recordInterruption = useFocusStore((s) => s.recordInterruption);
  const skipSessionAndReschedule = useFocusStore((s) => s.skipSessionAndReschedule);
  const hadActiveSessionRef = useRef(Boolean(activeSession));

  const blockerSettings = useBlockerStore((s) => s.settings);
  const activeBlockedAppModal = useBlockerStore((s) => s.activeBlockedAppModal);
  const presentRealBlockedAppShield = useBlockerStore((s) => s.presentRealBlockedAppShield);
  const dismissBlockedAppModal = useBlockerStore((s) => s.dismissBlockedAppModal);
  const toggleBlockDuringFocus = useBlockerStore((s) => s.toggleBlockDuringFocus);

  const preferences = useSettingsStore((s) => s.preferences);
  const showToast = useSettingsStore((s) => s.showToast);

  // Fix 3: Keep screen awake through scan -> active timer transition, release safely on leave
  useEffect(() => {
    void setNativeKeepScreenOn(true);
    return () => {
      void setNativeKeepScreenOn(false);
    };
  }, []);

  const linkedTask = activeSession?.taskId
    ? (tasks.find((t) => t.id === activeSession.taskId) ?? null)
    : null;

  const activePlannedMinutes =
    activeSession?.plannedDurationMinutes ?? preferences.focusDefaultMinutes;

  const openEndModal = () => {
    if (
      !canSkipAndRescheduleTask(
        linkedTask,
        Date.now(),
        activePlannedMinutes,
        preferences.focusDefaultMinutes,
      )
    ) {
      showToast(
        `Unskippable window (≤ ${formatUnskippableWindowLabel(activePlannedMinutes)} before deadline) — Skip & Reschedule is locked.`,
        'warning',
      );
      return;
    }
    setNextRetryLabel(formatTimeShort(new Date(Date.now() + SKIP_RESCHEDULE_DELAY_MS)));
    setEndModalVisible(true);
  };

  useEffect(() => {
    if (!blockedPkg) return;
    const key = `${blockedPkg}::${blockedTs ?? blockedName ?? ''}`;
    if (lastHandledBlockedRef.current === key) return;
    lastHandledBlockedRef.current = key;
    presentRealBlockedAppShield(blockedPkg, blockedName || blockedPkg);
    void recordInterruption();
  }, [blockedPkg, blockedName, blockedTs, presentRealBlockedAppShield, recordInterruption]);

  useEffect(() => {
    if (activeSession) {
      hadActiveSessionRef.current = true;
      return;
    }
    if (hadActiveSessionRef.current && lastCompletedSession) {
      hadActiveSessionRef.current = false;
      router.replace('/focus/completed');
    }
  }, [activeSession, lastCompletedSession]);

  // Support Android full-screen alarm deep-link: procrastistop://focus/active?taskId=...&autoStart=1
  useEffect(() => {
    if (autoStart !== '1' || autoStartTriggeredRef.current) return;
    if (activeSession?.status === 'active' || activeSession?.status === 'paused') {
      autoStartTriggeredRef.current = true;
      return;
    }
    autoStartTriggeredRef.current = true;

    const launchFromAlarm = async () => {
      const currentTasks = useTaskStore.getState().tasks;
      const targetTask =
        (alarmTaskId ? currentTasks.find((t) => t.id === alarmTaskId) : undefined) ??
        currentTasks.find(
          (t) => t.status !== 'completed' && t.status !== 'cancelled' && t.status !== 'missed',
        ) ??
        null;

      if (targetTask) {
        const minutes =
          targetTask.estimatedMinutes && targetTask.estimatedMinutes >= 10
            ? Math.min(targetTask.estimatedMinutes, 240)
            : preferences.focusDefaultMinutes;

        await useTaskStore.getState().updateTask(targetTask.id, {
          lastAutoStartedDate: getLocalDateKey(new Date()),
          rescheduledStartAt: null,
          status: 'in_progress',
        });

        await startSession({
          taskId: targetTask.id,
          taskTitleSnapshot: targetTask.title,
          plannedDurationMinutes: minutes,
          checkpointEnabled: preferences.checkpointEnabled,
        });
        showToast(`Focus alarm started "${targetTask.title}".`, 'info');
      } else {
        await startSession({
          taskId: null,
          taskTitleSnapshot: 'Scheduled Focus Session',
          plannedDurationMinutes: preferences.focusDefaultMinutes,
          checkpointEnabled: preferences.checkpointEnabled,
        });
      }
    };

    void launchFromAlarm();
  }, [
    autoStart,
    alarmTaskId,
    activeSession,
    preferences.focusDefaultMinutes,
    preferences.checkpointEnabled,
    startSession,
    showToast,
  ]);

  const handleAutoCompleted = useCallback(() => {
    router.replace('/focus/completed');
  }, []);

  const handlePauseExpired = useCallback(() => {
    showToast(
      '5-minute pause expired. Session saved as Incomplete / Paused Timeout.',
      'warning',
      4500,
    );
    router.replace('/focus/completed');
  }, [showToast]);

  useFocusTicker(handleAutoCompleted, handlePauseExpired);

  if (!activeSession) {
    return (
      <ScreenBackground variant="focus">
        <View style={[styles.emptyWrap, { paddingTop: insets.top + Spacing.xl }]}>
          <EmptyState
            icon="target"
            title="No active focus session"
            description="Start a new focus block from the setup screen to track your progress."
            actionLabel="Set up focus session"
            onAction={() => router.replace('/focus/setup')}
          />
          <SecondaryButton
            title="Back to Home"
            onPress={() => router.replace('/(tabs)/home')}
          />
        </View>
      </ScreenBackground>
    );
  }

  const isSessionRunning = activeSession.status === 'active';
  const isPaused = activeSession.status === 'paused';

  const totalPlannedSeconds = activeSession.plannedDurationMinutes * 60;
  const elapsedSeconds = Math.max(0, totalPlannedSeconds - remainingSeconds);
  const lockoutRemaining = getPauseLockoutRemainingSeconds(elapsedSeconds);
  const maxPauses = getMaxPausesAllowed(activeSession.plannedDurationMinutes);
  const pausesRemaining = Math.max(0, maxPauses - activeSession.pauseCount);
  const pauseLocked = isSessionRunning && (lockoutRemaining > 0 || pausesRemaining <= 0);

  const showMidSessionBanner =
    isSessionRunning && midCheckpointStatus === 'pending' && midCheckpointGraceEndsAtMs !== null;

  const triggerHaptic = () => {
    if (Platform.OS !== 'web') {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    }
  };

  const handleTogglePause = async () => {
    triggerHaptic();
    if (isSessionRunning) {
      const result = await pauseSession();
      if (!result.ok) {
        if (result.reason === 'lockout') {
          showToast(
            `Pause unlocks in ${formatMinSec(result.unlockInSeconds)}`,
            'warning',
            4000,
          );
        } else if (result.reason === 'limit') {
          showToast(
            `Pause limit reached (${result.maxPauses}/${result.maxPauses} used for this ${activeSession.plannedDurationMinutes}m session).`,
            'warning',
            4000,
          );
        }
      }
      return;
    }
    await resumeSession();
  };

  const handleOpenAppBlocking = () => {
    triggerHaptic();
    setAppBlockingModalVisible(true);
  };

  const handleVerifyWorkspaceMidSession = () => {
    triggerHaptic();
    router.push({
      pathname: '/focus/checkpoint',
      params: {
        mode: 'mid',
        taskId: activeSession.taskId ?? '',
        item: linkedTask?.requiredCheckpointItem ?? 'book',
      },
    });
  };

  const handleSkipEarly = async () => {
    setEndModalVisible(false);
    if (
      !canSkipAndRescheduleTask(
        linkedTask,
        Date.now(),
        activePlannedMinutes,
        preferences.focusDefaultMinutes,
      )
    ) {
      showToast(
        `Unskippable window (≤ ${formatUnskippableWindowLabel(activePlannedMinutes)} before deadline) — Skip & Reschedule is locked.`,
        'warning',
      );
      return;
    }
    const { rescheduledForIso, markedMissed } = await skipSessionAndReschedule();
    if (markedMissed || !rescheduledForIso) {
      showToast(
        'Due date reached — marked Missed with no further +1h retries.',
        'warning',
      );
    } else {
      const formattedNext = formatTimeShort(new Date(rescheduledForIso));
      showToast(
        `Marked Skipped — rescheduled for ${formattedNext} with a 5-min warning & alarm.`,
        'warning',
      );
    }
    router.replace('/focus/completed');
  };

  const minsLeft = Math.max(1, Math.ceil(remainingSeconds / 60));

  return (
    <ScreenBackground variant="focus">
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
          {/* Top Bar */}
          <View style={styles.topRow}>
            <View style={styles.brandRow}>
              <AppIcon name="target" size={20} color="#ffffff" />
              <Text style={[Typography.h3, { color: '#ffffff' }]}>ProcrastiStop</Text>
            </View>
            <Pressable
              onPress={openEndModal}
              accessibilityLabel="End session"
              style={styles.closeBtn}
            >
              <AppIcon name="close" size={22} color="#ffffff" />
            </Pressable>
          </View>

          {/* Version 11 Feature 2: Non-Intrusive 2-Minute Mid-Session Workspace Banner (>= 90m only) */}
          {showMidSessionBanner ? (
            <View style={styles.midCheckBanner}>
              <View style={styles.midCheckHeader}>
                <View style={styles.midCheckTitleRow}>
                  <AppIcon name="camera" size={18} color="#ffc83d" />
                  <Text style={[Typography.bodySemiBold, { color: '#ffc83d', flex: 1 }]}>
                    Mid-Session Workspace Check
                  </Text>
                </View>
                <View style={styles.graceBadge}>
                  <Text style={[Typography.small, { color: '#ffc83d', fontWeight: '800' }]}>
                    {formatMinSec(midCheckpointGraceRemainingSeconds)}
                  </Text>
                </View>
              </View>
              <Text style={[Typography.small, { color: 'rgba(255,255,255,0.85)' }]}>
                Tap Verify Workspace within 2 minutes. Your focus timer continues uninterrupted.
              </Text>
              <PrimaryButton
                title="Verify Workspace"
                icon="camera"
                tone="energy"
                onPress={handleVerifyWorkspaceMidSession}
              />
            </View>
          ) : null}

          {/* Task Header */}
          <View style={styles.taskHeader}>
            <Text style={[Typography.eyebrow, styles.eyebrow]}>Focusing on</Text>
            <Text style={[Typography.h2, styles.taskTitle]} numberOfLines={2}>
              {activeSession.taskTitleSnapshot}
            </Text>
            <View style={styles.pauseQuotaPill}>
              <AppIcon name="clock" size={12} color="rgba(255,255,255,0.78)" />
              <Text style={[Typography.small, { color: 'rgba(255,255,255,0.82)' }]}>
                Pauses left: {pausesRemaining}/{maxPauses}
              </Text>
            </View>
          </View>

          {/* Authoritative Timestamp Countdown Ring */}
          <View style={styles.timerContainer}>
            <FocusTimer
              remainingSeconds={remainingSeconds}
              plannedDurationMinutes={activeSession.plannedDurationMinutes}
              status={activeSession.status}
              size={252}
            />
          </View>

          {/* Version 11 Feature 1: Visible 05:00 Pause Break Countdown */}
          {isPaused ? (
            <View style={styles.pauseCountdownBox}>
              <View style={styles.pauseCountdownRow}>
                <AppIcon name="clock" size={16} color="#ffc83d" />
                <Text style={[Typography.bodySemiBold, { color: '#ffc83d' }]}>
                  Pause Time Remaining: {formatMinSec(pauseRemainingSeconds)}
                </Text>
              </View>
              <Text style={[Typography.small, styles.pauseSubNote]}>
                App blocking stays active during your break. Return before 00:00 or your session
                will end as Incomplete / Paused Timeout.
              </Text>
            </View>
          ) : (
            <Text style={[Typography.body, styles.statusCaption]}>
              Stay with your task. Switching apps will not lose your timer.
            </Text>
          )}

          {/* Controls */}
          <View style={styles.controlsWrap}>
            <SessionControlBar
              isRunning={isSessionRunning}
              pauseLocked={pauseLocked}
              pauseLabel={
                isSessionRunning
                  ? lockoutRemaining > 0
                    ? 'Pause (Locked)'
                    : pausesRemaining <= 0
                      ? 'No Pauses Left'
                      : 'Pause'
                  : 'Resume'
              }
              onTogglePause={() => void handleTogglePause()}
              onEndSession={openEndModal}
              onOpenAppBlocking={handleOpenAppBlocking}
            />
          </View>
        </View>
      </ScrollView>

      {/* Dedicated App Blocking Settings Modal */}
      <AppBlockingSettingsModal
        visible={appBlockingModalVisible}
        onClose={() => setAppBlockingModalVisible(false)}
      />

      {/* Early Termination -> Skipped + 1-Hour Auto-Reschedule Modal */}
      <ConfirmationModal
        visible={endModalVisible}
        title="End this focus session?"
        description={`You still have ${minsLeft} minute${minsLeft === 1 ? '' : 's'} remaining. Ending early marks this session as Skipped and automatically reschedules it for ${nextRetryLabel} (1 hour later) with a 5-min warning and alarm.`}
        confirmLabel="Skip & Reschedule"
        cancelLabel="Keep Focusing"
        destructive
        icon="clock"
        onCancel={() => setEndModalVisible(false)}
        onConfirm={() => void handleSkipEarly()}
      />

      {/* Real Native Blocked App Fallback Shield Modal */}
      <BlockedAppShieldModal
        visible={Boolean(activeBlockedAppModal?.visible)}
        appName={activeBlockedAppModal?.appName ?? 'Blocked App'}
        packageName={activeBlockedAppModal?.packageName ?? ''}
        remainingSeconds={remainingSeconds}
        taskTitle={activeSession.taskTitleSnapshot}
        allowEmergencyExit={blockerSettings.allowEmergencyExit}
        onReturnToFocus={dismissBlockedAppModal}
        onEmergencyExit={() => {
          dismissBlockedAppModal();
          void toggleBlockDuringFocus(false);
          showToast('Emergency exit used — restriction paused for this session.', 'warning');
        }}
      />
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  emptyWrap: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.xl,
    gap: Spacing.md,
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
    alignItems: 'center',
  },
  topRow: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  midCheckBanner: {
    width: '100%',
    marginTop: Spacing.lg,
    padding: Spacing.md + 2,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 200, 61, 0.48)',
    backgroundColor: 'rgba(255, 200, 61, 0.12)',
    gap: Spacing.sm,
  },
  midCheckHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  midCheckTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    flex: 1,
  },
  graceBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.full,
    backgroundColor: 'rgba(255, 200, 61, 0.18)',
  },
  taskHeader: {
    alignItems: 'center',
    marginTop: Spacing.xl,
    gap: 6,
  },
  eyebrow: {
    color: 'rgba(255,255,255,0.58)',
  },
  taskTitle: {
    color: '#ffffff',
    textAlign: 'center',
    maxWidth: 320,
  },
  pauseQuotaPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.full,
    backgroundColor: 'rgba(255,255,255,0.1)',
    marginTop: 2,
  },
  timerContainer: {
    marginVertical: Spacing.xl,
  },
  pauseCountdownBox: {
    width: '100%',
    padding: Spacing.md + 2,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: 'rgba(255, 200, 61, 0.45)',
    backgroundColor: 'rgba(255, 200, 61, 0.12)',
    alignItems: 'center',
    gap: 6,
  },
  pauseCountdownRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pauseSubNote: {
    color: 'rgba(255,255,255,0.8)',
    textAlign: 'center',
    lineHeight: 18,
  },
  statusCaption: {
    color: 'rgba(255,255,255,0.72)',
    textAlign: 'center',
    maxWidth: 300,
  },
  controlsWrap: {
    marginTop: Spacing.xxl,
    width: '100%',
  },
});
