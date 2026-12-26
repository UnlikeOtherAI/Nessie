---
name: nessie-computers-and-dictation
description: >-
  Nessie Computer (executor/ submodule), T3 coding sessions, broker intake &
  WebMCP catalog, executor-fronted local MCP, local Ollama & local_cli agents,
  terminal & live coding sessions, Dev section, executor sharing & owner pause,
  computer dashboard, cloud browsers & embedded Kelpie, local & native
  dictation, phone-to-computer keyboards, and GitHub CI page. Use before editing
  executor/, Dev/Computers, T3 sessions, Kelpie/browsers, or dictation.
---

# Nessie Computers (Executor), T3 Sessions, Browsers & Dictation

## Vocabulary & `executor/` submodule

- User-visible copy says **Nessie Computer** ("Computers" in navigation), never "executor"; identifiers, routes, and tables keep `executor` ([vocabulary](../../../executor/docs/plans/2026-11-08-nessie-computer.md#2-vocabulary-user-visible-cli-help-uses-the-same-words)). Installation copy distinguishes Nessie Computer on a person's machine from self-hosting the complete Nessie platform.
- Initialize the public `executor/` submodule with `git submodule update --init --recursive`; edit its own repository and advance the pin here per [executor extraction plan](../../../docs/plans/2026-11-05-executor-public-repository.md).

## T3 coding sessions & execution keys

- Architecture, authority, source composition, and qualification: [T3 integration guide](../../../docs/plans/2026-11-07-t3-coding-sessions/integration.md).
- Bounded source-producer, derived privacy checks, and fixture resource cleanup: [T3 focused gates](../../../docs/testing/focused-gates/t3-sessions.md).
- Shared T3 source build/typecheck ordering: [session engine package](../../../executor/docs/session-engine-package.md).
- Production MCP registration, fenced catalog tools, persisted launch reconciliation, and per-call grants: [coding-session MCP tools](../../../docs/plans/2026-11-07-t3-coding-sessions/mcp-tools.md).
- MCP launch retries use the broker's persisted-attempt guard and [launch receipt reconciliation](../../../docs/plans/2026-11-07-t3-coding-sessions/broker-intake.md#launch-receipt-reconciliation), never a replacement reader or command.
- Human execution-key enrollment stays outside page tools: [enrollment UI contract](../../../docs/testing/t3-execution-issuer-ui.md).
- Original catalog WebMCP uses the existing directory, shared method table, and local-only `test:ui:t3-catalog`: [catalog page tools](../../../docs/testing/t3-catalog-webmcp.md).

## Executor sessions, local MCP, Ollama, Dev & dashboard

- **Executor-fronted local MCP:** `mcp.tools` / `mcp.call` transport onto policy-named servers (never a capability of their own); only server names travel (launch specs stay on host); availability rides heartbeats; absent never means empty; pair carries only into launching person's follow-ups under conversation lease; coding-sessions bridge is pairing-owner-only; compact metadata search preserves schema budget & executor deadline. Read [executor local MCP](../../../docs/standards/executor-local-mcp.md).
- **Local Ollama & `local_cli` agents:** Bound owner-host-only, never fall back to cloud; owner picking model + Save pins it (no machine approval); computer sharing covers local weights only. Personal CLI sign-ins are private. Codex on a team agent always needs the team's live UOA approval for shared inference (`readTeamCodexApproval`), plus its owner's grant: a named Codex API profile lent on the computer, or their yes to that one agent using their own Codex sign-in (`ownPlanForTeam`, asked each time it is chosen). availability uses expiring agent lease; saved choice mirrors reported/owner-entered context & vision ([endpoint images](../../../docs/plans/2026-10-09-executor-openai-endpoints.md#images)). Read [local Ollama agents](../../../docs/standards/local-ollama-agents.md) and [local CLI engines](../../../docs/standards/local-cli-engines.md) (Claude Code / Codex signed in on paired computer).
- **Terminal & live coding sessions:** Built-in tmux (Mac/Linux) / ConPTY (Windows) governed by computer command rules: read [terminal sessions](../../../docs/executor-protocol/terminal-sessions.md), [live sessions](../../../docs/executor-protocol/live-sessions.md) (doorbell socket, `executor.session.changed`, `executor_session` alerts), and [existing coding sessions](../../../docs/plans/2026-09-26-existing-coding-sessions/overview.md).
- **Dev section & sharing:** Tickets in dev, coding sessions (T3 threads read-only, Nessie Computer sessions answerable by owner), limits/hours/lending/pause enforced at start: read [Dev section](../../../docs/standards/dev-section.md). Direct sharing (people use/admin; projects/team use): read [executor sharing](../../../docs/standards/executor-sharing.md), [original session custody](../../../docs/standards/executor-original-session-custody.md), [owner pause](../../../docs/executor-protocol/owner-pause.md) (`owner_paused`), and [team names](../../../docs/executor-protocol/team-names.md) (`POST /api/executor-daemon/teams`).
- **Computer dashboard & GitHub CI:** Live readings, account pooling, three layouts, Failing CI page: [computer dashboard](../../../docs/testing/computer-dashboard.md), [computer data contract](../../../executor/docs/computer-data.md), and [focused checks](../../../docs/testing/focused-gates.md#live-computers-and-conversations). Failing CI uses the selected team's GitHub app with device-local choices/limits (Computers never collect GitHub checks): [GitHub CI](../../../docs/testing/github-ci.md).

## Cloud browsers & embedded Kelpie

- Cloud browsers are a second transport, not a second browser surface: read [shared browser control](../../../docs/standards/browser-control.md#cloud-and-private-browser-transport-invariants).
- Personal Kelpie connectivity, outbound gateway auth, same-device Browser presentation, exact-tab jobs, and durable completion: [Kelpie connectivity](../../../docs/standards/kelpie-connectivity.md).
- Embedded Kelpie SDK ownership, local profiles, UOA host grants, iOS Pods/scenes, Android resource merges, short Windows paths: [embedded Kelpie](../../../docs/plans/2026-11-08-embedded-kelpie.md) and [SDK packaging](../../../docs/standards/build-and-release.md#embedded-kelpie-sdk-inputs).

## Native dictation & phone-to-computer keyboards

- Desktop loopback API (default ON, port `17861`) and LAN phone keyboard receiver (HTTPS `17862`, `_nessie-dictation._tcp`): [local dictation](../../../docs/testing/local-dictation.md).
- Notes, Dictionary, desktop GGUF models, Apple iCloud history, and shared Cloudflare catalogue: [dictation library](../../../docs/testing/dictation-library.md).
- Reusable C++/SQLite core, native keyboards, and account-free build targets: [native dictation](../../../docs/plans/2026-11-13-native-dictation-extension.md).
- Phone-to-computer Android Bluetooth HID & iPhone pinned-HTTPS LAN transport: [phone-computer keyboard](../../../docs/testing/phone-computer-keyboard.md).
- iOS dictation keyboard, 5-minute background audio session, expiring local handoff, simulator checks: [iOS dictation keyboard](../../../docs/testing/ios-dictation-keyboard.md).
