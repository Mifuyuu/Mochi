import { useEffect } from "react";

/**
 * Keys that work while the user is not writing and no question is open. A letter has its own name,
 * another key that of `KeyboardEvent.code`, in lower case. `ctrl+` is also Command on a Mac.
 */
export function useShortcuts(keys: Record<string, (() => void) | false>) {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const busy =
        event.target instanceof Element &&
        event.target.closest("input, textarea, [role=textbox], [role=dialog], [role=alertdialog], [role=menu]");
      if (busy || event.defaultPrevented || event.repeat || event.altKey || event.shiftKey) return;
      // Its place on the keyboard, if it types another script such as Thai.
      const key = /^[a-z]$/i.test(event.key) ? event.key : event.code.replace("Key", "");
      const act = keys[(event.ctrlKey || event.metaKey ? "ctrl+" : "") + key.toLowerCase()];
      if (!act) return;
      event.preventDefault();
      act();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  });
}
