/**
 * The whole task flow as a person lives it — in the chat. The board gives the
 * card; the orchestrator's chat names the report and asks the questions; the
 * person reads the report, leaves a remark and answers right there. The card
 * pane is never opened: it is for looking closer, not for the road.
 *
 * The person's steps are clicks in the browser. The orchestrator's steps —
 * entering the first stage, crossing an auto edge, writing the stage's report,
 * answering in the remark journal and its own words in the chat — are the
 * suite's fake agent and the same HTTP routes its tools use: no model runs, and
 * those two moves take the human route (the journal names `human` for them).
 */
import fs from "node:fs";
import path from "node:path";
import type { APIRequestContext } from "playwright/test";
import { expect, openApp, test } from "../support/app";
import { E2E_DATA_DIR } from "../support/seed.mjs";

const TASK = "e2e flow: кнопка подтверждения изменений";
const REPORT = "# План\n\nПроверка только тестами.\n";
const APPROVE = "Апрув, в разработку";
const REWORK = "Отправить на доработку";
const REMARK = "Уточни, что делать, если маркер уже стоит";

type TaskDetail = {
  task: { id: string; nodeId: string | null; state: string; leadSessionId: string | null };
  chats: Array<{ id: string; title: string }>;
  events: Array<{ kind: string; fromNode: string | null; toNode: string | null; by: string }>;
  env: { id: string; path: string; state: string } | null;
  ports: string[];
};

async function taskDetail(request: APIRequestContext, taskId: string): Promise<TaskDetail> {
  const res = await request.get(`/api/tasks/${taskId}`);
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as TaskDetail;
}

/** The task a card of this board carries, found by the text the card was born with. */
async function cardTaskId(
  request: APIRequestContext,
  boardId: string,
  title: string,
): Promise<string> {
  let found = "";
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/sessions?boardId=${boardId}`);
        const cards = (await res.json()) as Array<{ title: string; taskId?: string | null }>;
        found = cards.find((card) => card.title === title)?.taskId ?? "";
        return found;
      },
      { timeout: 20_000 },
    )
    .not.toBe("");
  return found;
}

/** Waits for the chat's turn to end: closing a task stops the chats it owns,
 *  and a chat still answering would get its turn cut with a note in the text. */
async function sessionSettled(request: APIRequestContext, chatId: string) {
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/sessions/${chatId}`);
        return ((await res.json()) as { status?: string }).status;
      },
      { timeout: 20_000 },
    )
    .toBe("idle");
}

/** The orchestrator's own words in the chat. Internal: no user bubble for it. */
async function orchestratorSays(request: APIRequestContext, chatId: string, text: string) {
  const res = await request.post(`/api/sessions/${chatId}/prompt`, {
    data: { text: `SAY:${text}`, internal: true },
  });
  expect(res.status(), await res.text()).toBe(200);
}

/** Waits until the chat itself carries the pending card: the page reads it in
 *  its first fetch, so the card is drawn the moment the chat opens. */
