# Ticket coding sessions

Work unit reserves 1 repo, branch, generation, writer session; unitless legacy writers stay exclusive across ticket. Configured model = launch receipt; last run model = started run w/ matching run ID; missing effort = unknown. External T3 launch creates top-level thread (no guaranteed child).

## Client tenancy and isolated writers

- 1 team/client when stakeholders/billing/agents differ. In an agency team, isolate project, practices (no client data in shared team practices), grants, repo cred, sandbox; dedicate Computer account + Dev env; keep publish/deploy/signing/protected-branch elsewhere.
- [Isolated Computer profile](executor-local-mcp.md#isolated-ticket-starts) is machine-only (operator provisions outside prompts/tools/pages). People use board ticket + Dev Work; agent uses `coding_session_start`. No stock T3 route (worktrees/allowlists/approval prompts don't confine host reads).
- Manual ticket inherits project's sole verified repo. GitHub import pins immutable repo ID on board source (refresh fills missing; never changes); isolated repo reservation covers imports in other projects even w/o webhook.
- Credential delivery blocked by: missing identity, interrupted links, replaced repo at same slug, wrong owning team/project (except setup verification ticket ID), conflicting board links/repo triggers/delivery receipts/prior writer repos/2nd verified repo.
- Computer, sibling Dev envs, repo reserved across teams. Broker rechecks route, original targets, parent run, retained project links on admission+offer (opaque T3 labels/worktree paths don't prove repo identity).
- API + worker both mount operator-controlled `NESSIE_TICKET_WORKSPACES_FILE` binding exact T3 project+Computer to verified forge host+numeric ID (+`t3EnvironmentId` if opaque broker env != Dev env UUID). Broker checks original selection vs verified webhook; unknown selections refused in teams w/ isolated project (other teams keep ordinary routing unless hitting reserved resource).
- Launch scope kept on command receipt, rechecked pre-offer. Enrollment drains remote offers (incl. unknown) until rejection/confirmed closure. Legacy launches need correlated delivery+thread evidence; pre-offer cancel ok if delivery confirms queued. Unoffered work rechecked pre-dispatch. Never register unmanaged client repo copy.

### Provision a project

1. Drain prior sessions/commands/writers (incl. reviewer); upgrade all API/worker/Computer replicas; connect+verify webhook; register dedicated Dev env + separate bound Computer (exactly 1 root; unbound local pairings cannot issue permits).
2. Per [Computer root contract](../../executor/docs/ticket-isolation.md): dedicated credential-free OS account (same-account external procs read keys/proc data), 2 fixed egress sockets, clean clone on ticket branch, no personal Git config, pin `configDigest`, restrict agent access (no general host tools/personal creds/untrusted users). Codex on Linux only.
3. Short-lived fine-grained GitHub/Forgejo token or SSH deploy key (dedicated identity). Verify at forge (incl. direct API): numeric repo ID, push only to `nessie/<ticket>/<work>`, refuse other refs/protected/merge/bypass/admin (else don't enroll). Revocable client-scoped model key (session reads both incl. env).
4. Pipe 1 JSON object from secret manager to `pnpm --dir worker exec tsx scripts/provision-ticket-isolation.ts` (built workspace packages + worker config; never in args/tickets/files/history):

| Fields | Values |
| --- | --- |
| `organizationId`, `teamId`, `projectId`, `machineId`, `environmentId` | Project + registered Computer IDs |
| `revision`, `root`, `configDigest`, `publicKey` | Isolation UUID, reviewed name, sha256 digest, SPKI public key |
| `host`, `repository`, `repositoryId`, `login` | Forge DNS, owner/name, numeric ID text, dedicated Git user |
| `kind`, `git`, `model` | `github`\|`forgejo`\|`ssh`, token/OpenSSH key, Codex API key |
| `verifiedPermissions` | `one-repository-ticket-branch-only-no-merge-or-admin` |

Stores opaque ref to encrypted MCP secret sealed by SPKI public key to reviewed profile. Deleting secret/env keeps project restricted. Rotate: drain, revoke at issuer, repeat w/ new UUID+key pair. Revoke immediately on lost trust (grant removal won't revoke already-read creds).

## Operator setup

- Drain old API/worker replicas; register Computer + dev T3 connection in team; grant reviewed ticket-thread grant. Verified webhook discovers projects/models via T3 (stock needs no file). Ticket writer + native implementer share reservation; native reviewer runs concurrently (incl. other authorized Computer).
- Optional `NESSIE_TICKET_WORKSPACES_FILE` JSON array (`workspaceSchema`): `organizationId`, `teamId`, `projectId`, `machineId`, `environmentId`, `t3ProjectId`, unique `revision` UUID (bump on change); `quotaSources` (provider instance→allowance source key; unbound=unknown; shared fingerprint carries exhaustion); `providers` (approved T3 instance IDs→opaque choices); `installed` (verified toolchain labels); `repository` (`host`, `provider`: `forgejo`|`github`, `repository`: owner/name, string `repositoryId`, `base`, `draft`, `publisher` login), `ticketOrigin` (HTTPS), `publisherTokenFile` (worker-only secret; repo/branch read+PR create only; no personal/remote-URL/webhook creds); `isolation: dedicated_branch_only` only after OS/host enforce clean checkout, no host admin/provision, no PR/merge, push only to `nessie/<ticket>/<work>`.
- Optional `NESSIE_TICKET_PUBLISHERS_FILE` (worker only) gives stock routes a repository token: JSON array of `organizationId`, `teamId`, `projectId`, `host`, `repositoryId`, `publisherTokenFile`, `ticketOrigin`. Absent file = no publisher. The token belongs to the account that connected the webhook (the route's `publisher`) and covers that one repository: read contents, metadata, statuses and Actions, read+write pull requests (GitHub fine-grained tokens cannot read check runs). Never use a login token. The row is no part of the route a writer is bound to, so adding, rotating or removing it keeps sessions running. Machine-only by decision: operators hold repository tokens, no page shows them. Production reads `/srv/nessie-secrets/ticket-publishers/publishers.json` ([setup](../deployment/operations.md#repository-tokens-for-ticket-sessions)).
- `dev_thread_provision`: owner-pinned one-time approval for 1 component+version (private assistant copy if owner lacks ticket channel; human-only; approve resumes op+requests operator work; verify before inventory update).

## Start, resume and publish

See [choosing a T3 account](ticket-accounts.md) for eligible accounts, quota comparisons, pins and retries.

- `dev_machines`: approved target, exact model/options (checks grants, placement, OS, tool labels, availability, live models, load, slots); suggests healthier equivalent (explicit reselect; never a Computer the run already tried for that ticket); approved alternatives only on confirmed exhaustion in cycle; unknown != quota proof; T3 snapshot final.
- Lost launch reply→pass `dev_machines` key to `dev_thread_recover` (seals request until T3 thread ID; drops after). Durable reservation+remote request ID survive restarts; different selection/registration/grant/generation cannot adopt. Ambiguous start/follow-up/pause/disconnect keeps reservation. Withdrawal retries cleanup until T3 confirms archived+no active run (lost reply checks saved title, project and issued branch; ambiguity keeps the reservation).
- `dev_thread_interrupt` w/ `retire`: retires writer (protects primary for other ticket). `dev_thread_organize`: pin/snooze/settle/archive (`workUnitId` for units; active primary blocked in In progress/Review even w/ `retire`; `retire: true` for superseded pre-Done). `dev_thread_group`: `project` ([project groups](dev-section.md#organizing-t3-sessions)), assign/create/clear. Dev Machines displays ticket writers only; Nessie cannot revoke OS Git creds; old threads blocked until original connection confirms archive; native starts use command receipt+server closure (missing heartbeat never releases).
- Host-confirmed pre-work refusal→fresh selection. Post-work move needs released reservation, same assignment, confirmed PR, independent branch+head read, target checkout containing commit (T3 starts isolated worktree from exact SHA; PR marker follows).
- For a pending request on any writer, use `dev_thread_coordinate` status, question, then decide or escalate. An ordinary writer gets a question queue on demand. Its sends and disclosure receipts remain independent of specialist coordination.
- `dev_thread_publish` (session ID, full head SHA): verifies repo ID, branch, publisher, PR (both refs, ticket, writer marker). On a stock route it links a PR the session opened while the session still works; opening one waits for a finished turn. The answer carries the host's current state (`state`, `draft`, `base`, `conflicts`), so an agent checks a linked PR by publishing its head again. 1 txn records head+claims POST. Definitive refusal→corrected request; post-dispatch reconciles on same host (repeat on lost reply). Changed head needs re-verify+invalidates review. Withdrawal can release archived Computer if publisher removed (unresolved pub blocks 2nd POST; read retried when publisher returns). Never merges/deploys.
- On a stock route the session may open the PR itself. Its first message carries the marker line for the description. Publishing then links that PR without a POST; when the line is missing, the refusal quotes it so the session can add it. If a stock session withdraws or releases before `dev_thread_publish` runs, withdrawal and replacement transfer (`reconcilePublication`, `verifiedTransfer`) reconcile any open, marker-bearing PR on the reserved branch via read-only GETs, backfill `pr_number`, `pr_head` and the active ticket's `pull_request_url`, and preserve the original PR marker across same-Computer and cross-Computer replacements. When a released writer has no verified PR on the host, replacement planning stays on its original Computer instead of redirecting via `prefer_available_computer` to a peer that cannot accept an unpublished transfer. A linked PR gets [repository feedback](../testing/repository-feedback-routing.md).
- GitHub repositories are read by numeric ID, so a rename or a move to another owner does not break running sessions. Webhook intake matches the same ID. The ticket keeps the name its webhook was connected under.
- Forgejo 15.0.12 [routes](https://codeberg.org/forgejo/forgejo/src/tag/v15.0.12/routers/api/v1/api.go): wildcard `/branches/*`, `/pulls/{base}/*`; encode segments separately keeping `/` in `nessie/<ticket>/<work>`; check returned head repo ID+ref (no fork spoof).
- `dev_thread_review`: independent T3 worktree at verified head (review-only); poll w/ same head. Verifies thread/run/policy/model/verdict before receipt. Review instructions alone do not enforce filesystem permissions. Repair push invalidates review; delivery gate accepts current native or T3 receipt.

## Linked builds

[Builderella revision bindings](../testing/builderella-builds.md#ticket-revision-bindings-and-trusted-checks): writer, work, assignment, generation, repo, exact published head. Controller proves result+snapshot; operator supplies source binding+check policy (writers cannot add either). Dev Work shows earlier receipts; forge checks/approvals stay independent.

## Recovery of PRs after a move

These agent-only checks reuse the ticket, Dev session and PR. Verify the assignment, grants, project,
repository ID and both Computers. A move receipt can locate a settled destination missing from the open
list. History alone grants no access. Keep private turns withheld. Stop on a hold, pending work, competing
writer, incompatible policy or unverified PR. Never replay a send or reuse approval after a head change.

- **Merged PR.** For one missing publication or a linked PR, call
  `dev_thread_publish({ sessionId, merged: true, pullRequestUrl, head })` with the final head. A personal
  assignment permits reconciliation only of the assignee’s own session. Verify the idle turn, publisher,
  repository ID (also after a rename), marker, branch, base and merge ancestry. Keep the earlier head.
  For a released writer, omit `settlementRef` to read evidence without changing the receipt.
- **Withheld turn.** Only a confirmed move during a send or a resumed follow-up permits a settlement
  decision. Read `imports: true` and confirm the exact `settlementRef` through `dev_thread_publish`.
  Recheck the assignment, credential, grants, links, moved turn, head, merge, open PRs and queues.
  When the destination already settled during an unconfirmed send, both the import check and the
  merge preview report `originalIdle`, `originalSettled`, `destinationIdle`, `destinationSettled` and
  `openBranchPullRequests`. Nessie checks both recent run lists, active turns, requests, thread waits
  and background work after verifying the PR. These facts cover session activity only. The ticket agent
  checks the scope of the merge and any holds before confirming. Settlement and withdrawal are recorded
  together. Delivery stays unknown. Never replay the send. The destination must match the Computer
  and platform pin. The origin may differ.
  No free slot is needed. Verify both ends. Defer archiving during holds or queued work.
- **Open follow-up.** For a released, settled original, inspect `dev_thread_read({ sessionId, imports: true })`.
  Verify one open PR, its head, the exact move and the idle destination. The assigned agent can reserve
  the same thread with `dev_thread_recover({ sessionId, importRef, followUp })`. Include the observed
  `reopenSettledAt` when reopening with organizing access. Preserve history. On a lost reply, reread
  `references: true` and inspect again. Never reopen twice, interrupt a reopened session or settle open work.
- **Superseded writer.** The hourly check flags an archived, unsettled predecessor. For a retired writer
  without a publication or a transferred-PR predecessor ([ticket-transfers.md](ticket-transfers.md)),
  verify its replacement, turn, queue, branch and closed PRs before
  `dev_thread_organize({ sessionId, action: 'settle', retire: true })`. Verify in T3.

## Settlement of verified copies

For a released writer whose original was settled after a confirmed merge, the assigned ticket agent reads
`dev_thread_read({ sessionId, imports: true })` and selects the verified idle copy. It requests settlement with
`dev_thread_recover({ sessionId, importRef, settleOnly: true })` using the original session ID and the copy's
current reference. If the reference is missing or invalid, read the imports again. Launch recovery uses separate fields.
The `importRef` UUID survives output redaction and identifies one observation. Nessie scans again and requires
exactly one match. It keeps the full verification fingerprint on the server and checks the assignment, turn and
access again before acting.
The sweep checks that fingerprint, merge, grants and idle state again before dispatch. Selection grants no transcript
access, sends no input and never counts as a settlement receipt. An ordinary read-only pin remains insufficient
for a private follow-up. A changed turn needs a fresh decision.

An external receipt records a past observation. Recheck copy and branch for later work.

For a transfer, [check and settle the earlier Computer](ticket-transfers.md) after the destination settles.

## Session access and waiting sessions

- Writers and reviewers start with full access up to the connection owner's grant. If T3 refuses that mode before launch, Nessie retries with approval required. A person can change the mode later; the reservation stays.
- Approval and secret prompts stay in T3. Only the eligible person can act. A private notice links the session. Never replace or interrupt a writer to bypass a prompt.
- Session logs count as output of the ticket's work channel. A run that reads the log can correct or replace the session when that channel is public within the ticket's project. Other channels cannot start or message the session from it.

## One controlling ticket per session

- Each ticket or work unit uses one session through merge. The ticket agent sends work with `dev_thread_send`, has that session start its reviewer, and reads back the result. `dev_thread_review` opens a separate reviewer only when delivery policy or a workflow requests one.
- A replacement uses the stopped session's worktree and branch on the same Computer and takes over its PR. It is told the worktree may hold unfinished work. If it was removed, T3 creates one from the base branch.
- The first message names the reserved branch. A branch switch keeps reads and messages available and returns a notice with both branches. Review and publication need the reserved branch.
- A session can start a turn without Nessie: background work ends, or a person writes in T3 Code. The record follows it (`followSession`), so the ticket agent can still read, steer, review and publish it, and is woken when that turn ends. A turn nobody wrote to keeps the audience of the turn before it. A turn somebody wrote to, and whatever carries on from it, stays in T3 Code: the agent gets a notice and asks the session with `dev_thread_send`. Coordinated sessions and workflow work units still answer only to the turn they asked for.
- A verified merge wakes active ticket work once per merge commit, including retired writers. Recheck sibling PRs against the new base. The sweep settles the idle bound writer and uses normal archive confirmation to free its slot. A hold, an active turn or a delivery policy prevents early settlement. Use `dev_thread_read` with `mergedEvidence: true` to check host evidence under the original ticket, project and workspace grants. Includes verified GitHub follow-ups on the same marked branch and ancestry at the observed base SHA. Verify the merged revision and acceptance criteria before Done. The ticket can still read its ended session under the original grant.
- **Switching provider/model and moving Computers.** `dev_thread_configure` calls T3 Code's `t3_thread_configure` on an idle session after verifying live `orchestrator_capabilities` (rejecting Fable, workflow work units, and unallowlisted providers on isolated routes) and updates `dev_ticket_writers` + `dev_thread_links`. If a session switches itself with `t3_thread_configure` (or in T3 Code), `followThreadConfig` syncs the allowed change on read, send, sweep, and PR feedback delivery so checks/comments keep flowing. `dev_thread_move` moves an active stock session to another granted Computer in the same team (preserving `sessionId`, branch, and PR) after verifying the source is idle and the branch is pushed. Configure separately after a handoff.
- **Imported sessions (agent tools only).** Inspect with `dev_thread_read({ sessionId, imports: true })`. Activity limits do not page imports. Check merged evidence separately. A registered destination needs current project and team access, the same owner and repository, an independent worktree, an exact move receipt or the server-imported launch and first reply from the archived writer, and an identified current turn. A branch alone never grants access. Only shareable turns and questions are visible. The agent can relink or request cleanup of a verified copy while its private history stays hidden. Select a verified idle copy with `dev_thread_recover({ sessionId, importRef })`. An ended session stays released. A move receipt or a writable branch match keeps the active reservation even after a log refresh. Nessie stores only fingerprints for this check. The reservation survives outages and parked work. A complete scan of the same T3 environment and project can clear it after the writer disappears, even if the original reopened. To check a removed Computer, restore the same T3 connection and project with current grants. Removed access does not prove that a writer stopped. The match alone never permits relinking. An unresolved move wakes the ticket agent once per observed change. An unrelated offline Computer alone cannot hold an ordinary archive. Launching a replacement still needs a complete check. Source settlement and destination settlement are separate receipts. Cleanup checks the merged PR, holds, grants, pending requests and background activity again, and reads back an uncertain settlement without repeating it.
- **Merged head changes.** On a released writer, publication with the exact final head or an attempted restart after a merge can return read-only host evidence. Verify base ancestry, ownership, the final revision and checks. This neither transfers a branch nor changes the historical head or gives a new commit an earlier review.
- Changing trigger instructions or signing in again as the same person keeps sessions running. Changes to the agent, channel, project, board, pickup or end rules, limits or model subscription stop them, as do revoking a tool grant or disabling the trigger. After a grant change retires a writer, `dev_thread_read` stays bound to the old grant, while `dev_thread_start` runs prior merge/import guards under current authority and takes over an open PR.

## Coordinated specialist turns

- UI/backend: CTO starts idle reserved writer w/ coordination option; assigned run owns it. UI: saved Fable specialist supplies 1 full HTML mockup; separate dev in T3 thread. Backend: starts w/ architect. CTO approves design/arch questions/tester cases in ticket work conversation; only approved items queue in order; results return via specialist assignment (original disclosure rules).
- `dev_thread_coordinate`: queue/results (`status` returns `agentCanDecide`, `approvalStatus` & `privateCardDelivered`, incl. closed/expired cards w/ `approvalId`, withholding question text/`requestId`/`questionDigest`). Classifier reviews T3 user-input requests (DB claim dedupes; 1 retry then human; keeps verified `questionDigest` if classifier fails on retry). High-confidence engineering verdict allows `question`/`decide`; else `escalate` (both verify read, pending request, turn & digest). Approvals/secrets/spend/scope go to owner.
- Activity logs status only (no question calls). Sends need project-shareable sources + outbound check; declare `sourceDelegationIds` (`[]` if none; Nessie checks reads+grants). Restart keeps reservation. Fable is design-only (not writer). Sweep reconciles turns (stopped stays stopped); retire needs archive+idle; model switch defers post-turn.

## Workflow work units

Reservation txn checks active assignment+run, team, canonical host, numeric repo ID, workspace, branch `nessie/<ticket>/<unit>`. Partial unique indexes guard unit+repo branch across all tickets. Reviewers take no writer slot. Unitless reservation (incl. ambiguous legacy) blocks all new units. New head/review never releases writer; legacy trigger's earlier end column cannot retire unit writer. Done ends assignment; sweep verifies archive before release. Withdrawal/revoked access/archival still stop work.

## Workflow requests and evidence

- v2 writer request binds assignment+responsible person on pinned install; per-unit branch+stable request key. Wakes ticket agent (only ordinary ticket tools start/recover/continue). Delivery receipt = wake; matching T3 turn = completion. Change request = new turn on original writer; lost reply reuses key+frozen selection.
- Review slots: request ID derived from run, unit, visit, scenario, head, participant→`dev_thread_review`. Verifies assignment/policy/head; freezes allowed model; separate worktree; cannot override a person's decision or the delivery policy.
- Repo feedback replaces CI observations for exact generation+head (partial withdraws prior CI success; new head clears prior unit evidence). Resume rechecks consumed results, reopens downstream if changed.
- Staging readiness: `stagingVersionUrl` on operator-approved dedicated workspace (public HTTPS, no creds/query/fragment); <=4 KiB JSON, no redirects, lowercase SHA `versionSha` + optional stable `deploymentId`. Unreadable/mismatch stays pending; workflow cannot supply URL or attest.
- WorkUnit owns pub claims, PR URLs, checks, delivery receipts (assignment = ticket-wide hold; unresolved pub blocks 2nd POST on unit; legacy unscoped keeps ticket lock). Review requests keyed by unit/generation/head (sibling push cannot rotate).

### Delegated approvals

An ordinary writer can resume behind a queued or cancelled message that never started.
Follow and wait on the confirmed active run. Read up to 1,000 local activity items back
to the recorded turn. Withhold private input, its continuations and unanchored turns.
Coordinated and workflow writers retain their turn.

Check up to eight direct reviewers among the 100 newest running or waiting project sessions.
For a waiting parent, match T3's pending child task to its visible origin. A finished writer
may have reviewers behind unstarted cancellations. Keep the true latest run ID. Active turns
omit the task list. Match the local delegation item to the visible active run and its encoded
command ID to the item, node and child. Withhold unproven approvals. Link verified reviewers
even behind a queue. A link alone never wakes the agent.

A child's pending approval wakes the ticket agent once, even with no parent requests. Reveal
only the parent; commands, titles and secrets stay in T3. Send one private card per writer turn
to the eligible connection owner using the saved web link or T3's hosted parent link. Both
writer modes work with the personal feed off; acknowledging executes nothing. Only the owner's
message-linked alert proves delivery (`privateCardDelivered` and `approvalStatus` in `dev_thread_coordinate` status).

Close cards on completion or supersession, including coordinated turns; keep them open on
inconclusive scans or unstarted follow-ups. Behind a cancelled queue, close and wake once on
complete idle evidence (queued/running entries block it). Proven failure stops a workflow unit;
cancellation never completes dependencies, undoes completion, or settles a ticket. An ordinary
idle writer with terminal runs and unstarted cancellations after its recorded turn may send,
publish open PRs, review, wait, and take PR feedback if that turn completed.

The machine-only `dev_thread_read` applies the same visibility checks as wakes. A positive result
includes `childApprovalPending: true` and a notice. A bounded or offline scan can miss requests.
Verify resolution in T3 before withdrawing one. Respect the Computer grant and never duplicate the notice.

## Session references and input signals

Machine-only extensions to the CTO’s ticket tools, Dev session status and private
approval delivery. No user controls.

- In live project setup, call `dev_t3_readiness` with `projectId`, `ticketStatus: true`, then `after`.
  Requires readiness, ticket and thread reads. Each page covers eight assignments and up to eight
  recent writers each under the requester’s own current grants and repository routes. Only board
  editors see this agent’s skipped starts. No T3 calls, session handles or control.
- Every writer has one controlling ticket. The agent can page through `dev_thread_read`
  with `references: true` and the returned `after`. This includes readable ended writers and concurrent work units. Each unit
  still requires its own live workflow authority.
  `dev_thread_organize` with `reference` or `unreference` pairs one owning session
  with another ticket for status only. Both assignments must be active under the same
  team agent, project, board, channel, trigger and authorizer. Assignment changes
  invalidate the reference. No copied turns, grant, duplicate billing or second writer.
- For released PR sessions the owning inventory returns `checkImports`. Inspect the
  original with `imports: true`. The sweep also checks sessions created before this
  feature. It records an opaque association for a uniquely verified outstanding copy,
  even a busy one. A fresh authorized inspection shows `previouslyLinked` on that copy.
  The association survives turn changes but cannot select a copy, prove settlement,
  reveal a route or replace a fresh `importRef`. Ticket links never prove identity or control.
- The Computer can monitor up to 64 registered parent threads independently of the
  personal feed. A new request sends the parent ID on a signed heartbeat. The API
  verifies the pairing, epoch, endpoint, assignment, grant and repository, advances only a
  matching status check and signals workers after commit. Claiming a signal starts a lease.
  A failed parent or reviewer read, a newer signal or a missing private card receipt keeps
  the check due. The reviewer scan reads up to four activity pages per child. At a limit,
  normal polling continues without a rapid retry and open alerts stay. No scan proves absence.
- Every check verifies the request and audience again in T3. Only a new eligible
  question needs classification. Jev receives the permitted question and structural
  status, never authority to grant a permission. The ticket agent resolves engineering
  choices. The connection owner retains protected approvals and secrets.

### Backfill an existing ticket inventory

If T3 moves a writer before Nessie receives a send result, the worker keeps the reservation.
It can follow the exact recorded move once both Computers confirm the handoff, the destination
is idle, and current access and ticket controls allow it. A branch match alone cannot resolve a send.
The old request key remains closed with delivery unknown. The new turn inherits no audience.
The assigned agent checks the ticket, PR and permitted evidence before continuing any missing
work, never replaying the old instruction.

The poll indexes direct children, including completed reviews, from a visible delegation and a
matching local T3 row. It stores scoped hashes without reading the review. A missing row proves nothing.
For active writers whose request cursor has advanced, ordinary checks also walk the project's
T3 directory one page at a time, looking up at most four missing delegation items on the parent
per check. Only a recorded project-visible turn can establish the link. This pass leaves the
request cursor, approval queue and settlement receipts alone. The verified links and next directory
position commit together. A worker restart resumes at that position. A different parent starts
at the first page. A completed pass becomes eligible again after an hour.
If a later turn lacks a project audience, check earlier reviews once the session
is idle or the turn has completed with only background monitors left. A pending
request, thread wait or other background work blocks this exception. Monitors
still prevent a completion wake or settlement. Each review needs its own
visible delegation. The later turn and any reviews it started stay private.

An early writer may hold a prior rule's revision. A released, archived writer without a PR
verifies delivery against the unchanged grant and a same-Computer replacement; a transferred-PR
predecessor verifies via its direct successor ([ticket-transfers.md](ticket-transfers.md)).
The inventory marks it `archiveOnly` and `statusOnly`: no transcript access, only explicit
retirement by settlement. Nessie rechecks archive, grant, replacement, holds and live T3 state.
T3 refuses to settle an archived thread. On an explicit settlement with
`retire:true`, Nessie records the verified identity, restores the idle thread,
settles it and archives it again. It rechecks the assignment, access, linked PRs,
run and pending work between changes. A pinned thread is left alone. If the
connection drops, the next check shows `retirementPending`. Repeat the same
decision only after rechecking the ticket. Each step is reserved before the
T3 call. A retry can confirm it and continue, but cannot repeat an ambiguous
command or undo a reopening. Respect a reversed step and check with the owner.
A replacement with the same verified grant can take over as proof. T3 can drop
closed links between steps. Nessie rechecks the current links and branch each
time and requires both archive and settlement on readback.

Only [repository feedback](../testing/repository-feedback-routing.md) may
reach a completed T3 turn waiting solely on its own open PR watch. The
watch still blocks review and settlement.

The repository monitor leaves its last claim on a writer after a successful
poll. For a confirmed merge, recovery locks the writer and checks the receipt
and pending feedback again. Selecting a moved session for settlement or
resuming a verified follow-up invalidates the old poll in that transaction.
The previous merge and reviews stay on the original writer. This is a
machine-only change to ticket recovery and the existing reminder.

For older records, use the [session history backfill](ticket-session-history.md).
Match the original ticket to verified handoffs and delegations. A name or branch
alone cannot prove a link. Backfilling history grants no control over a session.
