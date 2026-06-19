import { jsonSchema, streamText, tool, type LanguageModel, type ModelMessage as SdkMessage } from "ai";
import type { ModelTransport, ModelMessage, StreamEvent, ToolCall, ToolSchema } from "@open-leo/core";

function toSdkMessages(messages: ModelMessage[]): { system: string; modelMessages: SdkMessage[] } {
  const toolNameById = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "assistant") {
      for (const c of m.tool_calls ?? []) toolNameById.set(c.id, c.function.name);
    }
  }
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n");
  const out: SdkMessage[] = [];
  for (const m of messages) {
    if (m.role === "system") continue;
    if (m.role === "user") {
      out.push({ role: "user", content: m.content });
      continue;
    }
    if (m.role === "assistant") {
      if (!m.tool_calls?.length) {
        out.push({ role: "assistant", content: m.content ?? "" });
        continue;
      }
      out.push({
        role: "assistant",
        content: [
          ...(m.content ? [{ type: "text" as const, text: m.content }] : []),
          ...m.tool_calls.map((c) => ({
            type: "tool-call" as const,
            toolCallId: c.id,
            toolName: c.function.name,
            input: safeParse(c.function.arguments),
          })),
        ],
      });
      continue;
    }
    if (m.role === "tool") {
      out.push({
        role: "tool",
        content: [
          {
            type: "tool-result" as const,
            toolCallId: m.tool_call_id,
            toolName: toolNameById.get(m.tool_call_id) ?? "unknown_tool",
            output: { type: "text" as const, value: m.content },
          },
        ],
      });
    }
  }
  return { system, modelMessages: out };
}

function safeParse(argsJson: string): unknown {
  try {
    return argsJson ? JSON.parse(argsJson) : {};
  } catch {
    return {};
  }
}

function toSdkTools(tools: ToolSchema[]) {
  return Object.fromEntries(
    tools.map((t) => [
      t.function.name,
      tool({
        description: t.function.description,
        inputSchema: jsonSchema(t.function.parameters as never),
      }),
    ]),
  );
}

export function createAiSdkTransport(opts: { model: LanguageModel }): ModelTransport {
  return {
    async stream({ messages, tools, emit, signal }) {
      const { system, modelMessages } = toSdkMessages(messages);
      const result = streamText({
        model: opts.model,
        ...(system ? { system } : {}),
        messages: modelMessages,
        tools: toSdkTools(tools),
        abortSignal: signal,
      });
      let content = "";
      const toolCalls: ToolCall[] = [];
      for await (const part of result.fullStream) {
        if (part.type === "text-delta" && part.text) {
          content += part.text;
          emit({ type: "delta", text: part.text } satisfies StreamEvent);
        } else if (part.type === "tool-call") {
          toolCalls.push({
            id: part.toolCallId,
            type: "function",
            function: {
              name: part.toolName,
              arguments: JSON.stringify(part.input ?? {}),
            },
          });
        } else if (part.type === "error") {
          throw part.error instanceof Error ? part.error : new Error(String(part.error));
        }
      }
      return { content, toolCalls };
    },
  };
}
