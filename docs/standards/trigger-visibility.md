# Trigger visibility

**Scope:** Private vs team-wide derivation, allowed choices, visibility changes, firing/Run now authority, DM trigger reads, weekly calendar count, project repository senders, failure pauses, and untrusted input screening.
**Gate:** `pnpm exec turbo run test:trigger-visibility --concurrency=1` (`@nessie/team-admin`, `@nessie/api`, `@nessie/worker`, `@nessie/admin`, migrated `DATABASE_URL`); `pnpm --filter @nessie/admin test:e2e:trigger-visibility`.

| Aspect | Private | Team-wide |
| --- | --- | --- |
| Read access | Owner only (subject to role/team gates). | Role/team gates. Admin inventory = org owner/admin. Agent list: owner/admin sees all; others (own session) see own DM rules ([A DM's person](#a-dms-person)); non-manager token/agent/MCP refused. |
| Automatic actor | Owner (`effectiveUserId`). | Agent (Sentry/workflow triggers below). |
| **Run now** actor | Owner who clicked. | Agent in selected team (delivery records clicker separately). |
| Reach | Owner's access, bounded by tool policy/grants/disclosure. | Agent's team access (bound channels, org spaces, own docs home, grants). |
| Schedule payer | Owner. | `authorizerOrigin`. |

## Derived, not stored

- No `visibility` column. Private iff carrying `createdByUserId` (stamped with `launchOrigin` server-side, `trigger-config-identity.ts`). Unreadable `createdByUserId` fails closed (hidden from everyone; `resolveTriggerExecutionOrigin` refuses).
- Dual rule in `packages/db/src/trigger-visibility.ts`: in-memory (`triggerVisibilityOf`, `privateTriggerOwnerOf`, `isTriggerVisibleTo`) and DB (`teamTriggerWhere`, `visibleTriggerWhere` — written positively for team-wide, never `NOT` private because JSON NULLs hide rows).
- Team-wide despite carrying a person: **Sentry webhook** (replays installer for project issues; [sentry-issue-triage.md](sentry-issue-triage.md)) and **workflow triggers** (event worker locks active installation and checks org/team/project/channel vs destination).

## Who chooses and transitions

- `resolveTriggerVisibility` refuses mismatched `visibility` on `visibility` field. `defaultTriggerVisibility`: schedule/interval → private; generic webhook/open event/manual → team-wide.
- **Person chooses:** shared agent with `manual`, `scheduled`, `interval`, generic `webhook`, open `event`.
- **Always private:** Personal Assistant triggers; private agent's chosen-type triggers.
- **Always team-wide:** `ticket_changed`, `document_changed`, catalogue event, Sentry webhook (type beats agent kind; private agent ticket trigger runs as agent). Email triggers keep owner's mailbox model ([email-triggers.md](email-triggers.md)).
- `createAgentTrigger` (`POST /api/v1/workflows/agents/:agentId/triggers`) stamps `createdByUserId`+`launchOrigin` (private) or `authorizerOrigin` (team-wide).
- `changeTriggerVisibility` (`PUT /api/v1/workflows/triggers/:triggerId` w/ `visibility`): human-only (no token/unattended agent), preserves timing/health (incl. completed one-offs), audits `trigger.updated`.
  - Private → team-wide (owner only): clears person, clicker becomes payer, drops prior owner approval.
  - Team-wide → private (any editor): stamps clicker + approval of instructions/destination ([clients-crm-records.md](clients-crm-records.md#reads)); generic webhook rotates API key (supply new `webhookSigningSecret` for signed webhooks; old creds stop working).
- Deliveries keep their recorded audience (sharing keeps old private payloads/run links owner-only; unrecoverable legacy receipts stay hidden). Private health alerts go to owner only (rechecked at delivery/bell; queued alerts expire on ownership change).

## Firing and Run now

For a team-wide manual trigger, the editor and detail page describe the
agent’s team access when someone presses **Run now**. The same rule applies
while paused, although the button is unavailable. Private triggers still
describe the owner’s access. Web, iOS and Android share these strings.

- `resolveTriggerExecutionOrigin`: private re-proves owner org/team/UOA authority + channel membership at dispatch & start (`assertTriggerRunAdmission`). Team-wide schedule checks payer standing at dispatch (lost → `needs_reauthorization`; owner/admin fixes via **Reauthorize** / **Take over and reauthorize**, updating payer only). Team-wide webhook/event check payer standing at dispatch + startup (`prepareConfiguredMachineAuthority`).
- Cron: wholly missed occurrence skips when later occurrence due (admitted occurrence recovers once under current authority). Overdue interval schedules next from dispatch time. Open event keeps original acceptance time; visibility change disqualifies queued events; per-trigger receipt key isolates failures.
- **Run now** (`POST /api/v1/workflows/triggers/:triggerId/fire`): checks live access to trigger/target/agent; idempotency key reuses occurrence. Team-wide ordinary rule writes server `manualAuthority` (`invokerOrigin.userId`, hosted `invokerOrigin.uoaIdentity.subject`, org/team, `agentId`, `configuredByUserId`, `authorizerOrigin`; client cannot supply; shared `triggerDeliveryId`). Worker checks agent project vs org/team, locks destination + binding; moving project, unbinding, or revoking invoke stops execution. Busy convo drains trigger deliveries individually (ordinary turns still batch FIFO).
- Scheduled client-record reads require private schedule + owner approval ([clients-crm-records.md](clients-crm-records.md#reads)).

## Surfaces and audit

Only creation can default to the first eligible channel. On web, iOS and
Android a missing saved destination shows **Unavailable channel**. Editing
the name, schedule or notes must omit `targetChannelId`, including while
the channel list is loading. Choosing another channel sends its ID once.
The `visibility&destination=missing` fixture covers this in the editor.

- A to-do template checks live triggers before offering a schedule. A failed read offers Retry. The channel shown and submitted must be the same eligible binding from the template's visibility scope. Fractional hours round to whole minutes, with a minimum of one minute and an input below 100,000 hours.
- Editor (`TriggerVisibilityField`) asks "Who it is for" only where selectable; lists show `TriggerVisibilityPill`. `agentTriggerHolderWhere`, `isAgentTriggerAccessibleToActor`, `triggerIndexWhere` compose `visibleTriggerWhere` (missing viewer defaults to team-wide only).
- Agent tools: shared convos manage team-wide; Agent Designer DM manages private or scope changes (live turn required; `schedule_task` still targets requester). MCP exposes `visibility` + link (change visibility in app). Agent packages/Store carry team-wide + caller's own only. Dashboard schedules keep dashboard visibility.
- Admin › Security audit list/pages/totals/CSV exclude private trigger entries (incl. visibility toggles); integrity check still verifies all signed org entries.

## A DM's person

- Non-owner/admin reads via `ownDirectRoomTriggerHolder` (`api/src/services/direct-room-trigger-read.ts`): requires `isPersonsOwnSession` (no token/MCP/voice/site-agent/machine/delegated) + own live DM in selected team (`loadViewerDirectRoom`) + `triggerSetUpByWhere` targeting that DM (plus type rule: `canEditTicketTriggerBoard` or mailbox rule). Project-room triggers excluded; MCP (`nessie_agent_triggers_list`, neighbours) stays manager-only.
- When team closes Admin (incl. project guests), section hook admits own session to the 5 DM reads only (read-only trigger page + history; Back → Channels; no management/repo feedback/delivery evidence; email setup still requires Communications). Covers Triggers tab, Done list, activity, `GET /api/v1/workflows/triggers/:triggerId` + history. Gate: `api/test/agent-dm-trigger-read-routes-db.test.ts`.

## Weekly personal calendar count

- Active private weekly schedule targeting a Protected standard channel in selected team (personal calendar, explicit TZ, single weekly time) offers **Post my weekly calendar count** (replaces agent run).
- `GET/POST /api/v1/workflows/triggers/:triggerId/weekly-projection` (`{ authorize, expectedScope }` opaque token binding rule rev, principal, calendar, channel, thread, operation, cadence, prev grant).
- Counts starts in `[T−168h, T)` as decimal count; commits message, outbox, and receipt together. Withdrawal locks exact grant after count (stops in-flight/future; replacement grant cannot authorize withdrawn read); channel visibility change ends grant permanently (even if restored to Protected). Skips missed un-delivered weeks on resume; committed replay preserves receipt/post. New run requires new schedule.

## Project repository senders

- **Home & launch:** **Automations → Triggers → Webhook → GitHub / Forgejo** opens agent's Local apps launcher from a live project channel only (Back skips prompt). Computer owner confirms + replies personally in reply thread (needs project access, org owner/admin, agent Project operator + live Computer grant + channel binding).
- **Local app `nessie-repository`:** Command:
  `node /absolute/path/worker/dist/repository-hooks/local-app.js https://api.nessie.works https://github.com/owner/repo https://forge.example/owner/repo`
  Grant local-apps tool pair + approve Computer revision. Auth: `gh auth login` (GitHub, uses `gh api` on stdin) or `fj auth add-token --host <instance>` (`Application` tokens only; `FJ_KEYS_FILE` overrides `keys.json`; HTTPS, no redirects). Never paste tokens/secrets/raw CLI output.
- **Create & verify:** In live reply call `agent_trigger_create` (`type: webhook`, `agentId`, `targetChannelId`, `config.repository` with `provider` `github`|`forgejo`, `host`, `repository`, `pr`, `ticketId`, optional `executorId`). Starts paused with fresh proof; check `agent_trigger_list`/history; enable via `agent_trigger_update` (`enabled: true`) or Resume after verification. Receives whole-repo PR events; delivery ID + signed-body fingerprint suppress replay.
- **Leases & reconciliation:** 55s setup lease + one-use Computer key (each write needs ≥10s left on both clocks). Uncertain write reserves callback +30s post-expiry (failed read/refusal keeps reservation). Cleanup checks exact saved URL or up to 16 issued IDs (unknown stops cleanup). GitHub ping signs full callback URL + attempt + hook ID; Forgejo test push signs literal Git revision (generation + hook ID via zero-gen HEAD operators; no branch/commit change). Proof racing readback must match promoted callback/gen/key/hook; intake rechecks authority under trigger row lock.
- **Repair, delete & limits:** `config.repository.action: "repair"` (Forgejo v15 ignores secret edit, may replace hook; rotation holds at most confirmed + proposed keys). Delete retires record, keeps history, releases connection (remove webhook in repo separately). Enabled receipts wait as pending delivery rows (no run/dispatch; installer login is never a polling grant).

## Consecutive scheduled failures

- 3 terminal failures of distinct scheduled deliveries pause trigger + queue 1 scoped bell alert in same tx (retries keep delivery; success/Resume clears streak; Resume keeps alert; visibility change invalidates alert). UOA team delivery uses saved authorizer's current team membership; Triggers UI + MCP expose count + server error category.

## Untrusted input

- **Triggers → Webhook → Untrusted input**: 2–8 short categories, optional DeepCRM target (object slug + 2 distinct writable text field slugs; remaining required fields need defaults), immutable at creation. Always owner's private history/admission (even on team agent); never starts a run (incl. Run now/retry).
- Authenticated UTF-8 JSON ≤16 KiB; byte-identical bodies dedupe per trigger (add source event ID for distinct events); 30 pending/new per source per rolling minute (429 + retry interval). Commits delivery, separate evidence (expires 7d via delayed delete job; separate uncached owner read), and 2 jobs carrying only delivery ID + operation. Receipt retains SHA-256 key, time, source, model, rubric version, outcome, category, confirmed CRM record ID.
- Jev answers 2 fixed-choice questions (data in state only; no links followed, no second model/tools/memory/loop). Obfuscation, uncertain/suspicious, `<90%` clear confidence, invalid output, or outage blocks write. Clear result may create 1 DeepCRM record under live team authority (only category + server ref cross; attempt reserved before call; check CRM ref before resubmitting on lost confirmation).

## Tests that hold these rules

- `pnpm exec turbo run test:trigger-visibility --concurrency=1` (`@nessie/team-admin`, `@nessie/api`, `@nessie/worker`, `@nessie/admin`, migrated `DATABASE_URL`):
  - `packages/team-admin/test/trigger-visibility-db.test.ts`
  - `api/test/trigger-visibility-routes.test.ts` (uses `api/test/fixtures/manual-team-trigger.ts`; optional loopback worker fixture: `NESSIE_MANUAL_TRIGGER_WORKER_FIXTURE=1` + `scripts/agent-permissions/loopback-only.cjs`)
  - `worker/src/control/trigger-identity.test.ts`
  - `worker/test/db/trigger-resource-permissions.test.ts` (checks `kb_page_read`; note paired-agent MCP uses `verifyAgentAccessCredential`)
  - `worker/test/db/designer-agent-placement.test.ts`
  - `api/test/mcp-agent-edit-tools.test.ts`
  - `admin/test/trigger-visibility.test.ts`
- Headless E2E (local only): `pnpm --filter @nessie/admin test:e2e:trigger-visibility` (`e2e/screenshots/agent-triggers/visibility-*.png`).
