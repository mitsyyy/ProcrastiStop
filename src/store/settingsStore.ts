import { create } from 'zustand';

import { settingsRepository } from '@/repositories/settingsRepository';
import { readJsonItem, STORAGE_KEYS, writeJsonItem } from '@/services/local/storage';
import type { AdminAuditLogEntry, MockUser, UserPreferences } from '@/types/settings';
import { createId, getInitials } from '@/utils/id';

export type ToastTone = 'info' | 'success' | 'warning' | 'error';

export interface ToastNotice {
  id: string;
  message: string;
  tone: ToastTone;
}

interface SettingsState {
  preferences: UserPreferences;
  user: MockUser | null;
  registeredUsers: MockUser[];
  adminAuditLogs: AdminAuditLogEntry[];
  onboardingCompleted: boolean;
  permissionOnboardingCompleted: boolean;
  hydrated: boolean;
  loading: boolean;
  toast: ToastNotice | null;

  hydrateSettings: () => Promise<void>;
  updatePreferences: (changes: Partial<UserPreferences>) => Promise<UserPreferences>;
  signInDemo: () => Promise<MockUser>;
  signInWithEmail: (email: string) => Promise<MockUser>;
  signInAdmin: () => Promise<MockUser>;
  registerAccount: (fullName: string, email: string) => Promise<MockUser>;
  signOut: () => Promise<void>;
  appendAdminAuditLog: (action: string, details: string) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  completePermissionOnboarding: () => Promise<void>;
  showToast: (message: string, tone?: ToastTone) => void;
  hideToast: () => void;
}

const DEFAULT_PREFERENCES: UserPreferences = {
  focusDefaultMinutes: 45,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  checkpointEnabled: true,
  notificationsEnabled: true,
  remindBeforeSessionMinutes: 5,
  defaultDailySessionStartTime: '19:00',
  defaultDailyReminderCount: 3,
  theme: 'dark',
  aiCheckpointConfidenceThreshold: 0.45,
  aiMediaPipeThreshold: 0.28,
};

const DEFAULT_DEMO_USER: MockUser = {
  id: 'demo_user_001',
  fullName: 'Alex Morgan',
  email: 'alex.morgan@procrastistop.app',
  initials: 'AM',
  signedInAt: new Date().toISOString(),
  isDemoAccount: true,
  role: 'user',
};

