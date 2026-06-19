import type { Pool } from "pg";
import type { LeoStore, NewPendingAction, PendingActionRow, AuditInput, MessageRole, Json } from "@open-leo/core";

export function createPostgresStore(pool: Pool): LeoStore {
  return {
    async createPendingAction(input: NewPendingAction) {
      const { rows } = await pool.query<{ pending_action_id: string }>(
        `insert into leo_pending_actions (conversation_id, user_id, tool_name, args_json, preview_json)
         values ($1, $2, $3, $4::jsonb, $5::jsonb) returning pending_action_id::text`,
        [input.conversationId ?? null, input.userId, input.toolName, JSON.stringify(input.args ?? {}), JSON.stringify(input.preview ?? {})],
      );
      return rows[0]!.pending_action_id;
    },
    async getPendingAction(id: string) {
      const { rows } = await pool.query<PendingActionRow>(
        `select pending_action_id::text, conversation_id::text, user_id, tool_name, args_json, preview_json,
                status, result_json, created_at::text, executed_at::text
         from leo_pending_actions where pending_action_id = $1::uuid limit 1`, [id]);
      return rows[0] ?? null;
    },
    async claimPendingAction(id: string) {
      const { rows } = await pool.query(
        `update leo_pending_actions set status='executed', executed_at=now()
         where pending_action_id = $1::uuid and status='pending' returning pending_action_id`, [id]);
      return rows.length > 0;
    },
    async recordPendingResult(id: string, result: Json) {
      await pool.query(`update leo_pending_actions set result_json=$2::jsonb where pending_action_id=$1::uuid`, [id, JSON.stringify(result ?? {})]);
    },
    async cancelPendingAction(id: string) {
      await pool.query(`update leo_pending_actions set status='cancelled' where pending_action_id=$1::uuid and status='pending'`, [id]);
    },
    async writeAudit(input: AuditInput) {
      await pool.query(`insert into leo_audit (pending_action_id, user_id, tool_name, args_json, result_json) values ($1,$2,$3,$4::jsonb,$5::jsonb)`,
        [input.pendingActionId, input.userId, input.toolName, JSON.stringify(input.args ?? {}), JSON.stringify(input.result ?? {})]);
    },
    async ensureConversation(id: string, userId: string, contextScreen: string) {
      await pool.query(`insert into leo_conversations (conversation_id, user_id, context_screen) values ($1::uuid,$2,$3)
                        on conflict (conversation_id) do update set updated_at=now()`, [id, userId, contextScreen ?? ""]);
    },
    async logMessage(id: string, role: MessageRole, content: string, toolName = "") {
      await pool.query(`insert into leo_messages (conversation_id, role, content, tool_name) values ($1::uuid,$2,$3,$4)`, [id, role, content, toolName]);
    },
  };
}

/** Path to the bundled migration SQL, for the host's migration runner. */
export { fileURLToPath } from "node:url";
export const MIGRATION_SQL_PATH = new URL("./migrations/001_humphrey.sql", import.meta.url).pathname;
