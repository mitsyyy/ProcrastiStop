import { useEffect } from 'react';
import { AppState, Linking } from 'react-native';

import { focusRepository } from '@/repositories/focusRepository';
import { settingsRepository } from '@/repositories/settingsRepository';
import { taskRepository } from '@/repositories/taskRepository';
import {
  fetchUserProfile,
  signOutFromFirebase,
  subscribeFirebaseAuthState,
} from '@/services/firebase/authService';
import {
  registerFirestoreListener,
  unsubscribeAllFirestoreListeners,
} from '@/services/firebase/listenerRegistry';
import { syncScheduledPreSessionAndNudgeNotifications } from '@/services/notifications/notificationService';
import { useBlockerStore } from '@/store/blockerStore';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTaskStore } from '@/store/taskStore';

export function useAppHydration() {
  const hydrated = useSettingsStore((s) => s.hydrated);
  const user = useSettingsStore((s) => s.user);
  const preferences = useSettingsStore((s) => s.preferences);
  const tasks = useTaskStore((s) => s.tasks);
  const activeSession = useFocusStore((s) => s.activeSession);
  const hydrateFocus = useFocusStore((s) => s.hydrateFocus);

  useEffect(() => {
    let mounted = true;
    let scopedUnsubs: (() => void)[] = [];

    const clearScopedListeners = () => {
      for (const unsub of scopedUnsubs) {
        unsub();
      }
      scopedUnsubs = [];
    };

    void useSettingsStore.getState().hydrateLocalFlags();

    // Fix 3: If launched directly via an incoming alarm deep-link, unblock rendering immediately
    // so AI Camera Gate opens with zero 5-second splash stall.
    void Linking.getInitialURL().then((initialUrl) => {
      if (!mounted || !initialUrl) return;
      if (initialUrl.includes('/focus/checkpoint') || initialUrl.includes('alarm=1')) {
        useSettingsStore.getState().setHydrated(true);
      }
    });

    const authUnsub = subscribeFirebaseAuthState((firebaseUser) => {
      void (async () => {
        clearScopedListeners();

        if (!firebaseUser) {
          unsubscribeAllFirestoreListeners();
          useSettingsStore.getState().applyUserSnapshot(null, {});
          useTaskStore.getState().resetTasks();
          useFocusStore.getState().resetFocus();
          useBlockerStore.getState().resetBlocker();
          if (mounted) {
            useSettingsStore.getState().setHydrated(true);
          }
          return;
        }

        try {
          const profile = await fetchUserProfile(firebaseUser);
          if (!mounted) return;

          if (!profile || !profile.emailVerified || profile.accountStatus === 'disabled') {
            await signOutFromFirebase();
            useSettingsStore.getState().applyUserSnapshot(null, {});
            useTaskStore.getState().resetTasks();
            useFocusStore.getState().resetFocus();
            useBlockerStore.getState().resetBlocker();
            useSettingsStore.getState().setHydrated(true);
            return;
          }

          useSettingsStore.getState().applyUserSnapshot(profile);

          // 1. Live global policy defaults (systemSettings/global)
          scopedUnsubs.push(
            registerFirestoreListener(
              settingsRepository.subscribeGlobalPolicy((policy) => {
                useSettingsStore.getState().applyGlobalPolicy(policy);
              }),
            ),
          );

          // 2. Live user profile, preferences & blockedAppPackages (users/{uid})
          scopedUnsubs.push(
            registerFirestoreListener(
              settingsRepository.subscribeUserProfile(profile.uid, (snap) => {
                if (!snap) return;
                useSettingsStore.getState().applyUserSnapshot(snap.user, snap.preferences);
                if (snap.user.role === 'user') {
                  useBlockerStore.getState().applyBlockerFromSnapshot(snap.blockerSettings);
                }
              }),
            ),
          );

          if (profile.role === 'user') {
            // 3. Real-time user tasks, focus sessions & checkpoints
            scopedUnsubs.push(
              registerFirestoreListener(
                taskRepository.subscribeTasks(profile.uid, (liveTasks) => {
                  useTaskStore.getState().setTasksFromSnapshot(liveTasks);
                }),
              ),
            );
            scopedUnsubs.push(
              registerFirestoreListener(
                focusRepository.subscribeSessions(profile.uid, (liveSessions) => {
                  useFocusStore.getState().setSessionsFromSnapshot(liveSessions);
                }),
              ),
            );
            scopedUnsubs.push(
              registerFirestoreListener(
                focusRepository.subscribeCheckpoints(profile.uid, (liveCheckpoints) => {
                  useFocusStore.getState().setCheckpointsFromSnapshot(liveCheckpoints);
                }),
              ),
            );

            // Fix 3: Unblock UI rendering IMMEDIATELY instead of stalling on heavy PackageManager scans
            if (mounted) {
              useSettingsStore.getState().setHydrated(true);
            }

            // Hydrate device blocker permissions, installed apps & persisted active session in background
            void (async () => {
              await Promise.all([
                useTaskStore.getState().loadTasks(),
                useBlockerStore.getState().hydrateBlocker(),
              ]);
              if (!mounted) return;
              await useFocusStore.getState().hydrateFocus();
              if (!mounted) return;
              await useTaskStore
                .getState()
                .reconcileMissedTasks(useFocusStore.getState().activeSession);
            })();
            return;
          }

          // Admin account: ensure user-side stores stay clean; Admin Portal mounts its own live listeners
          useTaskStore.getState().resetTasks();
          useFocusStore.getState().resetFocus();
          if (mounted) {
            useSettingsStore.getState().setHydrated(true);
          }
          void useBlockerStore.getState().loadInstalledApps();
        } catch {
          if (mounted) {
            useSettingsStore.getState().setHydrated(true);
          }
        }
      })();
    });

    return () => {
      mounted = false;
      clearScopedListeners();
      authUnsub();
    };
  }, []);

  useEffect(() => {
    if (!hydrated || !user || user.role === 'admin') return;
    const timer = setTimeout(() => {
      void syncScheduledPreSessionAndNudgeNotifications(tasks, preferences, activeSession);
    }, 250);
    return () => clearTimeout(timer);
  }, [hydrated, user, tasks, preferences, activeSession]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const currentUser = useSettingsStore.getState().user;
      if (!currentUser || currentUser.role === 'admin') return;

      if (nextState === 'background') {
        // Keep active focus timer running in the background and start the 5-minute away clock
        void useFocusStore.getState().markAppBackgrounded();
        return;
      }
      if (nextState === 'active') {
        void hydrateFocus().then(() => {
          void useFocusStore.getState().markAppForegrounded();
          void syncScheduledPreSessionAndNudgeNotifications(
            useTaskStore.getState().tasks,
            useSettingsStore.getState().preferences,
            useFocusStore.getState().activeSession,
          );
        });
      }
    });
    return () => subscription.remove();
  }, [hydrateFocus]);

  return hydrated;
}
