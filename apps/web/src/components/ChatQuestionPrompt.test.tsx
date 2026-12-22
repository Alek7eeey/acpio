// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "../lib/i18n";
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
});
