/** Message action hotkeys — physical keys via `KeyboardEvent.code` (RU layout mirrored). */
import { hotkeyLabels, hotkeyMatches } from "./hotkeyBindings";

export type MessageHotAction =
  | "copy"
  | "copySelection"
  | "edit"
  | "like"
  | "dislike"
  | "share"
  | "regenerate"
  | "readAloud";

/**
 * The keys above as the reader sees them written — in the message's context
 * menu and on the settings page's hotkey list, which read the same table so a
 * rebound key cannot leave a wrong hint behind.
 */
export function messageHotkeyLabels(): {
  copySelection: string;
  copyMessage: string;
  copy: string;
  edit: string;
  like: string;
  dislike: string;
  share: string;
  regenerate: string;
  readAloud: string;
} {
  const labels = hotkeyLabels();
  // Copying a selection is the copy key with a selection: one binding, two rows.
  return { ...labels, copySelection: labels.copy };
}

export type MessageHotkeyTarget = {
  id: string;
  /** True when this message's context menu is open (pins the target). */
  menuOpen: boolean;
  has: (action: MessageHotAction) => boolean;
  run: (action: MessageHotAction) => boolean;
  /** Optional: whether the current DOM selection lives inside this message. */
  selectionInMessage?: () => boolean;
};

const targets = new Map<string, MessageHotkeyTarget>();
/** Active only while the pointer is over a message (or its open context menu). */
let hoverId: string | null = null;
/**
 * Whether the pointer's arrival at {@link hoverId} is still a fresh aim at that
 * message. A second letter is no longer a command: the reader typing «ок» at a
 * composer that lost focus (the app blurs it after Send) got `KeyJ` for «о» and
 * then `KeyR` — regenerate — for «к», because the pointer happened to rest over
 * the answer. That cancelled the running turn, deleted the reply and rewrote
 * the reader's own message as edited, twice in one chat (74dadea4). Any key we
 * do not consume is typing, and typing takes the aim away.
 */
let armed = false;
let mediaQuery: MediaQueryList | null = null;

function syncMedia() {
  if (typeof window === "undefined") return null;
  if (!mediaQuery) {
    mediaQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
  }
  return mediaQuery;
}

/** Desktop with a fine pointer — show shortcut hints. Touch / coarse → hide. */
export function prefersHotkeyHints(): boolean {
  return syncMedia()?.matches ?? true;
}

export function subscribeHotkeyHintPreference(listener: () => void): () => void {
  const mq = syncMedia();
  if (!mq) return () => {};
  const onChange = () => listener();
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}

export function registerMessageHotkeys(target: MessageHotkeyTarget): () => void {
  targets.set(target.id, target);
  return () => {
    targets.delete(target.id);
    if (hoverId === target.id) hoverId = null;
  };
}

export function updateMessageHotkeys(target: MessageHotkeyTarget): void {
  if (targets.has(target.id)) targets.set(target.id, target);
}

/** The pointer entered a message (or left every message): that arrival is the aim. */
export function setMessageHotkeyHover(id: string | null): void {
  hoverId = id;
  armed = id !== null;
}

/** A click on the message aims at it again, after a word took the aim away. */
export function armMessageHotkey(id: string | null): void {
  if (id !== null && id !== hoverId) return;
  armed = id !== null;
}

function menuPinnedTarget(): MessageHotkeyTarget | null {
  for (const t of targets.values()) {
    if (t.menuOpen) return t;
  }
  return null;
}

export function getMessageHotkeyTarget(): MessageHotkeyTarget | null {
  const pinned = menuPinnedTarget();
  if (pinned) return pinned;
  if (!armed || !hoverId) return null;
  return targets.get(hoverId) ?? null;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']"));
}

/** The one-key commands, in the order the menu lists them. */
const BARE_ACTIONS = ["edit", "like", "dislike", "share", "regenerate", "readAloud"] as const;

/**
 * Map a keydown to a message action. The keys themselves are the reader's
 * (`hotkeyBindings`, rebound or turned off on the settings page) and are read
 * by physical code, so RU/EN layouts hit the same keys (KeyE → edit whether
 * the glyph is E or У, etc.).
 */
export function resolveMessageHotkey(e: KeyboardEvent): MessageHotAction | null {
  if (e.defaultPrevented) return null;
  if (e.repeat) return null;
  if (isTypingTarget(e.target)) return null;

  // Copied whole beats copied-by-selection: its combo holds the other's Shift.
  if (hotkeyMatches(e, "copyMessage")) {
    return getMessageHotkeyTarget() ? "copy" : null;
  }
  if (hotkeyMatches(e, "copy")) {
    const target = getMessageHotkeyTarget();
    if (!target) return null;
    const sel = (window.getSelection()?.toString() ?? "").trim();
    if (!sel) return "copy";
    return target.selectionInMessage?.() ? "copySelection" : null;
  }

  for (const action of BARE_ACTIONS) {
    if (hotkeyMatches(e, action)) return action;
  }
  return null;
}

/** Install the global document listener once. Returns unsubscribe. */
export function installMessageHotkeys(): () => void {
  const onKey = (e: KeyboardEvent) => {
    const action = resolveMessageHotkey(e);
    const target = action ? getMessageHotkeyTarget() : null;
    if (!action || !target?.has(action)) {
      // Not a command we can run: the reader is typing, not pointing.
      armed = false;
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    target.run(action);
  };
  document.addEventListener("keydown", onKey, true);
  return () => document.removeEventListener("keydown", onKey, true);
}
