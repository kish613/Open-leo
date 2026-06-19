import type { LeoStore, NewPendingAction, PendingActionRow, AuditInput } from "@open-leo/core";

let counter = 0;
function uid(): string { return `mem-${++counter}-${Math.floor(performance.now() * 1000)}`; }

export function createMemoryStore(): LeoStore {
  const pending = new Map<string, PendingActionRow>();
  const audit: AuditInput[] = [];
  const conversations = new Set<string>();
  return {
    async createPendingAction(input: NewPendingAction) {
      const id = uid();
      pending.set(id, {
        pending_action_id: id, conversation_id: input.conversationId ?? null, user_id: input.userId,
        tool_name: input.toolName, args_json: input.args ?? {}, preview_json: input.preview,
        status: "pending", result_json: null, created_at: new Date().toISOString(), executed_at: null,
      });
      return id;
    },
    async getPendingAction(id) { return pending.get(id) ?? null; },
    async claimPendingAction(id) {
      const row = pending.get(id);
      if (!row || row.status !== "pending") return false;
      row.status = "executed"; row.executed_at = new Date().toISOString();
      return true;
    },
    async recordPendingResult(id, result) { const row = pending.get(id); if (row) row.result_json = result; },
    async cancelPendingAction(id) { const row = pending.get(id); if (row && row.status === "pending") row.status = "cancelled"; },
    async writeAudit(input) { audit.push(input); },
    async ensureConversation(id) { conversations.add(id); },
    async logMessage() { /* no-op for the memory store */ },
  };
}
