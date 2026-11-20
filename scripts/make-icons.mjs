#!/usr/bin/env node
// Renders the home-screen icons in public/icons/ from one SVG (a ring gauge in
// the display's phosphor palette). Run after changing the design:
//   node scripts/make-icons.mjs
import { writeFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { repoRoot } from "./pio-util.mjs";

const out = path.join(repoRoot, "public", "icons");

/** `scale` shrinks the artwork for the maskable icon's safe zone (inner 80%). */
function iconSvg(scale) {
  const ticks = Array.from({ length: 40 }, (_, i) => {
    const a = (i / 40) * 2 * Math.PI - Math.PI / 2;
    const lit = i < 27; // about 68%
    return `<line x1="${256 + 196 * Math.cos(a)}" y1="${256 + 196 * Math.sin(a)}" x2="${256 + 222 * Math.cos(a)}" y2="${256 + 222 * Math.sin(a)}" stroke="${lit ? "#36ff9a" : "#12344c"}" stroke-width="${i % 5 === 0 ? 9 : 5}" stroke-linecap="round"/>`;
  }).join("");
  const r = 160;
  const c = 2 * Math.PI * r;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="#040a12"/>
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    ${ticks}
    <circle cx="256" cy="256" r="${r}" fill="none" stroke="#0a1a28" stroke-width="34"/>
    <circle cx="256" cy="256" r="${r}" fill="none" stroke="#36ff9a" stroke-width="34" stroke-linecap="round"
      stroke-dasharray="${c * 0.68} ${c}" transform="rotate(-90 256 256)"/>
    <rect x="196" y="230" width="120" height="16" rx="4" fill="#40b4ff"/>
    <rect x="196" y="266" width="84" height="16" rx="4" fill="#36ff9a"/>
  </g>
</svg>`;
}

const icons = [
  { file: "icon-192.png", size: 192, scale: 1 },
  { file: "icon-512.png", size: 512, scale: 1 },
  { file: "icon-maskable-512.png", size: 512, scale: 0.78 },
  { file: "apple-touch-icon.png", size: 180, scale: 0.9 },
];
writeFileSync(path.join(out, "icon.svg"), iconSvg(1));
for (const icon of icons) {
  await sharp(Buffer.from(iconSvg(icon.scale))).resize(icon.size, icon.size).png().toFile(path.join(out, icon.file));
  console.log(`public/icons/${icon.file}`);
}
