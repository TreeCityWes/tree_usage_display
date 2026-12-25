import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addMissingRuntimes } from "../scripts/standalone-runtimes.mjs";

const DIR = "node_modules/next/dist/compiled/next-server";

describe("addMissingRuntimes", () => {
  let root: string;
  const put = (rel: string, body: string) => {
    const full = path.join(root, rel);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, body);
  };
  const run = () => addMissingRuntimes(path.join(root, "app"), path.join(root, "repo"));

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "standalone-runtimes-"));
    put(
      "app/.next/server/chunks/deep/a.js",
      'require("next/dist/compiled/next-server/app-route-turbo.runtime.prod.js");require("next/dist/compiled/next-server/app-page-turbo.runtime.prod.js")',
    );
    put(`app/${DIR}/app-page-turbo.runtime.prod.js`, "traced");
    put(`repo/${DIR}/app-page-turbo.runtime.prod.js`, "installed");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("copies the runtimes the chunks name and the trace missed, and leaves the rest alone", () => {
    put(`repo/${DIR}/app-route-turbo.runtime.prod.js`, "route");
    put(`repo/${DIR}/pages.runtime.prod.js`, "unused");
    expect(run()).toEqual(["app-route-turbo.runtime.prod.js"]);
    expect(readFileSync(path.join(root, "app", DIR, "app-route-turbo.runtime.prod.js"), "utf8")).toBe("route");
    expect(readFileSync(path.join(root, "app", DIR, "app-page-turbo.runtime.prod.js"), "utf8")).toBe("traced");
    expect(existsSync(path.join(root, "app", DIR, "pages.runtime.prod.js"))).toBe(false);
    expect(run()).toEqual([]);
  });

  it("fails the build when a named runtime is not installed", () => {
    expect(run).toThrow("app-route-turbo.runtime.prod.js");
  });
});
