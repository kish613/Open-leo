import { describe, it, expect } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useHumphreyChat } from "./useHumphreyChat.js";
import type { HumphreyClient } from "./client.js";

function clientThatStreams(events: any[]): HumphreyClient {
  return { async streamChat(_req, onEvent) { for (const e of events) onEvent(e); } };
}

describe("useHumphreyChat", () => {
  it("appends a user item and streams assistant deltas", async () => {
    const client = clientThatStreams([{ type: "delta", text: "hello" }, { type: "done" }]);
    const { result } = renderHook(() => useHumphreyChat(client));
    await act(async () => { await result.current.send("hi"); });
    const kinds = result.current.items.map((i) => i.kind);
    expect(kinds).toEqual(["user", "assistant"]);
    const assistant = result.current.items.find((i) => i.kind === "assistant") as any;
    expect(assistant.text).toBe("hello");
  });

  it("adds an action item on an action event", async () => {
    const action = { pendingActionId: "p1", toolName: "set_x", title: "Set X", preview: { kind: "update", summary: "x→1" } };
    const client = clientThatStreams([{ type: "action", action }, { type: "done" }]);
    const { result } = renderHook(() => useHumphreyChat(client));
    await act(async () => { await result.current.send("set x"); });
    expect(result.current.items.some((i) => i.kind === "action")).toBe(true);
  });
});
