import { create } from 'zustand';

import { focusRepository } from '@/repositories/focusRepository';
import { settingsRepository } from '@/repositories/settingsRepository';
import { registerFirestoreListener } from '@/services/firebase/listenerRegistry';
import type { AdminAnonymizedSessionRecord } from '@/types/admin';
import type { AdminAuditLogEntry, AppUser } from '@/types/settings';

interface AdminState {
  users: AppUser[];
  sessions: AdminAnonymizedSessionRecord[];
  auditLogs: AdminAuditLogEntry[];
  loading: boolean;
  streamError: string | null;
  active: boolean;

  startAdminStreams: () => void;
  stopAdminStreams: () => void;
}

let activeUnsubs: (() => void)[] = [];

function teardownStreams(): void {
  for (const unsub of activeUnsubs) {
    unsub();
  }
  activeUnsubs = [];
}

export const useAdminStore = create<AdminState>((set, get) => ({
  users: [],
  sessions: [],
  auditLogs: [],
  loading: false,
  streamError: null,
  active: false,

  startAdminStreams: () => {
    if (get().active && activeUnsubs.length > 0) return;
    teardownStreams();

    set({ loading: true, streamError: null, active: true });

    const onError = (err: Error) => {
      set({
        streamError: err.message || 'Unable to sync live Firestore records.',
        loading: false,
      });
    };

    // Strict privacy: Admin Portal never reads or subscribes to user tasks.
    activeUnsubs = [
      registerFirestoreListener(
        settingsRepository.subscribeAllUsers((users) => {
          set({ users, loading: false, streamError: null });
        }, onError),
      ),
      registerFirestoreListener(
        focusRepository.subscribeAllSessionsAdmin((sessions) => {
          set({ sessions, loading: false, streamError: null });
        }, onError),
      ),
      registerFirestoreListener(
        settingsRepository.subscribeAdminAuditLogs((auditLogs) => {
          set({ auditLogs, loading: false, streamError: null });
        }, onError),
      ),
    ];
  },

  stopAdminStreams: () => {
    teardownStreams();
    set({
      users: [],
      sessions: [],
      auditLogs: [],
      loading: false,
      streamError: null,
      active: false,
    });
  },
}));
