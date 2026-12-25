import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { APP_IMAGE, findForbidden, publicImageProblem, REPORTER, sha256 } from "../scripts/bundle-scan.mjs";

let root: string;

function put(rel: string, body: string | Buffer = "x") {
  const full = path.join(root, ...rel.split("/"));
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, body);
}

// The shape of a real staged bundle: standalone allowlist, static, icons, the app image and a compiled
// api/firmware route (which a basename rule used to reject).
function legitTree() {
  put("server.js", "require('next')");
  put("package.json", "{}");
  put("start.sh", "#!/bin/sh");
  put("PHONE.txt", "readme");
  put(".next/server/app/api/firmware/route.js", "export {}");
  put(".next/server/app/api/secrets/route.js", "export {}");
  put(".next/static/chunks/main.js", "x");
  put("node_modules/next/package.json", "{}");
  put("node_modules/some-pkg/prebuilt/addon.bin", "x");
  put("node_modules/some-pkg/test/fixture.pem", "x");
  put("public/icons/icon-192.png", "png");
  put(REPORTER, "export {}");
  put(APP_IMAGE, Buffer.from("esp32 image nvs.net80211 sta.pswd"));
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "bundle-scan-"));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("findForbidden", () => {
  it("passes a legitimate bundle, including the app image and the api/firmware route", () => {
    legitTree();
    expect(findForbidden(root)).toEqual([]);
  });

  it("refuses repo leftovers at the root and anything outside the allowlist", () => {
    legitTree();
    put("backups/cyd-flash.bin", "dump");
    put("dist/old.tar.gz", "x");
    put("firmware/src/main.cpp", "x");
    put("README.md", "x");
    expect(findForbidden(root).sort()).toEqual(["README.md", "backups", "dist", "firmware"]);
  });

  it("refuses credentials and state in any case, even inside node_modules", () => {
    legitTree();
    put(".next/server/.env.local", "K=v");
    put(".next/server/SECRETS.H", "x");
    put("node_modules/x/store.json", "{}");
    put(".next/server/Cert.PEM", "x");
    expect(findForbidden(root).sort()).toEqual([
      ".next/server/.env.local",
      ".next/server/Cert.PEM",
      ".next/server/SECRETS.H",
      "node_modules/x/store.json",
    ]);
  });

  it("allows only the exact app image as a binary, and only icons besides it in public/", () => {
    legitTree();
    put("public/firmware/firmware.bin", "x");
    put("public/firmware/version.json", "{}");
    put(".next/server/Backup.BIN", "x");
    expect(findForbidden(root).sort()).toEqual([
      ".next/server/Backup.BIN",
      "public/firmware/firmware.bin",
      "public/firmware/version.json",
    ]);
  });

  it("refuses an NVS Wi-Fi record hiding under another name, and build caches", () => {
    legitTree();
    put(".next/server/chunk.js", Buffer.from("....nvs.net80211....sta.pswd...."));
    put(".next/cache/fetch/abc", "x");
    expect(findForbidden(root).sort()).toEqual([".next/cache/", ".next/server/chunk.js (Wi-Fi credential record)"]);
  });

  it("refuses data/ and design-council/ nested anywhere outside node_modules", () => {
    legitTree();
    put(".next/server/data/store.txt", "x");
    put(".next/design-council/x.md", "x");
    expect(findForbidden(root).sort()).toEqual([".next/design-council/", ".next/server/data/"]);
  });

  it("refuses a symlink outside node_modules", () => {
    legitTree();
    try {
      symlinkSync(path.join(root, "server.js"), path.join(root, ".next", "link.js"));
    } catch {
      return; // Windows without symlink rights: nothing to check
    }
    expect(findForbidden(root)).toEqual([".next/link.js (symlink)"]);
  });
});

describe("publicImageProblem", () => {
  const IMAGE = "firmware.factory.bin";
  const problem = () => publicImageProblem(root, IMAGE);
  const manifest = (over: object = {}) =>
    put("version.json", JSON.stringify({ secretsHeader: false, images: { [IMAGE]: sha256(Buffer.from("clean")) }, ...over }));

  it("clears only an image recorded as built without secrets.h", () => {
    put(IMAGE, "clean");
    manifest();
    expect(problem()).toBeNull();
  });

  it("refuses an image built with secrets.h, whether or not the header is still there", () => {
    put(IMAGE, "clean");
    manifest({ secretsHeader: true });
    expect(problem()).toContain("secrets.h");
  });

  it("refuses when the record is missing, damaged, or from before builds were recorded", () => {
    put(IMAGE, "clean");
    expect(problem()).toContain("version.json");
    put("version.json", "{oops");
    expect(problem()).toContain("version.json");
    manifest({ secretsHeader: undefined });
    expect(problem()).toContain("does not say");
  });

  it("refuses an image swapped in after the record was written", () => {
    put(IMAGE, "another build");
    manifest();
    expect(problem()).toContain("not the image");
    manifest({ images: undefined });
    expect(problem()).toContain("not the image");
  });
});
