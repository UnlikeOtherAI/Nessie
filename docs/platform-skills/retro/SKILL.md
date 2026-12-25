---
name: retro
description: Run an evidence-backed engineering retrospective over real run traces, PR review comments, and active corrections to fix friction, verify past lessons, and prune stale rules. Use after friction, rework, or a completed batch of tickets.
---

# Evidence-backed retrospective and rule pruning

Run on a fresh context after rework, failed checks, human corrections, or a finished batch of tickets. Treat agent self-reports as testimony, never proof.

## 1. Gather real evidence first

- Call `retro_run_traces` (when explicitly granted) to inspect this agent's own recent eligible terminal runs: failing tool hotspots (exact `runId` and `toolCallId`), repeated consecutive failure retries, step counts, and before/after inflection deltas around the newest correction or an explicit `sinceIso`.
- Read the coding threads too when a paired computer offers them. `retro_run_traces` covers your own Nessie runs, not what happened inside T3 Code. On an interactive turn, call `executor_mcp_call` with server `t3-code`: `t3_list_sessions` for the period (follow `nextCursor`, note any computer missing from `coverage`), then `t3_thread_show` for the threads that ran long, stopped early, failed or needed repeated human corrections. For a linked ticket thread use `dev_thread_read`. If neither is granted, say which threads you could not read.
- Call `correction_list` to read active and regressed project/team corrections alongside Team + Project `development.md`.
- Inspect human PR review comments, ticket bounces, and CI/verification failures for the period.

## 2. Verify past corrections and prune first (subtraction before addition)

- For every active correction that genuinely applied to recent work, record whether it held or recurred via `correction_verify` (when explicitly granted, in a clean public project/team channel — never from a private/restricted channel or a `ticket.work` run with machine output). If a correction recurred, escalate the remedy to a **ratcheted lint rule, test, or workflow fix** rather than repeating prose.
- **Prune stale rules before adding new ones:** Check for obsolete, contradictory, or lint-graduated rules in `correction_list` and `development.md`. Retire graduated/stale corrections via `correction_retire` (when explicitly granted) and propose removing dead rules from `development.md`.
- **Turn a repeated failure into an eval before fixing it.** When the same failure appears in two or more separate runs, follow [references/failure-evals.md](references/failure-evals.md). A failure seen once stays a note.

## 3. Synthesize briefly and get human confirmation

Present a tight brief (plain chat, or `card_post` on interactive turns only — never on `ticket.work`):
- **Went well** (1–2 verified facts or improved metrics)
- **Top friction / root causes** (1–2 concrete items citing `runId`/`toolCallId`, PR comment, or ticket)
- **Proposed changes** (at most 3 — preferring a ratcheted repo check or setup fix over a prose rule, plus any rules to retire) with **Agree / Edit / Reject**.

## 4. Persist only what is agreed

- Shared corrections require an explicit grant (`correction_record`) and a **shared project or team channel** (never write shared corrections from a private DM). Specify `scope: "project"` or `scope: "team"` explicitly.
- Update Team or Project `development.md` only in a shared channel (HTML `kb_draft_write` + human `kb_publish_request`) or hand the clean draft to the developer to publish.
- If nothing actionable occurred, say nothing. Note: writing "weekly retro" in a doc does not schedule anything — create an actual Schedule trigger or `schedule_task` (when granted) if the team wants a recurring retro.
