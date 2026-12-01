import { create } from 'zustand';

import {
  DEFAULT_GLOBAL_POLICY,
  DEFAULT_USER_PREFERENCES,
  settingsRepository,
} from '@/repositories/settingsRepository';
import {
  signInWithFirebaseEmail,
  signOutFromFirebase,
} from '@/services/firebase/authService';
import { unsubscribeAllFirestoreListeners } from '@/services/firebase/listenerRegistry';
import { disableAlarmExitLock } from '@/services/native/focusExitLock';
import { stopLiveCountdownService } from '@/services/native/focusSessionService';
import type {
  AppUser,
  GlobalSystemPolicy,
  UserPreferences,
} from '@/types/settings';
import { createId } from '@/utils/id';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastNotice {
  id: string;
  message: string;
  tone: ToastTone;
  durationMs?: number;
}

function mergePolicyAndUserPreferences(
  policy: GlobalSystemPolicy,
  overrides: Partial<UserPreferences>,
): UserPreferences {
  return {
    ...DEFAULT_USER_PREFERENCES,
    focusDefaultMinutes: policy.focusDefaultMinutes,
    shortBreakMinutes: policy.shortBreakMinutes,
    longBreakMinutes: policy.longBreakMinutes,
    checkpointEnabled: policy.checkpointEnabled,
    notificationsEnabled: policy.notificationsEnabled,
    remindBeforeSessionMinutes: policy.remindBeforeSessionMinutes,
    defaultDailySessionStartTime: policy.defaultDailySessionStartTime,
    defaultDailyReminderCount: policy.defaultDailyReminderCount,
    ...overrides,
    // Admin-configured AI vision thresholds in systemSettings/global always apply live
    aiCheckpointConfidenceThreshold: policy.aiCheckpointConfidenceThreshold,
    aiMediaPipeThreshold: policy.aiMediaPipeThreshold,
  };
}

interface SettingsState {
  globalPolicy: GlobalSystemPolicy;
  userPreferencesOverrides: Partial<UserPreferences>;
  preferences: UserPreferences;
  user: AppUser | null;
  onboardingCompleted: boolean;
  permissionOnboardingCompleted: boolean;
  hydrated: boolean;
  loading: boolean;
  toast: ToastNotice | null;

  hydrateLocalFlags: () => Promise<void>;
  setHydrated: (hydrated: boolean) => void;
  applyGlobalPolicy: (policy: GlobalSystemPolicy) => void;
  applyUserSnapshot: (user: AppUser | null, overrides?: Partial<UserPreferences>) => void;
  updatePreferences: (changes: Partial<UserPreferences>) => Promise<UserPreferences>;
  updateGlobalPolicy: (changes: Partial<GlobalSystemPolicy>) => Promise<GlobalSystemPolicy>;
  signInWithEmail: (email: string, password: string) => Promise<AppUser>;
  signOut: () => Promise<void>;
  appendAdminAuditLog: (action: string, details: string) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  completePermissionOnboarding: () => Promise<void>;
  showToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
  hideToast: () => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  globalPolicy: { ...DEFAULT_GLOBAL_POLICY },
  userPreferencesOverrides: {},
  preferences: { ...DEFAULT_USER_PREFERENCES },
  user: null,
  onboardingCompleted: false,
  permissionOnboardingCompleted: false,
  hydrated: false,
  loading: false,
  toast: null,

  hydrateLocalFlags: async () => {
    try {
      const [onboardingCompleted, storedPermOnboarding] = await Promise.all([
        settingsRepository.getOnboardingCompleted(),
        settingsRepository.getPermissionOnboardingCompleted(),
      ]);
      set({
        onboardingCompleted,
        permissionOnboardingCompleted: storedPermOnboarding === true,
      });
    } catch {
      // Non-fatal
    }
  },

  setHydrated: (hydrated) => set({ hydrated, loading: false }),

