import { useCallback, useMemo } from 'react';

import { computeAnalyticsSummary } from '@/repositories/analyticsRepository';
import { useFocusStore } from '@/store/focusStore';
import { useTaskStore } from '@/store/taskStore';

export function useAnalytics() {
  const sessions = useFocusStore((s) => s.sessions);
  const tasks = useTaskStore((s) => s.tasks);
  const loadingFocus = useFocusStore((s) => s.loading);
  const loadingTasks = useTaskStore((s) => s.loading);

  const summary = useMemo(() => computeAnalyticsSummary(sessions, tasks), [sessions, tasks]);

  const refresh = useCallback(async () => {
    await Promise.all([
      useTaskStore.getState().loadTasks(),
      useFocusStore.getState().hydrateFocus(),
    ]);
  }, []);

  return {
    summary,
    loading: loadingFocus || loadingTasks,
    error: null as string | null,
    refresh,
  };
}
