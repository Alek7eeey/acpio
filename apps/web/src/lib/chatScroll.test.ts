import { describe, expect, it } from "vitest";
import {
  STICK_ECHO_MS,
  atThreadEnd,
  followsThreadBottom,
  scrollHandsThreadToReader,
  showsJumpToLatest,
  threadScrollRearmsBottom,
  type ThreadScrollMetrics,
} from "./chatScroll.js";

/** A 900px scrollport over a 5000px thread, scrolled to the very bottom. */
function atBottom(overrides: Partial<ThreadScrollMetrics> = {}): ThreadScrollMetrics {
  const clientHeight = overrides.clientHeight ?? 900;
  const scrollHeight = overrides.scrollHeight ?? 5000;
  const scrollTop = scrollHeight - clientHeight;
  return {
    scrollTop,
    scrollHeight,
    clientHeight,
    prevScrollTop: overrides.prevScrollTop ?? scrollTop,
  };
}

/** The same scrollport, `hiddenPx` pixels of the thread left below the fold. */
function withHidden(hiddenPx: number, overrides: Partial<ThreadScrollMetrics> = {}): ThreadScrollMetrics {
  const base = atBottom(overrides);
  return { ...base, scrollTop: base.scrollTop - hiddenPx };
}

describe("followsThreadBottom", () => {
  it("holds while the reader is at the bottom and the thread grows", () => {
    // Growth does not move scrollTop; the pin has to survive it.
    expect(followsThreadBottom(atBottom())).toBe(true);
    expect(followsThreadBottom(atBottom({ scrollHeight: 6000 }))).toBe(true);
  });

  it("yields from the third pixel of an upward scroll", () => {
    // A slow phone drag moved 3px per event and never reached the old 140px
    // gate, so the next token pulled the reader back down. Two pixels are
    // layout noise, not the reader.
    const bottom = atBottom();
    expect(followsThreadBottom({ ...bottom, scrollTop: bottom.scrollTop - 2 })).toBe(true);
    expect(followsThreadBottom({ ...bottom, scrollTop: bottom.scrollTop - 3 })).toBe(false);
  });

  it("stays released while the reader keeps scrolling up", () => {
    const bottom = atBottom();
    expect(
      followsThreadBottom({
        ...bottom,
        scrollTop: bottom.scrollTop - 400,
        prevScrollTop: bottom.scrollTop - 300,
      }),
    ).toBe(false);
  });

  it("re-engages only once the reader is near the bottom again", () => {
    const bottom = atBottom();
    expect(
      followsThreadBottom({
        ...bottom,
        scrollTop: bottom.scrollTop - 100,
        prevScrollTop: bottom.scrollTop - 300,
      }),
    ).toBe(true);
    expect(
      followsThreadBottom({
        ...bottom,
        scrollTop: bottom.scrollTop - 400,
        prevScrollTop: bottom.scrollTop - 500,
      }),
    ).toBe(false);
  });
});

describe("scrollHandsThreadToReader", () => {
  it("does not read the clamp of a scrollport that grew as the reader", () => {
    // The thread's box grew 32px under a pinned thread (the composer settling on
    // open), so the browser clamped scrollTop down — nothing left below the fold
    // and no reader input. Treated as a takeover, that killed the pin on nearly
    // every open and the answer streamed on under the fold.
    const bottom = atBottom();
    expect(
      scrollHandsThreadToReader({
        ...bottom,
        clientHeight: 932,
        scrollTop: bottom.scrollTop - 32,
      }),
    ).toBe(false);
  });

  it("still reads an upward step that leaves content behind", () => {
    const bottom = atBottom();
    expect(scrollHandsThreadToReader({ ...bottom, scrollTop: bottom.scrollTop - 3 })).toBe(true);
    expect(scrollHandsThreadToReader({ ...bottom, scrollTop: bottom.scrollTop - 120 })).toBe(true);
  });
});

