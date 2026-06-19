import express from "express";
import { createOpenAI } from "@ai-sdk/openai";
import { createToolRegistry, defaultRolePolicy, buildSystemPrompt, createInMemoryRateLimit } from "@open-leo/core";
import { createMemoryStore } from "@open-leo/store-memory";
import { createAiSdkTransport } from "@open-leo/transport-ai-sdk";
import { createChatHandler, createExpressRoute } from "@open-leo/server";
import { createNotesDb, createNotesTools } from "./notesTools.js";

const db = createNotesDb();
const policy = defaultRolePolicy({ readRoles: ["admin", "viewer"], mutateRoles: ["admin"], stepBudget: { admin: 8, viewer: 6 } });
const registry = createToolRegistry(createNotesTools(db), policy);
const provider = createOpenAI({ apiKey: process.env["OPENAI_API_KEY"] });
const transport = createAiSdkTransport({ model: provider.chat(process.env["HUMPHREY_MODEL"] ?? "gpt-4o-mini") });

const handler = createChatHandler({
  store: createMemoryStore(), registry, policy, transport,
  buildSystemPrompt: (_req, auth) => buildSystemPrompt({
    assistantName: "Humphrey", productDescription: "the built-in assistant for a notes app",
    capabilities: ["listing and reading notes", "creating, updating, and deleting notes (with your approval)"],
    role: auth.role, displayName: auth.displayName, now: new Date().toISOString(),
  }),
});

// DEV-ONLY stub auth: trust an x-user-role header. Replace with real auth in production.
const authenticate = async (req: express.Request) => ({ userId: (req.header("x-user-id") ?? "demo-user"), role: req.header("x-user-role") ?? "admin", displayName: "Demo User" });

const app = express();
app.use(express.json());
app.post("/api/humphrey", createExpressRoute({ handler, authenticate, rateLimit: createInMemoryRateLimit({ perMinute: 30 }) }));
app.listen(3001, () => console.log("Humphrey demo API on http://localhost:3001"));
