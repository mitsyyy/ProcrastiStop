import type { BlockedAppSettings } from './blocker';
import type { ThemeMode } from '@/constants/theme';

export type UserRole = 'user' | 'admin';
export type AccountStatus = 'active' | 'disabled';

export interface UserPreferences {
  focusDefaultMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  checkpointEnabled: boolean;
  notificationsEnabled: boolean;
  remindBeforeSessionMinutes: number;
  defaultDailySessionStartTime: string; // "HH:mm"
  defaultDailyReminderCount: number; // Minimum 3 reminders/day
  theme: ThemeMode;
  aiCheckpointConfidenceThreshold?: number; // 0.30 - 0.75 (default 0.45)
  aiMediaPipeThreshold?: number; // 0.18 - 0.60 (default 0.28)
}

export interface GlobalSystemPolicy {
  focusDefaultMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  checkpointEnabled: boolean;
  notificationsEnabled: boolean;
  remindBeforeSessionMinutes: number;
  defaultDailySessionStartTime: string;
  defaultDailyReminderCount: number;
  aiCheckpointConfidenceThreshold: number;
  aiMediaPipeThreshold: number;
  defaultBlockerEnabled: boolean;
  defaultBlockDuringFocus: boolean;
  defaultAllowEmergencyExit: boolean;
  defaultBlockedAppPackages: string[];
  updatedAt?: string | null;
  updatedBy?: string | null;
}

export interface AppUser {
  id: string;
  uid: string;
  displayName: string;
  fullName: string;
  email: string;
  initials: string;
  role: UserRole;
  accountStatus: AccountStatus;
  emailVerified: boolean;
  acceptedTermsAt: string | null;
  blockedAppPackages: string[];
  createdAt: string | null;
  signedInAt: string;
}

export interface AdminAuditLogEntry {
  id: string;
  action: string;
  details: string;
  actor: string;
  actorUid?: string;
  timestamp: string;
}

export interface ScheduledReminderPreview {
  id: string;
  kind: 'session' | 'nudge' | 'deadline' | 'overdue';
  title: string;
  body: string;
  scheduledLabel: string;
  taskId?: string;
}

export interface UserProfileSnapshot {
  user: AppUser;
  preferences: Partial<UserPreferences>;
  blockerSettings: BlockedAppSettings;
}

export interface SettingsRepository {
  getPreferences(): Promise<UserPreferences>;
  updatePreferences(changes: Partial<UserPreferences>): Promise<UserPreferences>;
  getGlobalPolicy(): Promise<GlobalSystemPolicy>;
  updateGlobalPolicy(
    changes: Partial<GlobalSystemPolicy>,
    updatedBy?: string,
  ): Promise<GlobalSystemPolicy>;
  subscribeGlobalPolicy(
    onData: (policy: GlobalSystemPolicy) => void,
    onError?: (err: Error) => void,
  ): () => void;
  subscribeUserProfile(
    uid: string,
    onData: (snapshot: UserProfileSnapshot | null) => void,
    onError?: (err: Error) => void,
  ): () => void;
  getBlockedApps(): Promise<BlockedAppSettings>;
  updateBlockedApps(settings: BlockedAppSettings): Promise<BlockedAppSettings>;
  subscribeAllUsers(
    onData: (users: AppUser[]) => void,
    onError?: (err: Error) => void,
  ): () => void;
  subscribeAdminAuditLogs(
    onData: (logs: AdminAuditLogEntry[]) => void,
    onError?: (err: Error) => void,
  ): () => void;
  appendAdminAuditLog(action: string, details: string, actor: string, actorUid?: string): Promise<AdminAuditLogEntry>;
  getOnboardingCompleted(): Promise<boolean>;
  setOnboardingCompleted(completed: boolean): Promise<void>;
  getPermissionOnboardingCompleted(): Promise<boolean | null>;
  setPermissionOnboardingCompleted(completed: boolean): Promise<void>;
}
