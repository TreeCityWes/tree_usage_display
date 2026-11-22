// Writes firmware/include/segments.h from src/lib/segments.ts.
// Usage: npm run gen:segments   (Node 22.6+ strips the types natively)
import { writeFileSync } from "node:fs";
import type * as Segments from "../src/lib/segments";

const source = new URL("../src/lib/segments.ts", import.meta.url);
const target = new URL("../firmware/include/segments.h", import.meta.url);

const { renderSegmentsHeader } = (await import(source.href)) as typeof Segments;
writeFileSync(target, renderSegmentsHeader());
console.log(`wrote ${target.pathname}`);
