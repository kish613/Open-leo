import { describe, it, expect } from "vitest";
import { createAiSdkTransport } from "./index.js";
import { createOpenAI } from "@ai-sdk/openai";

describe("createAiSdkTransport", () => {
  it("sends no temperature or max-token params", async () => {
    let captured: any = null;
    const fakeFetch = (async (_url: string, init: any) => {
      captured = JSON.parse(init.body);
      const body = [
        'data: {"id":"1","choices":[{"index":0,"delta":{"role":"assistant","content":"hi"},"finish_reason":null}]}\n\n',
        'data: {"id":"1","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n',
        "data: [DONE]\n\n",
      ].join("");
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;

    const provider = createOpenAI({ apiKey: "test", fetch: fakeFetch });
    const transport = createAiSdkTransport({ model: provider.chat("gpt-test") });
    const events: any[] = [];
    const out = await transport.stream({
      messages: [{ role: "system", content: "s" }, { role: "user", content: "u" }],
      tools: [], role: "admin", emit: (e) => events.push(e), signal: new AbortController().signal,
    });
    expect(out.content).toContain("hi");
    expect(captured).not.toHaveProperty("temperature");
    expect(captured).not.toHaveProperty("max_tokens");
    expect(captured).not.toHaveProperty("max_completion_tokens");
  });
});
