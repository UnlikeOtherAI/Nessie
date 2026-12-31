# A capability that can stop working owns the way a person finds out


- **A capability that can stop working owns the way a person finds out.** A
  recurring trigger whose captured UOA identity stopped verifying was flipped to
  `error` and abandoned — non-claimable by the sweep, abandoned by the retry
  poller, and announced to nobody, so one production schedule was dead and
  silent for nineteen days. The obligation sits on the **transition**, not on
  whoever might later look: classify the failure into a state that names its
  remedy (`needs_reauthorization` is a button; `error` is an edit), persist the
  reason so the surface can explain it, and alert exactly once per transition —
  `health_revision` plus the existing `user_alerts (user_id, event_key)`
  uniqueness, never a second marker table. Exactly-once is what separates this
  from the repeating-apology failure the unattended-run path deliberately avoids
  (`worker/src/run/execute/failure.ts`): an unattended run posts nothing to chat
  for good reason, so the signal has to be a durable alert instead. Recovery is
  **explicit** — `POST /api/v1/workflows/triggers/:id/reauthorize` re-captures a live
  identity, sharing `captureScheduledLaunchOrigin` with the create route. Never
  auto-heal at login: signing in proves the same person is present, not that
  they intend a dormant automation to resume, and an epoch may have rotated
  because access was withdrawn. Re-stamp the **epoch only**; the organisation
  and team decide billing attribution, so refreshing them from whoever clicks
  repair moves a schedule's costs as a side effect. Re-arm from **now**, or a
  long-dead cron schedule grinds through every missed occurrence. And a fire
  gate must ask exactly what dispatch asks: checking a strict subset let
  triggers pass, create runs, and die at the first inference invisibly. Details:
  `AGENTS.md` → "A schedule that stops says so".

## Detail

The transition owns the alert — failure classification into a remedy-naming
state, exactly-once alerting per transition, explicit recovery (never
auto-heal at login), epoch-only re-stamp, re-arm from now: stated above.
Facts not
restated there:

- `TriggerLaunchOriginError` carries a reason code
  (`worker/src/control/trigger-origin.ts`): unprovable identity →
  `needs_reauthorization` (a button); everything else (target, membership,
  malformed origin) stays `error` (an edit). `health_reason` / `health_detail`
  persist the cause so the page can explain without parsing a message string.
- The transition is claimed by a single conditional UPDATE whose WHERE clause
  carries the decision — `dispatchEventTriggers` fans out with no claim on the
  trigger, so a read-then-write would have raced. `trigger.health-alert`
  writes a durable `UserAlert` for entitled recipients and pushes under
  `pushTriggerHealth`. Follow [trigger visibility](trigger-visibility.md) for
  private triggers, including on shared agents. Notification delivery and
  bell reads must respect the trigger's current visibility. The provider
  error stays on the trigger page. The bell also revalidates the trigger's
  current health (`visibleUserAlertWhere`).
  Every trigger doorway uses `triggerUrl` and its `#trigger-<id>` consumed
  anchor, so a bell click selects the failed trigger and exposes its recovery
  controls rather than opening an unselected list.
- `POST /api/v1/workflows/triggers/:id/reauthorize` requires the original team for
  team-wide authorisation. An organisation owner or admin can explicitly take
  over the authorisation there. A team-wide schedule's runs continue using
  the agent's access. Private triggers remain their owner's to reauthorise.
  Use reauthorisation for a saved authority that no longer verifies.
- **Nothing about a trigger's provenance leaves the server.** The record
  presenter strips `launchOrigin` / `createdByUserId` / `createdViaTool`, the
  webhook intake secret is never on the record (`POST /api/v1/workflows/triggers/:id/webhook-secret`
  returns a new one once), and caller-supplied
  dedupe keys are namespaced by the route's own server-decided source — the
  scheduler's keys are predictable, and a caller could otherwise pre-create a
  delivery and silently cancel a future occurrence.

- A failed workflow run writes one `workflow_run_failed` `UserAlert` per live
  recipient before attempting optional push delivery. Its `(user_id, event_key)`
  key is `workflow-run-failure:<run id>`, so a redelivered job cannot ring the
  bell twice. The alert relates to the failed run and retains its delivery
  channel, while reads traverse the run's installation and its **current**
  channel to re-check the same workflow-read entitlement as the run route. Its
  doorway is the exact run in the Failed runs surface
  (`/admin/automations?tab=workflows&failedRuns=1&run=<id>`), which is safe to open cold and
  does not depend on a registered device.

