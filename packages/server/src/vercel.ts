import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";

interface VReq { method?: string; body?: unknown; }
interface VRes {
  setHeader(k: string, v: string): void; status(n: number): VRes; json(b: unknown): void;
  write(s: string): void; end(): void; flushHeaders?(): void; on(ev: string, cb: () => void): void;
}

export function createVercelHandler(opts: {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: VReq) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}) {
  return async function handler(req: VReq, res: VRes): Promise<void> {
    if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
    const auth = await opts.authenticate(req);
    if (!auth) { res.status(401).json({ error: "Unauthorized" }); return; }
    const rl = opts.rateLimit?.check(auth.userId);
    if (rl && !rl.ok) { res.status(429).json({ error: `Slow down — try again in ${rl.retryAfterSeconds ?? 30}s.` }); return; }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();
    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (e: StreamEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    try { await opts.handler.handle(req.body as ChatRequest, auth, emit, controller.signal); }
    catch { emit({ type: "error", message: "Something went wrong on my end. Please try again." }); emit({ type: "done" }); }
    finally { res.end(); }
  };
}
