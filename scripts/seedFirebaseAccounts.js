#!/usr/bin/env node

/**
 * Idempotently provisions the two required Firebase Auth + Cloud Firestore accounts
 * and initializes systemSettings/global with zero mock tasks or sessions:
 *
 *   1. Standard User -> Default User | user@procrastistop.app  | user123  | role: "user"
 *   2. Administrator -> Admin        | admin@procrastistop.app | admin123 | role: "admin"
 *
 * Usage:
 *   Set GOOGLE_APPLICATION_CREDENTIALS=/path/to/serviceAccountKey.json
 *   (or place serviceAccountKey.json in the project root), then run:
 *     npm run seed:firebase
 */

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

function loadFirebaseAdmin() {
  try {
    return require('firebase-admin');
  } catch {
    const functionsPkgPath = path.join(__dirname, '..', 'functions', 'package.json');
    if (fs.existsSync(functionsPkgPath)) {
      const fnRequire = createRequire(functionsPkgPath);
      return fnRequire('firebase-admin');
    }
    throw new Error(
      'firebase-admin not found. Run `npm --prefix functions install` first.',
    );
  }
}

const admin = loadFirebaseAdmin();

const REQUIRED_ACCOUNTS = [
  {
    displayName: 'Default User',
    email: 'user@procrastistop.app',
    password: 'user123',
    role: 'user',
    emailVerified: true,
  },
  {
    displayName: 'Admin',
    email: 'admin@procrastistop.app',
    password: 'admin123',
    role: 'admin',
    emailVerified: true,
  },
];

const DEFAULT_SYSTEM_SETTINGS = {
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
};

function initAdminApp() {
  if (admin.apps.length > 0) return admin.app();

  const envCredPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const localKeyPath = path.join(__dirname, '..', 'serviceAccountKey.json');
  const resolvedPath = envCredPath || (fs.existsSync(localKeyPath) ? localKeyPath : null);

  if (!resolvedPath || !fs.existsSync(resolvedPath)) {
    console.error(
      '\nMissing Firebase Admin SDK service account credentials.\n' +
        'Download a service account JSON from Firebase Console -> Project Settings -> Service accounts,\n' +
        'then save it as ./serviceAccountKey.json (gitignored) or set GOOGLE_APPLICATION_CREDENTIALS.\n',
    );
    process.exit(1);
  }

  const serviceAccount = JSON.parse(fs.readFileSync(resolvedPath, 'utf8'));
  return admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
  });
}

async function upsertAccount(auth, db, account) {
  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(account.email);
    userRecord = await auth.updateUser(userRecord.uid, {
      displayName: account.displayName,
      password: account.password,
      emailVerified: account.emailVerified,
    });
    console.log(`[Auth] Updated existing account: ${account.email} (uid=${userRecord.uid})`);
  } catch (err) {
    if (err && err.code === 'auth/user-not-found') {
      userRecord = await auth.createUser({
        email: account.email,
        password: account.password,
        displayName: account.displayName,
        emailVerified: account.emailVerified,
      });
      console.log(`[Auth] Created new account: ${account.email} (uid=${userRecord.uid})`);
    } else {
      throw err;
    }
  }

  const userRef = db.collection('users').doc(userRecord.uid);
  const existingSnap = await userRef.get();
  const FieldValue = admin.firestore.FieldValue;

  if (existingSnap.exists) {
    await userRef.set(
      {
        displayName: account.displayName,
        email: account.email,
        role: account.role,
        emailVerified: true,
        acceptedTermsAt: existingSnap.data()?.acceptedTermsAt ?? FieldValue.serverTimestamp(),
        blockedAppPackages: Array.isArray(existingSnap.data()?.blockedAppPackages)
          ? existingSnap.data().blockedAppPackages
          : [],
      },
      { merge: true },
    );
    console.log(`[Firestore] Synced users/${userRecord.uid} (${account.displayName}, role=${account.role})`);
  } else {
    await userRef.set({
      displayName: account.displayName,
      email: account.email,
      role: account.role,
      emailVerified: true,
      acceptedTermsAt: FieldValue.serverTimestamp(),
      blockedAppPackages: [],
      createdAt: FieldValue.serverTimestamp(),
      lastLoginAt: FieldValue.serverTimestamp(),
    });
    console.log(`[Firestore] Created users/${userRecord.uid} (${account.displayName}, role=${account.role})`);
  }
}

async function ensureGlobalSettings(db) {
  const ref = db.collection('systemSettings').doc('global');
  const snap = await ref.get();
  if (!snap.exists) {
    await ref.set({
      ...DEFAULT_SYSTEM_SETTINGS,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedBy: 'seedFirebaseAccounts',
    });
    console.log('[Firestore] Initialized systemSettings/global with default policies.');
  } else {
    console.log('[Firestore] systemSettings/global already exists; preserving admin policy values.');
  }
}

async function main() {
  initAdminApp();
  const auth = admin.auth();
  const db = admin.firestore();

  for (const account of REQUIRED_ACCOUNTS) {
    await upsertAccount(auth, db, account);
  }
  await ensureGlobalSettings(db);

  console.log('\nFirebase provisioning complete (zero mock tasks/sessions seeded).\n');
}

main().catch((err) => {
  console.error('Failed to provision Firebase accounts:', err);
  process.exit(1);
});
