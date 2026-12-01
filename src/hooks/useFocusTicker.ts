import { useEffect } from 'react';

import { useFocusStore } from '@/store/focusStore';

/**
 * Display ticker only: refreshes remainingSeconds from authoritative endTimestampMs.
 * Uses 300ms cadence so second transitions never visibly stutter without causing drift.
 */
export function useFocusTicker(onAutoCompleted?: () => void, onPauseExpired?: () => void) {
  const status = useFocusStore((s) => s.activeSession?.status ?? null);
  const tickDisplay = useFocusStore((s) => s.tickDisplay);

  useEffect(() => {
    if (status !== 'active' && status !== 'paused') return;

    const runTick = () => {
      void tickDisplay().then((res) => {
        if (res === 'completed' && onAutoCompleted) {
          onAutoCompleted();
        } else if (res === 'pause_expired' && onPauseExpired) {
          onPauseExpired();
        }
      });
    };

    runTick();
    const interval = setInterval(runTick, 300);

    return () => clearInterval(interval);
  }, [status, tickDisplay, onAutoCompleted, onPauseExpired]);
}
