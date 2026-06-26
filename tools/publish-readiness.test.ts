import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const packagesDir = fileURLToPath(new URL("../packages", import.meta.url));
const dirs = readdirSync(packagesDir).filter((d) => existsSync(join(packagesDir, d, "package.json")));

function readPkg(dir: string) {
  return JSON.parse(readFileSync(join(packagesDir, dir, "package.json"), "utf8"));
}

describe("publish readiness", () => {
  for (const dir of dirs) {
    const p = readPkg(dir);
    if (p.private) continue;
    describe(p.name, () => {
      it("is scoped under @open-leo and versioned", () => {
        expect(p.name.startsWith("@open-leo/")).toBe(true);
        expect(typeof p.version).toBe("string");
      });
      it("publishes publicly with provenance", () => {
        expect(p.publishConfig?.access).toBe("public");
        expect(p.publishConfig?.provenance).toBe(true);
      });
      it("declares repository pointing at the monorepo subdir", () => {
        expect(String(p.repository?.url)).toContain("github.com/kish613/Open-leo");
        expect(p.repository?.directory).toBe(`packages/${dir}`);
      });
      it("ships license + attribution in the tarball", () => {
        expect(p.license).toBe("Apache-2.0");
        expect(p.files).toContain("LICENSE");
        expect(p.files).toContain("NOTICE");
      });
    });
  }
});

describe("examples/demo", () => {
  it("is private (never published)", () => {
    const demo = JSON.parse(
      readFileSync(fileURLToPath(new URL("../examples/demo/package.json", import.meta.url)), "utf8"),
    );
    expect(demo.private).toBe(true);
  });
});