async function upsertUserRegistry(user: MockUser): Promise<MockUser[]> {
  if (user.role === 'admin') {
    return (await readJsonItem<MockUser[]>(STORAGE_KEYS.USER_REGISTRY)) ?? [DEFAULT_DEMO_USER];
  }
  const existing = (await readJsonItem<MockUser[]>(STORAGE_KEYS.USER_REGISTRY)) ?? [];
  const filtered = existing.filter(
    (u) => u.email.toLowerCase() !== user.email.toLowerCase() && u.id !== user.id,
  );
  const next = [user, ...filtered];
  await writeJsonItem(STORAGE_KEYS.USER_REGISTRY, next);
  return next;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  preferences: DEFAULT_PREFERENCES,
  user: null,
  registeredUsers: [DEFAULT_DEMO_USER],
  adminAuditLogs: [],
  onboardingCompleted: false,
  permissionOnboardingCompleted: false,
  hydrated: false,
  loading: false,
  toast: null,

  hydrateSettings: async () => {
    set({ loading: true });
    try {
      const [
        preferences,
        user,
        onboardingCompleted,
        storedPermOnboarding,
        storedUsers,
        storedAuditLogs,
      ] = await Promise.all([
        settingsRepository.getPreferences(),
        settingsRepository.getAuthUser(),
        settingsRepository.getOnboardingCompleted(),
        settingsRepository.getPermissionOnboardingCompleted(),
        readJsonItem<MockUser[]>(STORAGE_KEYS.USER_REGISTRY),
        readJsonItem<AdminAuditLogEntry[]>(STORAGE_KEYS.ADMIN_AUDIT_LOGS),
      ]);
      // Existing signed-in sessions created before V7 default to true; fresh sign-ins start false
      const permissionOnboardingCompleted =
        storedPermOnboarding !== null ? storedPermOnboarding : Boolean(user && onboardingCompleted);
      const registeredUsers =
        storedUsers && storedUsers.length > 0
          ? storedUsers
          : user && user.role !== 'admin'
            ? [user]
            : [DEFAULT_DEMO_USER];
      set({
        preferences,
        user,
        registeredUsers,
        adminAuditLogs: storedAuditLogs ?? [],
        onboardingCompleted,
        permissionOnboardingCompleted,
        hydrated: true,
        loading: false,
      });
    } catch {
      set({ hydrated: true, loading: false });
    }
  },

  updatePreferences: async (changes) => {
    const next = await settingsRepository.updatePreferences(changes);
    set({ preferences: next });
    return next;
  },

  signInDemo: async () => {
    const demoUser: MockUser = {
      ...DEFAULT_DEMO_USER,
      signedInAt: new Date().toISOString(),
    };
    await settingsRepository.saveAuthUser(demoUser);
    await settingsRepository.setOnboardingCompleted(true);
    await settingsRepository.setPermissionOnboardingCompleted(false);
    const registeredUsers = await upsertUserRegistry(demoUser);
    set({
      user: demoUser,
      registeredUsers,
      onboardingCompleted: true,
      permissionOnboardingCompleted: false,
    });
    return demoUser;
  },

  signInWithEmail: async (email) => {
    const cleanEmail = email.trim().toLowerCase();
    const namePart = cleanEmail.split('@')[0]?.replace(/[._-]+/g, ' ') || 'Focus User';
    const formattedName = namePart.replace(/\b\w/g, (c) => c.toUpperCase());
    const signedInUser: MockUser = {
      id: createId('user'),
      fullName: formattedName,
      email: cleanEmail,
      initials: getInitials(formattedName),
      signedInAt: new Date().toISOString(),
      isDemoAccount: false,
      role: 'user',
    };
    await settingsRepository.saveAuthUser(signedInUser);
    await settingsRepository.setOnboardingCompleted(true);
    await settingsRepository.setPermissionOnboardingCompleted(false);
    const registeredUsers = await upsertUserRegistry(signedInUser);
    set({
      user: signedInUser,
      registeredUsers,
      onboardingCompleted: true,
      permissionOnboardingCompleted: false,
    });
    return signedInUser;
  },

  signInAdmin: async () => {
    const adminUser: MockUser = {
      id: 'admin_root',
      fullName: 'System Administrator',
      email: 'admin',
      initials: 'AD',
      signedInAt: new Date().toISOString(),
      isDemoAccount: false,
      role: 'admin',
    };
    await settingsRepository.saveAuthUser(adminUser);
    await settingsRepository.setOnboardingCompleted(true);
    const entry: AdminAuditLogEntry = {
      id: createId('audit'),
      action: 'ADMIN_LOGIN',
      details: 'Administrator authenticated into ProcrastiStop Admin Portal.',
      actor: 'admin',
      timestamp: new Date().toISOString(),
    };
    const nextLogs = [entry, ...get().adminAuditLogs].slice(0, 100);
    await writeJsonItem(STORAGE_KEYS.ADMIN_AUDIT_LOGS, nextLogs);
    set({
      user: adminUser,
      adminAuditLogs: nextLogs,
      onboardingCompleted: true,
    });
    return adminUser;
  },

  registerAccount: async (fullName, email) => {
    const trimmedName = fullName.trim() || 'Focus User';
    const created: MockUser = {
      id: createId('user'),
      fullName: trimmedName,
      email: email.trim().toLowerCase(),
      initials: getInitials(trimmedName),
      signedInAt: new Date().toISOString(),
      isDemoAccount: false,
      role: 'user',
    };
    await settingsRepository.saveAuthUser(created);
    await settingsRepository.setOnboardingCompleted(true);
    await settingsRepository.setPermissionOnboardingCompleted(false);
    const registeredUsers = await upsertUserRegistry(created);
    set({
      user: created,
      registeredUsers,
      onboardingCompleted: true,
      permissionOnboardingCompleted: false,
    });
    return created;
  },

  signOut: async () => {
    const current = get().user;
    if (current?.role === 'admin') {
      const entry: AdminAuditLogEntry = {
        id: createId('audit'),
        action: 'ADMIN_LOGOUT',
        details: 'Administrator securely logged out to standard app login.',
        actor: 'admin',
        timestamp: new Date().toISOString(),
      };
      const nextLogs = [entry, ...get().adminAuditLogs].slice(0, 100);
      await writeJsonItem(STORAGE_KEYS.ADMIN_AUDIT_LOGS, nextLogs);
      set({ adminAuditLogs: nextLogs });
    }
    await settingsRepository.saveAuthUser(null);
    await settingsRepository.setPermissionOnboardingCompleted(false);
    set({ user: null, permissionOnboardingCompleted: false });
  },

  appendAdminAuditLog: async (action, details) => {
    const entry: AdminAuditLogEntry = {
      id: createId('audit'),
      action,
      details,
      actor: get().user?.email ?? 'admin',
      timestamp: new Date().toISOString(),
    };
    const nextLogs = [entry, ...get().adminAuditLogs].slice(0, 100);
    await writeJsonItem(STORAGE_KEYS.ADMIN_AUDIT_LOGS, nextLogs);
    set({ adminAuditLogs: nextLogs });
  },

  completeOnboarding: async () => {
    await settingsRepository.setOnboardingCompleted(true);
    set({ onboardingCompleted: true });
  },

  completePermissionOnboarding: async () => {
    await settingsRepository.setPermissionOnboardingCompleted(true);
    set({ permissionOnboardingCompleted: true });
  },

  showToast: (message, tone = 'info') => {
    set({
      toast: {
        id: createId('toast'),
        message,
        tone,
      },
    });
  },

  hideToast: () => set({ toast: null }),
}));
