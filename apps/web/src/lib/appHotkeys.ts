import { isAppleUi } from "./editShortcuts";

/**
 * The app's own shortcuts — the two that work on every page rather than on one
 * widget: the settings and the export of the chat that is open.
 *
 * Both are Ctrl/Cmd+Shift combos: a browser binds none of them (Chrome, Edge and
 * Firefox leave Comma and E alone), and the keys themselves are on every
 * keyboard whatever the layout — the resolver reads `KeyboardEvent.code`, so
 * «,» and «E» of the RU layout hit the same physical keys.
 */
export type AppHotkeyAction = "settings" | "export";

const BINDINGS: Record<string, AppHotkeyAction> = {
  Comma: "settings",
  KeyE: "export",
};

/** The keys as the reader sees them on the settings page's hotkey list. */
export function appHotkeyLabels(apple = isAppleUi()) {
  const combo = apple ? "⌘⇧" : "Ctrl+Shift+";
  return { settings: `${combo},`, export: `${combo}E` } as const;
}

/**
 * Kept out of the way of text fields on purpose: unlike the message actions,
 * these are modifier combos, not letters, so a composer that happens to hold
 * the caret must not swallow the one way to reach the settings from there.
 * `role="dialog"` is no test for «a modal stands» here — the sidebar carries
 * it too, so a guard on it would switch both keys off on a closed sidebar.
 */
export function resolveAppHotkey(e: KeyboardEvent): AppHotkeyAction | null {
  if (e.defaultPrevented || e.repeat) return null;
  if (e.altKey || !e.shiftKey || !(e.metaKey || e.ctrlKey)) return null;
  return BINDINGS[e.code] ?? null;
}
