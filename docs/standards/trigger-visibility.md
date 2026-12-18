# Trigger visibility — a trigger is one person's or the team's, and its runs get that access

Authoritative standard. `AGENTS.md` carries the one-line signpost and points
here; **this file is the rule.**

Every agent trigger is **private** or **team-wide**. The word decides two
things at once, and they never come apart:

| | Private | Team-wide |
| --- | --- | --- |
| Who can see it | Its owner, subject to the surface's role and team gates. | Readers admitted by that trigger's existing role and team gates. The Admin inventory requires an organisation owner or admin. On an ordinary agent's trigger list an owner or admin reads every one; any other person, in their own session, reads the ones in their own DM with the agent ([A DM's person](#a-dms-person)); a token, an agent and MCP that are not a manager are refused. |
| Who its automatic runs act as | Its owner (`effectiveUserId`). | The agent. Sentry webhooks and workflow triggers use the authority described below. |
| Who an ordinary **Run now** acts as | The owner who pressed **Run now**. | The agent in the selected team. Trigger detail shows this beside the action, and the delivery records who pressed it. |
| What the agent can reach in such a run | The owner's access is the starting point. Agent tool policy, grants, provider scopes, live authority and destination disclosure rules still apply. | The agent's access in the selected team, including the documents of channels it is bound to, organisation-wide spaces in its scope, its own documents home and explicit grants. |
| Who pays for an ordinary agent schedule | Its owner. | The person who armed it (`authorizerOrigin`). |

A private trigger's owner is the only person eligible to manage or fire it.
The existing action gates still apply. Team-wide triggers keep their existing
action gates, including target access and agent invocation policy for a manual
fire.

## The answer is derived, not stored

A trigger is private exactly when it carries a person: the `createdByUserId`
its fires act as, stamped with its `launchOrigin` by the server and never given
by a client (`trigger-config-identity.ts`). There is no `visibility` column.

- A second stored fact could disagree with the identity a fire really uses. A
  trigger that reads as team-wide while running as somebody is the failure this
  standard exists to prevent, so the two cannot be told apart by construction.
- Existing trigger visibility is derived from the saved identity. A schedule
  that already carries its creator reads as theirs at once.

The rule is written twice in `packages/db/src/trigger-visibility.ts`,
once for a row in hand (`triggerVisibilityOf`, `privateTriggerOwnerOf`,
`isTriggerVisibleTo`) and once for the database (`teamTriggerWhere`,
`visibleTriggerWhere`), because a list filters on the server. The database arm
is written as the cases that make a trigger the team's, never as `NOT` over the
private one: a JSON path comparison answers NULL for a key that is not there,
and a row the database cannot decide would be shown to nobody.
`test/trigger-visibility-db.test.ts` holds both to one table of row shapes.

Two kinds of row carry a person and are still the team's:

- **A Sentry webhook** replays its installer to reach the project its issues go
  to, and files them for everybody
  ([Sentry issue triage](sentry-issue-triage.md)).
- **A workflow's trigger** belongs to the team its installation is in. The event worker locks the active installation and checks its organisation, team, project and channel against the matched destination before it records a delivery.

A `createdByUserId` that is not a readable user id makes the trigger private
and nobody's: it is hidden from everyone rather than shown to all, and its fire
fails closed (`resolveTriggerExecutionOrigin`).

## Who chooses

`resolveTriggerVisibility` decides what a create or a save is. Asking for the
other one is refused on `visibility` with a sentence, never silently changed.

- **A person chooses** on a shared agent, for `manual`, `scheduled`,
  `interval`, a generic `webhook` and an open `event`.
- **Left out**, a schedule or interval starts private. A generic webhook,
  open event or manual trigger starts team-wide (`defaultTriggerVisibility`).
- **Always private:** every trigger of the Personal Assistant, which acts for
  its person ([personal assistant tools](personal-assistant-tools.md)), and
  every chosen-type trigger of a private agent, which is its owner's alone
  ([agent ownership](agent-ownership.md)).
- **Always team-wide:** `ticket_changed`, `document_changed`, a catalogue
  event and a Sentry webhook. Ticket, document and catalogue triggers use
  their own authority models ([ticket work](ticket-work.md),
  [document triggers](document-triggers.md), [internal events](internal-events.md)).
  Sentry checks its authoriser's access to the destination project.
  The type decides before the agent does: a private agent's ticket trigger
  still runs as the agent.
- **An email trigger** stays with the person whose mail it answers
  ([email triggers](email-triggers.md)); its visibility is not changed.

## Creating and changing one

`createAgentTrigger` captures one live session and stamps it by visibility:
`createdByUserId` with `launchOrigin` for a private trigger, `authorizerOrigin`
for a team-wide one. `POST /api/v1/workflows/agents/:agentId/triggers` takes
`visibility`; the record every surface reads carries it.

`PUT /api/v1/workflows/triggers/:triggerId` with `visibility` changes whose the trigger is
(`changeTriggerVisibility`). A visibility-only change preserves its timing
and health state, including completed one-off schedules.

- **Made private**, it carries the person who made it so, from their own live
  session. It becomes theirs and stops being read by anybody else. A schedule
  they take themself is stamped with their approval of its instructions and
  destination ([carried reads](clients-crm-records.md#reads)).
- **A generic webhook made private** gets a new API key. For unsigned requests,
  configure the new key on the intended sender. For signed requests, supply
  a different `webhookSigningSecret` when saving and configure it on the
  sender. The previous credentials stop working.
- **Made team-wide**, it carries nobody. The person who made it so becomes its
  payer, and the approval of the person it carried goes with them.
- Only its owner reaches a private trigger, so only its owner can give it to
  the team. Anybody who can change a team-wide one can take it for themself,
  which is what deleting it and making a private one would do.
- The change needs a person: a token or an unattended agent is refused. It is
  audited as `trigger.updated` with the new `visibility`.

Each delivery keeps the audience it had when it was recorded. Sharing a trigger
keeps its earlier private payloads and run links visible only to their original
owner, while that owner can still open the trigger. History, its counts, run
activity and a replayed Run request all check that audience. Legacy receipts
with a provable audience keep it. Receipts whose audience cannot be recovered
stay hidden.

Health alerts for a private trigger go only to its owner, including on a shared
agent. Delivery and the bell recheck who may read the trigger. A queued alert
from before an ownership change expires with that authorization.

## Firing

Every unattended fire builds its identity in one place,
`resolveTriggerExecutionOrigin`, from what the trigger carries.

- **Private:** the existing admission, unchanged and now on every type. The
  owner's organisation, team and UOA authority are re-proved at dispatch and
  again when the queued run starts, and they must still be a member of the
  target channel (`assertTriggerRunAdmission`). A lost authority stops the
  trigger with a health reason and its remedy.
- **Team-wide schedule:** it runs as the agent with `authorizerOrigin` as its
  payer. Dispatch asks whether the payer may still authorize the team's
  automation; if not, the schedule moves to `needs_reauthorization` rather than
  queueing a run each occurrence that can never start. **Reauthorize**
  refreshes the payer. The person who armed it does that themself; an
  organisation owner or admin in the same team uses **Reauthorize** on the
  trigger's detail page, then **Take over and reauthorize** when prompted.
  That changes who authorises and pays for the schedule. Its automatic runs
  continue using the agent's access.
- **Recurring cron agent runs:** once a later occurrence is due in the configured
  timezone, a wholly missed occurrence records a skip with no new run.
  An already-admitted occurrence keeps its original delivery and is eligible
  for recovery once under current authority. Fixed-delay intervals calculate
  their next time from the scheduler's dispatch time when overdue.
- **Team-wide webhook and event:** hosted dispatch checks the payer's standing
  before queueing. Run startup verifies that standing again through
  `prepareConfiguredMachineAuthority`.
- An open event uses its original acceptance time. A visibility change
  disqualifies events already queued for that trigger. Each matching trigger
  gets the event's own receipt key, including events published without a caller
  key, and a terminal failure in one match leaves the other matches eligible.
- **A press of Run now** (`POST /api/v1/workflows/triggers/:triggerId/fire`) checks the signed-in person's
  access to the trigger, target and agent. An ordinary team-wide rule runs as
  its agent, including after a busy conversation drains. The delivery records
  the clicker's selected team and stable identity separately from the agent and
  configured payer. The worker rechecks authority on each attempt. Repeating
  the request with the same idempotency key reuses the occurrence. On a private
  rule only its owner can press Run now and the run uses that owner's access.

For an ordinary agent rule, the server writes `manualAuthority` on the delivery.
`invokerOrigin.userId` identifies the person who clicked. On hosted teams
`invokerOrigin.uoaIdentity.subject` is their stable SSO subject. The origin
also records the selected organisation and team. `agentId` identifies the target
agent, `configuredByUserId` records the saved author when known, and
`authorizerOrigin` records the team rule's payer. Clients cannot supply this
receipt through the fire payload. A pending kickoff and its eventual run share
the same `triggerDeliveryId`. Historical deliveries have no inferred invoker.

The worker checks the agent's current project against its organisation and
selected team, then locks the saved destination and its agent binding. A
project-bound agent can therefore run when its authority receipt omits the
session project. Moving the agent's project outside that team, removing the
room binding or revoking the clicker's invoke permission stops execution.

When the conversation is busy, each trigger delivery waits its turn and runs
with its own kickoff, delivery and captured authority. Consecutive ordinary
conversation turns still drain together in arrival order.

Scheduled reads of client records require a private schedule, its owner's
approval of the current work and destination, and the existing Clients access
rules ([Clients reads](clients-crm-records.md#reads)).

## Where it shows

- **The editor** (`TriggerVisibilityField`) asks "Who it is for" with Private
  and Team-wide, where the person chooses, and says under the choice what the
  picked one gives the agent. It is not shown on the Personal Assistant, a
  private agent or a fixed type.
- **Lists** mark a private trigger with a lock chip
  (`TriggerVisibilityPill`): on the Schedules and triggers page always, on a
  shared agent's Triggers panel among the team's. The trigger's page states it
  as a fact.
- **Every list and gate filters:** `agentTriggerHolderWhere`,
  `isAgentTriggerAccessibleToActor` and `triggerIndexWhere` compose
  `visibleTriggerWhere` with the viewer. A caller that names no viewer reads
  the team's alone, so a forgotten argument fails closed.
- **Agent tools:** In a shared conversation, list and change team-wide triggers.
  Open your private conversation with Agent Designer to manage your private
  triggers or to change who an eligible trigger belongs to. Creation and changes
  of scope need your own live turn. Create, list and update show the saved scope
  and a link to the trigger. `schedule_task` still creates a task for the person
  who asked.
- **MCP:** Trigger records carry their saved `visibility` and a link to their
  page. Open that page in Nessie to change the visibility of an existing trigger.
- **Agent packages and the Agent Store** carry the team's schedules and the
  downloader's or publisher's own, never another person's
  ([agent templates](agent-templates.md), [Agent Store](agent-store.md)).

A dashboard's schedules are the exception this standard leaves alone: they are
shown with their dashboard to whoever may view it
([dashboard authoring](../dashboard-designer.md)).

Admin › Security shows the team's trigger activity in the audit list, entry
pages, totals and CSV. An entry about a private trigger stays out of those
views, including a change between private and team-wide. An older entry can
appear when its trigger is known to be team-wide. The integrity check still
verifies every signed entry in the organisation, including private activity.

## What changed for triggers that already existed

A schedule or interval created by a person carries them, so it is now private.
Its creator can see it through the surfaces they already have permission to
use, including the agent tools and the Admin lists for owners and admins.
Its runs continue as that person. An owner who can edit it can make it
team-wide for a team routine. Webhook, event, manual, ticket and document
triggers keep their existing classifications.

## A DM's person

A person who is not an organisation owner or admin reads an agent's triggers
through one rule, `ownDirectRoomTriggerHolder`
(`api/src/services/direct-room-trigger-read.ts`). It applies only to the
person's own session (`isPersonsOwnSession`: not a bearer token, a paired agent
or MCP client, a voice credential, a site-agent host, a machine or a delegated
identity), and only in their own live DM with the agent in their selected team,
as `loadViewerDirectRoom` decides it. There they read the triggers they set up
(`triggerSetUpByWhere`) whose target is that DM. Owning the room is the
admission, so a shared agent's DM, a private agent's home and a global agent's
home all qualify; the Personal Assistant keeps its own arm. Each type keeps its
own read rule on top: a ticket trigger needs its board to be editable by them
now (`canEditTicketTriggerBoard`), and a mailbox rule needs its mailbox rule.

When the selected team has closed Admin to a person, including a project
guest, the section hook admits only their own signed-in session on the five
DM reads. Their DM and Personal Assistant rules still apply, including the
live mailbox grant for an email rule. The DM link opens that one read-only
trigger page and its history. Back leads to Channels when the list is closed. The exception
never grants access to trigger management, repository feedback or delivery
evidence. Setting up email from a conversation also requires Communications.

The agent's Triggers tab, its Done list, its activity and the trigger's own
page (`GET /api/v1/workflows/triggers/:triggerId` and its history) all admit
through that function, so the tab and the page agree row by row. It never
widens what an owner, an admin or the Personal Assistant's person reads. A
trigger they set up in a project room they are in is not read this way. MCP
(`nessie_agent_triggers_list` and its neighbours) keeps the manager-only rule.
`api/test/agent-dm-trigger-read-routes-db.test.ts` holds it.

## Tests that hold these rules

`pnpm exec turbo run test:trigger-visibility --concurrency=1` on
`@nessie/team-admin`, `@nessie/api`, `@nessie/worker` and `@nessie/admin`, with
a migrated `DATABASE_URL` exported:

- `packages/team-admin/test/trigger-visibility-db.test.ts`: the row and
  database rules over every shape, who chooses, and the agent's list.
- `api/test/trigger-visibility-routes.test.ts`: what a create stamps, that
  every door answers somebody else's private trigger as not found, whose
  identity the queued run carries, and what a change of visibility moves.
- `api/test/fixtures/manual-team-trigger.ts`, exercised by the route suite above:
  the signed-in fixture user can invoke a team rule. The worker's document tool
  reads a team page and refuses both people's private pages. The page REST handler
  is also exercised with an agent context supplied at its admission boundary.
  Independent bearer-authenticated REST verification for that agent remains open:
  ordinary REST sessions identify a person, and the connected-program credential
  is scoped to MCP and represents its authorizing person.
- `worker/src/control/trigger-identity.test.ts`: the execution origin of a
  private trigger of each type and of a team-wide schedule.
- `worker/test/db/trigger-resource-permissions.test.ts` compares the signed-in
  member's page GET with the worker's `kb_page_read` on the same restricted
  and shared pages. Each schedule, webhook and open event gets separate runs
  and delivery receipts for a granted member, a member whose grant was removed
  after queueing, and the team agent. Webhook and event requests pass through
  Fastify and write real dispatch jobs. The test calls the worker dispatchers
  with those rows and invokes the read tool with the stored run payload.
  It also counts private attachment storage opens. The busy-thread case checks
  FIFO delivery and conversation batching.

  The autonomous run carries the team agent's ID with no effective user.
  Page GET accepts a human session. The global auth hook confines paired-agent
  bearers to MCP, where `verifyAgentAccessCredential` identifies the granting
  human. Neither endpoint currently offers an authenticated page read as this
  autonomous agent. Its shared-page read and private-page refusal are worker
  checks. The fixture uses local membership and does not exercise hosted UOA,
  queue leasing or a model-driven conversation.

- `worker/test/db/designer-agent-placement.test.ts`: live visibility changes
  in Agent Designer and private trigger filtering in a shared project room.
- `api/test/mcp-agent-edit-tools.test.ts`: MCP visibility refusal, schema
  discovery and structured trigger receipts.
- `admin/test/trigger-visibility.test.ts`: when the editor asks and what it
  posts.

`pnpm --filter @nessie/admin test:e2e:trigger-visibility` is the local,
headless journey (never CI). It drives the real editor and a shared agent's
Triggers panel over a stubbed transport at 1280 and 390 px: the default for
each type, that a pick survives a change of type, what a create and an edit
post, that the Personal Assistant and a private agent are not asked, and the
private mark in the list. Its screenshots land in
`e2e/screenshots/agent-triggers/` as `visibility-*.png`.

## Weekly personal calendar count

Open an active private weekly schedule that targets a protected standard channel in your selected team. With a personal Nessie calendar, an explicit time zone and a single weekly time, its detail page offers **Post my weekly calendar count**. The switch replaces the scheduled agent run with a count. Withdrawal stops subsequent occurrences and any count still being prepared when the withdrawal commits. The scheduler locks the exact grant after reading the count and holds it through publication. A replacement grant cannot authorize a count read under the withdrawn grant. If the scheduler resumes after a later weekly occurrence is due, it skips elapsed occurrences that have no delivery. The current week remains eligible. Recovery of an already committed delivery preserves its receipt and post. After editing or pausing the task, grant permission again for the current definition.

The signed-in owner reviews the proposed operation with `GET /api/v1/workflows/triggers/:triggerId/weekly-projection`. A POST to the same route carries `{ authorize, expectedScope }` from that review. The opaque token covers the exact rule revision, principal, calendar, channel, thread, operation, cadence and previous grant. Set up a new schedule to resume an ordinary scheduled agent run.

The scheduler counts only starts on the saved personal calendar in the half-open interval from 168 hours before the scheduled occurrence to the occurrence itself. The shared message contains the decimal count. Channel members can find and quote the copy within its audience after withdrawal, including if nobody opened it before withdrawal. Calendar access still follows the calendar's own rules. Changing channel visibility ends the grant, even if the channel later returns to Protected. A committed count uses ordinary channel search, preview and retention. Only the private delivery receipt links it to the grant. The message, publishing outbox and delivery receipt commit together. Delivery history identifies the original message on replay.

## Manual team trigger verification on Minis, 10 December 2026

The comparison seeded two people and a team agent in an isolated, migrated
PGlite database. Both sides used the same Fastify fire route, busy thread and
Prisma drain. Only the dispatch implementation changed.

| Dispatch revision | Drained run ID | Effective actor | Saved payer | Recorded clicker |
| --- | --- | --- | --- | --- |
| `a8aa75e0ba` | `b4d3ef31-9ac1-4dcd-b80d-a5a3d0926756` | Clicker | Absent from job | Absent from delivery |
| `640d191a03` | `019a8447-f962-4052-9780-8a74ff776b7b` | Team agent | Rule's authorizer | Clicker's local user ID |

The complete route test at `640d191a03` passed with zero skips. An unauthorized
click added zero deliveries, pending messages, runs or jobs. Replaying the
returned key resolved to the original delivery. After the drain, the worker
read the shared page and denied both private reads. The independent agent
context and the queued agent context produced HTTP 200 on the shared page and
403 on each private page at the REST handler. Revoking the clicker's invoke
permission cancelled admission on the next worker check. The private rule
queued its owner as the actor.

To run the committed suite in a prepared worktree, set `DATABASE_URL` to a
migrated synthetic database and run
`pnpm --dir api exec node --test --import tsx test/trigger-visibility-routes.test.ts`.
The Minis run used a source bundle and a 60-second fixture transaction timeout
for local PGlite page indexing. Browser sign-in, a hosted SSO round trip and
model inference were outside this run.

The optional normal-worker check uses the same route suite with
`NESSIE_MANUAL_TRIGGER_WORKER_FIXTURE=1`, a disposable PostgreSQL database
on loopback and the calibrated `scripts/agent-permissions/loopback-only.cjs`
preloader. It starts the scripted room harness before importing the API and
worker, which capture their model configuration at module load. It checks the
team's implicit Low-tier model, observes the executor turn at the local HTTP
sink and verifies the bound agent posted the scripted reply. A second Run now
targets the same agent and room. Removing the room binding after admission
must leave that run cancelled before it starts, with zero sink requests and
no new assistant reply. The regular
route suite exercises admission and resource reads without starting a model
transport. An earlier unguarded HTTP 401 is excluded from execution evidence.

## Project repository senders

The home is **Automations → Triggers**. Choose Webhook → GitHub / Forgejo to
open the selected agent's Local apps launcher from a live project channel.
Private conversations and non-project channels have no setup link. The reply
thread replaces the launcher in history so Back skips the setup prompt.
The Computer owner confirms the launch and replies personally in its reply
thread after the agent responds. Only that reply combines a fresh Computer
binding under the lease with project-operator authority. The server-authored
launch itself and ordinary top-level channel posts cannot set up a sender.
The requester needs project access, organisation
owner or administrator rights, and an agent with Project operator and a live
Computer grant. The agent must be bound to the destination channel. Issue
import and T3 PR tools are independent.

The Computer owner adds a stdio app named `nessie-repository` in Local apps.
Use an installed worker build with its workspace dependencies. Set the command
to the following argv, replacing the paths, the public API origin and the exact
repository URLs. Only list repositories the owner permits this app to manage.

```text
node /absolute/path/worker/dist/repository-hooks/local-app.js https://api.nessie.works https://github.com/owner/repo https://forge.example/owner/repo
```

Grant the local-apps tool pair and approve the Computer revision. Sign in on
that Computer using `gh auth login` for GitHub. Forgejo requires an application
token with repository webhook permissions. Store it on the Computer with
`fj auth add-token --host <instance>` using private stdin. The app accepts only
`Application` entries and does not refresh OAuth logins. It calls `gh api`
with writes on stdin. For Forgejo it uses the matching host in the CLI's
`keys.json` and calls the HTTPS instance API without redirects. For a custom
CLI location set `FJ_KEYS_FILE` on the Computer to the file path. Never paste
a token, signing secret, or raw CLI result into the conversation.

In that live project reply use `agent_trigger_create` with `type: webhook`,
`agentId`, `targetChannelId` and only `config.repository`. Supply `provider`
(`github` or `forgejo`), `host`, `repository` (owner/name), `pr` (number),
`ticketId` and, with several Computers, `executorId`. A signed test can only
record a receipt for a live destination. It never starts a run. Check
`agent_trigger_list` or the linked delivery history. A ping verifies the
sender. Only matching PR or head events count towards observed coverage.
Use `agent_trigger_update` with `enabled: true` or Resume after verification.

The source receives pull request events for the entire repository. The selected
PR and head only determine which events demonstrate coverage. A review,
comment or check for another PR can appear in the same project's bounded
history. Delivery IDs and signed-body fingerprints both suppress replay.

Connect, repair and rotation reconcile the existing sender before writing.
The trigger records the target callback and key before dispatch. Each setup
lease and one-use Computer key lasts at most 55 seconds. Each write needs ten
seconds left on both clocks. An uncertain write reserves its callback on
both providers for another 30 seconds after lease expiry. During that time
a retry reports when to return and cannot create a hook or claim success.
A failed host read or refusal preserves the reservation. After the deadline,
a fresh list determines which callback and key survived. Setup rechecks any
duplicate's URL and ID before removal and keeps the pinned or current hook.
Only the confirmed hook at its saved URL or an exact callback among up to
16 issued IDs qualifies. An unfamiliar or empty attempt stops cleanup.

Each installation starts paused with a fresh proof. A GitHub ping signs the
full callback URL including origin and unique attempt, plus the hook ID.
Forgejo signs a literal Git revision in its test push. The Computer encodes
the generation and host hook ID with equivalent zero-generation operators
on HEAD. This changes no branch or commit. A proof racing readback must match
the promoted callback, generation, key and hook. A retiring key cannot
establish coverage. Intake rechecks authority under the trigger row lock.

Use `config.repository.action` set to `repair` for an inactive or invalid
sender or a different verification PR, base or ticket in this project.
Forgejo v15 ignores signing key changes on edit, so repair and rotation may
replace the owned hook. Rotation keeps at most the confirmed and proposed
keys privately. An interrupted rotation cannot block repair after readback.
A failed authority check cannot undo a concurrent administrator's pause.

An authorized administrator can delete the trigger from its detail page.
This retires the record, preserves history, revokes intake and releases the
connection for reuse. Remove the indicated webhook separately in the named
repository. Deletion grants no host access.

Remove the app grant after setup if desired. Enabled receipts wait for routing
as pending delivery rows. Intake creates no work or dispatch job. Current PR
status stays unverified without an independent read grant, including while the
only permitted Computer is offline. The installer's login is never a polling grant.

## Consecutive scheduled failures

Three terminal failures of distinct scheduled deliveries pause the trigger.
A retry keeps the same delivery. A successful execution or Resume clears the
streak. At the threshold, Nessie writes the pause and queues one scoped bell
alert in the same transaction. Resume preserves the queued alert. A visibility
change invalidates it. For a UOA team, delivery uses the saved authorizer's
current membership in that team. The Triggers page and trigger MCP reads show
the count and a server-owned error category. Existing authority failures can
still require reauthorization immediately. See the [post-deploy check](live-verification.md#separate-post-deploy-check).

## Untrusted input

On an agent, choose **Triggers → Webhook → Untrusted input**. Choose two to eight
short categories. The optional DeepCRM destination takes an object slug and two
distinct writable text field slugs. Use an object whose remaining required fields
have defaults. These settings are fixed at creation. Create another trigger to
change them. The trigger uses its owner's private history and admission, even
on a team agent. It never starts a run, including through Run now or a retry.

Send authenticated UTF-8 JSON to the endpoint in the trigger details. The
ordinary key and signed webhook authentication rules apply. The limit is 16 KiB.
Within a trigger, byte-identical bodies share a receipt for the life of the
delivery. Include a source event ID in the JSON to distinguish identical events.
A source can have up to 30 pending or newly accepted deliveries in a rolling
minute. A full source returns 429 and a retry interval. Malformed, blank or
oversized requests do not enter screening.

The API commits the delivery, separate evidence and two jobs together. Both jobs
carry only the delivery ID and operation. The private history shows the result.
Opening the original makes a separate, uncached owner request. The original
expires after seven days and a delayed job deletes it. The receipt keeps the
SHA-256 of the original as its delivery key, time, source, model, rubric version,
outcome and any category or confirmed CRM record ID.

The worker rechecks the launch revision, visibility, binding and owner. Jev
answers two fixed-choice questions in one request, with external data confined
to the state. The screen considers malicious intent in any domain. An ordinary
request to visit a website or a quote can be harmless. No link is followed.
Structural obfuscation, uncertain or suspicious results, less than 90% confidence
in a clear verdict, invalid output and unavailable screening prevent a write.
There is no second model, document access, tool loop, memory, approval or resume.
The confidence threshold is an initial routing choice. Measure false positives
on representative labelled traffic before tuning it.

On a clear result the owner can opt into one DeepCRM create under live team
authority. Only an owner-defined category and a server-issued reference cross
that boundary. Existing CRM automations can act on that record. Treat the
category as influenced by the sender even when the verdict was clear. Require
independent authorization for consequential downstream actions. No contact
lookup, merge, update, message or free-text summary is part of intake. The
worker reserves the attempt before calling DeepCRM. If confirmation is lost,
check the CRM for the delivery reference before submitting a distinct event.
