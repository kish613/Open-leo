import { createClient } from "@libsql/client";
import { runStoreConformance } from "@open-leo/store-conformance";
import { createSqliteStore, migrate } from "./index.js";

runStoreConformance(async () => {
  const client = createClient({ url: ":memory:" });
  await migrate(client);
  return createSqliteStore(client);
}, { name: "store-sqlite" });
