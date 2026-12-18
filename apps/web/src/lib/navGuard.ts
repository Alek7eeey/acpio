/**
 * Holds an in-app navigation while the page has unsaved edits: every way the
 * URL changes without a reload — a link, a router navigate, the browser's back
 * button — asks the registered guard first and happens only when it says yes.
 * F5 and closing the tab are the browser's own `beforeunload` dialog.
 */

export type PendingNav = { kind: "url"; url: string } | { kind: "back" };

type Guard = (nav: PendingNav) => void;

/** Marks the duplicate entry pushed behind the page, so its own popstate is
 *  told apart from the reader's Back press. */
const TRAP = "__acpioNavGuard";

let current: { handle: Guard } | null = null;
let trapPushed = false;
let trapUrl = "";
let patched = false;
let bypass = false;
let droppingTrap = false;

function locationKey(): string {
  return window.location.pathname + window.location.search + window.location.hash;
}

function isTrap(state: unknown): boolean {
  return Boolean(state && typeof state === "object" && (state as Record<string, unknown>)[TRAP]);
}

/** URL a history call is about to open, or null when it stays on this one. */
function targetOf(url: string | URL | null | undefined): string | null {
  if (url == null) return null;
  let next: URL;
  try {
    next = new URL(String(url), window.location.href);
  } catch {
    return null;
  }
  const key = next.pathname + next.search + next.hash;
  return key === locationKey() ? null : key;
}

function onPop() {
  if (droppingTrap) {
    droppingTrap = false;
    return;
  }
  if (!current) return;
  // Standing on the duplicate: still armed, nothing was left yet.
  if (isTrap(window.history.state)) return;
  // The browser moved off the duplicate onto the copy of the same page behind
  // it — that is a Back press, and it asks before the page is left.
  if (locationKey() !== trapUrl) return;
  current.handle({ kind: "back" });
}

function patch() {
  if (patched || typeof window === "undefined") return;
  patched = true;
  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  window.history.pushState = (state, unused, url) => {
    const next = bypass || !current ? null : targetOf(url);
    if (next) {
      current!.handle({ kind: "url", url: next });
      return;
    }
    push(state, unused, url);
  };
  window.history.replaceState = (state, unused, url) => {
    const next = bypass || !current ? null : targetOf(url);
    if (next) {
      current!.handle({ kind: "url", url: next });
      return;
    }
    replace(state, unused, url);
  };
  window.addEventListener("popstate", onPop);
}

function arm() {
  if (trapPushed) return;
  trapPushed = true;
  trapUrl = locationKey();
  // The router's own state is kept: a bare object would lose its index and
  // break back/forward once the reader does leave.
  bypass = true;
  try {
    window.history.pushState(
      { ...(window.history.state ?? {}), [TRAP]: true },
      "",
      window.location.href,
    );
  } finally {
    bypass = false;
  }
}

/** Start guarding navigation; the returned function takes the guard off. */
export function installNavGuard(handle: Guard): () => void {
  patch();
  const token = { handle };
  current = token;
  arm();
  return () => {
    if (current !== token) return;
    current = null;
    const trapped = trapPushed;
    trapPushed = false;
    // Still standing on the duplicate: step back onto the original entry —
    // same URL, the page does not change, and one Back press still leaves it.
    if (trapped && isTrap(window.history.state)) {
      droppingTrap = true;
      window.history.back();
    }
  };
}

/** The reader confirmed leaving: stop guarding right now, before the
 *  navigation that follows runs. */
export function releaseNavGuard(): void {
  if (!current) return;
  current = null;
  // The duplicate is left behind: it is about to be replaced by the page
  // being navigated to, or stepped over by the confirmed Back press.
  trapPushed = false;
}

/** The reader chose to stay after a Back press: put the browser back on the
 *  duplicate entry so the next Back press asks again. */
export function stayOnPage(nav: PendingNav): void {
  if (nav.kind !== "back") return;
  window.history.forward();
}
