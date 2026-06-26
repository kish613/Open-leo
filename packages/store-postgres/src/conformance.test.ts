import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { runStoreConformance } from "@open-leo/store-conformance";
import { createPostgresStore, MIGRATION_SQL_PATH } from "./index.js";

const url = process.env.DATABASE_URL;
let pool: Pool | null = null;

async function makePgStore() {
  if (!pool) {
    pool = new Pool({ connectionString: url });
    await pool.query(readFileSync(MIGRATION_SQL_PATH, "utf8")); // idempotent (create … if not exists)
  }
  return createPostgresStore(pool);
}

// Skipped unless DATABASE_URL is set (no live Postgres in the offline suite).
runStoreConformance(makePgStore, { name: "store-postgres", skip: !url });
