import type { Request, Response } from "express";
import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";
import { SSE_HEADERS, sseFrame, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";

export function createExpressRoute(opts: {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: Request) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}) {
  return async function route(req: Request, res: Response): Promise<void> {
    const auth = req.method === "POST" ? await opts.authenticate(req) : null;
    const rejection = checkChatPreconditions({ method: req.method, auth, rateLimit: opts.rateLimit });
    if (rejection) { res.status(rejection.status).json(rejection.body); return; }

    for (const [k, v] of Object.entries(SSE_HEADERS)) res.setHeader(k, v);
    res.setHeader("Connection", "keep-alive"); // Node-only; forbidden in the Fetch standard
    (res as unknown as { flushHeaders?: () => void }).flushHeaders?.();

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (e: StreamEvent) => res.write(sseFrame(e));
    try { await opts.handler.handle(req.body as ChatRequest, auth as LeoAuth, emit, controller.signal); }
    catch { emit(STREAM_ERROR_EVENT); emit({ type: "done" }); }
    finally { res.end(); }
  };
}
