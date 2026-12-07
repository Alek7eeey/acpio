import { useEffect, useRef, useState } from "react";
import { hotkeyFromEvent, hotkeyLabel } from "@acpio/shared";
import { useT } from "../lib/i18n";
import { isAppleUi } from "../lib/editShortcuts";
import { showToast } from "../lib/toast";
import styles from "./HotkeyInput.module.css";

/**
 * One hotkey of the settings page: the combo as a chip that turns into a
 * catcher on a press. The next keydown becomes the binding; Escape leaves it
 * as it was, and Delete/Backspace turns it off (`""`), which is the whole of
 * "отключить" — a key that is off is a key that never matches.
 */
export function HotkeyInput({
  value,
  defaultValue,
  onCommit,
}: {
  /** The binding in force; `""` is off. */
  value: string;
  /** What the app would use if the reader kept their hands off. */
  defaultValue: string;
  /** `null` = back to the default (the override is dropped). */
  onCommit: (binding: string | null) => void;
}) {
  const t = useT();
  const [capturing, setCapturing] = useState(false);
  const ref = useRef<HTMLButtonElement | null>(null);
  const label = capturing ? t("settings.hotkeyCapture") : hotkeyLabel(value, isAppleUi());

  useEffect(() => {
    if (!capturing) return;
    const onKey = (event: KeyboardEvent) => {
      // The catcher owns the keyboard while it is open — the app's own keys
      // included, or rebinding Ctrl+Shift+, would open the settings again.
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setCapturing(false);
        return;
      }
      if (event.key === "Delete" || event.key === "Backspace") {
        onCommit("");
        setCapturing(false);
        return;
      }
      const next = hotkeyFromEvent(event);
      if (!next) return; // a key no keyboard layout shares: wait for another
      if (next === value) {
        setCapturing(false);
        return;
      }
      onCommit(next);
      setCapturing(false);
    };
    // Capture: the app's own listeners run before this one on the way down.
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [capturing, onCommit, value]);

  const reset = () => {
    onCommit(null);
    showToast(t("common.reset"), { tone: "success", id: "hotkey-reset" });
  };

  return (
    <span className={styles.wrap}>
      <button
        ref={ref}
        type="button"
        className={`${styles.key}${capturing ? ` ${styles.keyCapturing}` : ""}${
          value ? "" : ` ${styles.keyOff}`
        }`}
        aria-label={capturing ? t("settings.hotkeyCapture") : undefined}
        aria-pressed={capturing}
        title={t("settings.hotkeyCaptureHint")}
        onClick={() => setCapturing((open) => !open)}
      >
        {label || t("settings.hotkeyOff")}
      </button>
      {value !== defaultValue ? (
        <button type="button" className={styles.reset} onClick={reset} title={t("common.reset")}>
          {t("common.reset")}
        </button>
      ) : null}
    </span>
  );
}
