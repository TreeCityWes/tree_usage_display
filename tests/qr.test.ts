import { describe, expect, it } from "vitest";
import { errorCorrection, gfMultiply, qrMatrix, qrPath } from "@/lib/qr";

/*
 * A reader written apart from the encoder, from the standard's tables: it takes
 * the mask from the format bits, walks the modules, undoes the interleaving,
 * checks every block's syndromes and returns the text.
 */
const TOTAL = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
/** Level M: [data codewords in a block, how many blocks], short blocks first. */
const GROUPS: [number, number][][] = [
  [[16, 1]], [[28, 1]], [[44, 1]], [[32, 2]], [[43, 2]], [[27, 4]], [[31, 4]], [[38, 2], [39, 2]], [[36, 3], [37, 2]], [[43, 4], [44, 1]],
];
const CENTRES = [[], [18], [22], [26], [30], [34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
/** Format strings for level M, masks 0 to 7, as printed in the standard. */
const FORMATS = [
  "101010000010010", "101000100100101", "101111001111100", "101101101001011",
  "100010111111001", "100000011001110", "100111110010111", "100101010100000",
];

function read(m: boolean[][]): { text: string; mask: number; version: number } {
  const n = m.length;
  const version = (n - 17) / 4;
  const bit = (x: number, y: number) => (m[y][x] ? "1" : "0");
  const cols = [0, 1, 2, 3, 4, 5, 7, 8];
  const first = cols.map((x) => bit(x, 8)).join("") + [7, 5, 4, 3, 2, 1, 0].map((y) => bit(8, y)).join("");
  const second = [1, 2, 3, 4, 5, 6, 7].map((i) => bit(8, n - i)).join("") + [8, 7, 6, 5, 4, 3, 2, 1].map((i) => bit(n - i, 8)).join("");
  expect(second).toBe(first);
  const mask = FORMATS.indexOf(first);
  expect(mask).toBeGreaterThanOrEqual(0);

  const reserved = (x: number, y: number) => {
    if (x === 6 || y === 6) return true;
    if ((x < 9 && y < 9) || (x < 9 && y >= n - 8) || (x >= n - 8 && y < 9)) return true;
    if (version >= 7 && ((x < 6 && y >= n - 11) || (y < 6 && x >= n - 11))) return true;
    const centres = version >= 7 ? CENTRES[version - 1] : [6, ...CENTRES[version - 1]];
    return centres.some((cy) =>
      centres.some((cx) => {
        const corner = (cx < 9 && cy < 9) || (cx < 9 && cy > n - 9) || (cx > n - 9 && cy < 9);
        return !corner && Math.abs(cx - x) <= 2 && Math.abs(cy - y) <= 2;
      }),
    );
  };
  const inverted = (i: number, j: number) =>
    [
      (i + j) % 2, i % 2, j % 3, (i + j) % 3, ((i >> 1) + Math.floor(j / 3)) % 2,
      ((i * j) % 2) + ((i * j) % 3), (((i * j) % 2) + ((i * j) % 3)) % 2, (((i + j) % 2) + ((i * j) % 3)) % 2,
    ][mask] === 0;

  let bits = "";
  let up = true;
  for (let col = n - 1; col > 0; col -= 2) {
    if (col === 6) col -= 1;
    for (let k = 0; k < n; k += 1) {
      const row = up ? n - 1 - k : k;
      for (const c of [col, col - 1]) if (!reserved(c, row)) bits += m[row][c] !== inverted(row, c) ? "1" : "0";
    }
    up = !up;
  }
  const all = (bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2));
  expect(all.length).toBe(TOTAL[version - 1]);

  const sizes = GROUPS[version - 1].flatMap(([size, count]) => Array<number>(count).fill(size));
  const dataTotal = sizes.reduce((a, b) => a + b, 0);
  const ecc = (all.length - dataTotal) / sizes.length;
  const blocks = sizes.map(() => [] as number[]);
  let at = 0;
  for (let i = 0; i < Math.max(...sizes); i += 1) sizes.forEach((size, b) => i < size && blocks[b].push(all[at++]));
  for (let i = 0; i < ecc; i += 1) blocks.forEach((b) => b.push(all[at++]));
  let root = 1;
  for (let i = 0; i < ecc; i += 1) {
    for (const block of blocks) expect(block.reduce((acc, c) => gfMultiply(acc, root) ^ c, 0)).toBe(0);
    root = gfMultiply(root, 2);
  }
  const data = blocks.flatMap((b, i) => b.slice(0, sizes[i])).map((b) => b.toString(2).padStart(8, "0")).join("");
  expect(data.slice(0, 4)).toBe("0100");
  const head = version < 10 ? 12 : 20;
  const length = parseInt(data.slice(4, head), 2);
  const bytes = Array.from({ length }, (_, i) => parseInt(data.slice(head + i * 8, head + i * 8 + 8), 2));
  return { text: new TextDecoder().decode(new Uint8Array(bytes)), mask, version };
}

describe("qr", () => {
  it("computes the published error correction for the HELLO WORLD example", () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(errorCorrection(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it("makes codes that read back as the address", () => {
    for (const url of [
      "http://192.168.1.80:43127/display",
      "http://10.0.0.5:3000/display",
      "https://monitor.tail1234.ts.net/display",
      "http://[fd7a:115c:a1e0::1]:43127/display",
      "a",
      "grüße/ディスプレイ",
    ]) {
      expect(read(qrMatrix(url)!).text).toBe(url);
    }
  });

  it("reads back at every size, at the edges of each version", () => {
    const limits = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
    const seen = new Set<number>();
    limits.forEach((limit, i) => {
      for (const length of [limit, i ? limits[i - 1] + 1 : 1]) {
        const text = Array.from({ length }, (_, k) => String.fromCharCode(33 + ((k * 7 + length) % 90))).join("");
        const result = read(qrMatrix(text)!);
        expect(result.text).toBe(text);
        expect(result.version).toBe(i + 1);
        seen.add(result.mask);
      }
    });
    expect(seen.size).toBeGreaterThan(3);
  });

  it("refuses text that does not fit", () => {
    expect(qrMatrix("x".repeat(214))).toBeNull();
  });

  it("carries the version number in both places from version 7 on", () => {
    const m = qrMatrix("x".repeat(120))!;
    const n = m.length;
    // Version 7: 000111110010010100, most significant bit first.
    const top = Array.from({ length: 18 }, (_, i) => (m[Math.floor(i / 3)][n - 11 + (i % 3)] ? "1" : "0")).reverse().join("");
    const side = Array.from({ length: 18 }, (_, i) => (m[n - 11 + (i % 3)][Math.floor(i / 3)] ? "1" : "0")).reverse().join("");
    expect(top).toBe("000111110010010100");
    expect(side).toBe(top);
  });

  it("draws exactly the dark modules", () => {
    expect(qrPath([[true, true, false], [false, false, true]])).toBe("M0 0h2v1h-2zM2 1h1v1h-1z");
  });
});
