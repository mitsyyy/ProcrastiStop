import AsyncStorage from '@react-native-async-storage/async-storage';
import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import * as FirebaseAuthModule from 'firebase/auth';
import type { Auth, Persistence } from 'firebase/auth';
import { getFirestore, initializeFirestore, type Firestore } from 'firebase/firestore';
import { Platform } from 'react-native';

export interface FirebaseEnvConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
}

const FIREBASE_ENV: FirebaseEnvConfig = {
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY?.trim() ?? '',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN?.trim() ?? '',
  projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID?.trim() ?? '',
  storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() ?? '',
  messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() ?? '',
  appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID?.trim() ?? '',
};

const REQUIRED_ENV_KEYS: { field: keyof FirebaseEnvConfig; envName: string }[] = [
  { field: 'apiKey', envName: 'EXPO_PUBLIC_FIREBASE_API_KEY' },
  { field: 'authDomain', envName: 'EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN' },
  { field: 'projectId', envName: 'EXPO_PUBLIC_FIREBASE_PROJECT_ID' },
  { field: 'storageBucket', envName: 'EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET' },
  { field: 'messagingSenderId', envName: 'EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID' },
  { field: 'appId', envName: 'EXPO_PUBLIC_FIREBASE_APP_ID' },
];

export function getMissingFirebaseEnvVars(): string[] {
  return REQUIRED_ENV_KEYS.filter(({ field }) => !FIREBASE_ENV[field]).map(
    ({ envName }) => envName,
  );
}

export const isFirebaseConfigured = getMissingFirebaseEnvVars().length === 0;

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let cachedSecondaryAuth: Auth | null = null;

const SECONDARY_ADMIN_APP_NAME = 'procrastistop-admin-user-creator';

function ensureFirebaseApp(): FirebaseApp {
  if (cachedApp) return cachedApp;
  if (!isFirebaseConfigured) {
    const missing = getMissingFirebaseEnvVars().join(', ');
    throw new Error(
      `Firebase is not configured. Add the missing environment variables to .env: ${missing}`,
    );
  }
  cachedApp = getApps().length > 0 ? getApp() : initializeApp(FIREBASE_ENV);
  return cachedApp;
}

export function getFirebaseAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const app = ensureFirebaseApp();

  if (Platform.OS === 'web') {
    cachedAuth = FirebaseAuthModule.getAuth(app);
    return cachedAuth;
  }

  try {
    const rnPersistenceFactory = (
      FirebaseAuthModule as typeof FirebaseAuthModule & {
        getReactNativePersistence?: (storage: typeof AsyncStorage) => Persistence;
      }
    ).getReactNativePersistence;

    cachedAuth = rnPersistenceFactory
      ? FirebaseAuthModule.initializeAuth(app, {
          persistence: rnPersistenceFactory(AsyncStorage),
        })
      : FirebaseAuthModule.getAuth(app);
  } catch {
    // Fast Refresh / already initialized instance
    cachedAuth = FirebaseAuthModule.getAuth(app);
  }

  return cachedAuth;
}

/**
 * Isolated secondary Firebase Auth instance used ONLY when an Admin creates a new user account.
 * Prevents createUserWithEmailAndPassword from overwriting the primary Admin auth session.
 */
export function getSecondaryFirebaseAuth(): Auth {
  if (cachedSecondaryAuth) return cachedSecondaryAuth;
  if (!isFirebaseConfigured) {
    const missing = getMissingFirebaseEnvVars().join(', ');
    throw new Error(
      `Firebase is not configured. Add the missing environment variables to .env: ${missing}`,
    );
  }
  const existingSecondary = getApps().find((a) => a.name === SECONDARY_ADMIN_APP_NAME);
  const secondaryApp =
    existingSecondary ?? initializeApp(FIREBASE_ENV, SECONDARY_ADMIN_APP_NAME);

  try {
    cachedSecondaryAuth = FirebaseAuthModule.initializeAuth(secondaryApp, {
      persistence: FirebaseAuthModule.inMemoryPersistence,
    });
  } catch {
    cachedSecondaryAuth = FirebaseAuthModule.getAuth(secondaryApp);
  }
  return cachedSecondaryAuth;
}

export function getFirestoreDb(): Firestore {
  if (cachedDb) return cachedDb;
  const app = ensureFirebaseApp();
  try {
    cachedDb = initializeFirestore(app, {
      experimentalAutoDetectLongPolling: true,
    });
  } catch {
    // Fast Refresh / already initialized instance
    cachedDb = getFirestore(app);
  }
  return cachedDb;
}

export function getOtpApiBaseUrl(): string {
  const custom = process.env.EXPO_PUBLIC_OTP_API_URL?.trim();
  if (custom) {
    return custom.replace(/\/+$/, '');
  }
  const projectId = FIREBASE_ENV.projectId;
  if (!projectId) {
    throw new Error(
      'OTP backend URL is not configured. Set EXPO_PUBLIC_FIREBASE_PROJECT_ID or EXPO_PUBLIC_OTP_API_URL in .env.',
    );
  }
  const region = process.env.EXPO_PUBLIC_FIREBASE_FUNCTIONS_REGION?.trim() || 'us-central1';
  return `https://${region}-${projectId}.cloudfunctions.net`;
}
