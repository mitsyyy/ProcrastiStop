import {
  addDoc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';

import { getCurrentAuthUid, mapFirestoreUserDoc } from '@/services/firebase/authService';
import {
  adminAuditLogsCollectionRef,
  globalSystemSettingsDocRef,
  userDocRef,
  usersCollectionRef,
} from '@/services/firebase/collections';
import { isFirebaseConfigured } from '@/services/firebase/config';
import { readJsonItem, STORAGE_KEYS, writeJsonItem } from '@/services/local/storage';
import type { BlockedAppItem, BlockedAppSettings } from '@/types/blocker';
import type {
  AdminAuditLogEntry,
  AppUser,
  GlobalSystemPolicy,
  SettingsRepository,
  UserPreferences,
  UserProfileSnapshot,
} from '@/types/settings';

export const DEFAULT_GLOBAL_POLICY: GlobalSystemPolicy = {
  focusDefaultMinutes: 45,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  checkpointEnabled: true,
  notificationsEnabled: true,
  remindBeforeSessionMinutes: 5,
  defaultDailySessionStartTime: '19:00',
  defaultDailyReminderCount: 3,
  aiCheckpointConfidenceThreshold: 0.45,
  aiMediaPipeThreshold: 0.28,
  defaultBlockerEnabled: true,
  defaultBlockDuringFocus: true,
  defaultAllowEmergencyExit: true,
  defaultBlockedAppPackages: [],
  updatedAt: null,
  updatedBy: null,
};

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  focusDefaultMinutes: DEFAULT_GLOBAL_POLICY.focusDefaultMinutes,
  shortBreakMinutes: DEFAULT_GLOBAL_POLICY.shortBreakMinutes,
  longBreakMinutes: DEFAULT_GLOBAL_POLICY.longBreakMinutes,
  checkpointEnabled: DEFAULT_GLOBAL_POLICY.checkpointEnabled,
  notificationsEnabled: DEFAULT_GLOBAL_POLICY.notificationsEnabled,
  remindBeforeSessionMinutes: DEFAULT_GLOBAL_POLICY.remindBeforeSessionMinutes,
  defaultDailySessionStartTime: DEFAULT_GLOBAL_POLICY.defaultDailySessionStartTime,
  defaultDailyReminderCount: DEFAULT_GLOBAL_POLICY.defaultDailyReminderCount,
  theme: 'dark',
  aiCheckpointConfidenceThreshold: DEFAULT_GLOBAL_POLICY.aiCheckpointConfidenceThreshold,
  aiMediaPipeThreshold: DEFAULT_GLOBAL_POLICY.aiMediaPipeThreshold,
};

export const DEFAULT_BLOCKED_APPS: BlockedAppSettings = {
  enabled: DEFAULT_GLOBAL_POLICY.defaultBlockerEnabled,
  blockDuringFocus: DEFAULT_GLOBAL_POLICY.defaultBlockDuringFocus,
  selectedApps: [],
  allowEmergencyExit: DEFAULT_GLOBAL_POLICY.defaultAllowEmergencyExit,
};

