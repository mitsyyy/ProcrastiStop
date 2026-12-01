import type { SessionStatus } from './focus';
import type { CheckpointTargetItem, TaskPriority, TaskStatus } from './task';

/**
 * RA 10173 (Data Privacy Act of 2012) Data-Minimized Admin Types:
 * Strictly exclude raw user `title`, `description`, and `taskTitleSnapshot`.
 */
export interface AdminAnonymizedTaskRecord {
  id: string;
  ownerUid: string;
  category: string;
  priority: TaskPriority;
  status: TaskStatus;
  deadline: string | null;
  dailySessionStartTime?: string;
  rescheduledStartAt?: string | null;
  requiredCheckpointItem?: CheckpointTargetItem;
  estimatedMinutes: number | null;
  needsRescheduling?: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface AdminAnonymizedSessionRecord {
  id: string;
  ownerUid: string;
  taskId: string | null;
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
