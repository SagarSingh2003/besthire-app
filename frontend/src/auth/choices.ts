/**
 * Post-signup choices gate. The answers themselves live on the backend
 * (candidate calibration responses); this only remembers that a freshly
 * signed-up candidate still has to see the wizard.
 */

const PENDING_KEY = 'besthire.pendingChoices';

function safeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private-mode storage failures are non-fatal: the wizard just won't persist.
  }
}

export function markChoicesPending(email: string): void {
  safeSet(PENDING_KEY, email.trim().toLowerCase());
}

export function getPendingChoicesEmail(): string | null {
  return safeGet(PENDING_KEY);
}

export function clearChoicesPending(): void {
  safeSet(PENDING_KEY, null);
}
