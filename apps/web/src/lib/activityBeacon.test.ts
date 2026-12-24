// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";
import { useAppStore } from "./store";
import { installActivityBeacon } from "./activityBeacon";

type Call = [string, string | null, string | null];

describe("installActivityBeacon", () => {
  let calls: Call[];
  let dispose: (() => void) | null;
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T09:00:00.000Z"));
    calls = [];
    dispose = null;
    visibility = "visible";
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    vi.spyOn(api, "activity").mockImplementation(async (kind, sessionId, cwd) => {
      calls.push([kind, sessionId, cwd]);
      return { ok: true };
    });
    useAppStore.setState({
      activeSessionId: "s-1",
      activeSession: { id: "s-1", cwd: "C:/proj" } as never,
    });
  });

  afterEach(() => {
    dispose?.();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("reports focus on install and once a minute while visible and focused", () => {
    dispose = installActivityBeacon();
    expect(calls).toEqual([["focus", "s-1", "C:/proj"]]);
    vi.advanceTimersByTime(60_000);
    expect(calls).toHaveLength(2);
    vi.advanceTimersByTime(120_000);
    expect(calls).toHaveLength(4);
  });

  it("stays quiet while the tab is hidden and resumes when it comes back", () => {
    dispose = installActivityBeacon();
    calls = [];
    visibility = "hidden";
    vi.advanceTimersByTime(180_000);
    expect(calls).toEqual([]);
    visibility = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(calls).toEqual([["focus", "s-1", "C:/proj"]]);
  });

  it("reports input at most once per 30 seconds", () => {
    dispose = installActivityBeacon();
    calls = [];
    window.dispatchEvent(new KeyboardEvent("keydown"));
    expect(calls).toEqual([["input", "s-1", "C:/proj"]]);
    window.dispatchEvent(new KeyboardEvent("keydown"));
    window.dispatchEvent(new Event("wheel"));
    expect(calls).toHaveLength(1);
    vi.advanceTimersByTime(30_000);
    window.dispatchEvent(new Event("pointerdown"));
    expect(calls.map((c) => c[0])).toEqual(["input", "input"]);
  });

  it("stops reporting after dispose", () => {
    dispose = installActivityBeacon();
    calls = [];
    dispose();
    dispose = null;
    vi.advanceTimersByTime(180_000);
    window.dispatchEvent(new KeyboardEvent("keydown"));
    expect(calls).toEqual([]);
  });
});
