import { useMemo } from "react";
import { useUiTheme } from "@/components/display-theme";
import { qrMatrix, qrPath } from "@/lib/qr";
import { cn } from "@/lib/utils";

/** `text` as a QR code in the page's own two strongest colours: dark on light, as scanners expect, whatever the palette. */
export function QrCode({ text, label, className }: { text: string; label: string; className?: string }) {
  const { light } = useUiTheme();
  const matrix = useMemo(() => qrMatrix(text), [text]);
  if (!matrix) return null;
  // Four clear modules on every side, as the standard asks.
  const size = matrix.length + 8;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`-4 -4 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={cn("block rounded-md", light ? "bg-bg" : "bg-text", className)}
    >
      <path d={qrPath(matrix)} className={light ? "fill-text" : "fill-bg"} />
    </svg>
  );
}
