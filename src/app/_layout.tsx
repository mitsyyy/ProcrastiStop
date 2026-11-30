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
  getLastNotificationResponseAsync,
} from 'expo-notifications';
import { router, Stack, usePathname } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { Toast } from '@/components/ui/Toast';
import {
  findTaskDueForAutoStart,
  getLocalDateKey,
  getTaskSessionDurationMinutes,
  isTaskClosedOrTerminal,
  isTaskPastDue,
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
import {
  clearStaleLastNotificationResponse,
  configureNotificationHandler,
  dismissDeliveredNotifications,
  ensureAndroidNotificationChannel,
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
  }, [pathname]);

  const ready = (fontsLoaded || Boolean(fontError)) && hydrated;

  useAutoSessionEscalation(ready);

  const launchAutoStartAlarm = useCallback(async (taskId?: string) => {
    const settingsState = useSettingsStore.getState();
    const curPath = pathnameRef.current || '';
    if (
      !settingsState.permissionOnboardingCompleted ||
      curPath.startsWith('/permissions') ||
      curPath.startsWith('/login') ||
      curPath.startsWith('/register') ||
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
        return;
      }

      // Version 9 Item #6: If a task was skipped (e.g. at 6:26 PM -> rescheduled to 7:26 PM),
      // verify now >= nextScheduledStart before launching so reopening at 6:29 PM NEVER pops up!
      if (explicit.rescheduledStartAt) {
        const reschedMs = new Date(explicit.rescheduledStartAt).getTime();
        const durMs = getTaskSessionDurationMinutes(explicit, prefs.focusDefaultMinutes) * 60_000;
        if (Number.isNaN(reschedMs) || nowMs < reschedMs || nowMs >= reschedMs + durMs) {
          return;
        }
      } else if (explicit.status === 'skipped' || explicit.status === 'missed') {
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
      if (handledColdStartIdRef.current === notifId) return;
      const persistedHandledId = await readJsonItem<string>(LAST_HANDLED_NOTIF_KEY);
      if (persistedHandledId === notifId) {
        await clearStaleLastNotificationResponse();
        return;
      }
      handledColdStartIdRef.current = notifId;
      await writeJsonItem(LAST_HANDLED_NOTIF_KEY, notifId);
      await clearStaleLastNotificationResponse();

      const data = response.notification.request.content.data;
      const kind = typeof data?.kind === 'string' ? data.kind : undefined;
      const taskId = typeof data?.taskId === 'string' ? data.taskId : undefined;
      const targetRoute = typeof data?.route === 'string' ? data.route : undefined;

      if (kind === 'auto_start' || data?.fullScreenAlarm === true) {
        await launchAutoStartAlarm(taskId);
      } else if (targetRoute && targetRoute.startsWith('/')) {
        router.push(targetRoute as never);
      }
    })();
  }, [ready, launchAutoStartAlarm]);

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
      void writeJsonItem(LAST_HANDLED_NOTIF_KEY, notifId);
      void clearStaleLastNotificationResponse();

      const data = response.notification.request.content.data;
      const kind = typeof data?.kind === 'string' ? data.kind : undefined;
      const taskId = typeof data?.taskId === 'string' ? data.taskId : undefined;
      const targetRoute = typeof data?.route === 'string' ? data.route : undefined;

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
  }, [launchAutoStartAlarm]);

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
        <Stack.Screen name="tasks/create" />
        <Stack.Screen name="tasks/[taskId]" />
        <Stack.Screen name="tasks/edit/[taskId]" />
        <Stack.Screen name="focus/setup" />
        <Stack.Screen name="focus/active" />
        <Stack.Screen name="focus/checkpoint" options={{ gestureEnabled: false }} />
        <Stack.Screen name="focus/completed" />
      </Stack>
      <Toast />
    </SafeAreaProvider>
  );
}
