export type Json = Record<string, unknown>;

export type MessageRole = "user" | "assistant" | "tool" | "system";

/** Transcript message exchanged with the client (user/assistant only). */
export interface HumphreyMessage {
  role: "user" | "assistant";
  content: string;
}

/** Wire-shape messages handed to a ModelTransport. */
export type ModelMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

/** JSON-schema tool descriptor sent to the model. */
export interface ToolSchema {
  type: "function";
  function: { name: string; description: string; parameters: Json };
}

export type ActionPreviewKind = "create" | "update" | "delete" | "archive" | "action";

export interface ActionPreview {
  kind: ActionPreviewKind;
  summary: string;
  before?: Json;
  after?: Json;
  changedFields?: string[];
  /** optional rendered sample (e.g. a templated message body) */
  samplePreview?: string;
  /** optional warning line shown on the card */
  sideEffect?: string;
}

export interface PendingAction {
  pendingActionId: string;
  toolName: string;
  title: string;
  preview: ActionPreview;
}

export type StreamEvent =
  | { type: "delta"; text: string }
  | { type: "action"; action: PendingAction }
  | { type: "tool_result"; toolName: string; ok: boolean }
  | { type: "client"; name: string; payload: Json }   // generic rich-card hook
  | { type: "done" }
  | { type: "error"; message: string };

export interface LeoAuth {
  userId: string;
  role: string;
  displayName?: string;
  [key: string]: unknown;
}

/** Optional per-turn context the host passes through to the prompt builder. */
export interface ChatRequest {
  messages: HumphreyMessage[];
  contextScreen?: string;
  contextRef?: string;
  contextBlock?: string;
  conversationId?: string | null;
  pendingActionId?: string;
  approve?: boolean;
  resume?: boolean;
}
