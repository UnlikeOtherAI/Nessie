# Dev — tickets being developed, and the machines they run on

**Scope:** Dev section (`/dev*`): tickets, T3 Code threads, native Computer sessions, machine capacity/admission/pause, Builderella, Failing CI, Model preferences, mobile parity (`api/src/{routes,services}/dev-*.ts`, `packages/executor-manage/src/dev-*.ts`, `packages/screen-bar/src/dev.ts`, `admin/`, `ios/`, `android/`).
**Gate:** [dev-work-and-sessions](../testing/dev-work-and-sessions.md), [dev-new-session](../testing/focused-gates/dev-new-session.md), `lint:navigation-surfaces`, `lint:translations`.

## Session sources

- **T3 Code** (`pingdotgg/t3code`, MIT): Dev lists local T3 sessions by default for online private Computer owners (same OS account; renewable feed on first read; **Show T3 sessions** clears/restarts; pause/hours/local-app/command limits apply).
- Local T3 session routes: `/api/v1/executors/:id/t3-sessions/:threadId/{history,items?itemId=…,send,interrupt,respond,inspect}` (signed Computer connection; no T3 Connect tunnel/grant). The routes and the MCP tools share `dev-t3-session-actions.ts` ([paired agents](paired-agents.md#coding-conversation-permissions)). Windows elevated T3 (≥1.1.30) reported only if `userdata` is in owner profile, owner/admin/SYSTEM ACL, and server predates `server-runtime.json`.
- **Native sessions** (`native`): answered on `ExecutorSessionWatch` (gated behind `other_coding_sessions`).

## Pages and addresses

| Address | Page | Purpose |
|---|---|---|
| `/dev` (wide), `/dev/work` (phone) | `DevWorkPage` | Active tickets & needs-you |
| `/dev/work/:taskId` | `DevTicketPage` | Ticket state, sessions, placement, events |
| `/dev/work/:taskId/sessions/:sessionId` | `DevSessionLogPage` | T3 log & organize actions |
| `/dev/machines` | `DevMachinesPage` | Capacity & T3 connections |
| `/dev/machines?view=builds` / `monitor` | Builds / `ComputersDashboard` | Builds & workers / fleet load (`/dev/dashboard` retired) |
| `/dev/builds/:buildId` | Build detail | Attempt, readings, confirmed stop |
| `/dev/computers/:executorId` | `DevComputerPage` | Monitor, sessions, Availability, Pause all work |
| `/dev/:executorId/:sessionId` | `DevSessionPage` (`ExecutorSessionWatch`) | Shared w/ `/admin/computers/:executorId/sessions/:sessionId` |
| `/dev/builderella` | Builderella | Local controller by fleet |
| `/dev/failing-ci` | `DevCiPage` | Failing PR checks ([github-ci](../testing/github-ci.md)) |
| `/dev/model-preferences` | `DevModelPreferencesPage` | Team model/effort priority, discovery, prompt preview |

### The menu

`buildDevMenuModel`: **Work**, **Machines**, **Failing CI**, **Model preferences** → **Needs you** → **Tickets in progress** (key+stage/reason) → folded **T3 Sessions** (`useT3SidebarGroup`: open, Working, Snoozed, Settled; cookie fold). Peers have no Back on wide (phone Back→menu). No computers+work→`SetupDoorway` ([setup-flows](setup-flows.md)).

### Other coding sessions

UOA flag `other_coding_sessions` (`isOtherCodingSessionsEnabled`, default off) controls native Codex/Claude/terminal discovery via `GET /api/v1/executors/dev/features` (missing=off). Off: omits Codex/Claude/terminal from catalog, hides source filter/groups/**New session**. Existing agent sessions/URLs/alerts/MCP tools continue.

## Work

- `GET /api/v1/executors/dev/work` (`DevWorkList`, `view=open|done`): `AgentTicketWork`/T3-linked tickets + `other` (ticketless native sessions). Sort: `needs_you`, latest change, ticket id (cursor-preserved). Below: **T3 Sessions** (**All coding sessions** when flag on).
- Batch disclosure pre-stage; page-only board/agent lookup; Linear route/state pin parity; ticket detail filters native reads to linked ids (rechecks grant+binding). Catalog reads ≤1 page/provider concurrently w/ T3 (per-provider cursors, recheck on continue; summary fields only).
- T3 refresh: ≤4 oldest-checked links/read; DB claim limits 1 sample/link/30 s across replicas (`dev-thread-refresh.ts`). Failure keeps last state (`signed_out`|`unreachable`).

### Organizing T3 sessions

- Group by T3 group ID (else folded name; create reuses visible match). Folded: Snoozed, Settled, Archived (100 latest archived; **Restore**; retained imports unorganizable).
- **Settle**, **Group**, **Archive** (+ restore). In-progress/in-review main writer cannot settle/archive (HTTP, MCP, workflows; retiring superseded pre-Done requires explicit request; agents pass linked session + exact work unit).
- Standalone: signed feed delivers ≤5 actions/computer in order (lost reply→refresh+unknown; pre-delivery pause/unshare→never sent). Local T3 `orchestration.dispatchCommand` w/ short-lived `orchestration:operate` owner session (issue+revoke permitted; Labs→Thread Groups). Ticket sessions use bound T3 Connect cred (`t3_thread_{organize,group}`). Workflow targets: **Current session** | **Superseded sessions of this work unit**.
- **Project groups** (`dev-project-group.ts`): a launched, launch-recovered or moved ticket session joins its project's T3 group. One id per team+project on every Computer: the group the project already uses, else a same-named one no other team/project uses, else a derived id. `dev_thread_group` `project` reconciles open sessions (`projectGroupPending` in the `references` inventory). Requires the agent's `dev_thread_group` grant and confirmed groups; off/unsupported/too little access (T3 lists the tool even where the call is refused)→reported, retried after 24 h, session continues.
  - Never moves a session out of another group. `dev_thread_links.group_state` keeps the decision: `none` (ungrouped in Nessie or T3, or `projectGroup: false`) holds until a person or project instructions group it again; a move, handoff or follow-up carries the exact group as `wanted` (`carriedT3Group`) until the new Computer shows the session in it. T3 does not move `updatedAt` for a group change, so polls write a decision compare-and-set (`saveT3GroupState`); changes write theirs under the thread lock. A read without a `group` field is no opt-out while groups are unconfirmed.
  - T3 nests subagents under their parent; they never carry a group. A separate `dev_thread_review` session joins its writer's group once.
  - T3 snoozes a session that joins a fully snoozed group. Default joins undo that (`keepAwake`), so grouping never holds back a wake; `asked` and `wake` keep the session pending until it is in the group and awake. A session that was snoozed before stays snoozed. Accepted gap: if the worker dies between T3 applying the group and the commit, a session that joined a fully snoozed group can stay snoozed. Released, settled and archived sessions never join by default.
- **Folds**: web remembers group folds per device (`useT3Folds`, menu and lists apart), the phone Dev lists per person and device (`DevT3List`), the phone menu per device (`FoldStorage`). A closed group still lists rows that need the person.
- **Groups on phones** (Sessions, `menus/dev-t3.ts`): drawn as T3's. Groups come first, ungrouped sessions follow without a heading, a row leaves out what its whole group shares, and a dot on a closed group says what it holds. Only shelves stand at the foot of a short list.

### Work stages (`DevWorkStage`, `dev-work-stage.ts`)

`workStage.*` / `stageReason.*` (`stageReasonText`, `dev-work-words.tsx`; no generic `failed`):

| Stage | Label | `stageReason.*` |
|---|---|---|
| `waiting` | Waiting to start | `pending_request`, `waiting_machine`, `queued`, machine reason, or none (bg) |
| `working` | In progress | none |
| `needs_you` | Needs you | `pending_request` (approval/question/secret) |
| `review` | In review | none |
| `merge_checks` | Checks before merge | `awaiting_delivery` |
| `paused` | Paused | `work_paused` |
| `blocked` | Blocked | `hold`, `work_failed`, `checks_failed`, `session_failed` |
| `done` | Done | `cancelled` |

Admission codes on tickets: `offline`, `turned_off`, `owner_paused`, `sessions_off`, `outside_hours`, `slots_full`, `not_lent`, `platform_mismatch`, `pinned_elsewhere`, `no_access`, `no_machine`.

## Ticket page & T3 session log

- `GET /api/v1/executors/dev/work/:taskId` (`DevWorkDetail`): `ticketPath`, gated `threadPath`, waiting notice (`answerableHere: false` for T3 → `openUrl`; native → `watchPath`), `DevSessionsTable` (Main/Review/Helper), placement, `events` (`ticket.events.kind.*`).
- `GET /api/v1/executors/dev/sessions/:sessionId/log` (`DevSessionLog`, T3-only, read-only, `before`/`after`): discards fork history. Errors: `signed_out` (502), unreachable (502), unresolved launch (409), disconnected env (410). Readable by ticket readers in selected team (post visibility+disclosure). Never calls `t3_thread_list`.

### Tokens used

The paired Nessie Computer reads provider counters from the local T3 app and sends them in its signed heartbeat (`t3ThreadUsageRequest` → `t3ThreadUsage`). Nessie never estimates usage from text.

When the authenticated reply covers only recent runs, an updated Computer can recover older counters from that installation’s read-only SQLite history. The session and latest finished run must match the reply. Each read covers up to 32 historical runs within the 100-run report limit. Later reads page backwards. A full report can still fill in missing attempts for a matching run. See [Computer data](../../executor/docs/computer-data.md) for the limits.

- Asked for: `dev_usage_threads` lists the ticket's threads (session links on a heartbeat, a T3 reviewer at `reviewTicket` launch, and up to 200 per ticket of `app_owned` delegated child threads discovered inside tracked sessions, including cross-computer children in the same org/team). Changed in last day → read every 5 min; quiet → daily.
- Each Computer reads one usage batch at a time. A signed reply received after the latest request for any member of the batch frees the reader, including a partial reply. A heartbeat that asks again cannot answer its new request. After four minutes without a reply the next due batch can proceed. A delayed or repeated report from an earlier batch prompts redelivery of the unanswered batch. Unsent threads stay due. Each registration contributes at most one batch to eligibility checks so a stale registration cannot crowd out a verified one. Request and receipt times use the server clock, while run counters keep their signed observation time.
- Accepted: only threads Nessie asked for, from an unpaused private computer still the verified host of that T3 environment.
- Stored: `dev_run_usage`, 1 row per ticket + finished T3 run (repeat reads/replicas count once, preserving known canonical `provider` driver slugs). A later sample cannot replace complete counters with partial ones or erase partial counters when a bounded view drops some or all attempts.
- An omitted counter stays null. With `incompleteRuns`, the total is a minimum. `missingRuns` counts gaps in the recorded run numbers. Later reports can fill those gaps if T3 still has the history. `provider_native` subagents stay folded into parent `otherUsage`. Nessie tracks `app_owned` delegated child threads individually.
- Read by: `usage` on `DevWorkDetail` (after ticket read rules; `TICKET_USAGE_DETAIL_HEADER` opts into `provider` and `agentRows` so open legacy tabs keep parsing during deploys) and `ticketUsage` in `dev_thread_read`. Splits external coding harnesses (`rows`, grouped by role/provider/model/effort, not billed by Nessie) from Nessie's own agent inference (`agentRows`, from `token_ledger_events` for the ticket's task, work threads, runs and delegated specialist runs, normalized to inclusive input and split into `billed`, `subscription`, and `local`). No account names, balances, or prices.
- A computer reports nothing until its Nessie Computer release has this field; until then the section says no counts have arrived.

## Native sessions (`ExecutorSessionWatch`)

Wire: [live-sessions](../executor-protocol/live-sessions.md), [terminal-sessions](../executor-protocol/terminal-sessions.md); retention: [coding-session-transcripts](disclosure-boundaries/coding-session-transcripts.md).

- Before sending a message to a native coding agent, the session host reads the [owner lease](../../executor/docs/live-coding-sessions.md). Without a live lease it declines provider prompts immediately. Availability changes during driver startup or queued work can take until the next periodic check. Raw terminals have no approval path.
- `canInteract` decides control (owner answers/sends per `sendMode`/interrupts per `canInterrupt`; shared read-only; raw terminal watch-only, no stdin).
- Cards (`ChatCardShell`, settled then pending): `command`/`file_change` (Approve, session, Decline, Stop), `permission` (Allow, session, Decline), `question` (Prev/Next/Submit/Decline), `secret` (masked, Save/Decline, cleared on Save). `answerable: false` hides controls. Message sent while approval waits declines w/ text.
- `useTrackedSessionAction`: retry same id only if unconfirmed. 4xx (no retry, re-read, no `answeredHere`): `EXECUTOR_SESSION_REQUEST_NOT_PENDING`, `…_NOT_ANSWERABLE`, `…_ALREADY_ANSWERED`, `EXECUTOR_SESSION_ANSWER_INVALID`, `EXECUTOR_STATE_TRANSITION_INVALID`.
- Live: encrypted transcript + `executor.session.changed` (`facades/executors/realtime.ts`; reconnect re-reads all). Fallback poll: 60 s w/ socket, 10 s w/o. `DevSessionNotificationBridge` toasts owner once (suppressed if viewing/shared/focus).

### The bell and the push switch

- `executor_session` alert to pairing owner on wait/finish/fail/close (`AlertRow`, `getAlertLink`→`/dev/:executorId/:sessionId`). `pushCodingSessions` (default on) mutes push only.
- `dev_thread_start` ticket threads: worker polls pending requests every 10 s (≤8 links/worker/pass, no model). Coordinated writers wake ticket agent on eligible engineering question, post-bg turn end, or quiet ≥15 min; protected questions→private decision card ([ticket-writers](ticket-writers.md)). Catalog/local-MCP threads never wake.

## Starting a session

Owner on private computer (`/dev/computers/:executorId`, **New session**, `other_coding_sessions` on): `codingSessions.rootNames`, subfolder, CLI model/effort (digest-pinned, 5 min TTL), prompt. `POST …/coding-sessions/starts` routes via PA home (`launchExecutorRun`, `preparedToolCalls: [coding_session_start…]`, idempotent per id). `GET …/starts/:id` → `starting|waiting_approval|started|refused|not_started`. Agents use `dev_thread_start`.

The status check passes the signed-in owner to the command result reader. A managed start requires the same sign-in that started it and the current connection. An accepted session stays in `starting` until the Computer reports it. If the result is withheld, `outcome_unknown` blocks a new start from the open form. Replaying the same request ID returns the status of that start. Closing the form discards the ID.

Opening the form selects the initial folder and coding agent. Adding a
coding agent to the list must not change an open draft, even if it becomes
the first choice. If a refresh removes the chosen folder or coding agent,
keep the original choice visible and require the person to choose a
replacement. Changing agent clears the previous model and thinking effort.
A failed options read offers a retry. Stale choices
or an unavailable computer cannot start a fresh session. Refusal messages
name the submitted folder even if the person edits the draft afterwards.

After a lost response the web and native forms keep the original fields read-only.
**Try again** resends the same body and id. A definite refusal allows edits
and **Start** sends a corrected request with a fresh id.

## Machines

`GET /api/v1/executors/dev/machines` (`DevMachinesResponse`, ≤200, unpaged): **Team machines**, **Your computers**, **Shared with you**. Green icon = monitor online. Load (`useExecutorMonitors`) = `null` if capture >30 s, heartbeat ≥60 s, or offline. `work` shown for own+team only (no process/account names).

### Settings (`PUT /api/v1/executors/:id/dev-settings`, `DevMachineSettings`)

- `kind`: `personal` (default) | `team` (preferred for tickets).
- `sessions`/`builds`: on/off + optional `within`|`outside` hours (1 same-day interval/weekday; running finishes).
- `maxSessions`: 1–64 incl. helpers (default `max(1,min(cores/4,ramGiB/8))`).
- `lendToTeam`: personal takes team tickets only when on (owner unaffected).
- `viewer.canManage` (`machineViewer`, `packages/executor-manage/src/dev-machines.ts`): owner, computer Admin, or team admin (team machine).

Availability validates each setting independently. Keep incomplete hours in their own field while other settings save. Turning off sessions or builds with incomplete hours preserves the last saved schedule. When the machine changes or the viewer loses edit access, show the saved settings and discard local drafts. On the web, `useAutosave` also allows other controls to save while the session limit is invalid. A refused change reverts and offers Retry.

### Admission (`evaluateDevAdmission`, `packages/executor-manage/src/dev-admission.ts`)

Returns `DevUseNow` w/ first code + next change (executor row lock at delivery; linked T3 + native share `maxSessions` via `devRunningCount`):
`no_access` · `pinned_elsewhere` · `platform_mismatch` · `turned_off` · `owner_paused` · `offline` · `work_paused` · `not_lent` · `sessions_off` / `builds_off` · `slots_full` · `outside_hours`.

### Placement & Pause all work

- **Placement** (`GET|PUT /api/v1/executors/dev/placement/:taskId`, `DevPlacementView`): platform or **Run only on** pin (overrides platform; persists offline/full; others→`pinned_elsewhere`). Writes need `canEdit`.
- **Pause all work** (`POST|DELETE /api/v1/executors/:id/dev-pause`): 1 h / tomorrow 08:00 / until resumed (`pauseAll.{byUntil,byOpen,onUntil,onOpen,kept}`). Interrupts native + ticket T3 turns; keeps sessions/folders; stage `paused`. Distinct from `owner_paused`/`turned_off`. Agents pause own sessions; whole-machine requires delegated management + `dev.manage` (`manageDevWork`, `PUT /api/v1/executors/:executorId/agents`).

## T3 Code environments

- Connect `t3-code` in Admin › Apps (30 d OAuth), then **Use for Dev** (`/api/v1/executors/dev/environments`). Needs fresh signed report for same endpoint + pairing owner in selected team. Personal registration (only owner sees projects/edits).
- Grants via `nessie_ticket_thread_access` (`packages/mcp-manage/src/dev-t3-grant.ts`); **Use for Dev** pre-approves shared team-visible agents w/ `project_operator` (or `cto` recruit key) & enabled `dev_thread_start`. Ticket brief lineage allows coordinator/cited specialist's published docs + project sources (refuses private/cross-team agents, transcripts, host output). Builtins only (never raw T3 tools):

| Tool | Purpose |
|---|---|
| `dev_thread_start`, `dev_thread_recover` | Launch (commits receipt pre-dispatch as `clientRequestId`) / recover by ticket+env+key |
| `dev_thread_review`, `dev_thread_publish`, `dev_thread_provision` | Separate PR-head review for a delivery policy or workflow / reconcile branch and PR / owner setup approval. In ordinary ticket work, the session starts its own reviewer ([one controlling ticket per session](ticket-writers.md#one-controlling-ticket-per-session)). |
| `dev_thread_coordinate` | Coordinate specialists; answer/escalate eligible questions |
| `dev_thread_send`, `dev_thread_configure`, `dev_thread_move`, `dev_thread_interrupt`, `dev_thread_read`, `dev_thread_wait` | Message / switch provider or model via `t3_thread_configure` / move stock session to another Computer / interrupt / read log / wait ≤30 s |
| `dev_machines` / `dev_t3_readiness` | Capacity + granted envs/projects + pin / dry-run selection check |
| `dev_pause` / `dev_resume` | Pause / resume |

- Ticket and review sessions use `<project>: <task>` (`t3SessionTitle`), without a ticket key or ID. Lost-reply recovery uses the saved title and issued branch.
- Removing registration revokes grants, retains history/conn ID, blocks send/publish, interrupts+archives+verifies idle pre-release (reserved threads read-only). OS Git token revocation outside stock contract.

### Standalone T3 Code on a Computer

Owner drives local bridge from CTO chat via `executor_mcp_call` (`server: t3-code`, `t3_thread_start`, `t3_project_checkout`; multi-repo uses `repository: host/owner/repo`). Needs verified enabled repo webhook w/ existing ticket-linked PR (approved base; unavailable pre-first-PR). Branch generated from launch key (retry w/ same key). Only the Computer owner's own request starts one (a chat message they typed or **Run on a computer**); trigger/schedule/webhook runs get `t3_project_access_required`. Cold check fetches fresh signed sample (`standaloneT3` admission + checkout probe + PATH check; missing telemetry stays unknown).

### Read-only T3 planning

- Owner-only (DM=team envs; project room=room project, approved checkouts; no supervised/assistant/system/inline workers; ticket runs→`ticket_run_unsupported`). Rechecks access+supervision per call (≤8 envs).
- 20 s total deadline. Catalogue timeout→unknown; history timeout→`historyIncomplete: true`, `recordedLaunches: "unknown"`. Only confirmed 401 records cred rejection. Preview 50 projects (direct read by ID).
- `orchestrator_capabilities`: `scope: "machine"`, `t3ProjectCompatibility: "unconfirmed"`. `not_listed` models→`model_unconfirmed` (no substitution); incomplete→`choice_unconfirmed`/`effort_unconfirmed`. Only `t3_thread_launch` checks workspace snapshot. `observedAt` advisory. Instance ID ≥60 chars / model ID ≥120 chars = ambiguous.
- `recordedLaunches`: nonfailed links w/ thread IDs on Dev Work-visible tickets (excl. unjoined public projects). Quota (owner only): lowest window/machine/provider (`low` <15%, `some` <50%, else `plenty`; never summed).

## In the phone apps

Matcher `packages/screen-bar/src/dev.ts`; SwiftUI `DevRoute`, Compose `DevPage` (`nativeDev` legacy). Phone `/dev` menu; tablet Work beside menu; tab switch replaces entry.

**Sessions** stands under **Machines** in the Dev menu with T3 Code's mark, and opens `/dev/sessions` (`dev-sessions` menu, `t3/T3SessionList`). Back returns to the menu. A badge counts the sessions that wait for an answer. The list has T3's order: filters by computer and project, a search over the authorised snapshot (folded, settled and archived threads too), open sessions, then the folded shelves at the foot. Swipe or hold a row to organise it. Filters belong to the current sign-in and team. For project initials use the icon’s colour, then the reported project colour, then T3’s project name calculation for older snapshots. Emoji keep their own colours.

A thread opens at `/dev/t3/:executorId/:threadId` (`t3/T3SessionScreen`), drawn as [T3 Code draws it](mobile-design-system.md#coding-sessions):

- Rows come from `packages/t3-feed` through `mobile/src/core/services/t3-sessions.ts` (`drawing` service, action `session`). Finished turns fold to "Worked for …", tool calls between messages stay in one closed line, and a press opens them. A run the computer only summarised loads when it is opened.
- [The native console map](../../packages/t3-feed/README.md) tracks T3's ordering, the two levels of disclosure, glyphs and text sizes. Agent counts open the list of children independently of work folds. A thread tool has separate targets for its output and its thread. Links, agent cards and notifications go through the same scoped resolver. A ticket log offers the native console only after the authorised session list confirms the thread and computer.
- The bar's three buttons open T3's own sheets (`T3SessionSheet`): the terminal, the branch with its changed files, and the files. The folding, the search and the "Show more" steps of the last two are `packages/t3-feed/src/files.ts`. The computer lists the files and the difference itself and takes no path from a phone, so a folder unfolds only when its contents were listed.
- The composer holds text, **+**, the model, dictation, and Send or Stop. **+ → Computers** opens a session on a chosen computer and preserves the parent in Back history. **+** also opens agents when present, files, changes and the terminal. Send steers a running agent. Hold Send or use **+** to queue for the next turn.
- The model picker shows T3's own catalogue: providers, accounts, favourites, hidden and unavailable models, and each model's options. The computer sends it only when asked: `GET …/t3-sessions/:threadId?catalog=<key held>` answers `catalogKey`, and `catalog` when the key differs. `PUT …/model` and `POST …/favorites` write to T3 on that computer. A star belongs to the provider account and model. The picker refreshes when the catalogue changes and drops pending choices on an environment change. `send` takes `options` and `runtimeMode`.
- A missed read changes nothing for ten seconds (`DevGrace`): the turn at work, a waiting question and the text being typed stay, and the phone asks again every three seconds. After that the session is read-only and says why, and its last rows stand as they were read.
- An older Nessie Computer sends no catalogue. The picker then offers the provider and model it reported, without stars or options, and the phone sends none of the new fields, since that computer would refuse the whole request.

| Screen | SwiftUI | Compose |
|---|---|---|
| Work / catalog | `DevWorkPage`, `DevCatalog` | `DevWork`, `DevCatalog` |
| Ticket / log | `DevTicketPage`, `DevSessionLogPage` | `DevTicket`, `DevLog` |
| T3 sessions / one session | `T3SessionList`, `T3SessionScreen` | `T3SessionList`, `T3SessionScreen` |
| Computer / new session | `DevComputerSession`, `DevStart` | `DevComputerSession`, `DevStart` |
| Capacity / machine / monitor | `DevMachinesPage`, `DevMachinePage`, `DevMonitor` | `DevMachines`, `DevMachine`, `DevMonitor` |
| Builds / detail | `DevBuilds`, `DevBuildDetail` | `DevBuilds`, `DevBuildDetail` |
| CI / models / Builderella / DeepTest | `DevCI`, `DevModels`, `DevFleets`, `DevFleetPanel`, `DevDeepTest` | `DevCI`, `DevModels`, `DevFleets`, `FleetPanel`, `DevDeepTest` |

- Send `x-nessie-build-evidence: 1` (`applyBuildHeaders`, `buildReadHeaders`).
- Builderella (`/dev/builderella?fleet=flt_…`): refresh directory, verify controller ID+role, encrypted envelope, in-memory token, excluded from snapshots.
- Bridge errors carry `bridgeError`+`bridgeErrorCode` (`interface/dev-bridge-strings.json`). DeepTest reads live (verified ID+signed agreement+unlocked; excluded from cache).

### Resuming Dev

- Browser `dev-snapshots.ts` (origin/person/org/team, generation-guarded, coalesced+pagehide): ≤96 records / 2.5 M chars. Native `DevSnapshots`: scoped, epoch-fenced memory cache + ≤128 records / 32 MiB on disk (protected iOS / Android non-backup). Screens paint synchronously from memory (+ `ChatReadCache` / `NativeReadCache` for eligible routes), coalesce in-flight reads, prefetch sibling sections in parallel (ticket placement, machine environments), flush disk asynchronously (unchanged skipped). `GET /api/v1/executors/dev/machines/t3-sessions` emits a stateless weak `ETag` (`W/"t3l-..."`) after live authorization; unchanged polls get an empty `304`.
- 24 h TTL except T3 session list + opened sessions (kept offline read-only; drop only on same env + older `observedAt` + lower seq; 503 `COMPUTER_NOT_ANSWERING` preserves cache; `resume-t3-lists.ts`, `DevSync.swift`, `DevSnapshots.kt`). Logout wipes all.
- A failed T3 list refresh gives in-memory rows the same read-only treatment as restored rows. Close any open row menu, disable the computer’s list switch and offer Retry. Access refusals still evict cached rows.
- Cache never submits input, answers requests, or supplies stop proof; viewers + close key live. v2 transcripts resume post-cursor. T3 history joins by thread+item (opens newest, prefetches ≤4 short pages, keeps earlier control, work details own cursor).
- Pace: lists 10 s, working log 4 s, monitor 5 s (`DevLoadDemand`/`useDevLoadDemand`). Strings: `ios/Dev.xcstrings` via `node interface/dev-strings.mjs` (read by `android/page-copy.gradle`; `lint:navigation-surfaces` + `lint:translations`).

## Boundaries and where each is enforced

| Rule | Enforced in |
|---|---|
| Team boundary | `selectedTeamIdOf`, `executorInSelectedTeamWhere`, `projectInTeamWhere` ([team-model](team-model.md#the-team-is-the-data-boundary)) |
| Ticket/log read | `api/src/services/dev-work.ts` (visibility+disclosure pre-T3) |
| Native interact | `executor-session-view-authority.ts` (`canInteract`) |
| Agent thread reach | `worker/src/run/dev-thread-authority.ts` |
| Admission | `evaluateDevAdmission` (delivery + `dev_thread_start`) |
| Settings / pause | `machineViewer` (`packages/executor-manage/src/dev-machines.ts`) |
| Placement | `canActorEditProjectBoards` (`api/src/routes/dev-placement.ts`) |
| Personal `work` visibility | Machines read (own + team only) |
| Model prefs & prompt | `api/src/services/dev-model-preferences.ts` (`resolveSelectedTeamManagement`, team `dev.modelPreferences`), `api/src/mcp/tools/dev-model-preferences.ts`, `worker/src/run/execute/dev-model-preferences.ts` |

## Verification

See [dev-work-and-sessions](../testing/dev-work-and-sessions.md).
