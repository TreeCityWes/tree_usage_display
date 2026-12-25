import { useSyncExternalStore } from "react";

/** Marks the element that holds the section panels. */
export const PANELS_ATTRIBUTE = "data-settings-panels";

function subscribe(onChange: () => void) {
  const changed = () => {
    // Fields commit on blur. Following a link blurs by itself, the back button does not,
    // and the panel is about to be hidden with the field still focused.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.closest(`[${PANELS_ATTRIBUTE}]`)) focused.blur();
    onChange();
  };
  // popstate as well: it fires before the browser restores the scroll position, so the
  // section is already tall enough to scroll back to.
  window.addEventListener("popstate", changed);
  window.addEventListener("hashchange", changed);
  // The Settings tab goes from #feeds to a bare /config through pushState, which fires no hashchange.
  // Next calls pushState inside an insertion effect, where React forbids updates, so wait a tick.
  const later = () => window.setTimeout(changed, 0);
  const navigation = (window as { navigation?: EventTarget }).navigation;
  navigation?.addEventListener("currententrychange", later);
  return () => {
    window.removeEventListener("popstate", changed);
    window.removeEventListener("hashchange", changed);
    navigation?.removeEventListener("currententrychange", later);
  };
}

/** "Skip to content" points at #main, which must not switch the section. */
let shown = "";
function sectionHash(): string {
  const hash = window.location.hash.slice(1);
  if (hash !== "main") shown = hash;
  return shown;
}

/** The section named by the URL hash, or the first one when the hash is empty or unknown. */
export function useHashSection<Key extends string>(keys: readonly [Key, ...Key[]]): Key {
  const hash = useSyncExternalStore(
    subscribe,
    sectionHash,
    () => "",
  );
  return keys.find((key) => key === hash) ?? keys[0];
}
