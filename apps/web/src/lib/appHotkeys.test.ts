// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { appHotkeyLabels, resolveAppHotkey } from "./appHotkeys";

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

describe("appHotkeyLabels", () => {
  it("writes the combos the way each platform marks them", () => {
    expect(appHotkeyLabels(false)).toEqual({ settings: "Ctrl+Shift+,", export: "Ctrl+Shift+E" });
    expect(appHotkeyLabels(true)).toEqual({ settings: "⌘⇧,", export: "⌘⇧E" });
  });
});
