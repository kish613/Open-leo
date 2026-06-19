import type { Request, Response } from "express";
import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";

export function createExpressRoute(opts: {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: Request) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}) {
  return async function route(req: Request, res: Response): Promise<void> {
    if (req.method !== "POST") { res.status(405).json({ error: "Method not allowed" }); return; }
    const auth = await opts.authenticate(req);
    if (!auth) { res.status(401).json({ error: "Unauthorized" }); return; }
    const rl = opts.rateLimit?.check(auth.userId);
    if (rl && !rl.ok) { res.status(429).json({ error: `Slow down — try again in ${rl.retryAfterSeconds ?? 30}s.` }); return; }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    (res as unknown as { flushHeaders?: () => void }).flushHeaders?.();

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (e: StreamEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    try { await opts.handler.handle(req.body as ChatRequest, auth, emit, controller.signal); }
    catch { emit({ type: "error", message: "Something went wrong on my end. Please try again." }); emit({ type: "done" }); }
    finally { res.end(); }
  };
}
