import {
  deleteDoc,
  getDoc,
  getDocs,
  onSnapshot,
  setDoc,
  Timestamp,
  updateDoc,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';

import { getCurrentAuthUid } from '@/services/firebase/authService';
import {
  allSessionsCollectionGroupRef,
  userCheckpointDocRef,
  userCheckpointsCollectionRef,
  userSessionDocRef,
  userSessionsCollectionRef,
} from '@/services/firebase/collections';
import { isFirebaseConfigured } from '@/services/firebase/config';
import type { AdminAnonymizedSessionRecord } from '@/types/admin';
import type {
  CheckpointRecord,
  CreateCheckpointInput,
  CreateFocusSessionInput,
  FocusRepository,
  FocusSession,
} from '@/types/focus';
import { createId } from '@/utils/id';

function toNullableIso(value: unknown): string | null {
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
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      out[key] = value;
    }
  }
  return out;
}

function mapSessionSnapshot(docSnap: QueryDocumentSnapshot): FocusSession {
  const raw = docSnap.data() as Record<string, unknown>;
  const parentOwnerUid = docSnap.ref.parent.parent?.id;
  const ownerUid =
    typeof raw.ownerUid === 'string' && raw.ownerUid ? raw.ownerUid : parentOwnerUid;

  const status =
    raw.status === 'planned' ||
    raw.status === 'active' ||
    raw.status === 'paused' ||
    raw.status === 'checkpoint' ||
    raw.status === 'completed' ||
    raw.status === 'skipped' ||
    raw.status === 'missed' ||
    raw.status === 'paused_timeout' ||
    raw.status === 'cancelled'
      ? raw.status
      : 'planned';

  return {
    id: docSnap.id,
    ownerUid,
    taskId: typeof raw.taskId === 'string' ? raw.taskId : null,
    taskTitleSnapshot:
      typeof raw.taskTitleSnapshot === 'string' ? raw.taskTitleSnapshot : 'Focus session',
    plannedDurationMinutes:
      typeof raw.plannedDurationMinutes === 'number' ? raw.plannedDurationMinutes : 45,
    actualFocusSeconds: typeof raw.actualFocusSeconds === 'number' ? raw.actualFocusSeconds : 0,
    startedAt: toNullableIso(raw.startedAt),
    endedAt: toNullableIso(raw.endedAt),
    status,
    outcomeLabel: typeof raw.outcomeLabel === 'string' ? raw.outcomeLabel : null,
    pauseCount: typeof raw.pauseCount === 'number' ? raw.pauseCount : 0,
    interruptionCount: typeof raw.interruptionCount === 'number' ? raw.interruptionCount : 0,
    checkpointCount: typeof raw.checkpointCount === 'number' ? raw.checkpointCount : 0,
    completedCheckpointCount:
      typeof raw.completedCheckpointCount === 'number' ? raw.completedCheckpointCount : 0,
    midCheckpointPassed:
      typeof raw.midCheckpointPassed === 'boolean' ? raw.midCheckpointPassed : null,
  };
}

/**
 * RA 10173 Data Minimization Mapper: strictly strips `taskTitleSnapshot` before any
 * Admin Portal store or component can receive session telemetry.
 */
function mapAnonymizedSessionSnapshot(
  docSnap: QueryDocumentSnapshot,
): AdminAnonymizedSessionRecord {
  const raw = docSnap.data() as Record<string, unknown>;
  const parentOwnerUid = docSnap.ref.parent.parent?.id ?? '';
  const ownerUid =
    typeof raw.ownerUid === 'string' && raw.ownerUid ? raw.ownerUid : parentOwnerUid;

  const status =
    raw.status === 'planned' ||
    raw.status === 'active' ||
    raw.status === 'paused' ||
    raw.status === 'checkpoint' ||
    raw.status === 'completed' ||
    raw.status === 'skipped' ||
    raw.status === 'missed' ||
    raw.status === 'paused_timeout' ||
    raw.status === 'cancelled'
      ? raw.status
      : 'planned';

  return {
    id: docSnap.id,
    ownerUid,
    taskId: typeof raw.taskId === 'string' ? raw.taskId : null,
    plannedDurationMinutes:
      typeof raw.plannedDurationMinutes === 'number' ? raw.plannedDurationMinutes : 45,
    actualFocusSeconds: typeof raw.actualFocusSeconds === 'number' ? raw.actualFocusSeconds : 0,
    startedAt: toNullableIso(raw.startedAt),
    endedAt: toNullableIso(raw.endedAt),
    status,
    outcomeLabel: typeof raw.outcomeLabel === 'string' ? raw.outcomeLabel : null,
    pauseCount: typeof raw.pauseCount === 'number' ? raw.pauseCount : 0,
    interruptionCount: typeof raw.interruptionCount === 'number' ? raw.interruptionCount : 0,
    checkpointCount: typeof raw.checkpointCount === 'number' ? raw.checkpointCount : 0,
    completedCheckpointCount:
      typeof raw.completedCheckpointCount === 'number' ? raw.completedCheckpointCount : 0,
    midCheckpointPassed:
      typeof raw.midCheckpointPassed === 'boolean' ? raw.midCheckpointPassed : null,
  };
}

function mapCheckpointSnapshot(docSnap: QueryDocumentSnapshot): CheckpointRecord {
  const raw = docSnap.data() as Record<string, unknown>;
  return {
    id: docSnap.id,
    sessionId: typeof raw.sessionId === 'string' ? raw.sessionId : '',
    capturedAt: toNullableIso(raw.capturedAt) ?? new Date().toISOString(),
    detectedObjects: Array.isArray(raw.detectedObjects)
      ? raw.detectedObjects.filter((item): item is string => typeof item === 'string')
      : [],
    verificationResult: raw.verificationResult === 'passed' ? 'passed' : 'failed',
    confidence: typeof raw.confidence === 'number' ? raw.confidence : 0,
    imagePath: null, // Privacy guarantee: never store frame images
  };
}

