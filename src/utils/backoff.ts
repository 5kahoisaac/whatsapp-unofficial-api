/**
 * Exponential backoff with full jitter. Used for client reconnects — a
 * deterministic retry storm against WhatsApp Web is exactly the pattern that
 * gets an account flagged.
 */
export function backoffDelay(attempt: number, baseMs: number, maxMs: number): number {
  const exponential = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.round(Math.random() * exponential);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Serialises outbound sends and enforces a minimum gap between them.
 * Human-like pacing is a ban-risk mitigation, not a nicety.
 */
export class PacedQueue {
  #chain: Promise<unknown> = Promise.resolve();
  #lastRunAt = 0;

  constructor(private readonly minIntervalMs: number) {}

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#chain.then(async () => {
      const waitFor = this.#lastRunAt + this.minIntervalMs - Date.now();
      if (waitFor > 0) await sleep(waitFor);
      try {
        return await task();
      } finally {
        this.#lastRunAt = Date.now();
      }
    });

    // Keep the chain alive even when a task rejects, so one failure does not
    // permanently poison the queue for later callers.
    this.#chain = result.catch(() => undefined);
    return result;
  }
}

/** Reject if `promise` has not settled within `ms`. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
