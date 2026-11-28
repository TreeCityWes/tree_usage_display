import { cydFaceBox, cydFaceCell, cydFaceGrid } from "@/lib/cyd-face";

export function filamentBayLayout(landscape: boolean, n: number, index: number) {
  const box = cydFaceBox(landscape);
  const cell = cydFaceCell(box, cydFaceGrid(box, n, 4), index);
  const digitH = cell.h >= 115 && cell.w >= 108 ? 48 : cell.h >= 87 ? 30 : 24;
  const lamps = n >= 7 ? 4 : 8;
  const frameW = cell.w - 6;
  const barY = cell.y + 19 + digitH;
  const captionY = barY + 2 + (n < 7 ? 2 : 0);
  return {
    cell,
    x: cell.x + 3,
    nameY: cell.y + 1,
    digitY: cell.y + 18,
    digitH,
    frameW,
    barY,
    lampW: Math.trunc((frameW - 2 * (lamps - 1)) / lamps),
    lamps,
    captionY,
    rows: n >= 7 ? 1 : Math.trunc((cell.y + cell.h - captionY - 1) / 16),
  };
}

