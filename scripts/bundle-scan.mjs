// The phone bundle's last gate (scripts/phone-bundle.mjs): refuse to ship local state, credentials, flash dumps
// or repo sources. Kept apart from the build so tests/bundle-scan.test.ts can run it on a fake tree.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

// What `node server.js` needs from .next/standalone. Anything else the tracer put there stays behind.
export const STANDALONE_KEEP = ["server.js", "package.json", ".next", "node_modules"];
// The web updater's app image: the one binary that may ship (phone-bundle.mjs leaves it out when secrets.h exists).
export const APP_IMAGE = "public/firmware/usage-monitor-app.bin";
// The reporter other computers download; the same file as scripts/reporter.mjs.
export const REPORTER = "public/reporter.mjs";

const ROOT_KEEP = new Set([...STANDALONE_KEEP, "public", "start.sh", "PHONE.txt"]);
const BAD_DIR = /^(data|backups|dist|\.git|design-council|flasher)$/i;
const BAD_FILE = /^(\.env.*|secrets\.(h|json)|auth\.json|store\.json)$/i;
const KEY_FILE = /\.(pem|key|p12|pfx|jks)$/i;
// Markers of an ESP32 NVS Wi-Fi record (what caught the original leak). The app image carries these names in the
// Wi-Fi driver itself, so it is exempt; its guard is the secrets.h check in phone-bundle.mjs.
const NVS_MARKERS = ["nvs.net80211", "sta.pswd"];

/**
 * Everything under `dir` that must not ship, as bundle-relative paths. Paths are matched from the bundle root
 * (Next's compiled routes include api/firmware/, which is fine); names are matched without case.
 */
export function findForbidden(dir, rel = "") {
  const hits = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const relPath = rel ? `${rel}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    const inModules = relPath.startsWith("node_modules/") || relPath.includes("/node_modules/");
    if (!rel && !ROOT_KEEP.has(entry.name)) {
      hits.push(relPath);
      continue;
    }
    if (entry.isSymbolicLink()) {
      if (!inModules) hits.push(`${relPath} (symlink)`);
      continue;
    }
    if (entry.isDirectory()) {
      if (!inModules && BAD_DIR.test(entry.name)) hits.push(`${relPath}/`);
      else if (/^\.next\/(cache|standalone)$/i.test(relPath)) hits.push(`${relPath}/`);
      else hits.push(...findForbidden(full, relPath));
      continue;
    }
    if (BAD_FILE.test(entry.name)) {
      hits.push(relPath);
      continue;
    }
    if (inModules || relPath === APP_IMAGE || relPath === REPORTER) continue;
    const lower = relPath.toLowerCase();
    if (KEY_FILE.test(entry.name)) hits.push(relPath);
    else if (lower.startsWith("public/") && !lower.startsWith("public/icons/")) hits.push(relPath);
    else if (/\.bin$/i.test(entry.name)) hits.push(relPath);
    else if (NVS_MARKERS.some((m) => readFileSync(full).includes(m))) hits.push(`${relPath} (Wi-Fi credential record)`);
  }
  return hits;
}
