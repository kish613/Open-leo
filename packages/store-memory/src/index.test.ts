import { describe, it, expect } from "vitest";
import { createMemoryStore } from "./index.js";

describe("createMemoryStore", () => {
  it("creates, fetches, and atomically claims a pending action once", async () => {
    const store = createMemoryStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "set_x", args: {}, preview: { kind: "update", summary: "x" } });
    expect((await store.getPendingAction(id))?.status).toBe("pending");
    expect(await store.claimPendingAction(id)).toBe(true);
    expect(await store.claimPendingAction(id)).toBe(false); // double-claim blocked
    expect((await store.getPendingAction(id))?.status).toBe("executed");
  });
  it("records results and writes audit without throwing", async () => {
    const store = createMemoryStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    await store.recordPendingResult(id, { ok: true });
    await store.writeAudit({ pendingActionId: id, userId: "u", toolName: "t", args: {}, result: { ok: true } });
    expect((await store.getPendingAction(id))?.result_json).toEqual({ ok: true });
  });
  it("cancel transitions pending→cancelled", async () => {
    const store = createMemoryStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    await store.cancelPendingAction(id);
    expect((await store.getPendingAction(id))?.status).toBe("cancelled");
  });
});
