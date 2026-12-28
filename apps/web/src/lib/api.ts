import type {
  AdapterMetaDto,
  AgentProbeResult,
  AgentProvider,
  AppSettings,
  AppUpdateStateDto,
  BuiltinHeaderConfig,
  BuiltinLimitMeter,
  BoardColumnDto,
  BoardDto,
  ChatThemeDto,
  DiagnosticsDumpDto,
  DiagnosticsDumpMeta,
  WireLogMode,
  WireLogStatusDto,
  DiscoveredBuiltinModel,
  GitStatusDto,
  GitCommitDto,
  GitLogPageDto,
  GitCommitDetailDto,
  ModelOption,
  ModelParamDto,
  PluginsCheckDto,
  PluginsStateDto,
  ProjectMcpInfo,
  PromptDelivery,
  BackgroundJobDto,
  BuiltinSkillDto,
  SlashCommandDto,
  SessionDetailDto,
  SessionDto,
  HarnessSessionDto,
  BoardTaskDto,
  FlowBody,
  FlowDraftDto,
  FlowNode,
  FlowTemplateDto,
  FlowVersionDto,
  FeedbackActionDto,
  FeedbackJournalDto,
  TaskDetailDto,
  WorkspaceDto,
  WorkspaceEnvDto,
  WorkspaceEnvItemDto,
} from "@acpio/shared";

export type MessageSearchHit = {
  sessionId: string;
  sessionTitle: string;
  messageId: string;
  partId: string;
  role: string;
  snippet: string;
  createdAt: string;
};

/** Models the built-in agent's endpoint advertises over `GET /models`. */
export type BuiltinModelCatalogResult =
  | { ok: true; models: DiscoveredBuiltinModel[] }
  | { ok: false; models: []; error: string };

