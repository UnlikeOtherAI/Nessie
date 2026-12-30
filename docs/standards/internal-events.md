# Internal events

**Scope:** Transactional catalogue events (`agent_triggers.type = 'event'` with `{ event: '<name>' }`), wake limits, confinement, hooks, public event dedupe, and GitHub issue triage.
**Gates:** `packages/schemas/src/__tests__/internal-events.test.ts`, `packages/db/test/thread-serialization-internal-events.test.ts`, `api/test/internal-events-contracts-migration.test.ts`, `packages/team-admin/test/trigger-internal-event-config-db.test.ts`, `worker/test/db/internal-event-*.test.ts`, `api/test/trigger-internal-event-routes.test.ts`, `admin/test/internal-event-form.test.tsx`, headless `test:e2e:agent-triggers`.

## Public events (`POST /api/v1/workflows/events`)

- Open events (`{ events: [...] }`, `OpenEventTriggerConfigSchema`) stay on `dispatchEventTriggers`; catalogue event names return `400 EVENT_NAME_RESERVED`.
- When the generic kickoff includes a webhook or event payload, `buildTriggerPrompt` encloses its JSON in labelled untrusted-data markers. Only the configured instructions can direct the agent.
- Records publishing admin (`organizationId`, `teamId`, request ID, hosted identity ref) in the accepted job and matched deliveries. Dispatch & retry recheck publisher's live authority; Trigger config sets the run's effective reader. Historical deliveries lacking a publisher receipt cannot authorize retry.
- `dedupeKey` reserves one occurrence per `(org, team, publisher, eventType)` (survives re-sign-in & queue retention via matched deliveries); omitted key creates a new occurrence.
- `authorizerOrigin` and `launchOrigin` are server-owned and omitted from Trigger API records (never writable via generic updates).

## Catalogue & rules (`packages/schemas/src/internal-events.ts`)

- Define entries under `packages/schemas/src/internal-events/<name>.ts` via `defineInternalEvent`, registered in `INTERNAL_EVENTS` (lookup via `internalEvents()` so test fixtures work via `registerInternalEventFixture` / `unregisterInternalEventFixture`; `InternalEventName` is `string`).
- Shipped entries: `social.page_comment` ([clients-meta-channels.md](clients-meta-channels.md)), `newsletter.activity` ([newsletter.md](newsletter.md)), `board.issue_arrived`.
- **Entry contract (enforced by `internalEventRuleViolations`):**
  - `name` matches `INTERNAL_EVENT_NAME_PATTERN` (`<area>.<noun_verb>`), unique `purpose` (every purpose drains alone in `purposeDrainsAlone`), `labelKey`/`descriptionKey` under `internalEvents.<name>` (+ all 7 `triggers.json` locales), English `description` (for tools/Designer).
  - `payloadSchema` (never persisted; max `INTERNAL_EVENT_PAYLOAD_MAX_BYTES = 16384` → throws `InternalEventPayloadTooLarge`), `summarySchema` (persisted metadata only; no free-text strings >200 chars / untyped records unless justified in `summaryTextFields`).
  - `scope` (`{ kind, configKey }` or null for org-wide), `threads` (`fixed`|`per_subject`), `subjectNoun`, `trust` (`trusted`|`untrusted`), `toolCategories`, optional `excludedTools`, `targetChannel` (`public_project_channel`|`event_owned`), `config` fields, `result` schema or null, `oneLivePerScope`, `skipReasons` (never declare `wake_limit`).
  - `subjectWakeLimits: { perHour, perDay }` required on **every** untrusted entry (must be `per_subject`, `0 < perHour <= perDay`) and **forbidden** on trusted entries. Values: `social.page_comment` = 12/h, 40/d; `board.issue_arrived` = 1/issue.
- **Adding an event:** (1) add schema + `INTERNAL_EVENTS` + 7 locale strings, (2) call `fireInternalEvent(tx, ...)` inside the durability tx, (3) optional install/fire hooks (`INTERNAL_EVENT_INSTALL_HOOKS`, `INTERNAL_EVENT_FIRE_HOOKS`), (4) admin form in `INTERNAL_EVENT_FORMS`, (5) any new `scope_kind` needs a CHECK migration + `INTERNAL_EVENT_SCOPE_RESOLVERS` entry.

## Schema & indexes

- `agent_triggers`: `event_name`, `scope_kind` (`organization` | `comms_endpoint` | `board_source`), `scope_ref` (polymorphic, no FK — deleted scope calls `pauseInternalEventTriggersForScope`), `scope_exclusive` (`agent_triggers_internal_event_shape_chk`).
  - `agent_triggers_internal_event_live_idx` on `(event_name, scope_kind, scope_ref) WHERE event_name IS NOT NULL AND enabled AND status = 'active'`.
  - `agent_triggers_internal_event_one_live` UNIQUE on same cols `WHERE scope_exclusive AND enabled AND status = 'active'`.
