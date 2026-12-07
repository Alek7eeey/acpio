// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { resolveAppHotkey } from "./appHotkeys";
import { hotkeyLabels, setHotkeyOverrides } from "./hotkeyBindings";

/** A keydown of `code` with the given modifiers, over the given target. */
function key(code: string, mods: Partial<KeyboardEventInit> = {}, target?: EventTarget) {
  // Cancelable, like the real event: `preventDefault` must be visible to the resolver.
  const event = new KeyboardEvent("keydown", { code, cancelable: true, ...mods });
  if (target) Object.defineProperty(event, "target", { value: target });
  return event;
}

const combo = { ctrlKey: true, shiftKey: true };

describe("resolveAppHotkey", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("reads the settings combo by physical key", () => {
    expect(resolveAppHotkey(key("Comma", combo))).toBe("settings");
  });

  it("reads the export combo by physical key", () => {
    expect(resolveAppHotkey(key("KeyE", combo))).toBe("export");
  });

  it("ignores the letters of the message actions", () => {
    expect(resolveAppHotkey(key("KeyE"))).toBeNull();
    expect(resolveAppHotkey(key("KeyR"))).toBeNull();
    expect(resolveAppHotkey(key("KeyE", { ctrlKey: true }))).toBeNull();
  });

  it("stays out of a browser chord it does not own", () => {
    expect(resolveAppHotkey(key("KeyE", { ctrlKey: true, shiftKey: true, altKey: true }))).toBeNull();
    const used = key("KeyE", combo);
    used.preventDefault();
    expect(resolveAppHotkey(used)).toBeNull();
  });

  // The composer usually holds the caret when the reader wants the settings.
  it("works with the caret in a text field", () => {
    const input = document.createElement("input");
    document.body.append(input);
    expect(resolveAppHotkey(key("Comma", combo, input))).toBe("settings");
  });

  // The sidebar marks itself `role="dialog"` on small screens: a guard on that
  // attribute switched both keys off while the sidebar was merely in the DOM.
  it("survives a closed sidebar that calls itself a dialog", () => {
    const sidebar = document.createElement("div");
    sidebar.setAttribute("role", "dialog");
    document.body.append(sidebar);
    expect(resolveAppHotkey(key("Comma", combo))).toBe("settings");
  });
});

describe("hotkeyLabels", () => {
  afterEach(() => setHotkeyOverrides(undefined));

  it("writes the combos the way each platform marks them", () => {
    const apple = hotkeyLabels(true);
    expect(apple.settings).toBe("⌘⇧,");
    expect(apple.export).toBe("⌘⇧E");
    expect(apple.edit).toBe("E");
    const other = hotkeyLabels(false);
    expect(other.settings).toBe("Ctrl+Shift+,");
    expect(other.copyMessage).toBe("Ctrl+Shift+C");
  });

  // The page and the handlers read one table: a rebound key works on the next
  // press and the chips say the new combo.
  it("follows the reader's own binding, and a turned-off key", () => {
    setHotkeyOverrides({ settings: "Alt+KeyS", edit: "" });
    expect(hotkeyLabels(false).settings).toBe("Alt+S");
    expect(hotkeyLabels(false).edit).toBe("");
    expect(resolveAppHotkey(key("KeyS", { altKey: true }))).toBe("settings");
    expect(resolveAppHotkey(key("Comma", combo))).toBeNull();
  });
});
