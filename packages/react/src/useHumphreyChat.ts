import { useCallback, useRef, useState } from "react";
import type { HumphreyClient } from "./client.js";
import type { ChatRequest, PendingAction, StreamEvent, Json } from "@open-leo/core";

export type ActionStatus = "pending" | "applying" | "applied" | "cancelled" | "error";

export type ChatItem =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "assistant"; text: string; streaming: boolean }
  | { id: string; kind: "action"; action: PendingAction; status: ActionStatus };

function uid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function buildTranscript(items: ChatItem[]) {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const item of items) {
    if (item.kind === "user") out.push({ role: "user", content: item.text });
    else if (item.kind === "assistant" && item.text.trim()) out.push({ role: "assistant", content: item.text });
    else if (item.kind === "action") out.push({ role: "assistant", content: `[${item.status}] ${item.action.title}: ${item.action.preview.summary}` });
  }
  return out;
}

export interface UseHumphreyChatOpts {
  contextScreen?: string;
  contextRef?: string;
  contextBlock?: string;
  contextData?: Json;
  onClientEvent?: (name: string, payload: Json) => void;
}

export function useHumphreyChat(client: HumphreyClient, opts: UseHumphreyChatOpts = {}) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [busy, setBusy] = useState(false);
  const itemsRef = useRef<ChatItem[]>([]);
  const conversationId = useRef<string>(uid());
  const abortRef = useRef<AbortController | null>(null);

  const apply = useCallback((updater: (prev: ChatItem[]) => ChatItem[]) => { itemsRef.current = updater(itemsRef.current); setItems(itemsRef.current); }, []);
  const appendToAssistant = useCallback((id: string, text: string) => apply((prev) => prev.map((it) => (it.id === id && it.kind === "assistant" ? { ...it, text: it.text + text } : it))), [apply]);
  const finishAssistant = useCallback((id: string) => apply((prev) => prev.map((it) => (it.id === id && it.kind === "assistant" ? { ...it, streaming: false } : it))), [apply]);

  const runStream = useCallback(async (request: ChatRequest, assistantId: string, tap?: (e: StreamEvent) => void): Promise<boolean> => {
    setBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    let ok = true;
    try {
      await client.streamChat(request, (event) => {
        tap?.(event);
        if (event.type === "delta") appendToAssistant(assistantId, event.text);
        else if (event.type === "action") apply((prev) => [...prev, { id: uid(), kind: "action", action: event.action, status: "pending" }]);
        else if (event.type === "client") opts.onClientEvent?.(event.name, event.payload);
        else if (event.type === "error") { ok = false; appendToAssistant(assistantId, `\n\n⚠️ ${event.message}`); }
      }, controller.signal);
    } catch { ok = false; appendToAssistant(assistantId, "\n\n⚠️ Connection lost. Please try again."); }
    finally { finishAssistant(assistantId); setBusy(false); abortRef.current = null; }
    return ok;
  }, [client, appendToAssistant, apply, finishAssistant, opts]);

  const send = useCallback(async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) return;
    const assistantId = uid();
    apply((prev) => [...prev, { id: uid(), kind: "user", text: trimmed }, { id: assistantId, kind: "assistant", text: "", streaming: true }]);
    await runStream({ messages: buildTranscript(itemsRef.current), contextScreen: opts.contextScreen, contextRef: opts.contextRef, contextBlock: opts.contextBlock, conversationId: conversationId.current }, assistantId);
  }, [apply, busy, opts, runStream]);

  const respondToAction = useCallback(async (actionItemId: string, pendingActionId: string, approve: boolean) => {
    if (busy) return;
    const actionItem = itemsRef.current.find((it) => it.id === actionItemId);
    const actionToolName = actionItem?.kind === "action" ? actionItem.action.toolName : "";
    apply((prev) => prev.map((it) => (it.id === actionItemId && it.kind === "action" ? { ...it, status: approve ? "applying" : "cancelled" } : it)));
    const assistantId = uid();
    apply((prev) => [...prev, { id: assistantId, kind: "assistant", text: "", streaming: true }]);
    let appliedSeen = false;
    const ok = await runStream(
      { messages: buildTranscript(itemsRef.current), pendingActionId, approve, resume: approve, conversationId: conversationId.current, contextScreen: opts.contextScreen, contextRef: opts.contextRef, contextBlock: opts.contextBlock },
      assistantId,
      (event) => {
        if (event.type === "tool_result" && event.ok && event.toolName === actionToolName) {
          appliedSeen = true;
          apply((prev) => prev.map((it) => (it.id === actionItemId && it.kind === "action" ? { ...it, status: "applied" } : it)));
        }
      },
    );
    apply((prev) => prev.map((it) => {
      if (it.id !== actionItemId || it.kind !== "action") return it;
      if (!approve) return { ...it, status: "cancelled" };
      return { ...it, status: appliedSeen || ok ? "applied" : "error" };
    }));
  }, [apply, busy, opts, runStream]);

  const approve = useCallback((a: string, p: string) => respondToAction(a, p, true), [respondToAction]);
  const cancel = useCallback((a: string, p: string) => respondToAction(a, p, false), [respondToAction]);
  const reset = useCallback(() => { abortRef.current?.abort(); conversationId.current = uid(); apply(() => []); setBusy(false); }, [apply]);

  return { items, busy, send, approve, cancel, reset };
}
