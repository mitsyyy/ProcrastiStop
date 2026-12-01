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
  allTasksCollectionGroupRef,
  userTaskDocRef,
  userTasksCollectionRef,
} from '@/services/firebase/collections';
import { isFirebaseConfigured } from '@/services/firebase/config';
import type { AdminAnonymizedTaskRecord } from '@/types/admin';
import type { CreateTaskInput, Task, TaskRepository } from '@/types/task';
import { createId } from '@/utils/id';

function toIsoOrFallback(value: unknown, fallback: string): string {
  if (typeof value === 'string' && value.length > 0) return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate?: unknown }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return fallback;
}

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

function mapTaskSnapshot(docSnap: QueryDocumentSnapshot): Task {
  const raw = docSnap.data() as Record<string, unknown>;
  const nowIso = new Date().toISOString();
  const parentOwnerUid = docSnap.ref.parent.parent?.id;
  const ownerUid =
    typeof raw.ownerUid === 'string' && raw.ownerUid ? raw.ownerUid : parentOwnerUid;

  return {
    id: docSnap.id,
    ownerUid,
    title: typeof raw.title === 'string' ? raw.title : 'Untitled task',
    description: typeof raw.description === 'string' ? raw.description : '',
    category: typeof raw.category === 'string' ? raw.category : 'General',
    priority:
      raw.priority === 'low' || raw.priority === 'medium' || raw.priority === 'high'
        ? raw.priority
        : 'medium',
    status:
      raw.status === 'pending' ||
      raw.status === 'in_progress' ||
      raw.status === 'skipped' ||
      raw.status === 'missed' ||
      raw.status === 'completed' ||
      raw.status === 'cancelled'
        ? raw.status
        : 'pending',
    deadline: toNullableIso(raw.deadline),
    targetCompletionAt: toNullableIso(raw.targetCompletionAt),
    dailySessionStartTime:
      typeof raw.dailySessionStartTime === 'string' ? raw.dailySessionStartTime : undefined,
    rescheduledStartAt: toNullableIso(raw.rescheduledStartAt),
    lastSkippedAt: toNullableIso(raw.lastSkippedAt),
    blockedAppPackages: Array.isArray(raw.blockedAppPackages)
      ? raw.blockedAppPackages.filter((pkg): pkg is string => typeof pkg === 'string')
      : undefined,
    requiredCheckpointItem:
      raw.requiredCheckpointItem === 'book' ||
      raw.requiredCheckpointItem === 'laptop' ||
      raw.requiredCheckpointItem === 'notebook' ||
      raw.requiredCheckpointItem === 'pen' ||
      raw.requiredCheckpointItem === 'keyboard' ||
      raw.requiredCheckpointItem === 'workspace'
        ? raw.requiredCheckpointItem
        : undefined,
    dailyReminderCount:
      typeof raw.dailyReminderCount === 'number' ? raw.dailyReminderCount : undefined,
    autoStartEnabled: typeof raw.autoStartEnabled === 'boolean' ? raw.autoStartEnabled : undefined,
    lastAutoStartedDate:
      typeof raw.lastAutoStartedDate === 'string' ? raw.lastAutoStartedDate : null,
    needsRescheduling: raw.needsRescheduling === true,
    estimatedMinutes: typeof raw.estimatedMinutes === 'number' ? raw.estimatedMinutes : null,
    createdAt: toIsoOrFallback(raw.createdAt, nowIso),
    updatedAt: toIsoOrFallback(raw.updatedAt, nowIso),
    completedAt: toNullableIso(raw.completedAt),
  };
}

/**
 * RA 10173 Data Minimization Mapper: strictly strips private `title` and `description`
 * at the repository boundary before data enters any Admin store or screen.
 */
function mapAnonymizedTaskSnapshot(docSnap: QueryDocumentSnapshot): AdminAnonymizedTaskRecord {
  const raw = docSnap.data() as Record<string, unknown>;
  const nowIso = new Date().toISOString();
  const parentOwnerUid = docSnap.ref.parent.parent?.id ?? '';
  const ownerUid =
    typeof raw.ownerUid === 'string' && raw.ownerUid ? raw.ownerUid : parentOwnerUid;

  return {
    id: docSnap.id,
    ownerUid,
    category: typeof raw.category === 'string' ? raw.category : 'General',
    priority:
      raw.priority === 'low' || raw.priority === 'medium' || raw.priority === 'high'
        ? raw.priority
        : 'medium',
    status:
      raw.status === 'pending' ||
      raw.status === 'in_progress' ||
      raw.status === 'skipped' ||
      raw.status === 'missed' ||
      raw.status === 'completed' ||
      raw.status === 'cancelled'
        ? raw.status
        : 'pending',
    deadline: toNullableIso(raw.deadline),
    dailySessionStartTime:
      typeof raw.dailySessionStartTime === 'string' ? raw.dailySessionStartTime : undefined,
    rescheduledStartAt: toNullableIso(raw.rescheduledStartAt),
    requiredCheckpointItem:
      raw.requiredCheckpointItem === 'book' ||
      raw.requiredCheckpointItem === 'laptop' ||
      raw.requiredCheckpointItem === 'notebook' ||
      raw.requiredCheckpointItem === 'pen' ||
      raw.requiredCheckpointItem === 'keyboard' ||
      raw.requiredCheckpointItem === 'workspace'
        ? raw.requiredCheckpointItem
        : undefined,
    estimatedMinutes: typeof raw.estimatedMinutes === 'number' ? raw.estimatedMinutes : null,
    needsRescheduling: raw.needsRescheduling === true,
    createdAt: toIsoOrFallback(raw.createdAt, nowIso),
    updatedAt: toIsoOrFallback(raw.updatedAt, nowIso),
    completedAt: toNullableIso(raw.completedAt),
  };
}

