import { describe, it, expect } from "vitest";
import { createNotesTools, createNotesDb } from "./notesTools.js";

describe("notes tools", () => {
  it("lists, previews a create, and executes it", async () => {
    const db = createNotesDb();
    const tools = createNotesTools(db);
    const auth = { userId: "u", role: "admin" };
    const create = tools.find((t) => t.name === "create_note")!;
    const preview = await create.preview!({ title: "Buy milk", body: "2L" }, auth);
    expect(preview.preview.kind).toBe("create");
    expect(db.list()).toHaveLength(0); // preview is side-effect free
    await create.execute!({ title: "Buy milk", body: "2L" }, auth);
    expect(db.list()).toHaveLength(1);
  });
});