  applyGlobalPolicy: (policy) => {
    const overrides = get().userPreferencesOverrides;
    set({
      globalPolicy: policy,
      preferences: mergePolicyAndUserPreferences(policy, overrides),
    });
  },

  applyUserSnapshot: (user, overrides) => {
    const nextOverrides = overrides ?? (user ? get().userPreferencesOverrides : {});
    const policy = get().globalPolicy;
    set({
      user,
      userPreferencesOverrides: nextOverrides,
      preferences: mergePolicyAndUserPreferences(policy, nextOverrides),
    });
  },

  updatePreferences: async (changes) => {
    const nextOverrides: Partial<UserPreferences> = {
      ...get().userPreferencesOverrides,
      ...changes,
    };
    const merged = mergePolicyAndUserPreferences(get().globalPolicy, nextOverrides);
    set({
      userPreferencesOverrides: nextOverrides,
      preferences: merged,
    });
    const persisted = await settingsRepository.updatePreferences(changes);
    set({
      userPreferencesOverrides: nextOverrides,
      preferences: mergePolicyAndUserPreferences(get().globalPolicy, {
        ...persisted,
        ...nextOverrides,
      }),
    });
    return get().preferences;
  },

  updateGlobalPolicy: async (changes) => {
    const actor = get().user?.email ?? 'admin';
    const next = await settingsRepository.updateGlobalPolicy(changes, actor);
    get().applyGlobalPolicy(next);
    return next;
  },

  signInWithEmail: async (email, password) => {
    const signedInUser = await signInWithFirebaseEmail(email, password);
    await settingsRepository.setOnboardingCompleted(true);
    if (signedInUser.role === 'admin') {
      try {
        await settingsRepository.appendAdminAuditLog(
          'ADMIN_LOGIN',
          `Administrator ${signedInUser.displayName} (${signedInUser.email}) authenticated into ProcrastiStop Admin Portal.`,
          signedInUser.email,
          signedInUser.uid,
        );
      } catch {
        // Non-fatal if audit log write fails
      }
      set({
        user: signedInUser,
        onboardingCompleted: true,
      });
    } else {
      await settingsRepository.setPermissionOnboardingCompleted(false);
      set({
        user: signedInUser,
        onboardingCompleted: true,
        permissionOnboardingCompleted: false,
      });
    }
    return signedInUser;
  },

  signOut: async () => {
    const current = get().user;
    if (current?.role === 'admin') {
      try {
        await settingsRepository.appendAdminAuditLog(
          'ADMIN_LOGOUT',
          `Administrator ${current.displayName} (${current.email}) signed out cleanly.`,
          current.email,
          current.uid,
        );
      } catch {
        // Non-fatal
      }
    }

    // Tear down ALL Firestore onSnapshot listeners BEFORE revoking auth credentials
    unsubscribeAllFirestoreListeners();
    await disableAlarmExitLock();
    await stopLiveCountdownService();
    await signOutFromFirebase();
    await settingsRepository.setPermissionOnboardingCompleted(false);

    set({
      user: null,
      userPreferencesOverrides: {},
      preferences: { ...DEFAULT_USER_PREFERENCES },
      globalPolicy: { ...DEFAULT_GLOBAL_POLICY },
      permissionOnboardingCompleted: false,
    });
  },

  appendAdminAuditLog: async (action, details) => {
    const current = get().user;
    await settingsRepository.appendAdminAuditLog(
      action,
      details,
      current?.email ?? 'admin',
      current?.uid,
    );
  },

  completeOnboarding: async () => {
    await settingsRepository.setOnboardingCompleted(true);
    set({ onboardingCompleted: true });
  },

  completePermissionOnboarding: async () => {
    await settingsRepository.setPermissionOnboardingCompleted(true);
    set({ permissionOnboardingCompleted: true });
  },

  showToast: (message, tone = 'info', durationMs) => {
    set({
      toast: {
        id: createId('toast'),
        message,
        tone,
        durationMs,
      },
    });
  },

  hideToast: () => set({ toast: null }),
}));