/** What a provider's key has left, in the provider's own terms. */
export type BuiltinProviderLimitsResult =
  | { ok: true; meters: BuiltinLimitMeter[]; fetchedAt: string }
  | { ok: false; meters: []; error: string };

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  const hasBody = init?.body !== undefined && init?.body !== null;
  if (hasBody && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...init, headers, credentials: "include" });
  if (!res.ok) {
    const text = await res.text();
    let message = text || res.statusText;
    try {
      const json = JSON.parse(text) as { error?: string };
      if (json.error) message = json.error;
    } catch {
      // keep raw text
    }
    throw new Error(message);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

export const api = {
  /** `version` is which build answers — how a page tells the successor from the old process. */
  health: () => request<{ ok: boolean; platform: string; version: string }>("/api/health"),
  /** Both version numbers and how far a download got — the check is the server's. */
  appUpdate: () => request<AppUpdateStateDto>("/api/app/update"),
  /** Start `npm i -g acpio@latest`; the answer says "installing" and the polls follow. */
  installAppUpdate: () => request<AppUpdateStateDto>("/api/app/update", { method: "POST" }),
  /** Hand the process over to the installed build (the page reloads itself after). */
  restartApp: () => request<{ ok: boolean }>("/api/app/restart", { method: "POST" }),
  /** Presence beacon: keepalive so the last tick still rides out a closing tab. */
  activity: (kind: "focus" | "input", sessionId: string | null, cwd: string | null) =>
    request<{ ok: boolean }>("/api/activity", {
      method: "POST",
      body: JSON.stringify({ kind, sessionId: sessionId ?? undefined, cwd: cwd ?? undefined }),
      keepalive: true,
    }),
  getSettings: () => request<AppSettings>("/api/settings"),
  remoteAccessStatus: () =>
    request<{ required: boolean; unlocked: boolean }>("/api/remote-access"),
  unlockRemoteAccess: (key: string) =>
    request<{ ok: boolean; required: boolean }>("/api/remote-access", {
      method: "POST",
      body: JSON.stringify({ key }),
    }),
  mcpStatus: () => request<Record<string, boolean>>("/api/mcp/status"),
  /** Plugin host state: the config source, what loaded at boot, what waits for a restart. */
  pluginsState: () => request<PluginsStateDto>("/api/plugins"),
  /** Read the source again (the field's text, saved or not) — loads nothing. */
  pluginsCheck: (source: string) =>
    request<PluginsCheckDto>("/api/plugins/check", {
      method: "POST",
      body: JSON.stringify({ source }),
    }),
  /**
   * Background jobs the agent started through acpio's own MCP server. The
   * server keeps them in memory, so the list is whatever is live right now.
   */
  backgroundJobs: () => request<{ jobs: BackgroundJobDto[] }>("/api/bg").then((r) => r.jobs),
  backgroundJobOutput: (id: string, tailLines?: number) => {
    const qs = tailLines ? `?tailLines=${tailLines}` : "";
    return request<{
      job: BackgroundJobDto;
      text: string;
      from: number;
      to: number;
      dropped: boolean;
    }>(`/api/bg/${encodeURIComponent(id)}/output${qs}`);
  },
  stopBackgroundJob: (id: string) =>
    request<{ job: BackgroundJobDto }>(`/api/bg/${encodeURIComponent(id)}/stop`, {
      method: "POST",
    }),
  forgetBackgroundJob: (id: string) =>
    request<{ ok: boolean }>(`/api/bg/${encodeURIComponent(id)}/forget`, { method: "POST" }),
  clearFinishedBackgroundJobs: () =>
    request<{ removed: string[] }>("/api/bg/clear", { method: "POST" }),
  /** Servers found in each folder's own MCP files, keyed by canonical cwd. */
  projectMcp: (cwd?: string | null) => {
    const qs = cwd?.trim() ? `?cwd=${encodeURIComponent(cwd.trim())}` : "";
    return request<{ folders: Record<string, ProjectMcpInfo> }>(`/api/mcp/project${qs}`).then(
      (r) => r.folders,
    );
  },
  /**
   * Skills the built-in agent would find in a folder. The board's new-task form
   * asks for them before anything is attached: the skill a task invokes is the
   * `/name` its first message starts with.
   */
  listSkills: (cwd?: string | null) => {
    const qs = cwd?.trim() ? `?cwd=${encodeURIComponent(cwd.trim())}` : "";
    return request<BuiltinSkillDto[]>(`/api/skills${qs}`);
  },
  /**
   * The `/` menu a provider offers for a folder, asked for before anything is
   * attached: the board's new-task form writes a task's first message, so the
   * skill it names has to be offered while the task is still a draft. The
   * built-in agent's list is read from its `SKILL.md` files; every other
   * harness is asked through a throwaway ACP session the server starts and
   * disposes (and caches per provider and folder).
   */
  agentCommands: (provider?: AgentProvider | null, cwd?: string | null) => {
    const q = new URLSearchParams();
    if (provider?.trim()) q.set("provider", provider.trim());
    if (cwd?.trim()) q.set("cwd", cwd.trim());
    const qs = q.toString();
    return request<SlashCommandDto[]>(`/api/agent/commands${qs ? `?${qs}` : ""}`);
  },
  searchMessages: (q: string, limit?: number) => {
    const qs = new URLSearchParams({ q });
    if (limit) qs.set("limit", String(limit));
    return request<MessageSearchHit[]>(`/api/search?${qs.toString()}`);
  },
  /** Chats by name or folder across every partition, board tasks included. */
  searchChats: (q: string, limit?: number) => {
    const qs = new URLSearchParams({ q });
    if (limit) qs.set("limit", String(limit));
    return request<SessionDto[]>(`/api/search/chats?${qs.toString()}`);
  },
  updateSettings: (patch: Partial<AppSettings>) =>
    request<AppSettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(patch),
    }),
  /**
   * Download this install's settings as a file another one applies with an
   * import — everything that was tuned, credentials left behind.
   */
  downloadSettingsExport: async () => {
    const res = await fetch("/api/settings/export", { credentials: "include" });
    if (!res.ok) {
      const text = await res.text();
      let message = text || res.statusText;
      try {
        const json = JSON.parse(text) as { error?: string };
        if (json.error) message = json.error;
      } catch {
        // keep raw text
      }
      throw new Error(message);
    }
    const content = await res.text();
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/);
    const fileName = match ? decodeURIComponent(match[1]) : "acpio-settings.json";
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
  /**
   * Apply the settings file at a path on the server's disk — the variant a
   * phone's file dialog cannot reach. Same answer as the upload above.
   */
  importSettingsPath: (path: string) =>
    request<{ settings: AppSettings; applied: string[] }>("/api/settings/import", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  /** Apply a settings file: local credentials stay, everything else lands. */
  importSettingsFile: (file: unknown) =>
    request<{ settings: AppSettings; applied: string[] }>("/api/settings/import", {
      method: "POST",
      body: JSON.stringify(file),
    }),
  probeAgent: (provider?: AgentProvider) =>
    request<AgentProbeResult>("/api/agent/probe", {
      method: "POST",
      body: JSON.stringify({ provider }),
    }),
  listModels: (provider?: AgentProvider, opts?: { force?: boolean }) => {
    const q = new URLSearchParams();
    if (provider) q.set("provider", provider);
    if (opts?.force) q.set("force", "1");
    const qs = q.toString();
    return request<{
      ok: boolean;
      provider: AgentProvider;
      currentModel?: string;
      models: ModelOption[];
      modelParams?: ModelParamDto[];
      modes?: Array<{ value: string; name: string }>;
      cached?: boolean;
      message?: string;
    }>(`/api/agent/models${qs ? `?${qs}` : ""}`);
  },
  builtinModels: (body: {
    url: string;
    apiKey: string;
    headers?: BuiltinHeaderConfig[];
    /** Re-download the model registry too — the "Refresh list" button. */
    refresh?: boolean;
  }) =>
    request<BuiltinModelCatalogResult>("/api/agent/builtin/models", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  builtinLimits: (body: {
    kind?: string;
    url: string;
    apiKey: string;
    headers?: BuiltinHeaderConfig[];
  }) =>
    request<BuiltinProviderLimitsResult>("/api/agent/builtin/limits", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  getModelParams: (
    provider: AgentProvider,
    model: string,
    opts?: { sessionId?: string; force?: boolean },
  ) => {
    const q = new URLSearchParams({ provider, model });
    if (opts?.sessionId) q.set("sessionId", opts.sessionId);
    if (opts?.force) q.set("force", "1");
    return request<{
      ok: boolean;
      modelParams: ModelParamDto[];
      cached?: boolean;
      live?: boolean;
      message?: string;
    }>(`/api/agent/model-params?${q}`);
  },
  warmModelParams: (provider?: AgentProvider) =>
    request<{ ok: boolean }>("/api/agent/warm-params", {
      method: "POST",
      body: JSON.stringify({ provider }),
    }),
  resetAgents: () => request<{ ok: boolean }>("/api/agent/reset", { method: "POST" }),
  fetchAdapters: () => request<AdapterMetaDto[]>("/api/adapters"),
  setSessionModel: (id: string, model: string, params?: Record<string, string>) =>
    request<{
      ok: boolean;
      model: string;
      appliedLive: boolean;
      pending?: boolean;
      restarted?: boolean;
      currentModel?: string;
      models?: ModelOption[];
      modelParams?: ModelParamDto[];
      modes?: Array<{ value: string; name: string }>;
      message?: string;
    }>(`/api/sessions/${id}/model`, {
      method: "POST",
      body: JSON.stringify({ model, params }),
    }),
  setSessionMode: (id: string, mode: "agent" | "plan" | "ask") =>
    request<{
      ok: boolean;
      mode: "agent" | "plan" | "ask";
      appliedLive: boolean;
      session?: SessionDto;
      message?: string;
    }>(`/api/sessions/${id}/mode`, {
      method: "POST",
      body: JSON.stringify({ mode }),
    }),
  /**
   * The plan file's switches: the stage and the pace. Written into
   * `.acpio/plan.md` on the server, which the agent folds back into the panel.
   * `text` replaces the whole document — the panel's own editor.
   */
  setSessionPlan: (
    id: string,
    patch: { stage?: "draft" | "applying"; pacing?: "whole" | "step"; text?: string },
  ) =>
    request<{ ok: boolean; plan?: Record<string, unknown> }>(`/api/sessions/${id}/plan`, {
      method: "POST",
      body: JSON.stringify(patch),
    }),
  /** The plan file as it is on disk, verbatim — what the panel's editor opens. */
  getSessionPlan: (id: string) =>
    request<{ ok: boolean; text: string }>(`/api/sessions/${id}/plan`),
  pickDirectory: (initialPath?: string) =>
    request<{ path: string | null }>("/api/fs/pick-directory", {
      method: "POST",
      body: JSON.stringify({ initialPath: initialPath || undefined }),
    }),
  browseDirectory: (path?: string, opts?: { files?: boolean }) =>
    request<{
      path: string;
      parent: string | null;
      kind?: "drives" | "directory";
      entries: Array<{ name: string; path: string; isDir?: boolean }>;
      quick?: Array<{ name: string; path: string; isDir?: boolean }>;
    }>("/api/fs/browse", {
      method: "POST",
      body: JSON.stringify({ path: path || undefined, files: opts?.files === true }),
    }),
  listSessions: () => request<SessionDto[]>("/api/sessions"),
  listFolders: () =>
    request<{ folders: string[] }>("/api/folders").then((r) => r.folders),
  listFolderTags: () =>
    request<{ tags: Record<string, string> }>("/api/folders").then((r) => r.tags),
  setFolderTag: (cwd: string, tag: string) =>
    request<{ ok: boolean; tags: Record<string, string> }>("/api/folders/tag", {
      method: "PUT",
      body: JSON.stringify({ cwd, tag }),
    }).then((r) => r.tags),
  rememberFolders: (cwds: string[]) =>
    request<{ ok: boolean }>("/api/folders", {
      method: "PUT",
      body: JSON.stringify({ cwds }),
    }),
  reorderFolders: (items: Array<{ cwd: string; sortOrder: number }>) =>
    request<{ ok: boolean; folders: string[] }>("/api/folders/reorder", {
      method: "PUT",
      body: JSON.stringify({ items }),
    }).then((r) => r.folders),
  deleteFolder: (cwd: string) =>
    request<{ ok: boolean }>(`/api/folders?cwd=${encodeURIComponent(cwd)}`, {
      method: "DELETE",
    }),
  listBoards: () => request<BoardDto[]>("/api/boards"),
  createBoard: (name: string) =>
    request<BoardDto>("/api/boards", { method: "POST", body: JSON.stringify({ name }) }),
  updateBoard: (id: string, patch: { name?: string; sortOrder?: number }) =>
    request<BoardDto>(`/api/boards/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  setBoardFolders: (id: string, cwds: string[]) =>
    request<{ ok: boolean; folders: string[] }>(`/api/boards/${id}/folders`, {
      method: "PUT",
      body: JSON.stringify({ cwds }),
    }),
  setBoardFolderTag: (id: string, cwd: string, tag: string) =>
    request<{ ok: boolean; folderTags: Record<string, string> }>(
      `/api/boards/${id}/folders/tag`,
      { method: "PUT", body: JSON.stringify({ cwd, tag }) },
    ).then((r) => r.folderTags),
  /** Folder task queue: run its tasks one after another. */
  setBoardFolderAutoRun: (id: string, cwd: string, autoRun: boolean) =>
    request<{ ok: boolean; folderAutoRun: Record<string, boolean> }>(
      `/api/boards/${id}/folders/auto-run`,
      { method: "PUT", body: JSON.stringify({ cwd, autoRun }) },
    ).then((r) => r.folderAutoRun),
  /** Folder queue for Wait prompts: a prompt typed in Wait waits its turn. */
  setBoardFolderWaitQueue: (id: string, cwd: string, waitQueue: boolean) =>
    request<{ ok: boolean; folderWaitQueue: Record<string, boolean> }>(
      `/api/boards/${id}/folders/wait-queue`,
      { method: "PUT", body: JSON.stringify({ cwd, waitQueue }) },
    ).then((r) => r.folderWaitQueue),
  addBoardColumn: (
    id: string,
    body: {
      title: string;
      afterId?: string | null;
    },
  ) =>
    request<BoardDto>(`/api/boards/${id}/columns`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateBoardColumn: (
    id: string,
    columnId: string,
    patch: {
      title?: string;
      color?: string;
      sortMode?: BoardColumnDto["sortMode"];
      acceptsPrompt?: boolean;
      instructions?: string;
      keepOnRun?: boolean;
      acceptsNewTasks?: boolean;
    },
  ) =>
    request<BoardDto>(`/api/boards/${id}/columns/${columnId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteBoardColumn: (id: string, columnId: string) =>
    request<BoardDto>(`/api/boards/${id}/columns/${columnId}`, { method: "DELETE" }),
  reorderBoardColumns: (id: string, ids: string[]) =>
    request<BoardDto>(`/api/boards/${id}/columns/order`, {
      method: "PUT",
      body: JSON.stringify({ ids }),
    }),
  deleteBoard: (id: string) =>
    request<{ ok: boolean; boards: BoardDto[] }>(`/api/boards/${id}`, { method: "DELETE" }),
  listBoardSessions: (boardId: string) =>
    request<SessionDto[]>(`/api/sessions?boardId=${encodeURIComponent(boardId)}`),
  // ── board workspaces: tasks, flow, env pool ──────────────────────────────
  listWorkspaces: () =>
    request<{ workspaces: WorkspaceDto[] }>("/api/workspaces").then((r) => r.workspaces),
  getWorkspace: (cwd: string) =>
    request<WorkspaceDto>(`/api/workspaces/one?cwd=${encodeURIComponent(cwd)}`),
  createWorkspace: (cwd: string) =>
    request<WorkspaceDto>("/api/workspaces", { method: "POST", body: JSON.stringify({ cwd }) }),
  updateWorkspace: (
    cwd: string,
    patch: {
      description?: string;
      enabled?: boolean;
      canCreateTasks?: boolean;
      maxActiveTasks?: number | null;
      maxChildChats?: number | null;
      portFrom?: number;
      portTo?: number;
      portsPerTask?: number;
    },
  ) =>
    request<WorkspaceDto>("/api/workspaces", {
      method: "PATCH",
      body: JSON.stringify({ cwd, ...patch }),
    }),
  deleteWorkspace: (cwd: string) =>
    request<{ ok: boolean }>(`/api/workspaces?cwd=${encodeURIComponent(cwd)}`, { method: "DELETE" }),
  releaseWorkspaceEnv: (envId: string, state?: "used" | "ready" | "unknown") =>
    request<WorkspaceEnvDto>("/api/workspaces/envs/release", {
      method: "POST",
      body: JSON.stringify({ envId, state }),
    }),
  listWorkspaceEnvs: (cwd: string) =>
    request<{ envs: WorkspaceEnvItemDto[] }>(`/api/workspaces/envs?cwd=${encodeURIComponent(cwd)}`).then((r) => r.envs),
  deleteWorkspaceEnv: (envId: string) =>
    request<{ ok: boolean }>(`/api/workspaces/envs/${encodeURIComponent(envId)}`, { method: "DELETE" }),
  getFlow: (cwd: string) =>
    request<{ versions: FlowVersionDto[]; drafts: FlowDraftDto[]; latest: FlowVersionDto | null; default: FlowBody }>(
      `/api/flows?cwd=${encodeURIComponent(cwd)}`,
    ),
  saveFlow: (cwd: string, body: FlowBody, reason?: string) =>
    request<FlowVersionDto>("/api/flows", {
      method: "POST",
      body: JSON.stringify({ cwd, body, reason }),
    }),
  acceptFlowDraft: (id: string) =>
    request<{ ok: boolean; flow: FlowVersionDto }>(`/api/flows/drafts/${id}/accept`, {
      method: "POST",
    }),
  rejectFlowDraft: (id: string) =>
    request<FlowDraftDto>(`/api/flows/drafts/${id}/reject`, { method: "POST" }),
  listFlowTemplates: () =>
    request<{ templates: FlowTemplateDto[] }>("/api/flows/templates").then((r) => r.templates),
  saveFlowTemplate: (input: { name: string; description?: string; body: FlowBody }) =>
    request<FlowTemplateDto>("/api/flows/templates", { method: "POST", body: JSON.stringify(input) }),
  deleteFlowTemplate: (id: string) =>
    request<{ ok: boolean }>(`/api/flows/templates/${encodeURIComponent(id)}`, { method: "DELETE" }),
  getTask: (id: string) => request<TaskDetailDto>(`/api/tasks/${id}`),
  /** A fresh chat becomes the task's orchestrator; the old lead keeps its history. */
  newTaskOrchestrator: (id: string) =>
    request<{ session: SessionDto; task: BoardTaskDto }>(`/api/tasks/${id}/orchestrator`, {
      method: "POST",
    }),
  moveTaskStage: (id: string, to: string, note?: string) =>
    request<{ ok: boolean; task: BoardTaskDto; chatId?: string; node: FlowNode; gate: string | null }>(
      `/api/tasks/${id}/stage`,
      { method: "POST", body: JSON.stringify({ to, note }) },
    ),
  getTaskFeedback: (id: string, path?: string) => {
    const q = path ? `?path=${encodeURIComponent(path)}` : "";
    return request<FeedbackJournalDto>(`/api/tasks/${id}/feedback${q}`);
  },
  taskFeedback: (id: string, path: string | null | undefined, action: FeedbackActionDto) =>
    request<FeedbackJournalDto>(`/api/tasks/${id}/feedback`, {
      method: "POST",
      body: JSON.stringify({ ...(path ? { path } : {}), ...action }),
    }),
  getProjectFeedback: (root: string, path: string) =>
    request<FeedbackJournalDto>(
      `/api/feedback?root=${encodeURIComponent(root)}&path=${encodeURIComponent(path)}`,
    ),
  projectFeedback: (root: string, path: string, action: FeedbackActionDto) =>
    request<FeedbackJournalDto>("/api/feedback", {
      method: "POST",
      body: JSON.stringify({ root, path, ...action }),
    }),
  closeTask: (id: string, note?: string) =>
    request<{ ok: boolean; task: BoardTaskDto }>(`/api/tasks/${id}/close`, {
      method: "POST",
      body: JSON.stringify({ note }),
    }),
  deleteTask: (id: string) =>
    request<{ ok: boolean }>(`/api/tasks/${id}`, { method: "DELETE" }),
  listHarnessSessions: (provider: AgentProvider, cwd?: string) => {
    const q = new URLSearchParams({ provider });
    if (cwd?.trim()) q.set("cwd", cwd.trim());
    return request<HarnessSessionDto[]>(`/api/sessions/harness?${q.toString()}`);
  },
  importHarnessSession: (body: {
    provider: AgentProvider;
    acpSessionId: string;
    cwd?: string;
    title?: string;
  }) =>
    request<SessionDetailDto>("/api/sessions/import", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  createSession: (
    body?: Partial<SessionDto> & {
      /** Files already on the server, picked from its filesystem (board tasks). */
      attachments?: Array<{ name: string; path: string }>;
    },
  ) =>
    request<SessionDto>("/api/sessions", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  updateSession: (
    id: string,
    patch: {
      title?: string;
      themeId?: string | null;
      sortOrder?: number;
      pinned?: boolean;
      archived?: boolean;
      /** Starred on the board: the card's heart and the Favorites section. */
      favorite?: boolean;
      mcpDisabledIds?: string[];
      /** Board task fields: description edit (Todo) and Wait ⇄ Done toggle. */
      taskDescription?: string | null;
      doneAt?: string | null;
      /** The board column the card was dropped into; null = back to the flow. */
      boardColumnId?: string | null;
      /** Pre-start agent pick for a board task. */
      provider?: AgentProvider;
      /** Pre-start too: the model the task lands on and its params. */
      model?: string;
      modelParams?: Record<string, string>;
      /** Files the server already holds, bound to the task's first turn. */
      attachments?: Array<{ name: string; path: string }>;
    },
  ) =>
    request<SessionDto>(`/api/sessions/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  reorderSessions: (
    items: Array<{ id: string; themeId: string | null; sortOrder: number }>,
  ) =>
    request<SessionDto[]>("/api/sessions/reorder", {
      method: "PUT",
      body: JSON.stringify({ items }),
    }),
  getSession: (id: string) => request<SessionDetailDto>(`/api/sessions/${id}`),
  attachConsole: (id: string, size?: { cols: number; rows: number }) =>
    request<{ ok: boolean }>(`/api/sessions/${id}/console/attach`, {
      method: "POST",
      body: size ? JSON.stringify(size) : undefined,
    }),
  detachConsole: (id: string) =>
    request<{ ok: boolean }>(`/api/sessions/${id}/console/detach`, { method: "POST" }),
  gitStatus: (id: string, opts?: { summary?: boolean }) => {
    const q = opts?.summary ? "?summary=1" : "";
    return request<GitStatusDto>(`/api/sessions/${id}/git/status${q}`);
  },
  /** One file as a revision has it: the left side of an editable diff. */
  gitFileText: (id: string, filePath: string, rev?: string) => {
    const params = new URLSearchParams({ path: filePath });
    if (rev) params.set("rev", rev);
    return request<{ text: string; exists: boolean }>(
      `/api/sessions/${id}/git/file?${params.toString()}`,
    );
  },
  gitDiff: (id: string, filePath?: string) => {
    const q = filePath ? `?path=${encodeURIComponent(filePath)}` : "";
    return request<{ diff: string }>(`/api/sessions/${id}/git/diff${q}`);
  },
  gitLog: (
    id: string,
    opts: { limit?: number; skip?: number; branches?: string[] } = {},
  ) => {
    const params = new URLSearchParams();
    if (opts.limit) params.set("limit", String(opts.limit));
    if (opts.skip) params.set("skip", String(opts.skip));
    for (const branch of opts.branches ?? []) params.append("branch", branch);
    const q = params.toString();
    return request<GitLogPageDto>(`/api/sessions/${id}/git/log${q ? `?${q}` : ""}`);
  },
  gitShow: (id: string, rev: string, filePath?: string) => {
    const params = new URLSearchParams({ rev });
    if (filePath) params.set("path", filePath);
    return request<{ diff: string }>(`/api/sessions/${id}/git/show?${params.toString()}`);
  },
  gitFileLines: (
    id: string,
    filePath: string,
    start: number,
    end: number,
    side: "old" | "new",
    mode: "working" | "commit",
    rev?: string,
  ) => {
    const params = new URLSearchParams({
      path: filePath,
      start: String(start),
      end: String(end),
      side,
      mode,
    });
    if (rev) params.set("rev", rev);
    return request<{ lines: string[]; startLine: number; endLine: number; totalLines: number }>(
      `/api/sessions/${id}/git/lines?${params.toString()}`,
    );
  },
  gitCommitDetail: (id: string, rev: string) =>
    request<{ detail: GitCommitDetailDto }>(
      `/api/sessions/${id}/git/commit?rev=${encodeURIComponent(rev)}`,
    ),
  gitCheckout: (id: string, branch: string, create?: boolean, start?: string) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/checkout`, {
      method: "POST",
      body: JSON.stringify({ branch, create, start }),
    }),
  gitMerge: (id: string, from: string, into?: string) =>
    request<{ ok: boolean; conflict?: boolean; output: string; status: GitStatusDto }>(
      `/api/sessions/${id}/git/merge`,
      { method: "POST", body: JSON.stringify({ from, into }) },
    ),
  gitCheckoutRev: (id: string, rev: string) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/checkout`, {
      method: "POST",
      body: JSON.stringify({ rev }),
    }),
  gitStage: (id: string, paths: string[], staged: boolean) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/stage`, {
      method: "POST",
      body: JSON.stringify({ paths, staged }),
    }),
  gitCommit: (id: string, message: string) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/commit`, {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  gitSync: (id: string, action: "fetch" | "pull" | "push") =>
    request<{ ok: boolean; conflict?: boolean; output: string; status: GitStatusDto }>(
      `/api/sessions/${id}/git/sync`,
      {
        method: "POST",
        body: JSON.stringify({ action }),
      },
    ),
  gitStash: (id: string, action: "push" | "pop", message?: string) =>
    request<{ ok: boolean; output: string; status: GitStatusDto }>(`/api/sessions/${id}/git/stash`, {
      method: "POST",
      body: JSON.stringify({ action, message }),
    }),
  gitCommitAction: (id: string, action: "revert" | "cherry-pick", rev: string) =>
    request<{ ok: boolean; output: string; status: GitStatusDto }>(`/api/sessions/${id}/git/commit-action`, {
      method: "POST",
      body: JSON.stringify({ action, rev }),
    }),
  gitCreateBranchAt: (id: string, rev: string, branch: string) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/create-branch`, {
      method: "POST",
      body: JSON.stringify({ rev, branch }),
    }),
  gitCreateTagAt: (id: string, rev: string, tag: string) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/create-tag`, {
      method: "POST",
      body: JSON.stringify({ rev, tag }),
    }),
  gitRenameBranch: (id: string, branch: string, next: string) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/rename-branch`, {
      method: "POST",
      body: JSON.stringify({ branch, next }),
    }),
  gitDeleteBranch: (id: string, branch: string, force?: boolean) =>
    request<{ ok: boolean; unmerged: boolean; status: GitStatusDto }>(
      `/api/sessions/${id}/git/delete-branch`,
      { method: "POST", body: JSON.stringify({ branch, force }) },
    ),
  gitDiscard: (id: string, paths: string[]) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/discard`, {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  gitDelete: (id: string, paths: string[]) =>
    request<{ ok: boolean; status: GitStatusDto }>(`/api/sessions/${id}/git/delete`, {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  gitIgnore: (id: string, paths: string[]) =>
    request<{ ok: boolean; added: string[]; status: GitStatusDto }>(`/api/sessions/${id}/git/ignore`, {
      method: "POST",
      body: JSON.stringify({ paths }),
    }),
  gitBlame: (id: string, filePath: string) =>
    request<{ blame: string }>(`/api/sessions/${id}/git/blame?path=${encodeURIComponent(filePath)}`),
  deleteSession: (id: string) =>
    request<{ ok: boolean }>(`/api/sessions/${id}`, { method: "DELETE" }),
  /**
   * Fetch the conversation as Markdown/JSON and trigger a browser download.
   * Content-Disposition supplies the filename (may be non-ASCII).
   */
  downloadSessionExport: async (id: string, format: "md" | "json") => {
    const res = await fetch(`/api/sessions/${id}/export?format=${format}`, {
      credentials: "include",
    });
    if (!res.ok) {
      const text = await res.text();
      let message = text || res.statusText;
      try {
        const json = JSON.parse(text) as { error?: string };
        if (json.error) message = json.error;
      } catch {
        // keep raw text
      }
      throw new Error(message);
    }
    const content = await res.text();
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/);
    const fileName = match
      ? decodeURIComponent(match[1])
      : `chat-export.${format === "json" ? "json" : "md"}`;
    const blob = new Blob([content], {
      type: res.headers.get("Content-Type") ?? "text/plain",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
  saveSessionExportToServer: (
    id: string,
    format: "md" | "json",
    dir?: string,
  ) =>
    request<{ ok: boolean; path: string; fileName: string }>(`/api/sessions/${id}/export`, {
      method: "POST",
      body: JSON.stringify({ format, ...(dir ? { dir } : {}) }),
    }),
  /**
   * Export a chat into the server's reference folder: the file a "chat based
   * on this chat" links to, kept out of the project folders it may discuss.
   */
  exportChatReference: (id: string) =>
    request<{ ok: boolean; path: string; fileName: string; size: number }>(
      `/api/sessions/${id}/export/reference`,
      { method: "POST", body: JSON.stringify({}) },
    ),
  /**
   * Download the whole chat history of one provider (default: the built-in
   * agent) as a single JSON bundle, ready to attach to a report.
   */
  downloadChatsExport: async (provider = "builtin") => {
    const res = await fetch(`/api/export/chats?provider=${encodeURIComponent(provider)}`, {
      credentials: "include",
    });
    if (!res.ok) {
      const text = await res.text();
      let message = text || res.statusText;
      try {
        const json = JSON.parse(text) as { error?: string };
        if (json.error) message = json.error;
      } catch {
        // keep raw text
      }
      throw new Error(message);
    }
    const content = await res.text();
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/);
    const fileName = match
      ? decodeURIComponent(match[1])
      : `acpio-${provider}-chats.json`;
    const blob = new Blob([content], {
      type: res.headers.get("Content-Type") ?? "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
  saveChatsExportToServer: (provider = "builtin", dir?: string) =>
    request<{ ok: boolean; path: string; fileName: string; count: number }>("/api/export/chats", {
      method: "POST",
      body: JSON.stringify({ provider, ...(dir ? { dir } : {}) }),
    }),
  listThemes: () => request<ChatThemeDto[]>("/api/themes"),
  createTheme: (input?: { name?: string }) =>
    request<ChatThemeDto>("/api/themes", {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    }),
  updateTheme: (id: string, patch: { name?: string; sortOrder?: number }) =>
    request<ChatThemeDto>(`/api/themes/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deleteTheme: (id: string) =>
    request<{ ok: boolean }>(`/api/themes/${id}`, { method: "DELETE" }),
  reorderThemes: (ids: string[]) =>
    request<ChatThemeDto[]>("/api/themes/reorder", {
      method: "PUT",
      body: JSON.stringify({ ids }),
    }),
  prompt: (
    id: string,
    text: string,
    opts?: {
      editMessageId?: string;
      attachments?: Array<{ name: string; path: string }>;
      /** How to reach an agent that is already working — see PromptDelivery. */
      delivery?: PromptDelivery;
      /** The harness's own prompt: drives a turn, leaves no message in the chat. */
      internal?: boolean;
    },
  ) =>
    request<{ ok: boolean }>(`/api/sessions/${id}/prompt`, {
      method: "POST",
      body: JSON.stringify({
        text,
        ...(opts?.editMessageId ? { editMessageId: opts.editMessageId } : {}),
        ...(opts?.delivery ? { delivery: opts.delivery } : {}),
        ...(opts?.internal ? { internal: true } : {}),
        ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}),
      }),
    }),
  /** Save a pasted/device file into the session folder; returns a path attachment. */
  uploadAttachment: (id: string, file: File, name: string) =>
    request<{ name: string; path: string; size: number }>(
      `/api/sessions/${id}/attachments/upload`,
      {
        method: "POST",
        // Raw blob instead of base64-in-JSON: a screenshot uploads as itself,
        // with no 33% size penalty and no giant string on the main thread.
        headers: {
          "Content-Type": "application/octet-stream",
          "X-File-Name": encodeURIComponent(name),
          "X-File-Mime": file.type || "application/octet-stream",
        },
        body: file,
      },
    ),
  /** Files the reader copied in the file manager. The browser cannot read a
   *  copied file list (only a `paste` event carries it), so the server — on the
   *  same machine — asks the OS and answers their paths. */
  clipboardFiles: () =>
    request<{ files: Array<{ name: string; path: string }> }>("/api/clipboard/files"),
  /** The chip is gone before the prompt went out: delete the staged bytes too. */
  deleteAttachment: (id: string, stagedPath: string) =>
    request<{ ok: boolean }>(
      `/api/sessions/${id}/attachments?path=${encodeURIComponent(stagedPath)}`,
      { method: "DELETE" },
    ),
  cancel: (id: string) =>
    request<{ ok: boolean }>(`/api/sessions/${id}/cancel`, {
      method: "POST",
      body: JSON.stringify({}),
    }),
  /** «Send now» for a message another chat put in this chat's server queue:
   *  it goes before the turn that holds the chat today. */
  deliverQueuedMessage: (id: string, messageId: string) =>
    request<{ ok: boolean }>(
      `/api/sessions/${id}/queue/${encodeURIComponent(messageId)}/deliver`,
      { method: "POST", body: JSON.stringify({}) },
    ),
  /** Server-side truth about a live turn; the DB status can lag behind it. */
  getLiveTurn: (id: string) =>
    request<{ running: boolean; waiting: boolean }>(`/api/sessions/${id}/turn`),
  answerPermission: (
    id: string,
    requestId: string,
    optionId: "allow-once" | "allow-always" | "reject-once" | string,
  ) =>
    request<{ ok: boolean }>(`/api/sessions/${id}/permissions/${encodeURIComponent(requestId)}`, {
      method: "POST",
      body: JSON.stringify({ optionId, requestId }),
    }),
  answerQuestion: (id: string, requestId: string, result: Record<string, unknown>) =>
    request<{ ok: boolean }>(`/api/sessions/${id}/answers/${encodeURIComponent(requestId)}`, {
      method: "POST",
      body: JSON.stringify({ result, requestId }),
    }),
  listDiagnostics: () =>
    request<{ dir: string; defaultDir: string; items: DiagnosticsDumpMeta[] }>("/api/diagnostics"),
  getDiagnosticsDefaultDir: () => request<{ path: string }>("/api/diagnostics/default-dir"),
  getExportDefaultDir: () => request<{ path: string }>("/api/export/default-dir"),
  createDiagnosticsDump: (body?: {
    reason?: string;
    note?: string;
    client?: Record<string, unknown>;
  }) =>
    request<{ ok: boolean; dump: DiagnosticsDumpMeta }>("/api/diagnostics/dump", {
      method: "POST",
      body: JSON.stringify(body ?? {}),
    }),
  openPath: (path: string) =>
    request<{ ok: boolean; opened: string; kind: "file" | "directory" | null }>(
      "/api/fs/open",
      {
        method: "POST",
        body: JSON.stringify({ path }),
      },
    ),
  createFolder: (path: string) =>
    request<{ ok: boolean; path: string }>("/api/fs/mkdir", {
      method: "POST",
      body: JSON.stringify({ path }),
    }),
  getDiagnosticsDump: (id: string) =>
    request<DiagnosticsDumpDto>(`/api/diagnostics/${encodeURIComponent(id)}`),
  /**
   * One dump as a file, byte for byte what the folder holds: the alternative to
   * the clipboard when a whole 5 MB dump has to travel to support.
   */
  downloadDiagnosticsDump: async (id: string) => {
    const res = await fetch(`/api/diagnostics/${encodeURIComponent(id)}/download`, {
      credentials: "include",
    });
    if (!res.ok) {
      const text = await res.text();
      let message = text || res.statusText;
      try {
        const json = JSON.parse(text) as { error?: string };
        if (json.error) message = json.error;
      } catch {
        // keep raw text
      }
      throw new Error(message);
    }
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/);
    const fileName = match ? decodeURIComponent(match[1]) : `acpio-dump-${id}.json`;
    const url = URL.createObjectURL(await res.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
  deleteDiagnosticsDump: (id: string) =>
    request<{ ok: boolean }>(`/api/diagnostics/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
  /**
   * The built-in agent's wire log: off / one line per request / full bodies.
   * The agent re-reads the switch every few seconds, so this needs no restart.
   */
  wireLog: () => request<WireLogStatusDto>("/api/wire-log"),
  setWireLogMode: (mode: WireLogMode) =>
    request<WireLogStatusDto>("/api/wire-log", {
      method: "POST",
      body: JSON.stringify({ mode }),
    }),
  /** Collect the log folder as a zip — the file Support asks a user for. */
  downloadWireLog: async () => {
    const res = await fetch("/api/wire-log/archive", { credentials: "include" });
    if (!res.ok) {
      const text = await res.text();
      let message = text || res.statusText;
      try {
        const json = JSON.parse(text) as { error?: string };
        if (json.error) message = json.error;
      } catch {
        // keep raw text
      }
      throw new Error(message);
    }
    const disposition = res.headers.get("Content-Disposition") ?? "";
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/);
    const fileName = match ? decodeURIComponent(match[1]) : "acpio-wire-log.zip";
    const url = URL.createObjectURL(await res.blob());
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },
};