describe("threadScrollRearmsBottom", () => {
  it("discards a bottom-landing scroll inside the echo window", () => {
    // The reader left the bottom by wheel while the reply was streaming: the
    // token that followed pulled the viewport down and left a scroll event at
    // the bottom. The plain rule re-arms the pin on it (that is the unfixed
    // behavior) and the reader is dragged back mid-drag.
    const bottom = atBottom();
    expect(followsThreadBottom(bottom)).toBe(true);
    expect(threadScrollRearmsBottom(bottom, 1000, 1000 + STICK_ECHO_MS)).toBe(false);
    expect(threadScrollRearmsBottom(bottom, 1000 + STICK_ECHO_MS - 1, 1000 + STICK_ECHO_MS)).toBe(false);
  });

  it("holds through a drag longer than one window", () => {
    // A reader dragging slowly upward sends an upward step every ~200ms. The
    // window is re-armed by each step, so the growth never gets the pin back in
    // the middle of the drag — no matter how long the drag lasts.
    const bottom = atBottom();
    let echoUntil = 0;
    for (let at = 0; at < 3000; at += 200) {
      echoUntil = at + STICK_ECHO_MS;
      expect(threadScrollRearmsBottom(bottom, at + 199, echoUntil)).toBe(false);
    }
    // The drag ends: the pin is handed back only once the reader stops.
    expect(threadScrollRearmsBottom(bottom, echoUntil, echoUntil)).toBe(true);
  });

  it("re-arms on any scroll once the window has passed", () => {
    const bottom = atBottom();
    const echoUntil = 1000 + STICK_ECHO_MS;
    expect(threadScrollRearmsBottom(bottom, echoUntil, echoUntil)).toBe(true);
    expect(threadScrollRearmsBottom(withHidden(300), echoUntil, echoUntil)).toBe(false);
  });

  it("does not take the thread back from a reader one notch up", () => {
    // A wheel notch leaves ~120px below the fold — inside the follower's 140px,
    // but the reader is reading, not following: the pin comes back only at the
    // end, or the next scroll event (a layout settle) hands them to the stream
    // again and every chunk drags them down.
    const echoUntil = 1000 + STICK_ECHO_MS;
    expect(threadScrollRearmsBottom(withHidden(120), echoUntil, echoUntil, true)).toBe(false);
    expect(threadScrollRearmsBottom(withHidden(2), echoUntil, echoUntil, true)).toBe(true);
    expect(threadScrollRearmsBottom(atBottom(), echoUntil, echoUntil, true)).toBe(true);
  });

  it("stays released on scroll events with no window to hold", () => {
    expect(threadScrollRearmsBottom(withHidden(400), 1000, 0)).toBe(false);
  });
});

describe("atThreadEnd", () => {
  it("is the last pixel of the thread, not the follower's tolerance", () => {
    expect(atThreadEnd(atBottom())).toBe(true);
    expect(atThreadEnd(withHidden(2))).toBe(true);
    // One wheel notch: still following for the pin, no longer at the end.
    expect(atThreadEnd(withHidden(3))).toBe(false);
    expect(atThreadEnd(withHidden(120))).toBe(false);
  });

  it("is the end even when the step that landed there moved up", () => {
    // A scrollport that grows clamps a pinned thread to the bottom, and the clamp
    // arrives as an upward step of its own few pixels. The reader is on the last
    // pixel of the thread; the echo window, not the direction, is what keeps the
    // pin off its own output.
    const bottom = atBottom();
    expect(atThreadEnd({ ...bottom, prevScrollTop: bottom.scrollTop + 40 })).toBe(true);
  });
});

describe("showsJumpToLatest", () => {
  it("stays hidden while the thread is on screen", () => {
    expect(showsJumpToLatest(atBottom())).toBe(false);
    // Mid-layout reading: the thread is shorter than the scrollport.
    expect(showsJumpToLatest({ scrollTop: 0, prevScrollTop: 0, scrollHeight: 200, clientHeight: 900 })).toBe(false);
  });

  it("stays hidden through a nudge off the bottom", () => {
    // The reported case: a few pixels of scroll, the last message still whole.
    expect(showsJumpToLatest(withHidden(20))).toBe(false);
    expect(showsJumpToLatest(withHidden(179))).toBe(false);
  });

  it("waits for a slice of a normal scrollport", () => {
    // 900px: a third is 300px, past the 180px floor.
    expect(showsJumpToLatest(withHidden(299))).toBe(false);
    expect(showsJumpToLatest(withHidden(300))).toBe(true);
  });

  it("holds the floor on a short scrollport", () => {
    // 300px: a third is 100px, so the floor decides.
    expect(showsJumpToLatest(withHidden(179, { clientHeight: 300 }))).toBe(false);
    expect(showsJumpToLatest(withHidden(180, { clientHeight: 300 }))).toBe(true);
  });

  it("ignores the direction of the scroll", () => {
    // Returning to the bottom hides the pill again: it answers "is something
    // out of sight", not "did the reader scroll up".
    expect(showsJumpToLatest(withHidden(600))).toBe(true);
    const bottom = atBottom();
    expect(showsJumpToLatest({ ...bottom, prevScrollTop: bottom.scrollTop - 600 })).toBe(false);
  });
});