function toIsoString(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

function stripUndefined<T extends Record<string, unknown>>(obj: T): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

function parseGlobalPolicy(raw: Record<string, unknown> | undefined): GlobalSystemPolicy {
  if (!raw) return { ...DEFAULT_GLOBAL_POLICY };
  return {
    focusDefaultMinutes:
      typeof raw.focusDefaultMinutes === 'number'
        ? raw.focusDefaultMinutes
        : DEFAULT_GLOBAL_POLICY.focusDefaultMinutes,
    shortBreakMinutes:
      typeof raw.shortBreakMinutes === 'number'
        ? raw.shortBreakMinutes
        : DEFAULT_GLOBAL_POLICY.shortBreakMinutes,
    longBreakMinutes:
      typeof raw.longBreakMinutes === 'number'
        ? raw.longBreakMinutes
        : DEFAULT_GLOBAL_POLICY.longBreakMinutes,
    checkpointEnabled:
      typeof raw.checkpointEnabled === 'boolean'
        ? raw.checkpointEnabled
        : DEFAULT_GLOBAL_POLICY.checkpointEnabled,
    notificationsEnabled:
      typeof raw.notificationsEnabled === 'boolean'
        ? raw.notificationsEnabled
        : DEFAULT_GLOBAL_POLICY.notificationsEnabled,
    remindBeforeSessionMinutes:
      typeof raw.remindBeforeSessionMinutes === 'number'
        ? raw.remindBeforeSessionMinutes
        : DEFAULT_GLOBAL_POLICY.remindBeforeSessionMinutes,
    defaultDailySessionStartTime:
      typeof raw.defaultDailySessionStartTime === 'string'
        ? raw.defaultDailySessionStartTime
        : DEFAULT_GLOBAL_POLICY.defaultDailySessionStartTime,
    defaultDailyReminderCount:
      typeof raw.defaultDailyReminderCount === 'number'
        ? raw.defaultDailyReminderCount
        : DEFAULT_GLOBAL_POLICY.defaultDailyReminderCount,
    aiCheckpointConfidenceThreshold:
      typeof raw.aiCheckpointConfidenceThreshold === 'number'
        ? raw.aiCheckpointConfidenceThreshold
        : DEFAULT_GLOBAL_POLICY.aiCheckpointConfidenceThreshold,
    aiMediaPipeThreshold:
      typeof raw.aiMediaPipeThreshold === 'number'
        ? raw.aiMediaPipeThreshold
        : DEFAULT_GLOBAL_POLICY.aiMediaPipeThreshold,
    defaultBlockerEnabled:
      typeof raw.defaultBlockerEnabled === 'boolean'
        ? raw.defaultBlockerEnabled
        : DEFAULT_GLOBAL_POLICY.defaultBlockerEnabled,
    defaultBlockDuringFocus:
      typeof raw.defaultBlockDuringFocus === 'boolean'
        ? raw.defaultBlockDuringFocus
        : DEFAULT_GLOBAL_POLICY.defaultBlockDuringFocus,
    defaultAllowEmergencyExit:
      typeof raw.defaultAllowEmergencyExit === 'boolean'
        ? raw.defaultAllowEmergencyExit
        : DEFAULT_GLOBAL_POLICY.defaultAllowEmergencyExit,
    defaultBlockedAppPackages: Array.isArray(raw.defaultBlockedAppPackages)
      ? raw.defaultBlockedAppPackages.filter((pkg): pkg is string => typeof pkg === 'string')
      : [],
    updatedAt: toIsoString(raw.updatedAt),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null,
  };
}

function parseBlockerFromUserDoc(
  raw: Record<string, unknown>,
  fallbackPolicy: GlobalSystemPolicy = DEFAULT_GLOBAL_POLICY,
): BlockedAppSettings {
  const pkgList = Array.isArray(raw.blockedAppPackages)
    ? raw.blockedAppPackages.filter((pkg): pkg is string => typeof pkg === 'string' && pkg.length > 0)
    : [];

  const savedMeta = Array.isArray(raw.blockedAppItems)
    ? (raw.blockedAppItems as BlockedAppItem[])
    : [];

  const metaByPkg = new Map<string, BlockedAppItem>();
  for (const item of savedMeta) {
    if (item?.packageName) {
      metaByPkg.set(item.packageName, item);
    }
  }

  const selectedSet = new Set(pkgList);
  const allPackages = Array.from(new Set([...pkgList, ...Array.from(metaByPkg.keys())]));

  const selectedApps: BlockedAppItem[] = allPackages.map((pkg) => {
    const meta = metaByPkg.get(pkg);
    return {
      packageName: pkg,
      displayName: meta?.displayName || pkg,
      selected: selectedSet.has(pkg),
      category: meta?.category,
    };
  });

  return {
    enabled:
      typeof raw.blockerEnabled === 'boolean'
        ? raw.blockerEnabled
        : fallbackPolicy.defaultBlockerEnabled,
    blockDuringFocus:
      typeof raw.blockDuringFocus === 'boolean'
        ? raw.blockDuringFocus
        : fallbackPolicy.defaultBlockDuringFocus,
    allowEmergencyExit:
      typeof raw.allowEmergencyExit === 'boolean'
        ? raw.allowEmergencyExit
        : fallbackPolicy.defaultAllowEmergencyExit,
    selectedApps,
  };
}

class FirebaseSettingsRepository implements SettingsRepository {
  async getGlobalPolicy(): Promise<GlobalSystemPolicy> {
    if (!isFirebaseConfigured) return { ...DEFAULT_GLOBAL_POLICY };
    try {
      const snap = await getDoc(globalSystemSettingsDocRef());
      return parseGlobalPolicy(snap.exists() ? (snap.data() as Record<string, unknown>) : undefined);
    } catch {
      return { ...DEFAULT_GLOBAL_POLICY };
    }
  }

  async updateGlobalPolicy(
    changes: Partial<GlobalSystemPolicy>,
    updatedBy?: string,
  ): Promise<GlobalSystemPolicy> {
    const current = await this.getGlobalPolicy();
    const next: GlobalSystemPolicy = {
      ...current,
      ...changes,
      updatedAt: new Date().toISOString(),
      updatedBy: updatedBy ?? current.updatedBy ?? null,
    };
    const payload = stripUndefined({
      ...next,
      updatedAt: serverTimestamp(),
    });
    await setDoc(globalSystemSettingsDocRef(), payload, { merge: true });
    return next;
  }

  subscribeGlobalPolicy(
    onData: (policy: GlobalSystemPolicy) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured) {
      onData({ ...DEFAULT_GLOBAL_POLICY });
      return () => {};
    }
    return onSnapshot(
      globalSystemSettingsDocRef(),
      (snap) => {
        onData(
          parseGlobalPolicy(snap.exists() ? (snap.data() as Record<string, unknown>) : undefined),
        );
      },
      (err) => {
        onError?.(err);
      },
    );
  }

  subscribeUserProfile(
    uid: string,
    onData: (snapshot: UserProfileSnapshot | null) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured || !uid) {
      onData(null);
      return () => {};
    }
    return onSnapshot(
      userDocRef(uid),
      (snap) => {
        if (!snap.exists()) {
          onData(null);
          return;
        }
        const raw = snap.data() as Record<string, unknown>;
        const user = mapFirestoreUserDoc(uid, raw);
        const preferences =
          raw.preferences && typeof raw.preferences === 'object'
            ? (raw.preferences as Partial<UserPreferences>)
            : {};
        const blockerSettings = parseBlockerFromUserDoc(raw);
        onData({ user, preferences, blockerSettings });
      },
      (err) => {
        onError?.(err);
      },
    );
  }

  async getPreferences(): Promise<UserPreferences> {
    if (!isFirebaseConfigured) return { ...DEFAULT_USER_PREFERENCES };
    const policy = await this.getGlobalPolicy();
    const basePrefs: UserPreferences = {
      ...DEFAULT_USER_PREFERENCES,
      focusDefaultMinutes: policy.focusDefaultMinutes,
      shortBreakMinutes: policy.shortBreakMinutes,
      longBreakMinutes: policy.longBreakMinutes,
      checkpointEnabled: policy.checkpointEnabled,
      notificationsEnabled: policy.notificationsEnabled,
      remindBeforeSessionMinutes: policy.remindBeforeSessionMinutes,
      defaultDailySessionStartTime: policy.defaultDailySessionStartTime,
      defaultDailyReminderCount: policy.defaultDailyReminderCount,
      aiCheckpointConfidenceThreshold: policy.aiCheckpointConfidenceThreshold,
      aiMediaPipeThreshold: policy.aiMediaPipeThreshold,
    };

    const uid = getCurrentAuthUid();
    if (!uid) return basePrefs;

    try {
      const snap = await getDoc(userDocRef(uid));
      if (!snap.exists()) return basePrefs;
      const raw = snap.data() as Record<string, unknown>;
      const userPrefs =
        raw.preferences && typeof raw.preferences === 'object'
          ? (raw.preferences as Partial<UserPreferences>)
          : {};
      return { ...basePrefs, ...userPrefs };
    } catch {
      return basePrefs;
    }
  }

  async updatePreferences(changes: Partial<UserPreferences>): Promise<UserPreferences> {
    const current = await this.getPreferences();
    const next: UserPreferences = { ...current, ...changes };
    const uid = getCurrentAuthUid();
    if (uid && isFirebaseConfigured) {
      await updateDoc(userDocRef(uid), {
        preferences: stripUndefined({ ...next }),
      });
    }
    return next;
  }

  async getBlockedApps(): Promise<BlockedAppSettings> {
    if (!isFirebaseConfigured) return { ...DEFAULT_BLOCKED_APPS };
    const uid = getCurrentAuthUid();
    if (!uid) return { ...DEFAULT_BLOCKED_APPS };
    try {
      const [policy, snap] = await Promise.all([
        this.getGlobalPolicy(),
        getDoc(userDocRef(uid)),
      ]);
      if (!snap.exists()) {
        return {
          enabled: policy.defaultBlockerEnabled,
          blockDuringFocus: policy.defaultBlockDuringFocus,
          allowEmergencyExit: policy.defaultAllowEmergencyExit,
          selectedApps: policy.defaultBlockedAppPackages.map((pkg) => ({
            packageName: pkg,
            displayName: pkg,
            selected: true,
          })),
        };
      }
      return parseBlockerFromUserDoc(snap.data() as Record<string, unknown>, policy);
    } catch {
      return { ...DEFAULT_BLOCKED_APPS };
    }
  }

  async updateBlockedApps(settings: BlockedAppSettings): Promise<BlockedAppSettings> {
    const uid = getCurrentAuthUid();
    if (uid && isFirebaseConfigured) {
      const blockedAppPackages = Array.from(
        new Set(
          settings.selectedApps
            .filter((item) => item.selected && item.packageName)
            .map((item) => item.packageName),
        ),
      );
      const blockedAppItems = settings.selectedApps.map((item) =>
        stripUndefined({
          packageName: item.packageName,
          displayName: item.displayName,
          selected: item.selected,
          category: item.category,
        }),
      );
      await updateDoc(userDocRef(uid), {
        blockedAppPackages,
        blockedAppItems,
        blockerEnabled: settings.enabled,
        blockDuringFocus: settings.blockDuringFocus,
        allowEmergencyExit: settings.allowEmergencyExit,
      });
    }
    return settings;
  }

  subscribeAllUsers(
    onData: (users: AppUser[]) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured) {
      onData([]);
      return () => {};
    }
    return onSnapshot(
      usersCollectionRef(),
      (snapshot) => {
        const mapped = snapshot.docs
          .map((docSnap) => mapFirestoreUserDoc(docSnap.id, docSnap.data() as Record<string, unknown>))
          .sort((a, b) => (b.signedInAt || '').localeCompare(a.signedInAt || ''));
        onData(mapped);
      },
      (err) => {
        onError?.(err);
      },
    );
  }

  subscribeAdminAuditLogs(
    onData: (logs: AdminAuditLogEntry[]) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured) {
      onData([]);
      return () => {};
    }
    return onSnapshot(
      adminAuditLogsCollectionRef(),
      (snapshot) => {
        const logs: AdminAuditLogEntry[] = snapshot.docs
          .map((docSnap) => {
            const raw = docSnap.data() as Record<string, unknown>;
            return {
              id: docSnap.id,
              action: typeof raw.action === 'string' ? raw.action : 'EVENT',
              details: typeof raw.details === 'string' ? raw.details : '',
              actor: typeof raw.actor === 'string' ? raw.actor : 'admin',
              actorUid: typeof raw.actorUid === 'string' ? raw.actorUid : undefined,
              timestamp: toIsoString(raw.timestamp) ?? new Date().toISOString(),
            };
          })
          .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
        onData(logs);
      },
      (err) => {
        onError?.(err);
      },
    );
  }

  async appendAdminAuditLog(
    action: string,
    details: string,
    actor: string,
    actorUid?: string,
  ): Promise<AdminAuditLogEntry> {
    const nowIso = new Date().toISOString();
    const docRef = await addDoc(adminAuditLogsCollectionRef(), {
      action,
      details,
      actor,
      actorUid: actorUid ?? getCurrentAuthUid() ?? null,
      timestamp: serverTimestamp(),
      clientTimestampIso: nowIso,
    });
    return {
      id: docRef.id,
      action,
      details,
      actor,
      actorUid: actorUid ?? getCurrentAuthUid() ?? undefined,
      timestamp: nowIso,
    };
  }

  async getOnboardingCompleted(): Promise<boolean> {
    const val = await readJsonItem<boolean>(STORAGE_KEYS.ONBOARDING_COMPLETED);
    return val === true;
  }

  async setOnboardingCompleted(completed: boolean): Promise<void> {
    await writeJsonItem(STORAGE_KEYS.ONBOARDING_COMPLETED, completed);
  }

  async getPermissionOnboardingCompleted(): Promise<boolean | null> {
    const val = await readJsonItem<boolean>(STORAGE_KEYS.PERMISSION_ONBOARDING_COMPLETED);
    return typeof val === 'boolean' ? val : null;
  }

  async setPermissionOnboardingCompleted(completed: boolean): Promise<void> {
    await writeJsonItem(STORAGE_KEYS.PERMISSION_ONBOARDING_COMPLETED, completed);
  }
}

export const settingsRepository: SettingsRepository = new FirebaseSettingsRepository();
