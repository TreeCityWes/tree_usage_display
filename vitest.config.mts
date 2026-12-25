import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // A test that forgets its own folder must not write to this checkout's data/.
    env: { STORE_DIR: mkdtempSync(path.join(tmpdir(), "usage-monitor-tests-")) },
  },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
});
