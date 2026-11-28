/**
 * Client-side persistence for onboarding dismissal and mid-wizard progress.
 * Persists step + selected holder/card summary to localStorage so a page reload
 * inside the wizard resumes instead of resetting to step 1.
 */
export const ONBOARDING_DISMISSED_KEY = 'rupay_onboarding_dismissed';
export const ONBOARDING_PROGRESS_KEY = 'rupay_onboarding_progress_v1';

export interface SavedOnboardingProgress {
  step: 1 | 2 | 3;
  holderMode: 'create' | 'existing';
  selectedHolderId: string;
  selectedHolderName: string;
  unlockedCard?: {
    id: string;
    displayName: string;
    lastDigits: string;
    curationStatus?: string;
  } | null;
}

export function markOnboardingDismissed(): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(ONBOARDING_DISMISSED_KEY, 'true');
    } catch {
      // Ignore storage errors (private browsing, etc.)
    }
  }
}

export function isOnboardingDismissed(): boolean {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      return window.localStorage.getItem(ONBOARDING_DISMISSED_KEY) === 'true';
    } catch {
      return false;
    }
  }
  return false;
}

export function saveOnboardingProgress(progress: SavedOnboardingProgress): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(ONBOARDING_PROGRESS_KEY, JSON.stringify(progress));
    } catch {
      // Ignore storage errors
    }
  }
}

export function loadOnboardingProgress(): SavedOnboardingProgress | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      const raw = window.localStorage.getItem(ONBOARDING_PROGRESS_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<SavedOnboardingProgress>;
      if (parsed.step === 1 || parsed.step === 2 || parsed.step === 3) {
        return {
          step: parsed.step,
          holderMode: parsed.holderMode === 'existing' ? 'existing' : 'create',
          selectedHolderId: parsed.selectedHolderId ?? '',
          selectedHolderName: parsed.selectedHolderName ?? 'Self',
          unlockedCard: parsed.unlockedCard ?? null,
        };
      }
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

export function clearOnboardingProgress(): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(ONBOARDING_PROGRESS_KEY);
    } catch {
      // Ignore storage errors
    }
  }
}
