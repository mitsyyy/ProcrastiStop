type UnsubscribeFn = () => void;

const activeListeners = new Set<UnsubscribeFn>();

export function registerFirestoreListener(unsubscribe: UnsubscribeFn): UnsubscribeFn {
  activeListeners.add(unsubscribe);
  let called = false;
  return () => {
    if (called) return;
    called = true;
    activeListeners.delete(unsubscribe);
    try {
      unsubscribe();
    } catch {
      // Ignore duplicate teardown errors
    }
  };
}

export function unsubscribeAllFirestoreListeners(): void {
  const snapshot = Array.from(activeListeners);
  activeListeners.clear();
  for (const unsub of snapshot) {
    try {
      unsub();
    } catch {
      // Non-fatal during logout cleanup
    }
  }
}
