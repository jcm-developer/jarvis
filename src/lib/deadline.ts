/**
 * Time budget shared by every step of a single message.
 *
 * It exists because the processing lives in `ctx.waitUntil()`, and Cloudflare kills
 * those tasks without warning once a margin after the response has passed. A timeout
 * per call is not enough: three steps of 20 s each honour their individual timeouts
 * and still blow the combined budget.
 *
 * Every step asks the clock what is left instead of assuming a fixed cap, and when it
 * runs out we prefer an honest message to silence (see docs/operations.md).
 */
export class Deadline {
  private constructor(private readonly endsAt: number) {}

  /**
   * Starts a budget that runs out `ms` milliseconds from now.
   *
   * @param ms - The whole budget, in milliseconds.
   * @return A new deadline.
   */
  static in(ms: number): Deadline {
    return new Deadline(Date.now() + ms);
  }

  /**
   * Returns how much of the budget is left.
   *
   * @return The remaining milliseconds, never negative.
   */
  remainingMs(): number {
    return Math.max(0, this.endsAt - Date.now());
  }

  /**
   * Returns what is left, capped by the maximum that step accepts on its own.
   *
   * @param maxMs - The longest the step would wait even with time to spare.
   * @return The timeout the step should use, in milliseconds.
   */
  budgetFor(maxMs: number): number {
    return Math.min(maxMs, this.remainingMs());
  }

  /**
   * Checks whether there is still room to send the reply to Telegram before we get cut off.
   *
   * @param minimumMs - The time the next step needs at the very least.
   * @return True when at least `minimumMs` is left.
   */
  hasRoomFor(minimumMs: number): boolean {
    return this.remainingMs() >= minimumMs;
  }
}

/** Thrown when a step finds the message's time budget already spent. */
export class DeadlineExceededError extends Error {
  constructor() {
    super('se agotó el presupuesto de tiempo del mensaje');
    this.name = 'DeadlineExceededError';
  }

  /** The apology sent to the user instead of the reply that did not make it. */
  readonly userMessage =
    'Me ha llevado demasiado y he tenido que cortar. Prueba a pedírmelo más simple.';
}
