import { createContext, useContext, type ReactNode } from "react";
import type { TranslateFn } from "@acpio/i18n";
import type { AdapterMetaDto } from "@acpio/shared";
import type { SettingsLeaf } from "./settingsNav";
import searchStyles from "./settingsSearch.module.css";

/**
 * Settings search: a shared query string (kept in the app store so the
 * sidebar tree and the page content filter against the same value) plus
 * helpers for matching and highlighting.
 *
 * Query semantics: case-insensitive, whitespace-separated terms AND together;
 * a row/leaf matches when every term appears somewhere in its searchable
 * text.
 */

type SettingsSearchState = { query: string; filtering: boolean };
const SettingsSearchContext = createContext<SettingsSearchState>({
  query: "",
  filtering: false,
});

export function SettingsSearchProvider({
  query,
  filtering,
  children,
}: {
  query: string;
  /** Narrow SettingRow/SearchGate content to the query. Off while a specific
   *  section is open, so the full section renders (query still highlighted). */
  filtering?: boolean;
  children: ReactNode;
}) {
  return (
    <SettingsSearchContext.Provider value={{ query, filtering: filtering ?? false }}>
      {children}
    </SettingsSearchContext.Provider>
  );
}

function splitTerms(q: string): string[] {
  return q.trim().toLowerCase().split(/\s+/).filter((term) => term.length > 0);
}

/** Wrap every query-term occurrence in <mark> (styled accent chip). */
export function highlightText(text: string, query: string): ReactNode {
  const terms = splitTerms(query);
  if (terms.length === 0) return text;
  const lower = text.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    let best: { start: number; end: number } | null = null;
    for (const term of terms) {
      const idx = lower.indexOf(term, cursor);
      if (idx >= 0 && (!best || idx < best.start)) {
        best = { start: idx, end: idx + term.length };
      }
    }
    if (!best) break;
    if (best.start > cursor) parts.push(text.slice(cursor, best.start));
    parts.push(
      <mark key={best.start} className={searchStyles.mark}>
        {text.slice(best.start, best.end)}
      </mark>,
    );
    cursor = best.end;
  }
  parts.push(text.slice(cursor));
  return parts;
}

export function useSettingsSearch() {
  const { query, filtering } = useContext(SettingsSearchContext);
  const terms = splitTerms(query);
  const active = filtering && terms.length > 0;

  const matches = (text: string): boolean => {
    if (!active) return true;
    const hay = text.toLowerCase();
    return terms.every((term) => hay.includes(term));
  };

  const highlight = (text: string): ReactNode => highlightText(text, query);

  return { query, active, terms, matches, highlight };
}

/** Every query term must appear somewhere in the combined texts. */
export function matchAny(texts: string[], q: string): boolean {
  const terms = splitTerms(q);
  if (terms.length === 0) return true;
  const hay = texts.join(" ").toLowerCase();
  return terms.every((term) => hay.includes(term));
}

/**
 * Hides its children while a search is active — either unconditionally
 * (hideWhenSearching, e.g. an explanatory note) or unless the given terms
 * match (e.g. auxiliary blocks around filterable rows).
 */
export function SearchGate({
  terms,
  hideWhenSearching = false,
  children,
}: {
  terms?: string[];
  hideWhenSearching?: boolean;
  children: ReactNode;
}) {
  const { query, active } = useSettingsSearch();
  if (!active) return <>{children}</>;
  if (hideWhenSearching) return null;
  if (terms && matchAny(terms, query)) return <>{children}</>;
  return null;
}

/**
 * Per-leaf search index: what a settings section is about, independent of
 * the currently open leaf. Drives the sidebar tree filter (and the "also
 * found in" chips). Rows themselves filter live against their own text.
 */
