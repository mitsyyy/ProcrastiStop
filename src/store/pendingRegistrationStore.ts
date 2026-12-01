import { create } from 'zustand';

/**
 * Strictly in-memory store for pending sign-up credentials during Email OTP verification.
 * Plaintext passwords are NEVER persisted to AsyncStorage or Firestore and are wiped
 * immediately once verification succeeds or the user navigates away.
 */
export interface PendingRegistration {
  fullName: string;
  email: string;
  password: string;
  acceptedTerms: boolean;
  cooldownUntilMs: number;
}

interface PendingRegistrationState {
  pending: PendingRegistration | null;
  setPending: (data: PendingRegistration) => void;
  setCooldownUntil: (cooldownUntilMs: number) => void;
  clearPending: () => void;
}

export const usePendingRegistrationStore = create<PendingRegistrationState>((set) => ({
  pending: null,
  setPending: (pending) => set({ pending }),
  setCooldownUntil: (cooldownUntilMs) =>
    set((state) => (state.pending ? { pending: { ...state.pending, cooldownUntilMs } } : state)),
  clearPending: () => set({ pending: null }),
}));
