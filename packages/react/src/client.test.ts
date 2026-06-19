import { describe, it, expect } from "vitest";
import { createHumphreyClient } from "./client.js";

function sseResponse(events: object[]): Response {
  const body = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

describe("createHumphreyClient", () => {
  it("parses SSE frames into typed events", async () => {
    const fetchImpl = (async () => sseResponse([{ type: "delta", text: "hi" }, { type: "done" }])) as unknown as typeof fetch;
    const client = createHumphreyClient({ endpoint: "/api/humphrey", fetch: fetchImpl });
    const got: any[] = [];
    await client.streamChat({ messages: [{ role: "user", content: "x" }] }, (e) => got.push(e), new AbortController().signal);
    expect(got).toEqual([{ type: "delta", text: "hi" }, { type: "done" }]);
  });
});