export function settingsSearchIndex(
  t: TranslateFn,
  adapters: AdapterMetaDto[] = [],
): Record<SettingsLeaf, string[]> {
  // Names/commands of the harnesses the user keeps on — a switched-off agent
  // must not be findable anywhere in the settings tree.
  const providerTerms = adapters.flatMap((a) => [a.id, a.label, a.defaultCommand]);
  const base: Record<SettingsLeaf, string[]> = {
    connect: [
      t("settings.connection"),
      t("settings.agentConnectTitle"),
      t("settings.agentConnectDesc"),
      t("settings.defaultAgent"),
      t("settings.defaultAgentHint"),
      // What a harness is launched with is its own row here, so the words that
      // used to name a page of their own lead to it.
      t("settings.agentLaunch"),
      t("settings.cliCommand"),
      t("settings.cliArgs"),
      t("settings.agentEnv"),
      t("settings.apiKeys"),
      "api",
      "cli",
      "ключ",
      "ключи",
      "key",
      ...providerTerms,
    ],
    model: [
      t("settings.modelSection"),
      t("settings.agentModelTitle"),
      ...adapters.map((a) => t("settings.defaultModelFor", { agent: a.label })),
      t("common.noAgentsOnline"),
      t("settings.auto"),
    ],
    skills: [
      t("settings.skillsTitle"),
      t("settings.skillsDesc"),
      t("settings.builtinSkillPathsTitle"),
      t("settings.builtinSkillPathsHint"),
      t("settings.builtinSkillPathsReset"),
      t("settings.builtinSkillsTitle"),
      t("settings.builtinSkillsHint"),
      t("settings.builtinSkillsEmpty"),
      t("settings.builtinSkillModeOff"),
      t("settings.builtinSkillModeHidden"),
      t("settings.builtinSkillModeListed"),
      t("settings.builtinSkillModeActive"),
      "SKILL.md",
      ".agents/skills",
      "навык",
      "скилл",
      "skill",
      "ponytail",
    ],
    // The built-in agent's section: one index per page of it, so a hit names
    // the page to open rather than a heading of one long page.
    presets: [
      t("settings.builtinPresetsTitle"),
      t("settings.builtinPresetsAdd"),
      t("settings.builtinPresetDesc"),
      t("settings.builtinPresetName"),
      t("settings.builtinPresetModel"),
      "пресет",
      "preset",
    ],
    generation: [
      t("settings.builtinBlockGenerationContext"),
      t("settings.builtinMaxOutputTokens"),
      t("settings.builtinThinkingLimit"),
      t("settings.builtinTurnRetryAttempts"),
      t("settings.builtinContextMode"),
      t("settings.builtinContextModeSummary"),
      t("settings.builtinContextModePrune"),
      t("settings.builtinContextModeOff"),
      t("settings.builtinCompactionThresholdPercent"),
      t("settings.builtinKeepRecentPercent"),
      t("settings.builtinMaxSummaryTokens"),
      t("settings.builtinPruneToolResultsKeepLast"),
      t("settings.builtinPruneReasoning"),
      t("settings.builtinPruneReasoningKeep"),
      t("settings.builtinPruneReasoningBeforeLast"),
      t("settings.builtinPruneReasoningDrop"),
      t("settings.builtinRespectReasoningHistory"),
      t("settings.builtinOffloadToolResultTokens"),
      t("settings.builtinExtraInstructionsTitle"),
      t("settings.builtinExtraInstructionsHint"),
    ],
    providers: [
      t("settings.builtinBlockProviders"),
      t("settings.builtinProvidersTitle"),
      t("settings.builtinProviderAdd"),
      t("settings.builtinProviderEnable"),
      t("settings.builtinProviderDisable"),
      t("settings.builtinProviderName"),
      t("settings.builtinUrlTitle"),
      t("settings.builtinUrlHint"),
      t("settings.builtinKeyTitle"),
      t("settings.builtinKeyHint"),
      t("settings.builtinKeysAdd"),
      t("settings.builtinKeyMode"),
      t("settings.builtinHeadersTitle"),
      t("settings.builtinHeadersHint"),
      t("settings.builtinBodyTitle"),
      t("settings.builtinBodyHint"),
      t("settings.builtinModelsTitle"),
      t("settings.builtinModelsHint"),
      t("settings.builtinModelsFetch"),
      t("settings.builtinModelsAdd"),
      "llm",
      "api",
      "provider",
      "провайдер",
      "заголовки",
    ],
    prompt: [
      t("settings.builtinBlockPrompt"),
      t("settings.builtinExtraInstructionsTitle"),
      t("settings.builtinExtraInstructionsHint"),
      t("settings.builtinReplyLanguage"),
      t("settings.builtinReplyLanguageHint"),
      t("settings.builtinReplyLanguageAuto"),
      t("settings.builtinReplyLanguageRu"),
      t("settings.builtinReplyLanguageEn"),
      "language",
      "язык",
      "english",
      "русский",
      t("settings.builtinMarkdownImages"),
      t("settings.builtinMarkdownImagesHint"),
      t("settings.builtinAllowOutsideCwd"),
      t("settings.builtinAllowOutsideCwdHint"),
      t("settings.builtinBashTimeout"),
      t("settings.builtinBashTimeoutHint"),
      "timeout_ms",
      "таймаут",
      "system prompt",
      "промпт",
      "размышления",
      "markdown",
      "![shot](shot.png)",
      "cwd",
      "~/.agents/skills",
    ],
    tools: [
      t("settings.builtinBlockTools"),
      t("settings.builtinPlanTool"),
      t("settings.builtinPlanToolHint"),
      "plan",
      "туду",
      "todo",
      "план",
    ],
    subagents: [
      t("settings.builtinBlockSubagents"),
      t("settings.subagentsEnabled"),
      t("settings.subagentsEnabledHint"),
      t("settings.subagentsAllowAdhoc"),
      t("settings.subagentsAllowAdhocHint"),
      t("settings.subagentsModel"),
      t("settings.subagentsRosterTitle"),
      t("settings.subagentsRosterHint"),
      "сабагенты",
      "субагенты",
      "task",
      "explore",
    ],
    advanced: [
      t("settings.advanced"),
      t("settings.agentAdvancedTitle"),
      t("settings.agentAdvancedDesc"),
      t("settings.defaultFolder"),
      t("settings.exportDir"),
      t("settings.attachmentsDir"),
      // How the reader says it: "куда падают вложения", "attachments folder".
      "вложения",
      "attachments",
      ".acpio-attachments",
      t("settings.permissionPolicy"),
      t("settings.permissionAlways"),
      t("settings.permissionPrompt"),
      t("settings.permissionAllowlist"),
      t("settings.allowlistHint"),
      // Morphological variant of "Политика разрешений" (genitive plural).
      "разрешения",
      t("settings.resumeAgentContext"),
      t("settings.resumeInterruptedTurns"),
      t("settings.multitask"),
      t("settings.terminalShell"),
      t("settings.terminalShellCmd"),
      t("settings.terminalShellPowerShell"),
      // Only the harnesses the user keeps enabled are searchable.
      ...providerTerms,
    ],
    mcp: [
      t("settings.mcpTitle"),
      "mcp",
      t("settings.mcpAdd"),
      t("settings.mcpLocal"),
      t("settings.mcpRemote"),
      t("settings.mcpStdio"),
      t("settings.mcpApplyHint"),
      t("settings.mcpHint"),
      // The suggested server is a row of this leaf until it is added.
      t("settings.mcpSuggestPlaywrightTitle"),
      t("settings.mcpSuggestPlaywrightHint"),
    ],
    plugins: [
      t("settings.pluginsTitle"),
      t("settings.pluginsSourceTitle"),
      t("settings.pluginsSourceHint"),
      "plugin",
      "плагин",
      "config.json",
    ],
    diagnostics: [
      t("settings.diagnostics"),
      t("settings.diagnosticsTitle"),
      t("settings.diagnosticsDesc"),
      t("diagnostics.folder"),
      t("diagnostics.chat"),
      t("diagnostics.deepLogging"),
      t("diagnostics.dumpsTitle"),
      t("diagnostics.dumpsHint"),
      t("diagnostics.createNow"),
      t("diagnostics.copyJson"),
      t("diagnostics.exportChatsTitle"),
      t("diagnostics.exportChatsHint"),
      t("diagnostics.exportChatsDownload"),
      t("diagnostics.exportChatsSave"),
    ],
    remote: [
      t("settings.remoteAccess"),
      t("settings.remoteAccessTitle"),
      t("settings.remoteAccessDesc"),
      t("settings.remoteStep1Title"),
      t("settings.remoteStep2Title"),
      t("settings.remoteStep3Title"),
      t("settings.remoteStep4Title"),
      t("settings.remoteKeyTitle"),
      t("settings.remoteTipTitle"),
      t("settings.remoteCopy"),
      t("settings.remoteTipKey"),
    ],
    appearance: [
      t("settings.appearance"),
      t("settings.sidebarCollapse"),
      t("settings.sidebarCollapseHint"),
      t("settings.sidebarCollapseFull"),
      t("settings.sidebarCollapseRail"),
      t("settings.fontFamily"),
      t("settings.fontSize"),
      "figtree",
      "inter",
      t("settings.fontSystem"),
      t("settings.showBootSplash"),
    ],
    board: [
      t("settings.board"),
      t("settings.boardTitle"),
      t("settings.boardDesc"),
      t("settings.boardAddCardStyle"),
      t("settings.boardAddCardStyleHint"),
      t("settings.boardAddCardStyleCard"),
      t("settings.boardAddCardStyleCompact"),
      t("settings.boardAddCardStyleHidden"),
      t("settings.boardTaskAgentPicker"),
      t("settings.boardTaskAgentPickerHint"),
      t("settings.boardTaskModelPicker"),
      t("settings.boardTaskModelPickerHint"),
      t("settings.boardTaskEffortPicker"),
      t("settings.boardTaskEffortPickerHint"),
      t("settings.boardShowFirstMessage"),
      t("settings.boardShowFirstMessageHint"),
      t("settings.boardCardCheckboxes"),
      t("settings.boardCardCheckboxesHint"),
    ],
    colors: [
      t("settings.colors"),
      t("settings.colorsDesc"),
      t("settings.lightScheme"),
      t("settings.darkScheme"),
      t("settings.customScheme"),
      t("settings.customAccent"),
    ],
    voice: [
      t("settings.voice"),
      t("settings.voiceTitle"),
      t("settings.voiceDesc"),
      "tts",
      t("settings.ttsVoiceGender"),
      t("settings.ttsTest"),
      t("settings.ttsNaturalHint"),
      t("settings.ttsOpenWindowsSpeech"),
    ],
    hotkeys: [
      t("settings.hotkeys"),
      t("settings.hotkeysDesc"),
      t("settings.hotkeysApp"),
      t("settings.hotkeysAppSettings"),
      t("settings.hotkeysAppExport"),
      t("settings.hotkeysMessages"),
      t("settings.hotkeysComposer"),
      t("settings.hotkeysFiles"),
      t("settings.hotkeysEditor"),
      t("common.copy"),
      t("common.edit"),
      t("common.like"),
      t("common.dislike"),
      t("common.share"),
      t("chat.regenerate"),
      t("chat.readAloud"),
      "shift",
      "ctrl",
      "клавиша",
      "клавиши",
      "горячие",
      "hotkey",
      "shortcut",
      "лкм",
      "пкм",
      "мышь",
      "редактор",
      "editor",
      "codemirror",
      "F12",
      "Mod-s",
      t("settings.hotkeyOff"),
      "переназначить",
      "выключить",
      "rebind",
      "turn off",
    ],
    chat: [
      t("settings.chat"),
      t("settings.chatTitle"),
      t("settings.chatDesc"),
      t("settings.chatBlockMessages"),
      t("settings.chatActions"),
      t("settings.chatShowMessageTime"),
      t("settings.chatBlockChips"),
      t("settings.chatMetaChips"),
      t("settings.chatChipsCompress"),
      t("settings.chatChipsContent"),
      t("settings.chatMetaChipGitBranch"),
      t("settings.chatMetaChipGitChanges"),
      t("settings.chatChipFolder"),
      t("settings.chatChipBranch"),
      t("settings.chatChipChanges"),
      t("settings.chatChipChangesMetrics"),
      t("settings.chatChipContext"),
      t("settings.chatGitBranchPosition"),
      t("settings.consoleChipStyle"),
      t("settings.chatBlockComposer"),
      t("settings.chatEnterToSend"),
      t("settings.chatArrowHistory"),
      t("settings.chatComposerButtons"),
      t("settings.attachDefaultSource"),
      t("settings.fileOpenTarget"),
      t("settings.chatBlockTree"),
      t("settings.chatToolbarStyle"),
      t("settings.chatSearchPlacement"),
      t("settings.chatTreeElements"),
      t("settings.chatTreeShowArchive"),
      t("settings.chatTreeRecentLimit"),
      t("settings.chatTreeMenuTitle"),
      t("settings.chatBlockHeader"),
      t("settings.chatHeaderHeight"),
      t("settings.chatHeaderIcons"),
      t("settings.chatHeaderIconLang"),
      t("settings.chatHeaderIconInstall"),
      t("settings.chatHeaderIconTheme"),
      t("settings.chatBlockLayout"),
      t("settings.chatSplit"),
      t("settings.chatTitleBlock"),
      t("settings.chatAutoTitle"),
      t("settings.chatAutoTitleModel"),
      t("settings.chatTitleMaxLen"),
    ],
  };
  const hints = settingsRowHints(t);
  const out = {} as Record<SettingsLeaf, string[]>;
  (Object.keys(base) as SettingsLeaf[]).forEach((leaf) => {
    out[leaf] = Array.from(new Set([...base[leaf], ...(hints[leaf] ?? [])]));
  });
  return out;
}

