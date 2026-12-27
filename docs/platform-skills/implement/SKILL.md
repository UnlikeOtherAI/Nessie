---
name: implement
description: Implement an agreed ticket or spec end-to-end using dedicated worktrees, targeted TDD, real verification, and clean PRs via Nessie Computers or T3 Code sessions. Use when executing coding work.
---

# Implement cleanly and verify end-to-end

Execute the agreed scope without drift, silent shortcuts, or unverified claims.

## 1. Check context and choose the right execution path

- Project `development.md` and active project corrections auto-load into `ticket.work` runs and `dev_thread_start` (preserving the strict project-only ticket writer audience fence); Team + Project `development.md` and corrections auto-load into interactive channel engineering runs and `coding_session_start`. Read the ticket (`ticket_read`) and any linked spec before starting.
- **Interactive planning turn (not `ticket.work`):** Call `dev_t3_readiness` if you need live T3 environment/provider/quota preflight before launching work.
- **`ticket.work` run:** Never call `dev_t3_readiness` (it returns `ticket_run_unsupported`). Use the ticket's admitted T3 tools (`dev_machines`, `dev_thread_start`, `dev_thread_send`, `dev_thread_configure`, `dev_thread_move`, `dev_thread_review`, `dev_thread_publish`) or paired computer sessions (`coding_session_start`, `coding_session_wait`, `coding_session_review`) following **Dev → Model Preferences** and `development.md`.
- **One T3 session per ticket.** Start it once and drive every later step inside it with `dev_thread_send`: fixes, tests and the review, which it launches as its own subagent. When a different provider, model or computer is needed, inspect `dev_machines` and switch in place with `dev_thread_configure` or move to another granted computer with `dev_thread_move` (or ask the session to run `t3_thread_configure` / `t3_thread_handoff`; Nessie follows both on the same `sessionId`). Read it afterwards to check the step happened. When its branch is pushed, call `dev_thread_publish` with the full head SHA: it opens the pull request, or links the one the session opened. The answer has the pull request's state on the host; call it again to check, and ask the session for comments and results, instead of opening the repository in a person's browser. The session's first message has the line that pull request needs in its description. Start another session only to replace one that was stopped. The `t3-mcp` skill has the full way of working.
- If a required tool or machine grant is missing, stop and report the exact blocker — never fabricate progress.

## 2. Build in small, verified slices

- Follow `references/tdd.md` for business logic, state machines, and bugfixes (skip heavy TDD ceremony for trivial copy/CSS tweaks).
- Never copy throwaway prototype hacks verbatim into production PRs — reimplement cleanly against repo conventions.
- **When the ticket sets a measurable target**, measure before you start and after each change, with the ticket's own command. Keep going until you reach it or run out of changes worth making. Never move the target, change how it is measured or cut something the ticket protects to get there. Falling short is a valid result: report the number you reached and what you ruled out.
- Keep diffs focused on the ticket scope; fix root causes instead of adding speculative fallbacks or workaround comments.
- **Never print the environment** (`env`, `export`, `printenv`, `set`) or a credential file: the output stays in the session's record. Say so in every subagent's brief, testers included. If it happens, name the keys, never the values, and ask the person to rotate them.

## 3. Verify and prepare the PR

- Follow `references/pr.md` for verification, stacked two-way-door PRs, and anti-slop PR hygiene.
- Verify UI changes against the critical user flows in `development.md` (desktop + mobile) and backend changes against real tests/lints before opening or marking a PR ready.
- Run `code-review` (using **Dev → Model Preferences** `Review` seats when present in context, alongside `development.md`) before handoff.

## 4. Come back with a decision, not a progress report

Keep working through checks, review findings and fixes without asking the person to say "continue". Come back when one of these is true, and lead with it:

- **Ready:** the PR is verified and reviewed. Say what was proved, the risk of merging and what a person must still approve.
- **Not needed:** the problem no longer exists or the change is not worth making. Show the evidence and recommend closing it. Close a ticket or PR yourself only when you were told you may.
- **Blocked:** only a person can move it on. Ask one clear question, with the options and the one you recommend.

Approvals, spending, secrets, scope changes and irreversible steps always go to the person straight away. "Ready" never means permission to merge.
