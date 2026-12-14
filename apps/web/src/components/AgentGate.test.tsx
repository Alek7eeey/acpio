// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import type { AdapterMetaDto } from "@acpio/shared";
import { I18nProvider } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import { AgentGate, AgentOfflineWarning } from "./AgentGate";

function adapter(id: string, label: string): AdapterMetaDto {
  return {
    id,
    label,
    enabled: true,
    commandField: "",
    argsField: "",
    defaultCommand: "",
    defaultArgs: [],
    installHint: "",
    restoreMode: "resume",
    parameterizedModelPicker: false,
    subagentStreaming: false,
    cloudCatalog: false,
    defaultModes: [],
    subagentToolKinds: [],
  };
}

const CURSOR = adapter("cursor", "Cursor CLI");
const OMP = adapter("omp", "OMP CLI");
const BUILTIN = adapter("builtin", "Built-in");

function renderGate() {
  return render(
    <I18nProvider>
      <AgentGate />
    </I18nProvider>,
  );
}

function renderWarning() {
  return render(
    <I18nProvider>
      <AgentOfflineWarning />
    </I18nProvider>,
  );
}

afterEach(() => {
  vi.useRealTimers();
  localStorage.removeItem("acpio.agentGateTransferSeen.v1");
  useAppStore.setState({
    adapters: [],
    agentAvailability: {},
    agentProbing: {},
    agentOfflineWarning: [],
  });
  cleanup();
});

describe("AgentGate", () => {
  it("lists every harness, with the built-in agent green whatever its probe said", () => {
    useAppStore.setState({
      adapters: [CURSOR, OMP, BUILTIN],
      agentAvailability: { cursor: false, omp: false, builtin: false },
      agentProbing: {},
    });
    renderGate();

    expect(screen.getByText("Cursor CLI")).toBeTruthy();
    expect(screen.getByText("OMP CLI")).toBeTruthy();
    // The in-process harness runs inside the server: no CLI probe speaks for it.
    expect(screen.getByText("Built-in")).toBeTruthy();
    expect(screen.getAllByText("online")).toHaveLength(1);
    expect(screen.getAllByText("offline")).toHaveLength(2);
  });

  it("enables Continue once the listed harnesses settle, without waiting on the built-in probe", () => {
    useAppStore.setState({
      adapters: [CURSOR, BUILTIN],
      agentAvailability: { cursor: true, builtin: null },
      agentProbing: { builtin: true },
    });
    renderGate();

    const continueButton = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(continueButton.disabled).toBe(false);
  });

  it("shows a built-in-only install as already green, with nothing to wait for", () => {
    useAppStore.setState({ adapters: [BUILTIN], agentAvailability: {}, agentProbing: {} });
    renderGate();

    expect(screen.getByText("Built-in")).toBeTruthy();
    expect(screen.getByText("online")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  it("offers another install's settings file on the first screen", () => {
    useAppStore.setState({ adapters: [BUILTIN], agentAvailability: {}, agentProbing: {} });
    renderGate();

    expect(screen.getByText("Move your settings over")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Choose a settings file/ })).toBeTruthy();
  });

  it("drops the settings-file control once the first run is behind", () => {
    useAppStore.getState().dismissAgentGate();
    useAppStore.setState({ adapters: [BUILTIN], agentAvailability: {}, agentProbing: {} });
    renderGate();

    expect(screen.getByText("Built-in")).toBeTruthy();
    expect(screen.queryByText("Move your settings over")).toBeNull();
  });

  it("lets the reader go on when the check outlives its budget, and says why", () => {
    vi.useFakeTimers();
    useAppStore.setState({
      adapters: [CURSOR, BUILTIN],
      agentAvailability: { builtin: null },
      agentProbing: { cursor: true, builtin: true },
    });
    renderGate();

    const continueButton = screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement;
    expect(continueButton.disabled).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(6000);
    });

    expect(screen.getByRole("status").textContent).toMatch(/in the background/);
    expect(
      (screen.getByRole("button", { name: "Continue" }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });
});

describe("AgentOfflineWarning", () => {
  it("ignores the built-in agent in the went-offline list", () => {
    useAppStore.setState({ adapters: [CURSOR, BUILTIN], agentOfflineWarning: ["builtin"] });
    renderWarning();

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("still reports an external harness that went offline", () => {
    useAppStore.setState({ adapters: [CURSOR, BUILTIN], agentOfflineWarning: ["cursor"] });
    renderWarning();

    expect(screen.getByText("Cursor CLI")).toBeTruthy();
    expect(screen.queryByText("Built-in")).toBeNull();
  });
});
