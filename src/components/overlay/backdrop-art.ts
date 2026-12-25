/**
 * Stand-ins for a stream's picture, drawn rather than shipped: a bright one, a
 * dark one, and a busy one with hard edges, small text and every hue. One
 * self-contained function, so a script can draw the same picture elsewhere.
 */

export const BACKDROPS = ["busy", "bright", "dark"] as const;
export type Backdrop = (typeof BACKDROPS)[number];

export function drawBackdrop(c: CanvasRenderingContext2D, kind: Backdrop, w: number, h: number): void {
  // Seeded, so the picture is the same every time.
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const fill = (color: string | CanvasGradient, x: number, y: number, rw: number, rh: number) => {
    c.fillStyle = color;
    c.fillRect(x, y, rw, rh);
  };
  const fade = (stops: string[]) => {
    const g = c.createLinearGradient(0, 0, 0, h);
    stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
    return g;
  };
  const ridge = (color: string, base: number, rough: number) => {
    c.beginPath();
    c.moveTo(0, h);
    let y = base;
    for (let x = 0; x <= w; x += w / 60) {
      y += (rnd() - 0.5) * rough;
      c.lineTo(x, y);
    }
    c.lineTo(w, h);
    c.fillStyle = color;
    c.fill();
  };

  if (kind === "bright") {
    fill(fade(["#cfe6f7", "#f4f9fc", "#ffffff"]), 0, 0, w, h);
    ridge("#dfe9ef", h * 0.5, h * 0.05);
    ridge("#eef3f5", h * 0.64, h * 0.04);
    ridge("#ffffff", h * 0.78, h * 0.02);
    return;
  }
  if (kind === "dark") {
    fill(fade(["#05060a", "#0b0d14", "#020203"]), 0, 0, w, h);
    for (let i = 0; i < 90; i += 1) fill(`rgb(${120 + rnd() * 90} ${110 + rnd() * 60} ${90 + rnd() * 90} / ${0.1 + rnd() * 0.5})`, rnd() * w, rnd() * h * 0.7, 2 + rnd() * 3, 2 + rnd() * 3);
    ridge("#0a0c12", h * 0.7, h * 0.06);
    ridge("#000000", h * 0.86, h * 0.04);
    return;
  }
  // Busy: a bright game on the left, an editor on the right, a camera in the corner.
  fill(fade(["#3aa0e8", "#bfe9ff", "#f6e3a1", "#5bb04a"]), 0, 0, w * 0.62, h);
  for (let i = 0; i < 260; i += 1) {
    const s = h * (0.02 + rnd() * 0.07);
    const x = Math.floor((rnd() * w * 0.6) / s) * s;
    const y = h * 0.42 + Math.floor((rnd() * h * 0.56) / s) * s;
    fill(`hsl(${Math.floor(rnd() * 360)} ${40 + rnd() * 55}% ${25 + rnd() * 60}%)`, x, y, s, s);
    fill("rgb(255 255 255 / 0.35)", x, y, s, s * 0.14);
  }
  fill("#fbfaf4", w * 0.62, 0, w * 0.38, h);
  for (let y = h * 0.03; y < h; y += h * 0.022) {
    let x = w * (0.635 + Math.floor(rnd() * 4) * 0.014);
    const end = w * (0.75 + rnd() * 0.23);
    while (x < end) {
      const run = w * (0.008 + rnd() * 0.05);
      fill(["#1d3b8b", "#a3266b", "#20734a", "#333333", "#b05a10"][Math.floor(rnd() * 5)], x, y, run, h * 0.009);
      x += run + w * 0.006;
    }
  }
  const cam = { x: w * 0.8, y: h * 0.62, w: w * 0.2, h: h * 0.38 };
  fill("#7a5a48", cam.x, cam.y, cam.w, cam.h);
  for (let i = 0; i < 24; i += 1) fill(`hsl(${rnd() * 60} 50% ${30 + rnd() * 55}%)`, cam.x + (i % 8) * (cam.w / 8), cam.y + Math.floor(i / 8) * (cam.h / 5), cam.w / 9, cam.h / 6);
  c.fillStyle = "#e9b995";
  c.beginPath();
  c.ellipse(cam.x + cam.w / 2, cam.y + cam.h * 0.5, cam.w * 0.16, cam.h * 0.26, 0, 0, 7);
  c.fill();
  fill("#24304f", cam.x + cam.w * 0.22, cam.y + cam.h * 0.76, cam.w * 0.56, cam.h * 0.24);
}
