/** Site taraması için süre bütçesi: tek bir son an (deadline) ve ondan türetilen kalan süre. */
export interface Budget {
  readonly deadline: number;
  readonly remainingMs: () => number;
  readonly expired: () => boolean;
  /** Bir işin süresini (ör. sayfa yükleme 30 sn) kalan bütçeyle sınırlar; en az 0. */
  readonly cap: (ms: number) => number;
}

export function createBudget(maxMs: number, now: () => number = Date.now): Budget {
  const deadline = now() + maxMs;
  const remainingMs = (): number => Math.max(0, deadline - now());
  return {
    deadline,
    remainingMs,
    expired: () => remainingMs() <= 0,
    cap: (ms) => Math.max(0, Math.min(ms, remainingMs())),
  };
}

/** Bütçesiz çalışma (testler, eski çağrılar). */
export const UNLIMITED_BUDGET: Budget = {
  deadline: Number.POSITIVE_INFINITY,
  remainingMs: () => Number.POSITIVE_INFINITY,
  expired: () => false,
  cap: (ms) => ms,
};
