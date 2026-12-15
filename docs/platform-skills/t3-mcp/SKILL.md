---
name: t3-mcp
description: List, read, start, and message T3 Code coding sessions on a paired Nessie Computer via its local `t3-code` MCP server.
---

# T3 Code MCP

When a paired Nessie Computer has T3 Code installed, it automatically exposes the `t3-code` local MCP server over `mcp.tools` and `mcp.call`—no extra OAuth or per-tool grants are needed.

## Tools (`server: "t3-code"`)

More tools may be available than the basics below. Always discover the full tool list and input schemas first by calling `mcp.tools` on the target computer for `server: "t3-code"` (and if broker T3 tools are enabled, inspect their schemas via `coding_session_schema_get`).

Common starting tools:
- `t3_list_sessions({ section?, limit? })` — Fast snapshot of threads on that computer (`section`: `all`, `active`, `working`, `snoozed`, `settled`). Returns `id`, `title`, `section`, `status`, `projectTitle`, `provider`, `model`, `pullRequestCount`, `updatedAt`.
- `t3_thread_list({ project? })` — Live thread list for a project ID or folder path.
- `t3_thread_show({ threadId, messages? })` — Read current thread state and latest messages (default latest turns; cap `messages` to keep context small).
- `t3_thread_start({ project, message, title?, provider?, model?, worktree?, branch? })` — Start a new thread in a project ID or folder path.
- `t3_thread_send({ threadId, message })` — Send a follow-up to an existing thread (queues as the next turn if busy; does not interrupt).

## Rules

1. Call `t3_list_sessions` first to find active/working threads and exact `threadId` values.
2. Read a thread with `t3_thread_show` before replying or deciding what happened.
3. For parallel coding work in a repo, pass `worktree` and `branch` on `t3_thread_start` so threads never share a checkout.
4. Keep follow-ups concise and state the exact computer and thread ID when reporting back.
5. If `t3-code` is absent or returns `t3_server_not_running`, tell the user which computer lacks a running T3 Code server.
