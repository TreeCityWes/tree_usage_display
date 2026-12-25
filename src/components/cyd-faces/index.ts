import type { ComponentType } from "react";
import { CanopyCydFace, DeparturesCydFace, NumeralsCydFace } from "@/components/cyd-faces/scene";
import { DrawerMetersCydFace } from "@/components/cyd-faces/drawer-meters";
import { FilamentBayCydFace } from "@/components/cyd-faces/filament-bay";
import { FloodCydFace } from "@/components/cyd-faces/flood";
import { SignalPlanCydFace } from "@/components/cyd-faces/signal-plan";
import type { CydFacePreviewProps } from "@/lib/cyd-face";

/**
 * The LCD preview's roster page per CYD face key (src/lib/faces.ts, cyd: true). "classic", and any key not
 * here, draws roster layout A. Mirrors cydFaceDraw() in firmware/include/cyd_face.h.
 */
export const CYD_FACE_PREVIEWS: Partial<Record<string, ComponentType<CydFacePreviewProps>>> = {
  "signal-plan": SignalPlanCydFace,
  "drawer-meters": DrawerMetersCydFace,
  "filament-bay": FilamentBayCydFace,
  "flood": FloodCydFace,
  "canopy": CanopyCydFace,
  "departures": DeparturesCydFace,
  "numerals": NumeralsCydFace,
};