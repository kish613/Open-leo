import { describe, it, expect } from "vitest";
import { sseFrame, SSE_HEADERS, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";
import type { RateLimit } from "@open-leo/core";

describe("sseFrame", () => {
  it("encodes a StreamEvent as an SSE data line with a blank-line terminator", () => {
    expect(sseFrame({ type: "done" })).toBe(`data: {"type":"done"}\n\n`);
  });
});

describe("SSE_HEADERS", () => {
  it("declares the event-stream content type and disables buffering/caching", () => {
    expect(SSE_HEADERS["Content-Type"]).toBe("text/event-stream; charset=utf-8");
    expect(SSE_HEADERS["Cache-Control"]).toBe("no-cache, no-transform");
    expect(SSE_HEADERS["X-Accel-Buffering"]).toBe("no");
  });
});

describe("STREAM_ERROR_EVENT", () => {
  it("is the generic user-safe stream failure event", () => {
    expect(STREAM_ERROR_EVENT).toEqual({
      type: "error",
      message: "Something went wrong on my end. Please try again.",
    });
  });
});

describe("checkChatPreconditions", () => {
  const auth = { userId: "u", role: "admin" };

  it("rejects non-POST with 405", () => {
    expect(checkChatPreconditions({ method: "GET", auth })).toEqual({
      status: 405,
      body: { error: "Method not allowed" },
    });
  });

  it("rejects missing auth with 401", () => {
    expect(checkChatPreconditions({ method: "POST", auth: null })).toEqual({
      status: 401,
      body: { error: "Unauthorized" },
    });
  });

  it("rejects a rate-limited caller with 429 and the retry-after seconds", () => {
    const rl: RateLimit = { check: () => ({ ok: false, retryAfterSeconds: 5 }) };
    expect(checkChatPreconditions({ method: "POST", auth, rateLimit: rl })).toEqual({
      status: 429,
      body: { error: "Slow down — try again in 5s." },
    });
  });

  it("returns null when method, auth, and rate limit all pass", () => {
    const rl: RateLimit = { check: () => ({ ok: true }) };
    expect(checkChatPreconditions({ method: "POST", auth, rateLimit: rl })).toBeNull();
  });

  it("returns null when no rate limit is configured", () => {
    expect(checkChatPreconditions({ method: "POST", auth })).toBeNull();
  });
});
