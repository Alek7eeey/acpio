// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, useLocation, useNavigate } from "react-router-dom";
import { DEFAULT_SETTINGS } from "@acpio/shared";
import { useAppStore } from "../lib/store";
import { I18nProvider } from "../lib/i18n";
import { UnsavedChangesGuard } from "./UnsavedChangesGuard";

/** A page of its own with the guard and the two ways off it. */
function Page({ active, onDiscard }: { active: boolean; onDiscard: () => void }) {
  const navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <UnsavedChangesGuard active={active} onDiscard={onDiscard} />
      <div data-testid="where">{location.pathname + location.search}</div>
      <button type="button" onClick={() => navigate("/settings?section=builtin&leaf=tools")}>
        other leaf
      </button>
      <button type="button" onClick={() => navigate("/chat")}>
        chat
      </button>
    </>
  );
}

function renderPage(active: boolean, onDiscard = vi.fn()) {
  render(
    <I18nProvider>
      <BrowserRouter>
        <Page active={active} onDiscard={onDiscard} />
      </BrowserRouter>
    </I18nProvider>,
  );
  return onDiscard;
}

const here = () => screen.getByTestId("where").textContent;

beforeEach(() => {
  useAppStore.setState({ settings: DEFAULT_SETTINGS });
  window.history.replaceState({}, "", "/settings?section=agent&leaf=advanced");
});

afterEach(async () => {
  cleanup();
  // jsdom walks its session history on a timer: let it land before the next
  // test builds its own entries.
  await new Promise((resolve) => setTimeout(resolve, 30));
  vi.clearAllMocks();
});

describe("UnsavedChangesGuard", () => {
  it("asks before another settings page and keeps the form on «stay»", async () => {
    const user = userEvent.setup();
    const onDiscard = renderPage(true);

    await user.click(screen.getByRole("button", { name: "other leaf" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(here()).toBe("/settings?section=agent&leaf=advanced");

    await user.click(screen.getByRole("button", { name: "Stay" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(here()).toBe("/settings?section=agent&leaf=advanced");
    expect(onDiscard).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "other leaf" }));
    await user.click(screen.getByRole("button", { name: "Leave without saving" }));
    expect(onDiscard).toHaveBeenCalledOnce();
    await waitFor(() => expect(here()).toBe("/settings?section=builtin&leaf=tools"));
  });

  it("asks before returning to the chat", async () => {
    const user = userEvent.setup();
    renderPage(true);

    await user.click(screen.getByRole("button", { name: "chat" }));
    await user.click(screen.getByRole("button", { name: "Leave without saving" }));
    await waitFor(() => expect(here()).toBe("/chat"));
  });

  it("lets the navigation through when the form is clean", async () => {
    const user = userEvent.setup();
    renderPage(false);

    await user.click(screen.getByRole("button", { name: "chat" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(here()).toBe("/chat"));
  });

  it("raises the browser's own dialog on F5 while there are edits", () => {
    renderPage(true);
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it("asks on the browser's Back button and re-arms after «stay»", async () => {
    // A real page behind the settings one: Back has somewhere to go.
    window.history.pushState({}, "", "/chat");
    window.history.pushState({}, "", "/settings?section=agent&leaf=advanced");
    const user = userEvent.setup();
    const onDiscard = renderPage(true);

    window.history.back();
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    expect(here()).toBe("/settings?section=agent&leaf=advanced");

    await user.click(screen.getByRole("button", { name: "Stay" }));
    expect(here()).toBe("/settings?section=agent&leaf=advanced");
    expect(onDiscard).not.toHaveBeenCalled();

    window.history.back();
    await waitFor(() => expect(screen.getByRole("dialog")).toBeTruthy());
    await user.click(screen.getByRole("button", { name: "Leave without saving" }));
    expect(onDiscard).toHaveBeenCalledOnce();
    await waitFor(() => expect(here()).toBe("/chat"));
  });
});
