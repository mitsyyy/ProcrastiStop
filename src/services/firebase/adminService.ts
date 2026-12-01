import {
  createUserWithEmailAndPassword,
  deleteUser as deleteAuthUser,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import {
  deleteDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type CollectionReference,
  type DocumentReference,
} from 'firebase/firestore';

import { settingsRepository } from '@/repositories/settingsRepository';
import type { AccountStatus, AppUser, UserRole } from '@/types/settings';
import { getInitials } from '@/utils/id';
import { formatFirebaseAuthError, getCurrentAuthUid } from './authService';
import {
  userCheckpointsCollectionRef,
  userDocRef,
  userSessionsCollectionRef,
  userTasksCollectionRef,
} from './collections';
import { getFirestoreDb, getSecondaryFirebaseAuth } from './config';

export interface AdminCreateUserInput {
  displayName: string;
  email: string;
  temporaryPassword: string;
  role: UserRole;
  emailVerified: boolean;
}

export interface AdminUpdateUserInput {
  displayName: string;
  role: UserRole;
  emailVerified: boolean;
  accountStatus: AccountStatus;
}

async function batchDeleteCollectionDocs(colRef: CollectionReference): Promise<number> {
  const snap = await getDocs(colRef);
  if (snap.empty) return 0;

  const db = getFirestoreDb();
  const refs: DocumentReference[] = snap.docs.map((d) => d.ref);
  const CHUNK_SIZE = 450;

  for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    const slice = refs.slice(i, i + CHUNK_SIZE);
    for (const ref of slice) {
      batch.delete(ref);
    }
    await batch.commit();
  }
  return refs.length;
}

async function writeAudit(action: string, details: string, actorEmail?: string): Promise<void> {
  const actorUid = getCurrentAuthUid() ?? undefined;
  await settingsRepository.appendAdminAuditLog(action, details, actorEmail || 'admin', actorUid);
}

/**
 * Creates a real Firebase Auth account using an isolated secondary Firebase App
 * (so the logged-in Admin session is never interrupted), then writes users/{uid}
 * in Firestore without storing any plaintext password.
 */
export async function adminCreateUser(
  input: AdminCreateUserInput,
  actorEmail?: string,
): Promise<AppUser> {
  const displayName = input.displayName.trim();
  const email = input.email.trim().toLowerCase();
  const temporaryPassword = input.temporaryPassword;

  if (!displayName) {
    throw new Error('Display name is required.');
  }
  if (!email) {
    throw new Error('Email address is required.');
  }
  if (temporaryPassword.length < 6) {
    throw new Error('Temporary password must be at least 6 characters.');
  }

  const secondaryAuth = getSecondaryFirebaseAuth();
  let createdAuthUser: Awaited<ReturnType<typeof createUserWithEmailAndPassword>>['user'] | null =
    null;

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, temporaryPassword);
    createdAuthUser = cred.user;
    await updateProfile(cred.user, { displayName });

    const uid = cred.user.uid;
    const nowIso = new Date().toISOString();

    await setDoc(userDocRef(uid), {
      displayName,
      email,
      role: input.role,
      accountStatus: 'active',
      emailVerified: input.emailVerified,
      acceptedTermsAt: serverTimestamp(),
      blockedAppPackages: [],
      createdAt: serverTimestamp(),
      lastLoginAt: serverTimestamp(),
    });

    await firebaseSignOut(secondaryAuth).catch(() => undefined);

    await writeAudit(
      'ADMIN_USER_CREATED',
      `Created ${input.role} account "${displayName}" (${email}, verified=${input.emailVerified}).`,
      actorEmail,
    );

    return {
      id: uid,
      uid,
      displayName,
      fullName: displayName,
      email,
      initials: getInitials(displayName),
      role: input.role,
      accountStatus: 'active',
      emailVerified: input.emailVerified,
      acceptedTermsAt: nowIso,
      blockedAppPackages: [],
      createdAt: nowIso,
      signedInAt: nowIso,
    };
  } catch (err) {
    if (createdAuthUser) {
      await deleteAuthUser(createdAuthUser).catch(() => undefined);
    }
    await firebaseSignOut(secondaryAuth).catch(() => undefined);

    const code = (err as { code?: string })?.code;
    if (code === 'auth/email-already-in-use') {
      throw new Error('An account with this email already exists.');
    }
    throw new Error(formatFirebaseAuthError(err));
  }
}

export async function adminUpdateUser(
  uid: string,
  input: AdminUpdateUserInput,
  actorEmail?: string,
): Promise<void> {
  const currentAdminUid = getCurrentAuthUid();
  const trimmedName = input.displayName.trim();

  if (!trimmedName) {
    throw new Error('Display name cannot be empty.');
  }

  // Strict Anti-Lockout Guardrail: never allow active admin to demote or disable themselves
  if (currentAdminUid && uid === currentAdminUid) {
    if (input.role !== 'admin') {
      throw new Error('You cannot demote your own administrator role.');
    }
    if (input.accountStatus === 'disabled') {
      throw new Error('You cannot disable your own administrator account.');
    }
  }

  await updateDoc(userDocRef(uid), {
    displayName: trimmedName,
    role: input.role,
    emailVerified: input.emailVerified,
    accountStatus: input.accountStatus,
  });

  await writeAudit(
    'ADMIN_USER_UPDATED',
    `Updated user "${trimmedName}" (${uid}): role=${input.role}, verified=${input.emailVerified}, status=${input.accountStatus}.`,
    actorEmail,
  );
}

/**
 * Cascading delete: batch-deletes all subcollection documents before removing users/{uid}
 * so zero orphaned Firestore records remain.
 */
export async function adminDeleteUserCascade(
  targetUser: AppUser,
  actorEmail?: string,
): Promise<{ deletedRecords: number }> {
  const currentAdminUid = getCurrentAuthUid();
  if (currentAdminUid && targetUser.uid === currentAdminUid) {
    throw new Error('You cannot delete your own active administrator account.');
  }

  const [deletedTasks, deletedSessions, deletedCheckpoints] = await Promise.all([
    batchDeleteCollectionDocs(userTasksCollectionRef(targetUser.uid)),
    batchDeleteCollectionDocs(userSessionsCollectionRef(targetUser.uid)),
    batchDeleteCollectionDocs(userCheckpointsCollectionRef(targetUser.uid)),
  ]);

  await deleteDoc(userDocRef(targetUser.uid));

  const deletedRecords = deletedTasks + deletedSessions + deletedCheckpoints;
  await writeAudit(
    'ADMIN_USER_DELETED',
    `Deleted account "${targetUser.displayName}" (${targetUser.email}) and cleaned up ${deletedRecords} associated record(s).`,
    actorEmail,
  );

  return { deletedRecords };
}
