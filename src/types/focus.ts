import type { AdminAnonymizedSessionRecord } from './admin';

export type SessionStatus =
  | 'planned'
  | 'active'
  | 'paused'
  | 'checkpoint'
  | 'completed'
  | 'skipped'
  | 'missed'
  | 'paused_timeout'
  | 'cancelled';

export interface FocusSession {
  id: string;
  ownerUid?: string;
  taskId: string | null;
  taskTitleSnapshot: string;
  plannedDurationMinutes: number;
  actualFocusSeconds: number;
  startedAt: string | null;
  endedAt: string | null;
  status: SessionStatus;
  outcomeLabel?: string | null;
  pauseCount: number;
  interruptionCount: number;
  checkpointCount: number;
  completedCheckpointCount: number;
  midCheckpointPassed?: boolean | null;
}

export type CreateFocusSessionInput = Omit<FocusSession, 'id'>;

export interface CheckpointRecord {
  id: string;
  sessionId: string;
  capturedAt: string;
  detectedObjects: string[];
  verificationResult: 'passed' | 'failed';
  confidence: number;
  imagePath: null; // Always null by default for user privacy
}

export type CreateCheckpointInput = Omit<CheckpointRecord, 'id'>;

export interface PersistedActiveSession {
  session: FocusSession;
  endTimestampMs: number | null;
  remainingSeconds: number;
  lastSavedAtMs: number;
  checkpointTriggered: boolean;
  completionNotificationId?: string | null;
  awaySinceMs?: number | null;
  pauseExpiresAtMs?: number | null;
  pauseWarningNotificationId?: string | null;
  pauseExpiredNotificationId?: string | null;
  midCheckpointNextAtSeconds?: number | null;
  midCheckpointGraceEndsAtMs?: number | null;
  midCheckpointStatus?: 'idle' | 'pending' | 'passed' | 'missed';
}

export interface FocusRepository {
  getSessions(): Promise<FocusSession[]>;
  getSessionById(id: string): Promise<FocusSession | null>;
  createSession(input: CreateFocusSessionInput): Promise<FocusSession>;
  updateSession(id: string, changes: Partial<FocusSession>): Promise<FocusSession>;
  updateSessionForUser(
    ownerUid: string,
    sessionId: string,
    changes: Partial<FocusSession>,
  ): Promise<FocusSession>;
  deleteSessionForUser(ownerUid: string, sessionId: string): Promise<void>;
  getCheckpoints(): Promise<CheckpointRecord[]>;
  getCheckpointsBySession(sessionId: string): Promise<CheckpointRecord[]>;
  saveCheckpoint(input: CreateCheckpointInput): Promise<CheckpointRecord>;
  subscribeSessions(
    uid: string,
    onData: (sessions: FocusSession[]) => void,
    onError?: (err: Error) => void,
  ): () => void;
  subscribeAllSessionsAdmin(
    onData: (sessions: AdminAnonymizedSessionRecord[]) => void,
    onError?: (err: Error) => void,
  ): () => void;
  subscribeCheckpoints(
    uid: string,
    onData: (checkpoints: CheckpointRecord[]) => void,
    onError?: (err: Error) => void,
  ): () => void;
}
