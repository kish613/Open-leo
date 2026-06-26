import type { LeoAuth, StreamEvent, RateLimit } from "@open-leo/core";

/** SSE response headers common to every runtime. (Node adapters additionally set Connection: keep-alive.) */
export const SSE_HEADERS: Record<string, string> = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

/** The single source of truth for the SSE wire format. */
export function sseFrame(e: StreamEvent): string {
  return `data: ${JSON.stringify(e)}\n\n`;
}

/** The generic, user-safe stream-time failure event. */
export const STREAM_ERROR_EVENT: StreamEvent = {
  type: "error",
  message: "Something went wrong on my end. Please try again.",
};

export interface ChatRejection {
  status: number;
  body: { error: string };
}

/** Pure precondition gate shared by every HTTP adapter. Returns a rejection, or null to proceed. */
export function checkChatPreconditions(args: {
  method: string | undefined;
  auth: LeoAuth | null;
  rateLimit?: RateLimit;
}): ChatRejection | null {
  if (args.method !== "POST") return { status: 405, body: { error: "Method not allowed" } };
  if (!args.auth) return { status: 401, body: { error: "Unauthorized" } };
  const rl = args.rateLimit?.check(args.auth.userId);
  if (rl && !rl.ok) {
    return { status: 429, body: { error: `Slow down — try again in ${rl.retryAfterSeconds ?? 30}s.` } };
  }
  return null;
}
