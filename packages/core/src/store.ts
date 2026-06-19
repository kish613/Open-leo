import type { ActionPreview, Json, MessageRole } from "./types.js";

export type PendingStatus = "pending" | "executed" | "cancelled" | "expired";

export interface PendingActionRow {
  pending_action_id: string;
  conversation_id: string | null;
  user_id: string;
  tool_name: string;
  args_json: Json;
  preview_json: ActionPreview;
  status: PendingStatus;
  result_json: Json | null;
  created_at: string;
  executed_at: string | null;
}

export interface NewPendingAction {
  userId: string;
  conversationId?: string | null;
  toolName: string;
  args: Json;
  preview: ActionPreview;
}

export interface AuditInput {
  pendingActionId: string | null;
  userId: string;
  toolName: string;
  args: Json;
  result: Json;
}

export interface LeoStore {
  createPendingAction(input: NewPendingAction): Promise<string>;
  getPendingAction(id: string): Promise<PendingActionRow | null>;
  /** Atomic pending→executed; returns false if already claimed. */
  claimPendingAction(id: string): Promise<boolean>;
  recordPendingResult(id: string, result: Json): Promise<void>;
  cancelPendingAction(id: string): Promise<void>;
  writeAudit(input: AuditInput): Promise<void>;
  ensureConversation(id: string, userId: string, contextScreen: string): Promise<void>;
  logMessage(id: string, role: MessageRole, content: string, toolName?: string): Promise<void>;
}

export const DEFAULT_PENDING_TTL_MS = 30 * 60 * 1000;

export function isPendingExpired(row: PendingActionRow, ttlMs = DEFAULT_PENDING_TTL_MS): boolean {
  const created = Date.parse(row.created_at);
  if (Number.isNaN(created)) return false;
  return Date.now() - created > ttlMs;
}
