import { runStoreConformance } from "@open-leo/store-conformance";
import { createMemoryStore } from "./index.js";

runStoreConformance(() => createMemoryStore(), { name: "memory" });
