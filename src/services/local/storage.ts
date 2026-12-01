import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

/**
 * Local device-only runtime keys (never used as mock user/admin data).
 * All tasks, sessions, checkpoints, profiles, blocked apps, global policies,
 * and audit logs persist live in Cloud Firestore.
 */
export const STORAGE_KEYS = {
  ACTIVE_SESSION: '@procrastistop/active_session',
  BLOCKER_PERMISSIONS: '@procrastistop/blocker_permissions',
  ONBOARDING_COMPLETED: '@procrastistop/onboarding_completed',
  PERMISSION_ONBOARDING_COMPLETED: '@procrastistop/permission_onboarding_completed',
  SCHEDULED_NOTIFICATION_IDS: '@procrastistop/scheduled_notification_ids',
} as const;

const SECURE_AUTH_TOKEN_KEY = 'procrastistop_auth_token';

function isServerEnvironment(): boolean {
  return Platform.OS === 'web' && typeof window === 'undefined';
}

export async function readJsonItem<T>(key: string): Promise<T | null> {
  if (isServerEnvironment()) return null;
  const raw = await AsyncStorage.getItem(key);
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export async function writeJsonItem<T>(key: string, value: T): Promise<void> {
  if (isServerEnvironment()) return;
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

export async function removeStorageItem(key: string): Promise<void> {
  if (isServerEnvironment()) return;
  await AsyncStorage.removeItem(key);
}

export const secureStorage = {
  async saveAuthToken(token: string): Promise<void> {
    if (isServerEnvironment()) return;
    if (Platform.OS === 'web') {
      await AsyncStorage.setItem(`@procrastistop/${SECURE_AUTH_TOKEN_KEY}`, token);
      return;
    }
    try {
      await SecureStore.setItemAsync(SECURE_AUTH_TOKEN_KEY, token);
    } catch {
      await AsyncStorage.setItem(`@procrastistop/${SECURE_AUTH_TOKEN_KEY}`, token);
    }
  },
  async getAuthToken(): Promise<string | null> {
    if (isServerEnvironment()) return null;
    if (Platform.OS === 'web') {
      return AsyncStorage.getItem(`@procrastistop/${SECURE_AUTH_TOKEN_KEY}`);
    }
    try {
      return await SecureStore.getItemAsync(SECURE_AUTH_TOKEN_KEY);
    } catch {
      return AsyncStorage.getItem(`@procrastistop/${SECURE_AUTH_TOKEN_KEY}`);
    }
  },
  async clearAuthToken(): Promise<void> {
    if (isServerEnvironment()) return;
    if (Platform.OS === 'web') {
      await AsyncStorage.removeItem(`@procrastistop/${SECURE_AUTH_TOKEN_KEY}`);
      return;
    }
    try {
      await SecureStore.deleteItemAsync(SECURE_AUTH_TOKEN_KEY);
    } catch {
      await AsyncStorage.removeItem(`@procrastistop/${SECURE_AUTH_TOKEN_KEY}`);
    }
  },
};
