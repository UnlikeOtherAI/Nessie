---
name: t3-mcp
description: Run a ticket through one T3 Code coding session from the first line of code to the merge, and list, read, start and message sessions on a paired Nessie Computer. Use whenever you start, steer or check a coding session.
---

# Work with T3 Code sessions

## One session per ticket

A ticket has exactly one T3 session. You decide what happens next and the session does it.

1. **Look before you start.** If the ticket already has a session, use it. Never open a second one for a review, a fix, a test or a follow-up. Work on several tickets at once by giving each its own session.
2. **Give the whole brief once.** Say what to build, what is out of scope, how to prove it, who reviews and what the project's merge policy allows. Title it `<project>: <what it does>`, with no ticket key, no id and no "Nessie:" in front. `dev_thread_start` puts the project name in front itself, so give it only the second part.
3. **Drive each step with a message to that session.** Write as one developer to another: a few sentences, one next step. For example: "Launch Neon as a read-only subagent to review the pushed commit. Fix the real findings, push, and have it check the new commit."
4. **Leave a working session alone.** Read its activity instead of asking for a report, and stay quiet while it makes progress. A message to a running session interrupts it, so send one only to correct its course, unblock it or give the next step. Never tell it to pause, or to wait for you, unless it is about to do harm. Nessie wakes the ticket when the turn ends or goes quiet. Avoid polling reminders. Never look for its output or files on the computer, with a browser, a REPL or any other tool there.
5. **Reviews and helpers run inside it.** The session launches each reviewer (read-only) and each tester as its own subagent with a fresh context, on the pushed commit and with the model the project's rules name. Their titles have the same form, for example `<project>: Neon review of the uploads`: say so in the brief. Its own check never counts as the review, and a change made after the review is reviewed again. You decide disputed findings. Use `dev_thread_review` only where the project sets a delivery reviewer or a workflow gave you a review request ID.
6. **Check that the step happened.** Read the session, then check the result where it lives: the commit, the test output, the reviewer's verdict on the pull request. If it did not happen, say so in the same session before you ask for the next step.
7. **Keep the PR current.** Have the writer fetch the base and integrate it into its own branch, resolve conflicts, push and repeat checks and review. Updating the PR branch is separate from merging into main. Respect explicit restrictions on either action. Prefer an independent Neon high reviewer. Use a qualified substitute when unavailable unless explicitly prohibited. Count review rounds across the PR and escalate unresolved blockers after three rounds, as described in `code-review`.
8. **Answer a waiting writer.** Use `dev_thread_coordinate` on every ticket session, including ordinary starts. Call `status`, then `question` with the open engineering item's ID as `itemId`. Use `decide` with that ID and an `answers` map from question IDs to answers. Decide only engineering or process details already covered by the brief. Otherwise call `escalate`. Human decisions, spending, approvals and secrets belong to the responsible person in T3 Code. Never bypass a request by interrupting or replacing the writer.
   - **Check delegated approvals immediately.** When T3 signals an approval, use `dev_thread_read` on the parent. `childApprovalPending` confirms a pending reviewer tied to this visible turn. A missing flag or empty parent queue cannot confirm resolution. Check the outcome in T3. Nessie groups approvals into one private card for the connection owner per parent turn. Check `privateCardDelivered` on the current item in `dev_thread_coordinate` status. A request ID alone proves neither delivery nor permission. If delivery remains unconfirmed, report the blocker privately without commands or secrets. Do not send duplicate notices. Ask once about the scope allowed on that Computer. Use only permissions already granted. A one-time approval expires with that request.