/**
 * Row-level hint/description text per leaf. Indexed so searches match the
 * explanatory copy shown under each setting, not just titles.
 */
function settingsRowHints(t: TranslateFn): Record<SettingsLeaf, string[]> {
  return {
    connect: [],
    model: [],
    skills: [
      t("settings.skillsDesc"),
      t("settings.builtinSkillPathsHint"),
      t("settings.builtinSkillsHint"),
    ],
    presets: [t("settings.builtinPresetsHint"), t("settings.builtinPresetsEmpty")],
    generation: [
      t("settings.builtinMaxOutputTokensHint"),
      t("settings.builtinThinkingLimitHint"),
      t("settings.builtinTurnRetryAttemptsHint"),
      t("settings.builtinContextModeHint"),
      t("settings.builtinCompactionThresholdPercentHint"),
      t("settings.builtinKeepRecentPercentHint"),
      t("settings.builtinMaxSummaryTokensHint"),
      t("settings.builtinPruneToolResultsKeepLastHint"),
      t("settings.builtinPruneReasoningHint"),
      t("settings.builtinRespectReasoningHistoryHint"),
      t("settings.builtinOffloadToolResultTokensHint"),
    ],
    providers: [
      t("settings.builtinUrlHint"),
      t("settings.builtinKeyHint"),
      t("settings.builtinKeyModeHint"),
      t("settings.builtinKeyModeRotate"),
      t("settings.builtinKeyModeExhausted"),
      t("settings.builtinKeyModeSmart"),
      t("settings.builtinHeadersHint", { sessionId: "{{sessionId}}" }),
      t("settings.builtinModelsHint"),
      t("settings.builtinProvidersHint"),
      t("settings.builtinProvidersEmpty"),
      t("settings.builtinProviderNameHint"),
    ],
    prompt: [
      t("settings.builtinExtraInstructionsHint"),
      t("settings.builtinMarkdownImagesHint"),
      t("settings.builtinAllowOutsideCwdHint"),
      t("settings.builtinBashTimeoutHint"),
    ],
    tools: [t("settings.builtinPlanToolHint")],
    subagents: [
      t("settings.subagentsEnabledHint"),
      t("settings.subagentsAllowAdhocHint"),
      t("settings.subagentsModelHint"),
      t("settings.subagentsRosterHint"),
    ],
    advanced: [
      t("settings.exportDirHint", { path: "…" }),
      t("settings.attachmentsDirHint"),
      t("settings.resumeAgentContextHint"),
      t("settings.resumeInterruptedTurnsHint"),
      t("settings.multitaskHint"),
      t("settings.allowlistHint"),
      t("settings.terminalShell"),
      t("settings.terminalShellCmd"),
      t("settings.terminalShellPowerShell"),
      t("settings.terminalShellHint"),
    ],
    mcp: [t("settings.mcpEmptyHint"), t("settings.mcpApplyHint")],
    plugins: [t("settings.pluginsHint"), t("settings.pluginsSourceHint")],
    diagnostics: [
      t("diagnostics.folderHint", { path: "…" }),
      t("diagnostics.chatHint"),
      t("diagnostics.deepLoggingHint"),
      t("diagnostics.noChats"),
      t("diagnostics.dumpsHint"),
    ],
    remote: [
      t("settings.remoteStep1Body"),
      t("settings.remoteStep2Body"),
      t("settings.remoteStep2HowIp"),
      t("settings.remoteStep3Body"),
      t("settings.remoteTipLocalhost"),
      t("settings.remoteTipSameNetwork"),
    ],
    appearance: [
      t("settings.sidebarCollapseHint"),
      t("settings.fontFamilyHint"),
      t("settings.fontSizeHint"),
      t("settings.showBootSplashHint"),
    ],
    board: [
      t("settings.boardAddCardStyleHint"),
      t("settings.boardTaskAgentPickerHint"),
      t("settings.boardTaskModelPickerHint"),
      t("settings.boardTaskEffortPickerHint"),
      t("settings.boardShowFirstMessageHint"),
      t("settings.boardCardCheckboxesHint"),
    ],
    colors: [t("settings.lightSchemeHint"), t("settings.darkSchemeHint")],
    voice: [t("settings.ttsVoiceGenderHint"), t("settings.ttsNaturalHint"), t("settings.ttsOpenWindowsSpeech")],
    hotkeys: [t("settings.hotkeysMessagesHint"), t("settings.hotkeysComposerShiftHint")],
    chat: [
      t("settings.chatActionsHint"),
      t("settings.chatMetaChipsHint"),
      t("settings.chatComposerButtonsHint"),
      t("settings.chatTreeElementsHint"),
      t("settings.chatSearchPlacementHint"),
      t("settings.chatTreeShowArchiveHint"),
      t("settings.chatTreeRecentLimitHint"),
      t("settings.chatTreeMenuHint"),
      t("settings.chatHeaderHeightHint"),
      t("settings.chatHeaderIconsHint"),
      t("settings.chatEnterToSendHint"),
      t("settings.chatArrowHistoryHint"),
      t("settings.chatShowMessageTimeHint"),
      t("settings.chatSplitHint"),
      t("settings.chatAutoTitleHint"),
      t("settings.chatAutoTitleModelHint"),
      t("settings.chatTitleMaxLenHint"),
      t("settings.chatAutoTitleNeedsBuiltin"),
      t("settings.chatToolbarStyleHint"),
    ],
  };
}
