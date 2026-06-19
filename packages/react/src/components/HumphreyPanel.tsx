import { HumphreyMessageList } from "./HumphreyMessageList.js";
import { HumphreyComposer } from "./HumphreyComposer.js";
import type { ActionIcons } from "./HumphreyActionCard.js";
import type { ChatItem } from "../useHumphreyChat.js";

export function HumphreyPanel({ title = "Humphrey", items, busy, onSend, onApprove, onCancel, onReset, icons }: {
  title?: string; items: ChatItem[]; busy: boolean;
  onSend: (t: string) => void; onApprove: (i: string, p: string) => void; onCancel: (i: string, p: string) => void; onReset?: () => void; icons?: ActionIcons;
}) {
  return (
    <div className="humphrey-panel">
      <div className="humphrey-header"><span className="humphrey-title">{title}</span>{onReset && <button type="button" className="humphrey-btn humphrey-ghost" onClick={onReset}>New chat</button>}</div>
      <HumphreyMessageList items={items} onApprove={onApprove} onCancel={onCancel} icons={icons} />
      <HumphreyComposer busy={busy} onSend={onSend} />
    </div>
  );
}
