import { ToolError, type LeoToolDef } from "@open-leo/core";

export interface Note { id: string; title: string; body: string; }
export interface NotesDb { list(): Note[]; get(id: string): Note | undefined; create(n: Omit<Note, "id">): Note; update(id: string, patch: Partial<Note>): Note; remove(id: string): void; }

export function createNotesDb(): NotesDb {
  const notes = new Map<string, Note>();
  let n = 0;
  return {
    list: () => [...notes.values()],
    get: (id) => notes.get(id),
    create: (note) => { const id = `note-${++n}`; const row = { id, ...note }; notes.set(id, row); return row; },
    update: (id, patch) => { const row = notes.get(id); if (!row) throw new ToolError(`No note "${id}".`); const next = { ...row, ...patch }; notes.set(id, next); return next; },
    remove: (id) => { if (!notes.delete(id)) throw new ToolError(`No note "${id}".`); },
  };
}

function reqStr(args: Record<string, unknown>, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || !v.trim()) throw new ToolError(`"${key}" is required.`);
  return v.trim();
}

export function createNotesTools(db: NotesDb): LeoToolDef[] {
  return [
    { name: "list_notes", description: "List all notes.", kind: "read", parameters: { type: "object", properties: {} }, run: async () => ({ notes: db.list() }) },
    { name: "get_note", description: "Get one note by id.", kind: "read", parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      run: async (a) => ({ note: db.get(reqStr(a, "id")) ?? null }) },
    { name: "create_note", description: "Create a note.", kind: "mutate",
      parameters: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title"] },
      preview: async (a) => ({ title: "Create note", preview: { kind: "create", summary: `Create "${reqStr(a, "title")}"`, after: { title: reqStr(a, "title"), body: (a["body"] as string) ?? "" } } }),
      execute: async (a) => ({ note: db.create({ title: reqStr(a, "title"), body: (a["body"] as string) ?? "" }) }) },
    { name: "update_note", description: "Update a note.", kind: "mutate",
      parameters: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, body: { type: "string" } }, required: ["id"] },
      preview: async (a) => { const id = reqStr(a, "id"); const before = db.get(id); if (!before) throw new ToolError(`No note "${id}".`);
        const after = { ...before, ...(a["title"] ? { title: a["title"] as string } : {}), ...(a["body"] ? { body: a["body"] as string } : {}) };
        const beforeJson = { ...before } as Record<string, unknown>;
        const afterJson = after as Record<string, unknown>;
        return { title: "Update note", preview: { kind: "update" as const, summary: `Update "${before.title}"`, before: beforeJson, after: afterJson, changedFields: Object.keys(after).filter((k) => afterJson[k] !== beforeJson[k]) } }; },
      execute: async (a) => ({ note: db.update(reqStr(a, "id"), { ...(a["title"] ? { title: a["title"] as string } : {}), ...(a["body"] ? { body: a["body"] as string } : {}) }) }) },
    { name: "delete_note", description: "Delete a note.", kind: "mutate", parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      preview: async (a) => { const id = reqStr(a, "id"); const before = db.get(id); if (!before) throw new ToolError(`No note "${id}".`);
        return { title: "Delete note", preview: { kind: "delete" as const, summary: `Delete "${before.title}"`, before: { ...before } as Record<string, unknown> } }; },
      execute: async (a) => { db.remove(reqStr(a, "id")); return { deleted: true }; } },
  ];
}
