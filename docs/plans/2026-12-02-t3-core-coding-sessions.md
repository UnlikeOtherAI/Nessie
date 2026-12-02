# Run and show coding sessions the way T3 Code does

Status: approved by the owner on 2 December 2026, all four phases.

## Decision

Nessie Computer copies T3 Code's provider core **in principle** and re-implements it small inside its existing per-session host. The vendored T3 session engine is stopped and deleted. Nessie's own drivers are not patched gap by gap.

The owner's requirements, which override older rules:

1. **No approvals, ever.** Installing Nessie Computer is the consent. Coding sessions run with full access, as T3 Code's full-access mode does: no per-command approval prompts, no sandbox, no permission gates for unattended ticket work, no per-turn spending limits, no session-count caps.
2. **Launch and sign in exactly as T3 Code does.** Claude Code through the Claude Agent SDK with the person's own keychain login; Codex through `app-server`; the environment hydrated from the person's interactive login shell.
3. **Show sessions exactly as T3 Code does**, in the admin's Dev section and the iOS app: a list grouped Working and Settled (title, folder, computer, provider, time running, branch or PR), and a full live transcript.
4. **No invented limits, misleading errors or extra gates.** Report the provider's own failure; a folder that cannot be entered says so.

## Why not the other two options

- **Finish the vendored engine:** it does not run (the production daemon refuses `open`, `docs/plans/2026-11-07-t3-coding-sessions/integration.md`), it is pinned to T3 `25bf84ab` of 7 November and thousands of commits behind, T3's adapters are 10,000–18,600-line files, and Nessie's glue around the pin is about 21,000 lines of custody, admission and authority layers.
- **Patch Nessie's drivers:** every failure seen on dictator on 2 December comes from a design choice:

| Evidence | Cause in Nessie | What T3 does |
| --- | --- | --- |
| Claude `agent_not_logged_in` | `self-check.ts` gates the start on `claude auth status` in a rebuilt environment missing `USER`, `LOGNAME` and `SHELL`, so Claude reads the keychain item for account `unknown` | SDK `query()`; account from `initializationResult()`; full GUI environment, only `CLAUDE_CONFIG_DIR` for another home (`t3code/apps/server/src/provider/ClaudeProvider.ts`, `provider/Drivers/ClaudeHome.ts`) |
| External drive `git_missing` | every probe runs in the work folder with a 15 s deadline; any spawn failure reads as git missing | no pre-start probes |
| Codex stops to ask | `codex-adapter.ts` defaults to `read-only` with `on-request` | full access set per turn (`orchestration-v2/Adapters/CodexAdapterV2.ts`) |
| "Waiting for a screen" | a snapshot only after a 30 s viewer lease, erased after 30 s (`packages/executor-manage/src/executor-session-views.ts`) | event store, projection, live subscription |
| Thin transcript | `projection.ts` caps tool calls and results at 300 characters | full items, streamed partial messages |

## Stays and goes

**Stays:** pairing, the signed daemon exchange, the per-session host process and agent guard, who may reach a computer (owner, shares, team boundary), questions and `request_secret`, the owner's pause.

**Goes:** every approval prompt, sandbox, pre-start probe, reviewed-digest gate, spending cap and session-count cap on coding sessions. Access is not an approval: whoever may use the computer runs with the owner's full account.

## Phase 1 — Nessie Computer launches like T3 (computer release)

Copied in principle from T3:

- **Environment** (`t3code/apps/desktop/src/shell/DesktopShellEnvironment.ts`, `packages/shared/src/shell.ts`): the user's real shell from `os.userInfo().shell`, interactive login `-ilc`, 5 s budget with a 20 s slow retry, `launchctl getenv PATH` fallback, cached; patch a fixed list of names (`PATH`, `SSH_AUTH_SOCK`, `LANG`/`LC_*`, `HOMEBREW_*`, `NODE_EXTRA_CA_CERTS`, `GH_CONFIG_DIR`, …) rather than merging every export; `LC_CTYPE` fallback. `USER`, `LOGNAME`, `SHELL` always present (from `os.userInfo()`), and the macOS app (`menubar-macos/Sources/App/ExecutorProcessRunner.swift`) passes `USER`, `LOGNAME`, `SHELL`, `LANG`, `__CF_USER_TEXT_ENCODING` through. Strip T3's full list of parent-session variables (`ClaudeHome.ts`); set `CLAUDE_CODE_ENTRYPOINT` to Nessie's own value.
- **Claude**: SDK `query()` with `pathToClaudeCodeExecutable` set to the person's own `claude`, `permissionMode: "bypassPermissions"`, `allowDangerouslySkipPermissions`, `includePartialMessages`, `settingSources: ["user","project","local"]`, `CLAUDE_CONFIG_DIR` handling, child cleanup on startup failure (`ClaudeAdapterV2.ts`).
- **Codex**: per-turn approval policy, reviewer and sandbox from T3's full-access defaults; `account/read` for the signed-in account; `CODEX_HOME` passed through. Keep one app-server per session (a hung server affects one session).

