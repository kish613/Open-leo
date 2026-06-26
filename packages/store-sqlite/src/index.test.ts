import { describe, it, expect } from "vitest";
import { createClient, type Client } from "@libsql/client";
import { isPendingExpired, type ActionPreview } from "@open-leo/core";
import { createSqliteStore, migrate } from "./index.js";

async function freshStore() {
  const client: Client = createClient({ url: ":memory:" });
  await migrate(client);
  return createSqliteStore(client);
}

describe("createSqliteStore", () => {
  it("creates, fetches, and atomically claims a pending action once", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "set_x", args: {}, preview: { kind: "update", summary: "x" } });
    expect((await store.getPendingAction(id))?.status).toBe("pending");
    expect(await store.claimPendingAction(id)).toBe(true);
    expect(await store.claimPendingAction(id)).toBe(false); // double-claim blocked
    expect((await store.getPendingAction(id))?.status).toBe("executed");
  });

  it("round-trips args and preview JSON faithfully", async () => {
    const store = await freshStore();
    const preview: ActionPreview = { kind: "update", summary: "rename", before: { name: "a" }, after: { name: "b" }, changedFields: ["name"] };
    const id = await store.createPendingAction({ userId: "u", toolName: "rename", args: { id: 7, deep: { x: [1, 2] } }, preview });
    const row = await store.getPendingAction(id);
    expect(row?.args_json).toEqual({ id: 7, deep: { x: [1, 2] } });
    expect(row?.preview_json).toEqual(preview);
  });

  it("records results and writes audit without throwing", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    await store.recordPendingResult(id, { ok: true });
    await store.writeAudit({ pendingActionId: id, userId: "u", toolName: "t", args: {}, result: { ok: true } });
    expect((await store.getPendingAction(id))?.result_json).toEqual({ ok: true });
  });

  it("cancel transitions pending→cancelled", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    await store.cancelPendingAction(id);
    expect((await store.getPendingAction(id))?.status).toBe("cancelled");
  });

  it("writes an ISO created_at that the core TTL helper understands", async () => {
    const store = await freshStore();
    const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
    const row = (await store.getPendingAction(id))!;
    expect(Number.isNaN(Date.parse(row.created_at))).toBe(false);
    expect(isPendingExpired(row)).toBe(false);
    const aged = { ...row, created_at: new Date(Date.parse(row.created_at) - 31 * 60_000).toISOString() };
    expect(isPendingExpired(aged)).toBe(true);
  });

  it("ensureConversation is idempotent and logMessage inserts", async () => {
    const store = await freshStore();
    await store.ensureConversation("c1", "u", "Notes");
    await store.ensureConversation("c1", "u", "Notes"); // upsert — must not throw
    await store.logMessage("c1", "user", "hello");
    await store.logMessage("c1", "assistant", "hi", "some_tool");
  });
});
