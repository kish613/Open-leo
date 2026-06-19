import {
  runConversation, buildResumeMessages, isPendingExpired, ToolError,
  type ChatRequest, type HumphreyMessage, type LeoAuth, type StreamEvent,
  type RolePolicy, type ToolRegistry, type LeoStore, type ModelTransport,
} from "@open-leo/core";

const MAX_HISTORY = 30;

function cleanMessages(input: unknown): HumphreyMessage[] {
  if (!Array.isArray(input)) return [];
  const out: HumphreyMessage[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const role = (item as { role?: unknown }).role;
    const content = (item as { content?: unknown }).content;
    if ((role === "user" || role === "assistant") && typeof content === "string" && content.trim()) {
      out.push({ role, content: content.slice(0, 8000) });
    }
  }
  return out.slice(-MAX_HISTORY);
}

export interface ChatHandlerDeps {
  store: LeoStore;
  registry: ToolRegistry;
  policy: RolePolicy;
  transport: ModelTransport;
  buildSystemPrompt: (req: ChatRequest, auth: LeoAuth) => string;
  logHistory?: boolean;
}

export function createChatHandler(deps: ChatHandlerDeps) {
  async function handle(req: ChatRequest, auth: LeoAuth, emit: (e: StreamEvent) => void, signal: AbortSignal): Promise<void> {
    let assistantText = "";
    const wrapEmit = (e: StreamEvent) => { if (e.type === "delta") assistantText += e.text; emit(e); };

    if (req.pendingActionId) { await handleApproval(req, auth, wrapEmit, signal); return; }

    const messages = cleanMessages(req.messages);
    await runConversation({
      systemPrompt: deps.buildSystemPrompt(req, auth), messages, auth,
      registry: deps.registry, policy: deps.policy, transport: deps.transport, store: deps.store,
      conversationId: req.conversationId ?? null, emit: wrapEmit, signal,
    });
    if (deps.logHistory && req.conversationId) void persistHistory(req, auth, messages, assistantText);
  }

  async function handleApproval(req: ChatRequest, auth: LeoAuth, emit: (e: StreamEvent) => void, signal: AbortSignal): Promise<void> {
    const id = req.pendingActionId!;
    const pending = await deps.store.getPendingAction(id);
    if (!pending || pending.user_id !== auth.userId) { emit({ type: "error", message: "I couldn't find that action — it may have expired." }); emit({ type: "done" }); return; }
    if (req.approve === false) { await deps.store.cancelPendingAction(id); emit({ type: "delta", text: "Okay — cancelled. Nothing was changed." }); emit({ type: "done" }); return; }
    if (pending.status !== "pending") { emit({ type: "delta", text: "That action was already handled." }); emit({ type: "done" }); return; }
    if (isPendingExpired(pending)) { emit({ type: "error", message: "That request expired — please ask me again." }); emit({ type: "done" }); return; }
    // Defense-in-depth: re-check the approver's current role in case it was downgraded
    // after the mutation was staged but before this approval arrives.
    if (!deps.registry.isToolAllowedForRole(pending.tool_name, auth.role)) {
      emit({ type: "error", message: "You no longer have permission to apply that change." });
      emit({ type: "done" });
      return;
    }
    // The claim happens BEFORE executeMutation so a duplicate or slow approval cannot
    // double-execute. The consequence: if execution fails, the pending row is consumed
    // and the user must re-issue the request.
    if (!(await deps.store.claimPendingAction(id))) { emit({ type: "delta", text: "That action was already handled." }); emit({ type: "done" }); return; }

    try {
      const result = await deps.registry.executeMutation(pending.tool_name, pending.args_json, auth);
      await deps.store.recordPendingResult(id, result);
      await deps.store.writeAudit({ pendingActionId: id, userId: auth.userId, toolName: pending.tool_name, args: pending.args_json, result });
      emit({ type: "tool_result", toolName: pending.tool_name, ok: true });
      const summary = pending.preview_json?.summary || "Change applied.";
      emit({ type: "delta", text: `✓ Done — ${summary}` });

      const transcript = cleanMessages(req.messages);
      if (req.resume === true && transcript.length > 0) await resumeAfterApproval(req, auth, emit, signal, transcript, pending.tool_name, summary, result);
      emit({ type: "done" });
    } catch (err) {
      const message = err instanceof ToolError ? err.message : "I couldn't apply that change.";
      emit({ type: "error", message }); emit({ type: "done" });
    }
  }

  async function resumeAfterApproval(req: ChatRequest, auth: LeoAuth, emit: (e: StreamEvent) => void, signal: AbortSignal, transcript: HumphreyMessage[], toolName: string, summary: string, result: Record<string, unknown>): Promise<void> {
    const resumeEmit = (e: StreamEvent) => { if (e.type === "done") return; emit(e); };
    try {
      emit({ type: "delta", text: "\n\n" });
      const messages = buildResumeMessages({ transcript, toolName, summary, result });
      await runConversation({
        systemPrompt: deps.buildSystemPrompt(req, auth), messages, auth,
        registry: deps.registry, policy: deps.policy, transport: deps.transport, store: deps.store,
        conversationId: req.conversationId ?? null, emit: resumeEmit, signal, maxStepsOverride: 4,
      });
    } catch {
      emit({ type: "delta", text: "\n(I couldn't continue automatically — ask me to carry on if there was more to do.)" });
    }
  }

  async function persistHistory(req: ChatRequest, auth: LeoAuth, messages: HumphreyMessage[], assistantText: string): Promise<void> {
    if (!req.conversationId) return;
    try {
      await deps.store.ensureConversation(req.conversationId, auth.userId, req.contextScreen ?? "");
      const lastUser = [...messages].reverse().find((m) => m.role === "user");
      if (lastUser) await deps.store.logMessage(req.conversationId, "user", lastUser.content);
      if (assistantText.trim()) await deps.store.logMessage(req.conversationId, "assistant", assistantText.trim());
    } catch { /* best-effort */ }
  }

  return { handle };
}