Deleted from Nessie Computer: the login, `git`, `gh` and `--help` probes in `self-check.ts` and `agent-capabilities.ts`; the stream-JSON arguments and parser in `claude-adapter.ts`; `--max-budget-usd` and the fresh-process-per-turn rule; `approval-scope.ts`, the approval halves of `claude-requests.ts` and `codex-requests.ts`, `merge-commands.ts`; from `config.ts`: `permissionMode`, `allowedTools`, refused-flag lists, `maxBudgetUsd`, `maxTurnMinutes`, `maxLiveSessionsPerOwner`, and the digest check that stops hosts until a person reviews; `CLAUDE_CODE_DISABLE_AUTO_MEMORY`.

Errors: the provider's own failure; `folder_unreachable` with the OS error for a folder that cannot be entered.

Protocol: unchanged shape. Old `coding-sessions.json` files load and their stance fields are ignored. Existing sessions resume by the stored agent session id.

Proof: the debug control-plane journey (`executor/docs/debug-control-plane.md`) on source and the signed Mac build; on dictator, Claude and Codex sessions on the internal disk and on `/Volumes/External`, and Codex running `gh auth status` without stopping.

## Phase 2 — Server and admin stop gating and keep the transcript (server release, parallel with phase 1)

- `coding_session_start` runs with no approval card for anyone who may use the computer; the `waiting_approval` start state goes. The server rules that refuse unattended ticket work on a computer for its permission stance (`bypass_not_allowed`, `no_turn_budget`, `turn_budget_above_ticket`) go.
- Keep the last conversation frame instead of erasing it after 30 s (`executor-session-views.ts`); the Dev page always shows the last transcript, and the "Waiting for a screen from the computer" string goes from every locale.
- `buildDevMenuModel.tsx` groups sessions Working and Settled; rows show title, folder, computer, provider icon and time since the last update.
- Drop the command, file-change and permission request cards; keep question and secret cards.
- iOS: the same admin pages serve the iPhone; verify on the simulator.
- Works with old and new computers: an old computer's approval requests show read-only until it updates.

First shippable slice: phases 1 and 2. Acceptance: the CTO takes a ticket on dictator, starts Codex and then Claude Code with no prompt anywhere, the Dev page and the iPhone show the transcript throughout, and a pull request opens.

## Phase 3 — Live event transcript and full list rows

- In principle from T3: an append-only, sequence-numbered event log per session with resume by sequence (`orchestration-v2/EventStore.ts`, `ProjectionStore.ts`) and text-delta coalescing (`Adapters/ProviderTextDeltaCoalescer.ts`).
- Protocol 2, negotiated like `owner-requests-gate.ts`: session events (message, thinking, tool call with full input, tool result, file change with diff, turn start and end) and summary fields (`branch`, `pullRequest`, `workingSince`, `model`).
- The computer uploads events as they happen and reads the branch and PR after each turn. The server stores the encrypted log with the session row, with a deletion rule, and pushes deltas on the activity socket to people who may watch.
- One transcript component in admin and iOS renders messages, tool calls and file changes; rows gain branch or PR number and running time.
- Deleted: viewer leases (`executor-session-view-authority.ts`), snapshot frames, `session-view.ts` activity screens, path rewriting in `projection.ts`. Scrubbing of known secret values stays.
- Proof: one prompt run side by side in T3 Code and Nessie on dictator; socket drop and resume; old computer against new server and the reverse.

## Phase 4 — Remove the dead machinery

- Nessie Computer: `src/t3-session/`, `packaging/session-engine/`, `packages/t3-session-source/`, and the per-effect authority chain (`session-effect-authority.ts`, `session-effect-scope.ts`, `effect-channel.ts`) once ticket-work custody is traced.
- Nessie: `packages/t3-session-gateway/`, `packages/executor-manage/src/t3-session/`, admin `T3SessionDetail`, `T3CatalogDirectory`, `RetainedImport*`, `ExecutionIssuer*`.
- Docs: move `docs/plans/2026-11-07-t3-coding-sessions/` to `docs/done/`; rewrite `docs/standards/dev-section.md` and both AGENTS.md files.

## Risks

- **Full access by default.** A prompt injection in a ticket, page or repository becomes code running as the owner, with their keys and logins; sharing a computer hands teammates that access. Mitigations that are not prompts: the access list, the owner's pause, a complete visible transcript. The sharing dialog says so in one sentence.
- **Server-side transcripts** (phase 3) need a deletion rule and an update to the disclosure standard.
- **macOS privacy.** Nessie Executor.app needs Removable Volumes or Full Disk Access for folders on external drives; the owner grants it once.
- **Licence.** T3 Code is MIT; adapted code carries T3's notice in `executor/THIRD_PARTY_NOTICES.md`; copying the design needs none. T3's names, logos and icons are not used (`t3code/TRADEMARK.md`). The Claude Agent SDK is under Anthropic's terms.
- **Upstream drift.** Pin the SDK and app-server protocol versions and test on each bump.

## Rules this overrides

- Root AGENTS.md: approvals answered in their conversation no longer apply to coding-session commands; per-call consent and grants for coding sessions; the routing lines to the T3 session plans, protected runtime, retained import and execution-issuer enrollment.
- `docs/standards/dev-section.md`: the request-card table and the owner's approval window.
- `executor/AGENTS.md` and `SECURITY.md`: reviewed coding-session policy, session permits with a fresh route check for every effect, the T3 engine sections.

Still binding: the team boundary, computer sharing, translations, docs in the same change, MCP and WebMCP parity, and the 500-line file cap.
