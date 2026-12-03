# Trigger visibility — a trigger is one person's or the team's, and its runs get that access

Authoritative standard. `AGENTS.md` carries the one-line signpost and points
here; **this file is the rule.**

Every agent trigger is **private** or **team-wide**. The word decides two
things at once, and they never come apart:

| | Private | Team-wide |
| --- | --- | --- |
| Who can see it | Its owner, subject to the surface's role and team gates. | Readers admitted by that trigger's existing role and team gates. The Admin inventory and an ordinary agent's trigger list require an organisation owner or admin. |
| Who its automatic runs act as | Its owner (`effectiveUserId`). | The agent. Sentry webhooks and workflow triggers use the authority described below. |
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
- Nothing is migrated. A schedule saved before this existed already carries its
  creator, so it reads as theirs at once.

The rule is written twice in `packages/team-admin/src/trigger-visibility.ts`,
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
- **A workflow's trigger** belongs to the team its installation is in.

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
for a team-wide one. `POST /api/agents/:agentId/triggers` takes
`visibility`; the record every surface reads carries it.

`PUT /api/triggers/:triggerId` with `visibility` changes whose the trigger is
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
- **Team-wide webhook and event:** hosted dispatch checks the payer's standing
  before queueing. Run startup verifies that standing again through
  `prepareConfiguredMachineAuthority`.
- **A press of Run now** (`POST /api/triggers/:triggerId/fire`) is a person's own
  live act and runs as the person who pressed it. Only the owner can press a
  private trigger's.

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
- **Agent tools:** `agent_trigger_create` and `agent_trigger_update` take
  `visibility`; `agent_trigger_list` shows it and lists only the team's and
  the asking person's own; update and delete answer somebody else's private
  trigger as not found. `schedule_task` is unchanged: what it creates carries
  the person who asked, so it is theirs.
- **Agent packages and the Agent Store** carry the team's schedules and the
  downloader's or publisher's own, never another person's
  ([agent templates](agent-templates.md), [Agent Store](agent-store.md)).

A dashboard's schedules are the exception this standard leaves alone: they are
shown with their dashboard to whoever may view it
([dashboard authoring](../dashboard-designer.md)).

## What changed for triggers that already existed

A schedule or interval created by a person carries them, so it is now private.
Its creator can see it through the surfaces they already have permission to
use, including the agent tools and the Admin lists for owners and admins.
Its runs continue as that person. An owner who can edit it can make it
team-wide for a team routine. Webhook, event, manual, ticket and document
triggers keep their existing classifications.

## Tests that hold these rules

`pnpm exec turbo run test:trigger-visibility --concurrency=1` on
`@nessie/team-admin`, `@nessie/api`, `@nessie/worker` and `@nessie/admin`, with
a migrated `DATABASE_URL` exported:

- `packages/team-admin/test/trigger-visibility-db.test.ts`: the row and
  database rules over every shape, who chooses, and the agent's list.
- `api/test/trigger-visibility-routes.test.ts`: what a create stamps, that
  every door answers somebody else's private trigger as not found, whose
  identity the queued run carries, and what a change of visibility moves.
- `worker/src/control/trigger-identity.test.ts`: the execution origin of a
  private trigger of each type and of a team-wide schedule.
- `admin/test/trigger-visibility.test.ts`: when the editor asks and what it
  posts.

`pnpm --filter @nessie/admin test:e2e:trigger-visibility` is the local,
headless journey (never CI). It drives the real editor and a shared agent's
Triggers panel over a stubbed transport at 1280 and 390 px: the default for
each type, that a pick survives a change of type, what a create and an edit
post, that the Personal Assistant and a private agent are not asked, and the
private mark in the list. Its screenshots land in
`e2e/screenshots/agent-triggers/` as `visibility-*.png`.