function sortByCreatedDesc<T extends { createdAt: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

function requireUid(): string {
  const uid = getCurrentAuthUid();
  if (!uid) {
    throw new Error('Authentication required to access tasks.');
  }
  return uid;
}

class FirebaseTaskRepository implements TaskRepository {
  async getAll(): Promise<Task[]> {
    if (!isFirebaseConfigured) return [];
    const uid = getCurrentAuthUid();
    if (!uid) return [];
    const snap = await getDocs(userTasksCollectionRef(uid));
    return sortByCreatedDesc(snap.docs.map(mapTaskSnapshot));
  }

  async getById(id: string): Promise<Task | null> {
    if (!isFirebaseConfigured) return null;
    const uid = getCurrentAuthUid();
    if (!uid) return null;
    const snap = await getDoc(userTaskDocRef(uid, id));
    if (!snap.exists()) return null;
    return mapTaskSnapshot(snap as QueryDocumentSnapshot);
  }

  async create(input: CreateTaskInput): Promise<Task> {
    const uid = requireUid();
    return this.createForUser(uid, input);
  }

  async createForUser(ownerUid: string, input: CreateTaskInput): Promise<Task> {
    const nowIso = new Date().toISOString();
    const id = createId('task');
    const newTask: Task = {
      ...input,
      id,
      ownerUid,
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: input.status === 'completed' ? input.completedAt ?? nowIso : null,
    };

    const payload = stripUndefined({ ...newTask });
    delete payload.id;
    await setDoc(userTaskDocRef(ownerUid, id), payload);
    return newTask;
  }

  async update(id: string, changes: Partial<Task>): Promise<Task> {
    const uid = requireUid();
    return this.updateForUser(uid, id, changes);
  }

  async updateForUser(ownerUid: string, taskId: string, changes: Partial<Task>): Promise<Task> {
    const ref = userTaskDocRef(ownerUid, taskId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      throw new Error(`Task not found: ${taskId}`);
    }
    const existing = mapTaskSnapshot(snap as QueryDocumentSnapshot);
    const nowIso = new Date().toISOString();
    const nextStatus = changes.status ?? existing.status;

    let completedAt = changes.completedAt !== undefined ? changes.completedAt : existing.completedAt;
    if (changes.status === 'completed' && !completedAt) {
      completedAt = nowIso;
    } else if (changes.status && changes.status !== 'completed') {
      completedAt = null;
    }

    const updated: Task = {
      ...existing,
      ...changes,
      id: existing.id,
      ownerUid,
      createdAt: existing.createdAt,
      updatedAt: nowIso,
      status: nextStatus,
      completedAt,
    };

    const patch = stripUndefined({
      ...changes,
      ownerUid,
      updatedAt: nowIso,
      status: nextStatus,
      completedAt,
    });
    delete patch.id;
    delete patch.createdAt;

    await updateDoc(ref, patch);
    return updated;
  }

  async delete(id: string): Promise<void> {
    const uid = requireUid();
    await this.deleteForUser(uid, id);
  }

  async deleteForUser(ownerUid: string, taskId: string): Promise<void> {
    await deleteDoc(userTaskDocRef(ownerUid, taskId));
  }

  subscribeTasks(
    uid: string,
    onData: (tasks: Task[]) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured || !uid) {
      onData([]);
      return () => {};
    }
    return onSnapshot(
      userTasksCollectionRef(uid),
      (snapshot) => {
        onData(sortByCreatedDesc(snapshot.docs.map(mapTaskSnapshot)));
      },
      (err) => {
        onError?.(err);
      },
    );
  }

  subscribeAllTasksAdmin(
    onData: (tasks: AdminAnonymizedTaskRecord[]) => void,
    onError?: (err: Error) => void,
  ): () => void {
    if (!isFirebaseConfigured) {
      onData([]);
      return () => {};
    }
    return onSnapshot(
      allTasksCollectionGroupRef(),
      (snapshot) => {
        onData(sortByCreatedDesc(snapshot.docs.map(mapAnonymizedTaskSnapshot)));
      },
      (err) => {
        onError?.(err);
      },
    );
  }
}

export const taskRepository: TaskRepository = new FirebaseTaskRepository();
