import { api } from "./api";
import { useAppStore } from "./store";

/** While the tab is visible and focused, one `focus` beacon per minute says the
 *  app stayed in front of the reader; `input` beacons fire on keyboard, pointer
 *  and wheel touches, throttled. Only the fact and the time leave the page —
 *  never a key, a coordinate or a value. */
const FOCUS_PERIOD_MS = 60_000;
const INPUT_THROTTLE_MS = 30_000;

export function installActivityBeacon(): () => void {
  let lastInput = 0;

  const send = (kind: "focus" | "input") => {
    const state = useAppStore.getState();
    void api.activity(kind, state.activeSessionId, state.activeSession?.cwd ?? null).catch(() => {
      // Presence is best-effort: a failed beacon must never surface in the UI.
    });
  };

  const focused = () =>
    document.visibilityState === "visible" && document.hasFocus();

  const onFocus = () => {
    if (focused()) send("focus");
  };

  const onInput = () => {
    const now = Date.now();
    if (now - lastInput < INPUT_THROTTLE_MS) return;
    lastInput = now;
    send("input");
  };

  const timer = window.setInterval(() => {
    if (focused()) send("focus");
  }, FOCUS_PERIOD_MS);

  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onFocus);
  window.addEventListener("keydown", onInput, true);
  window.addEventListener("pointerdown", onInput, true);
  window.addEventListener("wheel", onInput, { capture: true, passive: true });

  // The app may have opened in front of the reader already.
  onFocus();

  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onFocus);
    window.removeEventListener("keydown", onInput, true);
    window.removeEventListener("pointerdown", onInput, true);
    window.removeEventListener("wheel", onInput, true);
  };
}
