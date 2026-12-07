import {
  effectiveHotkeys,
  hotkeyLabel,
  matchesHotkey,
  type HotkeyAction,
} from "@acpio/shared";
import { isAppleUi } from "./editShortcuts";

/**
 * The bindings the handlers act on. Both the message actions and the two app
 * keys match against this one table, and the store writes it whenever the
 * settings change (`App.tsx`), so a key rebound on the settings page works on
 * the next press and the hints drawn from {@link hotkeyLabels} say the same.
 */
let table = effectiveHotkeys(undefined);

export function setHotkeyOverrides(
  overrides: Partial<Record<HotkeyAction, string>> | undefined,
): void {
  table = effectiveHotkeys(overrides);
}

export function hotkeyMatches(
  event: Pick<KeyboardEvent, "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
  action: HotkeyAction,
): boolean {
  return matchesHotkey(event, table[action]);
}

/** Every action's combo as a chip says it; `""` is a key the reader turned off. */
export function hotkeyLabels(apple = isAppleUi()): Record<HotkeyAction, string> {
  const out = {} as Record<HotkeyAction, string>;
  for (const [action, binding] of Object.entries(table)) {
    out[action as HotkeyAction] = hotkeyLabel(binding, apple);
  }
  return out;
}
