import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  BUILD_INFO,
  CHAT_TITLE_MAX_LEN_MAX,
  CHAT_TITLE_MAX_LEN_MIN,
  CHAT_TREE_RECENT_LIMIT_MAX,
  CUSTOM_AGENT_ID_RE,
  DEFAULT_CHAT_CHIP_OPTIONS,
  DEFAULT_SETTINGS,
  DEFAULT_EDITOR_KEYS,
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  effectiveHotkeys,
  type HotkeyAction,
  migrateModelParamValues,
  mergeChatChipOptions,
  normalizeChatTitleMaxLen,
  normalizeChatTreeRecentLimit,
  normalizeCustomAgentId,
  normalizeCustomAgents,
  SHELL_SESSION_PROVIDER,
  type AdapterMetaDto,
  type AdapterRestoreMode,
  type AgentProvider,
  type AppSettings,
  type BuiltinKeyMode,
  type BuiltinProviderConfig,
  type BuiltinProviderKind,
  BUILTIN_PROVIDER_KIND_NAMES,
  BUILTIN_PROVIDER_KINDS,
  BUILTIN_PROVIDER_PRESETS,
  builtinProviderTemplate,
  hasBuiltinProviderLimits,
  normalizeBuiltinProviderKind,
  type BuiltinSubagentsSetting,
  type ChatActionId,
  type ChatComposerButtonId,
  type ChatHeaderIconId,
  type ChatMetaChipId,
  type ChatTreeElementId,
  type ChatTreeMenuId,
  type CustomAgentSpec,
  type BuiltinSkillDto,
  type DiagnosticsDumpMeta,
  type WireLogMode,
  type WireLogStatusDto,
  type SkillMode,
  type McpServerConfig,
  type ModelOption,
  type ModelParamDto,
  type PluginProviderOverride,
  type PluginEntryConfig,
  type PluginsCheckDto,
  type PluginsStateDto,
  DEFAULT_MCP_PROJECT_FILES,
  DEFAULT_BUILTIN_SKILL_PATHS,
  DEFAULT_BUILTIN_PROJECT_RULES,
  DEFAULT_IGNORE_FILES,
  DEFAULT_BUILTIN_SUBAGENTS,
  builtinModelValue,
  BUILTIN_MAX_OUTPUT_TOKENS_MAX,
  BUILTIN_THINKING_LIMIT_MAX,
  BUILTIN_TURN_RETRY_ATTEMPTS_MIN,
  BUILTIN_TURN_RETRY_ATTEMPTS_MAX,
  BUILTIN_COMPACTION_THRESHOLD_PERCENT_MIN,
  BUILTIN_COMPACTION_THRESHOLD_PERCENT_MAX,
  BUILTIN_KEEP_RECENT_PERCENT_MIN,
  BUILTIN_KEEP_RECENT_PERCENT_MAX,
  BUILTIN_MAX_SUMMARY_TOKENS_MAX,
  BUILTIN_PRUNE_TOOL_RESULTS_KEEP_LAST_MAX,
  BUILTIN_BASH_TIMEOUT_SEC_MIN,
  BUILTIN_BASH_TIMEOUT_SEC_MAX,
  normalizeBuiltinBashTimeoutSec,
  normalizeBuiltinKeyMode,
  normalizeBuiltinMaxOutputTokens,
  normalizeBuiltinThinkingLimit,
  normalizeBuiltinTurnRetryAttempts,
  normalizeBuiltinCompactionThresholdPercent,
  normalizeBuiltinKeepRecentPercent,
  normalizeBuiltinMaxSummaryTokens,
  normalizeBuiltinOffloadToolResultTokens,
  normalizeBuiltinPruneToolResultsKeepLast,
  BUILTIN_PRESET_MAX,
  builtinPresetProviderId,
  type BuiltinPresetSpec,
  builtinMcpServers,
  hasPlaywrightMcp,
  mcpServerEndpoint,
  playwrightMcpServer,
  pushRecentModel,
} from "@acpio/shared";
import { formatArgs, formatEnvLines, parseEnvLines, splitArgs } from "../lib/argsInput";
import { COMPOSER_MODES, COMPOSER_MODE_LABEL_KEY } from "../lib/composerMode";
import { HotkeyInput } from "../components/HotkeyInput";
import { api } from "../lib/api";
import { RESTART_TIMEOUT, RESTART_UNCHANGED, useAppUpdate } from "../lib/appUpdate";
import { SubagentsEditor } from "../components/SubagentsEditor";
import {
  builtinLeafLabel,
  getSettingsTree,
  parseSettingsSearch,
  settingsPath,
  type SettingsSection,
  type SettingsLeaf,
} from "../lib/settingsNav";
import { highlightText, matchAny, SearchGate, SettingsSearchProvider, settingsSearchIndex, useSettingsSearch } from "../lib/settingsSearch";
import { useT } from "../lib/i18n";
import { cachedModelsFor, useAppStore } from "../lib/store";
import { ModelPicker } from "../components/ModelPicker";
import { BuiltinApiKeysEditor } from "../components/BuiltinApiKeysEditor";
import { BuiltinHeadersEditor } from "../components/BuiltinHeadersEditor";
import { BuiltinModelsEditor } from "../components/BuiltinModelsEditor";
import { BuiltinProviderLimits } from "../components/BuiltinProviderLimits";
import { OptionPicker } from "../components/OptionPicker";
import { CheckList, type CheckListRow } from "../components/CheckList";
import { PathPickField, PickButton } from "../components/PathPickField";
import { SettingRow, SettingTable, SettingsCategoryProvider, Toggle } from "../components/SettingRow";
import { getDiagnosticsDump, submitDiagnosticsDump } from "../lib/diagnostics";
import { startReadAloud, stopReadAloud } from "../lib/tts";
import { applyAppearance } from "../lib/appearance";
import { DARK_SCHEMES, LIGHT_SCHEMES, SYSTEM_SWATCH } from "../lib/themeSchemes";
import { showToast } from "../lib/toast";
import { truncateSessionTitle } from "../lib/sessionTitle";
import { mcpEnvConfigDraft, mcpRemoteConfigDraft, mcpTypeMessageKey, normalizeMcpDraft } from "../lib/mcpUi";
import { McpServerForm } from "../components/McpServerForm";
import { UnsavedChangesGuard } from "../components/UnsavedChangesGuard";
import styles from "./SettingsPage.module.css";

/** A JSON object from a form field, or null while the text is not one (yet). */
function parseJsonObjectText(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Settings fields that hold an API key (adapter-declared + shared LLM keys). */
type ApiKeyField = "cursorApiKey";

/** Dumps rendered in one go; the wheel down the list asks for the next page. */
const DIAG_DUMPS_PAGE = 30;

/**
 * Tone of a dump's reason chip: a crash reads red, a dump taken by hand blue,
 * anything else stays neutral — the same grey for fifty rows is not a warning.
 */
function diagReasonTone(reason: string): string {
  if (/error|crash|fail/i.test(reason)) return styles.diagReasonBad;
  if (/manual|report|user/i.test(reason)) return styles.diagReasonAccent;
  return "";
}

/** Row-sized size label: whole KB below a megabyte, one decimal of MB above it. */
function diagSizeLabel(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  return `${Math.round(kb / 102.4) / 10} MB`;
}

/**
 * Fields this form's Save is not the gate for: the agent is bound via Connect,
 * theme/locale are toggled from the shell, and a model default is applied and
 * saved live by the picker (the model page also seeds one from the provider
 * catalog on open) — counting them would keep the button lit and make an
 * untouched model page ask «changes may be lost» on the way out.
 */
const SAVE_GATED_OMIT = new Set([
  "defaultProvider",
  "theme",
  "locale",
  "defaultModel",
  "defaultModelParams",
  "defaultModelByProvider",
  "defaultModelParamsByProvider",
  "modelParamsByProviderModel",
  "recentModelsByProvider",
  "favoriteModelsByProvider",
]);

/**
 * Text of the settings the page's Save persists, keys sorted: two payloads
 * built differently compare equal, so a page nothing has been edited on reads
 * as unchanged.
 */
function saveGatedSnapshot(form: AppSettings): string {
  const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stable);
    if (value && typeof value === "object") {
      const row = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.keys(row)
          .sort()
          .map((key) => [key, stable(row[key])]),
      );
    }
    return value;
  };
  const fields = form as unknown as Record<string, unknown>;
  return JSON.stringify(
    stable(
      Object.fromEntries(
        Object.keys(fields)
          .filter((key) => !SAVE_GATED_OMIT.has(key))
          .sort()
          .map((key) => [key, fields[key]]),
      ),
    ),
  );
}

/** Editable form state for one user-defined ACP agent (args/env as text). */
type CustomAgentDraft = {
  id: string;
  label: string;
  command: string;
  argsText: string;
  envText: string;
  binaryDirsText: string;
  restoreMode: AdapterRestoreMode;
  parameterizedModelPicker: boolean;
  subagentStreaming: boolean;
  cloudCatalog: boolean;
  /** True once the id was edited by hand — stop deriving it from the label. */
  idTouched: boolean;
};

/** Last Test result for a custom agent (spawn + initialize + session/new). */
type CustomAgentTest = {
  id: string;
  ok: boolean;
  message: string;
  models: number;
  modes: number;
};

/** Canonical display order for composer chips. */
const CHAT_CHIP_ORDER: ChatMetaChipId[] = [
  "promptMode",
  "folder",
  "board",
  "gitBranch",
  "gitChanges",
  "mcp",
  "context",
  "console",
  "bgJobs",
];
const CHAT_TREE_MENU_ORDER: ChatTreeMenuId[] = ["rename", "move", "export", "share", "delete"];
const CHAT_COMPOSER_ORDER: ChatComposerButtonId[] = ["attach", "mic", "model", "mode"];
const CHAT_HEADER_ICON_ORDER: ChatHeaderIconId[] = ["lang", "install", "theme"];
const CHAT_TREE_ELEMENT_ORDER: ChatTreeElementId[] = ["pin", "archive", "more"];
const CHAT_ACTION_ORDER: ChatActionId[] = [
  "copy",
  "edit",
  "like",
  "dislike",
  "share",
  "regenerate",
  "readAloud",
];

/** Header height bounds, px — the same the server heals to. */
const CHAT_HEADER_HEIGHT_MIN = 40;
const CHAT_HEADER_HEIGHT_MAX = 72;

function clampChatHeaderHeight(value: number | undefined): number {
  return Math.min(
    CHAT_HEADER_HEIGHT_MAX,
    Math.max(CHAT_HEADER_HEIGHT_MIN, Math.round(value ?? DEFAULT_SETTINGS.chatHeaderHeight)),
  );
}

/** One row of the hotkey table: what it does on the left, its keys on the right. */
type HotkeyTableRow = { id: string; label: string; hint?: string; control: ReactNode };
type HotkeyTableGroup = {
  id: string;
  title: string;
  /** What the whole group is about — under its own name, in smaller type. */
  hint?: string;
  rows: HotkeyTableRow[];
};

/**
 * The keyboard-shortcuts editor, laid out the way VS Code's is: one table with
 * a header, a row per command and the keys in their own column on the right.
 * A group is a header row of that table rather than a block of its own, so the
 * keys of every group sit on one vertical line down the page.
 *
 * A settings search filters the rows here, like `SettingRow` does for the rest
 * of the app: a row matches on its name and its description, and a group with
 * nothing left in it takes its header with it.
 */
function HotkeyTable({ groups }: { groups: HotkeyTableGroup[] }) {
  const t = useT();
  const { active, matches, highlight } = useSettingsSearch();
  return (
    <table className={styles.hotkeyTable}>
      <thead>
        <tr>
          <th scope="col">{t("settings.hotkeyColumnAction")}</th>
          <th scope="col" className={styles.hotkeyColumnKey}>
            {t("settings.hotkeyColumnKeys")}
          </th>
        </tr>
      </thead>
      {groups.map((group) => {
        const rows = active
          ? group.rows.filter((row) => matches(`${row.label} ${row.hint ?? ""}`))
          : group.rows;
        if (rows.length === 0) return null;
        return (
          <tbody key={group.id}>
            <tr className={styles.hotkeyGroup}>
              <th colSpan={2}>
                <span className={styles.hotkeyGroupName}>{highlight(group.title)}</span>
                {group.hint ? (
                  <span className={styles.hotkeyGroupHint}>{highlight(group.hint)}</span>
                ) : null}
              </th>
            </tr>
            {rows.map((row) => (
              <tr key={row.id} className={styles.hotkeyRow}>
                <td>
                  <div className={styles.hotkeyName}>{highlight(row.label)}</div>
                  {row.hint ? (
                    <div className={styles.hotkeyHint}>{highlight(row.hint)}</div>
                  ) : null}
                </td>
                <td className={styles.hotkeyCell}>{row.control}</td>
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

/** One path per line, trimmed, blanks dropped. */
function parsePathLines(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

/** The app's phone layout (< 900px): rows and controls take finger size. */
function usePhoneLayout(): boolean {
  const query = "(max-width: 899px)";
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === "undefined" || !window.matchMedia) return () => {};
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () =>
      typeof window !== "undefined" && !!window.matchMedia && window.matchMedia(query).matches,
    () => false,
  );
}

/** An enumerated setting: VS Code keeps the choice in a compact dropdown. */
function ChoiceRow<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
  layout = "inline",
}: {
  label: string;
  hint?: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onChange: (value: T) => void;
  /** `row`: the picker sits in the right column, as in the chat settings. */
  layout?: "inline" | "row";
}) {
  const phone = usePhoneLayout();
  return (
    <SettingRow label={label} hint={hint} layout={layout}>
      <OptionPicker
        variant="block"
        // A whole column has room for the field a picker usually is; the tiny
        // trigger is for the dense list of the old one-column page.
        dense={layout === "inline" && !phone}
        placement="down"
        menuTitle={label}
        value={value}
        onChange={(v) => onChange(v as T)}
        options={options.map(([id, text]) => ({ value: id, label: text }))}
      />
    </SettingRow>
  );
}

/** A check-list setting: every option is a box in a compact table. Unticking a
 *  box only flips it — the row keeps its place; `reorder` gives each checked
 *  row the arrow pair that steps it past its checked neighbour. */
function CheckListSetting<T extends string>({
  order,
  current,
  labels,
  reorder = false,
  onChange,
}: {
  order: readonly T[];
  current: readonly T[] | undefined;
  labels: ReadonlyArray<readonly [T, string]>;
  reorder?: boolean;
  onChange: (next: T[]) => void;
}) {
  const enabled = (current ?? []).filter(
    (id, index, list) => order.includes(id) && list.indexOf(id) === index,
  );
  const labelOf = (id: T) => labels.find(([key]) => key === id)?.[1] ?? id;
  // A reorderable list keeps one order for checked and unchecked rows alike:
  // rebuilding it from the checked ids made an unticked row jump below them.
  const [slots, setSlots] = useState<T[]>(() => [
    ...enabled,
    ...order.filter((id) => !enabled.includes(id)),
  ]);
  if (reorder) {
    const inSlots = slots.filter((id) => enabled.includes(id));
    if (inSlots.length !== enabled.length || inSlots.some((id, i) => id !== enabled[i])) {
      setSlots([...enabled, ...order.filter((id) => !enabled.includes(id))]);
    }
  }
  const rows: CheckListRow[] = (reorder ? slots : order).map((id) => {
    const checked = enabled.includes(id);
    const index = enabled.indexOf(id);
    return {
      id,
      label: labelOf(id),
      checked,
      move: reorder && checked ? { up: index > 0, down: index < enabled.length - 1 } : undefined,
    };
  });
  const toggle = (id: string) => {
    const key = id as T;
    const next = enabled.includes(key)
      ? enabled.filter((x) => x !== key)
      : reorder
        ? slots.filter((x) => x === key || enabled.includes(x))
        : [...enabled, key];
    onChange(next);
  };
  const move = (id: string, direction: -1 | 1) => {
    const key = id as T;
    const from = enabled.indexOf(key);
    const to = from + direction;
    if (from < 0 || to < 0 || to >= enabled.length) return;
    const other = enabled[to]!;
    const next = [...enabled];
    [next[from], next[to]] = [next[to]!, next[from]!];
    setSlots(slots.map((x) => (x === key ? other : x === other ? key : x)));
    onChange(next);
  };
  /** A dropped row takes the place of the row it was dropped on. */
  const reorderTo = (id: string, overId: string) => {
    const from = enabled.indexOf(id as T);
    const to = enabled.indexOf(overId as T);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...enabled];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    setSlots([...next, ...slots.filter((x) => !next.includes(x))]);
    onChange(next);
  };
  return (
    <CheckList
      rows={rows}
      onToggle={toggle}
      onMove={reorder ? move : undefined}
      onReorder={reorder ? reorderTo : undefined}
    />
  );
}

/** A foldable group of settings: the section heading is a disclosure whose
 *  open state shows the table under it. A search query unfolds every group so
 *  a filtered row is never hidden. */
function SettingsBlock({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  const query = useAppStore((s) => s.settingsQuery);
  return (
    <details className={styles.settingsBlock} open={query.trim() ? true : undefined}>
      <summary className={styles.settingsBlockSummary}>
        <svg
          className={styles.settingsBlockChevron}
          width="11"
          height="11"
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden
        >
          <path
            d="M9 6l6 6-6 6"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className={styles.settingsBlockText}>
          <span className={styles.settingsBlockTitle}>{highlightText(title, query)}</span>
          {hint ? (
            <span className={styles.settingsBlockHint}>{highlightText(hint, query)}</span>
          ) : null}
        </span>
      </summary>
      {children}
    </details>
  );
}

/** A caption that splits a long block into its parts. A search drops it: only
 *  the matching rows stay on screen, and a heading over none of them is noise. */
function SettingSubhead({ title }: { title: string }) {
  const { active } = useSettingsSearch();
  if (active) return null;
  return <div className={styles.settingSubhead}>{title}</div>;
}

/** Messages: the buttons under them and the send time. */
function ChatMessagesRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: (key: string, value: unknown) => void;
}) {
  const t = useT();
  return (
    <SettingTable framed>
      <SettingRow
        layout="row-top"
        label={t("settings.chatActions")}
        hint={t("settings.chatActionsHint")}
      >
        <CheckListSetting
          reorder
          order={CHAT_ACTION_ORDER}
          current={form.chatActions}
          labels={[
            ["copy", t("settings.chatActionCopy")],
            ["edit", t("settings.chatActionEdit")],
            ["like", t("settings.chatActionLike")],
            ["dislike", t("settings.chatActionDislike")],
            ["share", t("settings.chatActionShare")],
            ["regenerate", t("settings.chatActionRegenerate")],
            ["readAloud", t("settings.chatActionReadAloud")],
          ]}
          onChange={(next) => patch("chatActions", next)}
        />
      </SettingRow>
      <SettingRow
        layout="row"
        label={t("settings.chatShowMessageTime")}
        hint={t("settings.chatShowMessageTimeHint")}
      >
        <Toggle
          variant="switch"
          checked={Boolean(form.chatShowMessageTime)}
          onChange={(v) => patch("chatShowMessageTime", v)}
          label={t("settings.chatShowMessageTime")}
        />
      </SettingRow>
    </SettingTable>
  );
}

/** The metadata row under a message: which chips are shown and how each looks. */
function ChatChipsRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: (key: string, value: unknown) => void;
}) {
  const t = useT();
  const saveSettings = useAppStore((s) => s.saveSettings);
  const chipOptions = form.chatChipOptions ?? DEFAULT_CHAT_CHIP_OPTIONS;
  /** Per-chip rows save one field at a time; the patch is merged, not replaced. */
  const patchChipOptions = (patchOptions: Parameters<typeof mergeChatChipOptions>[1]) => {
    const next = mergeChatChipOptions(chipOptions, patchOptions);
    patch("chatChipOptions", next);
    void saveSettings({ chatChipOptions: next });
  };
  return (
    <SettingTable framed>
      <SettingRow
        layout="row-top"
        label={t("settings.chatMetaChips")}
        hint={t("settings.chatMetaChipsHint")}
      >
        <CheckListSetting
          reorder
          order={CHAT_CHIP_ORDER}
          current={form.chatMetaChips}
          labels={[
            ["promptMode", t("settings.chatMetaChipPromptMode")],
            ["folder", t("settings.chatMetaChipFolder")],
            ["board", t("settings.chatMetaChipBoard")],
            ["gitBranch", t("settings.chatMetaChipGitBranch")],
            ["gitChanges", t("settings.chatMetaChipGitChanges")],
            ["mcp", t("settings.chatMetaChipMcp")],
            ["context", t("settings.chatMetaChipContext")],
            ["console", t("settings.chatMetaChipConsole")],
            ["bgJobs", t("settings.chatMetaChipBgJobs")],
          ]}
          onChange={(next) => patch("chatMetaChips", next)}
        />
      </SettingRow>
      <ChoiceRow
        layout="row"
        label={t("settings.chatGitBranchPosition")}
        hint={t("settings.chatGitBranchPositionHint")}
        value={form.chatGitBranchPosition ?? "below"}
        options={[
          ["below", t("settings.chatGitBranchPositionBelow")],
          ["above", t("settings.chatGitBranchPositionAbove")],
        ]}
        onChange={(position) => {
          patch("chatGitBranchPosition", position);
          void saveSettings({ chatGitBranchPosition: position });
        }}
      />
      <SettingSubhead title={t("settings.chatChipsCompress")} />
      <SettingRow layout="row" label={t("settings.chatChipFolder")} hint={t("settings.chatChipFolderHint")}>
        <Toggle
          variant="switch"
          checked={chipOptions.folder.compress}
          onChange={(v) => patchChipOptions({ folder: { compress: v } })}
          label={t("settings.chatChipFolder")}
        />
      </SettingRow>
      <ChoiceRow
        layout="row"
        label={t("settings.chatChipFolderTruncate")}
        hint={t("settings.chatChipFolderTruncateHint")}
        value={chipOptions.folder.truncate}
        options={[
          ["middle", t("settings.chatChipFolderTruncateMiddle")],
          ["end", t("settings.chatChipFolderTruncateEnd")],
        ]}
        onChange={(truncate) => patchChipOptions({ folder: { truncate } })}
      />
      <SettingRow layout="row" label={t("settings.chatChipBranch")} hint={t("settings.chatChipBranchHint")}>
        <Toggle
          variant="switch"
          checked={chipOptions.gitBranch.compress}
          onChange={(v) => patchChipOptions({ gitBranch: { compress: v } })}
          label={t("settings.chatChipBranch")}
        />
      </SettingRow>
      <SettingRow layout="row" label={t("settings.chatChipChanges")} hint={t("settings.chatChipChangesHint")}>
        <Toggle
          variant="switch"
          checked={chipOptions.gitChanges.compress}
          onChange={(v) => patchChipOptions({ gitChanges: { compress: v } })}
          label={t("settings.chatChipChanges")}
        />
      </SettingRow>
      <SettingSubhead title={t("settings.chatChipsContent")} />
      <ChoiceRow
        layout="row"
        label={t("settings.chatChipChangesMetrics")}
        hint={t("settings.chatChipChangesMetricsHint")}
        value={chipOptions.gitChanges.metrics}
        options={[
          ["linesAndFiles", t("settings.chatChipChangesLinesAndFiles")],
          ["lines", t("settings.chatChipChangesLines")],
          ["files", t("settings.chatChipChangesFiles")],
          ["none", t("settings.chatChipChangesNone")],
        ]}
        onChange={(metrics) => patchChipOptions({ gitChanges: { metrics } })}
      />
      <ChoiceRow
        layout="row"
        label={t("settings.chatChipContext")}
        hint={t("settings.chatChipContextHint")}
        value={chipOptions.context.format}
        options={[
          ["usage", t("settings.chatChipContextUsage")],
          ["percent", t("settings.chatChipContextPercent")],
        ]}
        onChange={(format) => patchChipOptions({ context: { format } })}
      />
      <ChoiceRow
        layout="row"
        label={t("settings.consoleChipStyle")}
        hint={t("settings.consoleChipStyleHint")}
        value={form.consoleChipStyle ?? "full"}
        options={[
          ["full", t("settings.consoleChipStyleFull")],
          ["icon", t("settings.consoleChipStyleIcon")],
        ]}
        onChange={(style) => patch("consoleChipStyle", style)}
      />
    </SettingTable>
  );
}

/** The composer: sending, input history, its buttons, attachments and files. */
function ChatComposerRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: (key: string, value: unknown) => void;
}) {
  const t = useT();
  const saveSettings = useAppStore((s) => s.saveSettings);
  return (
    <SettingTable framed>
      <SettingRow layout="row" label={t("settings.chatEnterToSend")} hint={t("settings.chatEnterToSendHint")}>
        <Toggle
          variant="switch"
          checked={Boolean(form.chatEnterToSend)}
          onChange={(v) => patch("chatEnterToSend", v)}
          label={t("settings.chatEnterToSend")}
        />
      </SettingRow>
      <SettingRow layout="row" label={t("settings.chatArrowHistory")} hint={t("settings.chatArrowHistoryHint")}>
        <Toggle
          variant="switch"
          checked={form.chatArrowHistory !== false}
          onChange={(v) => patch("chatArrowHistory", v)}
          label={t("settings.chatArrowHistory")}
        />
      </SettingRow>
      <SettingRow
        layout="row-top"
        label={t("settings.chatComposerButtons")}
        hint={t("settings.chatComposerButtonsHint")}
      >
        <CheckListSetting
          order={CHAT_COMPOSER_ORDER}
          current={form.chatComposerButtons}
          labels={[
            ["attach", t("settings.chatComposerBtnAttach")],
            ["mic", t("settings.chatComposerBtnMic")],
            ["model", t("settings.chatComposerBtnModel")],
            ["mode", t("settings.chatComposerBtnMode")],
          ]}
          onChange={(next) => patch("chatComposerButtons", next)}
        />
      </SettingRow>
      <ChoiceRow
        layout="row"
        label={t("settings.attachDefaultSource")}
        hint={t("settings.attachDefaultSourceHint")}
        value={form.attachDefaultSource ?? "device"}
        options={[
          ["device", t("settings.attachSourceDevice")],
          ["server", t("settings.attachSourceServer")],
        ]}
        onChange={(source) => {
          patch("attachDefaultSource", source);
          void saveSettings({ attachDefaultSource: source });
        }}
      />
      <ChoiceRow
        layout="row"
        label={t("settings.fileOpenTarget")}
        hint={t("settings.fileOpenTargetHint")}
        value={form.fileOpenTarget ?? "storage"}
        options={[
          ["storage", t("settings.fileOpenStorage")],
          ["editor", t("settings.fileOpenEditor")],
        ]}
        onChange={(target) => {
          patch("fileOpenTarget", target);
          void saveSettings({ fileOpenTarget: target });
        }}
      />
    </SettingTable>
  );
}

