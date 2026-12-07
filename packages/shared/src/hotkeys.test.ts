import { describe, expect, it } from "vitest";
import {
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  effectiveHotkeys,
  hotkeyFromEvent,
  hotkeyLabel,
  matchesHotkey,
  normalizeHotkeys,
  parseHotkey,
} from "./hotkeys.js";

const press = (code: string, mods: Partial<KeyboardEvent> = {}) =>
  ({ code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods }) as Pick<
    KeyboardEvent,
    "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey"
  >;

describe("defaults", () => {
  it("are all valid combos", () => {
    for (const action of HOTKEY_ACTIONS) {
      expect(parseHotkey(DEFAULT_HOTKEYS[action]), action).not.toBeNull();
    }
  });

  it("binds no key to two actions", () => {
    const combos = HOTKEY_ACTIONS.map((action) => DEFAULT_HOTKEYS[action]);
    expect(new Set(combos).size).toBe(combos.length);
  });
});

describe("parseHotkey", () => {
  it("reads modifiers and the physical code", () => {
    expect(parseHotkey("Mod+Shift+KeyE")).toEqual({
      mod: true,
      shift: true,
      alt: false,
      code: "KeyE",
    });
    expect(parseHotkey("KeyE")).toEqual({ mod: false, shift: false, alt: false, code: "KeyE" });
  });

  it("refuses what no keyboard has or what a handler cannot read", () => {
    expect(parseHotkey("")).toBeNull();
    expect(parseHotkey("Ctrl+KeyE")).toBeNull(); // `Mod`, not `Ctrl`, is the modifier
    expect(parseHotkey("Mod+Mod+KeyE")).toBeNull();
    expect(parseHotkey("Mod+Unidentified")).toBeNull();
    expect(parseHotkey("Mod+")).toBeNull();
  });
});

describe("matchesHotkey", () => {
  it("compares the modifiers exactly", () => {
    expect(matchesHotkey(press("KeyE"), "KeyE")).toBe(true);
    expect(matchesHotkey(press("KeyE", { ctrlKey: true }), "KeyE")).toBe(false);
    expect(matchesHotkey(press("KeyE", { ctrlKey: true }), "Mod+KeyE")).toBe(true);
    expect(matchesHotkey(press("KeyE", { metaKey: true }), "Mod+KeyE")).toBe(true);
    expect(matchesHotkey(press("KeyE", { ctrlKey: true, shiftKey: true }), "Mod+KeyE")).toBe(false);
  });

  it("never matches a turned-off key", () => {
    expect(matchesHotkey(press("KeyE"), "")).toBe(false);
  });
});

describe("hotkeyFromEvent", () => {
  it("writes the press as the settings store it", () => {
    expect(hotkeyFromEvent(press("KeyE", { ctrlKey: true, shiftKey: true }))).toBe("Mod+Shift+KeyE");
    expect(hotkeyFromEvent(press("Comma", { ctrlKey: true, shiftKey: true }))).toBe(
      "Mod+Shift+Comma",
    );
    expect(hotkeyFromEvent(press("F12"))).toBe("F12");
  });

  it("refuses a key that is not a binding", () => {
    expect(hotkeyFromEvent(press("ControlLeft", { ctrlKey: true }))).toBeNull();
    expect(hotkeyFromEvent(press("IntlRo"))).toBeNull();
  });
});

describe("hotkeyLabel", () => {
  it("prints the caption of a chip", () => {
    expect(hotkeyLabel("Mod+Shift+KeyE", false)).toBe("Ctrl+Shift+E");
    expect(hotkeyLabel("Mod+Shift+KeyE", true)).toBe("⌘⇧E");
    expect(hotkeyLabel("Mod+Shift+Comma", false)).toBe("Ctrl+Shift+,");
    expect(hotkeyLabel("Alt+F12", false)).toBe("Alt+F12");
    expect(hotkeyLabel("", false)).toBe("");
  });
});

describe("effectiveHotkeys", () => {
  it("keeps the default of an action the reader left alone", () => {
    expect(effectiveHotkeys(undefined).edit).toBe(DEFAULT_HOTKEYS.edit);
  });

  it("puts an override on top and keeps a turned-off key off", () => {
    const table = effectiveHotkeys({ edit: "Alt+KeyE", like: "" });
    expect(table.edit).toBe("Alt+KeyE");
    expect(table.like).toBe("");
    expect(table.copy).toBe(DEFAULT_HOTKEYS.copy);
  });

  it("ignores junk a hand-edited file carried", () => {
    expect(effectiveHotkeys({ edit: "Ctrl+Nope" as string }).edit).toBe(DEFAULT_HOTKEYS.edit);
  });
});

describe("normalizeHotkeys", () => {
  it("keeps known actions, drops the rest", () => {
    expect(normalizeHotkeys({ edit: "Alt+KeyE", paste: "KeyV" })).toEqual({ edit: "Alt+KeyE" });
  });

  it("keeps an emptied key, drops an unreadable one", () => {
    expect(normalizeHotkeys({ edit: "", like: "Ctrl+Nope" })).toEqual({ edit: "" });
  });

  it("answers an empty object for anything that is not one", () => {
    expect(normalizeHotkeys(null)).toEqual({});
    expect(normalizeHotkeys(["edit"])).toEqual({});
    expect(normalizeHotkeys("edit")).toEqual({});
  });
});
