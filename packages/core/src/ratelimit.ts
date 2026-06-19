export interface RateLimit {
  check(userId: string): { ok: boolean; retryAfterSeconds?: number };
}

export function createInMemoryRateLimit(opts: { perMinute?: number } = {}): RateLimit {
  const WINDOW_MS = 60_000;
  const limit = opts.perMinute ?? 20;
  const buckets = new Map<string, number[]>();
  return {
    check(userId: string) {
      const now = Date.now();
      const recent = (buckets.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
      if (recent.length >= limit) {
        buckets.set(userId, recent);
        return { ok: false, retryAfterSeconds: Math.ceil((WINDOW_MS - (now - recent[0]!)) / 1000) };
      }
      recent.push(now);
      buckets.set(userId, recent);
      return { ok: true };
    },
  };
}