/** The chat tree sidebar: its toolbar, buttons, archive section and chat cap. */
function ChatTreeRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: (key: string, value: unknown) => void;
}) {
  const t = useT();
  const saveSettings = useAppStore((s) => s.saveSettings);
  return (
    <SettingTable framed>
      <ChoiceRow
        layout="row"
        label={t("settings.chatToolbarStyle")}
        hint={t("settings.chatToolbarStyleHint")}
        value={form.chatToolbarStyle ?? "classic"}
        options={[
          ["classic", t("settings.chatToolbarStyleClassic")],
          ["minimal", t("settings.chatToolbarStyleMinimal")],
        ]}
        onChange={(style) => patch("chatToolbarStyle", style)}
      />
      <ChoiceRow
        layout="row"
        label={t("settings.chatSearchPlacement")}
        hint={t("settings.chatSearchPlacementHint")}
        value={form.chatSearchPlacement ?? "tree"}
        options={[
          ["tree", t("settings.chatSearchPlacementTree")],
          ["header", t("settings.chatSearchPlacementHeader")],
        ]}
        onChange={(placement) => {
          patch("chatSearchPlacement", placement);
          void saveSettings({ chatSearchPlacement: placement });
        }}
      />
      <SettingRow
        layout="row-top"
        label={t("settings.chatTreeElements")}
        hint={t("settings.chatTreeElementsHint")}
      >
        <CheckListSetting
          order={CHAT_TREE_ELEMENT_ORDER}
          current={form.chatTreeElements}
          labels={[
            ["pin", t("settings.chatTreeElPin")],
            ["archive", t("settings.chatTreeElArchive")],
            ["more", t("settings.chatTreeElMore")],
          ]}
          onChange={(next) => patch("chatTreeElements", next)}
        />
      </SettingRow>
      <SettingRow
        layout="row"
        label={t("settings.chatTreeShowArchive")}
        hint={t("settings.chatTreeShowArchiveHint")}
      >
        <Toggle
          variant="switch"
          checked={form.chatTreeShowArchive !== false}
          onChange={(v) => patch("chatTreeShowArchive", v)}
          label={t("settings.chatTreeShowArchive")}
        />
      </SettingRow>
      <ContextNumberRow
        layout="row"
        label={t("settings.chatTreeRecentLimit")}
        hint={t("settings.chatTreeRecentLimitHint")}
        value={normalizeChatTreeRecentLimit(form.chatTreeRecentLimit)}
        min={0}
        max={CHAT_TREE_RECENT_LIMIT_MAX}
        onCommit={(v) => {
          const next = normalizeChatTreeRecentLimit(v);
          patch("chatTreeRecentLimit", next);
          void saveSettings({ chatTreeRecentLimit: next });
        }}
      />
      <SettingRow
        layout="row-top"
        label={t("settings.chatTreeMenuTitle")}
        hint={t("settings.chatTreeMenuHint")}
      >
        <CheckListSetting
          order={CHAT_TREE_MENU_ORDER}
          current={form.chatTreeMenu}
          labels={[
            ["rename", t("chat.renameSession")],
            ["move", t("chat.newInFolder")],
            ["export", t("chat.exportChat")],
            ["share", t("common.share")],
            ["delete", t("common.delete")],
          ]}
          onChange={(next) => patch("chatTreeMenu", next)}
        />
      </SettingRow>
    </SettingTable>
  );
}

/** The app header: its height and the icons at its right end. */
function ChatHeaderRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: (key: string, value: unknown) => void;
}) {
  const t = useT();
  return (
    <SettingTable framed>
      <ContextNumberRow
        layout="row"
        label={t("settings.chatHeaderHeight")}
        hint={t("settings.chatHeaderHeightHint")}
        value={clampChatHeaderHeight(form.chatHeaderHeight)}
        min={CHAT_HEADER_HEIGHT_MIN}
        max={CHAT_HEADER_HEIGHT_MAX}
        onCommit={(v) => patch("chatHeaderHeight", clampChatHeaderHeight(v))}
      />
      <SettingRow
        layout="row-top"
        label={t("settings.chatHeaderIcons")}
        hint={t("settings.chatHeaderIconsHint")}
      >
        <CheckListSetting
          order={CHAT_HEADER_ICON_ORDER}
          current={form.chatHeaderIcons}
          labels={[
            ["lang", t("settings.chatHeaderIconLang")],
            ["install", t("settings.chatHeaderIconInstall")],
            ["theme", t("settings.chatHeaderIconTheme")],
          ]}
          onChange={(next) => patch("chatHeaderIcons", next)}
        />
      </SettingRow>
    </SettingTable>
  );
}

/** Two chats side by side in the workspace. */
function ChatLayoutRows({
  form,
  persistChatSplit,
}: {
  form: AppSettings;
  persistChatSplit: (value: boolean) => void;
}) {
  const t = useT();
  return (
    <SettingTable framed>
      <SettingRow layout="row" label={t("settings.chatSplit")} hint={t("settings.chatSplitHint")}>
        <Toggle
          variant="switch"
          checked={form.chatSplit !== false}
          onChange={persistChatSplit}
          label={t("settings.chatSplit")}
        />
      </SettingRow>
    </SettingTable>
  );
}

/**
 * Model-written chat titles. The switch needs a built-in endpoint to talk to:
 * without one the feature cannot run, so the row is disabled and the note says
 * exactly why instead of failing silently on the first message.
 */
function ChatTitleRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: (key: string, value: unknown) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const builtinReady = form.builtinProviders.some(
    (p) => p.enabled !== false && p.url && p.models.some((m) => m.enabled !== false),
  );
  const models = form.builtinProviders.flatMap((provider) =>
    provider.enabled !== false && provider.url
      ? provider.models
          .filter((m) => m.enabled !== false)
          .map((m) => ({
            value: builtinModelValue(provider.id, m.id),
            label: m.label,
            hint: form.builtinProviders.length > 1 ? provider.name : undefined,
          }))
      : [],
  );
  return (
    <SettingTable framed>
      <SettingRow
        layout="row"
        label={t("settings.chatAutoTitle")}
        hint={t("settings.chatAutoTitleHint")}
        terms={[t("settings.chatAutoTitle"), t("settings.chatAutoTitleHint")]}
      >
        <Toggle
          variant="switch"
          // Default reads on only while the feature can actually run: with no
          // endpoint to call, the stored default must show as off, not as a
          // checked switch that never fires.
          checked={Boolean(form.chatAutoTitle) && builtinReady}
          disabled={!builtinReady}
          onChange={(v) => patch("chatAutoTitle", v)}
          label={t("settings.chatAutoTitle")}
        />
      </SettingRow>
      <SettingRow
        layout="row"
        label={t("settings.chatAutoTitleModel")}
        hint={t("settings.chatAutoTitleModelHint")}
        terms={[t("settings.chatAutoTitleModel"), t("settings.chatAutoTitleModelHint")]}
      >
        <OptionPicker
          variant="block"
          placement="down"
          menuTitle={t("settings.chatAutoTitleModel")}
          disabled={!builtinReady}
          value={form.chatTitleModel || "auto"}
          onChange={(v) => patch("chatTitleModel", v)}
          options={[
            { value: "auto", label: t("settings.chatAutoTitleModelAuto") },
            ...models,
          ]}
        />
      </SettingRow>
      <ContextNumberRow
        layout="row"
        label={t("settings.chatTitleMaxLen")}
        hint={t("settings.chatTitleMaxLenHint")}
        disabled={!builtinReady}
        value={normalizeChatTitleMaxLen(form.chatTitleMaxLen)}
        min={CHAT_TITLE_MAX_LEN_MIN}
        max={CHAT_TITLE_MAX_LEN_MAX}
        onCommit={(v) => patch("chatTitleMaxLen", normalizeChatTitleMaxLen(v))}
      />
      {!builtinReady ? (
        <div className={styles.chatTitleNote}>
          <p>{t("settings.chatAutoTitleNeedsBuiltin")}</p>
          <button
            type="button"
            className={styles.secondaryBtn}
            // The missing piece is an endpoint and its models: open that group.
            onClick={() => navigate(settingsPath("builtin", "providers"))}
          >
            {t("settings.chatAutoTitleOpenBuiltin")}
          </button>
        </div>
      ) : null}
    </SettingTable>
  );
}

/** One bounded number field of the built-in agent's context knobs. The raw
 *  text is kept while typing so a half-erased value ("1" of "12") is not
 *  force-corrected; the parent heals the committed number. */
function ContextNumberRow({
  label,
  hint,
  value,
  min,
  max,
  disabled,
  onCommit,
  layout = "inline",
}: {
  label: string;
  hint: string;
  value: number;
  min: number;
  max: number;
  disabled?: boolean;
  onCommit: (value: number) => void;
  layout?: "inline" | "row";
}) {
  const [raw, setRaw] = useState(String(value));
  useEffect(() => {
    setRaw(String(value));
  }, [value]);
  return (
    <SettingRow label={label} hint={hint} layout={layout}>
      <input
        type="number"
        className={styles.numberInput}
        min={min}
        max={max}
        step={1}
        inputMode="numeric"
        value={raw}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => {
          const text = e.target.value;
          setRaw(text);
          if (text.trim() === "") return;
          const parsed = Number(text);
          if (!Number.isFinite(parsed)) return;
          onCommit(parsed);
        }}
        onBlur={() => setRaw(String(value))}
      />
    </SettingRow>
  );
}

/** Context-window knobs of the built-in agent: what a pass does, when it fires,
 *  how much stays verbatim, how long a digest may be, and how much `read`/`grep`
 *  output is masked before any of that. */
function BuiltinContextRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}) {
  const t = useT();
  const saveSettings = useAppStore((s) => s.saveSettings);
  const commit = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    patch(key, value);
    void saveSettings({ [key]: value });
  };
  return (
    <SettingTable>
      <SettingRow
        label={t("settings.builtinContextMode")}
        hint={t("settings.builtinContextModeHint")}
      >
        <div className={styles.actionChips}>
          {(
            [
              ["summary", t("settings.builtinContextModeSummary")],
              ["prune", t("settings.builtinContextModePrune")],
              ["off", t("settings.builtinContextModeOff")],
            ] as const
          ).map(([id, label]) => {
            const on = (form.builtinContextMode ?? "summary") === id;
            return (
              <button
                key={id}
                type="button"
                className={`${styles.actionChip}${on ? ` ${styles.actionChipOn}` : ""}`}
                aria-pressed={on}
                onClick={() => commit("builtinContextMode", id)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </SettingRow>

      <ContextNumberRow
        label={t("settings.builtinCompactionThresholdPercent")}
        hint={t("settings.builtinCompactionThresholdPercentHint")}
        value={form.builtinCompactionThresholdPercent ?? 80}
        min={BUILTIN_COMPACTION_THRESHOLD_PERCENT_MIN}
        max={BUILTIN_COMPACTION_THRESHOLD_PERCENT_MAX}
        onCommit={(v) =>
          commit(
            "builtinCompactionThresholdPercent",
            normalizeBuiltinCompactionThresholdPercent(v),
          )
        }
      />

      <ContextNumberRow
        label={t("settings.builtinKeepRecentPercent")}
        hint={t("settings.builtinKeepRecentPercentHint")}
        value={form.builtinKeepRecentPercent ?? 20}
        min={BUILTIN_KEEP_RECENT_PERCENT_MIN}
        max={BUILTIN_KEEP_RECENT_PERCENT_MAX}
        onCommit={(v) => commit("builtinKeepRecentPercent", normalizeBuiltinKeepRecentPercent(v))}
      />

      <ContextNumberRow
        label={t("settings.builtinMaxSummaryTokens")}
        hint={t("settings.builtinMaxSummaryTokensHint")}
        value={form.builtinMaxSummaryTokens ?? 16_384}
        min={0}
        max={BUILTIN_MAX_SUMMARY_TOKENS_MAX}
        onCommit={(v) => commit("builtinMaxSummaryTokens", normalizeBuiltinMaxSummaryTokens(v))}
      />

      <ContextNumberRow
        label={t("settings.builtinPruneToolResultsKeepLast")}
        hint={t("settings.builtinPruneToolResultsKeepLastHint")}
        value={form.builtinPruneToolResultsKeepLast ?? 3}
        min={0}
        max={BUILTIN_PRUNE_TOOL_RESULTS_KEEP_LAST_MAX}
        onCommit={(v) =>
          commit("builtinPruneToolResultsKeepLast", normalizeBuiltinPruneToolResultsKeepLast(v))
        }
      />

      <SettingRow
        label={t("settings.builtinPruneReasoning")}
        hint={t("settings.builtinPruneReasoningHint")}
      >
        <div className={styles.actionChips}>
          {(
            [
              ["keep", t("settings.builtinPruneReasoningKeep")],
              ["before-last-message", t("settings.builtinPruneReasoningBeforeLast")],
              ["drop", t("settings.builtinPruneReasoningDrop")],
            ] as const
          ).map(([id, label]) => {
            const on = (form.builtinPruneReasoning ?? "keep") === id;
            return (
              <button
                key={id}
                type="button"
                className={`${styles.actionChip}${on ? ` ${styles.actionChipOn}` : ""}`}
                aria-pressed={on}
                onClick={() => commit("builtinPruneReasoning", id)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </SettingRow>

      <SettingRow
        label={t("settings.builtinRespectReasoningHistory")}
        hint={t("settings.builtinRespectReasoningHistoryHint")}
      >
        <Toggle
          checked={form.builtinRespectReasoningHistory !== false}
          onChange={(v) => commit("builtinRespectReasoningHistory", v)}
          label={t("settings.builtinRespectReasoningHistory")}
        />
      </SettingRow>

      <ContextNumberRow
        label={t("settings.builtinOffloadToolResultTokens")}
        hint={t("settings.builtinOffloadToolResultTokensHint")}
        value={form.builtinOffloadToolResultTokens ?? 4_000}
        min={0}
        max={BUILTIN_MAX_SUMMARY_TOKENS_MAX}
        onCommit={(v) =>
          commit("builtinOffloadToolResultTokens", normalizeBuiltinOffloadToolResultTokens(v))
        }
      />
    </SettingTable>
  );
}

/**
 * Presets of the built-in agent (Settings → Built-in agent): named patches over
 * its knobs, each registered as an agent of its own — "Built-in" and
 * "Built-in (Fast)" stand side by side in every picker, the board's new-task
 * form included. A knob left empty inherits the value set above, so a preset
 * only says what it is about. The model is the ordinary per-harness default of
 * its provider id, which is why it lives in `defaultModelByProvider`.
 */
function BuiltinPresetsRows({
  form,
  patch,
}: {
  form: AppSettings;
  patch: <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => void;
}) {
  const t = useT();
  const saveSettings = useAppStore((s) => s.saveSettings);
  const adapters = useAppStore((s) => s.adapters);
  const presets = form.builtinPresets ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  /** Raw text of the number fields while the user types (a half-erased value
   *  must not be force-corrected under the cursor). */
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const commitPresets = (next: BuiltinPresetSpec[]) => {
    patch("builtinPresets", next);
    void saveSettings({ builtinPresets: next });
  };

  const saveModel = (provider: AgentProvider, value: string) => {
    const next = { ...(form.defaultModelByProvider ?? {}) };
    if (value) next[provider] = value;
    else delete next[provider];
    patch("defaultModelByProvider", next);
    void saveSettings({ defaultModelByProvider: next });
  };

  const update = (id: string, change: Partial<BuiltinPresetSpec>) =>
    commitPresets(presets.map((p) => (p.id === id ? { ...p, ...change } : p)));

  const setNumber = (
    preset: BuiltinPresetSpec,
    key: "thinkingLimit" | "maxOutputTokens" | "turnRetryAttempts",
    raw: string,
  ) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      // Undefined is "inherit": the row saves back as absent, not as zero.
      update(preset.id, { [key]: undefined } as Partial<BuiltinPresetSpec>);
      return;
    }
    const value = Number(trimmed);
    if (!Number.isFinite(value)) return;
    update(preset.id, { [key]: value } as Partial<BuiltinPresetSpec>);
  };

  const addPreset = () => {
    if (presets.length >= BUILTIN_PRESET_MAX) return;
    const taken = new Set([...presets.map((p) => p.id), ...adapters.map((a) => a.id)]);
    let n = presets.length + 1;
    let slug = `preset-${n}`;
    while (taken.has(slug) || taken.has(builtinPresetProviderId(slug))) {
      slug = `preset-${++n}`;
    }
    const id = normalizeCustomAgentId(slug);
    commitPresets([
      ...presets,
      { id, label: t("settings.builtinPresetDefaultLabel", { id }) } as BuiltinPresetSpec,
    ]);
    setOpenId(id);
  };

  const removePreset = (id: string) => {
    commitPresets(presets.filter((p) => p.id !== id));
    const provider = builtinPresetProviderId(id);
    if ((form.defaultModelByProvider ?? {})[provider]) saveModel(provider, "");
  };

  // Models the presets may pin, read the way the chat picker reads them.
  const modelOptions = form.builtinProviders.flatMap((provider) =>
    provider.enabled !== false && provider.url
      ? provider.models
          .filter((m) => m.enabled !== false)
          .map((m) => ({
            value: builtinModelValue(provider.id, m.id),
            label: m.label,
            hint: form.builtinProviders.length > 1 ? provider.name : undefined,
          }))
      : [],
  );

  /**
   * One bounded number field; an empty box means "inherit", not "zero". The
   * placeholder is the value being inherited — the field is 88px wide (the
   * number control of every other settings row), so a word would be cut off
   * there and the number also answers "what does this preset run with".
   */
  const numberRow = (
    preset: BuiltinPresetSpec,
    key: "thinkingLimit" | "maxOutputTokens" | "turnRetryAttempts",
    label: string,
    hint: string,
    max: number,
    inherited: number,
  ) => {
    const draftKey = `${preset.id}.${key}`;
    const value = drafts[draftKey] ?? (preset[key] === undefined ? "" : String(preset[key]));
    return (
      <SettingRow label={label} hint={hint}>
        <input
          type="number"
          className={styles.numberInput}
          min={0}
          max={max}
          inputMode="numeric"
          value={value}
          placeholder={String(inherited)}
          aria-label={label}
          onChange={(e) => {
            setDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }));
            setNumber(preset, key, e.target.value);
          }}
          onBlur={() => setDrafts((prev) => ({ ...prev, [draftKey]: value }))}
        />
      </SettingRow>
    );
  };

  /** Tri-state: inherit, allow, block. */
  const booleanRow = (
    preset: BuiltinPresetSpec,
    key: "allowOutsideCwd",
    label: string,
    hint: string,
  ) => (
    <SettingRow label={label} hint={hint}>
      <div className={styles.actionChips}>
        {(
          [
            ["", t("settings.builtinPresetInherit")],
            ["on", t("settings.builtinPresetOn")],
            ["off", t("settings.builtinPresetOff")],
          ] as const
        ).map(([id, chipLabel]) => {
          const on =
            id === "" ? preset[key] === undefined : preset[key] === (id === "on");
          return (
            <button
              key={id || "inherit"}
              type="button"
              className={`${styles.actionChip}${on ? ` ${styles.actionChipOn}` : ""}`}
              aria-pressed={on}
              onClick={() =>
                update(preset.id, {
                  [key]: id === "" ? undefined : id === "on",
                } as Partial<BuiltinPresetSpec>)
              }
            >
              {chipLabel}
            </button>
          );
        })}
      </div>
    </SettingRow>
  );

  return (
    <>
      <p className={styles.hint}>{t("settings.builtinPresetsHint")}</p>
      <div className={styles.providerList}>
        {presets.map((preset) => {
          const provider = builtinPresetProviderId(preset.id);
          const open = openId === preset.id;
          const model = form.defaultModelByProvider?.[provider] ?? "";
          const nameLabel = t("settings.builtinPresetName");
          return (
            <details
              key={preset.id}
              className={styles.providerCard}
              open={open}
              onToggle={(e) => setOpenId(e.currentTarget.open ? preset.id : null)}
            >
              <summary className={styles.providerCardSummary}>
                <span className={styles.providerCardName}>{preset.label}</span>
                <span className={styles.providerCardUrl}>{provider}</span>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    removePreset(preset.id);
                  }}
                  aria-label={`${t("common.delete")} · ${preset.label}`}
                >
                  {t("common.delete")}
                </button>
              </summary>
              <div className={styles.providerCardBody}>
                <SettingTable>
                  <SettingRow layout="stack" label={nameLabel} hint={t("settings.builtinPresetNameHint")}>
                    <input
                      type="text"
                      autoComplete="off"
                      value={preset.label}
                      onChange={(e) => update(preset.id, { label: e.target.value })}
                      aria-label={nameLabel}
                    />
                  </SettingRow>
                  <SettingRow
                    label={t("settings.builtinPresetModel")}
                    hint={t("settings.builtinPresetModelHint")}
                  >
                    <OptionPicker
                      variant="block"
                      placement="down"
                      menuTitle={t("settings.builtinPresetModel")}
                      value={model}
                      onChange={(v) => saveModel(provider, v)}
                      options={[
                        { value: "", label: t("settings.builtinPresetModelInherit") },
                        ...modelOptions,
                      ]}
                    />
                  </SettingRow>
                  {numberRow(
                    preset,
                    "thinkingLimit",
                    t("settings.builtinPresetThinkingLimit"),
                    t("settings.builtinPresetThinkingLimitHint"),
                    BUILTIN_THINKING_LIMIT_MAX,
                    form.builtinThinkingLimit ?? 0,
                  )}
                  {numberRow(
                    preset,
                    "maxOutputTokens",
                    t("settings.builtinPresetMaxOutputTokens"),
                    t("settings.builtinPresetMaxOutputTokensHint"),
                    BUILTIN_MAX_OUTPUT_TOKENS_MAX,
                    form.builtinMaxOutputTokens ?? 0,
                  )}
                  {numberRow(
                    preset,
                    "turnRetryAttempts",
                    t("settings.builtinPresetTurnRetries"),
                    t("settings.builtinPresetTurnRetriesHint"),
                    BUILTIN_TURN_RETRY_ATTEMPTS_MAX,
                    form.builtinTurnRetryAttempts ?? 0,
                  )}
                  <SettingRow
                    label={t("settings.builtinPresetContextMode")}
                    hint={t("settings.builtinPresetContextModeHint")}
                  >
                    <div className={styles.actionChips}>
                      {(
                        [
                          ["", t("settings.builtinPresetInherit")],
                          ["summary", t("settings.builtinContextModeSummary")],
                          ["prune", t("settings.builtinContextModePrune")],
                          ["off", t("settings.builtinContextModeOff")],
                        ] as const
                      ).map(([id, chipLabel]) => {
                        const on =
                          id === ""
                            ? preset.contextMode === undefined
                            : preset.contextMode === id;
                        return (
                          <button
                            key={id || "inherit"}
                            type="button"
                            className={`${styles.actionChip}${on ? ` ${styles.actionChipOn}` : ""}`}
                            aria-pressed={on}
                            onClick={() =>
                              update(preset.id, {
                                contextMode: id === "" ? undefined : id,
                              } as Partial<BuiltinPresetSpec>)
                            }
                          >
                            {chipLabel}
                          </button>
                        );
                      })}
                    </div>
                  </SettingRow>
                  {booleanRow(
                    preset,
                    "allowOutsideCwd",
                    t("settings.builtinPresetOutsideCwd"),
                    t("settings.builtinPresetOutsideCwdHint"),
                  )}
                  <SettingRow
                    layout="stack"
                    label={t("settings.builtinPresetExtraInstructions")}
                    hint={t("settings.builtinPresetExtraInstructionsHint")}
                  >
                    <textarea
                      className={styles.mcpFilesInput}
                      rows={3}
                      value={preset.extraInstructions ?? ""}
                      placeholder={form.builtinExtraInstructions}
                      aria-label={t("settings.builtinPresetExtraInstructions")}
                      onChange={(e) =>
                        update(preset.id, { extraInstructions: e.target.value })
                      }
                    />
                  </SettingRow>
                </SettingTable>
              </div>
            </details>
          );
        })}
      </div>
      {presets.length ? null : <p className={styles.hint}>{t("settings.builtinPresetsEmpty")}</p>}
      <button
        type="button"
        className={styles.secondaryBtn}
        onClick={addPreset}
        disabled={presets.length >= BUILTIN_PRESET_MAX}
      >
        {t("settings.builtinPresetsAdd")}
      </button>
    </>
  );
}

/**
 * The app's own page: what it can do, which build is running and whether npm
 * has a newer one. The button runs the header popup's install from here, so an
 * update put off with "Позже" is one page away instead of gone.
 */
/** Where the app lives: the sources, and the package an install comes from. */
const ABOUT_LINKS = {
  repo: { href: "https://github.com/Alek7eeey/acpio", text: "github.com/Alek7eeey/acpio" },
  npm: { href: "https://www.npmjs.com/package/acpio", text: "npmjs.com/package/acpio" },
};

function AppAboutRows() {
  const t = useT();
  const update = useAppUpdate();
  const current = update.state?.current ?? BUILD_INFO.released;
  const latest = update.state?.latest ?? null;
  const available = Boolean(update.state?.available && latest);
  const { phase } = update;
  // The install is npm's own: a copy npm did not put here can read the number,
  // not take it, so the row names the release and leaves the button out.
  const installable = update.selfUpdate;
  const busy = phase === "installing" || phase === "restarting";
  const failure =
    update.error === RESTART_TIMEOUT
      ? t("update.restartTimeout")
      : update.error === RESTART_UNCHANGED
        ? t("update.staleRestart", { version: current })
        : update.error;
  const hint =
    phase === "installing"
      ? t("update.installing")
      : phase === "restarting"
        ? t("update.restarting")
        : phase === "failed"
          ? t("update.failed")
          : available && latest
            ? installable
              ? t("settings.appLatestHint", { version: latest })
              : t("settings.appManualHint", { version: latest })
            : latest
              ? t("settings.appUpToDateHint")
              : t("settings.appLatestUnknownHint");

  return (
    <>
      {/* The links are information, not actions: the address itself, clickable. */}
      <SettingTable>
        <SettingRow label={t("settings.aboutRepo")} hint={t("settings.aboutRepoHint")}>
          <a
            className={styles.aboutLink}
            href={ABOUT_LINKS.repo.href}
            target="_blank"
            rel="noreferrer"
          >
            {ABOUT_LINKS.repo.text}
          </a>
        </SettingRow>
        <SettingRow label={t("settings.aboutNpm")} hint={t("settings.aboutNpmHint")}>
          <a
            className={styles.aboutLink}
            href={ABOUT_LINKS.npm.href}
            target="_blank"
            rel="noreferrer"
          >
            {ABOUT_LINKS.npm.text}
          </a>
        </SettingRow>
      </SettingTable>

      {/* One line for the whole story: what runs, what npm offers, and the
          button that is on exactly when those two differ. */}
      <SettingTable>
        <SettingRow
          label={t("settings.aboutVersion")}
          hint={hint}
          terms={[
            t("settings.appVersion"),
            t("settings.appLatestVersion"),
            t("settings.aboutApp"),
            t("update.title"),
            t("update.action"),
          ]}
        >
          <span className={styles.aboutVersionRow}>
            <span className={styles.aboutVersionItem}>
              <span className={styles.aboutVersionLabel}>{t("settings.appVersion")}</span>
              <span className={styles.appVersion}>{current}</span>
            </span>
            <span className={styles.aboutVersionItem}>
              <span className={styles.aboutVersionLabel}>{t("settings.appLatestVersion")}</span>
              <span className={styles.appVersion}>{latest ?? t("settings.appLatestUnknown")}</span>
            </span>
            {installable ? (
              <button
                type="button"
                className={`${styles.primaryBtn} ${styles.aboutUpdateBtn}`}
                disabled={!available || busy}
                onClick={update.start}
              >
                {phase === "failed" ? t("update.retry") : t("update.action")}
              </button>
            ) : null}
          </span>
        </SettingRow>

        {phase === "failed" && failure ? (
          <pre className={styles.appUpdateLog}>{failure}</pre>
        ) : null}
        {available && installable && !busy ? (
          <p className={styles.hint}>{t("update.restartWarning")}</p>
        ) : null}
      </SettingTable>
    </>
  );
}

function SchemeCard({
  active,
  name,
  colors,
  onClick,
}: {
  active: boolean;
  name: string;
  colors: string[];
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`${styles.schemeCard}${active ? ` ${styles.schemeCardActive}` : ""}`}
      aria-pressed={active}
      onClick={onClick}
    >
      <span className={styles.schemeDots} aria-hidden>
        {colors.map((c, i) => (
          <span key={i} className={styles.schemeDot} style={{ background: c }} />
        ))}
      </span>
      <span className={styles.schemeCardName}>{name}</span>
    </button>
  );
}

/**
 * Search results: section blocks with matching setting descriptions.
 * Each block shows the leaf name + a brief description from the search index.
 * Clicking a block opens the full settings page for that section.
 * Sections with no children (standalone pages) are excluded.
 */
function SearchResults({
  hits,
  query,
  adapters,
  onNavigate,
}: {
  hits: { section: string; leaf: string; label: string }[];
  query: string;
  adapters: AdapterMetaDto[];
  onNavigate: (section: SettingsSection, leaf: SettingsLeaf) => void;
}) {
  const t = useT();
  const tree = useMemo(() => getSettingsTree(t), [t]);
  const searchIdx = useMemo(() => settingsSearchIndex(t, adapters), [t, adapters]);
  const hl = (text: string) => highlightText(text, query);

  /** Get the first meaningful description term, skipping the leaf's own label. */
  const leafDesc = (leafId: string, leafLabel: string): string => {
    const terms = (searchIdx[leafId as SettingsLeaf] ?? []).filter(
      (t) => t.toLowerCase() !== leafLabel.toLowerCase(),
    );
    return terms[0] ?? "";
  };

  /** Group hits by section, drop sections with no children. */
  const sections = useMemo(() => {
    const map = new Map<string, { section: string; leaves: typeof hits }>();
    for (const h of hits) {
      const branch = tree.find((b) => b.id === h.section);
      if (!branch || branch.children.length === 0) continue;
      const existing = map.get(h.section);
      if (existing) existing.leaves.push(h);
      else map.set(h.section, { section: h.section, leaves: [h] });
    }
    return Array.from(map.values());
  }, [hits, tree]);

  if (sections.length === 0) {
    return (
      <>
        <header className={styles.header}>
          <div>
            <h1>{t("settings.searchResultsTitle")}</h1>
          </div>
        </header>
        <p className={styles.hint}>{t("settings.searchNoResults")}</p>
      </>
    );
  }

  return (
    <>
      <header className={styles.header}>
        <div>
          <h1>{t("settings.searchResultsTitle")}</h1>
          <p className={styles.lead}>
            {t("settings.searchResultsCount", { count: hits.length })}
          </p>
        </div>
      </header>
      <nav className={styles.searchSidebar}>
        {sections.map((sec) => {
          const branch = tree.find((b) => b.id === sec.section);
          return (
            <div key={sec.section} className={styles.searchSidebarSection}>
              <span className={styles.searchSidebarSectionTitle}>
                {branch ? hl(branch.label) : sec.section}
              </span>
              <div className={styles.searchSidebarItems}>
                {sec.leaves.map((leaf) => (
                  <button
                    key={leaf.leaf}
                    type="button"
                    className={styles.searchSidebarItem}
                    onClick={() => onNavigate(sec.section as SettingsSection, leaf.leaf as SettingsLeaf)}
                  >
                    <span className={styles.searchSidebarItemContent}>
                      <span className={styles.searchSidebarItemLabel}>{hl(leaf.label)}</span>
                      <span className={styles.searchSidebarItemDesc}>{leafDesc(leaf.leaf, leaf.label)}</span>
                    </span>
                    <span className={styles.searchSidebarItemArrow} aria-hidden>
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
                        <path d="M9 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </nav>
    </>
  );
}

export function SettingsPage() {
  const t = useT();
  const adapters = useAppStore((s) => s.adapters);
  const allAdapters = useAppStore((s) => s.allAdapters);
  /**
   * Text being typed into an agent's env field. Kept as text, not as the parsed
   * map: `KEY=` mid-line and a blank line between two keys are lost by a
   * parse-and-reformat round trip while the reader is still typing.
   */
  const [envDrafts, setEnvDrafts] = useState<Record<string, string>>({});
  /** The one agent whose launch fields are unfolded under its row (null = none). */
  const [openLaunch, setOpenLaunch] = useState<string | null>(null);
  /**
   * Session-restore hint. Lists only the enabled harnesses and their real
   * restore mode, so a switched-off agent is not named here either.
   */
  const resumeHint = useMemo(() => {
    const base = t("settings.resumeAgentContextHint");
    const details = adapters.flatMap((a) =>
      a.restoreMode === "resume" || a.restoreMode === "load"
        ? [t("settings.resumeAgentContextVia", { agent: a.label, mode: `session/${a.restoreMode}` })]
        : [],
    );
    return details.length
      ? `${base} ${t("settings.resumeAgentContextRestore", { agents: details.join(", ") })}`
      : base;
  }, [adapters, t]);
  /**
   * Every registered harness with its on/off state — the Connect leaf is the
   * one place a switched-off agent stays visible (its toggle lives there).
   * Rows appear once /api/adapters answers; guessing before that could name a
   * harness the user switched off.
   */
  const providerRows = useMemo(
    () =>
      allAdapters.map((a) => ({
        id: a.id as AgentProvider,
        title: a.label,
        /** The adapter itself: the row renders what this harness is launched with. */
        adapter: a,
        // A user-defined agent has no i18n key — show what it will launch.
        description:
          a.custom === true
            ? [a.defaultCommand, ...a.defaultArgs].join(" ")
            : t(a.descriptionKey as "settings.cursorDesc" | "settings.ompDesc" | "settings.opencodeDesc"),
        enabled: a.enabled !== false,
      })),
    [allAdapters, t],
  );
  /** Enabled harnesses — model defaults, agent pickers and CLI forms. */
  const providers = useMemo(
    () => adapters.map((a) => ({ id: a.id as AgentProvider, title: a.label })),
    [adapters],
  );
  const location = useLocation();
  const navigate = useNavigate();
  const { section, leaf } = useMemo(
    () => parseSettingsSearch(location.search),
    [location.search],
  );
  const settings = useAppStore((s) => s.settings);
  const saveSettings = useAppStore((s) => s.saveSettings);
  const agentAvailability = useAppStore((s) => s.agentAvailability);
  const settingsQuery = useAppStore((s) => s.settingsQuery);
  const setSettingsQuery = useAppStore((s) => s.setSettingsQuery);
  /** Show SearchResults panel; false = show normal page with highlighted text. */
  const [viewingResults, setViewingResults] = useState(true);
  // When section/leaf change (navigation via click), show page view.
  const prevSectionRef = useRef(`${section}:${leaf}`);
  useEffect(() => {
    const key = `${section}:${leaf}`;
    if (key !== prevSectionRef.current) {
      prevSectionRef.current = key;
      setViewingResults(false);
    }
  }, [section, leaf]);
  // When query changes (typing), show results panel — but only if we didn't
  // just navigate (the section/leaf effect already handled that frame).
  const prevQueryRef = useRef(settingsQuery);
  useEffect(() => {
    if (settingsQuery !== prevQueryRef.current) {
      prevQueryRef.current = settingsQuery;
      if (settingsQuery.trim()) setViewingResults(true);
    }
  }, [settingsQuery]);
  const sessions = useAppStore((s) => s.sessions);
  const activeSessionId = useAppStore((s) => s.activeSessionId);
  const serverPlatform = useAppStore((s) => s.serverPlatform);
  const showTerminalShell = serverPlatform === "win32";
  const searchIndex = useMemo(
    () => settingsSearchIndex(t, adapters),
    [t, adapters],
  );
  /** Leaves whose label or index terms match the active search. */
  const searchHits = useMemo(() => {
    const q = settingsQuery.trim();
    if (!q) return [];
    return getSettingsTree(t).flatMap((branch) =>
      branch.children
        .filter((item) => matchAny([item.label, ...(searchIndex[item.id] ?? [])], q))
        .map((item) => ({
          section: branch.id,
          leaf: item.id,
          label: item.label,
          branch: branch.label,
        })),
    );
  }, [settingsQuery, t, searchIndex]);
  const [form, setForm] = useState<AppSettings>(settings);
  /**
   * The payload the last Save persisted. The header's Save button is disabled
   * while the form matches it — right after a save, and on a page nobody
   * edited — and lights up as soon as an edit is only in the form: an MCP
   * server added to the list (or a draft applied) is not saved until that
   * button is pressed.
   */
  const [savedSnapshot, setSavedSnapshot] = useState(() => saveGatedSnapshot(settings));
  const formDirty = useMemo(
    () => saveGatedSnapshot(form) !== savedSnapshot,
    [form, savedSnapshot],
  );
  /** Pages whose settings are one form and one Save; Connect and Remote act on
   *  a press of their own, every hotkey saves itself as it is pressed, and the
   *  app page exports a file instead. */
  const pageHasSave =
    (section === "interface" && leaf !== "hotkeys") ||
    section === "builtin" ||
    (section === "agent" && leaf !== "connect" && leaf !== "remote");
  /**
   * The output-ceiling field is a free-text number input, like the chat-tree
   * limit: keep the raw string while the user types so a half-erased value
   * ("1" of "16384") is not force-corrected to the default.
   */
  const [outputCapDraft, setOutputCapDraft] = useState(
    String(form.builtinMaxOutputTokens ?? 0),
  );
  useEffect(() => {
    setOutputCapDraft(String(form.builtinMaxOutputTokens ?? 0));
  }, [form.builtinMaxOutputTokens]);
  /**
   * Built-in provider cards are folded by default: the leaf used to paint the
   * name, endpoint, key, headers and model rows of every provider at once, so
   * a couple of providers buried the rest of the section. Holds the ids the
   * user unfolded; a settings search unfolds them all, since the hit can be in
   * any of the rows.
   */
  const [openProviderCards, setOpenProviderCards] = useState<string[]>([]);
  /**
   * Providers whose advanced rows (endpoint, headers, body) are shown: a
   * known kind brings its own template, so those rows stay out of the way
   * until the user asks for them. A view, not a setting — like the fold above.
   */
  const [advancedProviderCards, setAdvancedProviderCards] = useState<string[]>([]);
  /** The add-provider chooser is open: the kind decides the name and endpoint. */
  const [addProviderOpen, setAddProviderOpen] = useState(false);
  const providerSearchActive = settingsQuery.trim().length > 0;
  const [copied, setCopied] = useState(false);
  /** The remote access key's own "Copied" — the URL row below has its own. */
  const [keyCopied, setKeyCopied] = useState(false);
  const keyInputRef = useRef<HTMLInputElement>(null);

  // Live-preview the appearance (font + palettes) while editing; the store
  // re-applies the saved settings after saveSettings.
  useEffect(() => {
    applyAppearance(form);
  }, [
    form.fontFamily,
    form.fontSize,
    form.lightScheme,
    form.darkScheme,
    form.lightAccent,
    form.lightBg,
    form.lightSurface,
    form.darkAccent,
    form.darkBg,
    form.darkSurface,
  ]);
  const [mcpDraft, setMcpDraft] = useState<McpServerConfig | null>(null);
  // Raw text of the one-path-per-line textareas while they hold focus. The
  // normalized form (blank lines dropped) would swallow the empty line Enter
  // just created and pin the caret, so typing continues against the draft and
  // the canonical join returns once the field loses focus.
  const [skillPathsDraft, setSkillPathsDraft] = useState<string | null>(null);
  const [projectRulesDraft, setProjectRulesDraft] = useState<string | null>(null);
  const [ignoreFilesDraft, setIgnoreFilesDraft] = useState<string | null>(null);
  /** Skills the app ships, with the mode they currently run in. */
  const [builtinSkills, setBuiltinSkills] = useState<BuiltinSkillDto[]>([]);
  const [mcpFilesDraft, setMcpFilesDraft] = useState<string | null>(null);
  const [mcpStatus, setMcpStatus] = useState<Record<string, boolean>>({});
  /** Boot snapshot of the plugin host: the config source and what it loaded. */
  const [pluginsState, setPluginsState] = useState<PluginsStateDto | null>(null);
  // What the last press of "Проверить" found, and why it could not read the
  // source — the boot snapshot beside it stays what the server loaded.
  const [pluginsCheck, setPluginsCheck] = useState<PluginsCheckDto | null>(null);
  const [pluginsCheckError, setPluginsCheckError] = useState<string | null>(null);
  const [pluginsChecking, setPluginsChecking] = useState(false);
  /** Config JSON of a hand-added plugin, as typed — kept until it parses. */
  const [pluginConfigTexts, setPluginConfigTexts] = useState<Record<number, string>>({});
  const [ttsHasNatural, setTtsHasNatural] = useState(false);
  const [ttsTestEngine, setTtsTestEngine] = useState<"idle" | "browser">("idle");
  const [modelsByProvider, setModelsByProvider] = useState<
    Partial<Record<AgentProvider, ModelOption[]>>
  >({});
  /** Per-model config-option schemas, keyed by `${provider}:${model}`. */
  const [paramsByModelKey, setParamsByModelKey] = useState<Record<string, ModelParamDto[]>>({});
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [paramsLoadingKey, setParamsLoadingKey] = useState<string | null>(null);
  const [diagDirDefault, setDiagDirDefault] = useState("");
  const [diagDirResolved, setDiagDirResolved] = useState("");
  const [exportDirDefault, setExportDirDefault] = useState("");
  const [diagItems, setDiagItems] = useState<DiagnosticsDumpMeta[]>([]);
  const [wireLog, setWireLog] = useState<WireLogStatusDto | null>(null);
  /** How many of `diagItems` are built; the rest wait for the scroll. */
  const [diagVisible, setDiagVisible] = useState(DIAG_DUMPS_PAGE);
  const diagScrollRef = useRef<HTMLUListElement | null>(null);
  const diagMoreRef = useRef<HTMLLIElement | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagMessage, setDiagMessage] = useState<string | null>(null);
  const [diagSessionId, setDiagSessionId] = useState<string | null>(
    () => useAppStore.getState().activeSessionId,
  );
  const [diagCopyId, setDiagCopyId] = useState<string | null>(null);
  /** Dump just copied: its button keeps the check for a moment. */
  const [diagCopiedId, setDiagCopiedId] = useState<string | null>(null);
  const [chatsExportBusy, setChatsExportBusy] = useState(false);
  const [chatsExportMessage, setChatsExportMessage] = useState<string | null>(null);
  const paramsCacheRef = useRef(new Map<string, ModelParamDto[]>());
  /** Blocks catalog ingest from clobbering an in-flight default-model save. */
  const pendingModelPickRef = useRef<Partial<Record<AgentProvider, string>>>({});

  // The form picks the store payload up exactly once — when bootstrap resolves.
  // The store holds DEFAULT_SETTINGS until then and a deep link paints this page
  // before that, so the arrival is the one moment the payload is news. Never
  // re-sync afterwards: `saveSettings` re-sets `settings` twice around every
  // save (an optimistic chatSplit, then the PUT response) and the shell's
  // theme/locale toggles do too — echoing those snapshots reverted the edits in
  // progress, which is what dropped the MCP switches on the first save of a page
  // mounted after bootstrap (bug 2fb5d4c was the same class of revert).
  const bootstrapped = useAppStore((s) => s.bootstrapped);
  const formHydrated = useRef(bootstrapped);
  useEffect(() => {
    if (formHydrated.current || !bootstrapped) return;
    formHydrated.current = true;
    setForm(settings);
    setSavedSnapshot(saveGatedSnapshot(settings));
  }, [bootstrapped, settings]);

  useEffect(() => {
    if (leaf !== "diagnostics") return;
    setDiagSessionId((prev) => {
      if (prev === "") return prev;
      if (prev && sessions.some((s) => s.id === prev)) return prev;
      if (activeSessionId && sessions.some((s) => s.id === activeSessionId)) {
        return activeSessionId;
      }
      return sessions[0]?.id ?? "";
    });
  }, [leaf, sessions, activeSessionId]);

  // The shipped skills (the app's own and the ones plugins ship) are the same
  // list every chat gets, so one call without a folder is enough — and it is the
  // only way to name them: they are not in the settings file, they are in the
  // build.
  useEffect(() => {
    let live = true;
    void api
      .listSkills()
      .then((found) => {
        if (live) setBuiltinSkills(found.filter((skill) => skill.builtin));
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const refreshDiagnostics = async () => {
    setDiagLoading(true);
    setDiagMessage(null);
    try {
      const [list, def, log] = await Promise.all([
        api.listDiagnostics(),
        api.getDiagnosticsDefaultDir(),
        api.wireLog(),
      ]);
      setDiagItems(list.items);
      setDiagDirResolved(list.dir);
      setDiagDirDefault(def.path || list.defaultDir);
      setWireLog(log);
    } catch (err) {
      setDiagMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setDiagLoading(false);
    }
  };

  /**
   * The wire log's switch is a file the agent re-reads every few seconds, so
   * this flips recording for a running chat: the point of the whole thing is
   * that a user can be told "turn it on and send me the zip".
   */
  const applyWireLogMode = async (mode: WireLogMode) => {
    setDiagMessage(null);
    try {
      setWireLog(await api.setWireLogMode(mode));
    } catch (err) {
      setDiagMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const downloadWireLog = async () => {
    setDiagMessage(null);
    try {
      await api.downloadWireLog();
    } catch (err) {
      setDiagMessage(err instanceof Error ? err.message : String(err));
    }
  };

  // The folder can hold hundreds of dumps and every row is a set of controls:
  // only the pages above the current scroll are built. The sentinel under the
  // last row asks for the next page as soon as it scrolls into the list, so a
  // list opened on a tall window fills itself instead of stopping at one page.
  const diagShown = diagItems.slice(0, diagVisible);
  const diagHasMore = diagShown.length < diagItems.length;
  const diagTotalBytes = diagItems.reduce((sum, item) => sum + item.size, 0);

  useEffect(() => {
    if (!diagCopiedId) return;
    const timer = setTimeout(() => setDiagCopiedId(null), 1600);
    return () => clearTimeout(timer);
  }, [diagCopiedId]);

  useEffect(() => {
    if (!diagHasMore) return;
    if (typeof IntersectionObserver === "undefined") return;
    const sentinel = diagMoreRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setDiagVisible((n) => Math.min(n + DIAG_DUMPS_PAGE, diagItems.length));
      },
      { root: diagScrollRef.current, rootMargin: "200px 0px" },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [diagHasMore, diagVisible, diagItems.length]);

  useEffect(() => {
    if (leaf !== "diagnostics") return;
    void refreshDiagnostics();
    let cancelled = false;
    api
      .getExportDefaultDir()
      .then((res) => {
        if (!cancelled) setExportDirDefault(res.path);
      })
      .catch(() => {
        // hint just stays hidden
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaf]);

  useEffect(() => {
    if (leaf !== "advanced") return;
    let cancelled = false;
    api
      .getExportDefaultDir()
      .then((res) => {
        if (!cancelled) setExportDirDefault(res.path);
      })
      .catch(() => {
        // leave default empty — hint shows nothing
      });
    return () => {
      cancelled = true;
    };
  }, [leaf]);

  useEffect(() => {
    if (section !== "interface" || leaf !== "voice") return;
    const synth = window.speechSynthesis;
    if (!synth) return;
    const check = () => {
      setTtsHasNatural(synth.getVoices().some((v) => /natural|neural|premium/i.test(v.name)));
    };
    check();
    const onChanged = () => check();
    synth.addEventListener?.("voiceschanged", onChanged);
    synth.onvoiceschanged = onChanged;
    return () => {
      synth.removeEventListener?.("voiceschanged", onChanged);
      synth.onvoiceschanged = null;
    };
  }, [section, leaf]);

  const patch = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };
  /** Adapter-declared settings fields (command/args/apiKey) — not in AppSettings. */
  const patchAny = (key: string, value: unknown) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };
  const persistChatSplit = (value: boolean) => {
    patch("chatSplit", value);
    if (!value) useAppStore.getState().collapseToSinglePane();
    void saveSettings({ chatSplit: value });
  };
  /**
   * Switch a harness on/off. The server heals default/connected provider on
   * read, but the form must move its default off the harness immediately so
   * the picker never points at a disabled one.
   */
  const setProviderEnabled = (id: AgentProvider, enabled: boolean) => {
    const disabled = form.disabledProviders ?? [];
    const nextDisabled = enabled
      ? disabled.filter((v) => v !== id)
      : [...new Set([...disabled, id])];
    const nextPatch: Partial<AppSettings> = { disabledProviders: nextDisabled };
    patch("disabledProviders", nextDisabled);
    if (!enabled && form.defaultProvider === id) {
      const fallback = providerRows.find((p) => p.enabled && p.id !== id);
      if (fallback) {
        const model = form.defaultModelByProvider?.[fallback.id] ?? "";
        const params = form.defaultModelParamsByProvider?.[fallback.id] ?? {};
        nextPatch.defaultProvider = fallback.id;
        nextPatch.defaultModel = model;
        nextPatch.defaultModelParams = params;
        patch("defaultProvider", fallback.id);
        patch("defaultModel", model);
        patch("defaultModelParams", params);
      }
    }
    void saveSettings(nextPatch);
  };

  const mcpServers = form.mcpServers ?? [];
  // Providers plugins ship: read-only endpoint and models, a key of the user's.
  const builtinPluginProviders = (form.builtinProviders ?? []).filter((p) => p.pluginId);
  const setPluginProvider = (fullId: string, row: PluginProviderOverride) => {
    patch("pluginProviders", {
      ...(form.pluginProviders ?? {}),
      [fullId]: { ...(form.pluginProviders?.[fullId] ?? {}), ...row },
    });
  };
  const resetPluginProvider = (fullId: string) => {
    const { [fullId]: _dropped, ...rest } = form.pluginProviders ?? {};
    patch("pluginProviders", rest);
  };
  // Plugins added by hand. Their config is JSON text in the field and an object
  // in the settings, so the text lives here until it parses.
  const pluginEntries = form.pluginEntries ?? [];
  const updatePluginEntry = (index: number, row: Partial<PluginEntryConfig>) =>
    patch(
      "pluginEntries",
      pluginEntries.map((entry, i) => (i === index ? { ...entry, ...row } : entry)),
    );
  const removePluginEntry = (index: number) => {
    setPluginConfigTexts((texts) => {
      const { [index]: _dropped, ...rest } = texts;
      return rest;
    });
    patch(
      "pluginEntries",
      pluginEntries.filter((_, i) => i !== index),
    );
  };

  // Live probe status for enabled MCP servers. Polled while the MCP section
  // is open: the server probes endpoints asynchronously and settings only
  // reach it on save — a one-shot fetch right after a toggle/save would be
  // stale (that's why a reload used to be required).
  useEffect(() => {
    if (leaf !== "mcp") return;
    let alive = true;
    const fetchStatus = () =>
      api
        .mcpStatus()
        .then((s) => {
          if (alive) setMcpStatus(s);
        })
        .catch(() => {
          // server offline — keep previous dots
        });
    void fetchStatus();
    const timer = window.setInterval(fetchStatus, 5000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [leaf]);

  const updateMcp = (id: string, change: Partial<McpServerConfig>) => {
    patch(
      "mcpServers",
      mcpServers.map((s) => (s.id === id ? { ...s, ...change } : s)),
    );
  };

  const removeMcp = (id: string) => {
    patch(
      "mcpServers",
      mcpServers.filter((s) => s.id !== id),
    );
  };

  const saveMcp = () => {
    if (!mcpDraft) return;
    const next = normalizeMcpDraft(mcpDraft);
    if (!next) return;
    patch(
      "mcpServers",
      mcpServers.some((s) => s.id === next.id)
        ? mcpServers.map((s) => (s.id === next.id ? next : s))
        : [...mcpServers, next],
    );
    setMcpDraft(null);
  };

  /**
   * The suggested server lands in the same list a hand-typed one does, and is
   * saved at once: its row disappears the moment it is there, so leaving the
   * write to the footer's Save would bring the suggestion back on reload while
   * the reader believes it is installed.
   */
  const addSuggestedPlaywright = () => {
    const next = [...mcpServers, playwrightMcpServer()];
    patch("mcpServers", next);
    void saveSettings({ mcpServers: next });
  };

  // ── Custom ACP agents (Settings → Connect) ────────────────────────────────
  const customAgents = form.customAgents ?? [];
  const [agentDraft, setAgentDraft] = useState<CustomAgentDraft | null>(null);
  const [agentError, setAgentError] = useState("");
  const [agentTest, setAgentTest] = useState<CustomAgentTest | null>(null);

  /** Ids a new agent must not take (its own id is excluded while editing). */
  const reservedAgentIds = useMemo(
    () => [...allAdapters.map((a) => a.id), SHELL_SESSION_PROVIDER],
    [allAdapters],
  );

  const draftFromSpec = (spec?: CustomAgentSpec): CustomAgentDraft => ({
    id: spec?.id ?? "",
    label: spec?.label ?? "",
    command: spec?.command ?? "",
    argsText: formatArgs(spec?.args ?? []),
    envText: formatEnvLines(spec?.env),
    binaryDirsText: (spec?.binaryDirs ?? []).join(" "),
    restoreMode: spec?.restoreMode ?? "resume",
    parameterizedModelPicker: spec?.parameterizedModelPicker ?? true,
    subagentStreaming: spec?.subagentStreaming ?? false,
    cloudCatalog: spec?.cloudCatalog ?? false,
    idTouched: Boolean(spec),
  });

  /** Spawn the agent once and report what it answered (models/modes/error). */
  const runAgentProbe = async (id: string) => {
    try {
      const res = await api.probeAgent(id);
      useAppStore.getState().setAgentAvailable(id, res.ok);
      setAgentTest({
        id,
        ok: res.ok,
        message: res.message,
        models: res.models?.length ?? 0,
        modes: res.modes?.length ?? 0,
      });
    } catch (err) {
      setAgentTest({
        id,
        ok: false,
        message: err instanceof Error ? err.message : String(err),
        models: 0,
        modes: 0,
      });
    }
  };

  const saveAgent = () => {
    if (!agentDraft) return;
    const spec: CustomAgentSpec = {
      id: agentDraft.id.trim() || normalizeCustomAgentId(agentDraft.label),
      label: agentDraft.label.trim(),
      command: agentDraft.command.trim(),
      args: splitArgs(agentDraft.argsText),
      env: parseEnvLines(agentDraft.envText),
      binaryDirs: splitArgs(agentDraft.binaryDirsText),
      restoreMode: agentDraft.restoreMode,
      // session/load replays history the core already stores.
      suppressReplayOnLoad: agentDraft.restoreMode === "load",
      parameterizedModelPicker: agentDraft.parameterizedModelPicker,
      subagentStreaming: agentDraft.subagentStreaming,
      cloudCatalog: agentDraft.cloudCatalog,
    };
    const [clean] = normalizeCustomAgents(
      [spec],
      reservedAgentIds.filter((id) => id !== spec.id),
    );
    if (!clean) {
      setAgentError(t("settings.customAgentInvalid"));
      return;
    }
    const next = customAgents.some((a) => a.id === clean.id)
      ? customAgents.map((a) => (a.id === clean.id ? clean : a))
      : [...customAgents, clean];
    patch("customAgents", next);
    setAgentDraft(null);
    setAgentError("");
    setAgentTest(null);
    void saveSettings({ customAgents: next }).then(() => runAgentProbe(clean.id));
  };

  const removeAgent = (id: string) => {
    const next = customAgents.filter((a) => a.id !== id);
    patch("customAgents", next);
    setAgentDraft((draft) => (draft && draft.id === id ? null : draft));
    setAgentTest((prev) => (prev && prev.id === id ? null : prev));
    void saveSettings({ customAgents: next });
  };

  const loadParamsForModel = async (provider: AgentProvider, nextModel: string) => {
    const cacheKey = `${provider}:${nextModel}`;
    const commit = (list: ModelParamDto[]) =>
      setParamsByModelKey((prev) => (prev[cacheKey] === list ? prev : { ...prev, [cacheKey]: list }));
    const cached = paramsCacheRef.current.get(cacheKey);
    if (cached) {
      commit(cached);
      return;
    }
    setParamsLoadingKey(cacheKey);
    try {
      const res = await api.getModelParams(provider, nextModel);
      const fresh = res.modelParams ?? [];
      paramsCacheRef.current.set(cacheKey, fresh);
      commit(fresh);
    } finally {
      setParamsLoadingKey((key) => (key === cacheKey ? null : key));
    }
  };

  /** Persist a provider's default model + params (mirrors the chat composer's
   *  switch-and-apply semantics). */
  const saveDefaultModel = (
    provider: AgentProvider,
    value: string,
    params: Record<string, string>,
  ) => {
    pendingModelPickRef.current[provider] = value;
    let savePatch: Partial<AppSettings> | null = null;
    setForm((prev) => {
      const defaultModelByProvider = { ...prev.defaultModelByProvider, [provider]: value };
      const recentModelsByProvider = {
        ...prev.recentModelsByProvider,
        [provider]: pushRecentModel(prev.recentModelsByProvider?.[provider], value),
      };
      // Params picked from the ⋯ flyout belong to this model explicitly; a plain
      // model switch passes {} and must not touch either store.
      const hasParams = Object.keys(params).length > 0;
      const defaultModelParamsByProvider = hasParams
        ? { ...prev.defaultModelParamsByProvider, [provider]: params }
        : prev.defaultModelParamsByProvider;
      const modelParamsByProviderModel = hasParams
        ? {
            ...prev.modelParamsByProviderModel,
            [provider]: { ...prev.modelParamsByProviderModel?.[provider], [value]: params },
          }
        : prev.modelParamsByProviderModel;
      savePatch = {
        defaultModelByProvider,
        recentModelsByProvider,
        ...(hasParams ? { defaultModelParamsByProvider, modelParamsByProviderModel } : {}),
        ...(prev.defaultProvider === provider && hasParams
          ? { defaultModelParams: params }
          : prev.defaultProvider === provider
            ? { defaultModel: value }
            : {}),
      };
      return { ...prev, ...savePatch };
    });
    if (savePatch) {
      // Model picks apply live, exactly like the chat composer's picker —
      // they are defaults, not part of the Save-gated form.
      void saveSettings(savePatch).finally(() => {
        delete pendingModelPickRef.current[provider];
      });
    }
  };

  useEffect(() => {
    if (section !== "agent" || leaf !== "connect") return;
    void useAppStore.getState().probeAllAgents({ quiet: true });
  }, [section, leaf]);

  const onlineHarnessKey = providers
    .filter((p) => agentAvailability[p.id] === true)
    .map((p) => p.id)
    .join(",");

  useEffect(() => {
    if (section !== "agent" || leaf !== "model") return;
    const online = providers.filter((p) => agentAvailability[p.id] === true);
    for (const item of online) {
      const parameterized =
        adapters.find((a) => a.id === item.id)?.parameterizedModelPicker === true ||
        item.id === "cursor";
      if (!parameterized) continue;
      const pick = form.defaultModelByProvider?.[item.id];
      if (pick) void loadParamsForModel(item.id, pick);
    }
    // Prefetch Fast/Effort/Context so the picker can show a loader on first paint.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section, leaf, onlineHarnessKey, form.defaultModelByProvider]);

  useEffect(() => {
    if (section !== "agent" || leaf !== "model") return;
    const online = providers.filter((p) => agentAvailability[p.id] === true);
    if (!online.length) {
      setModelsLoading(false);
      setModelsError(null);
      return;
    }
    const seededModels: Partial<Record<AgentProvider, ModelOption[]>> = {};
    for (const item of online) {
      const cached = cachedModelsFor(item.id);
      if (cached?.models.length) {
        seededModels[item.id] = cached.models;
      }
    }
    if (Object.keys(seededModels).length) {
      setModelsByProvider((prev) => ({ ...seededModels, ...prev }));
    }
    const ingest = (
      id: AgentProvider,
      catalog: {
        models?: ModelOption[];
        modelParams?: ModelParamDto[];
        currentModel?: string;
      },
    ) => {
      setModelsByProvider((prev) => ({ ...prev, [id]: catalog.models ?? [] }));
      const currentPick =
        (catalog.currentModel &&
        (catalog.models ?? []).some((m) => m.value === catalog.currentModel)
          ? catalog.currentModel
          : "") ||
        "";
      const list = catalog.modelParams;
      if (list?.length && currentPick) {
        const key = `${id}:${currentPick}`;
        paramsCacheRef.current.set(key, list);
        setParamsByModelKey((prev) => (prev[key] === list ? prev : { ...prev, [key]: list }));
      }
      setForm((prev) => {
        if (pendingModelPickRef.current[id]) return prev;
        const models = catalog.models ?? [];
        const exposed = catalog.modelParams ?? [];
        const current = prev.defaultModelByProvider?.[id] || "";
        const currentValid = Boolean(current && models.some((m) => m.value === current));
        const catalogPick =
          catalog.currentModel && models.some((m) => m.value === catalog.currentModel)
            ? catalog.currentModel
            : models[0]?.value || "";
        let defaultModelByProvider = prev.defaultModelByProvider;
        if (!current) {
          defaultModelByProvider = { ...prev.defaultModelByProvider, [id]: catalogPick };
        } else if (!currentValid && catalogPick) {
          defaultModelByProvider = { ...prev.defaultModelByProvider, [id]: catalogPick };
        }
        const mapped = prev.defaultModelParamsByProvider?.[id] ?? {};
        const migrated = migrateModelParamValues(mapped, exposed);
        const nextProviderParams =
          Object.keys(migrated).length > 0
            ? migrated
            : Object.fromEntries(
                exposed
                  .filter((p) => p.currentValue != null && p.currentValue !== "")
                  .map((p) => [p.id, p.currentValue!]),
              );
        const seedingModel =
          !current || (!currentValid && Boolean(catalogPick));
        return {
          ...prev,
          defaultModelByProvider,
          defaultModelParamsByProvider: seedingModel
            ? {
                ...prev.defaultModelParamsByProvider,
                [id]: nextProviderParams,
              }
            : prev.defaultModelParamsByProvider,
        };
      });
    };
    for (const item of online) {
      const cached = cachedModelsFor(item.id);
      if (cached?.models.length) ingest(item.id, cached);
    }
    const missing = online.filter((item) => !seededModels[item.id]?.length);
    let cancelled = false;
    if (missing.length) setModelsLoading(true);
    else setModelsLoading(false);
    setModelsError(null);
    const fetchProviderModels = useAppStore.getState().fetchProviderModels;
    for (const item of online) {
      if (!seededModels[item.id]?.length) continue;
      void fetchProviderModels(item.id).then((catalog) => {
        if (cancelled || !catalog) return;
        ingest(item.id, catalog);
      });
    }
    void Promise.all(
      missing.map(async (item) => {
        const catalog = await fetchProviderModels(item.id);
        return { id: item.id, catalog };
      }),
    )
      .then((rows) => {
        if (cancelled) return;
        for (const { id, catalog } of rows) {
          if (catalog) ingest(id, catalog);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setModelsError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setModelsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [section, leaf, onlineHarnessKey]);

  // Plugin state is a boot snapshot: read it when the section opens. An edited
  // source is reported by the state itself (pendingRestart) — never applied here.
  useEffect(() => {
    // The MCP list shows the plugin servers too (they ride the same switch),
    // so both leaves read the same boot snapshot.
    if (leaf !== "plugins" && leaf !== "mcp") return;
    let alive = true;
    api
      .pluginsState()
      .then((s) => {
        if (alive) setPluginsState(s);
      })
      .catch(() => {
        if (alive) setPluginsState(null);
      });
    return () => {
      alive = false;
    };
  }, [leaf]);

  /**
   * "Проверить": the server re-reads the source the field holds right now and
   * answers with its rows. Nothing loads — the plugins of this process are the
   * ones boot loaded, so a changed file shows here as not applied yet.
   */
  const runPluginsCheck = () => {
    setPluginsChecking(true);
    setPluginsCheckError(null);
    // The boot snapshot beside the answer is refreshed too: `pendingRestart` is
    // read from the settings on every call. A failed refresh keeps the shown one
    // — the check's own error is the one worth reading.
    api.pluginsState().then(setPluginsState).catch(() => {});
    api
      .pluginsCheck(form.pluginsConfig ?? "")
      .then(setPluginsCheck)
      .catch((err) => {
        setPluginsCheck(null);
        setPluginsCheckError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => setPluginsChecking(false));
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // Never send defaultProvider, theme, or locale from the form submit — the
    // agent is bound via "Connect", and theme/locale are toggled from the
    // shell, so stale form values must not flip the interface on save.
    const { defaultProvider: _provider, theme: _theme, locale: _locale, ...rest } = form;
    await saveSettings(rest);
    // What the form holds is what was just persisted: nothing is pending, so
    // the button goes back to disabled until the next edit.
    setSavedSnapshot(saveGatedSnapshot(form));
    // The MCP probes fire server-side on save — fetch once so the dots turn
    // green right away instead of waiting for the next poll tick.
    api
      .mcpStatus()
      .then((s) => setMcpStatus(s))
      .catch(() => {
        // poll will retry
      });
    showToast(t("settings.saved"), { tone: "success", id: "settings-saved" });
  };

  /** The reader left the page without saving: back to what is stored. */
  const discardChanges = () => {
    setForm(settings);
    setSavedSnapshot(saveGatedSnapshot(settings));
    setEnvDrafts({});
    setSkillPathsDraft(null);
    setProjectRulesDraft(null);
    setIgnoreFilesDraft(null);
    setMcpFilesDraft(null);
    setMcpDraft(null);
  };

  const clearApiKey = async (
    key: "cursorApiKey" | "anthropicApiKey" | "openaiApiKey",
  ) => {
    const next = { ...form, [key]: "" };
    setForm(next);
    const { defaultProvider: _provider, theme: _theme, locale: _locale, ...rest } = next;
    await saveSettings(rest);
    setSavedSnapshot(saveGatedSnapshot(next));
    showToast(t("settings.saved"), { tone: "success", id: "settings-saved" });
  };

  const [settingsFileBusy, setSettingsFileBusy] = useState(false);
  /** The app's own file browser, the import's second variant. */

  /** Download these settings as a file another install applies by import. */
  const exportSettingsFile = async () => {
    setSettingsFileBusy(true);
    try {
      await api.downloadSettingsExport();
    } catch (err) {
      showToast(
        t("settings.exportSettingsFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        { tone: "danger" },
      );
    } finally {
      setSettingsFileBusy(false);
    }
  };

  /**
   * Apply another user's settings file. The page paints the result in place,
   * and the shell reloads the payload it holds: a theme, a palette or an agent
   * the file brought only reaches the rest of the app through the store.
   */
  const runSettingsImport = async (load: () => Promise<{
    settings: AppSettings;
    applied: string[];
  }>) => {
    setSettingsFileBusy(true);
    try {
      const result = await load();
      await useAppStore.getState().loadBootstrap();
      const applied = useAppStore.getState().settings ?? result.settings;
      setForm(applied);
      setSavedSnapshot(saveGatedSnapshot(applied));
      showToast(t("settings.importSettingsDone", { count: result.applied.length }), {
        tone: "success",
        id: "settings-saved",
      });
    } catch (err) {
      showToast(
        t("settings.importSettingsFailed", {
          error: err instanceof Error ? err.message : String(err),
        }),
        { tone: "danger" },
      );
    } finally {
      setSettingsFileBusy(false);
    }
  };

  /** The page's own file dialog: the file's bytes never leave the browser. */
  const importSettingsFile = (file: File) =>
    runSettingsImport(async () => api.importSettingsFile(JSON.parse(await file.text())));

  /** A file on the server's disk, picked in the app's browser — the phone's way in. */
  const importSettingsFromServer = (pathOnServer: string) =>
    runSettingsImport(() => api.importSettingsPath(pathOnServer));

  const title =
    section === "about"
      ? t("settings.aboutApp")
      : section === "interface"
          ? leaf === "colors"
            ? t("settings.colors")
            : leaf === "voice"
              ? t("settings.voiceTitle")
              : leaf === "chat"
                ? t("settings.chatTitle")
                : leaf === "hotkeys"
                  ? t("settings.hotkeysTitle")
                  : leaf === "board"
                    ? t("settings.boardTitle")
                    : t("settings.appearance")
          : section === "builtin"
            ? // Each tree entry is a page of its own: its name is the page's title.
              builtinLeafLabel(t, leaf)
            : section === "agent"
              ? leaf === "connect"
                ? t("settings.agentConnectTitle")
                : leaf === "model"
                  ? t("settings.agentModelTitle")
                  : leaf === "skills"
                    ? t("settings.skillsTitle")
                    : leaf === "remote"
                      ? t("settings.remoteAccessTitle")
                      : leaf === "diagnostics"
                        ? t("settings.diagnosticsTitle")
                        : leaf === "mcp"
                          ? t("settings.mcpTitle")
                          : leaf === "plugins"
                            ? t("settings.pluginsTitle")
                            : t("settings.agentAdvancedTitle")
              : t("settings.agentConnectTitle");

  const subtitle =
    section === "about"
      ? t("settings.aboutAppDesc")
      : section === "interface"
          ? leaf === "colors"
            ? t("settings.colorsDesc")
            : leaf === "voice"
              ? t("settings.voiceDesc")
              : leaf === "chat"
                ? t("settings.chatDesc")
                : leaf === "hotkeys"
                  ? t("settings.hotkeysDesc")
                  : leaf === "board"
                    ? t("settings.boardDesc")
                    : t("settings.sidebarCollapseHint")
          : section === "builtin"
            ? t("settings.builtinHint")
            : section === "agent" && leaf === "skills"
              ? t("settings.skillsDesc")
              : section === "agent" && leaf === "mcp"
                ? t("settings.mcpHint")
                : section === "agent" && leaf === "plugins"
                  ? t("settings.pluginsHint")
                  : section === "agent" && leaf === "advanced"
                      ? t("settings.agentAdvancedDesc")
                    : section === "agent" && leaf === "remote"
                      ? t("settings.remoteAccessDesc")
                      : section === "agent" && leaf === "diagnostics"
                        ? t("settings.diagnosticsDesc")
                        : t("settings.agentConnectDesc");

  const eyebrow =
    section === "about"
      ? // A section that is one page needs no second name: the tree entry is
        // the page's name, and the lead under it says what the page is for.
        ""
      : section === "interface"
        ? t("settings.interface")
        : section === "builtin"
          ? t("settings.builtinTitle")
          : t("settings.agents");
  const pageUrl = typeof window !== "undefined" ? window.location.origin : "";
  /**
   * The binding of every action as the settings say it right now — the page
   * paints what the handlers will act on, defaults filled in.
   */
  const bindings = effectiveHotkeys(form.hotkeys);
  const modeRing = COMPOSER_MODES.map((mode) => t(COMPOSER_MODE_LABEL_KEY[mode])).join(" → ");

  /**
   * One combo per action: two actions on one key would fire together, so a
   * taken combo is refused instead of stored. `null` drops the override and
   * gives the action its default back.
   */
  const commitHotkey = (action: HotkeyAction, binding: string | null) => {
    if (
      binding &&
      HOTKEY_ACTIONS.some((other) => other !== action && bindings[other] === binding)
    ) {
      showToast(t("settings.hotkeyTaken"), { tone: "danger", id: "hotkey-taken" });
      return;
    }
    const next = { ...(form.hotkeys ?? {}) };
    if (binding === null) delete next[action];
    else next[action] = binding;
    patch("hotkeys", next);
    // Saved at once: the handlers read the store, and a key the reader just
    // pressed in must work on the next press, before any Save.
    void saveSettings({ hotkeys: next });
  };

  const copyUrl = async () => {
    if (!pageUrl) return;
    try {
      await navigator.clipboard.writeText(pageUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  };

  /**
   * The key is read on the PC and typed on the phone, so it is copied here, off
   * the text the field shows. `clipboard.writeText` needs a secure context and
   * the phone opens this page over plain http:// on the LAN — there the field is
   * selected instead, so long-press / Ctrl+C still copies the key.
   */
  const copyKey = async () => {
    const value = (form.remoteAccessKey ?? "").trim();
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      keyInputRef.current?.select();
      return;
    }
    setKeyCopied(true);
    window.setTimeout(() => setKeyCopied(false), 1500);
  };

  return (
    <div className={styles.page}>
      {/* Save lives in the page head, so only a page whose form has one warns:
          the leaves that save on their own press write the settings already. */}
      <UnsavedChangesGuard active={formDirty && pageHasSave} onDiscard={discardChanges} />
      <div className={styles.mobileSearch}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
          <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
          <path d="M16 16l4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <input
          type="search"
          value={settingsQuery}
          onChange={(e) => setSettingsQuery(e.target.value)}
          placeholder={t("settings.searchPlaceholder")}
          aria-label={t("settings.searchPlaceholder")}
        />
        {settingsQuery ? (
          <button
            type="button"
            className={styles.mobileSearchClear}
            aria-label={t("settings.searchClear")}
            onClick={() => setSettingsQuery("")}
          >
            ×
          </button>
        ) : null}
      </div>
      <SettingsCategoryProvider value={eyebrow}>
      <form
        className={styles.panel}
        onSubmit={(e) => void onSubmit(e)}
        // Enter in a field is a keystroke, not "Save": the page has one Save
        // button, and a half-typed command or key must not submit every
        // setting of the form. A textarea keeps its newline.
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          const target = e.target as HTMLElement;
          if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON") return;
          e.preventDefault();
        }}
      >
        <SettingsSearchProvider query={settingsQuery} filtering={viewingResults}>
        {settingsQuery.trim() && !viewingResults && (
          <div className={styles.searchBackBar}>
            <button type="button" className={styles.searchBackBtn} onClick={() => setViewingResults(true)}>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                <path d="M19 12H5M12 19l-7-7 7-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              {t("settings.searchBackToResults")}
            </button>
            <span className={styles.searchBackQueryTag}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden>
                <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
                <path d="M16 16l4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
              <span className={styles.searchBackQueryText}>{settingsQuery}</span>
            </span>
          </div>
        )}
        {/* The page's name and what it is for — nothing else: export and import
            are not here but on the settings-file leaf of the tree, since a
            button that moves the whole install's setup has no business on the
            page of each setting. */}
        {(!settingsQuery.trim() || !viewingResults) && (
        <header className={styles.header}>
          <div>
            {eyebrow ? (
              <p className={styles.eyebrow}>{highlightText(eyebrow, settingsQuery)}</p>
            ) : null}
            <h1>{highlightText(title, settingsQuery)}</h1>
            <p className={styles.lead}>{highlightText(subtitle, settingsQuery)}</p>
          </div>
          {pageHasSave ? (
            <div className={styles.headerActions}>
              <button type="submit" className={styles.primaryBtn} disabled={!formDirty}>
                {t("common.save")}
              </button>
            </div>
          ) : null}
        </header>
        )}

        {settingsQuery.trim() && viewingResults ? (
          <SearchResults hits={searchHits} query={settingsQuery} adapters={adapters} onNavigate={(s, l) => { setViewingResults(false); navigate(settingsPath(s as SettingsSection, l as SettingsLeaf)); }} />
        ) : (<div style={{ display: "contents" }}>
        {section === "agent" && leaf === "connect" && (
          <>
            <p className={styles.hint}>{t("settings.agentEnabledHint")}</p>
            <SettingTable framed>
              {providerRows.map((item) => {
                const known = agentAvailability[item.id];
                const checking = item.enabled && known !== true && known !== false;
                const online = known === true;
                const adapter = item.adapter;
                // The built-in agent spawns nothing: its knobs are its own
                // section, so its row keeps only the switch.
                const spawn = adapter.commandField !== "";
                const stored = form as unknown as Record<string, unknown>;
                const command = String(stored[adapter.commandField] ?? "");
                const args = stored[adapter.argsField];
                const keyField = adapter.apiKeyField as ApiKeyField | undefined;
                const apiKey = keyField ? String(stored[keyField] ?? "") : "";
                const env = form.adapterEnv?.[item.id] ?? {};
                const envText = envDrafts[item.id] ?? formatEnvLines(env);
                const setEnv = (next: string) => {
                  setEnvDrafts((drafts) => ({ ...drafts, [item.id]: next }));
                  patch("adapterEnv", {
                    ...(form.adapterEnv ?? {}),
                    [item.id]: parseEnvLines(next),
                  });
                };
                const launchOpen = openLaunch === item.id;
                return (
                  <Fragment key={item.id}>
                  <SettingRow
                    layout="row"
                    terms={[
                      item.title,
                      item.description,
                      t("settings.enabled"),
                      t("settings.disabled"),
                      t("settings.agentLaunch"),
                      ...(spawn ? [adapter.defaultCommand, ...adapter.defaultArgs] : []),
                      ...Object.keys(env),
                    ]}
                    label={item.title}
                    hint={highlightText(item.description, settingsQuery)}
                  >
                    <span className={styles.providerRowControl}>
                      <span className={styles.providerProbeInline}>
                        {!item.enabled
                          ? t("settings.disabled")
                          : checking
                            ? t("common.checking")
                            : online
                              ? t("common.online")
                              : t("common.offline")}
                      </span>
                      <Toggle
                        variant="switch"
                        checked={item.enabled}
                        onChange={(next) => setProviderEnabled(item.id, next)}
                        label={t("settings.enabled")}
                      />
                      {spawn ? (
                        <button
                          type="button"
                          className={styles.agentLaunchBtn}
                          aria-expanded={launchOpen}
                          aria-label={`${item.title} · ${t("settings.agentLaunch")}`}
                          title={`${item.title} · ${t("settings.agentLaunch")}`}
                          onClick={() => setOpenLaunch(launchOpen ? null : item.id)}
                        >
                          {/* Sliders: the launch knobs of this one agent. */}
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                            <path d="M4 7h10M18 7h2M4 17h4M12 17h8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                            <circle cx="16" cy="7" r="2" stroke="currentColor" strokeWidth="2" />
                            <circle cx="10" cy="17" r="2" stroke="currentColor" strokeWidth="2" />
                          </svg>
                        </button>
                      ) : null}
                    </span>
                  </SettingRow>
                  {spawn && launchOpen ? (
                    <div className={styles.agentLaunchPanel}>
                          <div className={styles.cliFields}>
                            <label className={styles.cliField}>
                              <span className={styles.cliFieldLabel}>
                                {t("settings.cliCommand")}
                              </span>
                              <input
                                value={command}
                                onChange={(e) => patchAny(adapter.commandField, e.target.value)}
                                placeholder={adapter.defaultCommand}
                                aria-label={`${item.title} · ${t("settings.cliCommand")}`}
                              />
                            </label>
                            <label className={styles.cliField}>
                              <span className={styles.cliFieldLabel}>
                                {t("settings.cliArgs")}
                              </span>
                              <input
                                value={Array.isArray(args) ? args.join(" ") : ""}
                                onChange={(e) =>
                                  patchAny(
                                    adapter.argsField,
                                    e.target.value.split(/\s+/).filter(Boolean),
                                  )
                                }
                                placeholder={adapter.defaultArgs.join(" ")}
                                aria-label={`${item.title} · ${t("settings.cliArgs")}`}
                              />
                            </label>
                          </div>
                          {keyField ? (
                            <label className={styles.cliField}>
                              <span className={styles.cliFieldLabel}>{adapter.envApiKeyName}</span>
                              <div className={styles.secretRow}>
                                <input
                                  type="password"
                                  value={apiKey}
                                  onChange={(e) => patchAny(keyField, e.target.value)}
                                  autoComplete="off"
                                  aria-label={`${item.title} · ${adapter.envApiKeyName}`}
                                />
                                <button
                                  type="button"
                                  className={styles.clearKeyBtn}
                                  disabled={!apiKey.trim()}
                                  title={t("settings.removeKey")}
                                  onClick={() => void clearApiKey(keyField)}
                                >
                                  {t("common.delete")}
                                </button>
                              </div>
                            </label>
                          ) : null}
                          {/* The env of this one process: whatever name its CLI
                              reads its key from, it is typed here and nowhere else. */}
                          <label className={styles.cliField}>
                            <span className={styles.cliFieldLabel}>{t("settings.agentEnv")}</span>
                            <textarea
                              className={styles.mcpJsonInput}
                              rows={3}
                              spellCheck={false}
                              placeholder={"KEY=VALUE"}
                              value={envText}
                              aria-label={`${item.title} · ${t("settings.agentEnv")}`}
                              onChange={(e) => setEnv(e.target.value)}
                              onBlur={() =>
                                setEnvDrafts((drafts) => {
                                  const { [item.id]: _done, ...rest } = drafts;
                                  return rest;
                                })
                              }
                            />
                            <span className={styles.cliFieldLabel}>
                              {t("settings.agentEnvHint")}
                            </span>
                          </label>
                    </div>
                  ) : null}
                  </Fragment>
                );
              })}
            </SettingTable>
            <SettingTable framed>
              <SettingRow
                layout="row"
                label={t("settings.defaultAgent")}
                hint={t("settings.defaultAgentHint")}
                terms={[t("settings.defaultAgent"), t("settings.defaultAgentHint")]}
              >
                <OptionPicker
                  variant="block"
                  placement="down"
                  className={styles.rowPicker}
                  menuTitle={t("settings.defaultAgent")}
                  value={form.defaultProvider}
                  onChange={(v) => {
                    const id = v as AgentProvider;
                    patch("defaultProvider", id);
                    void saveSettings({
                      defaultProvider: id,
                      defaultModel: form.defaultModelByProvider?.[id] ?? "",
                      defaultModelParams: form.defaultModelParamsByProvider?.[id] ?? {},
                    });
                  }}
                  options={providers.map((item) => ({
                    value: item.id,
                    label: item.title,
                  }))}
                />
              </SettingRow>
            </SettingTable>

            <p className={styles.hint}>{t("settings.customAgentsHint")}</p>
            <SettingTable framed>
              {customAgents.map((agent) => (
                <SettingRow
                  key={agent.id}
                  layout="row"
                  terms={[
                    t("settings.customAgents"),
                    agent.label,
                    agent.id,
                    agent.command,
                    ...agent.args,
                  ]}
                  label={agent.label}
                  hint={[agent.command, ...agent.args].join(" ")}
                >
                  <span className={styles.providerRowControl}>
                    <span className={styles.providerProbeInline}>
                      {agentTest && agentTest.id === agent.id
                        ? agentTest.ok
                          ? t("common.online")
                          : t("common.offline")
                        : t("settings.customAgentUntested")}
                    </span>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => void runAgentProbe(agent.id)}
                    >
                      {t("settings.customAgentTest")}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => {
                        setAgentError("");
                        setAgentTest(null);
                        setAgentDraft(draftFromSpec(agent));
                      }}
                    >
                      {t("common.edit")}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => removeAgent(agent.id)}
                    >
                      {t("common.delete")}
                    </button>
                  </span>
                </SettingRow>
              ))}
              {customAgents.length === 0 ? (
                <SettingRow
                  layout="row"
                  label={t("settings.customAgentsEmpty")}
                  hint={t("settings.customAgentsEmptyHint")}
                />
              ) : null}
            </SettingTable>

            {agentTest ? (
              <p
                role="status"
                className={`${styles.customAgentTestResult}${
                  agentTest.ok ? "" : ` ${styles.customAgentTestResultError}`
                }`}
              >
                {agentTest.ok
                  ? t("settings.customAgentTestOk", {
                      models: String(agentTest.models),
                      modes: String(agentTest.modes),
                      message: agentTest.message,
                    })
                  : t("settings.customAgentTestFail", { error: agentTest.message })}
              </p>
            ) : null}

            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() => {
                setAgentError("");
                setAgentTest(null);
                setAgentDraft(draftFromSpec());
              }}
            >
              + {t("settings.customAgentAdd")}
            </button>

            {agentDraft && (
              <div className={styles.mcpForm}>
                <input
                  className={styles.mcpInput}
                  placeholder={t("settings.customAgentLabel")}
                  value={agentDraft.label}
                  onChange={(e) => {
                    const label = e.target.value;
                    setAgentDraft((draft) =>
                      draft
                        ? {
                            ...draft,
                            label,
                            id: draft.idTouched ? draft.id : normalizeCustomAgentId(label),
                          }
                        : draft,
                    );
                  }}
                />
                <input
                  className={styles.mcpInput}
                  placeholder={t("settings.customAgentId")}
                  value={agentDraft.id}
                  onChange={(e) =>
                    setAgentDraft((draft) =>
                      draft ? { ...draft, id: e.target.value, idTouched: true } : draft,
                    )
                  }
                />
                <input
                  className={styles.mcpInput}
                  placeholder={t("settings.customAgentCommand")}
                  value={agentDraft.command}
                  onChange={(e) =>
                    setAgentDraft((draft) => (draft ? { ...draft, command: e.target.value } : draft))
                  }
                />
                <input
                  className={styles.mcpInput}
                  placeholder={t("settings.customAgentArgs")}
                  value={agentDraft.argsText}
                  onChange={(e) =>
                    setAgentDraft((draft) => (draft ? { ...draft, argsText: e.target.value } : draft))
                  }
                />
                <input
                  className={styles.mcpInput}
                  placeholder={t("settings.customAgentBinaryDirs")}
                  value={agentDraft.binaryDirsText}
                  onChange={(e) =>
                    setAgentDraft((draft) =>
                      draft ? { ...draft, binaryDirsText: e.target.value } : draft,
                    )
                  }
                />
                <label className={styles.mcpJsonBlock}>
                  <span className={styles.mcpHeadersLabel}>{t("settings.customAgentEnv")}</span>
                  <textarea
                    className={styles.mcpJsonInput}
                    rows={4}
                    spellCheck={false}
                    placeholder={"KEY=VALUE"}
                    value={agentDraft.envText}
                    onChange={(e) =>
                      setAgentDraft((draft) => (draft ? { ...draft, envText: e.target.value } : draft))
                    }
                  />
                </label>
                <OptionPicker
                  variant="block"
                  placement="down"
                  menuTitle={t("settings.customAgentRestoreMode")}
                  value={agentDraft.restoreMode}
                  onChange={(v) =>
                    setAgentDraft((draft) =>
                      draft ? { ...draft, restoreMode: v as AdapterRestoreMode } : draft,
                    )
                  }
                  options={[
                    { value: "resume", label: "session/resume" },
                    { value: "load", label: "session/load" },
                    { value: "new", label: t("settings.customAgentRestoreNew") },
                  ]}
                />
                <label className={styles.mcpTlsRow}>
                  <input
                    type="checkbox"
                    checked={agentDraft.parameterizedModelPicker}
                    onChange={(e) =>
                      setAgentDraft((draft) =>
                        draft ? { ...draft, parameterizedModelPicker: e.target.checked } : draft,
                      )
                    }
                  />
                  <span>{t("settings.customAgentParams")}</span>
                  <span className={styles.mcpTlsHint}>{t("settings.customAgentParamsHint")}</span>
                </label>
                {agentError ? <p className={styles.fieldHint}>{agentError}</p> : null}
                <div className={styles.mcpFormActions}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      setAgentDraft(null);
                      setAgentError("");
                    }}
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={!agentDraft.command.trim()}
                    onClick={saveAgent}
                  >
                    {t("common.save")}
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {section === "interface" && leaf === "appearance" && (
          <SettingTable>
            <SettingRow label={t("settings.sidebarCollapse")} hint={t("settings.sidebarCollapseHint")}>
              <OptionPicker
                variant="block"
                placement="down"
                menuTitle={t("settings.sidebarCollapse")}
                value={form.sidebarCollapse}
                onChange={(v) => patch("sidebarCollapse", v as AppSettings["sidebarCollapse"])}
                options={[
                  { value: "full", label: t("settings.sidebarCollapseFull") },
                  { value: "rail", label: t("settings.sidebarCollapseRail") },
                ]}
              />
            </SettingRow>

            <SettingRow label={t("settings.fontFamily")} hint={t("settings.fontFamilyHint")}>
              <OptionPicker
                variant="block"
                placement="down"
                menuTitle={t("settings.fontFamily")}
                value={form.fontFamily ?? ""}
                onChange={(v) => patch("fontFamily", v)}
                options={[
                  { value: "", label: t("common.default") },
                  { value: "figtree", label: "Figtree" },
                  { value: "inter", label: "Inter" },
                  { value: "system", label: t("settings.fontSystem") },
                ]}
              />
            </SettingRow>

            <SettingRow label={t("settings.fontSize")} hint={t("settings.fontSizeHint")}>
              <OptionPicker
                variant="block"
                placement="down"
                menuTitle={t("settings.fontSize")}
                value={form.fontSize ?? ""}
                onChange={(v) => patch("fontSize", v)}
                options={[
                  { value: "", label: t("common.default") },
                  { value: "sm", label: t("settings.fontSizeSmall") },
                  { value: "lg", label: t("settings.fontSizeLarge") },
                ]}
              />
            </SettingRow>

            <SettingRow label={t("settings.showBootSplash")} hint={t("settings.showBootSplashHint")}>
              <Toggle
                checked={Boolean(form.showBootSplash)}
                onChange={(v) => patch("showBootSplash", v)}
                label={t("settings.showBootSplash")}
              />
            </SettingRow>
          </SettingTable>
        )}

        {section === "interface" && leaf === "hotkeys" && (
          <HotkeyTable
            groups={[
              {
                id: "app",
                title: t("settings.hotkeysApp"),
                hint: t("settings.hotkeysAppHint"),
                rows: ([
                  ["settings", t("settings.hotkeysAppSettings"), t("settings.hotkeysAppSettingsHint")],
                  ["export", t("settings.hotkeysAppExport"), t("settings.hotkeysAppExportHint")],
                ] as const).map(([action, label, hint]) => ({
                  id: action,
                  label,
                  hint,
                  control: (
                    <HotkeyInput
                      value={bindings[action]}
                      defaultValue={DEFAULT_HOTKEYS[action]}
                      onCommit={(binding) => commitHotkey(action, binding)}
                    />
                  ),
                })),
              },
              {
                id: "flow",
                title: t("settings.hotkeysFlow"),
                hint: t("settings.hotkeysFlowHint"),
                rows: ([
                  ["undo", t("settings.hotkeysFlowUndo"), t("settings.hotkeysFlowUndoHint")],
                  ["redo", t("settings.hotkeysFlowRedo"), t("settings.hotkeysFlowRedoHint")],
                ] as const).map(([action, label, hint]) => ({
                  id: action,
                  label,
                  hint,
                  control: (
                    <HotkeyInput
                      value={bindings[action]}
                      defaultValue={DEFAULT_HOTKEYS[action]}
                      onCommit={(binding) => commitHotkey(action, binding)}
                    />
                  ),
                })),
              },
              {
                id: "messages",
                title: t("settings.hotkeysMessages"),
                hint: t("settings.hotkeysMessagesHint"),
                rows: ([
                  ["copy", t("common.copy")],
                  ["copyMessage", t("settings.hotkeysCopyAll")],
                  ["edit", t("common.edit")],
                  ["like", t("common.like")],
                  ["dislike", t("common.dislike")],
                  ["share", t("common.share")],
                  ["regenerate", t("chat.regenerate")],
                  ["readAloud", t("chat.readAloud")],
                ] as const).map(([action, label]) => ({
                  id: action,
                  label,
                  control: (
                    <HotkeyInput
                      value={bindings[action]}
                      defaultValue={DEFAULT_HOTKEYS[action]}
                      onCommit={(binding) => commitHotkey(action, binding)}
                    />
                  ),
                })),
              },
              {
                id: "composer",
                title: t("settings.hotkeysComposer"),
                rows: [
                  {
                    id: "modeCycle",
                    label: t("settings.hotkeysModeNext"),
                    hint: t("settings.hotkeysComposerShiftHint", { modes: modeRing }),
                    control: (
                      <>
                        <kbd className={styles.hotkey}>Shift</kbd>
                        <Toggle
                          checked={form.chatShiftModeCycle !== false}
                          onChange={(on) => {
                            patch("chatShiftModeCycle", on);
                            void saveSettings({ chatShiftModeCycle: on });
                          }}
                          label={t("settings.hotkeysModeNext")}
                        />
                      </>
                    ),
                  },
                ],
              },
              {
                id: "files",
                title: t("settings.hotkeysFiles"),
                hint: t("settings.hotkeysFilesHint"),
                rows: [
                  {
                    id: "lmb",
                    label: t("settings.hotkeysFileLmb"),
                    hint: t("settings.hotkeysFileLmbHint"),
                    control: <kbd className={styles.hotkey}>{t("settings.hotkeysMouseLeft")}</kbd>,
                  },
                  {
                    id: "rmb",
                    label: t("settings.hotkeysFileRmb"),
                    hint: t("settings.hotkeysFileRmbHint"),
                    control: <kbd className={styles.hotkey}>{t("settings.hotkeysMouseRight")}</kbd>,
                  },
                ],
              },
              {
                id: "editor",
                title: t("settings.hotkeysEditor"),
                hint: t("settings.hotkeysEditorHint"),
                rows: ([
                  ["definition", t("settings.hotkeysEditorDefinition"), form.editorKeyDefinition],
                  ["usages", t("settings.hotkeysEditorUsages"), form.editorKeyUsages],
                  ["save", t("settings.hotkeysEditorSave"), form.editorKeySave],
                  ["ask", t("settings.hotkeysEditorAsk"), form.editorKeyAsk],
                  ["format", t("settings.hotkeysEditorFormat"), form.editorKeyFormat],
                ] as const).map(([action, label, combo]) => ({
                  id: action,
                  label,
                  control: (
                    <kbd className={styles.hotkey}>{combo || DEFAULT_EDITOR_KEYS[action]}</kbd>
                  ),
                })),
              },
            ]}
          />
        )}

        {section === "interface" && leaf === "board" && (
          <SettingTable>
            <SettingRow label={t("settings.boardAddCardStyle")} hint={t("settings.boardAddCardStyleHint")}>
              <OptionPicker
                variant="block"
                placement="down"
                menuTitle={t("settings.boardAddCardStyle")}
                value={form.boardAddCardStyle ?? "card"}
                onChange={(v) => patch("boardAddCardStyle", v as AppSettings["boardAddCardStyle"])}
                options={[
                  { value: "card", label: t("settings.boardAddCardStyleCard") },
                  { value: "compact", label: t("settings.boardAddCardStyleCompact") },
                  { value: "hidden", label: t("settings.boardAddCardStyleHidden") },
                ]}
              />
            </SettingRow>

            <SettingRow
              label={t("settings.boardTaskAgentPicker")}
              hint={t("settings.boardTaskAgentPickerHint")}
            >
              <Toggle
                checked={form.boardTaskAgentPicker !== false}
                onChange={(v) => patch("boardTaskAgentPicker", v)}
                label={t("settings.boardTaskAgentPicker")}
              />
            </SettingRow>

            <SettingRow
              label={t("settings.boardTaskModelPicker")}
              hint={t("settings.boardTaskModelPickerHint")}
            >
              <Toggle
                checked={form.boardTaskModelPicker !== false}
                onChange={(v) => patch("boardTaskModelPicker", v)}
                label={t("settings.boardTaskModelPicker")}
              />
            </SettingRow>

            <SettingRow
              label={t("settings.boardTaskEffortPicker")}
              hint={t("settings.boardTaskEffortPickerHint")}
            >
              <Toggle
                checked={form.boardTaskEffortPicker !== false}
                onChange={(v) => patch("boardTaskEffortPicker", v)}
                label={t("settings.boardTaskEffortPicker")}
              />
            </SettingRow>

            <SettingRow
              label={t("settings.boardShowFirstMessage")}
              hint={t("settings.boardShowFirstMessageHint")}
            >
              <Toggle
                checked={form.boardShowFirstMessage ?? true}
                onChange={(v) => patch("boardShowFirstMessage", v)}
                label={t("settings.boardShowFirstMessage")}
              />
            </SettingRow>

            <SettingRow
              label={t("settings.boardCardCheckboxes")}
              hint={t("settings.boardCardCheckboxesHint")}
            >
              <Toggle
                checked={form.boardCardCheckboxes ?? true}
                onChange={(v) => patch("boardCardCheckboxes", v)}
                label={t("settings.boardCardCheckboxes")}
              />
            </SettingRow>
          </SettingTable>
        )}

        {/* The app itself: what it does, where its sources and package live,
            and the newest build npm has — the popup's update, reachable also
            for a reader who pressed "Позже" on it. */}
        {section === "about" && <AppAboutRows />}

        {/* The settings file: the two actions that move the whole install's
            setup, on the same page as the app they belong to rather than a
            section of their own. */}
        {section === "about" && (
          <>
            <p className={styles.eyebrow}>{t("settings.importExport")}</p>
          <SettingTable>
            <SettingRow
              label={t("settings.exportSettings")}
              hint={t("settings.exportSettingsHint")}
            >
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={settingsFileBusy}
                onClick={() => void exportSettingsFile()}
              >
                {t("settings.exportSettingsFile")}
              </button>
            </SettingRow>

            <SettingRow
              label={t("settings.importSettings")}
              hint={t("settings.importSettingsHint")}
            >
              {/* The same pick control the folder rows use, in its file kind:
                  the page's dialog on a click, the app's own browser on a
                  right click or on a phone, whose file dialog cannot reach
                  the server's disk. */}
              <PickButton
                kind="file"
                accept="application/json,.json"
                className={styles.secondaryBtn}
                caption={t("common.selectFile")}
                disabled={settingsFileBusy}
                onPickFile={(file) => void importSettingsFile(file)}
                onPick={(pathOnServer) => void importSettingsFromServer(pathOnServer)}
              />
            </SettingRow>
          </SettingTable>
          </>
        )}

        {section === "interface" && leaf === "colors" && (
          <SettingTable>
            <SettingRow label={t("settings.lightScheme")} hint={t("settings.lightSchemeHint")}>
              <div className={styles.schemeGridInline}>
                <SchemeCard
                  active={!form.lightScheme}
                  name={t("common.default")}
                  colors={[
                    SYSTEM_SWATCH.light.accent,
                    SYSTEM_SWATCH.light.bg,
                    SYSTEM_SWATCH.light.surface,
                  ]}
                  onClick={() => patch("lightScheme", "")}
                />
                {LIGHT_SCHEMES.map((s) => (
                  <SchemeCard
                    key={s.id}
                    active={form.lightScheme === s.id}
                    name={s.name}
                    colors={[s.vars["--accent"], s.vars["--bg"], s.vars["--surface"]]}
                    onClick={() => patch("lightScheme", s.id)}
                  />
                ))}
                <div
                  className={`${styles.schemeCard} ${styles.schemeCardCustom}${
                    form.lightScheme === "custom" ? ` ${styles.schemeCardActive}` : ""
                  }`}
                  onClick={() => patch("lightScheme", "custom")}
                >
                  <span className={styles.schemeDots} aria-hidden>
                    <span
                      className={styles.schemeDot}
                      style={{ background: form.lightAccent || SYSTEM_SWATCH.light.accent }}
                    />
                    <span
                      className={styles.schemeDot}
                      style={{ background: form.lightBg || SYSTEM_SWATCH.light.bg }}
                    />
                    <span
                      className={styles.schemeDot}
                      style={{ background: form.lightSurface || SYSTEM_SWATCH.light.surface }}
                    />
                  </span>
                  <span className={styles.schemeCardName}>{t("settings.customScheme")}</span>
                  <div
                    className={styles.customPickers}
                    onClick={(e) => e.stopPropagation()}
                    role="group"
                    aria-label={t("settings.customScheme")}
                  >
                    <label title={t("settings.customAccent")}>
                      <input
                        type="color"
                        value={form.lightAccent || SYSTEM_SWATCH.light.accent}
                        onChange={(e) => {
                          patch("lightAccent", e.target.value);
                          patch("lightScheme", "custom");
                        }}
                      />
                    </label>
                    <label title={t("settings.customBg")}>
                      <input
                        type="color"
                        value={form.lightBg || SYSTEM_SWATCH.light.bg}
                        onChange={(e) => {
                          patch("lightBg", e.target.value);
                          patch("lightScheme", "custom");
                        }}
                      />
                    </label>
                    <label title={t("settings.customSurface")}>
                      <input
                        type="color"
                        value={form.lightSurface || SYSTEM_SWATCH.light.surface}
                        onChange={(e) => {
                          patch("lightSurface", e.target.value);
                          patch("lightScheme", "custom");
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </SettingRow>

            <SettingRow label={t("settings.darkScheme")} hint={t("settings.darkSchemeHint")}>
              <div className={styles.schemeGridInline}>
                <SchemeCard
                  active={!form.darkScheme}
                  name={t("common.default")}
                  colors={[
                    SYSTEM_SWATCH.dark.accent,
                    SYSTEM_SWATCH.dark.bg,
                    SYSTEM_SWATCH.dark.surface,
                  ]}
                  onClick={() => patch("darkScheme", "")}
                />
                {DARK_SCHEMES.map((s) => (
                  <SchemeCard
                    key={s.id}
                    active={form.darkScheme === s.id}
                    name={s.name}
                    colors={[s.vars["--accent"], s.vars["--bg"], s.vars["--surface"]]}
                    onClick={() => patch("darkScheme", s.id)}
                  />
                ))}
                <div
                  className={`${styles.schemeCard} ${styles.schemeCardCustom}${
                    form.darkScheme === "custom" ? ` ${styles.schemeCardActive}` : ""
                  }`}
                  onClick={() => patch("darkScheme", "custom")}
                >
                  <span className={styles.schemeDots} aria-hidden>
                    <span
                      className={styles.schemeDot}
                      style={{ background: form.darkAccent || SYSTEM_SWATCH.dark.accent }}
                    />
                    <span
                      className={styles.schemeDot}
                      style={{ background: form.darkBg || SYSTEM_SWATCH.dark.bg }}
                    />
                    <span
                      className={styles.schemeDot}
                      style={{ background: form.darkSurface || SYSTEM_SWATCH.dark.surface }}
                    />
                  </span>
                  <span className={styles.schemeCardName}>{t("settings.customScheme")}</span>
                  <div
                    className={styles.customPickers}
                    onClick={(e) => e.stopPropagation()}
                    role="group"
                    aria-label={t("settings.customScheme")}
                  >
                    <label title={t("settings.customAccent")}>
                      <input
                        type="color"
                        value={form.darkAccent || SYSTEM_SWATCH.dark.accent}
                        onChange={(e) => {
                          patch("darkAccent", e.target.value);
                          patch("darkScheme", "custom");
                        }}
                      />
                    </label>
                    <label title={t("settings.customBg")}>
                      <input
                        type="color"
                        value={form.darkBg || SYSTEM_SWATCH.dark.bg}
                        onChange={(e) => {
                          patch("darkBg", e.target.value);
                          patch("darkScheme", "custom");
                        }}
                      />
                    </label>
                    <label title={t("settings.customSurface")}>
                      <input
                        type="color"
                        value={form.darkSurface || SYSTEM_SWATCH.dark.surface}
                        onChange={(e) => {
                          patch("darkSurface", e.target.value);
                          patch("darkScheme", "custom");
                        }}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </SettingRow>
          </SettingTable>
        )}

        {section === "interface" && leaf === "voice" && (
          <>
            <SettingTable>
              <SettingRow label={t("settings.ttsVoiceGender")} hint={t("settings.ttsVoiceGenderHint")}>
                <OptionPicker
                  variant="block"
                  placement="down"
                  menuTitle={t("settings.ttsVoiceGender")}
                  value={form.ttsVoiceGender ?? ""}
                  onChange={(v) => patch("ttsVoiceGender", v as AppSettings["ttsVoiceGender"])}
                  options={[
                    { value: "", label: t("common.default") },
                    { value: "female", label: t("settings.ttsGenderFemale") },
                    { value: "male", label: t("settings.ttsGenderMale") },
                  ]}
                />
              </SettingRow>
              <SettingRow label={t("settings.ttsTest")}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => {
                    stopReadAloud();
                    setTtsTestEngine("idle");
                    // Test in the user's own language only (single voice,
                    // no mixing) — phrase comes from i18n.
                    const testText = t("settings.ttsTestText");
                    startReadAloud(
                      testText,
                      settings.locale === "en" ? "en" : "ru",
                      form.ttsVoiceGender ?? "",
                      {
                        onStart: () => setTtsTestEngine("browser"),
                        onEnd: () => setTtsTestEngine("idle"),
                      },
                    );
                  }}
                >
                  {t("settings.ttsTest")}
                </button>
                {ttsTestEngine !== "idle" && (
                  <span className={styles.ttsTestStatus}>{t("settings.ttsTestBrowser")}</span>
                )}
              </SettingRow>
            </SettingTable>

            {!ttsHasNatural && (
              <SearchGate terms={[t("settings.ttsNaturalHint"), t("settings.ttsOpenWindowsSpeech")]}>
              <div className={styles.ttsNaturalWarn}>
                <p className={styles.fieldHint}>{t("settings.ttsNaturalHint")}</p>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => window.open("ms-settings:speech", "_self")}
                >
                  {t("settings.ttsOpenWindowsSpeech")}
                </button>
              </div>
              </SearchGate>
            )}
          </>
        )}

        {section === "interface" && leaf === "chat" && (
          // No «Интерфейс:» in front of every row: the page head already names
          // the section, and the prefix repeated forty times is just noise.
          <SettingsCategoryProvider value="">
            <SettingsBlock
              title={t("settings.chatBlockMessages")}
              hint={t("settings.chatBlockMessagesHint")}
            >
              <ChatMessagesRows form={form} patch={patchAny} />
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.chatBlockChips")}
              hint={t("settings.chatBlockChipsHint")}
            >
              <ChatChipsRows form={form} patch={patchAny} />
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.chatBlockComposer")}
              hint={t("settings.chatBlockComposerHint")}
            >
              <ChatComposerRows form={form} patch={patchAny} />
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.chatBlockTree")}
              hint={t("settings.chatBlockTreeHint")}
            >
              <ChatTreeRows form={form} patch={patchAny} />
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.chatBlockHeader")}
              hint={t("settings.chatBlockHeaderHint")}
            >
              <ChatHeaderRows form={form} patch={patchAny} />
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.chatBlockLayout")}
              hint={t("settings.chatBlockLayoutHint")}
            >
              <ChatLayoutRows form={form} persistChatSplit={persistChatSplit} />
            </SettingsBlock>
            <SettingsBlock
              title={t("settings.chatTitleBlock")}
              hint={t("settings.chatTitleBlockHint")}
            >
              <ChatTitleRows form={form} patch={patchAny} />
            </SettingsBlock>
          </SettingsCategoryProvider>
        )}

        {section === "agent" && leaf === "model" && (
          providers.filter((p) => agentAvailability[p.id] === true).length === 0 ? (
            <p className={styles.hint}>{t("common.noAgentsOnline")}</p>
          ) : (
            <SettingTable>
              {providers
                .filter((p) => agentAvailability[p.id] === true)
                .map((item) => {
                  const models = modelsByProvider[item.id] ?? [];
                  const model = form.defaultModelByProvider?.[item.id] ?? "";
                  const modelParams = paramsByModelKey[`${item.id}:${model}`] ?? [];
                  const paramValues = form.defaultModelParamsByProvider?.[item.id] ?? {};
                  const parameterized =
                    adapters.find((a) => a.id === item.id)?.parameterizedModelPicker === true ||
                    item.id === "cursor";
                  const loadingFor = paramsLoadingKey?.startsWith(`${item.id}:`)
                    ? paramsLoadingKey.slice(item.id.length + 1)
                    : undefined;
                  const loadingParams =
                    Boolean(loadingFor) ||
                    (parameterized && modelsLoading && modelParams.length === 0);
                  const scopedParams: Record<string, ModelParamDto[]> = {};
                  for (const [key, list] of Object.entries(paramsByModelKey)) {
                    if (key.startsWith(`${item.id}:`)) {
                      scopedParams[key.slice(item.id.length + 1)] = list;
                    }
                  }
                  return (
                    <SettingRow
                      key={item.id}
                      layout="stack"
                      label={t("settings.defaultModelFor", { agent: item.title })}
                      terms={[model]}
                    >
                      <ModelPicker
                        model={model}
                        models={models}
                        params={modelParams}
                        paramValues={paramValues}
                        paramsByModel={scopedParams}
                        paramsLoading={loadingParams}
                        paramsLoadingFor={loadingFor}
                        showParamsMenu={parameterized || modelParams.length > 0}
                        onChange={(value) => {
                          saveDefaultModel(item.id, value, {});
                          void loadParamsForModel(item.id, value);
                        }}
                        onParamsChange={(target, next) => {
                          // The ⋯ flyout belongs to `target`: migrate against the
                          // target's own schema and make it the provider default.
                          const schema =
                            target === model ? modelParams : (scopedParams[target] ?? []);
                          const migrated =
                            schema.length === 0 ? next : migrateModelParamValues(next, schema);
                          saveDefaultModel(item.id, target, migrated);
                          if (target !== model) void loadParamsForModel(item.id, target);
                        }}
                        onParamsOpen={(value) => loadParamsForModel(item.id, value)}
                        onOpen={() => {
                          void api.warmModelParams(item.id);
                          if (model) void loadParamsForModel(item.id, model);
                          if (models.length) return;
                          void useAppStore.getState().fetchProviderModels(item.id).then((catalog) => {
                            if (!catalog) return;
                            setModelsByProvider((prev) => ({
                              ...prev,
                              [item.id]: catalog.models ?? [],
                            }));
                          });
                        }}
                        placement="down"
                        variant="block"
                        loading={modelsLoading && models.length === 0}
                        recentModels={form.recentModelsByProvider?.[item.id]}
                        favoriteModels={form.favoriteModelsByProvider?.[item.id]}
                        onToggleFavorite={(value) =>
                          useAppStore.getState().toggleFavoriteModel(item.id, value)
                        }
                      />
                    </SettingRow>
                  );
                })}
              {modelsError ? <p className={styles.hint}>{modelsError}</p> : null}
            </SettingTable>
          )
        )}

        {section === "builtin" && leaf === "presets" && (
          <>
            <p className={styles.hint}>{t("settings.builtinDesc")}</p>
            {/* Presets come first: they are what an agent picker shows, so a
                chat runs the profile its name promises. */}
            <BuiltinPresetsRows form={form} patch={patch} />
          </>
        )}

        {section === "builtin" && leaf === "generation" && (
          <>
            <SettingTable>
              <SettingRow
                label={t("settings.builtinMaxOutputTokens")}
                hint={t("settings.builtinMaxOutputTokensHint")}
              >
                <input
                  type="number"
                  className={styles.numberInput}
                  min={0}
                  max={BUILTIN_MAX_OUTPUT_TOKENS_MAX}
                  step={1024}
                  inputMode="numeric"
                  value={outputCapDraft}
                  aria-label={t("settings.builtinMaxOutputTokens")}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setOutputCapDraft(raw);
                    if (raw.trim() === "") return;
                    const parsed = Number(raw);
                    if (!Number.isFinite(parsed)) return;
                    patch("builtinMaxOutputTokens", normalizeBuiltinMaxOutputTokens(parsed));
                  }}
                  onBlur={() =>
                    setOutputCapDraft(String(form.builtinMaxOutputTokens ?? 0))
                  }
                />
              </SettingRow>
              <ContextNumberRow
                label={t("settings.builtinThinkingLimit")}
                hint={t("settings.builtinThinkingLimitHint")}
                value={form.builtinThinkingLimit ?? 0}
                min={0}
                max={BUILTIN_THINKING_LIMIT_MAX}
                onCommit={(v) => {
                  const next = normalizeBuiltinThinkingLimit(v);
                  patch("builtinThinkingLimit", next);
                  void saveSettings({ builtinThinkingLimit: next });
                }}
              />
              <ContextNumberRow
                label={t("settings.builtinTurnRetryAttempts")}
                hint={t("settings.builtinTurnRetryAttemptsHint")}
                value={form.builtinTurnRetryAttempts ?? 3}
                min={BUILTIN_TURN_RETRY_ATTEMPTS_MIN}
                max={BUILTIN_TURN_RETRY_ATTEMPTS_MAX}
                onCommit={(v) => {
                  const next = normalizeBuiltinTurnRetryAttempts(v);
                  patch("builtinTurnRetryAttempts", next);
                  void saveSettings({ builtinTurnRetryAttempts: next });
                }}
              />
            </SettingTable>
            {/* The context knobs share the page: both bound what one pass may
                spend — how much it thinks, and how much history it keeps. */}
            <BuiltinContextRows form={form} patch={patch} />
          </>
        )}

        {section === "builtin" && leaf === "providers" && (
          <>
            {/* Cards, not table rows: each provider is its own box, folded to
                a single header until the user opens it. */}
            <div className={styles.providerList}>
              {/* Plugin rows are merged in on read and are not editable here —
                  they get their own block below. */}
              {form.builtinProviders.filter((provider) => !provider.pluginId).map((provider, index) => {
                const displayName =
                  provider.name.trim() ||
                  `${t("settings.builtinProviderUntitled")} ${index + 1}`;
                const update = (patchRow: Partial<BuiltinProviderConfig>) =>
                  patch(
                    "builtinProviders",
                    form.builtinProviders.map((p, i) =>
                      i === index ? { ...p, ...patchRow } : p,
                    ),
                  );
                const remove = () =>
                  patch(
                    "builtinProviders",
                    form.builtinProviders.filter((_, i) => i !== index),
                  );
                const nameLabel = `${displayName} · ${t("settings.builtinProviderName")}`;
                const urlLabel = `${displayName} · ${t("settings.builtinUrlTitle")}`;
                const keyLabel = `${displayName} · ${t("settings.builtinKeyTitle")}`;
                const modelsLabel = `${displayName} · ${t("settings.builtinModelsTitle")}`;
                const keys = provider.apiKeys ?? [];
                const on = provider.enabled !== false;
                const open =
                  providerSearchActive || openProviderCards.includes(provider.id);
                const setOpen = (next: boolean) =>
                  setOpenProviderCards((prev) =>
                    next
                      ? prev.includes(provider.id)
                        ? prev
                        : [...prev, provider.id]
                      : prev.filter((id) => id !== provider.id),
                  );
                // A known kind brings its template: the endpoint, the headers
                // it asks for and the body it understands are filled in, so
                // the rows below hide behind "Advanced settings" — a search
                // shows them, since the hit may be in one of them.
                const template = builtinProviderTemplate(provider.kind);
                const advancedOpen = advancedProviderCards.includes(provider.id);
                // No template, nothing is filled in — so nothing is hidden.
                const advanced = !template || providerSearchActive || advancedOpen;
                const setAdvanced = (next: boolean) =>
                  setAdvancedProviderCards((prev) =>
                    next
                      ? prev.includes(provider.id)
                        ? prev
                        : [...prev, provider.id]
                      : prev.filter((id) => id !== provider.id),
                  );
                return (
                  <details
                    key={provider.id}
                    className={`${styles.providerCard}${on ? "" : ` ${styles.providerCardOff}`}`}
                    open={open}
                    onToggle={(e) => setOpen(e.currentTarget.open)}
                  >
                    <summary className={styles.providerCardSummary}>
                      <span className={styles.providerCardName}>{displayName}</span>
                      {provider.url.trim() ? (
                        <span className={styles.providerCardUrl}>{provider.url}</span>
                      ) : null}
                      <button
                        type="button"
                        role="switch"
                        className={styles.providerSwitch}
                        // A switched-off provider keeps its settings and just
                        // stops offering its models in the picker.
                        aria-checked={on}
                        aria-label={displayName}
                        // The switch shows the state, the tooltip names the
                        // action — the button it replaces said both.
                        title={t(
                          on ? "settings.builtinProviderDisable" : "settings.builtinProviderEnable",
                        )}
                        // Like Delete: acting inside the header must not fold
                        // or unfold the card it belongs to.
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          update({ enabled: !on });
                        }}
                      >
                        <span className={styles.providerSwitchTrack} aria-hidden />
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryBtn}
                        // The summary is the fold control, so deleting must not
                        // also unfold — or fold — the card it removes.
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          remove();
                        }}
                        aria-label={`${t("common.delete")} · ${displayName}`}
                      >
                        {t("common.delete")}
                      </button>
                    </summary>
                    <div className={styles.providerCardBody}>
                      <SettingTable>
                        {/* Which vendor this endpoint is. It is what the add
                            picker sets, what prefills the URL, and the reason
                            a spend row exists at all. */}
                        <SettingRow
                          layout="stack"
                          label={`${displayName} · ${t("settings.builtinProviderKind")}`}
                          hint={t("settings.builtinProviderKindHint")}
                          terms={[
                            ...BUILTIN_PROVIDER_PRESETS.map((preset) => preset.name),
                            t("settings.builtinProviderKindOther"),
                            t("settings.builtinProviderKind"),
                          ]}
                        >
                          {/* The vendor, not the plan: which base the plan lives
                              behind is the endpoint field below. */}
                          <OptionPicker
                            value={normalizeBuiltinProviderKind(provider.kind)}
                            options={BUILTIN_PROVIDER_KINDS.map((kind) => ({
                              value: kind,
                              label:
                                kind === "other"
                                  ? t("settings.builtinProviderKindOther")
                                  : BUILTIN_PROVIDER_KIND_NAMES[kind],
                            }))}
                            onChange={(value) => {
                              const kind = value as BuiltinProviderKind;
                              const next = builtinProviderTemplate(kind);
                              // Choosing a template fills what it stands for;
                              // an endpoint we know nothing about ("other")
                              // keeps whatever the row already holds.
                              update(
                                next
                                  ? {
                                      kind,
                                      url: next.url,
                                      ...(next.headers
                                        ? { headers: next.headers.map((row) => ({ ...row })) }
                                        : {}),
                                      ...(next.body !== undefined ? { body: next.body } : {}),
                                    }
                                  : { kind },
                              );
                            }}
                          />
                        </SettingRow>
                        {/* Only a template has something to hide: with the
                            fields already filled in, the row is here for the
                            reader who wants to change one of them. */}
                        {template ? (
                          <SettingRow
                            layout="stack"
                            label={`${displayName} · ${t("settings.builtinAdvancedTitle")}`}
                            hint={t("settings.builtinAdvancedHint")}
                            terms={[
                              t("settings.builtinAdvancedTitle"),
                              t("settings.builtinAdvancedHint"),
                              t("settings.builtinUrlTitle"),
                              t("settings.builtinHeadersTitle"),
                              t("settings.builtinBodyTitle"),
                            ]}
                          >
                            <Toggle
                              checked={advancedOpen}
                              onChange={setAdvanced}
                              label={`${displayName} · ${t("settings.builtinAdvancedTitle")}`}
                            />
                          </SettingRow>
                        ) : null}
                        <SettingRow
                          layout="stack"
                          label={nameLabel}
                          hint={t("settings.builtinProviderNameHint")}
                          terms={[provider.name, displayName]}
                        >
                          <input
                            type="text"
                            autoComplete="off"
                            value={provider.name}
                            onChange={(e) => update({ name: e.target.value })}
                            placeholder={t("settings.builtinProviderNamePlaceholder")}
                            aria-label={nameLabel}
                          />
                        </SettingRow>
                        {advanced ? (
                          <SettingRow
                            layout="stack"
                            label={urlLabel}
                            hint={t("settings.builtinUrlHint")}
                            terms={[provider.url]}
                          >
                            <input
                              type="text"
                              autoComplete="off"
                              spellCheck={false}
                              value={provider.url}
                              onChange={(e) => update({ url: e.target.value })}
                              placeholder="https://api.openai.com/v1"
                              aria-label={urlLabel}
                            />
                          </SettingRow>
                        ) : null}
                        <SettingRow
                          layout="stack"
                          label={keyLabel}
                          hint={t("settings.builtinKeyHint")}
                          terms={keys}
                        >
                          <BuiltinApiKeysEditor
                            label={displayName}
                            value={keys}
                            onChange={(apiKeys) => update({ apiKeys })}
                          />
                        </SettingRow>
                        {/* The mode only means something once there is a second
                            key to move to, so the row appears with it. */}
                        {keys.length > 1 ? (
                          <SettingRow
                            layout="stack"
                            label={`${displayName} · ${t("settings.builtinKeyMode")}`}
                            hint={t("settings.builtinKeyModeHint")}
                            terms={[
                              t("settings.builtinKeyModeRotate"),
                              t("settings.builtinKeyModeExhausted"),
                              t("settings.builtinKeyModeSmart"),
                            ]}
                          >
                            <div className={styles.keyModeChips}>
                              {(
                                [
                                  ["rotate", t("settings.builtinKeyModeRotate")],
                                  ["exhausted", t("settings.builtinKeyModeExhausted")],
                                  ["smart", t("settings.builtinKeyModeSmart")],
                                ] as const satisfies readonly (readonly [BuiltinKeyMode, string])[]
                              ).map(([mode, label]) => {
                                const on = normalizeBuiltinKeyMode(provider.apiKeyMode) === mode;
                                return (
                                  <button
                                    key={mode}
                                    type="button"
                                    className={`${styles.actionChip}${on ? ` ${styles.actionChipOn}` : ""}`}
                                    aria-pressed={on}
                                    onClick={() => update({ apiKeyMode: mode })}
                                  >
                                    {label}
                                  </button>
                                );
                              })}
                            </div>
                          </SettingRow>
                        ) : null}
                        {/* What the key has left, in the provider's own terms.
                            Only a known kind has an API to ask — an endpoint of
                            kind "other" gets no row rather than an empty one. */}
                        {hasBuiltinProviderLimits(provider.kind) ? (
                          <SettingRow
                            layout="stack"
                            label={`${displayName} · ${t("settings.builtinSpendTitle")}`}
                            hint={t("settings.builtinSpendHint")}
                            terms={[
                              t("settings.builtinSpendTitle"),
                              t("settings.builtinSpendHint"),
                              t("settings.builtinSpendRefresh"),
                              "limits",
                              "лимиты",
                              "balance",
                              "баланс",
                            ]}
                          >
                            <BuiltinProviderLimits
                              kind={normalizeBuiltinProviderKind(provider.kind)}
                              endpointUrl={provider.url}
                              // Limits are per key: the row lets the user pick
                              // which one of the pool it reads.
                              apiKeys={keys}
                              headers={provider.headers}
                              open={open}
                            />
                          </SettingRow>
                        ) : null}
                        {advanced ? (
                          <SettingRow
                            layout="stack"
                            label={`${displayName} · ${t("settings.builtinHeadersTitle")}`}
                            hint={t("settings.builtinHeadersHint", { sessionId: "{{sessionId}}" })}
                            terms={[provider.name]}
                          >
                            <BuiltinHeadersEditor
                              value={provider.headers ?? []}
                              onChange={(headers) => update({ headers })}
                            />
                          </SettingRow>
                        ) : null}
                        {advanced ? (
                          <SettingRow
                            layout="stack"
                            label={`${displayName} · ${t("settings.builtinBodyTitle")}`}
                            hint={t("settings.builtinBodyHint")}
                            terms={[provider.name, t("settings.builtinBodyTitle")]}
                          >
                            <textarea
                              className={styles.mcpFilesInput}
                              rows={3}
                              spellCheck={false}
                              value={provider.body ?? ""}
                              onChange={(e) => update({ body: e.target.value })}
                              aria-label={`${displayName} · ${t("settings.builtinBodyTitle")}`}
                              placeholder={'{"thinking":{"type":"disabled"}}'}
                            />
                          </SettingRow>
                        ) : null}
                        <SettingRow
                          layout="stack"
                          label={modelsLabel}
                          hint={t("settings.builtinModelsHint")}
                          terms={[provider.name]}
                        >
                          <BuiltinModelsEditor
                            endpointUrl={provider.url}
                            // The probe is one call: it uses the first key of the
                            // pool rather than spending a turn on the rotation.
                            apiKey={keys[0] ?? ""}
                            headers={provider.headers}
                            value={provider.models}
                            onChange={(models) => update({ models })}
                          />
                        </SettingRow>
                      </SettingTable>
                    </div>
                  </details>
                );
              })}
            </div>
            {/* Providers plugins ship (Settings → Plugins): the endpoint, the
                headers and the recommended models are the plugin's, the key is
                the user's — and a provider that needs a key stays out of the
                pickers until it is there. */}
            {builtinPluginProviders.length ? (
              <SettingTable>
                <SettingRow
                  layout="stack"
                  label={t("settings.pluginProvidersTitle")}
                  hint={t("settings.pluginProvidersHint")}
                  terms={[
                    t("settings.pluginProvidersTitle"),
                    t("settings.pluginProvidersHint"),
                  ]}
                >
                  {builtinPluginProviders.map((provider) => {
                    const fullId = provider.pluginId ?? "";
                    const override = form.pluginProviders?.[fullId] ?? {};
                    return (
                      <div key={provider.id} className={styles.providerCard}>
                        <div className={styles.providerCardSummary}>
                          <span className={styles.providerCardName}>{provider.name}</span>
                          <span className={styles.providerCardUrl}>{provider.url}</span>
                        </div>
                        <div className={styles.mcpRowDetail}>
                          <input
                            className={styles.mcpFilesInput}
                            type="password"
                            value={override.apiKey ?? ""}
                            spellCheck={false}
                            placeholder={t("settings.pluginProviderKey")}
                            aria-label={t("settings.pluginProviderKey")}
                            onChange={(e) => setPluginProvider(fullId, { apiKey: e.target.value })}
                          />
                        </div>
                        <div className={styles.mcpRowDetail}>
                          {provider.models.length} {t("settings.pluginsProvidersLabel")}
                          {provider.apiKeyHint ? (
                            <>
                              {" · "}
                              <a href={provider.apiKeyHint} target="_blank" rel="noreferrer">
                                {provider.apiKeyHint}
                              </a>
                            </>
                          ) : null}
                          {" · "}
                          <button
                            type="button"
                            className={styles.secondaryBtn}
                            onClick={() => resetPluginProvider(fullId)}
                          >
                            {t("settings.pluginProviderReset")}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </SettingRow>
              </SettingTable>
            ) : null}
            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.builtinProvidersTitle")}
                hint={
                  form.builtinProviders.length
                    ? t("settings.builtinProvidersHint")
                    : t("settings.builtinProvidersEmpty")
                }
                terms={[
                  t("settings.builtinProviderAdd"),
                  t("settings.builtinProvidersHint"),
                  t("settings.builtinProvidersEmpty"),
                ]}
              >
                <div className={styles.providerAdd}>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    aria-expanded={addProviderOpen}
                    onClick={() => setAddProviderOpen((open) => !open)}
                  >
                    + {t("settings.builtinProviderAdd")}
                  </button>
                  {/* The kind is asked first: it is what fills the endpoint and
                      what makes the spend row possible. "Other" is a blank
                      row — the way every provider used to be added. */}
                  {addProviderOpen ? (
                    <div
                      className={styles.actionChips}
                      role="group"
                      aria-label={t("settings.builtinProviderKind")}
                    >
                      {BUILTIN_PROVIDER_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className={styles.actionChip}
                          onClick={() => {
                            const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
                            patch("builtinProviders", [
                              ...form.builtinProviders,
                              {
                                id,
                                name: preset.name,
                                url: preset.url,
                                apiKeys: [],
                                models: [],
                                // The choice is a template: its headers and
                                // body are already the row's own.
                                ...(preset.headers
                                  ? { headers: preset.headers.map((row) => ({ ...row })) }
                                  : {}),
                                ...(preset.body !== undefined ? { body: preset.body } : {}),
                                // An absent kind is "other", so it is not stored.
                                ...(preset.kind === "other" ? {} : { kind: preset.kind }),
                              },
                            ]);
                            // A fresh provider comes unfolded: the key and the
                            // models are the next things to fill in.
                            setOpenProviderCards((prev) => [...prev, id]);
                            setAddProviderOpen(false);
                          }}
                        >
                          {preset.kind === "other"
                            ? t("settings.builtinProviderKindOther")
                            : preset.name}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </SettingRow>
            </SettingTable>
          </>
        )}

        {section === "builtin" && leaf === "prompt" && (
          <>
            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.builtinExtraInstructionsTitle")}
                hint={t("settings.builtinExtraInstructionsHint")}
                terms={[
                  t("settings.builtinExtraInstructionsTitle"),
                  t("settings.builtinExtraInstructionsHint"),
                  "system prompt",
                  "промпт",
                  "размышления",
                ]}
              >
                <textarea
                  className={styles.mcpFilesInput}
                  rows={4}
                  spellCheck={false}
                  value={form.builtinExtraInstructions ?? ""}
                  onChange={(e) => patch("builtinExtraInstructions", e.target.value)}
                  aria-label={t("settings.builtinExtraInstructionsTitle")}
                  placeholder={t("settings.builtinExtraInstructionsPlaceholder")}
                />
                {/* The head is frozen once per chat: a chat already running keeps
                    the instructions it started with, so the note says so before
                    the reader wonders why the edit did nothing — and says it in
                    the warning colour, not as one more grey hint. */}
                <p className={styles.extraInstructionsNote}>
                  {t("settings.builtinExtraInstructionsNote")}
                </p>
              </SettingRow>
            </SettingTable>

            <SettingTable>
              {/* The answer language: one line of the same system prompt, and the
                  only dial that shapes it. Three chips rather than a switch —
                  "follow the interface" is a choice, not the off state. */}
              <SettingRow
                label={t("settings.builtinReplyLanguage")}
                hint={t("settings.builtinReplyLanguageHint")}
                terms={[
                  t("settings.builtinReplyLanguage"),
                  t("settings.builtinReplyLanguageHint"),
                  "language",
                  "язык",
                  "русский",
                  "english",
                  "locale",
                ]}
              >
                <div className={styles.actionChips}>
                  {(
                    [
                      ["auto", t("settings.builtinReplyLanguageAuto")],
                      ["ru", t("settings.builtinReplyLanguageRu")],
                      ["en", t("settings.builtinReplyLanguageEn")],
                    ] as const
                  ).map(([id, label]) => {
                    const on = (form.builtinReplyLanguage ?? "auto") === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`${styles.actionChip}${on ? ` ${styles.actionChipOn}` : ""}`}
                        aria-pressed={on}
                        onClick={() => {
                          patch("builtinReplyLanguage", id);
                          // Applies at once: the next turn of a running chat is
                          // built with the new answer language.
                          void saveSettings({ builtinReplyLanguage: id });
                        }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </SettingRow>
              {/* The repository's own rules sit next to the skills: both are
                  instructions the agent reads from disk, and both lists are
                  patterns relative to the chat's folder. */}
              <SettingRow
                layout="stack"
                label={t("settings.builtinProjectRulesTitle")}
                hint={t("settings.builtinProjectRulesHint")}
                terms={[
                  t("settings.builtinProjectRulesTitle"),
                  t("settings.builtinProjectRulesHint"),
                  "AGENTS.md",
                  ".cursorrules",
                  ".cursor/rules",
                  "mdc",
                ]}
              >
                <textarea
                  className={styles.mcpFilesInput}
                  rows={3}
                  spellCheck={false}
                  value={projectRulesDraft ?? (form.builtinProjectRules ?? []).join("\n")}
                  onChange={(e) => {
                    setProjectRulesDraft(e.target.value);
                    patch("builtinProjectRules", parsePathLines(e.target.value));
                  }}
                  onBlur={() => setProjectRulesDraft(null)}
                  aria-label={t("settings.builtinProjectRulesTitle")}
                  placeholder={DEFAULT_BUILTIN_PROJECT_RULES.join("\n")}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => patch("builtinProjectRules", [...DEFAULT_BUILTIN_PROJECT_RULES])}
                >
                  {t("settings.builtinProjectRulesReset")}
                </button>
              </SettingRow>
              {/* The other half of the same story: what the agent is to look
                  at, and what it may walk past. */}
              <SettingRow
                layout="stack"
                label={t("settings.builtinIgnoreFilesTitle")}
                hint={t("settings.builtinIgnoreFilesHint")}
                terms={[
                  t("settings.builtinIgnoreFilesTitle"),
                  t("settings.builtinIgnoreFilesHint"),
                  ".gitignore",
                  ".cursorignore",
                  "gitignore",
                ]}
              >
                <textarea
                  className={styles.mcpFilesInput}
                  rows={3}
                  spellCheck={false}
                  value={ignoreFilesDraft ?? (form.builtinIgnoreFiles ?? []).join("\n")}
                  onChange={(e) => {
                    setIgnoreFilesDraft(e.target.value);
                    patch("builtinIgnoreFiles", parsePathLines(e.target.value));
                  }}
                  onBlur={() => setIgnoreFilesDraft(null)}
                  aria-label={t("settings.builtinIgnoreFilesTitle")}
                  placeholder={DEFAULT_IGNORE_FILES.join("\n")}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => patch("builtinIgnoreFiles", [...DEFAULT_IGNORE_FILES])}
                >
                  {t("settings.builtinIgnoreFilesReset")}
                </button>
              </SettingRow>
              {/* The picture line is one sentence of the same system prompt the
                  instructions above extend, so it lives in this group. */}
              <SettingRow
                label={t("settings.builtinMarkdownImages")}
                hint={t("settings.builtinMarkdownImagesHint")}
                terms={[
                  t("settings.builtinMarkdownImages"),
                  t("settings.builtinMarkdownImagesHint"),
                  "markdown",
                  "![shot](shot.png)",
                ]}
              >
                <Toggle
                  checked={form.builtinMarkdownImages !== false}
                  onChange={(v) => {
                    patch("builtinMarkdownImages", v);
                    // Applies at once, like the neighbouring switch: the next
                    // turn of a running chat is built with the new prompt.
                    void saveSettings({ builtinMarkdownImages: v });
                  }}
                  label={t("settings.builtinMarkdownImages")}
                />
              </SettingRow>
            </SettingTable>

            {/* File access shares the page with the prompt: the switch is what
                lets the agent open a folder kept outside the chat one. */}
            <SettingTable>
              <SettingRow
                label={t("settings.builtinAllowOutsideCwd")}
                hint={t("settings.builtinAllowOutsideCwdHint")}
                terms={[
                  t("settings.builtinAllowOutsideCwd"),
                  t("settings.builtinAllowOutsideCwdHint"),
                  "cwd",
                  "~/.agents/skills",
                ]}
              >
                <Toggle
                  checked={form.builtinAllowOutsideCwd === true}
                  onChange={(v) => {
                    patch("builtinAllowOutsideCwd", v);
                    // A switch applies at once, like the other built-in knobs:
                    // the agent reads it on its next tool call.
                    void saveSettings({ builtinAllowOutsideCwd: v });
                  }}
                  label={t("settings.builtinAllowOutsideCwd")}
                />
              </SettingRow>
              {/* The shell timeout sits with the file-access switch: both are
                  about what a tool may do once it reaches the machine. */}
              <ContextNumberRow
                label={t("settings.builtinBashTimeout")}
                hint={t("settings.builtinBashTimeoutHint")}
                value={form.builtinBashTimeoutSec ?? 15}
                min={BUILTIN_BASH_TIMEOUT_SEC_MIN}
                max={BUILTIN_BASH_TIMEOUT_SEC_MAX}
                onCommit={(v) => {
                  const next = normalizeBuiltinBashTimeoutSec(v);
                  patch("builtinBashTimeoutSec", next);
                  // A running chat reads it on its next bash call.
                  void saveSettings({ builtinBashTimeoutSec: next });
                }}
              />
            </SettingTable>
          </>
        )}

        {section === "builtin" && leaf === "tools" && (
          <>
            <SettingTable>
              {/* One switch per tool. The plan is the first: it shapes what a
                  turn looks like in the side panel, so a reader who wants the
                  plain transcript can turn it off. */}
              <SettingRow
                label={t("settings.builtinPlanTool")}
                hint={t("settings.builtinPlanToolHint")}
                terms={[
                  t("settings.builtinPlanTool"),
                  t("settings.builtinPlanToolHint"),
                  "plan",
                  "туду",
                  "todo",
                ]}
              >
                <Toggle
                  checked={form.builtinPlanTool !== false}
                  onChange={(v) => {
                    patch("builtinPlanTool", v);
                    // Applies at once: the next turn is built with the tool set
                    // and the prompt the switch decided.
                    void saveSettings({ builtinPlanTool: v });
                  }}
                  label={t("settings.builtinPlanTool")}
                />
              </SettingRow>
            </SettingTable>
          </>
        )}

        {/* Skills sit with the agents rather than with the built-in one: the
            folders and the shipped set are what every chat of every agent gets,
            so the page is one of the agent section's. */}
        {section === "agent" && leaf === "skills" && (
          <>
            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.builtinSkillPathsTitle")}
                hint={t("settings.builtinSkillPathsHint")}
                terms={[
                  t("settings.builtinSkillPathsTitle"),
                  t("settings.builtinSkillPathsHint"),
                  "SKILL.md",
                  ".agents/skills",
                  "~/.agents/skills",
                ]}
              >
                <textarea
                  className={styles.mcpFilesInput}
                  rows={3}
                  spellCheck={false}
                  value={skillPathsDraft ?? (form.builtinSkillPaths ?? []).join("\n")}
                  onChange={(e) => {
                    setSkillPathsDraft(e.target.value);
                    patch("builtinSkillPaths", parsePathLines(e.target.value));
                  }}
                  onBlur={() => setSkillPathsDraft(null)}
                  aria-label={t("settings.builtinSkillPathsTitle")}
                  placeholder={DEFAULT_BUILTIN_SKILL_PATHS.join("\n")}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => patch("builtinSkillPaths", [...DEFAULT_BUILTIN_SKILL_PATHS])}
                >
                  {t("settings.builtinSkillPathsReset")}
                </button>
              </SettingRow>
            </SettingTable>

            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.builtinSkillsTitle")}
                hint={t("settings.builtinSkillsHint")}
                terms={[
                  t("settings.builtinSkillsTitle"),
                  t("settings.builtinSkillsHint"),
                  t("settings.builtinSkillModeOff"),
                  t("settings.builtinSkillModeHidden"),
                  t("settings.builtinSkillModeListed"),
                  t("settings.builtinSkillModeActive"),
                  "SKILL.md",
                  "ponytail",
                  "скилл",
                ]}
              >
                {builtinSkills.length ? (
                  <div className={styles.allowlistSection}>
                    {builtinSkills.map((skill) => (
                      <div key={skill.name} className={styles.allowlistRow}>
                        <span className={styles.allowlistInput} title={skill.description}>
                          {skill.name}
                        </span>
                        <OptionPicker
                          variant="block"
                          placement="down"
                          className={styles.skillModePicker}
                          menuTitle={`${skill.name} · ${t("settings.builtinSkillsModeLabel")}`}
                          value={form.builtinSkillModes?.[skill.name.toLowerCase()] ?? skill.mode}
                          onChange={(v) =>
                            patch("builtinSkillModes", {
                              ...(form.builtinSkillModes ?? {}),
                              // Lower-cased: that is the key the agent looks up.
                              [skill.name.toLowerCase()]: v as SkillMode,
                            })
                          }
                          options={[
                            { value: "off", label: t("settings.builtinSkillModeOff") },
                            { value: "hidden", label: t("settings.builtinSkillModeHidden") },
                            { value: "listed", label: t("settings.builtinSkillModeListed") },
                            { value: "active", label: t("settings.builtinSkillModeActive") },
                          ]}
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <span>{t("settings.builtinSkillsEmpty")}</span>
                )}
              </SettingRow>
            </SettingTable>
          </>
        )}

        {section === "builtin" && leaf === "subagents" && (
          <>
            <SettingTable>
              <SettingRow
                label={t("settings.subagentsEnabled")}
                hint={t("settings.subagentsEnabledHint")}
                terms={[t("settings.subagentsEnabled"), t("settings.subagentsEnabledHint"), "task", "subagent"]}
              >
                <Toggle
                  checked={Boolean(form.builtinSubagents?.enabled)}
                  onChange={(v) =>
                    patch(
                      "builtinSubagents",
                      (form.builtinSubagents ?? DEFAULT_BUILTIN_SUBAGENTS).enabled === v
                        ? form.builtinSubagents
                        : { ...(form.builtinSubagents ?? DEFAULT_BUILTIN_SUBAGENTS), enabled: v },
                    )
                  }
                  label={t("settings.subagentsEnabled")}
                />
              </SettingRow>
              {form.builtinSubagents?.enabled ? (
                <>
                  <SettingRow
                    label={t("settings.subagentsAllowAdhoc")}
                    hint={t("settings.subagentsAllowAdhocHint")}
                    terms={[t("settings.subagentsAllowAdhoc"), t("settings.subagentsAllowAdhocHint")]}
                  >
                    <Toggle
                      checked={form.builtinSubagents.allowAdhoc !== false}
                      onChange={(v) =>
                        patch("builtinSubagents", {
                          ...(form.builtinSubagents ?? DEFAULT_BUILTIN_SUBAGENTS),
                          allowAdhoc: v,
                        } satisfies BuiltinSubagentsSetting)
                      }
                      label={t("settings.subagentsAllowAdhoc")}
                    />
                  </SettingRow>
                  <SettingRow
                    label={t("settings.subagentsModel")}
                    hint={t("settings.subagentsModelHint")}
                    terms={[
                      t("settings.subagentsModel"),
                      t("settings.subagentsModelHint"),
                      "model",
                    ]}
                  >
                    <OptionPicker
                      variant="block"
                      placement="down"
                      menuTitle={t("settings.subagentsModel")}
                      value={form.builtinSubagents?.model ?? ""}
                      onChange={(v) =>
                        patch("builtinSubagents", {
                          ...(form.builtinSubagents ?? DEFAULT_BUILTIN_SUBAGENTS),
                          model: v,
                        } satisfies BuiltinSubagentsSetting)
                      }
                      options={[
                        { value: "", label: t("settings.subagentsModelInherit") },
                        ...form.builtinProviders.flatMap((provider) =>
                          provider.models
                            .filter((m) => m.enabled !== false)
                            .map((m) => ({
                              value: builtinModelValue(provider.id, m.id),
                              label: m.label,
                              hint:
                                form.builtinProviders.length > 1 ? provider.name : undefined,
                            })),
                        ),
                      ]}
                    />
                  </SettingRow>
                  <SettingRow
                    layout="stack"
                    label={t("settings.subagentsRosterTitle")}
                    hint={t("settings.subagentsRosterHint")}
                    terms={[
                      t("settings.subagentsRosterTitle"),
                      t("settings.subagentsRosterHint"),
                      "explore",
                    ]}
                  >
                    <SubagentsEditor
                      value={form.builtinSubagents ?? DEFAULT_BUILTIN_SUBAGENTS}
                      onChange={(agents) => patch("builtinSubagents", agents)}
                    />
                  </SettingRow>
                </>
              ) : null}
            </SettingTable>
          </>
        )}

        {section === "agent" && leaf === "advanced" && (
          <>
            <SettingTable>
              <SettingRow layout="stack" label={t("settings.defaultFolder")}>
                <PathPickField
                  value={form.defaultCwd}
                  onPick={(path) => patch("defaultCwd", path)}
                  onReset={() => patch("defaultCwd", "")}
                  placeholder={t("common.notSet")}
                  buttonClassName={styles.secondaryBtn}
                />
              </SettingRow>

              <SettingRow
                layout="stack"
                label={t("settings.exportDir")}
                hint={t("settings.exportDirHint", {
                  path: form.exportDir || exportDirDefault || "…",
                })}
              >
                <PathPickField
                  value={form.exportDir}
                  onPick={(path) => patch("exportDir", path)}
                  onReset={() => patch("exportDir", "")}
                  fallback={exportDirDefault}
                  placeholder={exportDirDefault || t("common.notSet")}
                  buttonClassName={styles.secondaryBtn}
                />
              </SettingRow>

              {/* Where a chat's uploads land. Empty is the folder every chat
                  had before the knob; a relative value (docs/attachments) is
                  read from the chat's own folder, an absolute one stands on
                  its own. */}
              <SettingRow
                layout="stack"
                label={t("settings.attachmentsDir")}
                hint={t("settings.attachmentsDirHint")}
              >
                <PathPickField
                  value={form.attachmentsDir}
                  onPick={(path) => patch("attachmentsDir", path)}
                  onReset={() => patch("attachmentsDir", "")}
                  fallback={form.defaultCwd}
                  placeholder={t("settings.attachmentsDirDefault")}
                  buttonClassName={styles.secondaryBtn}
                />
              </SettingRow>

              <SettingRow label={t("settings.permissionPolicy")} terms={["разрешения"]}>
                <OptionPicker
                  variant="block"
                  placement="down"
                  menuTitle={t("settings.permissionPolicy")}
                  value={form.permissionPolicy}
                  onChange={(v) => patch("permissionPolicy", v as AppSettings["permissionPolicy"])}
                  options={[
                    { value: "always", label: t("settings.permissionAlways") },
                    { value: "prompt", label: t("settings.permissionPrompt") },
                    { value: "allowlist", label: t("settings.permissionAllowlist") },
                  ]}
                />
              </SettingRow>

              <SettingRow label={t("settings.resumeAgentContext")} hint={resumeHint}>
                <Toggle
                  checked={Boolean(form.resumeAgentContext)}
                  onChange={(v) => patch("resumeAgentContext", v)}
                  label={t("settings.resumeAgentContext")}
                />
              </SettingRow>
              <SettingRow
                label={t("settings.resumeInterruptedTurns")}
                hint={t("settings.resumeInterruptedTurnsHint")}
              >
                <Toggle
                  checked={Boolean(form.resumeInterruptedTurns)}
                  onChange={(v) => patch("resumeInterruptedTurns", v)}
                  label={t("settings.resumeInterruptedTurns")}
                />
              </SettingRow>
              <SettingRow label={t("settings.resetAgents")} hint={t("settings.resetAgentsHint")}>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => {
                    void api.resetAgents().then(() => {
                      showToast(t("settings.resetAgentsDone"), { tone: "success" });
                    }).catch((err) => {
                      showToast(err instanceof Error ? err.message : String(err), { tone: "danger" });
                    });
                  }}
                >
                  {t("settings.resetAgents")}
                </button>
              </SettingRow>

              <SettingRow label={t("settings.multitask")} hint={t("settings.multitaskHint")}>
                <Toggle
                  checked={Boolean(form.multitask)}
                  onChange={(v) => patch("multitask", v)}
                  label={t("settings.multitask")}
                />
              </SettingRow>

              {showTerminalShell ? (
                <SettingRow label={t("settings.terminalShell")} hint={t("settings.terminalShellHint")}>
                  <div className={styles.actionChips}>
                    {(
                      [
                        ["cmd", t("settings.terminalShellCmd")],
                        ["powershell", t("settings.terminalShellPowerShell")],
                      ] as const
                    ).map(([id, label]) => {
                      const on = (form.terminalShell ?? "cmd") === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          className={`${styles.actionChip}${on ? ` ${styles.actionChipOn}` : ""}`}
                          aria-pressed={on}
                          onClick={() => patch("terminalShell", id)}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </SettingRow>
              ) : null}
            </SettingTable>

            {form.permissionPolicy === "allowlist" && (
              <SearchGate terms={[t("settings.allowlistHint"), t("settings.permissionAllowlist")]}>
              <div className={styles.allowlistSection}>
                <p className={styles.fieldHint}>{t("settings.allowlistHint")}</p>
                {(form.permissionAllowlist ?? []).map((entry, i) => (
                  <div key={i} className={styles.allowlistRow}>
                    <input
                      className={styles.allowlistInput}
                      type="text"
                      value={entry}
                      placeholder="e.g. read_file, execute_command"
                      onChange={(e) => {
                        const next = [...(form.permissionAllowlist ?? [])];
                        next[i] = e.target.value;
                        patch("permissionAllowlist", next);
                      }}
                    />
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      onClick={() => {
                        const next = (form.permissionAllowlist ?? []).filter((_, j) => j !== i);
                        patch("permissionAllowlist", next);
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => patch("permissionAllowlist", [...(form.permissionAllowlist ?? []), ""])}
                >
                  + {t("common.add")}
                </button>
              </div>
              </SearchGate>
            )}

          </>
        )}

        {section === "agent" && leaf === "plugins" && (
          <>
            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.pluginsSourceTitle")}
                hint={t("settings.pluginsSourceHint", { dir: pluginsState?.dir ?? "" })}
                terms={[t("settings.pluginsSourceTitle"), t("settings.pluginsSourceHint")]}
              >
                <input
                  className={styles.pluginLineInput}
                  value={form.pluginsConfig ?? ""}
                  placeholder={pluginsState?.dir ? `${pluginsState.dir}/config.json` : ""}
                  spellCheck={false}
                  aria-label={t("settings.pluginsSourceTitle")}
                  onChange={(e) => {
                    // The answer on screen is about the old text — drop it rather
                    // than let it read as the check of what is typed now.
                    setPluginsCheck(null);
                    setPluginsCheckError(null);
                    patch("pluginsConfig", e.target.value);
                  }}
                />
                {/* The press belongs to the field it reads: what is typed here is
                    what gets checked, saved or not. */}
                <div>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    disabled={pluginsChecking}
                    onClick={runPluginsCheck}
                  >
                    {pluginsChecking ? t("common.checking") : t("settings.pluginsCheck")}
                  </button>
                </div>
                {pluginsCheckError ? (
                  <div className={styles.pluginEntryError} role="alert">
                    {t("settings.pluginsCheckFailed", { error: pluginsCheckError })}
                  </div>
                ) : null}
                {pluginsCheck ? (
                  <div role="status">
                    <div className={styles.mcpRowDetail}>
                      {t("settings.pluginsCheckedAt", {
                        time: new Date(pluginsCheck.checkedAt).toLocaleTimeString(),
                      })}{" · "}
                      {pluginsCheck.sourceLabel}
                    </div>
                    {pluginsCheck.error ? (
                      <div className={styles.pluginEntryError}>{pluginsCheck.error}</div>
                    ) : pluginsCheck.entries.length === 0 ? (
                      <div className={styles.mcpRowDetail}>{t("settings.pluginsCheckEmpty")}</div>
                    ) : (
                      pluginsCheck.entries.map((entry) => (
                        <div key={entry.id} className={styles.mcpRowDetail}>
                          <strong>{entry.id}</strong> {entry.version} ·{" "}
                          {t(
                            entry.status === "loaded"
                              ? "settings.pluginsStatusLoaded"
                              : entry.status === "pending"
                                ? "settings.pluginsEntryPending"
                                : entry.status === "skipped"
                                  ? "settings.pluginsStatusSkipped"
                                  : "settings.pluginsStatusFailed",
                          )}
                          {entry.enabled ? "" : ` · ${t("settings.disabled")}`}
                          {entry.error ? ` · ${entry.error}` : ""}
                        </div>
                      ))
                    )}
                    {pluginsCheck.warnings.map((w) => (
                      <div key={w} className={styles.pluginEntryError}>
                        {w}
                      </div>
                    ))}
                  </div>
                ) : null}
              </SettingRow>
            </SettingTable>
            {/* One plugin, added right here: a bundle to point at, its id and its
                config. The field above stays the way to bring several at once. */}
            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.pluginsEntriesTitle")}
                hint={t("settings.pluginsEntriesHint")}
                terms={[t("settings.pluginsEntriesTitle"), t("settings.pluginsEntriesHint")]}
              >
                {pluginEntries.length === 0 ? (
                  <div className={styles.mcpRowDetail}>{t("settings.pluginsEntriesEmpty")}</div>
                ) : null}
                {pluginEntries.map((entry, index) => {
                  const loaded = (pluginsState?.plugins ?? []).find((p) => p.id === entry.id);
                  const configText =
                    pluginConfigTexts[index] ??
                    (entry.config ? JSON.stringify(entry.config) : "");
                  const configBroken = Boolean(
                    configText.trim() && !parseJsonObjectText(configText),
                  );
                  return (
                    <div key={index} className={styles.pluginEntry}>
                      <div className={styles.pluginEntryHead}>
                        <strong>{entry.id || t("settings.pluginsEntryNew")}</strong>
                        <span className={styles.pluginEntryState}>
                          {!loaded
                            ? t("settings.pluginsEntryPending")
                            : `${t(
                                loaded.status === "loaded"
                                  ? "settings.pluginsStatusLoaded"
                                  : loaded.status === "skipped"
                                    ? "settings.pluginsStatusSkipped"
                                    : "settings.pluginsStatusFailed",
                              )}${loaded.error ? ` · ${loaded.error}` : ""}`}
                        </span>
                      </div>
                      <input
                        className={styles.pluginLineInput}
                        value={entry.id}
                        placeholder={t("settings.pluginsEntryId")}
                        spellCheck={false}
                        aria-label={t("settings.pluginsEntryId")}
                        onChange={(e) => updatePluginEntry(index, { id: e.target.value })}
                      />
                      <input
                        className={styles.pluginLineInput}
                        value={entry.server}
                        placeholder={t("settings.pluginsEntryServer")}
                        spellCheck={false}
                        aria-label={t("settings.pluginsEntryServer")}
                        onChange={(e) => updatePluginEntry(index, { server: e.target.value })}
                      />
                      <textarea
                        className={styles.pluginConfigInput}
                        value={configText}
                        placeholder={t("settings.pluginsEntryConfig")}
                        spellCheck={false}
                        aria-label={t("settings.pluginsEntryConfig")}
                        onChange={(e) => {
                          const text = e.target.value;
                          setPluginConfigTexts((texts) => ({ ...texts, [index]: text }));
                          const parsed = parseJsonObjectText(text);
                          if (parsed) updatePluginEntry(index, { config: parsed });
                          else if (!text.trim()) updatePluginEntry(index, { config: undefined });
                        }}
                      />
                      {configBroken ? (
                        <div className={styles.pluginEntryError}>
                          {t("settings.pluginsEntryConfigInvalid")}
                        </div>
                      ) : null}
                      <div className={styles.pluginEntryActions}>
                        <Toggle
                          checked={entry.enabled !== false}
                          onChange={(v) => updatePluginEntry(index, { enabled: v })}
                          label={entry.enabled !== false ? t("settings.enabled") : t("settings.disabled")}
                        />
                        <button
                          type="button"
                          className={styles.secondaryBtn}
                          onClick={() => removePluginEntry(index)}
                        >
                          {t("common.delete")}
                        </button>
                      </div>
                    </div>
                  );
                })}
                <div>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() =>
                      patch("pluginEntries", [...pluginEntries, { id: "", server: "" }])
                    }
                  >
                    + {t("settings.pluginsEntryAdd")}
                  </button>
                </div>
              </SettingRow>
            </SettingTable>
            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.pluginsLoadedTitle")}
                terms={[t("settings.pluginsLoadedTitle"), t("settings.pluginsEmpty")]}
              >
                {pluginsState?.pendingRestart ? (
                  <div className={styles.mcpApplyNote} role="note">
                    {t("settings.pluginsRestartNote")}
                  </div>
                ) : null}
                {(pluginsState?.plugins ?? []).length === 0 ? (
                  <div className={styles.mcpRowDetail}>{t("settings.pluginsEmpty")}</div>
                ) : (
                  (pluginsState?.plugins ?? []).map((p) => (
                    <div key={p.id} className={styles.mcpRowDetail}>
                      <strong>{p.id}</strong> {p.version} ·{" "}
                      {t(
                        p.status === "loaded"
                          ? "settings.pluginsStatusLoaded"
                          : p.status === "skipped"
                            ? "settings.pluginsStatusSkipped"
                            : "settings.pluginsStatusFailed",
                      )}{" "}
                      · {t("settings.pluginsMcpLabel")}: {p.mcpServerCount} ·{" "}
                      {t("settings.pluginsProvidersLabel")}: {p.modelProviderCount} ·{" "}
                      {t("settings.pluginsSkillsLabel")}: {p.skillCount}
                      {p.error ? ` · ${p.error}` : ""}
                    </div>
                  ))
                )}
                {(pluginsState?.warnings ?? []).map((w) => (
                  <div key={w} className={styles.mcpRowDetail}>
                    {w}
                  </div>
                ))}
              </SettingRow>
            </SettingTable>
          </>
        )}

        {section === "agent" && leaf === "mcp" && (
          // No «Агенты:» in front of every row: the page is the MCP list, and
          // the category is the same on each server of it.
          <SettingsCategoryProvider value="">
            <SearchGate terms={[t("settings.mcpApplyHint"), "mcp"]}>
              <div className={styles.mcpApplyNote} role="note">
                {t("settings.mcpApplyHint")}
              </div>
            </SearchGate>
            <SettingTable framed>
              {/* acpio's own servers: no endpoint to edit, no row to delete —
                  the same switch every other server has. */}
              {builtinMcpServers(form).map((server) => (
                <SettingRow
                  key={server.id}
                  layout="row"
                  terms={[server.name, t("settings.mcpBuiltin"), mcpServerEndpoint(server)]}
                  label={
                    <span className={styles.mcpRowMetaInline}>
                      <strong>{server.name}</strong>
                      <span className={styles.mcpRowType}>{t("settings.mcpBuiltin")}</span>
                    </span>
                  }
                  hint={
                    <span className={`${styles.mcpRowDetail} ${styles.mcpOneLineHint}`}>
                      {t("settings.mcpBuiltinHint")}
                    </span>
                  }
                >
                  <Toggle
                    variant="switch"
                    checked={Boolean(server.enabled)}
                    onChange={(v) =>
                      patch(
                        "mcpBuiltinDisabledIds",
                        v
                          ? (form.mcpBuiltinDisabledIds ?? []).filter((id) => id !== server.id)
                          : [...(form.mcpBuiltinDisabledIds ?? []), server.id],
                      )
                    }
                    label={server.enabled ? t("settings.enabled") : t("settings.disabled")}
                  />
                </SettingRow>
              ))}
              {/* Plugin servers: same switch, no endpoint to edit — their url is
                  built by the server for this boot. */}
              {(pluginsState?.mcpServers ?? []).map((server) => {
                const off = (form.mcpBuiltinDisabledIds ?? []).includes(server.id);
                return (
                  <SettingRow
                    key={server.id}
                    layout="row"
                    terms={[server.name, server.label, t("settings.pluginsTitle")]}
                    label={
                      <span className={styles.mcpRowMetaInline}>
                        <strong>{server.name}</strong>
                        <span className={styles.mcpRowType}>{t("settings.pluginsTitle")}</span>
                      </span>
                    }
                    hint={
                      <span className={styles.mcpRowDetail}>
                        {server.label}
                        {" · "}
                        {t("settings.mcpPluginTools")}: {server.tools}
                        {server.configured ? null : ` · ${t("settings.mcpPluginNotConfigured")}`}
                        {server.error ? ` · ${server.error}` : ""}
                      </span>
                    }
                  >
                    <Toggle
                      variant="switch"
                      checked={!off}
                      disabled={!server.configured}
                      onChange={(v) =>
                        patch(
                          "mcpBuiltinDisabledIds",
                          v
                            ? (form.mcpBuiltinDisabledIds ?? []).filter((id) => id !== server.id)
                            : [...(form.mcpBuiltinDisabledIds ?? []), server.id],
                        )
                      }
                      label={off ? t("settings.disabled") : t("settings.enabled")}
                    />
                  </SettingRow>
                );
              })}
              {mcpServers.map((server) => (
                <SettingRow
                  key={server.id}
                  layout="row"
                  terms={[
                    server.name,
                    mcpServerEndpoint(server),
                    t(mcpTypeMessageKey(server.type)),
                  ]}
                  label={
                    <span className={styles.mcpRowMetaInline}>
                      {server.enabled ? (
                        <span
                          className={`${styles.mcpStatusDot} ${
                            mcpStatus[server.id] === true
                              ? styles.mcpStatusDotOk
                              : mcpStatus[server.id] === false
                                ? styles.mcpStatusDotBad
                                : styles.mcpStatusDotPending
                          }`}
                          title={
                            mcpStatus[server.id] === true
                              ? t("common.connected")
                              : mcpStatus[server.id] === false
                                ? t("common.notConnected")
                                : t("common.checking")
                          }
                          aria-hidden
                        />
                      ) : null}
                      <strong>{server.name}</strong>
                      <span className={styles.mcpRowType}>
                        {t(mcpTypeMessageKey(server.type))}
                      </span>
                    </span>
                  }
                  hint={
                    <span className={styles.mcpRowDetail}>
                      {mcpServerEndpoint(server)}
                      {server.type === "remote" && server.token ? (
                        <span className={styles.mcpRowToken}> · {t("settings.mcpTokenSet")}</span>
                      ) : null}
                    </span>
                  }
                >
                  <Toggle
                    variant="switch"
                    checked={Boolean(server.enabled)}
                    onChange={(v) => updateMcp(server.id, { enabled: v })}
                    label={server.enabled ? t("settings.enabled") : t("settings.disabled")}
                  />
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() =>
                      setMcpDraft({
                        ...server,
                        remoteConfig: mcpRemoteConfigDraft(server),
                        envConfig: mcpEnvConfigDraft(server),
                      })
                    }
                  >
                    {t("common.edit")}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => removeMcp(server.id)}
                  >
                    {t("common.delete")}
                  </button>
                </SettingRow>
              ))}
              {mcpServers.length === 0 ? (
                <SettingRow
                  layout="row"
                  label={t("settings.mcpHint")}
                  hint={t("settings.mcpEmptyHint")}
                />
              ) : null}
              {/* The one server acpio suggests, under the list it would join:
                  it goes away once the list carries it (under any name — see
                  `isPlaywrightMcpServer`), so someone who already has it sees
                  the plain list and nothing else. */}
              {hasPlaywrightMcp(mcpServers) ? null : (
                <SettingRow
                  layout="row"
                  terms={[
                    t("settings.mcpSuggestPlaywrightTitle"),
                    t("settings.mcpSuggestPlaywrightTag"),
                    t("settings.mcpSuggestPlaywrightHint"),
                    "playwright",
                  ]}
                  label={
                    <span className={styles.mcpRowMetaInline}>
                      <strong>{t("settings.mcpSuggestPlaywrightTitle")}</strong>
                      <span className={styles.mcpRowType}>
                        {t("settings.mcpSuggestPlaywrightTag")}
                      </span>
                    </span>
                  }
                  hint={
                    <span className={styles.mcpRowDetail}>
                      {t("settings.mcpSuggestPlaywrightHint")}
                    </span>
                  }
                >
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    onClick={addSuggestedPlaywright}
                  >
                    + {t("settings.mcpSuggestPlaywrightAdd")}
                  </button>
                </SettingRow>
              )}
            </SettingTable>

            <button
              type="button"
              className={styles.secondaryBtn}
              onClick={() =>
                setMcpDraft({
                  id: "",
                  name: "",
                  enabled: true,
                  type: "local",
                  url: "",
                  remoteConfig: '{\n  "headers": {\n    "Authorization": "Bearer "\n  }\n}',
                })
              }
            >
              + {t("settings.mcpAdd")}
            </button>

            {mcpDraft && (
              <McpServerForm
                draft={mcpDraft}
                onChange={setMcpDraft}
                onSave={saveMcp}
                onCancel={() => setMcpDraft(null)}
                // Two buttons live on this page and both used to read "Save":
                // this one only puts the server in the list, the page's footer
                // button is what persists the settings file.
                saveLabel={t("settings.mcpDraftApply")}
                saveHint={t("settings.mcpDraftApplyHint")}
              />
            )}

            <SettingTable framed>
              <SettingRow
                layout="stack"
                label={t("settings.mcpFolderFilesTitle")}
                hint={t("settings.mcpFolderFilesHint")}
                terms={[
                  t("settings.mcpFolderFilesTitle"),
                  t("settings.mcpFolderFilesHint"),
                  ".omp/mcp.json",
                  ".cursor/mcp.json",
                  ".agents/mcp.json",
                  "mcp.json",
                ]}
              >
                <textarea
                  className={styles.mcpFilesInput}
                  rows={4}
                  spellCheck={false}
                  value={mcpFilesDraft ?? (form.mcpProjectFiles ?? []).join("\n")}
                  onChange={(e) => {
                    setMcpFilesDraft(e.target.value);
                    patch("mcpProjectFiles", parsePathLines(e.target.value));
                  }}
                  onBlur={() => setMcpFilesDraft(null)}
                  aria-label={t("settings.mcpFolderFilesTitle")}
                  placeholder={DEFAULT_MCP_PROJECT_FILES.join("\n")}
                />
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  onClick={() => patch("mcpProjectFiles", [...DEFAULT_MCP_PROJECT_FILES])}
                >
                  {t("settings.mcpFolderFilesReset")}
                </button>
              </SettingRow>
            </SettingTable>
          </SettingsCategoryProvider>
        )}

        {section === "agent" && leaf === "diagnostics" && (
          <>
            <SettingTable>
              <SettingRow
                label={t("diagnostics.deepLogging")}
                hint={t("diagnostics.deepLoggingHint")}
              >
                <Toggle
                  checked={form.diagnosticsDeepLogging === true}
                  onChange={(v) => {
                    patch("diagnosticsDeepLogging", v);
                    void saveSettings({ diagnosticsDeepLogging: v });
                  }}
                  label={t("diagnostics.deepLogging")}
                />
              </SettingRow>

              <SettingRow
                label={t("diagnostics.contextDrift")}
                hint={t("diagnostics.contextDriftHint")}
              >
                <Toggle
                  checked={form.diagnosticsContextDrift === true}
                  onChange={(v) => {
                    patch("diagnosticsContextDrift", v);
                    void saveSettings({ diagnosticsContextDrift: v });
                  }}
                  label={t("diagnostics.contextDrift")}
                />
              </SettingRow>

              <SettingRow
                label={t("diagnostics.wireLog")}
                hint={
                  wireLog?.forcedByEnv
                    ? t("diagnostics.wireLogForced")
                    : t("diagnostics.wireLogHint")
                }
              >
                <div className={styles.cwdPickRow}>
                  <OptionPicker
                    value={wireLog?.mode ?? "off"}
                    menuTitle={t("diagnostics.wireLog")}
                    disabled={wireLog?.forcedByEnv === true}
                    options={[
                      { value: "off", label: t("diagnostics.wireLogOff") },
                      { value: "summary", label: t("diagnostics.wireLogSummary") },
                      { value: "full", label: t("diagnostics.wireLogFull") },
                    ]}
                    onChange={(value) => void applyWireLogMode(value as WireLogMode)}
                  />
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => void downloadWireLog()}
                  >
                    {t("diagnostics.wireLogDownload")}
                  </button>
                  <span className={styles.hint}>
                    {t("diagnostics.wireLogStats", {
                      files: wireLog?.files ?? 0,
                      size: t("diagnostics.wireLogSizeMb", {
                        mb: Math.round((wireLog?.bytes ?? 0) / 1024 / 1024),
                      }),
                    })}
                  </span>
                </div>
              </SettingRow>

              <SettingRow layout="stack" label={t("diagnostics.folder")}>
                <PathPickField
                  value={form.diagnosticsDir}
                  onPick={(path) => patch("diagnosticsDir", path)}
                  onReset={() => patch("diagnosticsDir", "")}
                  fallback={diagDirDefault}
                  placeholder={diagDirResolved || diagDirDefault || t("common.notSet")}
                  buttonClassName={styles.secondaryBtn}
                />
              </SettingRow>

              <SettingRow
                label={t("diagnostics.chat")}
                hint={
                  sessions.length === 0 ? t("diagnostics.noChats") : t("diagnostics.chatHint")
                }
              >
                <OptionPicker
                  value={diagSessionId ?? ""}
                  placement="down"
                  variant="block"
                  menuTitle={t("diagnostics.chat")}
                  placeholder={t("diagnostics.chatNone")}
                  emptyLabel={t("diagnostics.noChats")}
                  onChange={(value) => setDiagSessionId(value)}
                  options={[
                    { value: "", label: t("diagnostics.chatNone") },
                    ...sessions.map((s) => ({
                      value: s.id,
                      label: truncateSessionTitle(s.title || s.id.slice(0, 8), 44),
                      hint:
                        s.id === activeSessionId
                          ? `${s.provider} · ${t("diagnostics.chatActive")}`
                          : s.provider,
                    })),
                  ]}
                />
              </SettingRow>
            </SettingTable>

            <div className={styles.sectionBlock}>
              <SearchGate
                terms={[
                  t("diagnostics.dumpsTitle"),
                  t("diagnostics.dumpsHint"),
                  t("diagnostics.empty"),
                  t("diagnostics.copyJson"),
                  t("diagnostics.createNow"),
                  t("diagnostics.saving"),
                  t("diagnostics.savedTo"),
                  t("common.refresh"),
                ]}
              >
                {/* Making a dump and the dumps already made are one thing: the
                    buttons sit in the list's own header instead of an unnamed
                    row of their own above it. */}
                <div className={styles.diagDumpsHead}>
                  <div className={styles.diagDumpsText}>
                    <h2 className={styles.sectionHeading}>
                      {highlightText(t("diagnostics.dumpsTitle"), settingsQuery)}
                    </h2>
                    <p className={styles.fieldHint}>{t("diagnostics.dumpsHint")}</p>
                    {diagItems.length ? (
                      <span className={styles.diagDumpsMeta}>
                        {t("diagnostics.dumpsSummary", {
                          count: diagItems.length,
                          size: diagSizeLabel(diagTotalBytes),
                        })}
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.diagActions}>
                    <button
                      type="button"
                      className={styles.primaryBtn}
                      disabled={diagBusy}
                      onClick={() => {
                        void (async () => {
                          setDiagBusy(true);
                          setDiagMessage(null);
                          try {
                            const dump = await submitDiagnosticsDump({
                              reason: "manual",
                              sessionId: diagSessionId ?? "",
                            });
                            setDiagMessage(t("diagnostics.savedTo", { path: dump.path }));
                            await refreshDiagnostics();
                          } catch (err) {
                            setDiagMessage(err instanceof Error ? err.message : String(err));
                          } finally {
                            setDiagBusy(false);
                          }
                        })();
                      }}
                    >
                      {diagBusy ? t("diagnostics.saving") : t("diagnostics.createNow")}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryBtn}
                      disabled={diagLoading}
                      onClick={() => void refreshDiagnostics()}
                    >
                      {t("common.refresh")}
                    </button>
                  </div>
                </div>
                {diagMessage ? (
                  <p className={styles.diagNote} role="status">
                    {diagMessage}
                  </p>
                ) : null}
                {diagLoading && !diagItems.length ? (
                  <p className={styles.hint}>{t("common.loading")}</p>
                ) : null}
                {!diagLoading && diagItems.length === 0 ? (
                  <p className={styles.diagEmpty}>{t("diagnostics.empty")}</p>
                ) : null}
                {diagShown.length ? (
                  <ul className={styles.diagList} ref={diagScrollRef}>
                    {diagShown.map((item) => {
                      const created = new Date(item.createdAt);
                      const copied = diagCopiedId === item.id;
                      return (
                        <li key={item.id} className={styles.diagRow}>
                          <span
                            className={`${styles.diagReason} ${diagReasonTone(item.reason)}`}
                          >
                            {item.reason}
                          </span>
                          <span className={styles.diagRowName} title={item.path}>
                            {item.fileName}
                          </span>
                          <span className={styles.diagRowWhen}>
                            {created.toLocaleDateString()}
                            <span className={styles.diagRowTime}>
                              {created.toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                          </span>
                          <span className={styles.diagRowSize}>{diagSizeLabel(item.size)}</span>
                          <span className={styles.diagRowActions}>
                            <button
                              type="button"
                              className={`${styles.diagIconBtn}${copied ? ` ${styles.diagIconBtnDone}` : ""}`}
                              title={t("diagnostics.copyJson")}
                              aria-label={t("diagnostics.copyJson")}
                              disabled={diagCopyId === item.id}
                              onClick={() => {
                                void (async () => {
                                  setDiagCopyId(item.id);
                                  setDiagMessage(null);
                                  try {
                                    const full = await getDiagnosticsDump(item.id);
                                    await navigator.clipboard.writeText(
                                      JSON.stringify(full.payload, null, 2),
                                    );
                                    setDiagCopiedId(item.id);
                                    setDiagMessage(t("diagnostics.copied"));
                                  } catch (err) {
                                    setDiagMessage(
                                      err instanceof Error ? err.message : String(err),
                                    );
                                  } finally {
                                    setDiagCopyId(null);
                                  }
                                })();
                              }}
                            >
                              {copied ? (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                                  <path
                                    d="M5 12.5 10 17.5 19 7"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              ) : (
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                                  <rect
                                    x="9"
                                    y="9"
                                    width="11"
                                    height="11"
                                    rx="2.5"
                                    stroke="currentColor"
                                    strokeWidth="1.7"
                                  />
                                  <path
                                    d="M15 6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15"
                                    stroke="currentColor"
                                    strokeWidth="1.7"
                                    strokeLinecap="round"
                                  />
                                </svg>
                              )}
                            </button>
                            <button
                              type="button"
                              className={styles.diagIconBtn}
                              title={t("diagnostics.downloadJson")}
                              aria-label={t("diagnostics.downloadJson")}
                              onClick={() => {
                                void (async () => {
                                  setDiagMessage(null);
                                  try {
                                    await api.downloadDiagnosticsDump(item.id);
                                  } catch (err) {
                                    setDiagMessage(
                                      err instanceof Error ? err.message : String(err),
                                    );
                                  }
                                })();
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                                <path
                                  d="M12 4v9.5m0 0 3.5-3.5M12 13.5 8.5 10M5 17.5V19a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 19v-1.5"
                                  stroke="currentColor"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </button>
                            <button
                              type="button"
                              className={`${styles.diagIconBtn} ${styles.diagIconBtnDanger}`}
                              title={t("common.delete")}
                              aria-label={t("common.delete")}
                              onClick={() => {
                                void (async () => {
                                  try {
                                    await api.deleteDiagnosticsDump(item.id);
                                    await refreshDiagnostics();
                                  } catch (err) {
                                    setDiagMessage(
                                      err instanceof Error ? err.message : String(err),
                                    );
                                  }
                                })();
                              }}
                            >
                              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden>
                                <path
                                  d="M4 7h16M9.5 7V4.5h5V7M6.5 7l.7 12.1A1.9 1.9 0 0 0 9.1 21h5.8a1.9 1.9 0 0 0 1.9-1.9L17.5 7"
                                  stroke="currentColor"
                                  strokeWidth="1.7"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                />
                              </svg>
                            </button>
                          </span>
                        </li>
                      );
                    })}
                    {diagHasMore ? (
                      <li ref={diagMoreRef} className={styles.diagMore} aria-hidden />
                    ) : null}
                  </ul>
                ) : null}
              </SearchGate>
            </div>

            <div className={styles.sectionBlock}>
            <SearchGate terms={[t("diagnostics.exportChatsTitle"), t("diagnostics.exportChatsHint"), t("diagnostics.exportChatsDownload"), t("diagnostics.exportChatsSave"), t("diagnostics.exportChatsSavedTo")]}>
              <h2 className={styles.sectionHeading}>{highlightText(t("diagnostics.exportChatsTitle"), settingsQuery)}</h2>
              <p className={styles.fieldHint}>{t("diagnostics.exportChatsHint")}</p>
              <div className={styles.diagActions}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={chatsExportBusy}
                  onClick={() => {
                    void (async () => {
                      setChatsExportBusy(true);
                      setChatsExportMessage(null);
                      try {
                        await api.downloadChatsExport("builtin");
                        setChatsExportMessage(t("diagnostics.exportChatsDownloaded"));
                      } catch (err) {
                        setChatsExportMessage(err instanceof Error ? err.message : String(err));
                      } finally {
                        setChatsExportBusy(false);
                      }
                    })();
                  }}
                >
                  {chatsExportBusy
                    ? t("diagnostics.exportChatsSaving")
                    : t("diagnostics.exportChatsDownload")}
                </button>
                <button
                  type="button"
                  className={styles.secondaryBtn}
                  disabled={chatsExportBusy}
                  onClick={() => {
                    void (async () => {
                      setChatsExportBusy(true);
                      setChatsExportMessage(null);
                      try {
                        const res = await api.saveChatsExportToServer("builtin");
                        setChatsExportMessage(
                          t("diagnostics.exportChatsSavedTo", { count: res.count, path: res.path }),
                        );
                      } catch (err) {
                        setChatsExportMessage(err instanceof Error ? err.message : String(err));
                      } finally {
                        setChatsExportBusy(false);
                      }
                    })();
                  }}
                >
                  {chatsExportBusy
                    ? t("diagnostics.exportChatsSaving")
                    : t("diagnostics.exportChatsSave")}
                </button>
              </div>
              {chatsExportMessage ? (
                <p className={styles.hint}>{chatsExportMessage}</p>
              ) : exportDirDefault ? (
                <p className={styles.hint}>
                  {t("diagnostics.exportChatsServerHint", { path: exportDirDefault })}
                </p>
              ) : null}
            </SearchGate>
            </div>
          </>
        )}

        {section === "agent" && leaf === "remote" && (
          <>
            <SettingTable>
              <SettingRow
                layout="stack"
                label={t("settings.remoteKeyTitle")}
                hint={t("settings.remoteKeyHint")}
                terms={[t("settings.remoteKeyTitle"), t("settings.remoteKeyHint"), t("settings.remoteStep4Body")]}
              >
                <div className={styles.remoteKeyRow}>
                  <input
                    ref={keyInputRef}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={form.remoteAccessKey ?? ""}
                    onChange={(e) => patch("remoteAccessKey", e.target.value)}
                    placeholder={t("settings.remoteKeyPlaceholder")}
                    aria-label={t("settings.remoteKeyTitle")}
                  />
                  <button
                    type="button"
                    className={`${styles.secondaryBtn} ${styles.remoteKeyCopy}${
                      keyCopied ? ` ${styles.remoteKeyCopyDone}` : ""
                    }`}
                    disabled={!(form.remoteAccessKey ?? "").trim()}
                    title={keyCopied ? t("settings.remoteCopied") : t("settings.remoteCopy")}
                    aria-label={keyCopied ? t("settings.remoteCopied") : t("settings.remoteCopy")}
                    onClick={() => void copyKey()}
                  >
                    {keyCopied ? (
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <path
                          d="M5 12.5 10 17.5 19 7"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden>
                        <rect
                          x="9"
                          y="9"
                          width="11"
                          height="11"
                          rx="2.5"
                          stroke="currentColor"
                          strokeWidth="1.7"
                        />
                        <path
                          d="M15 6.5A2.5 2.5 0 0 0 12.5 4h-6A2.5 2.5 0 0 0 4 6.5v6A2.5 2.5 0 0 0 6.5 15"
                          stroke="currentColor"
                          strokeWidth="1.7"
                          strokeLinecap="round"
                        />
                      </svg>
                    )}
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryBtn}
                    onClick={() => {
                      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
                      const bytes = new Uint8Array(8);
                      crypto.getRandomValues(bytes);
                      const next = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
                      patch("remoteAccessKey", next);
                      void saveSettings({ remoteAccessKey: next }).then(() => {
                        showToast(t("settings.saved"), { tone: "success", id: "settings-saved" });
                      });
                    }}
                  >
                    {t("settings.remoteKeyGenerate")}
                  </button>
                  <button
                    type="button"
                    className={styles.primaryBtn}
                    disabled={
                      !(form.remoteAccessKey ?? "").trim() ||
                      (form.remoteAccessKey ?? "") === (settings.remoteAccessKey ?? "")
                    }
                    onClick={() => {
                      const next = (form.remoteAccessKey ?? "").trim();
                      if (!next) return;
                      patch("remoteAccessKey", next);
                      void saveSettings({ remoteAccessKey: next }).then(() => {
                        showToast(t("settings.saved"), { tone: "success", id: "settings-saved" });
                      });
                    }}
                  >
                    {t("common.save")}
                  </button>
                  {(form.remoteAccessKey ?? "").trim() ? (
                    <button
                      type="button"
                      className={styles.clearKeyBtn}
                      onClick={() => {
                        patch("remoteAccessKey", "");
                        void saveSettings({ remoteAccessKey: "" });
                      }}
                    >
                      {t("common.delete")}
                    </button>
                  ) : null}
                </div>
              </SettingRow>
              <SettingRow label={t("settings.remoteStep1Title")} hint={t("settings.remoteStep1Body")} />
              <SettingRow label={t("settings.remoteStep2Title")} hint={<>
                {t("settings.remoteStep2Body")}
                <br />
                {t("settings.remoteStep2HowIp")}
              </>} />
              <SettingRow label={t("settings.remoteStep3Title")} hint={t("settings.remoteStep3Body")}>
                <div className={styles.remoteUrlRow}>
                  <input value={pageUrl} readOnly title={pageUrl || undefined} />
                  <button type="button" className={styles.secondaryBtn} onClick={() => void copyUrl()}>
                    {copied ? t("settings.remoteCopied") : t("settings.remoteCopy")}
                  </button>
                </div>
              </SettingRow>
              <SettingRow label={t("settings.remoteStep4Title")} hint={t("settings.remoteStep4Body")} />
            </SettingTable>
            <SearchGate
              terms={[
                t("settings.remoteTipTitle"),
                t("settings.remoteTipLocalhost"),
                t("settings.remoteTipSameNetwork"),
                t("settings.remoteTipFirewall"),
                t("settings.remoteTipHttp"),
                t("settings.remoteTipInstall"),
                t("settings.remoteTipKey"),
              ]}
            >
            <div className={styles.remoteTipsBlock}>
              <h2 className={styles.sectionHeading}>{highlightText(t("settings.remoteTipTitle"), settingsQuery)}</h2>
              <ul className={styles.remoteTips}>
                <li>{t("settings.remoteTipLocalhost")}</li>
                <li>{t("settings.remoteTipSameNetwork")}</li>
                <li>{t("settings.remoteTipFirewall")}</li>
                <li>{t("settings.remoteTipHttp")}</li>
                <li>{t("settings.remoteTipInstall")}</li>
                <li>{t("settings.remoteTipKey")}</li>
              </ul>
            </div>
            </SearchGate>
          </>
        )}

        </div>)}
        </SettingsSearchProvider>
      </form>
      </SettingsCategoryProvider>
    </div>
  );
}
