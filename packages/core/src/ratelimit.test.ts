import { describe, it, expect } from "vitest";
import { createInMemoryRateLimit } from "./ratelimit.js";

describe("createInMemoryRateLimit", () => {
  it("allows up to the limit then blocks with a retry hint", () => {
    const rl = createInMemoryRateLimit({ perMinute: 2 });
    expect(rl.check("u").ok).toBe(true);
    expect(rl.check("u").ok).toBe(true);
    const third = rl.check("u");
    expect(third.ok).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
  });
  it("tracks users independently", () => {
    const rl = createInMemoryRateLimit({ perMinute: 1 });
    expect(rl.check("a").ok).toBe(true);
    expect(rl.check("b").ok).toBe(true);
  });
});
