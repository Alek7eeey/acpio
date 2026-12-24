// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../lib/i18n";
import { useAppStore } from "../lib/store";
import { ChatQuestionPrompt, type QuestionPromptPayload } from "./ChatQuestionPrompt";
import styles from "./ChatInlinePrompt.module.css";

function renderPrompt(payload: QuestionPromptPayload) {
  return render(
    <I18nProvider>
      <ChatQuestionPrompt payload={payload} onAnswer={() => {}} />
    </I18nProvider>,
  );
}

const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;

beforeEach(() => {
  // jsdom has no scrollIntoView; the prompt keeps the active option in view.
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
  useAppStore.setState({ activeSession: null, taskPaneId: null, reportView: null });
  cleanup();
});

describe("ChatQuestionPrompt", () => {
  it("renders the per-option description inside the option control", () => {
    renderPrompt({
      title: "Publish the review?",
      questions: [
        {
          id: "q0",
          prompt: "Publish the review?",
          options: [
            {
              id: "comment",
              label: "Comment in PR",
              description: "Posts a comment in the PR thread.",
            },
            { id: "skip", label: "Do not publish", description: "Keeps the review in chat only." },
          ],
        },
      ],
    });

    const comment = screen.getByRole("radio", { name: /Comment in PR/ });
    expect(comment.textContent).toContain("Posts a comment in the PR thread.");
    const skip = screen.getByRole("radio", { name: /Do not publish/ });
    expect(skip.textContent).toContain("Keeps the review in chat only.");
  });

  it("answers once when Enter sends the words typed into the Other field", () => {
    const onAnswer = vi.fn();
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          payload={{
            title: "Which way?",
            questions: [
              {
                id: "mode",
                prompt: "Which way?",
                options: [{ id: "git", label: "Update the checkout itself" }],
                freeTextField: "mode__other",
                freeTextLabel: "Other",
              },
            ],
          }}
          onAnswer={onAnswer}
        />
      </I18nProvider>,
    );

    const other = screen.getByPlaceholderText("Other");
    fireEvent.change(other, { target: { value: "explain the cause first" } });
    fireEvent.keyDown(other, { key: "Enter" });

    // The field's own Enter answers the question; the card's keyboard handler
    // must not answer it a second time (that repeat found no request and put
    // "Question request not found" in the banner while the agent worked on).
    expect(onAnswer).toHaveBeenCalledTimes(1);
  });

  it("moves the focused ring off the clicked option when the Other field takes the answer", () => {
    renderPrompt({
      title: "Which way?",
      questions: [
        {
          id: "mode",
          prompt: "Which way?",
          options: [{ id: "git", label: "Update the checkout itself" }],
          freeTextField: "mode__other",
          freeTextLabel: "Other",
        },
      ],
    });

    const git = screen.getByRole("radio", { name: "Update the checkout itself" });
    fireEvent.click(git);
    // The click put both the pick and the keyboard ring on that option.
    expect(git.className).toContain(styles.optActive);
    expect(git.className).toContain(styles.optFocused);

    const other = screen.getByPlaceholderText("Other");
    fireEvent.focus(other);
    fireEvent.change(other, { target: { value: "explain the cause first" } });

    // One highlighted border, on the field being typed into — not a second one
    // on the option the click had left ringed.
    expect(git.className).not.toContain(styles.optFocused);
    expect(git.className).not.toContain(styles.optActive);
  });

  it("renders plain options without a description line", () => {
    renderPrompt({
      title: "Pick a review",
      questions: [
        {
          id: "q0",
          prompt: "Pick a review",
          options: [
            { id: "bugbot", label: "Bugbot" },
            { id: "security", label: "Security" },
          ],
        },
      ],
    });

    const bugbot = screen.getByRole("radio", { name: "Bugbot" });
    expect(bugbot.textContent).toBe("Bugbot");
  });

  it("answers the moment an option is clicked when the question asks for a one-click choice", () => {
    const onAnswer = vi.fn();
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          payload={{
            title: "Перевести задачу на стадию «Разработка»?",
            acpio: { submitOnChoose: true },
            questions: [
              {
                id: "answer",
                prompt: "Перевести задачу на стадию «Разработка»?",
                options: [
                  { id: "approve", label: "Перевести на «Разработка»" },
                  { id: "keep", label: "Оставить как есть" },
                ],
              },
            ],
          }}
          onAnswer={onAnswer}
        />
      </I18nProvider>,
    );

    // No Send button between the click and the move.
    expect(screen.getAllByRole("button")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Перевести на «Разработка»" }));
    expect(onAnswer).toHaveBeenCalledTimes(1);
    expect(onAnswer.mock.calls[0]![0]).toEqual({
      outcome: {
        outcome: "answered",
        answers: [{ questionId: "answer", selectedOptionIds: ["approve"] }],
      },
    });
  });

  it("opens the reviewed file in the task's viewer without answering the question", () => {
    useAppStore.setState({
      activeSession: { id: "s1", cwd: "/w", taskId: "t1", messages: [] } as never,
    });
    const onAnswer = vi.fn();
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          sessionId="s1"
          payload={{
            title: "Апрув?",
            acpio: { review: "reports/analysis.md" },
            questions: [
              {
                id: "answer",
                prompt: "Аналитика готова. Апрув перехода к разработке?",
                options: [{ id: "1", label: "Апрув, в разработку" }],
              },
            ],
          }}
          onAnswer={onAnswer}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /analysis\.md/ }));

    expect(useAppStore.getState().reportView).toEqual({
      taskId: "t1",
      path: "reports/analysis.md",
      answer: null,
    });
    // Looking at the file is not an answer: the card still waits for one.
    expect(onAnswer).not.toHaveBeenCalled();
  });

  it("hands the viewer the card's own question, so the file itself can answer it", () => {
    // A pending question opens its file with the question attached: remarks are
    // on and the card's options sit in the viewer, one click answers both.
    useAppStore.setState({
      activeSession: { id: "s1", cwd: "/w", taskId: "t1", messages: [] } as never,
    });
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          sessionId="s1"
          payload={{
            title: "Апрув?",
            requestId: "req-1",
            pending: true,
            acpio: { review: "reports/analysis.md" },
            questions: [
              {
                id: "answer",
                prompt: "Апрув перехода к разработке?",
                options: [
                  { id: "approve", label: "Апрув, в разработку" },
                  { id: "keep", label: "Отправить на доработку" },
                ],
              },
            ],
          }}
          onAnswer={() => {}}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /analysis\.md/ }));

    expect(useAppStore.getState().reportView?.answer).toEqual({
      sessionId: "s1",
      requestId: "req-1",
      questionId: "answer",
      options: [
        { id: "approve", label: "Апрув, в разработку" },
        { id: "keep", label: "Отправить на доработку" },
      ],
    });
  });

  it("opens the file in the task the question names, not the chat's single task", () => {
    // An orchestrator leading several tasks has no one task of its own: the
    // review request carries the task whose context holds the file.
    useAppStore.setState({
      activeSession: { id: "s1", cwd: "/w", messages: [] } as never,
    });
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          sessionId="s1"
          payload={{
            title: "Апрув?",
            acpio: { review: "reports/analysis.md", taskId: "t9" },
            questions: [{ id: "answer", prompt: "Апрув?", options: [{ id: "1", label: "Да" }] }],
          }}
          onAnswer={() => {}}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /analysis\.md/ }));

    expect(useAppStore.getState().reportView).toEqual({
      taskId: "t9",
      path: "reports/analysis.md",
      answer: null,
    });
    // The file opens over the chat: the card pane is not what the button asked for.
    expect(useAppStore.getState().taskPaneId).toBeNull();
  });

  it("opens the file in the task an orchestrator leads, not in its own card", () => {
    // The chat is a card of its own (`taskId`) and leads one task: the report
    // lies in the led task's context, so that is where the button opens it.
    useAppStore.setState({
      activeSession: {
        id: "s1",
        cwd: "/w",
        taskId: "t0",
        orchestrator: true,
        tasks: [{ id: "t0", title: "моя карточка" }, { id: "t1", title: "ведомая" }],
        messages: [],
      } as never,
    });
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          sessionId="s1"
          payload={{
            title: "Апрув?",
            acpio: { review: "reports/analysis.md" },
            questions: [{ id: "answer", prompt: "Апрув?", options: [{ id: "1", label: "Да" }] }],
          }}
          onAnswer={() => {}}
        />
      </I18nProvider>,
    );

    expect(screen.queryByRole("button", { name: /\.md/ })).toBeNull();
  });

  it("opens the file in the single task an orchestrator leads", () => {
    useAppStore.setState({
      activeSession: {
        id: "s1",
        cwd: "/w",
        taskId: "t0",
        orchestrator: true,
        tasks: [{ id: "t7", title: "ведомая" }],
        messages: [],
      } as never,
    });
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          sessionId="s1"
          payload={{
            title: "Апрув?",
            acpio: { review: "reports/analysis.md" },
            questions: [{ id: "answer", prompt: "Апрув?", options: [{ id: "1", label: "Да" }] }],
          }}
          onAnswer={() => {}}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: /analysis\.md/ }));

    expect(useAppStore.getState().reportView).toEqual({
      taskId: "t7",
      path: "reports/analysis.md",
      answer: null,
    });
  });

  it("offers no file button when the question asks for no review", () => {
    useAppStore.setState({
      activeSession: { id: "s1", cwd: "/w", taskId: "t1", messages: [] } as never,
    });
    render(
      <I18nProvider>
        <ChatQuestionPrompt
          sessionId="s1"
          payload={{
            title: "Апрув?",
            questions: [
              {
                id: "answer",
                prompt: "Написал reports/analysis.md — апрув?",
                options: [{ id: "1", label: "Да" }],
              },
            ],
          }}
          onAnswer={() => {}}
        />
      </I18nProvider>,
    );

    // A path mentioned in the words is not a review request: only the tool's
    // own `review` makes a button.
    expect(screen.queryByRole("button", { name: /\.md/ })).toBeNull();
  });
});