- A Clients channel or conversation that needs a person writes one
  `clients_attention` `UserAlert` per recipient
  (`worker/src/control/comms-attention-alerts.ts`): a channel entering
  `provider_needs_reauthorization` goes to its managers, keyed
  `clients-attention:endpoint:<id>:<healthRevision>` (a WhatsApp number Meta
  stopped accepting enters it from a refused send or media fetch; a Personal
  number's only manager is its owner); an agent's handover or a
  customer's automatic replies pausing goes to the channel's monitor, else its
  managers, keyed `clients-attention:conversation:<id>:<revision>` — except
  that a website chat's own stop (its manager paused automatic replies)
  queues one job per widget and day
  (`clients-attention:website-chat:<endpoint>:paused:<date>`), for the first
  conversation it stops, so the people told hear it once; a website chat whose
  automatic replies reach its managers' number for a UTC day tells its managers
  once (`clients-attention:website-chat:<endpoint>:busy:<date>`) while replies
  go on; and a
  customer service that pauses itself because the person who saved it no
  longer manages the channel (`healthReason: grantor_lost_channel`,
  [customer services](clients-services.md)) goes to the channel's managers,
  keyed `clients-attention:service:<serviceId>:<pausedAt ms>` — the
  conditional pause update claims the transition, a manager saving the service
  again clears it, and the row shows while one of the channel's services is
  still paused for its health. The row is
  shown while the recipient holds a grant on the channel, the channel is
  connected and the cause still stands, so a reconnect or a resume clears it
  without a delete. Its push is generic ("A Clients channel needs
  reconnecting", "An agent needs help with a customer", "Automatic replies to
  a customer are paused") — no channel, customer or agent name and no message
  text — and is silenced by its own `pushClientsAttention` preference
  (Settings › Notifications › "Clients that need attention"; absent means on,
  never a Zod default, because the preferences PATCH parses with the same
  schema), as well as push-off, focus mode and quiet hours.

- **Admin › Overview is the standing doorway beside the bell** (`/admin/overview`,
  `GET /api/v1/billing-platform/admin/overview`). An alert fires once per transition; the Overview
  counts what is *still* broken whenever an administrator looks: schedules in
  `error` or `needs_reauthorization` (the owner's, as the trigger list — one
  opens its own page), tickets held because the computers a trigger's standing
  access binds are offline (`machine_offline`, `queued_machines_offline`, each
  opening Computers), the company's accounts whose
  status word is Needs attention — each team's shared mailboxes and cloud
  browser account and the organisation's own, counted per scope through the
  accounts read model (`listCompanyAccounts`, [accounts](accounts.md)) — and
  automatic team access rules in `needs_reauthorization`, and teams whose
  DeepCRM tool sync is in `needs_reauthorization`. Each item keeps the
  gate of the page it opens, counts only, and is absent when there is nothing
  to decide; a sign-in provider that could not be asked is named rather than
  read as "all clear" (`services/admin-overview.ts`).

- **DeepCRM's tool sync** ([DeepCRM](deepcrm.md)) keeps its health on the
  team's `ProductTeamEnablement.metadata.sync`: `health` is `ok`,
  `needs_reauthorization` (UOA refused the sync identity — a Sync as me
  button) or `unavailable` (reason `deepcrm_unreachable`, `malformed_list` or
  `deployment_fault` — an operator's or DeepCRM's problem, not a person's),
  with `healthReason` persisted and `healthRevision` bumped on every
  transition (`recordDeepCrmSyncAttempt`, `@nessie/mcp-manage`). The sweep and
  the API's sync route announce through the same `deepcrm-announce.ts`, after
  commit, to every active **organisation owner**, as bell rows only (no push),
  exactly once through the `user_alerts (user_id, event_key)` uniqueness:
  `deep_crm_sync_health` (`deep-crm-sync:<teamId>:<healthRevision>`) on the
  transition into `needs_reauthorization`, opening `/admin/apps/deep-crm`; and
  `deep_crm_tools_changed` (`deep-crm-tools-changed:<teamId>:<toolListEtag>`)
  once per DeepCRM build that added or reclassified tools that wait for an
  owner's grant, opening `/admin/apps/deep-crm?tab=agents` — a team's first
  projection tells nobody. Both are revalidated on read against the team's
  enablement (`visibleUserAlertWhere`), so the sync-health row stops surfacing
  the moment someone presses Sync as me. `unavailable` raises no alert: agents
  keep the tools they have, the app page says when DeepCRM was last reached,
  and the next tick retries. A team in `needs_reauthorization` is skipped
  until a person presses Sync as me — recovery is explicit, never a side
  effect of someone signing in.

## A person's mail and calendar

A person's own Google or Microsoft account, or a mailbox they connected by
address and password, tells its owner when it stops working: once per change
of its state, with the remedy, and never a teammate. It is a capability of any
team; a family sees the same row.

- **The states name their remedy** (`ConnectionHealthReason`,
  `@nessie/schemas` `connection-health.ts`): `sign_in_again` (the provider
  refused the saved sign-in, or the mailbox refused its password: reconnect
  it) and `calendar_not_allowed` (the account still signs in but the provider
  refuses to let Nessie read its calendar: allow the calendar again).
  `classifyCalendarFailure` (`@nessie/team-admin` `connection-health.ts`) reads
  the provider's typed error and never its words: a reauthorization error is
  `sign_in_again`; Google's `scopeMissing` or Microsoft's
  `authorizationBlocked` is `calendar_not_allowed`; a timeout, a rate limit or
  an outage changes nothing.
- **The reason is kept** on the connection: `comms_connections.health_reason`
  and `health_revision`; a mailbox keeps its status (`needs_reauthorization`)
  and its reason in words, and gains `health_revision`. The connection list
  (`GET /api/v1/comms/connections`) carries `healthReason`, so Settings ›
  Connected accounts › Email shows "Allow calendar" beside an account whose
  calendar was refused, as it does for one connected without it.
- **One conditional UPDATE is the claim.** `recordCommsConnectionHealth`
  changes the reason only when it differs (`health_reason IS DISTINCT FROM`),
  bumps the revision in the same statement and returns it;
  `markMailboxNeedsReauthorizationWithHealth` moves a mailbox from `active`
  only. The claimant writes one `connection_health` row for the connection's
  owner, keyed `connection-health:<comms|mailbox>:<id>:<revision>`, through the
  `user_alerts (user_id, event_key)` uniqueness. A shared team mailbox has no
  owner and tells nobody here; Admin › Overview counts it.
- **Every path that already moved a connection reaches it.**
  `markCommsConnectionNeedsReauthorization` (a refused refresh, mail sync,
  connected mail, call links) records `sign_in_again`; `markMailboxNeedsReauthorization`
  goes through the mailbox writer; the team's week (`readTeamCalendarWeek`)
  and every calendar tool (`onCalendar`, `worker/src/run/pa-tools/calendar-credential.ts`)
  pass a failed provider call to `noteCalendarFailure`.
- **Recovery is explicit.** Connecting the account again, or allowing its
  calendar, goes through `persistConnectedAccount`, which clears the reason
  (a new revision, no alert). A mailbox works again when its owner tests or
  reconnects it. Nothing heals at sign-in.
- **The bell row** names the account and the remedy, for its owner alone (a
  bell row, no push), and opens Settings › Connected accounts › Email
  (`/settings/accounts?tab=mail`). It is revalidated on every read
  (`user-alert-connection-health.ts`): it surfaces while its owner still owns
  the connection, the connection is not disconnected and its failure still
  stands, so a reconnect stops it with nothing to delete; removing the
  connection cascades it away. A Google or Microsoft account belongs to the
  team it was connected in; a mailbox connected by password is the person's in
  the organisation.

## An agent's AI model

An agent whose AI model stops answering tells its owner once. An unattended run
that fails posts nothing, so without this an agent on tickets or a schedule goes
quiet, for hours when a provider's account is out of credit.

- **The failures that count** are the ones no later run repairs by itself
  (`isAgentModelFailure`, `@nessie/schemas` `agent-model-health.ts`): the provider
  refuses the key, is out of credit or cannot be reached, the model is gone, or a
  local/CLI model stops answering (`local_cli_signed_out`, `local_cli_not_installed`,
  `local_cli_unsupported`, `local_cli_incomplete`, `local_configuration`,
  `local_endpoint_protocol`). Turning off Make available for a CLI engine on the
  computer (`switched_off`) counts as `local_configuration` because the agent
  cannot answer until it is turned back on or changed. A rate limit, a timeout, a
  paused host, a stopped/cancelled turn (`local_cli_stopped`), an auto-rebound
  CLI digest change (`local_cli_changed`), or a transient disconnect does not
  count. A team out of its own credits hears from billing. A single person's
  private override on a shared built-in agent, or a run pinned to another cloud
  model (`outcomeModelProvider`), never taints or clears the agent's own health
  row.
- **The reason is kept** on the agent (`agents.model_health_reason`,
  `model_health_revision`). One conditional UPDATE is the claim
  (`noteAgentModelFailure`, `@nessie/team-admin`): only the first failure since the
  model last worked passes it, and it writes one `agent_model_health` row for the
  agent's owner, keyed `agent-model-health:<agent>:<revision>`. The row's agent is
  its `actorAgentId`. Nobody is rung for an agent without an owner, nor when the
  owner was the person the failed run had just answered.
- **Recovery is the next run that ends well** (`noteAgentModelWorks`). Nobody has
  to repair the agent itself: the provider is topped up or a level gets another
  model, and scheduled work and the hourly ticket check try again. The reason is
  cleared and the row removed in one transaction under the agent's row lock, so
  the next outage shows one row, and an outage claimed meanwhile keeps its own.
- **Where it leads:** the agent's page. Its About tab lists it under Needs
  attention (`modelFailing` on the agent record), beside the model's choice, on
  web, iOS and Android.
  A project's Overview lists the tickets it holds up ([ticket stalls](ticket-stalls.md)).
- A bell row only, on web, iOS and Android; no push.
