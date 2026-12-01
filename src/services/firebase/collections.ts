import {
  collection,
  collectionGroup,
  doc,
  type CollectionReference,
  type DocumentReference,
  type Query,
} from 'firebase/firestore';

import { getFirestoreDb } from './config';

export const FIRESTORE_COLLECTIONS = {
  USERS: 'users',
  TASKS: 'tasks',
  SESSIONS: 'sessions',
  CHECKPOINTS: 'checkpoints',
  SYSTEM_SETTINGS: 'systemSettings',
  GLOBAL_POLICY_DOC: 'global',
  ADMIN_AUDIT_LOGS: 'adminAuditLogs',
  EMAIL_OTPS: 'emailOtps', // Backend-only (Firebase Admin SDK)
} as const;

export function userDocRef(uid: string): DocumentReference {
  return doc(getFirestoreDb(), FIRESTORE_COLLECTIONS.USERS, uid);
}

export function usersCollectionRef(): CollectionReference {
  return collection(getFirestoreDb(), FIRESTORE_COLLECTIONS.USERS);
}

export function userTasksCollectionRef(uid: string): CollectionReference {
  return collection(
    getFirestoreDb(),
    FIRESTORE_COLLECTIONS.USERS,
    uid,
    FIRESTORE_COLLECTIONS.TASKS,
  );
}

export function userTaskDocRef(uid: string, taskId: string): DocumentReference {
  return doc(
    getFirestoreDb(),
    FIRESTORE_COLLECTIONS.USERS,
    uid,
    FIRESTORE_COLLECTIONS.TASKS,
    taskId,
  );
}

export function userSessionsCollectionRef(uid: string): CollectionReference {
  return collection(
    getFirestoreDb(),
    FIRESTORE_COLLECTIONS.USERS,
    uid,
    FIRESTORE_COLLECTIONS.SESSIONS,
  );
}

export function userSessionDocRef(uid: string, sessionId: string): DocumentReference {
  return doc(
    getFirestoreDb(),
    FIRESTORE_COLLECTIONS.USERS,
    uid,
    FIRESTORE_COLLECTIONS.SESSIONS,
    sessionId,
  );
}

export function userCheckpointsCollectionRef(uid: string): CollectionReference {
  return collection(
    getFirestoreDb(),
    FIRESTORE_COLLECTIONS.USERS,
    uid,
    FIRESTORE_COLLECTIONS.CHECKPOINTS,
  );
}

export function userCheckpointDocRef(uid: string, checkpointId: string): DocumentReference {
  return doc(
    getFirestoreDb(),
    FIRESTORE_COLLECTIONS.USERS,
    uid,
    FIRESTORE_COLLECTIONS.CHECKPOINTS,
    checkpointId,
  );
}

export function allTasksCollectionGroupRef(): Query {
  return collectionGroup(getFirestoreDb(), FIRESTORE_COLLECTIONS.TASKS);
}

export function allSessionsCollectionGroupRef(): Query {
  return collectionGroup(getFirestoreDb(), FIRESTORE_COLLECTIONS.SESSIONS);
}

export function globalSystemSettingsDocRef(): DocumentReference {
  return doc(
    getFirestoreDb(),
    FIRESTORE_COLLECTIONS.SYSTEM_SETTINGS,
    FIRESTORE_COLLECTIONS.GLOBAL_POLICY_DOC,
  );
}

export function adminAuditLogsCollectionRef(): CollectionReference {
  return collection(getFirestoreDb(), FIRESTORE_COLLECTIONS.ADMIN_AUDIT_LOGS);
}
