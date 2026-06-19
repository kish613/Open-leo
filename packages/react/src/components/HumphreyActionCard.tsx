import type { ActionPreview, PendingAction } from "@open-leo/core";
import type { ActionStatus } from "../useHumphreyChat.js";

export interface ActionIcons { approve?: React.ReactNode; cancel?: React.ReactNode; applying?: React.ReactNode; applied?: React.ReactNode; warn?: React.ReactNode; }
const DEFAULTS: Required<ActionIcons> = { approve: "✓", cancel: "✕", applying: "…", applied: "✓", warn: "⚠️" };

function valueToString(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value || "—";
  if (Array.isArray(value)) return value.length ? value.join(", ") : "—";
  return String(value);
}
function humanKey(key: string): string { return key.replace(/_/g, " "); }

function DiffBody({ preview }: { preview: ActionPreview }) {
  const { kind, before, after, changedFields } = preview;
  if (kind === "action") return null;
  if (kind === "update") {
    const fields = changedFields && changedFields.length > 0 ? changedFields : Object.keys(after ?? {});
    if (fields.length === 0) return <div className="humphrey-diff-empty">No changes.</div>;
    return (<div className="humphrey-diff">{fields.map((f) => (
      <div className="humphrey-diff-row" key={f}>
        <span className="humphrey-diff-key">{humanKey(f)}</span>
        <span className="humphrey-diff-old">{valueToString(before?.[f])}</span>
        <span className="humphrey-diff-arrow">→</span>
        <span className="humphrey-diff-new">{valueToString(after?.[f])}</span>
      </div>))}</div>);
  }
  const data = kind === "create" ? after : before;
  const entries = Object.entries(data ?? {});
  if (entries.length === 0) return null;
  return (<div className="humphrey-diff">{entries.map(([k, v]) => (
    <div className="humphrey-kv" key={k}><span className="humphrey-diff-key">{humanKey(k)}</span><span className="humphrey-kv-val">{valueToString(v)}</span></div>))}</div>);
}

export function HumphreyActionCard({ action, status, onApprove, onCancel, icons }: {
  action: PendingAction; status: ActionStatus; onApprove: () => void; onCancel: () => void; icons?: ActionIcons;
}) {
  const ic = { ...DEFAULTS, ...icons };
  const { title, preview } = action;
  return (
    <div className={`humphrey-action-card humphrey-action-${status}`} role="group" aria-label={title}>
      <div className="humphrey-action-head"><span className="humphrey-action-kind">{preview.kind}</span><span className="humphrey-action-title">{title}</span></div>
      <div className="humphrey-action-summary">{preview.summary}</div>
      <DiffBody preview={preview} />
      {preview.samplePreview && (<div className="humphrey-sample"><div className="humphrey-sample-label">Example</div><div className="humphrey-sample-bubble">{preview.samplePreview}</div></div>)}
      {preview.sideEffect && (<div className="humphrey-action-sideeffect">{ic.warn}<span>{preview.sideEffect}</span></div>)}
      {status === "pending" && (<div className="humphrey-action-buttons">
        <button type="button" className="humphrey-btn humphrey-primary" onClick={onApprove}>{ic.approve} Approve</button>
        <button type="button" className="humphrey-btn" onClick={onCancel}>{ic.cancel} Cancel</button></div>)}
      {status === "applying" && (<div className="humphrey-action-state">{ic.applying} Applying…</div>)}
      {status === "applied" && (<div className="humphrey-action-state humphrey-state-ok">{ic.applied} Applied</div>)}
      {status === "cancelled" && <div className="humphrey-action-state humphrey-state-muted">Cancelled</div>}
      {status === "error" && (<div className="humphrey-action-state humphrey-state-bad">{ic.warn} Couldn't apply</div>)}
    </div>
  );
}
