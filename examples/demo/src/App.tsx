import { useMemo } from "react";
import { createHumphreyClient, useHumphreyChat, HumphreyPanel } from "@open-leo/react";
import "@open-leo/react/styles.css";

export function App() {
  const client = useMemo(() => createHumphreyClient({ endpoint: "/api/humphrey", headers: { "x-user-role": "admin" } }), []);
  const chat = useHumphreyChat(client, { contextScreen: "Notes" });
  return (
    <div style={{ height: "100vh", maxWidth: 480, margin: "0 auto", border: "1px solid #e5e7eb" }}>
      <HumphreyPanel items={chat.items} busy={chat.busy} onSend={chat.send} onApprove={chat.approve} onCancel={chat.cancel} onReset={chat.reset} />
    </div>
  );
}
