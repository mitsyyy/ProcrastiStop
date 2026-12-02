import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  type Unsubscribe,
  type User as FirebaseAuthUser,
} from 'firebase/auth';
import { getDoc, serverTimestamp, Timestamp, updateDoc } from 'firebase/firestore';

import type { AccountStatus, AppUser, UserRole } from '@/types/settings';
import { getInitials } from '@/utils/id';
import { userDocRef } from './collections';
import { getFirebaseAuth, isFirebaseConfigured } from './config';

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

export function mapFirestoreUserDoc(
  uid: string,
  data: Record<string, unknown>,
  fallbackEmail?: string | null,
  fallbackDisplayName?: string | null,
): AppUser {
  const email =
    typeof data.email === 'string' && data.email.trim()
      ? data.email.trim().toLowerCase()
      : (fallbackEmail ?? '').trim().toLowerCase();

  const displayName =
    typeof data.displayName === 'string' && data.displayName.trim()
      ? data.displayName.trim()
      : typeof fallbackDisplayName === 'string' && fallbackDisplayName.trim()
        ? fallbackDisplayName.trim()
        : email.split('@')[0] || 'User';

  const role: UserRole = data.role === 'admin' ? 'admin' : 'user';
  const accountStatus: AccountStatus = data.accountStatus === 'disabled' ? 'disabled' : 'active';
  const emailVerified = data.emailVerified === true;
  const acceptedTermsAt = toIsoString(data.acceptedTermsAt);
  const createdAt = toIsoString(data.createdAt);
  const lastLoginAt = toIsoString(data.lastLoginAt) ?? new Date().toISOString();
  const blockedAppPackages = Array.isArray(data.blockedAppPackages)
    ? data.blockedAppPackages.filter((pkg): pkg is string => typeof pkg === 'string' && pkg.length > 0)
    : [];

  return {
    id: uid,
    uid,
    displayName,
    fullName: displayName,
    email,
    initials: getInitials(displayName),
    role,
    accountStatus,
    emailVerified,
    acceptedTermsAt,
    blockedAppPackages,
    createdAt,
    signedInAt: lastLoginAt,
  };
}

export function formatFirebaseAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return 'Enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a moment and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Please check your internet connection.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Contact an administrator.';
    default:
      if (error instanceof Error && error.message) {
        return error.message;
      }
      return 'Unable to sign in right now. Please try again.';
  }
}

export async function fetchUserProfile(firebaseUser: FirebaseAuthUser): Promise<AppUser | null> {
  const snap = await getDoc(userDocRef(firebaseUser.uid));
  if (!snap.exists()) {
    return null;
  }
  const data = snap.data() as Record<string, unknown>;
  const mapped = mapFirestoreUserDoc(
    firebaseUser.uid,
    data,
    firebaseUser.email,
    firebaseUser.displayName,
  );
  return {
    ...mapped,
    emailVerified: mapped.emailVerified || firebaseUser.emailVerified,
  };
}

export async function signInWithFirebaseEmail(email: string, password: string): Promise<AppUser> {
  const auth = getFirebaseAuth();
  const cleanEmail = email.trim().toLowerCase();
  const credential = await signInWithEmailAndPassword(auth, cleanEmail, password);
  const profile = await fetchUserProfile(credential.user);

  if (!profile) {
    await firebaseSignOut(auth);
    throw new Error(
      'Account profile not found in Firestore. Run the Firebase account provisioning script or create a verified account.',
    );
  }

  if (profile.accountStatus === 'disabled') {
    await firebaseSignOut(auth);
    throw new Error('This account has been disabled by an administrator.');
  }

  if (!profile.emailVerified) {
    await firebaseSignOut(auth);
    throw new Error('Your email address is not verified yet. Complete OTP verification first.');
  }

  // Record last login timestamp (non-blocking if rules/network hiccup)
  try {
    await updateDoc(userDocRef(credential.user.uid), {
      lastLoginAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal
  }

  return profile;
}

export async function signOutFromFirebase(): Promise<void> {
  if (!isFirebaseConfigured) return;
  const auth = getFirebaseAuth();
  if (auth.currentUser) {
    await firebaseSignOut(auth);
  }
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  if (!isFirebaseConfigured) {
    throw new Error('Firebase is not configured yet. Check your environment keys.');
  }
  const auth = getFirebaseAuth();
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail) {
    throw new Error('Enter your email address to receive a password reset link.');
  }
  try {
    await sendPasswordResetEmail(auth, cleanEmail);
  } catch (error) {
    const code = (error as { code?: string })?.code ?? '';
    // Avoid account enumeration if an email is not registered
    if (code === 'auth/user-not-found') {
      return;
    }
    throw new Error(formatFirebaseAuthError(error));
  }
}

export function subscribeFirebaseAuthState(
  callback: (firebaseUser: FirebaseAuthUser | null) => void,
): Unsubscribe {
  if (!isFirebaseConfigured) {
    callback(null);
    return () => {};
  }
  const auth = getFirebaseAuth();
  return onAuthStateChanged(auth, callback);
}

export function getCurrentAuthUid(): string | null {
  if (!isFirebaseConfigured) return null;
  return getFirebaseAuth().currentUser?.uid ?? null;
}