async function pendingQuestion(request: APIRequestContext, chatId: string, prompt: string) {
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/sessions/${chatId}`);
        const detail = (await res.json()) as {
          messages?: Array<{
            parts?: Array<{
              type?: string;
              payload?: {
                pending?: boolean;
                questions?: Array<{ prompt?: string }>;
              };
            }>;
          }>;
        };
        return (detail.messages ?? []).some((message) =>
          (message.parts ?? []).some(
            (part) =>
              part.type === "question" &&
              part.payload?.pending === true &&
              (part.payload.questions ?? []).some((q) => q.prompt === prompt),
          ),
        );
      },
      { timeout: 20_000 },
    )
    .toBe(true);
}

/** The approval card the orchestrator's `ask_human` draws, with its file. */
async function orchestratorAsks(
  request: APIRequestContext,
  chatId: string,
  prompt: string,
  options: string[],
  review: string,
) {
  const res = await request.post(`/api/sessions/${chatId}/prompt`, {
    data: { text: `ELICIT-ASK:${prompt}|${options.join(";")}|${review}`, internal: true },
  });
  expect(res.status(), await res.text()).toBe(200);
}

test("the whole flow lives in the chat: start, report, one remark, rework, both gates, Done", async ({
  page,
  request,
}, testInfo) => {
  // A full task life, one picture per step the person takes: past the suite's
  // minute on a slow box.
  test.setTimeout(120_000);
  // One picture per step the person takes: the run's report is the walkthrough.
  const shot = async (name: string) => {
    const file = testInfo.outputPath(`${name}.png`);
    await page.screenshot({ path: file });
    await testInfo.attach(name, { path: file, contentType: "image/png" });
  };

  const cwd = fs.mkdtempSync(path.join(E2E_DATA_DIR, "ws-flow-"));
  expect((await request.post("/api/workspaces", { data: { cwd } })).status()).toBe(200);
  const created = await request.post("/api/boards", { data: { name: "e2e flow" } });
  expect(created.status(), await created.text()).toBe(200);
  const board = (await created.json()) as { id: string };
  const folders = await request.put(`/api/boards/${board.id}/folders`, {
    data: { cwds: [cwd] },
  });
  expect(folders.status(), await folders.text()).toBe(200);

  await openApp(page, { path: `/board/${board.id}` });

  // 1. The card is born on the board — Todo, nobody has touched it yet.
  await page.getByRole("button", { name: "New task", exact: true }).first().click();
  await page.getByPlaceholder("Describe the task…").fill(TASK);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await expect(page.getByText(TASK, { exact: true }).first()).toBeVisible();
  const taskId = await cardTaskId(request, board.id, TASK);
  await shot("01-board-card-todo");

  // 2. «Start work»: the card leaves Todo for In Progress and the orchestrator
  //    gets its first turn — the first turn rents the task its environment.
  await page.getByRole("button", { name: "Start work", exact: true }).click();
  await expect(page.getByRole("button", { name: "Start work", exact: true })).toHaveCount(0);
  await shot("02-board-in-progress");

  await expect
    .poll(async () => (await taskDetail(request, taskId)).env?.id ?? null, { timeout: 20_000 })
    .not.toBeNull();
  const env = (await taskDetail(request, taskId)).env!;
  expect(fs.existsSync(env.path)).toBe(true);
  expect((await taskDetail(request, taskId)).ports.length).toBeGreaterThan(0);

  const leadId = (await taskDetail(request, taskId)).task.leadSessionId!;
  expect(leadId).toBeTruthy();
  const context = path.join(E2E_DATA_DIR, "task-context", taskId);

  // 3. The orchestrator enters the first stage and writes its report.
  const entered = await request.post(`/api/tasks/${taskId}/stage`, {
    data: { to: "analytics" },
  });
  expect(entered.status(), await entered.text()).toBe(200);
  fs.mkdirSync(path.join(context, "reports"), { recursive: true });
  fs.writeFileSync(path.join(context, "reports", "analysis.md"), REPORT, "utf8");

  // 4. It names the report and asks the person in the chat.
  await orchestratorSays(
    request,
    leadId,
    "Отчёт стадии «Аналитика и план» готов: `reports/analysis.md`. Глянь и ответь.",
  );
  await orchestratorAsks(
    request,
    leadId,
    "Апрув перехода к разработке?",
    [APPROVE, REWORK],
    "reports/analysis.md",
  );

  await pendingQuestion(request, leadId, "Апрув перехода к разработке?");

  // 5. The person opens the chat from the card — everything happens here.
  await page.getByRole("button", { name: /Orchestrator/ }).first().click();
  const card = page.locator("[data-question-prompt]").last();
  await expect(card).toBeVisible();
  await expect(card).toContainText("Апрув перехода к разработке?");
  const openFile = card.getByRole("button", { name: "Open file · analysis.md" });
  await expect(openFile).toBeVisible();
  await expect(card.getByRole("radio", { name: APPROVE })).toBeVisible();
  await expect(card.getByRole("radio", { name: REWORK })).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await shot("03-chat-question");

  // 6. The start rented an environment: the card pane names what the task
  //    holds — its folder and the ports taken off the workspace pool.
  await page.getByRole("button", { name: "Task card: stage, env, chats" }).click();
  const pane = page.getByRole("dialog", { name: "Task card: stage, env, chats" });
  await expect(pane).toBeVisible();
  await expect(pane.getByText(path.basename(env.path)).first()).toBeVisible();
  await pane.getByText("rented by this task").scrollIntoViewIfNeeded();
  await shot("04-env-rented");
  await pane.getByRole("button", { name: "Close", exact: true }).first().click();
  await expect(pane).toHaveCount(0);

  // 7. The report opens right from the card, already in remarks mode; one
  //    remark lands in its text and the card is answered from the file itself.
  await openFile.click();
  const viewer = page.getByRole("dialog", { name: "File viewer" });
  await expect(viewer).toBeVisible();
  // The reader came for the report: the card pane stays shut behind it.
  await expect(pane).toHaveCount(0);
  // The file came from the card, so the reader is in the remarks mode at once.
  await expect(viewer.getByRole("button", { name: /Remarks/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await viewer.locator("p", { hasText: "Проверка только тестами." }).click();
  const composer = page.locator("[data-note-composer]");
  await composer.locator("textarea").fill(REMARK);
  await composer.getByRole("button", { name: "Add" }).click();
  // The remark hangs under the paragraph it quotes, not in a list at the end.
  await expect(viewer.locator("p [data-feedback-thread]")).toHaveCount(1);
  await shot("05-remark-in-place");
  // The card's own answer sits in the viewer bottom-right: one click sends the
  // report back, no need to close it and answer in the chat.
  await viewer.getByRole("button", { name: REWORK }).click();
  await expect(viewer).toHaveCount(0);
  await expect(pane).toHaveCount(0);
  const answered = page.locator('[aria-label="Agent question"]').last();
  await expect(answered).toContainText("Your answer");
  await expect(answered).toContainText(REWORK);
  // The orchestrator reads the answer back in the same chat.
  await expect(page.getByText(`Принял: ${REWORK}`)).toBeVisible();
  await answered.scrollIntoViewIfNeeded();
  await shot("06-rework-answer");

  // 8. The orchestrator answers the remark in the journal and asks again.
  const journal = path.join(context, "reports", "analysis.feedback.md");
  await expect
    .poll(() => (fs.existsSync(journal) ? fs.readFileSync(journal, "utf8") : ""))
    .toContain(REMARK);
  fs.writeFileSync(
    journal,
    fs
      .readFileSync(journal, "utf8")
      .replace(
        `${REMARK}\n`,
        `${REMARK}\n  - агент · круг 1: Дописал правило для уже стоящего маркера.\n`,
      ),
    "utf8",
  );
  await orchestratorSays(request, leadId, "Поправил отчёт по замечанию — посмотри ещё раз.");
  await orchestratorAsks(
    request,
    leadId,
    "Апрув перехода к разработке?",
    [APPROVE, REWORK],
    "reports/analysis.md",
  );

  // 9. The person re-reads the remark with the answer and approves the gate —
  //    from the file itself, the card's own option bottom-right.
  const second = page.locator("[data-question-prompt]").last();
  await expect(second).toContainText("Апрув перехода к разработке?");
  await second.getByRole("button", { name: "Open file · analysis.md" }).click();
  const again = page.getByRole("dialog", { name: "File viewer" });
  await expect(again.getByRole("button", { name: /Remarks/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(again.locator("[data-feedback-thread]")).toContainText("Дописал правило");
  await shot("07-remark-answered");
  await again.getByRole("button", { name: APPROVE }).click();
  await expect(again).toHaveCount(0);
  const approved = page.locator('[aria-label="Agent question"]').last();
  await expect(approved).toContainText("Your answer");
  await expect(approved).toContainText(APPROVE);
  await expect(page.getByText(`Принял: ${APPROVE}`)).toBeVisible();
  await approved.scrollIntoViewIfNeeded();
  await shot("08-gate-approved");

  // 10. Development and acceptance are the orchestrator's road; the last gate
  //     is the person's again — asked, as always, in the chat.
  expect(
    (await request.post(`/api/tasks/${taskId}/stage`, { data: { to: "development" } })).status(),
  ).toBe(200);
  expect(
    (await request.post(`/api/tasks/${taskId}/stage`, { data: { to: "acceptance" } })).status(),
  ).toBe(200);
  fs.writeFileSync(
    path.join(context, "reports", "review.md"),
    "# Приёмка\n\nКнопка неактивна при стоящем маркере.\n",
    "utf8",
  );
  await orchestratorSays(request, leadId, "Приёмка пройдена: `reports/review.md`.");
  await orchestratorAsks(
    request,
    leadId,
    "Принять задачу и закрыть?",
    ["Апрув, готово", REWORK],
    "reports/review.md",
  );

  const last = page.locator("[data-question-prompt]").last();
  await expect(last).toContainText("Принять задачу и закрыть?");
  await last.scrollIntoViewIfNeeded();
  await shot("09-acceptance-question");
  await last.getByRole("radio", { name: "Апрув, готово" }).click();
  await last.getByRole("button", { name: "Send" }).click();
  const accepted = page.locator('[aria-label="Agent question"]').last();
  await expect(accepted).toContainText("Your answer");
  await accepted.scrollIntoViewIfNeeded();
  await shot("10-acceptance-approved");
  await sessionSettled(request, leadId);
  expect((await request.post(`/api/tasks/${taskId}/stage`, { data: { to: "done" } })).status()).toBe(200);
  await expect.poll(async () => (await taskDetail(request, taskId)).task.state).toBe("closed");
  const closed = page.locator('[aria-label="Agent question"]').last();
  await expect(closed).toContainText("Your answer");
  await closed.scrollIntoViewIfNeeded();
  await shot("11-chat-done");

  // The board tells the same story: the card it started is Done and closed.
  await openApp(page, { path: `/board/${board.id}` });
  const doneCard = page.getByText(TASK, { exact: true }).first();
  await expect(doneCard).toBeVisible();
  await doneCard.scrollIntoViewIfNeeded();
  await shot("12-board-done");

  // 11. Done gave the environment back: the task holds none, its ports are
  //     free, and the workspace dialog lists the folder in the pool again.
  const detail = await taskDetail(request, taskId);
  expect(detail.env).toBeNull();
  expect(detail.ports).toEqual([]);
  const poolRes = await request.get(`/api/workspaces/envs?cwd=${encodeURIComponent(cwd)}`);
  expect(poolRes.status(), await poolRes.text()).toBe(200);
  const pool = ((await poolRes.json()) as {
    envs: Array<{ id: string; taskId: string | null; state: string; ports: string[] }>;
  }).envs;
  const returned = pool.find((item) => item.id === env.id);
  expect(returned?.taskId).toBeNull();
  expect(returned?.ports).toEqual([]);
  await page.locator('button[class*="railItem"][title]').first().click({ button: "right" });
  await page.getByRole("menuitem", { name: "Workspace" }).click();
  await page.getByRole("tab", { name: "Environments" }).click();
  const poolRow = page.locator(`[data-env-id="${env.id}"]`);
  await expect(poolRow).toContainText("free");
  await shot("13-env-pool");
  await page.keyboard.press("Escape");

  // 12. The journal kept the whole road: both gates approved, the last move made.
  expect(detail.events.filter((event) => event.kind === "approve")).toHaveLength(2);
  expect(detail.events.some((event) => event.kind === "move" && event.toNode === "done")).toBe(true);
  expect(detail.chats.length).toBeGreaterThanOrEqual(4);
});
