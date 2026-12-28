/**
 * The keys the app binds, in the shape the settings file stores them: the page
 * that edits them, the handlers that read them and an imported file all speak
 * this one table, so a rebound key cannot leave a stale hint behind.
 *
 * A binding is `Mod+Shift+KeyE` — modifiers plus a physical `KeyboardEvent.code`
 * — so it means the same key under any layout. `Mod` is ⌘ on Apple, Ctrl
 * elsewhere, exactly what the handlers always accepted. An empty string turns
 * the action off; an action missing from the settings keeps its default.
 */

export const HOTKEY_ACTIONS = [
  "settings",
  "export",
  "copy",
  "copyMessage",
  "edit",
  "like",
  "dislike",
  "share",
  "regenerate",
  "readAloud",
  "undo",
  "redo",
] as const;
export type HotkeyAction = (typeof HOTKEY_ACTIONS)[number];

export const DEFAULT_HOTKEYS: Record<HotkeyAction, string> = {
  settings: "Mod+Shift+Comma",
  export: "Mod+Shift+KeyE",
  copy: "Mod+KeyC",
  copyMessage: "Mod+Shift+KeyC",
  edit: "KeyE",
  like: "KeyL",
  dislike: "KeyD",
  share: "KeyS",
  regenerate: "KeyR",
  undo: "Mod+KeyZ",
  redo: "Mod+KeyY",
  readAloud: "KeyA",
};

/** What the reader can put in a binding: the keys every keyboard has. */
const NAMED_CODES = new Set([
  "Comma",
  "Period",
  "Semicolon",
  "Quote",
  "BracketLeft",
  "BracketRight",
  "Backslash",
  "Slash",
  "Minus",
  "Equal",
  "Backquote",
  "Space",
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "ArrowLeft",
  "ArrowRight",
  "ArrowUp",
  "ArrowDown",
]);

/** How each of those keys is written on a chip. */
const CODE_GLYPHS: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Slash: "/",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  Space: "Space",
  Enter: "Enter",
  Escape: "Esc",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Del",
  Home: "Home",
  End: "End",
  PageUp: "PgUp",
  PageDown: "PgDn",
  ArrowLeft: "←",
  ArrowRight: "→",
  ArrowUp: "↑",
  ArrowDown: "↓",
};

const MODIFIERS = ["Mod", "Shift", "Alt"] as const;
type HotkeyModifier = (typeof MODIFIERS)[number];

export type ParsedHotkey = { mod: boolean; shift: boolean; alt: boolean; code: string };

export function isHotkeyCode(code: string): boolean {
  return (
    /^Key[A-Z]$/.test(code) ||
    /^Digit[0-9]$/.test(code) ||
    /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code) ||
    NAMED_CODES.has(code)
  );
}

/** One combo, no alternatives: `Mod+Shift+KeyE`, `KeyE`, `Alt+F12`. */
export function parseHotkey(binding: string): ParsedHotkey | null {
  const parts = binding.trim().split("+");
  if (parts.some((part) => !part)) return null;
  const code = parts.pop() ?? "";
  if (!isHotkeyCode(code)) return null;
  if (new Set(parts).size !== parts.length) return null;
  if (!parts.every((part) => (MODIFIERS as readonly string[]).includes(part))) return null;
  return {
    mod: parts.includes("Mod"),
    shift: parts.includes("Shift"),
    alt: parts.includes("Alt"),
    code,
  };
}

/**
 * Whether this keypress is the binding. Modifiers are compared exactly: `KeyE`
 * must not fire on the Ctrl+E of some other action.
 */
export function matchesHotkey(
  event: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
  binding: string,
): boolean {
  const parsed = binding ? parseHotkey(binding) : null;
  if (!parsed) return false;
  return (
    event.code === parsed.code &&
    (event.ctrlKey || event.metaKey) === parsed.mod &&
    event.shiftKey === parsed.shift &&
    event.altKey === parsed.alt
  );
}

/** The combo as the reader sees it: ⌘⇧C on a Mac, Ctrl+Shift+C elsewhere. */
export function hotkeyLabel(binding: string, apple = false): string {
  const parsed = binding ? parseHotkey(binding) : null;
  if (!parsed) return "";
  const code = CODE_GLYPHS[parsed.code] ?? parsed.code.replace(/^(Key|Digit)/, "");
  if (apple) {
    const glyphs = `${parsed.mod ? "⌘" : ""}${parsed.alt ? "⌥" : ""}${parsed.shift ? "⇧" : ""}`;
    return `${glyphs}${code}`;
  }
  const mods = [parsed.mod ? "Ctrl" : "", parsed.shift ? "Shift" : "", parsed.alt ? "Alt" : ""];
  return [...mods.filter(Boolean), code].join("+");
}

/** The settings value of a keypress, or null for a key the app does not bind. */
export function hotkeyFromEvent(
  event: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
): string | null {
  if (!isHotkeyCode(event.code)) return null;
  const parts: HotkeyModifier[] = [];
  if (event.ctrlKey || event.metaKey) parts.push("Mod");
  if (event.shiftKey) parts.push("Shift");
  if (event.altKey) parts.push("Alt");
  return [...parts, event.code].join("+");
}

/**
 * What the handlers should bind: defaults with the reader's own keys on top.
 * An explicit `""` is a key the reader turned off and stays off.
 */
export function effectiveHotkeys(
  overrides: Partial<Record<HotkeyAction, string>> | undefined,
): Record<HotkeyAction, string> {
  const out = { ...DEFAULT_HOTKEYS };
  for (const action of HOTKEY_ACTIONS) {
    const value = overrides?.[action];
    if (value === undefined) continue;
    if (value === "" || parseHotkey(value)) out[action] = value;
  }
  return out;
}

/**
 * A stored settings value, healed: unknown actions dropped, junk combos
 * dropped (the default comes back rather than a key nobody can press).
 */
export function normalizeHotkeys(raw: unknown): Partial<Record<HotkeyAction, string>> {
  const out: Partial<Record<HotkeyAction, string>> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [action, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(HOTKEY_ACTIONS as readonly string[]).includes(action)) continue;
    if (value === "") {
      out[action as HotkeyAction] = "";
      continue;
    }
    if (typeof value === "string" && parseHotkey(value)) {
      out[action as HotkeyAction] = value.trim();
    }
  }
  return out;
}
