# A capability that can stop working owns the way a person finds out

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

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
  **explicit** — `POST /api/triggers/:id/reauthorize` re-captures a live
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

Moved verbatim out of the former `AGENTS.md` → "A schedule that stops says so".


The transition owns the alert — failure classification into a remedy-naming
state, exactly-once alerting per transition, explicit recovery (never
auto-heal at login), epoch-only re-stamp, re-arm from now: stated above.
Facts not
restated there:

- Machine-generated owner/admin recipient sets for trigger, budget, and
  automatic-membership health notices use the read-only UOA domain-backend
  roster path (`listNotificationOrganizationAdmins`) on bound organisations.
  Team- and project-owned notices intersect live organization managers with
  the exact owning team's active roster; only organization-scoped notices use
  the organization roster alone. Private trigger owners must also hold the
  trigger's exact owning-team entitlement. The reader joins only existing
  scoped product principals. A roster outage reaches the owning job's retry
  boundary; it is never an empty-success alert or a fallback to copied local
  membership rows.
- Durable budget jobs retain structural scope IDs, not copied UOA organization
  or team labels. Automatic-membership health rows retain the rule relation and
  reason, not a copied bound team name; the alert reader resolves a current
  label from the live directory. The operational-alert migration promotes the
  legacy metadata rule ID into that relation before scrubbing the old UOA team
  label. Genuine Nessie project names and unbound local-install labels remain
  product-owned.
- `TriggerLaunchOriginError` carries a reason code
  (`worker/src/control/trigger-origin.ts`): unprovable identity →
  `needs_reauthorization` (a button); everything else (target, membership,
  malformed origin) stays `error` (an edit). `health_reason` / `health_detail`
  persist the cause so the page can explain without parsing a message string.
- The transition is claimed by a single conditional UPDATE whose WHERE clause
  carries the decision — `dispatchEventTriggers` fans out with no claim on the
  trigger, so a read-then-write would have raced. `trigger.health-alert`
  writes a durable `UserAlert` for the organisation's active **owners** — the
  set who can both reach the owner-gated Triggers page and repair the schedule
  — and pushes under its own `pushTriggerHealth` preference with a generic
  body (the cause stays behind the deep link, so a lock-screen notification
  cannot carry a provider error). The alert is revalidated on read
  (`visibleUserAlertWhere`), so it stops surfacing once the trigger is healthy.
  Every trigger doorway uses `triggerUrl` and its `#trigger-<id>` consumed
  anchor, so a bell click selects the failed trigger and exposes its recovery
  controls rather than opening an unselected list.
- `POST /api/triggers/:id/reauthorize` refuses and names a changed team;
  an owner taking over somebody else's schedule is a separate explicit act. It
  is the only recovery path: editing preserves the server-owned identity by
  design, resuming without repair re-arms into the same failure, and deletion
  is refused once any delivery exists.
- **Nothing about a trigger's provenance leaves the server.** The record
  presenter strips `launchOrigin` / `createdByUserId` / `createdViaTool`, the
  webhook intake key is opt-in per audience (`TRIGGER_ADMIN_AUDIENCE`) so a
  call site that does not consider audience omits it, and caller-supplied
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
  `clients-attention:endpoint:<id>:<healthRevision>`; an agent's handover or a
  customer's automatic replies pausing goes to the channel's monitor, else its
  managers, keyed `clients-attention:conversation:<id>:<revision>` — except
  that a website chat's own stop (its automatic replies paused, or the UTC
  day's spent) queues one job per widget, cause and day
  (`clients-attention:website-chat:<endpoint>:<paused|day-spent>:<date>`),
  for the first conversation it stops, so the people told hear it once. The row is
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
  `GET /api/admin/overview`). An alert fires once per transition; the Overview
  counts what is *still* broken whenever an administrator looks: schedules in
  `error` or `needs_reauthorization` (the owner's, as the trigger list — one
  opens its own page), tickets held because the computers a trigger's standing
  access binds are offline (`machine_offline`, `queued_machines_offline`, each
  opening that trigger's `#machine-access`), the company's accounts whose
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
  effect of someone signing in. The bell resolves the current team label from
  UOA for bound teams; a missing label stays unavailable, and a directory
  outage fails the read rather than presenting a copied local team name.
