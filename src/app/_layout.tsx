import '@/global.css';

import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/manrope';
import {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  DEFAULT_ACTION_IDENTIFIER,
  getLastNotificationResponseAsync,
} from 'expo-notifications';
import { router, Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Linking, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Toast } from '@/components/ui/Toast';
import {
  findTaskDueForAutoStart,
  formatTimeShort,
  formatUnskippableWindowLabel,
  getLocalDateKey,
  getTaskSessionDurationMinutes,
  isTaskClosedOrTerminal,
  isTaskPastDue,
  isTaskUnskippable,
  SNOOZE_DELAY_MS,
} from '@/features/tasks/antiProcrastinationScheduler';
import { useAppHydration } from '@/hooks/useAppHydration';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useAutoSessionEscalation } from '@/hooks/useAutoSessionEscalation';
import { readJsonItem, writeJsonItem } from '@/services/local/storage';
import {
  consumePendingBlockedAppEvent,
  subscribeToBlockedAppInterceptions,
  subscribeToEmergencyUnblockEvents,
} from '@/services/native/blockerBridge';
import { clearPendingAlarmIntent, disableAlarmExitLock } from '@/services/native/focusExitLock';
import {
  clearStaleLastNotificationResponse,
  configureNotificationHandler,
  dismissDeliveredNotifications,
  dismissNotificationById,
  ensureAndroidNotificationChannel,
  PRE_SESSION_ACTION_ON_THE_GO,
  PRE_SESSION_ACTION_READY,
  PRE_SESSION_ACTION_SNOOZE,
} from '@/services/notifications/notificationService';
import { useBlockerStore } from '@/store/blockerStore';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTaskStore } from '@/store/taskStore';

const LAST_HANDLED_NOTIF_KEY = '@procrastistop/last_handled_notif_id';

