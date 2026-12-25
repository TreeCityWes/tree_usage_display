"use client";

import { useEffect, useState } from "react";

/** Whether Caps Lock is on, as far as the last key or click on the page showed. */
export function useCapsLock(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const read = (event: KeyboardEvent | MouseEvent) => {
      // Password managers send bare events without this method.
      if (typeof event.getModifierState === "function") setOn(event.getModifierState("CapsLock"));
    };
    window.addEventListener("keydown", read);
    window.addEventListener("keyup", read);
    window.addEventListener("pointerdown", read);
    return () => {
      window.removeEventListener("keydown", read);
      window.removeEventListener("keyup", read);
      window.removeEventListener("pointerdown", read);
    };
  }, []);
  return on;
}
