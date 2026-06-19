import type { ChatRequest, StreamEvent } from "@open-leo/core";

export interface HumphreyClient {
  streamChat(req: ChatRequest, onEvent: (e: StreamEvent) => void, signal: AbortSignal): Promise<void>;
}

export function createHumphreyClient(opts: { endpoint: string; fetch?: typeof fetch; headers?: Record<string, string> }): HumphreyClient {
  const doFetch = opts.fetch ?? fetch;
  return {
    async streamChat(req, onEvent, signal) {
      const res = await doFetch(opts.endpoint, {
        method: "POST", signal,
        headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) },
        body: JSON.stringify(req),
      });
      if (!res.ok || !res.body) throw new Error(`Humphrey request failed (${res.status}).`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          const line = frame.split("\n").find((l) => l.startsWith("data:"));
          if (!line) continue;
          try { onEvent(JSON.parse(line.slice(5).trim()) as StreamEvent); } catch { /* skip */ }
        }
      }
    },
  };
}
