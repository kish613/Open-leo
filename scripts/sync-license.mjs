import { copyFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const packagesDir = join(repoRoot, "packages");

for (const name of readdirSync(packagesDir)) {
  const dir = join(packagesDir, name);
  if (!existsSync(join(dir, "package.json"))) continue;
  for (const file of ["LICENSE", "NOTICE"]) {
    copyFileSync(join(repoRoot, file), join(dir, file));
  }
}
console.log("Synced LICENSE + NOTICE into packages/*");
