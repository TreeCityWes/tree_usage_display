import type { ComponentType } from "react";
import type { FaceProps } from "@/components/faces/types";

/**
 * Phone face components by face key (src/lib/faces.ts). A key without one here
 * (and "classic") renders the classic dial tiles, so the server can offer a
 * face before its phone component lands.
 */
export const FACE_COMPONENTS: Partial<Record<string, ComponentType<FaceProps>>> = {};

export type { FaceProps } from "@/components/faces/types";
