// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const RAIL_KEY = "acpio.boardRailOpen.v1";

const apiMock = vi.hoisted(() => ({
  listSessions: vi.fn(),
  getSession: vi.fn(),
  getLiveTurn: vi.fn(),
}));
vi.mock("./api", () => ({ api: apiMock }));

/** Fresh module instance so the store's initial state is read from storage again. */
async function loadStore() {
  vi.resetModules();
  return import("./store");
}

afterEach(() => {
  localStorage.clear();
});

describe("board rail collapse persistence", () => {
  it("starts open when nothing is stored", async () => {
    const store = await loadStore();
    expect(store.useAppStore.getState().boardRailOpen).toBe(true);
  });

  it("restores a folded rail after a reload", async () => {
    const first = await loadStore();
    first.useAppStore.getState().setBoardRailOpen(false);
    expect(localStorage.getItem(RAIL_KEY)).toBe("0");

    const reloaded = await loadStore();
    expect(reloaded.useAppStore.getState().boardRailOpen).toBe(false);
  });

  it("restores an expanded rail after folding and expanding again", async () => {
    const first = await loadStore();
    first.useAppStore.getState().setBoardRailOpen(false);
    first.useAppStore.getState().setBoardRailOpen(true);

    const reloaded = await loadStore();
    expect(reloaded.useAppStore.getState().boardRailOpen).toBe(true);
  });
});
