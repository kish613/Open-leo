import type { LeoAuth, ChatRequest, StreamEvent, RateLimit } from "@open-leo/core";
import type { createChatHandler } from "./handler.js";
import { SSE_HEADERS, sseFrame, STREAM_ERROR_EVENT, checkChatPreconditions } from "./http.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export interface FetchHandlerOptions {
  handler: ReturnType<typeof createChatHandler>;
  authenticate: (req: Request) => Promise<LeoAuth | null>;
  rateLimit?: RateLimit;
}

/** Canonical Web Fetch handler. Runs on Next App Router, Hono, Cloudflare Workers, Deno, and Bun. */
export function createFetchHandler(opts: FetchHandlerOptions): (req: Request) => Promise<Response> {
  return async (req) => {
    const auth = req.method === "POST" ? await opts.authenticate(req) : null;
    const rejection = checkChatPreconditions({ method: req.method, auth, rateLimit: opts.rateLimit });
    if (rejection) return jsonResponse(rejection.status, rejection.body);

    let body: ChatRequest;
    try {
      body = (await req.json()) as ChatRequest;
    } catch {
      return jsonResponse(400, { error: "Invalid JSON body" });
    }

    const controller = new AbortController();
    if (req.signal) {
      if (req.signal.aborted) controller.abort();
      else req.signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    const encoder = new TextEncoder();
    // Once the consumer cancels (client disconnect), enqueue/close throw on the
    // controller. Guard every write so a late emit from the loop is a silent no-op,
    // matching the Node adapters where res.write() after close never throws.
    let closed = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(ctrl) {
        const emit = (e: StreamEvent) => {
          if (closed) return;
          try {
            ctrl.enqueue(encoder.encode(sseFrame(e)));
          } catch {
            closed = true;
          }
        };
        try {
          await opts.handler.handle(body, auth as LeoAuth, emit, controller.signal);
        } catch {
          emit(STREAM_ERROR_EVENT);
          emit({ type: "done" });
        } finally {
          if (!closed) {
            try {
              ctrl.close();
            } catch {
              /* already closed by cancel() */
            }
          }
        }
      },
      cancel() {
        closed = true;
        controller.abort();
      },
    });

    return new Response(stream, { headers: SSE_HEADERS });
  };
}

/**
 * Alias for `createFetchHandler`, for discoverability in Next.js App Router routes:
 *   export const POST = createNextRoute({ handler, authenticate, rateLimit });
 */
export const createNextRoute = createFetchHandler;
