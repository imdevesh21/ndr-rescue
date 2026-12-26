/**
 * Sliding window: at most `limit` calls in any 60 seconds, per TMS key.
 * Live chats go ahead of background syncing, so a big poll never makes a customer wait.
 */
export type Priority = 'chat' | 'background';

export class RateLimiter {
  private sent: number[] = [];
  private queue: { priority: Priority; go: () => void }[] = [];
  private timer: NodeJS.Timeout | null = null;
  private blockedUntil = 0;

  constructor(private readonly limit: number, private readonly windowMs = 60_000) {}

  take(priority: Priority): Promise<void> {
    return new Promise((go) => {
      this.queue.push({ priority, go });
      this.pump();
    });
  }

  /** The TMS said 429: nobody sends until the time it gave us. */
  blockFor(ms: number) {
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms);
  }

  private pump() {
    if (this.timer) return;
    while (this.queue.length) {
      const wait = this.waitMs();
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.pump();
        }, wait);
        return;
      }
      const i = Math.max(0, this.queue.findIndex((q) => q.priority === 'chat'));
      const [next] = this.queue.splice(i, 1);
      this.sent.push(Date.now());
      next.go();
    }
  }

  private waitMs(): number {
    const now = Date.now();
    this.sent = this.sent.filter((t) => now - t < this.windowMs);
    const blocked = this.blockedUntil - now;
    // Background work may use only two thirds of the window. The rest stays free for customers.
    const onlyBackground = !this.queue.some((q) => q.priority === 'chat');
    const cap = onlyBackground ? Math.max(1, Math.floor((this.limit * 2) / 3)) : this.limit;
    if (this.sent.length < cap) return Math.max(0, blocked);
    // A chat may arrive while background waits, so look again at least every 250 ms.
    const free = this.sent[this.sent.length - cap] + this.windowMs - now + 5;
    return Math.max(blocked, Math.min(free, onlyBackground ? 250 : free));
  }
}
