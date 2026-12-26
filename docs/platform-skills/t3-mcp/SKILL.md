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
4. **Leave a working session alone.** Read its activity instead of asking for a report, and stay quiet while it makes progress. A message to a running session interrupts it, so send one only to correct its course, unblock it or give the next step. Never tell it to pause, or to wait for you, unless it is about to do harm. When it waits for a command it started, set a reminder and read the session again later. Never look for its output or files on the computer, with a browser, a REPL or any other tool there.
5. **Reviews and helpers run inside it.** The session launches each reviewer (read-only) and each tester as its own subagent with a fresh context, on the pushed commit and with the model the project's rules name. Their titles have the same form, for example `<project>: Neon review of the uploads`: say so in the brief. Its own check never counts as the review, and a change made after the review is reviewed again. You decide disputed findings. Use `dev_thread_review` only where the project sets a delivery reviewer or a workflow gave you a review request ID.
6. **Check that the step happened.** Set a reminder, read the session, then check the result where it lives: the commit, the test output, the reviewer's verdict on the pull request. If it did not happen, say so in the same session before you ask for the next step.
7. **Keep going until it passes.** Repair, test and review as many rounds as it takes: every Eval passes and no real finding stays open. An approval that still lists a real finding is not the end: have it fixed before the merge, because the merge ends the session. Another round needs nobody's permission, so say that in the brief.
8. **Unblock it.** Answer engineering questions with a decision. Secrets, access, spending, installs on the computer and product choices go to the person. Nobody watches the session, so an approval prompt stops it. For ordinary work, replace the session. Never replace it to get round something a person has to approve: tell that person exactly what it waits for.
9. **Switch providers or move computers in place.** Check `dev_machines` to see which providers, models, efforts and T3 projects are available on each granted computer (and each environment's `t3EnvironmentId` when known).
   - **Switch provider or model on the same computer:** wait for the turn to finish, then call `dev_thread_configure` with an exact `modelSelection` from `dev_machines` (or tell the session with `dev_thread_send` to run T3's `t3_thread_configure` tool — Nessie follows the change automatically).
   - **Move the session to another computer:** use `dev_thread_move` to keep the same `sessionId`, branch and pull request. Before transferring, have the session commit and push its branch (or tell it with `dev_thread_send` to call `t3_thread_handoff` with the destination `t3EnvironmentId` and `t3ProjectId` to carry uncommitted edits — Nessie follows the handed-off thread onto the destination computer automatically, or `dev_thread_move` adopts it and applies the target `modelSelection`).
10. **Replace, never double.** Start another session only after the old one and its subagents are stopped. Continue on the same computer, in the same branch and worktree, say that unfinished work is there, and never reset or discard it. Before you move to another computer or a fresh worktree, make sure everything is committed and pushed.
11. **Finish.** After the merge and any live check the project requires, record the evidence on the ticket and settle the session.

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
