---
name: t3-mcp
description: List, read, start, and message T3 Code coding sessions on a paired Nessie Computer via its local `t3-code` MCP server.
---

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