9. **Switch providers or move computers in place.** Check `dev_machines` to see which providers, models, efforts and T3 projects are available on each granted computer (and each environment's `t3EnvironmentId` when known).
   - **Switch provider or model on the same computer:** wait for the turn to finish, then call `dev_thread_configure` with an exact `modelSelection` from `dev_machines` (or tell the session with `dev_thread_send` to run T3's `t3_thread_configure` tool — Nessie follows the change automatically).
   - **Move the session to another computer:** use `dev_thread_move` to keep the same `sessionId`, branch and pull request. Before transferring, have the session commit and push its branch (or tell it with `dev_thread_send` to call `t3_thread_handoff` with the destination `t3EnvironmentId` and `t3ProjectId` to carry uncommitted edits). Use `dev_thread_recover` with the launch key and `refresh: true` to check a handoff. Configure the model separately after recovery.
   - **Find an imported session.** Use `dev_thread_read` with `sessionId` (or the ended session ID) and `imports: true` alone. Check merged evidence separately. Check the Computer, link, pending count and shareable work. For multiple copies add the exact `importRef` to inspect one. Confirm which copy to use with the owner if unclear. Pass just `sessionId` and that reference to `dev_thread_recover` to relink an idle copy. A released writer stays read-only. For a verified idle import of finished, merged work, call `dev_thread_recover` with the original `sessionId`, the current `importRef` and `settleOnly: true`. This requests settlement without granting access to private turns. Check the receipt before closing. Leave unresolved work, new PRs, holds and pending cards alone. Never choose by title or branch, answer a card during cleanup, or start another writer while a move is unresolved. Report missing access and retry after pairing or reauthorization. Ask the owner to handle outstanding requests on a busy import in T3 Code. Respect withheld messages.
10. **Finish.** When the project authorizes merging and all required checks, Evals and review pass, have the writer merge its own PR. Respect holds, branch protection and explicit no-merge instructions. After any merge, including a human merge, verify the landed change against the ticket and required live checks. Call `dev_thread_read` with just `sessionId` and `mergedEvidence: true` for the linked PR, follow-ups, checks and base ancestry even when T3 is offline. A null result for `onBase` means unknown. If the merged head differs from the recorded head, verify the final revision and its checks. Earlier reviews do not carry over. On a released writer `dev_thread_publish` with the final head can verify the merge read-only. A read-only merge result from `dev_thread_start` means no session launched. Check for reverts and verify the Evals. Record the result, update the checklist and Evals, and verify settlement before Done as described below. Name any remaining gap and act on it. Nessie settles the idle writer and rechecks other linked PRs for conflicts.

In a `ticket.work` run use the `dev_thread_*` tools for all of this. The `t3-code` tools below answer only in chat.

# T3 Code MCP

When a paired Nessie Computer has T3 Code installed, it automatically exposes the `t3-code` local MCP server—no extra OAuth or per-tool grants are needed.

## Tools (`server: "t3-code"`)

More tools may be available than the basics below. Always discover the full tool list and input schemas first by calling `tool_catalog` with `capabilityId: "local-computers"` and `server: "t3-code"` (and if broker T3 tools are enabled, inspect their schemas via `coding_session_schema_get`).

Common starting tools:
- `t3_list_sessions({ environmentId?, section?, limit?, cursor? })` — Bounded, paginated snapshot of threads. Omit `environmentId` for the local computer, pass `"all"` for this computer and every linked computer (including delegated children), or pass one environment ID. Check `coverage` per computer, follow `nextCursor` with the same filters, and use each row's `ref` (`t3:<computer>:<thread>`) to read it.
- `t3_thread_list({ environmentId?, project?, limit?, cursor? })` — Paginated live thread list for a local project ID/path, or pass `environmentId: "all"` (with a project ID or omitted for all projects) across linked computers. Check `coverage` and follow `nextCursor`.
- `t3_thread_show({ threadId, environmentId?, messages? })` — Read current thread state and latest messages. Pass a returned session `ref` in `threadId`, or a plain `threadId` plus `environmentId` for a linked computer (cap `messages` to keep context small).
- `t3_thread_start({ project, message, title?, provider?, model?, worktree?, branch? })` — Start a new thread in a project ID or folder path. Pass an existing git base ref (for example `"origin/main"`) in `worktree` and a new branch name in `branch`.
- `t3_thread_send({ threadId, message })` — Send a follow-up to an existing thread on this computer (queues as the next turn if busy; does not interrupt).

## Rules

1. Call `t3_list_sessions` first (with `environmentId: "all"` when checking linked computers) to find active/working threads, `coverage`, and exact session `ref` values.
2. Read a thread with `t3_thread_show` (using its `ref` or `threadId` + `environmentId`) before replying or deciding what happened.
3. For parallel coding work in a repo, pass an existing base git ref in `worktree` (such as `"origin/main"`) and a fresh name in `branch` on `t3_thread_start` so threads never share a checkout.
4. Keep follow-ups concise and state the exact computer and thread ID when reporting back.
5. If `t3-code` is absent or returns `t3_server_not_running`, tell the user which computer lacks a running T3 Code server.

## Hourly ticket and T3 check for the CTO

Use the existing hourly ticket check. On a new discrepancy, check immediately and use the next hourly check to confirm the outcome. Do not start another polling loop.

1. Compare recorded facts first, including tickets in Review and merges made by someone else. Match team, project, ticket, writer, Computer, thread and latest turn. Compare the board column, PR head and merge receipt with T3 activity, pending questions, child work and settlement receipts. Check moved and imported copies separately with `dev_thread_read` and `imports: true`. A matching branch or an archived original cannot prove that a copy is settled.
2. If the facts agree, stay quiet. When the right next step is unclear and Jev is available, ask once per changed discrepancy for a recommendation using only permitted status fields. Never send private turns. Jev cannot authorize a move or settlement. If unavailable, uncertain or still unresolved, the CTO owns the decision on this check.
3. Recheck current evidence before acting. Correct stale board states, answer routine questions and continue repairs in the same session. Respect holds, owners and review, Eval and delivery requirements. A merge alone cannot prove Done. Settle only a verified finished session with no pending work, questions, approvals or follow-up. Confirm the receipt and read back the result.
4. If identity, access or authority is missing, leave the session intact. Record the discrepancy and the smallest action needed from the responsible owner once. Retry on the hourly check without repeating unchanged comments, interrupting active work or launching a replacement.

**Before closing.** Before moving a ticket to Done, confirm the settlement receipts for the original T3 session and every verified import. Done ends the hourly check. If any receipt is missing, keep the ticket in Review, name the blocker and owner once and check again within an hour. Never settle active work to close a ticket.

**Reviewer availability.** If the preferred reviewer is unavailable, choose a qualified independent substitute immediately unless explicitly prohibited. Preserve review scope and verify the exact revision. Match effort to the current phase and risk. This takes precedence over generic model and effort defaults.

**Settlement exceptions.** If a delivery policy or a ticket without a PR prevents early settlement, ask the owner once to settle the finished session in T3 Code and verify the receipt. If the original thread is confirmed missing, record that fact and verified merge evidence (or authorized no-PR completion evidence) in place of its receipt. An offline Computer or missing transcript does not prove absence. No receipt is needed for a session that never existed. Verified imports still need receipts. Never use retirement to bypass a refusal.
