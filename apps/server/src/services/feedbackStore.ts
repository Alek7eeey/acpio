/**
 * Feedback journals on disk: one per Markdown file, living either beside a
 * task-context file (`reports/analysis.feedback.md`) or in the project's
 * ignored `.acpio/feedback/` tree. The Markdown file is the source of truth —
 * the UI and the agent both operate on it through their ordinary file access;
 * the server only parses it tolerantly and applies the person's actions.
 */
import fs from "node:fs";
import path from "node:path";
import type { FeedbackJournalDto } from "@acpio/shared";
import { contextDirFor, excludeAcpioFromGit, flowForTask, taskRow } from "./boardWorkspaces.js";
import {
  addFeedbackThread,
  deleteFeedbackThread,
  editFeedbackThread,
  emptyFeedbackJournal,
  incrementFeedbackRound,
  parseFeedbackJournal,
  reconcileFeedbackJournal,
  renderFeedbackJournal,
  reopenFeedbackThread,
  replyFeedbackThread,
  resolveFeedbackThread,
  type FeedbackJournalState,
  type JournalOutcome,
} from "./feedbackJournal.js";

export type FeedbackTarget = {
  dir: string;
  reportRel: string;
  reportAbs: string;
  journalRel: string;
  journalAbs: string;
  reportText: string;
  title?: string;
};

export type FeedbackFileOutcome =
  | { ok: true; target: FeedbackTarget }
  | { ok: false; error: string };

export type FeedbackAction =
  | { action: "add"; text: string; quote?: string; prefix?: string; suffix?: string; section?: string }
  | { action: "edit"; threadId: string; text: string }
  | { action: "delete"; threadId: string }
  | { action: "reply"; threadId: string; text: string }
  | { action: "resolve"; threadId: string }
  | { action: "reopen"; threadId: string; text?: string }
  | { action: "next_round" };

export type FeedbackOutcome =
  | { ok: true; journal: FeedbackJournalDto }
  | { ok: false; error: string };

function normalizeRel(raw: string): string | null {
  const clean = raw.trim().replace(/\\/g, "/").replace(/^\.\/+/, "").replace(/^\/+/, "");
  if (!clean || clean.includes("\0")) return null;
  const parts = clean.split("/");
  if (parts.some((part) => !part || part === "." || part === "..")) return null;
  const rel = parts.join("/");
  if (!/\.(md|markdown)$/i.test(rel)) return null;
  if (/\.feedback\.md$/i.test(rel)) return null;
  return rel;
}

function within(root: string, abs: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(abs));
  return Boolean(rel && !rel.startsWith("..") && !path.isAbsolute(rel));
}

