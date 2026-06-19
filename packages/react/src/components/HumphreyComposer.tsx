import { useState } from "react";

export function HumphreyComposer({ busy, onSend, placeholder }: { busy: boolean; onSend: (text: string) => void; placeholder?: string }) {
  const [text, setText] = useState("");
  const submit = () => { if (!busy && text.trim()) { onSend(text); setText(""); } };
  return (
    <div className="humphrey-composer">
      <textarea className="humphrey-input" value={text} placeholder={placeholder ?? "Ask Humphrey…"} disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } }} />
      <button type="button" className="humphrey-btn humphrey-primary" disabled={busy} onClick={submit}>Send</button>
    </div>
  );
}