SplashScreen.preventAutoHideAsync();
configureNotificationHandler();

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });

  const hydrated = useAppHydration();
  const palette = useAppTheme();
  const pathname = usePathname();
  const pathnameRef = useRef(pathname);
  const handledColdStartIdRef = useRef<string | null>(null);

  useEffect(() => {
    pathnameRef.current = pathname;
    // Anti-trap safety guardrail: exit lock must NEVER remain active outside AI Camera Gate
    if (!pathname.startsWith('/focus/checkpoint')) {
      void disableAlarmExitLock();
    }
  }, [pathname]);

  const ready = (fontsLoaded || Boolean(fontError)) && hydrated;

  useAutoSessionEscalation(ready);

  const launchAutoStartAlarm = useCallback(async (taskId?: string) => {
    const settingsState = useSettingsStore.getState();
    const curPath = pathnameRef.current || '';
    if (
      settingsState.user?.role === 'admin' ||
      !settingsState.permissionOnboardingCompleted ||
      curPath.startsWith('/permissions') ||
      curPath.startsWith('/login') ||
      curPath.startsWith('/register') ||
      curPath.startsWith('/admin') ||
      curPath.startsWith('/focus/checkpoint')
    ) {
      return;
    }

    await dismissDeliveredNotifications();

    const focusState = useFocusStore.getState();
    const hasLive =
      focusState.activeSession?.status === 'active' ||
      focusState.activeSession?.status === 'paused';

    if (hasLive) {
      if (!curPath.startsWith('/focus/active')) {
        router.replace('/focus/active');
      }
      return;
    }

    await useTaskStore.getState().reconcileMissedTasks(focusState.activeSession);
    const tasks = useTaskStore.getState().tasks;
    const now = new Date();
    const nowMs = now.getTime();
    const prefs = settingsState.preferences;

    if (taskId) {
      const explicit = tasks.find((t) => t.id === taskId);
      if (!explicit || isTaskClosedOrTerminal(explicit, nowMs) || isTaskPastDue(explicit, nowMs)) {
        await clearPendingAlarmIntent(taskId, 0);
        return;
      }

      // Guardrail (Fix 1): If a task was skipped and rescheduled into the future, ignore stale trigger
      if (explicit.rescheduledStartAt) {
        const reschedMs = new Date(explicit.rescheduledStartAt).getTime();
        const durMs = getTaskSessionDurationMinutes(explicit, prefs.focusDefaultMinutes) * 60_000;
        if (Number.isNaN(reschedMs) || nowMs < reschedMs || nowMs >= reschedMs + durMs) {
          await clearPendingAlarmIntent(explicit.id, !Number.isNaN(reschedMs) ? reschedMs : 0);
          return;
        }
      } else if (explicit.status === 'skipped' || explicit.status === 'missed') {
        await clearPendingAlarmIntent(explicit.id, 0);
        return;
      }

      await useTaskStore.getState().updateTask(explicit.id, {
        lastAutoStartedDate: getLocalDateKey(now),
        rescheduledStartAt: null,
      });

      router.push({
        pathname: '/focus/checkpoint',
        params: {
          mode: 'gate',
          alarm: '1',
          taskId: explicit.id,
          item: explicit.requiredCheckpointItem ?? 'book',
        },
      });
      return;
    }

    const dueTask = findTaskDueForAutoStart(
      tasks,
      focusState.activeSession,
      prefs.defaultDailySessionStartTime,
      now,
      prefs.focusDefaultMinutes,
    );
    if (!dueTask) return;

    await useTaskStore.getState().updateTask(dueTask.id, {
      lastAutoStartedDate: getLocalDateKey(now),
      rescheduledStartAt: null,
    });

    router.push({
      pathname: '/focus/checkpoint',
      params: {
        mode: 'gate',
        alarm: '1',
        taskId: dueTask.id,
        item: dueTask.requiredCheckpointItem ?? 'book',
      },
    });
  }, []);

  /**
   * Version 10 Feature 2: Handles 5-minute pre-session notification action buttons:
   * - Ready: immediately launches and enables the focus session right now
   * - Snooze: reschedules +30 minutes later with a fresh 5-min warning (blocked if unskippable)
   * - On-the-Go: starts the focus session immediately WITHOUT requiring the AI Camera Checkpoint
   */
  const handlePreSessionAction = useCallback(
    async (
      actionId: string,
      taskId?: string,
      scheduledStartMsRaw?: string | number,
      notifId?: string,
    ) => {
      // Always cancel/dismiss the notification once an action button is tapped
      if (notifId) {
        await dismissNotificationById(notifId);
      }
      await clearStaleLastNotificationResponse();

      const settingsState = useSettingsStore.getState();
      if (settingsState.user?.role === 'admin') return;

      const prefs = settingsState.preferences;
      const showToast = settingsState.showToast;
      const focusState = useFocusStore.getState();
      const tasks = useTaskStore.getState().tasks;
      const now = new Date();
      const nowMs = now.getTime();

      const targetTask =
        (taskId ? tasks.find((t) => t.id === taskId) : undefined) ??
        tasks.find((t) => !isTaskClosedOrTerminal(t, nowMs) && !isTaskPastDue(t, nowMs)) ??
        null;

      const durationMinutes = targetTask
        ? getTaskSessionDurationMinutes(targetTask, prefs.focusDefaultMinutes)
        : prefs.focusDefaultMinutes || 45;

      const hasLiveSession =
        focusState.activeSession?.status === 'active' ||
        focusState.activeSession?.status === 'paused';

      if (actionId === PRE_SESSION_ACTION_SNOOZE) {
        if (!targetTask) {
          showToast('No upcoming task found to snooze.', 'warning');
          return;
        }
        if (isTaskUnskippable(targetTask, nowMs, durationMinutes, prefs.focusDefaultMinutes)) {
          showToast(
            `Snooze is locked within ${formatUnskippableWindowLabel(durationMinutes)} of the deadline.`,
            'warning',
          );
          return;
        }

        const parsedSched = Number(scheduledStartMsRaw);
        const baseStartMs =
          Number.isFinite(parsedSched) && parsedSched > nowMs ? parsedSched : nowMs;
        const snoozedStartMs = baseStartMs + SNOOZE_DELAY_MS;
        const deadlineMs = targetTask.deadline ? new Date(targetTask.deadline).getTime() : null;

        if (deadlineMs !== null && !Number.isNaN(deadlineMs) && snoozedStartMs >= deadlineMs) {
          showToast('Cannot snooze past the task deadline.', 'warning');
          return;
        }

        const snoozedIso = new Date(snoozedStartMs).toISOString();
        await useTaskStore.getState().updateTask(targetTask.id, {
          rescheduledStartAt: snoozedIso,
          lastAutoStartedDate: getLocalDateKey(now),
        });
        await clearPendingAlarmIntent(targetTask.id, snoozedStartMs);

        showToast(
          `Snoozed "${targetTask.title}" +30 min — starts at ${formatTimeShort(new Date(snoozedStartMs))} with a fresh 5-min warning.`,
          'info',
        );
        return;
      }

      if (hasLiveSession) {
        router.replace('/focus/active');
        return;
      }

      if (actionId === PRE_SESSION_ACTION_ON_THE_GO) {
        if (targetTask) {
          await useTaskStore.getState().updateTask(targetTask.id, {
            lastAutoStartedDate: getLocalDateKey(now),
            rescheduledStartAt: null,
            lastSkippedAt: null,
            status: 'in_progress',
          });
        }
        await focusState.startSession({
          taskId: targetTask?.id ?? null,
          taskTitleSnapshot: targetTask?.title ?? 'On-the-Go Focus Session',
          plannedDurationMinutes: durationMinutes,
          checkpointEnabled: false,
        });
        showToast(
          `On-the-Go started "${targetTask?.title ?? 'Focus Session'}" without AI Camera Checkpoint.`,
          'success',
        );
        router.replace('/focus/active');
        return;
      }

      if (actionId === PRE_SESSION_ACTION_READY) {
        if (targetTask) {
          await useTaskStore.getState().updateTask(targetTask.id, {
            lastAutoStartedDate: getLocalDateKey(now),
            rescheduledStartAt: null,
            lastSkippedAt: null,
          });
        }
        if (prefs.checkpointEnabled) {
          router.replace({
            pathname: '/focus/checkpoint',
            params: {
              mode: 'gate',
              duration: String(durationMinutes),
              item: targetTask?.requiredCheckpointItem ?? 'book',
              ...(targetTask ? { taskId: targetTask.id } : {}),
            },
          });
          return;
        }

        await focusState.startSession({
          taskId: targetTask?.id ?? null,
          taskTitleSnapshot: targetTask?.title ?? 'Focus Session',
          plannedDurationMinutes: durationMinutes,
          checkpointEnabled: false,
        });
        showToast(`Focus session started for "${targetTask?.title ?? 'Focus Session'}".`, 'success');
        router.replace('/focus/active');
      }
    },
    [],
  );

  useEffect(() => {
    if (ready) {
      void SplashScreen.hideAsync();
      void ensureAndroidNotificationChannel();
    }
  }, [ready]);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const styleId = 'procrastistop-hide-scrollbars';
    if (document.getElementById(styleId)) return;
    const styleEl = document.createElement('style');
    styleEl.id = styleId;
    styleEl.textContent =
      '*{scrollbar-width:none;-ms-overflow-style:none;}*::-webkit-scrollbar{display:none;width:0;height:0;}button:focus,[role="button"]:focus{outline:none;}';
    document.head.appendChild(styleEl);
  }, []);

  // Version 9 Item #8: Listen for real native Android App Blocker interceptions and immediately
  // present the App Blocked Shield over the active focus timer.
  useEffect(() => {
    if (!ready || Platform.OS !== 'android') return;

    const handleInterception = (pkg: string, appName: string) => {
      const session = useFocusStore.getState().activeSession;
      if (!session || session.status !== 'active') return;
      void useFocusStore.getState().recordInterruption();
      // When Display Over Other Apps is granted, the native StayFree WindowManager overlay
      // shield already covers the blocked app directly; only open the in-app fallback modal
      // if overlay permission was not granted.
      const overlayGranted = useBlockerStore.getState().permissions.overlay === 'granted';
      if (!overlayGranted) {
        useBlockerStore.getState().presentRealBlockedAppShield(pkg, appName);
        if (!(pathnameRef.current || '').startsWith('/focus/active')) {
          router.replace('/focus/active');
        }
      }
    };

    const sub = subscribeToBlockedAppInterceptions((evt) => {
      handleInterception(evt.packageName, evt.appName);
    });

    const emergencySub = subscribeToEmergencyUnblockEvents(() => {
      void useBlockerStore.getState().handleEmergencyUnblockedFromNative();
    });

    const checkPending = () => {
      void consumePendingBlockedAppEvent().then((evt) => {
        if (evt) {
          handleInterception(evt.packageName, evt.appName);
        }
      });
    };
    checkPending();

    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void useBlockerStore.getState().refreshPermissions();
        checkPending();
      }
    });

    return () => {
      sub.remove();
      emergencySub.remove();
      appSub.remove();
    };
  }, [ready]);

  // Handle cold-start notification launch without ever replaying already-skipped notifications
  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    void (async () => {
      const response = await getLastNotificationResponseAsync();
      if (!response) return;
      const notifId = response.notification.request.identifier;
      const actionId = response.actionIdentifier;
      const responseKey = `${notifId}::${actionId}`;
      if (handledColdStartIdRef.current === responseKey) return;
      const persistedHandledId = await readJsonItem<string>(LAST_HANDLED_NOTIF_KEY);
      if (persistedHandledId === responseKey) {
        await clearStaleLastNotificationResponse();
        return;
      }
      handledColdStartIdRef.current = responseKey;
      await writeJsonItem(LAST_HANDLED_NOTIF_KEY, responseKey);
      await dismissNotificationById(notifId);
      await clearStaleLastNotificationResponse();

      const data = response.notification.request.content.data;
      const kind = typeof data?.kind === 'string' ? data.kind : undefined;
      const taskId = typeof data?.taskId === 'string' ? data.taskId : undefined;
      const scheduledStartMs =
        typeof data?.scheduledStartMs === 'string' || typeof data?.scheduledStartMs === 'number'
          ? data.scheduledStartMs
          : undefined;
      const targetRoute = typeof data?.route === 'string' ? data.route : undefined;

      if (
        actionId === PRE_SESSION_ACTION_READY ||
        actionId === PRE_SESSION_ACTION_SNOOZE ||
        actionId === PRE_SESSION_ACTION_ON_THE_GO
      ) {
        await handlePreSessionAction(actionId, taskId, scheduledStartMs, notifId);
        return;
      }

      if (kind === 'auto_start' || data?.fullScreenAlarm === true) {
        await launchAutoStartAlarm(taskId);
      } else if (actionId === DEFAULT_ACTION_IDENTIFIER && targetRoute && targetRoute.startsWith('/')) {
        router.push(targetRoute as never);
      }
    })();
  }, [ready, launchAutoStartAlarm, handlePreSessionAction]);

  // Handle native deep-link action buttons from SwipeKillAlarmReceiver 5-min pre-warning
  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;

    const handleIncomingUrl = (rawUrl: string | null | undefined) => {
      if (!rawUrl || !rawUrl.includes('pre-session-action')) return;
      try {
        const parsed = new URL(rawUrl);
        const actionParam = parsed.searchParams.get('action') || '';
        const taskIdParam = parsed.searchParams.get('taskId') || undefined;
        const schedParam = parsed.searchParams.get('scheduledStartMs') || undefined;
        const mappedAction =
          actionParam === 'ready'
            ? PRE_SESSION_ACTION_READY
            : actionParam === 'snooze'
              ? PRE_SESSION_ACTION_SNOOZE
              : actionParam === 'on_the_go'
                ? PRE_SESSION_ACTION_ON_THE_GO
                : '';
        if (mappedAction) {
          void handlePreSessionAction(mappedAction, taskIdParam, schedParam);
        }
      } catch {
        // Ignore malformed deep links
      }
    };

    void Linking.getInitialURL().then(handleIncomingUrl);
    const urlSub = Linking.addEventListener('url', ({ url }) => handleIncomingUrl(url));
    return () => urlSub.remove();
  }, [ready, handlePreSessionAction]);

  // Handle foreground incoming auto-start alarm & user taps on background notifications
  useEffect(() => {
    if (Platform.OS === 'web') return;

    const receivedSub = addNotificationReceivedListener((notification) => {
      const data = notification.request.content.data;
      const kind = typeof data?.kind === 'string' ? data.kind : undefined;
      const taskId = typeof data?.taskId === 'string' ? data.taskId : undefined;
      if (kind === 'auto_start' || data?.fullScreenAlarm === true) {
        void launchAutoStartAlarm(taskId);
      }
    });

    const responseSub = addNotificationResponseReceivedListener((response) => {
      const notifId = response.notification.request.identifier;
      const actionId = response.actionIdentifier;
      void writeJsonItem(LAST_HANDLED_NOTIF_KEY, `${notifId}::${actionId}`);
      void dismissNotificationById(notifId);
      void clearStaleLastNotificationResponse();

      const data = response.notification.request.content.data;
      const kind = typeof data?.kind === 'string' ? data.kind : undefined;
      const taskId = typeof data?.taskId === 'string' ? data.taskId : undefined;
      const scheduledStartMs =
        typeof data?.scheduledStartMs === 'string' || typeof data?.scheduledStartMs === 'number'
          ? data.scheduledStartMs
          : undefined;
      const targetRoute = typeof data?.route === 'string' ? data.route : undefined;

      if (
        actionId === PRE_SESSION_ACTION_READY ||
        actionId === PRE_SESSION_ACTION_SNOOZE ||
        actionId === PRE_SESSION_ACTION_ON_THE_GO
      ) {
        void handlePreSessionAction(actionId, taskId, scheduledStartMs, notifId);
        return;
      }

      if (kind === 'auto_start' || data?.fullScreenAlarm === true) {
        void launchAutoStartAlarm(taskId);
        return;
      }

      if (targetRoute && targetRoute.startsWith('/')) {
        router.push(targetRoute as never);
      }
    });

    return () => {
      receivedSub.remove();
      responseSub.remove();
    };
  }, [launchAutoStartAlarm, handlePreSessionAction]);

  if (!ready) {
    return null;
  }

  return (
    <SafeAreaProvider>
      <StatusBar style={palette.mode === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, animation: 'fade_from_bottom' }}>
        <Stack.Screen name="index" />
        <Stack.Screen name="(auth)/login" />
        <Stack.Screen name="(auth)/register" />
        <Stack.Screen name="(auth)/permissions" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="admin/index" />
        <Stack.Screen name="tasks/create" />
        <Stack.Screen name="tasks/[taskId]" />
        <Stack.Screen name="tasks/edit/[taskId]" />
        <Stack.Screen name="focus/setup" />
        <Stack.Screen name="focus/active" />
        <Stack.Screen name="focus/checkpoint" />
        <Stack.Screen name="focus/completed" />
      </Stack>
      <Toast />
    </SafeAreaProvider>
  );
}