function readReport(abs: string): string | null {
  try {
    if (!fs.statSync(abs).isFile()) return null;
    return fs.readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

function journalRelFor(reportRel: string): string {
  return reportRel.replace(/\.(md|markdown)$/i, ".feedback.md");
}

export async function taskFeedbackTarget(taskId: string, relInput?: string): Promise<FeedbackFileOutcome> {
  const task = await taskRow(taskId);
  if (!task) return { ok: false, error: `задачи ${taskId} нет` };
  if (task.state === "closed") return { ok: false, error: "задача закрыта" };
  const dir = contextDirFor(taskId);
  let reportRel: string;
  let title: string | undefined;
  if (relInput?.trim()) {
    const normalized = normalizeRel(relInput);
    if (!normalized) return { ok: false, error: "нужен путь к .md внутри контекста задачи" };
    if (normalized.startsWith("from/")) {
      return { ok: false, error: "файл из from/ принадлежит другой задаче" };
    }
    reportRel = normalized;
  } else {
    if (!task.nodeId) return { ok: false, error: "у задачи нет стадии" };
    const flow = await flowForTask(taskId);
    const node = flow?.body.nodes.find((n) => n.id === task.nodeId);
    if (!node) return { ok: false, error: "стадии нет во флоу задачи" };
    let report = "stage";
    for (const match of node.instructions.matchAll(/reports\/([A-Za-z0-9_.-]+)\.md/g)) {
      report = match[1]!;
    }
    reportRel = `reports/${report}.md`;
    title = node.title;
  }
  const reportAbs = path.resolve(dir, reportRel);
  if (!within(dir, reportAbs)) return { ok: false, error: "путь вне контекста задачи" };
  const reportText = readReport(reportAbs);
  if (reportText === null) return { ok: false, error: `файла ${reportRel} нет` };
  const journalRel = journalRelFor(reportRel);
  return {
    ok: true,
    target: {
      dir,
      reportRel,
      reportAbs,
      journalRel,
      journalAbs: path.resolve(dir, journalRel),
      reportText,
      ...(title ? { title } : {}),
    },
  };
}

export function projectFeedbackTarget(rootInput: string, relInput: string): FeedbackFileOutcome {
  const root = path.resolve(rootInput.trim());
  if (!rootInput.trim() || !fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    return { ok: false, error: "папка проекта не найдена" };
  }
  const reportRel = normalizeRel(relInput);
  if (!reportRel) return { ok: false, error: "нужен путь к .md внутри проекта" };
  const reportAbs = path.resolve(root, reportRel);
  if (!within(root, reportAbs)) return { ok: false, error: "путь вне проекта" };
  const reportText = readReport(reportAbs);
  if (reportText === null) return { ok: false, error: `файла ${reportRel} нет` };
  excludeAcpioFromGit(root);
  const journalRel = `.acpio/feedback/${journalRelFor(reportRel)}`;
  return {
    ok: true,
    target: {
      dir: root,
      reportRel,
      reportAbs,
      journalRel,
      journalAbs: path.resolve(root, journalRel),
      reportText,
    },
  };
}

function readJournalState(target: FeedbackTarget): FeedbackJournalState {
  let raw = "";
  try {
    raw = fs.readFileSync(target.journalAbs, "utf8");
  } catch {
    return emptyFeedbackJournal();
  }
  return parseFeedbackJournal(raw);
}

function toDto(target: FeedbackTarget, state: FeedbackJournalState): FeedbackJournalDto {
  const reconciled = reconcileFeedbackJournal(state, target.reportText);
  return {
    file: target.reportRel,
    journalPath: target.journalRel,
    round: reconciled.round,
    threads: reconciled.threads,
  };
}

function writeJournal(target: FeedbackTarget, journal: FeedbackJournalDto): void {
  if (!journal.threads.length) {
    fs.rmSync(target.journalAbs, { force: true });
    return;
  }
  fs.mkdirSync(path.dirname(target.journalAbs), { recursive: true });
  fs.writeFileSync(target.journalAbs, renderFeedbackJournal(journal), "utf8");
}

export function loadFeedback(target: FeedbackTarget): FeedbackJournalDto {
  return toDto(target, readJournalState(target));
}

function applyAction(
  state: FeedbackJournalState,
  reportText: string,
  action: FeedbackAction,
): { ok: true; journal: FeedbackJournalDto; state: FeedbackJournalState } | { ok: false; error: string } {
  let stateAfter = state;
  let outcome: JournalOutcome | null = null;
  switch (action.action) {
    case "add": {
      const added = addFeedbackThread(state, reportText, {
        text: action.text,
        quote: action.quote ?? "",
        prefix: action.prefix,
        suffix: action.suffix,
        section: action.section,
      });
      if (!added.ok) return added;
      stateAfter = added.journal;
      break;
    }
    case "edit":
      outcome = editFeedbackThread(state, action.threadId, action.text);
      break;
    case "delete":
      outcome = deleteFeedbackThread(state, action.threadId);
      break;
    case "reply":
      outcome = replyFeedbackThread(state, action.threadId, action.text);
      break;
    case "resolve":
      outcome = resolveFeedbackThread(state, action.threadId);
      break;
    case "reopen":
      outcome = reopenFeedbackThread(state, action.threadId, action.text);
      break;
    case "next_round":
      stateAfter = incrementFeedbackRound(state);
      break;
  }
  if (outcome) {
    if (!outcome.ok) return outcome;
    stateAfter = outcome.journal;
  }
  return {
    ok: true,
    state: stateAfter,
    journal: {
      file: "",
      journalPath: "",
      round: stateAfter.round,
      threads: stateAfter.threads,
    },
  };
}

function mutateTarget(target: FeedbackTarget, action: FeedbackAction): FeedbackOutcome {
  const state = reconcileFeedbackJournal(readJournalState(target), target.reportText);
  const applied = applyAction(state, target.reportText, action);
  if (!applied.ok) return applied;
  const journal = toDto(target, applied.state);
  writeJournal(target, journal);
  return { ok: true, journal };
}

export async function taskFeedbackLoad(
  taskId: string,
  relPath?: string,
): Promise<FeedbackOutcome> {
  const resolved = await taskFeedbackTarget(taskId, relPath);
  if (!resolved.ok) return resolved;
  return { ok: true, journal: loadFeedback(resolved.target) };
}

export async function taskFeedbackMutate(
  taskId: string,
  relPath: string | undefined,
  action: FeedbackAction,
): Promise<FeedbackOutcome> {
  const resolved = await taskFeedbackTarget(taskId, relPath);
  if (!resolved.ok) return resolved;
  return mutateTarget(resolved.target, action);
}

export function projectFeedbackLoad(root: string, relPath: string): FeedbackOutcome {
  const resolved = projectFeedbackTarget(root, relPath);
  if (!resolved.ok) return resolved;
  return { ok: true, journal: loadFeedback(resolved.target) };
}

export function projectFeedbackMutate(
  root: string,
  relPath: string,
  action: FeedbackAction,
): FeedbackOutcome {
  const resolved = projectFeedbackTarget(root, relPath);
  if (!resolved.ok) return resolved;
  return mutateTarget(resolved.target, action);
}
