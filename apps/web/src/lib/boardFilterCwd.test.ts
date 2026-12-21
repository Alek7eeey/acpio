// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

const FILTER_KEY = "acpio.boardFilterCwd.v1";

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

describe("board folder filter persistence", () => {
  it("starts wide when nothing is stored", async () => {
    const store = await loadStore();
    expect(store.useAppStore.getState().boardFilterCwd).toEqual({});
  });

  it("restores each board's own folder after a reload", async () => {
    const first = await loadStore();
    first.useAppStore.getState().setBoardFilterCwd("b1", "/projects/app");
    first.useAppStore.getState().setBoardFilterCwd("b2", "/projects/web");

    const reloaded = await loadStore();
    expect(reloaded.useAppStore.getState().boardFilterCwd).toEqual({
      b1: "/projects/app",
      b2: "/projects/web",
    });
  });

  it("drops a board's folder when all projects is picked back", async () => {
    const first = await loadStore();
    first.useAppStore.getState().setBoardFilterCwd("b1", "/projects/app");
    first.useAppStore.getState().setBoardFilterCwd("b1", null);
    expect(JSON.parse(localStorage.getItem(FILTER_KEY) ?? "{}")).toEqual({});

    const reloaded = await loadStore();
    expect(reloaded.useAppStore.getState().boardFilterCwd.b1 ?? null).toBeNull();
  });
});
