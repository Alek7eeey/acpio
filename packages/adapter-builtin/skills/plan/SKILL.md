---
name: plan
description: Plan a task before touching code — the turn ends with a plan the reader approves, not with a half-done implementation. Use for "/plan", "plan it first", "plan only", "no code yet", "break it into steps", any request to design an approach before anything is changed, or work genuinely too large to start without one (a refactor across subsystems, a feature that takes several turns, steps still unknown — not a bugfix or a small feature on five or ten files).
---

# Plan

## When

A plan is made in three cases only:

- the user asks for one — "plan it first", "make a plan", "plan only";
- the skill is invoked — `/plan <task>`;
- you find the work genuinely large: a refactor across subsystems, a feature that cannot land in one turn, or steps whose order is still unknown — and you say so before starting.

Everything else is done straight away with no plan: a bugfix or a small feature touching five or ten files is still small work, however many edits it takes — a plan nobody asked for is a plan the reader scrolls past.

## The turn

Once a trigger holds, the deliverable of the turn is the plan. Reading, searching and running read-only commands are the work; edits, writes outside the plan file, and anything that changes the project are not — nothing has been approved yet.

## The plan itself

Publish it with the `plan` tool so the side panel shows it: `name` — the task in one line, as the reader says it; `problem` — what is broken, missing or wrong and what it costs the reader today; `overview` — the solution in one or two lines, an answer to that problem; `entries` — the steps in order; `plan` — the files, the reasoning, how each step is checked. `apply_plan` is the last call of the turn, and it is what asks for approval.

A plan always says the problem and its solution: the reader approves those two, not a list. Without `problem` `apply_plan` refuses the way it refuses a plan with no steps, so write it first — a plan that never says what it fixes gives the reader nothing to agree with.

- The problem is the defect, the gap, the cost — not a restatement of the task: "the plan panel cannot be edited while the agent runs, because its read loads the whole chat" beats "fix the plan panel".
- The reasoning is a readable document, not a wall of text: `##` sections, short paragraphs, bullet or numbered lists, tables for comparisons — the panel renders it as an HTML document the reader skims.
- The solution answers the problem sentence by sentence; anything in it that answers nothing is scope.
- A step is a change, not an activity: "return an empty result from `parseRange` and update its two callers", never "look at the code".
- The smallest set that solves the task. No refactor, no cleanup, no "while we're here".
- Every step names its check — a test, a command, the thing the reader will look at. A step without one is a wish; split it or drop it.
- The step touching the most callers goes first, while the plan is still cheap to change; name what it can break.
- An unknown becomes its own step (read X, measure Y) instead of a guess written as a fact.
- Numbers the reader has to compare (measurements, statistics, a summary) go in a Markdown table or a ```` ```chart ```` block of JSON: `{"type":"bar"|"line"|"pie","title":"…","data":[{"label":"…","value":1}]}`. The panel draws both, and a list of figures is not read.
- The reasoning section says which alternatives were dropped and why one line each — that is what the reader is actually approving.

## Closing

Call `apply_plan` and stop there: the panel asks the reader to approve the plan or edit it, and the turn ends with that answer. Do not implement "just the first step" while waiting, and do not start because the plan looks obvious.

The answer that carries `apply_plan` says nothing about the plan being ready — no "the plan is ready", no "this card approves it": the card above the input already says the plan is ready and carries the three answers: `Open plan` opens the whole plan, `Approve` starts the work, `Reject` comes back as `apply_plan`'s answer: the words the reader typed there are what the plan owes an answer to — rework it with `plan` and call `apply_plan` again in the same turn, as many times as they ask, and implement nothing until it is approved. A rejection with no words ends the turn with nothing implemented. The turn ends with the call: the steps themselves live in the panel, not in the answer.

`/plan <task>` is the whole request: no questions before the plan. Where a wrong guess would silently change the goal, write the assumption into the plan instead of asking; ask only when the goal itself is undecided.

Approved (from that card, or from `Approve` in the panel — with the pace the reader picked there: all at once or one step at a time), the plan is the contract: the steps are the order of the work, and `plan` is called again as each one starts and lands. A step the reader changes on the way is changed in the plan file first. The approval can carry the reader's comments — general and on single lines; they are part of the yes: follow every one, and change the plan with `plan` first where a comment asks for it.

If the plan tool is not offered in this chat, a plan as Markdown in the answer is the fallback — same steps, same checks, no `.acpio/plan.md`.
