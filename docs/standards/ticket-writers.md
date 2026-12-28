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

- `dev_machines`: approved target, exact model/options (checks grants, placement, OS, tool labels, availability, live models, load, slots); suggests healthier equivalent (explicit reselect; never a Computer the run already tried for that ticket); approved alternatives only on confirmed exhaustion in cycle; unknown != quota proof; T3 snapshot final.
- Lost launch reply→pass `dev_machines` key to `dev_thread_recover` (seals request until T3 thread ID; drops after). Durable reservation+remote request ID survive restarts; different selection/registration/grant/generation cannot adopt. Ambiguous start/follow-up/pause/disconnect keeps reservation. Withdrawal retries cleanup until T3 confirms archived+no active run (lost reply checks saved title, project and issued branch; ambiguity keeps the reservation).
- `dev_thread_interrupt` w/ `retire`: retires writer (protects primary for other ticket). `dev_thread_organize`: pin/snooze/settle/archive (`workUnitId` for units; active primary blocked in In progress/Review even w/ `retire`; `retire: true` for superseded pre-Done). `dev_thread_group`: assign/create/clear. Dev Machines displays ticket writers only; Nessie cannot revoke OS Git creds; old threads blocked until original connection confirms archive; native starts use command receipt+server closure (missing heartbeat never releases).
- Host-confirmed pre-work refusal→fresh selection. Post-work move needs released reservation, same assignment, confirmed PR, independent branch+head read, target checkout containing commit (T3 starts isolated worktree from exact SHA; PR marker follows).
- For a pending request on any writer, use `dev_thread_coordinate` status, question, then decide or escalate. An ordinary writer gets a question queue on demand. Its sends and disclosure receipts remain independent of specialist coordination.
- `dev_thread_publish` (session ID, full head SHA): verifies repo ID, branch, publisher, PR (both refs, ticket, writer marker). On a stock route it links a PR the session opened while the session still works; opening one waits for a finished turn. The answer carries the host's current state (`state`, `draft`, `base`, `conflicts`), so an agent checks a linked PR by publishing its head again. 1 txn records head+claims POST. Definitive refusal→corrected request; post-dispatch reconciles on same host (repeat on lost reply). Changed head needs re-verify+invalidates review. Withdrawal can release archived Computer if publisher removed (unresolved pub blocks 2nd POST; read retried when publisher returns). Never merges/deploys.
- On a stock route the session may open the PR itself. Its first message carries the marker line for the description. Publishing then links that PR without a POST; when the line is missing, the refusal quotes it so the session can add it. A linked PR gets [repository feedback](../testing/repository-feedback-routing.md).
- GitHub repositories are read by numeric ID, so a rename or a move to another owner does not break running sessions. Webhook intake matches the same ID. The ticket keeps the name its webhook was connected under.
- Forgejo 15.0.12 [routes](https://codeberg.org/forgejo/forgejo/src/tag/v15.0.12/routers/api/v1/api.go): wildcard `/branches/*`, `/pulls/{base}/*`; encode segments separately keeping `/` in `nessie/<ticket>/<work>`; check returned head repo ID+ref (no fork spoof).
- `dev_thread_review`: independent T3 worktree at verified head (review-only); poll w/ same head. Verifies thread/run/policy/model/verdict before receipt. Review instructions alone do not enforce filesystem permissions. Repair push invalidates review; delivery gate accepts current native or T3 receipt.

## Linked builds

[Builderella revision bindings](../testing/builderella-builds.md#ticket-revision-bindings-and-trusted-checks): writer, work, assignment, generation, repo, exact published head. Controller proves result+snapshot; operator supplies source binding+check policy (writers cannot add either). Dev Work shows earlier receipts; forge checks/approvals stay independent.

## Recovery of PRs after a move

These recovery modes are agent-only operations on existing ticket tools. They use the same Dev session, ticket and PR surfaces. They never publish code, replay a send or grant access to private turns.

An exact T3 move can lead to a settled destination that is absent from the open-session list.
Check the recorded destination only after checking the current project, repository and grants
and excluding competing writers. A historical association cannot authorize this lookup.

- If an open follow-up still needs work, pass the full observed `followUp` to recovery.
  Its `reopenSettledAt` selects the exact settlement. Only the assigned agent with organizing
  access can reopen it. Reserve the same writer thread first. If the result is lost, read
  `references: true` and inspect again. A freshly verified open thread needs no second reopen.
- If the destination was already settled when a send went unconfirmed, inspect `imports: true`.
  Confirm the merged PR and absence of outstanding work on both Computers before returning
  `settlementRef` to `dev_thread_publish`. Read back the original settlement and both bindings.
  A receipt for an externally settled copy records the observed state, never a fictitious
  dispatch. Delivery of the original message remains unknown.
  The destination must match the ticket's Computer and platform. The origin may differ when
  retiring this move. Pauses and access checks still apply to both.
- If the writer was released before a retry, repeat the merged PR check without a
  `settlementRef`. For the recorded PR, `merged: true` now returns read-only evidence for
  the requested head. It cannot republish the PR, transfer a review or change the receipt.

- When a single unrecorded PR merged before the current writer could report it, use `dev_thread_publish({ sessionId, merged: true, pullRequestUrl, head })`. The active ticket run must match the assignment. A personal assignment permits reconciliation of the session that person started on their own ticket. Verify the idle turn, publisher, repository ID, marker, branch, base, final head and merge ancestry. Record evidence only. A withheld turn after a move that overtook a send or a resumed follow-up requires a separate decision, even if the PR was linked before the move. Use the same call with the linked PR and its verified final head, even when the original publication recorded an earlier head. Keep the earlier publication intact. Recheck the final head and merge against the repository before settlement. Later ticket turns follow their own audience and normal settlement rules. Return `settlementRef` without changing the merge record. Bind confirmation to the credential, assignment, grant, moved turn, links, head and merge. The worker verifies the same facts, current open PRs on the branch and outstanding T3 work before settling. A private turn outside this explicit move stays open. Never propagate the transcript audience through this decision.
- A released writer can be archived but unsettled. The inventory shows its last observed state to the owning ticket. The hourly check flags it if a later writer exists on that assignment. For a retired writer with no publication, use `dev_thread_organize({ sessionId, action: 'settle', retire: true })` only after verifying the replacement and absence of further work. Recheck the grant, turn, queue, branch and linked PRs. Other writers’ PRs can establish that a link closed, never that this writer delivered the change. Confirm settlement by reading T3 again.
- For a released writer with a settled original and a confirmed T3 move, `dev_thread_read({ sessionId, imports: true })` can report a single open `followUp`. The assigned agent may use `dev_thread_recover({ sessionId, importRef, followUp })` with the observed number and head. Recheck the move, idle destination, grants, exact PR and assignment. Reserve the existing session for that PR and keep the released record as history. No launch, command, review or transfer of transcript access occurs. A stale response requires a new inventory read.
- A pending question, hold, competing writer, incompatible policy or unverified PR prevents recovery. Never settle an open follow-up or reuse tests, reviews or delivery decisions from an earlier head. A changed repository name is acceptable only when the numeric GitHub identity is unchanged.

## Settlement of verified copies

For a released writer whose original was settled after a confirmed merge, the assigned ticket agent reads
`dev_thread_read({ sessionId, imports: true })` and selects the verified idle copy. It requests settlement with
`dev_thread_recover({ sessionId, importRef, settleOnly: true })` using the original session ID and the copy's
current reference. If the reference is missing or invalid, read the imports again. Launch recovery uses separate fields.
The tool returns a UUID in `importRef` so the agent can refer to a copy after output redaction. It identifies
one observation. Nessie scans again and requires exactly one match. It keeps the full verification fingerprint
on the server and checks the assignment, turn and access again before acting.
The sweep checks that fingerprint, merge, grants and idle state again before dispatch. Selection grants no transcript
access, sends no input and never counts as a settlement receipt. An ordinary read-only pin remains insufficient
for a private follow-up. A changed turn needs a fresh decision.

When a confirmed move overtakes a send and the destination is already settled, verify both ends before
recording the merge. The same transaction records the settlement and withdraws the writer. Delivery of the
old send remains unknown. This check needs no free session slot. The destination must still match the ticket
pin. Archiving waits through a hold or a queued turn and never interrupts a reopened destination.
An external settlement receipt is historical. Reading its reference checks the copy and branch again so a
later open PR or lost reply to a reopen request remains visible.

## Session access and waiting sessions

- Writers and reviewers start with full access up to the connection owner's grant. If T3 refuses that mode before launch, Nessie retries with approval required. A person can change the mode later without ending the reservation.
- Approval and secret prompts stay in T3. Only the eligible person can act. A private notice links the session. Never replace or interrupt a writer to bypass a prompt.
- Session logs count as output of the ticket's work channel. A run that reads the log can correct or replace the session when that channel is public within the ticket's project. Other channels cannot use that log to start or message the session.

## One controlling ticket per session

- Each ticket or work unit uses one session through merge. The ticket agent sends work with `dev_thread_send`, has that session start its reviewer, and reads back the result. `dev_thread_review` opens a separate reviewer only when delivery policy or a workflow requests one.
- A replacement uses the stopped session's worktree and branch on the same Computer and takes over its PR. It is told that the worktree may contain unfinished work. If the worktree was removed, T3 creates a fresh one from the base branch.
- The first message names the reserved branch. A branch switch keeps reads and messages available and returns a notice with both branches. Review and publication need the reserved branch.
- A session can start a turn without a message from Nessie: its background work ends, or a person writes to it in T3 Code. The record follows it (`followSession`), so the ticket agent can still read, steer, review and publish it, and is woken when that turn ends. A turn nobody wrote to keeps the audience of the turn before it. A turn somebody wrote to, and whatever carries on from it, stays in T3 Code: the agent gets a notice and asks the session with `dev_thread_send`. Coordinated sessions and workflow work units still answer only to the turn they asked for.
- A verified merge wakes active ticket work once per merge commit, including retired writers. Recheck sibling PRs against the new base. The sweep settles the idle bound writer and uses normal archive confirmation to free its slot. A hold, an active turn or a delivery policy prevents early settlement. Use `dev_thread_read` with `mergedEvidence: true` to check host evidence under the original ticket, project and workspace grants. Includes verified GitHub follow-ups on the same marked branch and ancestry at the observed base SHA. Verify the merged revision and acceptance criteria before Done. The ticket can still read its ended session under the original grant.
- **Switching provider/model and moving Computers.** `dev_thread_configure` calls T3 Code's `t3_thread_configure` on an idle session after verifying live `orchestrator_capabilities` (rejecting Fable, workflow work units, and unallowlisted providers on isolated routes) and updates `dev_ticket_writers` + `dev_thread_links`. If a session switches itself with `t3_thread_configure` (or in T3 Code), `followThreadConfig` syncs the allowed change on read, send, sweep, and PR feedback delivery so checks/comments keep flowing. `dev_thread_move` moves an active stock session to another granted Computer in the same team (preserving `sessionId`, branch, and PR) after verifying the source is idle and the branch is pushed. Configure separately after a handoff.
- **Imported sessions (agent tools only).** Inspect with `dev_thread_read({ sessionId, imports: true })`. Activity limits do not page imports. Check merged evidence separately. A registered destination needs current project and team access, the same owner and repository, an independent worktree, an exact move receipt or the server-imported launch and first reply from the archived writer, and an identified current turn. A branch alone never grants access. Only shareable turns and questions are visible. The agent can relink or request cleanup of a verified copy while its private history stays hidden. Select a verified idle copy with `dev_thread_recover({ sessionId, importRef })`. An ended session stays released. A move receipt or a writable branch match keeps the active reservation even after a log refresh. Nessie stores only fingerprints for this check. The reservation survives outages and parked work. A complete scan of the same T3 environment and project can clear it after the writer disappears, even if the original reopened. If a Computer was removed, restore the same T3 connection and project with current grants to check it. Removing access does not prove that a writer stopped. The match alone never permits relinking. An unresolved move wakes the ticket agent once per observed change. An unrelated offline Computer alone cannot hold an ordinary archive. Launching a replacement still needs a complete check. Source settlement and destination settlement are separate receipts. Cleanup checks the merged PR, holds, grants, pending requests and background activity again, and reads back an uncertain settlement without repeating it.
- **Merged head changes.** On a released writer, publication with the exact final head or an attempted restart after a merge can return read-only host evidence. Verify base ancestry, ownership, the final revision and checks. This neither transfers a branch nor changes the historical head or gives a new commit an earlier review.
- Changing trigger instructions or signing in again as the same person keeps sessions running. Changes to the agent, channel, project, board, pickup or end rules, limits or model subscription stop them, as do revoking a tool grant or disabling the trigger.

## Coordinated specialist turns

- UI/backend: CTO starts idle reserved writer w/ coordination option; assigned run owns it. UI: saved Fable specialist supplies 1 full HTML mockup; separate dev in T3 thread. Backend: starts w/ architect. CTO approves design/arch questions/tester cases in ticket work conversation; only approved items queue in order; results return via specialist assignment (original disclosure rules).
- `dev_thread_coordinate`: queue/results. Separate classifier reviews new T3 user-input requests (DB claim prevents duplicate; 1 delayed retry then escalate to person). High-confidence engineering verdict only allows `question`/`decide`; else `escalate` to owner (both require reading question in current run + rechecking pending request/turn/content digest). Approvals/secrets/spending/scope go straight to person.
- Ticket activity shows request status (omits question tool activity). Launches/sends need sources shareable w/ project audience + outbound-check evidence. Declare `sourceDelegationId` in `sourceDelegationIds` (`[]` if none); Nessie verifies CTO read each + current grants through derived results pre-release/delivery. Restart keeps reservation. Fable reserved for design (excluded from T3/native writer pick). Sweep reconciles claimed turn pre-next (stopped stays stopped); retire releases after T3 archive+no active run; transport defers post-turn model change (keeps writer+receipt).

## Workflow work units

Reservation txn checks active assignment+run, team, canonical host, numeric repo ID, workspace, branch `nessie/<ticket>/<unit>`. Partial unique indexes guard unit+repo branch across all tickets. Reviewers take no writer slot. Unitless reservation (incl. ambiguous legacy) blocks all new units. New head/review never releases writer; legacy trigger's earlier end column cannot retire unit writer. Done ends assignment; sweep verifies archive before release. Withdrawal/revoked access/archival still stop work.

## Workflow requests and evidence

- v2 writer request binds assignment+responsible person on pinned install; per-unit branch+stable request key. Wakes ticket agent (only ordinary ticket tools start/recover/continue). Delivery receipt = wake; matching T3 turn = completion. Change request = new turn on original writer; lost reply reuses key+frozen selection.
- Review slots: request ID derived from run, unit, visit, scenario, head, participant→`dev_thread_review`. Verifies assignment/policy/head; freezes allowed model; separate worktree; cannot override a person's decision or the delivery policy.
- Repo feedback replaces CI observations for exact generation+head (partial withdraws prior CI success; new head clears prior unit evidence). Resume rechecks consumed results, reopens downstream if changed.
- Staging readiness: `stagingVersionUrl` on operator-approved dedicated workspace (public HTTPS, no creds/query/fragment); <=4 KiB JSON, no redirects, lowercase SHA `versionSha` + optional stable `deploymentId`. Unreadable/mismatch stays pending; workflow cannot supply URL or attest.
- WorkUnit owns pub claims, PR URLs, checks, delivery receipts (assignment = ticket-wide hold; unresolved pub blocks 2nd POST on unit; legacy unscoped keeps ticket lock). Review requests keyed by unit/generation/head (sibling push cannot rotate).

### Delegated approvals

During a visible ticket turn or while its delegated work is still running, check up to eight direct subagents among the newest 100 running or waiting
project sessions. When the parent is waiting, require T3's pending subagent task to name the child and the visible
parent run that started it. T3 omits this list during an active run. For a blocking delegation, fetch the exact
local activity item on the parent before reading the child. Its run must match the visible active run, and its
item ID, subagent node and child thread must carry the same encoded delegation command ID.
Withhold approvals if that proof is missing, ambiguous or points to an earlier turn.
A pending approval on the child's active turn wakes the assigned ticket agent once, even when
the parent reports no requests. The wake contains only the parent session reference. Commands, child titles and
secrets stay in T3. The question queue groups these approvals by writer and parent turn. It routes one private
card to the eligible T3 connection owner using the existing coding decision alert. The card uses the latest saved
web link or T3's hosted link for the bound environment and parent thread. Both ordinary and coordinated writers
can reach the owner with the personal session feed disabled. An acknowledgement never runs a command.
Check `privateCardDelivered` in `dev_thread_coordinate` status. Only a message linked to the owner's alert
confirms delivery. A request ID alone leaves delivery unconfirmed. A finished or superseded turn closes any
pending card, even if a coordinated writer cannot follow the new run. A queued follow-up can be cancelled
before it starts. Keep checking the visible active turn for new approvals while the follow-up waits.
An unstarted follow-up or an inconclusive scan leaves the current card open.

The ticket agent can recheck with `dev_thread_read` (machine-only). A positive observation returns
`childApprovalPending: true` and a notice. The same visibility check applies on reads and wakes.
A missing flag cannot confirm resolution because the scan is bounded and Computers can go offline.
Verify the outcome in T3 before withdrawing the request. Do not repeat the private notice. Respect the scope of the grant on that Computer.

## Session references and input signals

These are machine-only extensions to the CTO’s existing ticket tools, Dev session
status and private approval delivery. They introduce no separate user controls.

- For a project audit in an authorized live setup conversation, pass `projectId`
  and `ticketStatus: true` to `dev_t3_readiness`. Follow `after`. The caller needs
  ticket read, thread read and readiness. The report covers up to eight visible
  assignments per page and the eight newest T3 writer records per active assignment.
  Only records under the requester's own current grants and ticket repository
  routes can appear. The read makes no T3 calls, returns no session handles and
  grants no access to transcripts, approvals or ticket operations. A board editor
  can also see the last skipped start for this agent. Scope follows setup rules.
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
  even while that copy is busy. A fresh authorized inspection shows `previouslyLinked`
  on the same copy. The association survives turn changes but cannot select a copy,
  prove settlement, reveal a route or substitute for a fresh `importRef`. Ticket
  links help people find the session. They never prove identity or control.
- The Computer can monitor up to 64 registered parent threads independently of the
  personal feed. A new request sends the parent ID on a signed heartbeat. The API
  verifies the pairing, epoch, endpoint, assignment, grant and repository, advances only a
  matching status check and signals workers after commit. Claiming a signal starts
  a lease. A failed parent or reviewer read, a newer signal or a missing private
  card receipt keeps the check due. The reviewer scan reads up to four activity
  pages per child. Reaching a configured limit leaves normal polling in place
  without forcing a rapid retry or closing an existing alert. No scan proves absence.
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
work. Never replay the old instruction.

The ticket poll records a delegation in the same project when T3 confirms both the visible
parent turn and the direct child. A completed review can appear in the parent activity before
the first poll. The worker checks the local list for that exact delegation without opening the
review transcript. The index stores scoped identifiers as hashes and conveys no control.
An incomplete list or an absent row cannot establish that no other work exists.

Before replacing a verified Computer binding, Nessie records the original and destination
in the same transaction. Later moves keep the earlier parent. The operator import below fills
older gaps and is machine-only. Read the selected project's active, settled and archived T3 sessions.
Match the Computer, remote project and thread to the original ticket writer. Follow exact move receipts
and direct delegation parents, including cross-Computer delegations. Check completed standalone work
against its original brief or the PRs it actually handled. A shared review can have several references.
Do not infer a link from a name or branch. Hold out any uncertain match.

Build the workspace packages and set `DATABASE_URL` for the migrated database.
Feed one JSON object on stdin to `pnpm --filter @nessie/worker exec tsx scripts/backfill-ticket-sessions.ts`
after the migration. Supply `organizationId`, `teamId`, `projectId`, `boardId` and up to 5,000 `observations`.
Each observation contains the Nessie `taskId`, the T3 `environmentId`, `projectId` and `threadId`,
`source` (writer, import, child or historical), `writerId` (nullable Nessie writer UUID), `pr`
(nullable number), `settled` (boolean) and `parent` (null or the immediate T3 environmentId and threadId).
Include all ancestors per ticket. A session with no writer must already be settled.
A verified move records the prior binding and the destination before updating the live link.
A later inventory can start at that destination, even after another move. Nessie keeps the
first parent. Only an actual binding can establish such a root or confirm a same-Computer move.
For writer-backed entries, a changed PR number does not change the session's identity.
Independent historical links still require their original PR evidence.

Review the dry-run counts, then add `--apply` to record the same input. Repeat the dry run and verify
zero remaining. Conflicts roll back the batch. Keep the input private. Only scoped fingerprints and
relationships survive. A freshly authorized import lookup can label a matching prior link. The inventory
cannot start a writer, release one, certify a settlement or reveal any private turns.
