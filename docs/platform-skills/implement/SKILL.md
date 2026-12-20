---
name: implement
description: Implement an agreed ticket or spec end-to-end using dedicated worktrees, targeted TDD, real verification, and clean PRs via Nessie Computers or T3 Code sessions. Use when executing coding work.
---

# Implement cleanly and verify end-to-end

Execute the agreed scope without drift, silent shortcuts, or unverified claims.

## 1. Check context and choose the right execution path

- Project `development.md` and active project corrections auto-load into `ticket.work` runs and `dev_thread_start` (preserving the strict project-only ticket writer audience fence); Team + Project `development.md` and corrections auto-load into interactive channel engineering runs and `coding_session_start`. Read the ticket (`ticket_read`) and any linked spec before starting.
- **Interactive planning turn (not `ticket.work`):** Call `dev_t3_readiness` if you need live T3 environment/provider/quota preflight before launching work.
- **`ticket.work` run:** Never call `dev_t3_readiness` (it returns `ticket_run_unsupported`). Use the ticket's admitted T3 tools (`dev_thread_start`, `dev_thread_send`, `dev_thread_review`, `dev_thread_publish`) or paired computer sessions (`coding_session_start`, `coding_session_wait`, `coding_session_review`) following **Dev → Model Preferences** and `development.md`.
- If a required tool or machine grant is missing, stop and report the exact blocker — never fabricate progress.

## 2. Build in small, verified slices

- Follow `references/tdd.md` for business logic, state machines, and bugfixes (skip heavy TDD ceremony for trivial copy/CSS tweaks).
- Never copy throwaway prototype hacks verbatim into production PRs — reimplement cleanly against repo conventions.
- Keep diffs focused on the ticket scope; fix root causes instead of adding speculative fallbacks or workaround comments.

## 3. Verify and prepare the PR

- Follow `references/pr.md` for verification, stacked two-way-door PRs, and anti-slop PR hygiene.
- Verify UI changes against the critical user flows in `development.md` (desktop + mobile) and backend changes against real tests/lints before opening or marking a PR ready.
- Run `code-review` (using **Dev → Model Preferences** `Review` seats when present in context, alongside `development.md`) before handoff.
