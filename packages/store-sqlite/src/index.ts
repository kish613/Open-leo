import type { Client } from "@libsql/client";
import type {
  LeoStore, NewPendingAction, PendingActionRow, AuditInput, MessageRole, Json, ActionPreview,
} from "@open-leo/core";

export const MIGRATION_SQL = `
create table if not exists leo_conversations (
  conversation_id text primary key,
  user_id text not null,
  context_screen text not null default '',
  title text not null default '',
  created_at text not null,
  updated_at text not null
);
create index if not exists idx_leo_conversations_user on leo_conversations (user_id, updated_at desc);

create table if not exists leo_messages (
  message_id text primary key,
  conversation_id text not null,
  role text not null check (role in ('user','assistant','tool','system')),
  content text not null default '',
  tool_name text not null default '',
  created_at text not null
);
create index if not exists idx_leo_messages_conversation on leo_messages (conversation_id, created_at);

create table if not exists leo_pending_actions (
  pending_action_id text primary key,
  conversation_id text,
  user_id text not null,
  tool_name text not null,
  args_json text not null default '{}',
  preview_json text not null default '{}',
  status text not null default 'pending' check (status in ('pending','executed','cancelled','expired')),
  result_json text,
  created_at text not null,
  executed_at text
);
create index if not exists idx_leo_pending_actions_user on leo_pending_actions (user_id, status, created_at desc);

create table if not exists leo_audit (
  audit_id text primary key,
  pending_action_id text,
  user_id text not null,
  tool_name text not null,
  args_json text,
  result_json text,
  created_at text not null
);
create index if not exists idx_leo_audit_user on leo_audit (user_id, created_at desc);
`;

/** Run the schema. Idempotent (every statement is `create … if not exists`). */
export async function migrate(client: Client): Promise<void> {
  await client.executeMultiple(MIGRATION_SQL);
}

function uid(): string {
  return crypto.randomUUID();
}

function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  return JSON.parse(String(value)) as T;
}

export function createSqliteStore(client: Client): LeoStore {
  return {
    async createPendingAction(input: NewPendingAction) {
      const id = uid();
      await client.execute({
        sql: `insert into leo_pending_actions
                (pending_action_id, conversation_id, user_id, tool_name, args_json, preview_json, status, created_at)
              values (?, ?, ?, ?, ?, ?, 'pending', ?)`,
        args: [
          id, input.conversationId ?? null, input.userId, input.toolName,
          JSON.stringify(input.args ?? {}), JSON.stringify(input.preview ?? {}),
          new Date().toISOString(),
        ],
      });
      return id;
    },

    async getPendingAction(id: string) {
      const res = await client.execute({
        sql: `select * from leo_pending_actions where pending_action_id = ? limit 1`,
        args: [id],
      });
      const r = res.rows[0];
      if (!r) return null;
      const row: PendingActionRow = {
        pending_action_id: String(r.pending_action_id),
        conversation_id: r.conversation_id == null ? null : String(r.conversation_id),
        user_id: String(r.user_id),
        tool_name: String(r.tool_name),
        args_json: parseJson<Json>(r.args_json, {}),
        preview_json: parseJson<ActionPreview>(r.preview_json, { kind: "action", summary: "" }),
        status: String(r.status) as PendingActionRow["status"],
        result_json: r.result_json == null ? null : parseJson<Json>(r.result_json, {}),
        created_at: String(r.created_at),
        executed_at: r.executed_at == null ? null : String(r.executed_at),
      };
      return row;
    },

    async claimPendingAction(id: string) {
      const res = await client.execute({
        sql: `update leo_pending_actions set status='executed', executed_at=?
              where pending_action_id = ? and status='pending'`,
        args: [new Date().toISOString(), id],
      });
      return res.rowsAffected > 0;
    },

    async recordPendingResult(id: string, result: Json) {
      await client.execute({
        sql: `update leo_pending_actions set result_json=? where pending_action_id=?`,
        args: [JSON.stringify(result ?? {}), id],
      });
    },

    async cancelPendingAction(id: string) {
      await client.execute({
        sql: `update leo_pending_actions set status='cancelled' where pending_action_id=? and status='pending'`,
        args: [id],
      });
    },

    async writeAudit(input: AuditInput) {
      await client.execute({
        sql: `insert into leo_audit (audit_id, pending_action_id, user_id, tool_name, args_json, result_json, created_at)
              values (?, ?, ?, ?, ?, ?, ?)`,
        args: [
          uid(), input.pendingActionId, input.userId, input.toolName,
          JSON.stringify(input.args ?? {}), JSON.stringify(input.result ?? {}),
          new Date().toISOString(),
        ],
      });
    },

    async ensureConversation(id: string, userId: string, contextScreen: string) {
      const now = new Date().toISOString();
      await client.execute({
        sql: `insert into leo_conversations (conversation_id, user_id, context_screen, created_at, updated_at)
              values (?, ?, ?, ?, ?)
              on conflict(conversation_id) do update set updated_at=excluded.updated_at`,
        args: [id, userId, contextScreen ?? "", now, now],
      });
    },

    async logMessage(id: string, role: MessageRole, content: string, toolName = "") {
      await client.execute({
        sql: `insert into leo_messages (message_id, conversation_id, role, content, tool_name, created_at)
              values (?, ?, ?, ?, ?, ?)`,
        args: [uid(), id, role, content, toolName, new Date().toISOString()],
      });
    },
  };
}
