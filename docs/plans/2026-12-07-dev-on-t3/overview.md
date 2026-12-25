# Dev on T3 Code: ticket-first development

Status: implementation contract, 7 December 2026. Nothing here is shipped
until the integration branch `t3/dev-section-machine-management` merges.

Dev becomes the place a team manages software development: which tickets are
being worked, by which coding sessions, on which machines, and how much those
machines can take. Coding sessions are managed by [T3 Code](https://github.com/pingdotgg/t3code),
which each developer runs and signs in to themselves. Nessie connects to a T3
Code environment from outside, as an app, and adds the ticket, machine and
capacity layer. No T3 Code source enters this repository.

## Table of Contents

- [S1 — T3 Code environments and ticket threads](s1-notes.md)
- [S2 — machine admission and placement](s2-notes.md)
- [The Dev standard](../../standards/dev-section.md), the rules as built

## Decisions

| Decision | Ruling |
| --- | --- |
| Session manager | T3 Code as shipped. Nessie connects to an environment's `/mcp` as an outside agent through the existing app sign-in (`@nessie/mcp-manage` dynamic OAuth). |
| Identity | A T3 account is a connected account, like GitHub. UOA stays the identity authority; Nessie stores only the app connection. |
| Team use | Opt-in. A developer connects their environment, then grants it to an agent through the one Accounts grant. No second grant store. |
| What an agent may touch | Only threads Nessie started for a ticket and recorded as a link. Agents get Nessie's `dev_thread_*` tools, never T3's raw tools, because a T3 approval covers every project in the environment. |
| Who reads a ticket thread's log | Anyone who may read the ticket, inside the selected team. A developer's own T3 threads are never read. |
| Machines | Two kinds: `personal` and `team`. A personal computer takes team tickets only while `lendToTeam` is on. |
| Availability | Per machine and per use (`sessions`, `builds`): on or off, with optional hours. At the end of a window nothing new starts and running work finishes. |
| Overload | A hard limit in code: `maxSessions` per machine, checked when a session starts. The agent's skill sits on top of it, never instead of it. |
| Pause everything | A person or an entitled agent pauses all work on a machine, optionally until a time. Running turns are interrupted; sessions and worktrees stay. |
| Native sessions | Sessions Nessie Computer runs itself keep working and appear in the same lists with source `native`. |
| The 7 November embedded-engine plan | Superseded by this plan. Its code is retired in a later change, not here. |

## Out of scope for this change

- Builderella as the session ledger and automatic ticket pickup. Placement here
  is a person's pin plus the agent's choice inside the hard limits.
- "Pause everything now" in the Nessie Computer menu. This change adds the
  server, web and agent sides; the app's menu item is a change in the
  `nessie-computer` repository.
- A Nessie-hosted T3 Connect for corporate single sign-on.
- Cost history from T3. Its MCP tools return no usage; the ticket page counts
  tokens through Nessie Computer instead
  ([tokens used](../../standards/dev-section.md#tokens-used)).
- Paired-agent (external MCP) mirrors of the new operations. Deliberate: the
  surfaces are the Dev pages and the internal agent tools.

## The contract

The shared types are built first and are the contract every tranche codes
against. Do not change them without the orchestrator.

- `packages/schemas/src/dev-work.ts`: work list and detail, sessions, thread
  log, T3 environments.
- `packages/schemas/src/dev-machines.ts`: machine settings, availability,
  admission reasons, pause, placement.

### Routes

All routes take the selected team as the data boundary and follow
[API architecture](../../standards/api/architecture.md).

| Route | Result | Owner |
| --- | --- | --- |
| `GET /api/dev/work` | `DevWorkList` | S1 |
| `GET /api/dev/work/:taskId` | `DevWorkDetail` | S1 |
| `GET /api/dev/sessions/:sessionId/log` | `DevSessionLog` (T3 links only) | S1 |
| `GET /api/dev/environments` | `DevEnvironmentsResponse` | S1 |
| `POST /api/dev/environments` | `DevEnvironment` | S1 |
| `PATCH /api/dev/environments/:id` | `DevEnvironment` | S1 |
| `DELETE /api/dev/environments/:id` | 204 | S1 |
| `GET /api/dev/machines` | `DevMachinesResponse` | S2 |
| `GET /api/executors/:id/dev-settings` | `DevMachineSettings` | S2 |
| `PUT /api/executors/:id/dev-settings` | `DevMachineSettings` | S2 |
| `POST /api/executors/:id/dev-pause` | `DevPause` | S2 |
| `DELETE /api/executors/:id/dev-pause` | 204 | S2 |
| `GET /api/dev/placement/:taskId` | `DevPlacementView` | S2 |
| `PUT /api/dev/placement/:taskId` | `DevPlacementView` | S2 |

### Agent tools

Builtin worker tools; each declares its category
([tool categories](../../standards/tool-categories.md)) and calls the same
function the route calls.

| Tool | Does | Owner |
| --- | --- | --- |
| `dev_thread_start` | Starts a T3 thread for the run's ticket in a granted environment and records the link | S1 |
| `dev_thread_send` | Sends a message to a linked thread | S1 |
| `dev_thread_read` | Reads a linked thread's recent log | S1 |
| `dev_thread_wait` | Waits, bounded, for a linked thread to stop working | S1 |
| `dev_thread_interrupt` | Interrupts a linked thread | S1 |
| `dev_machines` | Capacity read: machines, kind, platform, availability now, slots, load, allowance | S2 |
| `dev_pause` | Pauses all work on a machine the agent may manage, or one of its own sessions | S2 |
| `dev_resume` | Ends that pause | S2 |

### Storage

| Record | Purpose | Owner |
| --- | --- | --- |
| `dev_environments` | A connected T3 Code app instance registered for Dev, and the computer it runs on | S1 |
| `dev_thread_links` | Ticket ↔ T3 thread: task, environment, T3 thread id, role, parent, last known state | S1 |
| `Executor` columns `dev_kind`, `dev_settings`, `dev_paused_at`, `dev_paused_until`, `dev_paused_by` | Machine settings and the pause | S2 |
| `dev_ticket_placements` | A person's platform and pinned machine for a ticket | S2 |

Each owner adds its own migration; neither edits the other's models.

## Tranches

| Tranche | Agent | Owns |
| --- | --- | --- |
| S1 | Astra, xhigh, Minis | The T3 Code app, environments, thread links, `dev_thread_*` tools, work list, detail and log |
| S2 | Astra, high, Minis | Machine settings, availability, slots, admission, pause, machines read, placement, `dev_machines`, `dev_pause`, `dev_resume` |
| UI | Fable, dictator | `admin/src/**` for Dev, navigation, the `dev` strings in English, browser fixtures and pictures |
| Fixtures | Kimi K3.1 Pro, dictator | Typed mock data for the browser fixtures |
| Docs | Opus writes, Sonnet translates | `docs/standards/dev-section.md`, the nessie.works Dev section including what T3 Code is, release note |
| Strings | GLM, Kimi | The six other admin languages |

## Wave 2

A ticket launch checks the registration's computer, ticket placement and shared
session limit before dispatch. The registration grant supplies access to T3.
The agent can discover its granted registrations and their projects in
`dev_machines`. A machine pause blocks starts and follow-ups and interrupts
linked turns. Signed machine reports retry outstanding interrupts. The S1 and
S2 notes describe recovery, slot accounting and the stage order.

## Git

The orchestrator owns `t3/dev-section-machine-management`. Each tranche works
in its own prepared checkout on its own branch started from that branch,
commits only its own files, pushes every commit and reports branch and
hashes. Tranches open no pull request. One pull request goes from the
integration branch to `main` on Forgejo.

## Verification

Builderella first. While its controller is unreachable, run only the focused
checks for the files a tranche changed, locally and with bounded concurrency
(`TURBO_CONCURRENCY` at most 2), never the whole repository.

The proof that Nessie runs ticket work through T3: on a local Nessie, connect
dictator's T3 Code environment through its T3 Connect address, grant it to an
agent, give that agent a ticket, and watch it start a thread, read its log and
interrupt it, with the thread visible in T3 Code's own app.