function sortSessionsDesc<T extends { startedAt: string | null; endedAt: string | null }>(
  sessions: T[],
): T[] {
  return [...sessions].sort((a, b) => {
    const timeA = a.startedAt ?? a.endedAt ?? '';
    const timeB = b.startedAt ?? b.endedAt ?? '';
    return timeB.localeCompare(timeA);
  });
}

function sortCheckpointsDesc(records: CheckpointRecord[]): CheckpointRecord[] {
  return [...records].sort((a, b) => (b.capturedAt || '').localeCompare(a.capturedAt || ''));
}

function requireUid(): string {
  const uid = getCurrentAuthUid();
  if (!uid) {
    throw new Error('Authentication required to access focus sessions.');
  }
  return uid;
}

class FirebaseFocusRepository implements FocusRepository {
  async getSessions(): Promise<FocusSession[]> {
    if (!isFirebaseConfigured) return [];
    const uid = getCurrentAuthUid();
    if (!uid) return [];
    const snap = await getDocs(userSessionsCollectionRef(uid));
    return sortSessionsDesc(snap.docs.map(mapSessionSnapshot));
  }

  async getSessionById(id: string): Promise<FocusSession | null> {
    if (!isFirebaseConfigured) return null;
    const uid = getCurrentAuthUid();
    if (!uid) return null;
    const snap = await getDoc(userSessionDocRef(uid, id));
    if (!snap.exists()) return null;
    return mapSessionSnapshot(snap as QueryDocumentSnapshot);
  }

  async createSession(input: CreateFocusSessionInput): Promise<FocusSession> {
    const uid = requireUid();
    const id = createId('session');
    const created: FocusSession = {
      ...input,
      id,
      ownerUid: uid,
    };
    const payload = stripUndefined({ ...created });
    delete payload.id;
    await setDoc(userSessionDocRef(uid, id), payload);
    return created;
  }

  async updateSession(id: string, changes: Partial<FocusSession>): Promise<FocusSession> {
    const uid = requireUid();
    return this.updateSessionForUser(uid, id, changes);
  }

  async updateSessionForUser(
    ownerUid: string,
    sessionId: string,
    changes: Partial<FocusSession>,
  ): Promise<FocusSession> {
    const ref = userSessionDocRef(ownerUid, sessionId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error(`FocusSession not found: ${sessionId}`);
    }
    const existing = mapSessionSnapshot(snap as QueryDocumentSnapshot);
    const updated: FocusSession = {
      ...existing,
      ...changes,
      id: existing.id,
      ownerUid,
    };
    const patch = stripUndefined({ ...changes, ownerUid });
    delete patch.id;
    await updateDoc(ref, patch);
    return updated;
  }

  async deleteSessionForUser(ownerUid: string, sessionId: string): Promise<void> {
    await deleteDoc(userSessionDocRef(ownerUid, sessionId));
  }

  async getCheckpoints(): Promise<CheckpointRecord[]> {
    if (!isFirebaseConfigured) return [];
    const uid = getCurrentAuthUid();
    if (!uid) return [];
    const snap = await getDocs(userCheckpointsCollectionRef(uid));
    return sortCheckpointsDesc(snap.docs.map(mapCheckpointSnapshot));
  }

  async getCheckpointsBySession(sessionId: string): Promise<CheckpointRecord[]> {
    const list = await this.getCheckpoints();
    return list.filter((item) => item.sessionId === sessionId);
  }

  async saveCheckpoint(input: CreateCheckpointInput): Promise<CheckpointRecord> {
    const uid = requireUid();
    const id = createId('checkpoint');
    const record: CheckpointRecord = {
      ...input,
      id,
      imagePath: null, // Enforce privacy rule: frames are never stored
    };
    const payload = stripUndefined({ ...record, ownerUid: uid });
    delete payload.id;
    await setDoc(userCheckpointDocRef(uid, id), payload);
    return record;
  }

  subscribeSessions(
    uid: string,
    onData: (sessions: FocusSession[]) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured || !uid) {
      onData([]);
      return () => {};
    }
    return onSnapshot(
      userSessionsCollectionRef(uid),
      (snapshot) => {
        onData(sortSessionsDesc(snapshot.docs.map(mapSessionSnapshot)));
      },
      (err) => {
        onError?.(err);
      },
    );
  }

  subscribeAllSessionsAdmin(
    onData: (sessions: AdminAnonymizedSessionRecord[]) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured) {
      onData([]);
      return () => {};
    }
    return onSnapshot(
      allSessionsCollectionGroupRef(),
      (snapshot) => {
        onData(sortSessionsDesc(snapshot.docs.map(mapAnonymizedSessionSnapshot)));
      },
      (err) => {
        onError?.(err);
      },
    );
  }

  subscribeCheckpoints(
    uid: string,
    onData: (checkpoints: CheckpointRecord[]) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured || !uid) {
      onData([]);
      return () => {};
    }
    return onSnapshot(
      userCheckpointsCollectionRef(uid),
      (snapshot) => {
        onData(sortCheckpointsDesc(snapshot.docs.map(mapCheckpointSnapshot)));
      },
      (err) => {
        onError?.(err);
      },
    );
  }
}

export const focusRepository: FocusRepository = new FirebaseFocusRepository();
