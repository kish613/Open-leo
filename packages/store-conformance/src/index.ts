import { describe, it, expect } from "vitest";
import { isPendingExpired, type LeoStore } from "@open-leo/core";

export interface ConformanceOptions {
  /** Label suffix for the describe block, e.g. the store name. */
  name?: string;
  /** When true, register with describe.skip (e.g. no DATABASE_URL for a live DB). */
  skip?: boolean;
}

/**
 * Registers a Vitest `describe` asserting the LeoStore contract. Call inside a *.test.ts file.
 * `makeStore` must return a FRESH, empty store each call.
 */
export function runStoreConformance(
  makeStore: () => LeoStore | Promise<LeoStore>,
  options: ConformanceOptions = {},
): void {
  const run = options.skip ? describe.skip : describe;
  const label = `LeoStore conformance${options.name ? `: ${options.name}` : ""}`;

  run(label, () => {
    it("persists a pending action and reads it back faithfully", async () => {
      const store = await makeStore();
      const args = { id: 7, nested: { a: [1, 2] } };
      const preview = { kind: "update" as const, summary: "rename", before: { n: "a" }, after: { n: "b" } };
      const id = await store.createPendingAction({ userId: "owner", conversationId: "c1", toolName: "rename", args, preview });
      const row = await store.getPendingAction(id);
      expect(row).not.toBeNull();
      expect(row!.status).toBe("pending");
      expect(row!.user_id).toBe("owner");
      expect(row!.tool_name).toBe("rename");
      expect(row!.conversation_id).toBe("c1");
      expect(row!.args_json).toEqual(args);
      expect(row!.preview_json).toEqual(preview);
    });

    it("claims a pending action exactly once (atomic single-use)", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      expect(await store.claimPendingAction(id)).toBe(true);
      expect(await store.claimPendingAction(id)).toBe(false);
      expect((await store.getPendingAction(id))!.status).toBe("executed");
    });

    it("cancels only a pending action", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.cancelPendingAction(id);
      expect((await store.getPendingAction(id))!.status).toBe("cancelled");

      const id2 = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.claimPendingAction(id2);
      await store.cancelPendingAction(id2); // no-op on an executed row
      expect((await store.getPendingAction(id2))!.status).toBe("executed");
    });

    it("records a result", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.recordPendingResult(id, { ok: true, count: 3 });
      expect((await store.getPendingAction(id))!.result_json).toEqual({ ok: true, count: 3 });
    });

    it("writes a TTL-compatible created_at", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      const row = (await store.getPendingAction(id))!;
      expect(Number.isNaN(Date.parse(row.created_at))).toBe(false);
      expect(isPendingExpired(row)).toBe(false);
      const aged = { ...row, created_at: new Date(Date.parse(row.created_at) - 31 * 60_000).toISOString() };
      expect(isPendingExpired(aged)).toBe(true);
    });

    it("returns null for an unknown id", async () => {
      const store = await makeStore();
      expect(await store.getPendingAction("does-not-exist")).toBeNull();
    });

    it("audit, conversation, and message writes do not throw", async () => {
      const store = await makeStore();
      const id = await store.createPendingAction({ userId: "u", toolName: "t", args: {}, preview: { kind: "action", summary: "" } });
      await store.writeAudit({ pendingActionId: id, userId: "u", toolName: "t", args: {}, result: { ok: true } });
      await store.ensureConversation("c1", "u", "Notes");
      await store.ensureConversation("c1", "u", "Notes"); // idempotent
      await store.logMessage("c1", "user", "hello");
      await store.logMessage("c1", "assistant", "hi", "some_tool");
    });
  });
}
