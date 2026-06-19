import { ToolError } from "./errors.js";
import type { RolePolicy } from "./roles.js";
import type { LeoStore } from "./store.js";
import type { ToolRegistry } from "./tools.js";
import type { HumphreyMessage, LeoAuth, ModelMessage, StreamEvent, ToolCall, ToolSchema } from "./types.js";

type Emit = (event: StreamEvent) => void;

export interface ModelTransport {
  stream(opts: {
    messages: ModelMessage[];
    tools: ToolSchema[];
    role: string;
    emit: Emit;
    signal: AbortSignal;
  }): Promise<{ content: string; toolCalls: ToolCall[] }>;
}

function toModelHistory(messages: HumphreyMessage[]): ModelMessage[] {
  return messages
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .map((m) => ({ role: m.role, content: m.content }));
}

export function buildResumeMessages(input: {
  transcript: HumphreyMessage[];
  toolName: string;
  summary: string;
  result: Record<string, unknown>;
}): HumphreyMessage[] {
  const resultJson = JSON.stringify(input.result ?? {}).slice(0, 1500);
  const applied = input.summary ? `${input.toolName}" — ${input.summary}` : `${input.toolName}"`;
  return [
    ...input.transcript,
    { role: "assistant", content: `I applied "${applied} Result: ${resultJson}. I will not repeat this action.` },
    { role: "user", content: "(That action was approved and executed successfully. Continue with any remaining steps from my earlier request — propose the next change if there is one. If nothing is left, summarise briefly.)" },
  ];
}

export async function runConversation(opts: {
  systemPrompt: string;
  messages: HumphreyMessage[];
  auth: LeoAuth;
  registry: ToolRegistry;
  policy: RolePolicy;
  transport: ModelTransport;
  store: Pick<LeoStore, "createPendingAction">;
  conversationId?: string | null;
  emit: Emit;
  signal: AbortSignal;
  maxStepsOverride?: number;
}): Promise<void> {
  const modelMessages: ModelMessage[] = [{ role: "system", content: opts.systemPrompt }, ...toModelHistory(opts.messages)];
  const tools = opts.registry.buildModelTools(opts.auth.role);
  const roleMax = opts.policy.maxSteps(opts.auth.role);
  const maxSteps = opts.maxStepsOverride ? Math.max(1, Math.min(roleMax, opts.maxStepsOverride)) : roleMax;

  for (let step = 0; step < maxSteps; step += 1) {
    const { content, toolCalls } = await opts.transport.stream({
      messages: modelMessages, tools, role: opts.auth.role, emit: opts.emit, signal: opts.signal,
    });

    if (toolCalls.length === 0) { opts.emit({ type: "done" }); return; }
    modelMessages.push({ role: "assistant", content: content || null, tool_calls: toolCalls });

    let halted = false;
    for (const call of toolCalls) {
      const name = call.function.name;
      let args: Record<string, unknown> = {};
      try { args = call.function.arguments ? JSON.parse(call.function.arguments) : {}; }
      catch {
        modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "Invalid tool arguments." }) });
        opts.emit({ type: "tool_result", toolName: name, ok: false });
        continue;
      }

      if (!opts.registry.getTool(name)) {
        modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: `Unknown tool "${name}".` }) });
        opts.emit({ type: "tool_result", toolName: name, ok: false });
        continue;
      }
      if (!opts.registry.isToolAllowedForRole(name, opts.auth.role)) {
        modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: `You don't have access to "${name}".` }) });
        opts.emit({ type: "tool_result", toolName: name, ok: false });
        continue;
      }

      if (opts.registry.isMutation(name)) {
        try {
          const { title, preview } = await opts.registry.buildToolPreview(name, args, opts.auth);
          const pendingActionId = await opts.store.createPendingAction({
            userId: opts.auth.userId, conversationId: opts.conversationId ?? null, toolName: name, args, preview,
          });
          opts.emit({ type: "action", action: { pendingActionId, toolName: name, title, preview } });
          halted = true;
        } catch (err) {
          const message = err instanceof ToolError ? err.message : "Could not prepare that change.";
          modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: message }) });
          opts.emit({ type: "tool_result", toolName: name, ok: false });
          continue;
        }
        break;
      }

      try {
        const result = await opts.registry.runReadTool(name, args, opts.auth);
        modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result ?? null) });
        opts.emit({ type: "tool_result", toolName: name, ok: true });
        const clientEvent = opts.registry.getTool(name)?.clientEvent?.(result);
        if (clientEvent) opts.emit(clientEvent);
      } catch (err) {
        const message = err instanceof ToolError ? err.message : "That lookup failed.";
        modelMessages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: message }) });
        opts.emit({ type: "tool_result", toolName: name, ok: false });
      }
    }

    if (halted) { opts.emit({ type: "done" }); return; }
  }

  opts.emit({ type: "delta", text: "\n\n(I'll stop here — ask me to continue if you need more.)" });
  opts.emit({ type: "done" });
}
