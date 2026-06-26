import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";
import { SSE_HEADERS, sseFrame, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";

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
    const auth = req.method === "POST" ? await opts.authenticate(req) : null;
    const rejection = checkChatPreconditions({ method: req.method, auth, rateLimit: opts.rateLimit });
    if (rejection) { res.status(rejection.status).json(rejection.body); return; }

    for (const [k, v] of Object.entries(SSE_HEADERS)) res.setHeader(k, v);
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on("close", () => controller.abort());
    const emit = (e: StreamEvent) => res.write(sseFrame(e));
    try { await opts.handler.handle(req.body as ChatRequest, auth as LeoAuth, emit, controller.signal); }
    catch { emit(STREAM_ERROR_EVENT); emit({ type: "done" }); }
    finally { res.end(); }
  };
}
