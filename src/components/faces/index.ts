import type { ComponentType } from "react";
import { FlightDeckFace } from "@/components/faces/flight-deck";
import { AssayBankFace } from "@/components/faces/assay-bank";
import { QuotaTapeFace } from "@/components/faces/quota-tape";
import { SignalPlanFace } from "@/components/faces/signal-plan";
import { DrawerMetersFace } from "@/components/faces/drawer-meters";
import { FilamentBayFace } from "@/components/faces/filament-bay";
import { HaloFace } from "@/components/faces/halo";
import { FloodFace } from "@/components/faces/flood";
import { MeridianFace } from "@/components/faces/meridian";
import { TesseraFace } from "@/components/faces/tessera";
import { OrreryFace } from "@/components/faces/orrery";
import { TransitFace } from "@/components/faces/transit";
import { AlmanacFace } from "@/components/faces/almanac";
import { ArcadeFace } from "@/components/faces/arcade";
import { NumeralsFace } from "@/components/faces/numerals";
import { CanopyFace } from "@/components/faces/canopy";
import { DeparturesFace } from "@/components/faces/departures";
import type { FaceProps } from "@/components/faces/types";

/**
 * Phone face components by face key (src/lib/faces.ts). A key without one here
 * (and "classic") renders the classic dial tiles.
 */
export const FACE_COMPONENTS: Partial<Record<string, ComponentType<FaceProps>>> = {
  "flight-deck": FlightDeckFace,
  "assay-bank": AssayBankFace,
  "quota-tape": QuotaTapeFace,
  "signal-plan": SignalPlanFace,
  "drawer-meters": DrawerMetersFace,
  "filament-bay": FilamentBayFace,
  "halo": HaloFace,
  "flood": FloodFace,
  "meridian": MeridianFace,
  "tessera": TesseraFace,
  "orrery": OrreryFace,
  "transit": TransitFace,
  "almanac": AlmanacFace,
  "arcade": ArcadeFace,
  "numerals": NumeralsFace,
  "canopy": CanopyFace,
  "departures": DeparturesFace,
};

export type { FaceProps } from "@/components/faces/types";
