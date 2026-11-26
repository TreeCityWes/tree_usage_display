import { cydFaceCell, cydFaceGrid, type CydRect } from "@/lib/cyd-face";

export function signalPlanLayout(box: CydRect, n: number, i: number) {
  const cell = cydFaceCell(box, cydFaceGrid(box, n, 3), i);
  const railY = cell.y + 51;
  return { cell, left: cell.x + 7, right: cell.x + cell.w - 5, nameY: cell.y + 2,
    valueY: cell.y + 19, railY, detailY: railY + 6, rows: Math.trunc((cell.h - 57) / 16) };
}
