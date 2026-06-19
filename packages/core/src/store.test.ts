import { describe, it, expect } from "vitest";
import { isPendingExpired, type PendingActionRow } from "./store.js";

function row(createdAt: string): PendingActionRow {
  return {
    pending_action_id: "1", conversation_id: null, user_id: "u", tool_name: "t",
    args_json: {}, preview_json: { kind: "action", summary: "" }, status: "pending",
    result_json: null, created_at: createdAt, executed_at: null,
  };
}

describe("isPendingExpired", () => {
  it("is false for a fresh row", () => {
    expect(isPendingExpired(row(new Date().toISOString()))).toBe(false);
  });
  it("is true past the TTL", () => {
    const old = new Date(Date.now() - 31 * 60 * 1000).toISOString();
    expect(isPendingExpired(row(old))).toBe(true);
  });
  it("is false for an unparseable date", () => {
    expect(isPendingExpired(row("not-a-date"))).toBe(false);
  });
});
