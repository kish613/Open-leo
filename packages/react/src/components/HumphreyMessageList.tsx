import type { ChatItem } from "../useHumphreyChat.js";
import { HumphreyActionCard, type ActionIcons } from "./HumphreyActionCard.js";

export function HumphreyMessageList({ items, onApprove, onCancel, icons }: {
  items: ChatItem[]; onApprove: (itemId: string, pendingActionId: string) => void; onCancel: (itemId: string, pendingActionId: string) => void; icons?: ActionIcons;
}) {
  return (
    <div className="humphrey-messages">
      {items.map((item) => {
        if (item.kind === "user") return <div key={item.id} className="humphrey-msg humphrey-msg-user">{item.text}</div>;
        if (item.kind === "assistant") return <div key={item.id} className={`humphrey-msg humphrey-msg-assistant${item.streaming ? " humphrey-streaming" : ""}`}>{item.text}</div>;
        return <HumphreyActionCard key={item.id} action={item.action} status={item.status} icons={icons}
          onApprove={() => onApprove(item.id, item.action.pendingActionId)} onCancel={() => onCancel(item.id, item.action.pendingActionId)} />;
      })}
    </div>
  );
}
