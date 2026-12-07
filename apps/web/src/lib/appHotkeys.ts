import { hotkeyMatches } from "./hotkeyBindings";

/**
 * The app's own shortcuts — the two that work on every page rather than on one
 * widget: the settings and the export of the chat that is open.
 *
 * The keys themselves live in `hotkeyBindings`: either can be rebound or turned
 * off on the settings page, and both are read by physical `KeyboardEvent.code`,
 * so «,» and «E» of the RU layout hit the same keys.
 */
export type AppHotkeyAction = "settings" | "export";

/**
 * Kept out of the way of text fields on purpose: unlike the message actions,
 * these are modifier combos, not letters, so a composer that happens to hold
 * the caret must not swallow the one way to reach the settings from there.
 * `role="dialog"` is no test for «a modal stands» here — the sidebar carries
 * it too, so a guard on it would switch both keys off on a closed sidebar.
 */
export function resolveAppHotkey(e: KeyboardEvent): AppHotkeyAction | null {
  if (e.defaultPrevented || e.repeat) return null;
  if (hotkeyMatches(e, "settings")) return "settings";
  if (hotkeyMatches(e, "export")) return "export";
  return null;
}