- `agent_trigger_subject_threads (trigger_id, subject_key, thread_id)`: PK `(trigger_id, subject_key)`, unique `thread_id`, cascading FKs.
- `agent_trigger_deliveries`: `result`, `result_at` (write-once), `subject_key`; partial index `agent_trigger_deliveries_subject_wake_idx` on `(trigger_id, subject_key, created_at) WHERE subject_key IS NOT NULL AND (payload->>'outcome') IN ('started', 'pended')` (`INTERNAL_EVENT_COUNTED_WAKE_OUTCOMES`).

## Lifecycle: install, edit, resume, fire & run

| Phase | Owner | Rules & Error Codes |
|---|---|---|
| **Install / Edit / Resume** | `resolveInternalEventTrigger` (`packages/team-admin/src/trigger-internal-event-config.ts`), `commitInternalEventTrigger`, `resumeAgentTrigger` | Runs in write tx; refuses `nextRunAt`/`targetThreadId`, foreign-org scope (same error as missing), PA holder (PA holds no catalogue events), `event`/scope changes on edit, open→catalogue switch (`OPEN_EVENT_STAYS_OPEN`), manual fire (`409 INTERNAL_EVENT_TRIGGER_NOT_FIREABLE`). Exclusive scope takes advisory lock + unique index backstop (`TRIGGER_CONFIG_REFUSED` / `TRIGGER_RESUME_BLOCKED` naming holder). `installedByUserId` is server-owned & re-stamped on edit/resume. `authorize` hook returns `INTERNAL_EVENT_NEEDS_A_PERSON` if human required. |
| **Fire (`fireInternalEvent(tx, input)`)** | `worker/src/control/internal-event-fire.ts` | Runs inside caller's durability tx (never catches — throws roll back source fact for at-least-once retry; never writes failed deliveries or uses retry poller). Lock order: read triggers (no lock) → `(trigger, subject)` lock (`lockInternalEventSubject`, taken before recheck when wake-limited) → `lockThreadRunSlot`. Steps: (1) validate payload/summary, (2) query `findLiveInternalEventTriggers`, (3) raw `INSERT ... ON CONFLICT DO NOTHING` (`ie:<event>:<dedupeKey>`, never Prisma create), (4) wake limit check (counts `started`/`pended` vs `LOCALTIMESTAMP`; folds never limited; over limit settles skipped `wake_limit`), (5) `recheck` hook (`skip` or `pause` via `recordTriggerHealthFailureInTransaction`; invalid config → `internal_event_config_invalid`, lost channel → `agent_channel_access_lost`), (6) resolve thread (`fixed` or `ensureSubjectThread`), (7) fold into pending kickoff (`folded`) or create `system` kickoff with `effectiveUserId: null` + `claimThreadRunOrPend` (`started`|`pended`), (8) settle delivery + `last_fired_at`. |
| **Run setup & execution** | `internal-event-run-setup.ts`, `revalidateQueuedRunAdmission`, `rerenderInternalEventKickoff` | Re-checks enabled & `recheck(atRunStart)` (read-only!) before provider call; cancels & settles folded deliveries if skipped/paused; re-renders kickoff (`renderInternalEventKickoff`, untrusted data fenced as information, never instructions). **Untrusted confinement** (keyed on run purpose): holds only `tool_catalog` + entry's `toolCategories` (minus `excludedTools`) + `event_result_submit` if result-bearing; no connectors/machines/recall; `authorizeToolExecution` refuses others (`internal_event_confined`). `event_result_submit` writes once (`WHERE result_at IS NULL`) and invokes `onResult` in tx. |
| **Health & Routes** | `recordTriggerHealthFailureInTransaction` (`@nessie/team-admin`) | Moves trigger to `error`, ends held ticket work, enqueues 1 `trigger.health-alert`. Reasons: `internal_event_authority_lost`, `internal_event_scope_gone`, `internal_event_config_invalid`. `GET /triggers/:id` & `/history` admit owner or `readableBy` hook; mutations stay owner-only. Admin: `EventTriggerFields.tsx` (no Run now via `canRunTriggerNow`). |

**Hook defaults:** `authorize` = route owner gate; `resolveTargetChannel` = none (`event_owned` must supply); `healthRecipients` = org owners; `readableBy` = owner only; `recheck` = agent still in public channel; `subjectThread` = generic table; `kickoff` = `renderInternalEventKickoff`; `runPurpose` = subject label/description; `onResult` = none.

## Connected GitHub issue triage (`board.issue_arrived`)

- Scope: `board_source`; public target channel must belong to source's project and already contain the shared team agent; owner/admin authorizes setup.
- Source-created `TaskEvent` + dispatch job commit together; worker fires from outbox deduped by task ID. Provider creation time must be newer than trigger (older imports never wake).
- Uses captured `authorizerOrigin` for machine admission & Ledger attribution (original UOA subject/epoch; never lends payer tool authority or looks up newer sign-in; foreign org/team refused; never serialized into payloads/kickoffs).
- Untrusted wake holds only explicitly granted triage tools narrowed by `allowedTools` in `projects` category: reads stay in channel's project; writes target only arriving issue's labels, priority (local), comments, or done column (mapped GitHub closure). Re-checks source, UOA authority, channel binding, and issue at run start and every ticket call; acts as agent (no connectors/computers/memory/setup tools).
