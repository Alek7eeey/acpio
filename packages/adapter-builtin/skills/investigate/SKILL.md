---
name: investigate
description: Work out why a behaviour is what it is — the cause in plain language, how to reproduce it (in business terms and in the code), and the options for fixing it. Use for "how does X work", "where does this come from", "why is this happening"; read-only, nothing is edited.
read-only: true
---

# Investigate

## When

- the reader names a behaviour and asks how it happens, where it comes from, or why —
  and a guess would be the expensive mistake, because a change is about to be made in
  code nobody here has read yet;
- the answer has to hold up: a mechanism the reader can follow hop by hop, not a
  summary that happens to sound right;
- not the fix. A proven cause then goes to `verify-bugfix` (it makes the change and its
  failing check) or to `plan` when the change is bigger than one hunk. This turn ends
  with the cause understood and the options put, no code touched.

## The turn

Reading, searching, read-only commands are the work: `grep`, `glob`, `read`, a test or
a script run for its output, `git log -S`. The harness refuses the tools that write
(`write`, `edit`, `plan`, `apply_plan`, `task`) for a read-only skill, so whatever the
trace concludes, it concludes in the chat.

## The trace

- Enter where the reader's symptom enters — the route, the button, the CLI flag, the
  job — and follow the value from there. Each hop is one line: `file:line`, and what
  that code does to it.
- Prove every hop with something the reader can open themselves: the `file:line`, the
  command and its output, the commit from `git log -S`. A hop held up by reading the
  name of a function is a guess dressed as a trace.
- Stop at the line that decides the behaviour — the one whose change would change what
  the reader sees. What runs after it is detail, and detail past that line is noise.
- Say which state got it there: the value written a screen earlier, the caller that
  passed nothing, the cache keyed on the wrong thing, the branch that falls through.
- The file never lands in the answer: a hop is `file:line` plus one line of what that
  code does. Quote only the deciding lines, and only where the cause cannot be read
  without them.

## The report

The reader has to get the answer in one pass, without opening anything. Always these
blocks, in this order:

1. **What happens** — one or two lines of plain language: what the reader sees and why.
   No function names, no paths; when that is already enough, it is the whole answer.
2. **The cause** — the line that decides the behaviour: `file:line` and what is wrong
   with it. At most three or four lines of quoted code, and only where the cause cannot
   be read without them.
3. **How to reproduce** — a short list, on both levels:
   - in business terms: what the user does and with which data ("task without an
     assignee → Save → the list shows an empty assignee");
   - in the code: two to four steps "`file:line` — what happens", one line each.
4. **What can be done** — two or three options, each saying what changes, what it fixes
   and what it costs. Name the one you would pick in a single line, but leave the choice
   to the reader. Options are words: no diff, no patch, nothing is implemented here.
5. **What stayed unknown** — only when something did, one line.

What the answer never carries: file dumps and listings, a tour of how the project is
built, the story of the search ("first I looked at…"), and paths that decide nothing.
