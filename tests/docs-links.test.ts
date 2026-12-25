import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GLOSSARY } from "@/lib/glossary";
import { GUIDE_PROVIDERS } from "@/components/guide/providers";

/** Every link between the docs, and every link into the guide and the settings page, must lead somewhere. */

const ROOT = path.resolve(__dirname, "..");
const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8");
const DOCS = ["README.md", "firmware/README.md", ...readdirSync(path.join(ROOT, "docs")).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];

const withoutCode = (text: string) => text.replace(/^```[\s\S]*?^```/gm, "");

/** GitHub's heading anchors. */
function anchors(file: string): Set<string> {
  const seen = new Map<string, number>();
  return new Set(
    [...withoutCode(read(file)).matchAll(/^#{1,6}\s+(.+)$/gm)].map(([, heading]) => {
      const slug = heading
        .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
        .trim()
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s_-]/gu, "")
        .replace(/\s/g, "-");
      const n = seen.get(slug) ?? 0;
      seen.set(slug, n + 1);
      return n ? `${slug}-${n}` : slug;
    }),
  );
}

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
  );
}

describe("links in the docs", () => {
  it.each(DOCS)("%s", (file) => {
    const broken = [...withoutCode(read(file)).matchAll(/\]\(([^)\s]+)\)/g)]
      .map(([, href]) => href)
      .filter((href) => !/^[a-z]+:/.test(href))
      .filter((href) => {
        const [target, anchor] = href.split("#");
        const to = target ? path.posix.join(path.posix.dirname(file), target) : file;
        return !existsSync(path.join(ROOT, to)) || (anchor !== undefined && !anchors(to).has(anchor));
      });
    expect(broken).toEqual([]);
  });

  it("the overview names every page", () => {
    const index = read("docs/README.md");
    for (const file of DOCS.filter((f) => f.startsWith("docs/") && f !== "docs/README.md")) expect(index).toContain(`(${path.basename(file)})`);
  });

  it("only name npm scripts that exist", () => {
    const { scripts } = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    const named = DOCS.flatMap((file) => [...read(file).matchAll(/npm run ([\w:]+)/g)].map(([, name]) => name));
    expect([...new Set(named)].filter((name) => !scripts[name])).toEqual([]);
  });
});

describe("links into the app", () => {
  const code = sources("src").map((file) => ({ file, text: read(file) }));
  const guide = code.filter(({ file }) => file.startsWith("src/components/guide/")).map(({ text }) => text).join("\n");
  const ids = new Set([
    ...[...guide.matchAll(/\bid(?:=|: )"([\w-]+)"/g)].map(([, id]) => id),
    ...Object.keys(GLOSSARY).map((key) => `word-${key}`),
    ...Object.keys(GUIDE_PROVIDERS).map((source) => `from-${source}`),
  ]);
  const sections = new Set([...read("src/app/config/page.tsx").matchAll(/\bkey: "(\w+)"/g)].map(([, key]) => key));

  it("the guide's own contents and the glossary point at real parts", () => {
    const listed = [...read("src/components/guide/guide.tsx").matchAll(/\{ id: "([\w-]+)"/g)].map(([, id]) => id);
    const drawn = new Set([...guide.matchAll(/\bid="([\w-]+)"/g)].map(([, id]) => id));
    expect(listed.length).toBeGreaterThan(9);
    expect(listed.filter((id) => !drawn.has(id))).toEqual([]);
    for (const entry of Object.values(GLOSSARY)) if ("section" in entry) expect(drawn).toContain(entry.section);
  });

  it("every /guide# and /config# address exists", () => {
    const all = [...code, ...DOCS.map((file) => ({ file, text: read(file) }))];
    const missing = all.flatMap(({ file, text }) =>
      [...text.matchAll(/\/(guide|config)#([\w-]+)/g)].filter(([, page, id]) => !(page === "guide" ? ids : sections).has(id)).map(([link]) => `${file}: ${link}`),
    );
    expect(sections.size).toBeGreaterThan(3);
    expect(missing).toEqual([]);
  });
});
