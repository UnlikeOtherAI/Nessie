# The universal event trigger — internal events wake agents

Status: build contract, 28 September 2026. Implemented by Opus agents in the
tranches of §10 without questions back to the designer. The exact shapes —
the catalogue's TypeScript, the two entries, the worked example, Prisma and
migration SQL, every Zod schema, function signature, route and tool — are in
[event-triggers-contracts.md](event-triggers-contracts.md); this chapter is
the design, the paths and the rules. Section references such as "C§3" point
into the contracts file.

Any part of Nessie fires a named internal event with a payload, inside the
transaction that made its fact durable; an agent holding an enabled `event`
trigger on that event, in that scope, wakes within seconds with the payload,
in a thread of its own, as itself. The first two consumers are a customer's
message in a Clients channel and a public comment on a Facebook Page or
Instagram post. The design is proved universal by a third, hypothetical
event, `finance.research_requested`, which a future feature adds with one
catalogue entry and one call.

## 1. Summary and the decisions

- **D1.** The existing `event` trigger type is the universal internal trigger;
  no enum value is added, and `ticket_changed` / `document_changed` stay as
  they are (§12 says in one paragraph how they could fold in later).
- **D2.** A closed catalogue in code, `packages/schemas/src/internal-events.ts`
  (C§1), declares for each event its name, label and description keys,
  payload and summary schemas, scope kind, thread rule, trust, restricted tool
  categories, typed config arm, result schema and the two code hooks; the
  agent tools' prose and the Designer's catalogue are still generated from
  the typed config union.
- **D3.** Open events keep today's path untouched: a name outside the
  catalogue still fans out through `dispatchEventTriggers`' organisation scan
  and JSON filter; the admin's event form offers the catalogue by label and
  keeps free-text names and the filter under Advanced. `comms.email.received`
  stays open for now (§12 says why).
- **D4.** Four columns on `agent_triggers` — `event_name`, `scope_kind`
  (closed CHECK), `scope_ref`, `scope_exclusive` — resolved server-side at
  create, edit and resume, with a partial index that makes every catalogue
  fire one indexed read, and a partial unique index that holds "one live
  trigger per scope" for the events that declare it. A scoped object that
  goes away pauses its triggers with a health reason at the source's own
  lifecycle write; a row is never deleted with it.
- **D5.** A `per_subject` event gets one thread per (trigger, subject) through
  a generic table, `agent_trigger_subject_threads`, unless the event's source
  already owns the mapping and says so with a hook — Clients does, through
  `CommsConversation.agentThreadId` — so Clients keeps one mapping and a
  source with none needs no code. Serialization is W3A's, unchanged.
- **D6.** `fireInternalEvent(tx, …)` runs inside the source's transaction and
  writes the delivery, the kickoff, the claim and the run there; an
  unexpected throw propagates and rolls the fact back with the wake, and the
  source's own at-least-once retry (the queue job, the request) fires it
  again — the trigger delivery-retry poller never touches an internal-event
  delivery.
- **D7.** Who may install a trigger on an event, and what is re-checked at
  every fire, are two code hooks looked up by event name, each with a
  default that most events keep; Clients' installer is the endpoint's manager
  through a second caller of `createAgentTrigger`, and lost standing pauses
  the trigger with `recordTriggerHealthFailure`'s exactly-once alert,
  replacing W3A's per-conversation `authority` pause.
- **D8.** `clients.customer_message` binds Clients: scope `comms_endpoint`,
  one thread per conversation, untrusted, W3A's restricted toolset, config
  `mode: suggest | automatic` plus instructions, one live trigger per
  endpoint; `CommsEndpointAgentAccess` is removed from the W1 migration, and
  "Helps when asked" is not a record.
- **D9.** `social.page_comment` binds public comments: scope the endpoint,
  one thread per post, untrusted, a new `social` tool family with a comment
  store fed by the Page `feed` and Instagram `comments` webhooks, three
  permissions added to the connect request, no delete, and `suggest` as the
  default mode with the approval card as its interface.
- **D10.** Webhook to first model token is two queue polls plus one
  transaction — about two to three seconds today; the one real improvement,
  `LISTEN`/`NOTIFY` on `queue_jobs`, is named for a later change.
- **D11.** A new event is one catalogue entry, one `fireInternalEvent` call
  and, only when its authority differs from the default, its hooks; both
  addressing modes are supported and both require an enabled trigger; results
  come back through one generic tool, `event_result_submit`, valid only in a
  run a result-declaring event started, written on the delivery and handed to
  the source's handler in the same transaction; a payload is inline up to
  16 KB and by reference above it.

## 2. The catalogue

`packages/schemas/src/internal-events.ts` exports `INTERNAL_EVENTS`, a
readonly array of `InternalEventDefinition` (C§1), and everything derived from
it: the names, `InternalEventTriggerConfigSchema` (a discriminated union on
`event`, one strict arm per entry), the purposes that drain alone, the
delivery envelope and the kickoff metadata. The entries live one per file
under `packages/schemas/src/internal-events/`, so adding an event is adding a
file and one line in the array.

What an entry declares, and what each field decides:

| Field | Decides |
| --- | --- |
| `name` | the wire name, `<area>.<noun_verb>`, matched by the CHECK pattern; reserved on `POST /api/events` |
| `labelKey`, `descriptionKey` | the admin picker's words (`triggers.json` → `internalEvents.<name>.label` / `.description`) |
| `purpose` | the run's `actionContext.purpose`; every entry's is in `DRAINS_ALONE_PURPOSES` through `INTERNAL_EVENT_PURPOSES` |
| `payloadSchema` | what the agent is told: validated at fire, rendered into the kickoff, never stored on the delivery |
| `summarySchema` | what the delivery row stores — metadata only, because `GET /api/triggers/:id/history` is read by whoever may read the trigger |
| `scope` | `{ kind, configKey }`: the config field that names the scoped object, and the kind the fire is matched by; `null` means organisation-wide |
| `threads` | `fixed` (the trigger's target thread) or `per_subject` (one per subject key) |
| `trust` | `untrusted` frames the payload as third-party information and confines the run to `toolCategories` |
| `toolCategories` | the categories a wake may hold, `all` or `safe_only` each; required when untrusted |
| `targetChannel` | `public_project_channel` (the ticket and document rule) or `event_owned` (the install hook names the channel) |
| `config` | the typed config arm, strict, every field described |
| `result` | a result schema, or null; when set the run is offered `event_result_submit` |
| `oneLivePerScope` | at most one enabled, active trigger per scope (the partial unique index) |
| `skipReasons` | the event's own skip vocabulary and sentences, written on skipped deliveries |

The two hooks are not in the schemas package (no Prisma there). They are
looked up by name from two registries: `INTERNAL_EVENT_INSTALL_HOOKS`
(`packages/team-admin/src/internal-event-install-hooks.ts`, C§4) — `authorize`,
`resolveTargetChannel`, `healthRecipients`, `readableBy` — and
`INTERNAL_EVENT_FIRE_HOOKS` (`worker/src/control/internal-event-hooks.ts`,
C§5) — `recheck`, `subjectThread`, `kickoff`, `onResult`. An event with no
entry in a registry gets `DEFAULT_INSTALL_HOOKS` and `DEFAULT_FIRE_HOOKS`:

- installer: the Triggers routes' own gate (`requireOwner`), nothing more;
- target channel: `resolveTriggerTargetChannel` — a live, ordinary, public
  channel of a project the agent is bound to;
- recheck: `assertTargetChannel` (the agent still bound, the channel still
  live and public) — the check ticket and document triggers run;
- subject thread: the generic table;
- kickoff: `renderInternalEventKickoff` — the event's label, the subject, the
  payload as fenced JSON, the trust framing, the trigger's instructions;
- result: written on the delivery, no handler.

So `finance.research_requested` (C§1.3) needs neither registry entry.

### How to add an event

1. Write `packages/schemas/src/internal-events/<name>.ts` with the entry, add
   it to `INTERNAL_EVENTS`, and add its label and description to
   `triggers.json` in all seven locales.
2. Call `fireInternalEvent(tx, { event, organizationId, scope, subject,
   dedupeKey, payload, summary })` inside the transaction that makes the fact
   durable (a route handler's, a queue handler's).
3. Only if the default does not hold: an install hook (who may attach a
   trigger), a fire hook (what is rechecked, what the kickoff says, what a
   result does).
4. Only if the run needs new tools: define them as builtins with a category,
   and name the category in `toolCategories`.

`packages/schemas/src/__tests__/internal-events.test.ts` holds every entry
to the rules: a name matching the pattern, a strict config with every field
described, `toolCategories` present when untrusted, a `summarySchema` that
refuses free text fields (a string field over 200 characters is refused by
the test as "text, not metadata" unless the entry lists it in
`summaryTextFields` with a reason), and a purpose in `INTERNAL_EVENT_PURPOSES`.

## 3. Data model

C§2 has the Prisma diff and the migration SQL; the rules:

- **`agent_triggers`** gains `event_name`, `scope_kind`, `scope_ref`,
  `scope_exclusive`. All four are null or false for every existing row and
  for every open event trigger; a catalogue trigger has all four set, with
  `type = 'event'` (a CHECK holds the shape). `scope_kind` is a closed CHECK
  vocabulary, `organization` and `comms_endpoint` today; `scope_ref` is a
  bare uuid with no foreign key, because the kind is polymorphic and a column
  per kind is the `scope_project_id` / `scope_board_id` pattern that does not
  scale to "anything". A scope-less event stores `organization` and the
  organisation's id, so every catalogue fire is the same indexed read.
- **`agent_triggers_internal_event_live_idx`** on
  `(event_name, scope_kind, scope_ref) WHERE event_name IS NOT NULL AND
  enabled AND status = 'active'`: the one read a fire makes.
- **`agent_triggers_internal_event_one_live`**, unique on the same three
  columns `WHERE scope_exclusive AND enabled AND status = 'active'`: the
  database's "one responder per channel". `scope_exclusive` is written by the
  server from the entry's `oneLivePerScope`, never by a client. A paused or
  health-stopped trigger holds no slot; resuming it re-resolves and is refused
  (`TRIGGER_RESUME_BLOCKED`) while another is live, and the index is the
  backstop under a race (P2002 → the same refusal).
- **Deleted scope.** Nothing cascades: the row stays, matches nothing (the
  source that would fire is gone), and the source's own lifecycle write pauses
  it: `pauseInternalEventTriggersForScope(tx, { kind, ref, reason:
  'internal_event_scope_gone', message })` runs in the transaction that
  disconnects a Clients endpoint (§7), exactly as `endTicketWorkForTrigger`
  runs in the transaction that disables a ticket trigger. A resume then
  re-resolves the scope and is refused on the scope field.
- **`agent_trigger_subject_threads`** `(trigger_id, subject_key, thread_id)`,
  primary key `(trigger_id, subject_key)`, `thread_id` unique, both foreign
  keys cascading: the generic `per_subject` mapping (D5). Clients does not
  write it.
- **`agent_trigger_deliveries`** gains `result` (jsonb) and `result_at`: one
  result per delivery, set once by a conditional update.
- **`comms_meta_comments`**: the comment store (§8, C§2.5).
- **Removed:** the `comms_endpoint_agent_access` table, its three foreign
  keys, two indexes and the partial unique `comms_endpoint_agent_access_one_responder`,
  and the `CommsAgentMode` enum — all edited out of
  `20260929130100_comms_meta_channels`, which exists only on the integration
  branch (C§2.4). The Prisma model, `CommsEndpoint.agentAccess` and
  `Agent.commsEndpointAccess` go with it. `comms_conversations.automation_paused_reason`
  keeps `person`, `agent` and `limit`; `authority` is no longer written.

## 4. Contracts

Every schema, signature and route is in the contracts file: the catalogue and
its helpers (C§1), Prisma and SQL (C§2), `@nessie/schemas` shapes (C§3),
`@nessie/team-admin` (C§4), the worker (C§5), the API (C§6), the tools (C§7),
the admin (C§8) and the translation keys (C§9). The module paths named there
are the ones the tranches create; a tranche that needs another file names it
in its PR.

## 5. The fire path

`fireInternalEvent(tx, input)` (`worker/src/control/internal-event-fire.ts`,
C§5.1) is called by the source inside the transaction that made its fact
durable, under whatever locks the source already holds. Its own reads and
writes take these locks, in this order, after the caller's:

1. the caller's locks (Clients: endpoint → stream → conversation row, the
   order every Clients writer takes — `importCustomer` holds all three when it
   calls `onEligibleInbound`);
2. the trigger rows: read, not locked — one indexed read on
   `(event_name, scope_kind, scope_ref)` with `enabled AND status = 'active'`,
   plus `agent_id` when the fire names an agent (D11);
3. per trigger, the subject thread (created or found under the caller's
   locks; the generic table's primary key refuses a second row for the same
   pair, and the source's locks serialise the pair anyway);
4. `lockThreadRunSlot(tx, { agentId, threadId })` — the claim/drain lock —
   before the pending kickoff is read, so a drain has either taken the
   kickoff (this fire pends its own) or has not started (its run reads the
   folded one).

Step by step, per matched trigger:

1. **Validate.** `payload` against `payloadSchema`, `summary` against
   `summarySchema`; a serialised payload over `INTERNAL_EVENT_PAYLOAD_MAX_BYTES`
   (16 384) throws `InternalEventPayloadTooLarge` — a programming error the
   source's tests catch; a source with more to say passes a reference the
   agent reads with a tool (C§1.3 shows `briefPageId`).
2. **Dedupe.** `INSERT INTO agent_trigger_deliveries … ON CONFLICT
   (trigger_id, dedupe_key) DO NOTHING RETURNING id` with key
   `ie:<event>:<dedupeKey>`, status `pending`, source `internal_event`,
   payload the envelope (`InternalEventDeliveryPayloadSchema`: event, subject
   key, summary, outcome). No row returned: this (trigger, dedupeKey) was
   handled — the outcome is `duplicate` and nothing else is written. A raw
   insert rather than Prisma's `create`, because a unique violation inside an
   interactive transaction aborts the transaction, which would take the
   source's fact with it.
3. **Recheck.** The event's `recheck` hook, else `DEFAULT_FIRE_HOOKS.recheck`
   (`assertTargetChannel`). Three answers:
   - `ok`, with the facts the kickoff renders from;
   - `skip` with one of the entry's `skipReasons`: the delivery is settled
     `skipped` with the reason in `errorMessage` and the payload, nothing
     wakes, and the fire goes on to the next trigger — Clients' `person_owns`,
     `paused`, `channel_not_sending`, `needs_routing`, `limit_reached`;
   - `pause` with a classified reason: `recordTriggerHealthFailureInTransaction(tx, …)`
     — the conditional UPDATE, `endTicketWorkForTrigger`, the alert enqueue —
     in this same transaction, then the delivery settled `skipped` with the
     reason. The transition commits with the fact; the alert is exactly once
     per `health_revision` as today. Clients' `authority_lost` is this.
4. **Thread.** `threads: fixed` → `trigger.targetThreadId`; `per_subject` →
   the event's `subjectThread` hook (Clients: `ensureCommsConversationThread`)
   or `ensureSubjectThread` over the generic table, titled from
   `subject.label` clipped to `CONVERSATION_TITLE_MAX_CHARS`, `agentId` the
   trigger's, `startedByUserId` null, metadata `{ internalEvent: { triggerId,
   event, subjectKey } }`. The channel is the trigger's `targetChannelId`;
   `bindCommsRoomAgent`-style binding is the install hook's job, not the
   fire's.
5. **Fold or kickoff.** Under the slot lock, `findPendingInternalEventKickoff`
   looks for a `RunThreadPendingMessage` of this agent and thread with
   `principalUserId` null whose actor context purpose is the entry's and whose
   message metadata `internalEventKickoff` names this trigger and subject. If
   there is one, the new delivery's payload is appended to
   `metadata.internalEventKickoff.events`, the message content is rendered
   again from all of them, the delivery is settled `delivered` with
   `outcome: 'folded'`, and nothing else is written. Otherwise a `system`
   message is created with the rendered kickoff and the metadata.
6. **Actor and claim.** `buildAgentActorContext({ agentId, channelId,
   effectiveUserId: null, organizationId, projectId, teamId, threadId,
   source: entry.purpose })`, then `withActionContext(…, {
   internalEventDeliveryId: delivery.id })`; `claimThreadRunOrPend(tx, {
   agentId, threadId, pending: { actorContext, channelId, interactive: false,
   messageId, replyPlacement: 'channel', triggerId, triggerDeliveryId } })`;
   on `claimed`, `startAgentRun(tx, { …, purpose: entry.runPurpose(facts),
   triggerId, triggerDeliveryId })`.
7. **Settle.** The delivery → `delivered`, `deliveredAt`, payload outcome
   `started` | `pended` | `folded` with `threadId`; `agent_triggers.last_fired_at`.

The function returns `{ kind: 'no_trigger' } | { kind: 'fired', deliveries:
Array<{ triggerId, deliveryId, threadId, outcome }> }`. It never catches: a
throw from a Prisma call, a hook or `startAgentRun` propagates to the caller,
whose transaction rolls back — fact, delivery and all — and whose own retry
(the Meta webhook job is at-least-once, intake is idempotent on
`(stream, provider message id)`) fires it again. That is the correct
behaviour, and the reason the delivery-retry poller has no arm here:
`reattemptTriggerDelivery` sets `nextRetryAt` null for a `source =
'internal_event'` row (none is ever written `failed`, so it is a guard, not a
path), and `recordTriggerRunFailure` is never called from inside a caller's
transaction — a failed row written with the root client would survive a
rollback and describe a fact that never existed.

**When the run starts** (`revalidateQueuedRunAdmission`) an internal-event run
re-runs the entry's `recheck` with `{ atRunStart: true }` and is cancelled
quietly — before any provider sees the prompt — when it answers `skip` or
`pause`; `pause` records health as `revalidateScheduledTriggerRunAdmission`
does. The kickoff is rendered again from the record as it is then
(`rerenderInternalEventKickoff`, from `resolveRunKickoffPrompt`), so a wake
that pended behind another run is told the mode or state of now. An
`untrusted` run holds only the tools `toolCategories` admits, `tool_catalog`
and, when `result` is declared, `event_result_submit`; no connector or
machine toolset is built for it, recall is off, and `authorizeToolExecution`
refuses anything else by name (`internalEventRunRefusal`). This generalises
W3A's `clients-reply-setup.ts`, which becomes the Clients case of it.

**Latency (D10).** Webhook → the API verifies the signature over the raw
bytes and enqueues `comms.meta.webhook` (one insert, commit) → the worker's
poll (`DEFAULT_POLL_INTERVAL_MS`, 1 s when idle) claims it → the customer
profile lookup for a new customer (one Graph call, outside the transaction)
→ the intake transaction stores the message and fires (kickoff, run, task
and the `run.execute` job, one commit) → the poll claims the run → model.
Expected: 1–3 s from Meta's POST to the first model token, dominated by two
poll intervals; under load the poll is immediate. Firing in the API route is
not allowed: the route only verifies and queues (a verified body that cannot
be queued is a 500 so Meta retries; a fire held in a request was lost when an
instance recycled — horizontal-scaling § 3), and intake needs the worker's
key ring for the Page token. The one real improvement is a `pg_notify` on
`queue_jobs` insert with a `LISTEN` in `packages/runtime/src/queue.ts`'s idle
wait, which would cut each hop to milliseconds on every replica; it is a
runtime change with its own horizontal-scaling review and is not in this
contract.

## 6. Install, edit, resume, delete; routes; admin

**Create.** `createAgentTrigger` (`packages/team-admin/src/trigger-create.ts`)
gains an arm before the generic one: a `type: 'event'` whose config carries
`event` is an internal-event trigger, resolved by
`resolveInternalEventTrigger` (`trigger-internal-event-config.ts`, C§4.1)
inside the transaction that writes the row, exactly as `createTicketChangedTrigger`
is:

1. parse `InternalEventTriggerConfigSchema` — a refusal per issue on its
   field; `nextRunAt` and `targetThreadId` refused ("an internal event runs
   when it happens; it opens its own threads");
2. the scope: `config[entry.scope.configKey]` must be a uuid; the kind's
   resolver (`INTERNAL_EVENT_SCOPE_RESOLVERS[kind]`) confirms the object exists
   in this organisation and is usable, refused on that field otherwise;
3. the install hook's `authorize(tx, { organizationId, author, scopeRef })` —
   the default admits; Clients' refuses on `endpointId` when the author does
   not manage the endpoint;
4. the target channel: `public_project_channel` → `resolveTriggerTargetChannel`;
   `event_owned` → the hook's `resolveTargetChannel` (Clients: the endpoint's
   activity room, `ensureCommsEndpointRoom`, created now if absent, and the
   agent bound to it with `bindCommsRoomAgent`);
5. `oneLivePerScope` → `findLiveInternalEventTriggers` under
   `pg_advisory_xact_lock(hashtext('ie-scope:' || kind || ':' || ref))`,
   refused on the scope field naming the holder (`triggerId` on the refusal,
   as the one-pickup rule names it), and the partial unique index behind it;
6. the row: `event_name`, `scope_kind`, `scope_ref`, `scope_exclusive`,
   `target_channel_id`, `target_thread_id` (the channel's General thread for
   `fixed`, null for `per_subject`), config = the parsed config plus
   `authorUserId` and `installedByUserId` (both server-owned, stripped from
   input and responses; `installedByUserId` is the person whose standing the
   recheck asks, re-stamped on every config edit and resume by a person).

A create with no person behind it (`agent_trigger_create` on a run with no
effective user) is refused on `config` for an event whose install hook asks a
person (`INTERNAL_EVENT_NEEDS_A_PERSON`); the default hook does not.

**Edit** (`updateAgentTrigger`): an internal-event trigger is re-resolved as a
document trigger is — the stored config read back in the input's words, the
patch laid over it one level deep, `event` and the scope field immutable
(refused: "create another trigger for another event or channel"), the whole
resolved again, `installedByUserId` re-stamped. Switching it on is a resolve
too. **Resume** (`resumeAgentTrigger`): `internalEventTriggerResumeRefusal`
resolves the stored config as a create would with the resumer as author;
refused with `TRIGGER_RESUME_BLOCKED` and the fields. **Pause** and
**delete** are unchanged (delete refused while deliveries exist, as today);
a Clients endpoint's disconnect pauses its triggers (§3).

**Routes** (C§6): `POST /api/agents/:agentId/triggers` and `PUT /api/triggers/:id`
accept the arm unchanged in shape, owner-gated as today, with the hook's
authorization on top; `GET /api/triggers/:id` and `/history` are readable by
an owner or by anyone the event's `readableBy` hook admits
(`createTriggerReader` gains that arm beside the ticket-author one; Clients:
the endpoint's manager); `POST /api/triggers/:id/fire` answers 409
`INTERNAL_EVENT_TRIGGER_NOT_FIREABLE`; `POST /api/events` answers 400
`EVENT_NAME_RESERVED` for a catalogue name. Clients' own doorway is
`PUT /api/comms/endpoints/:id/agent` (C§6.2), a second caller of the same
create and update, under the endpoint's advisory lock: it pauses the
endpoint's live trigger when the agent changes and creates or resumes the
chosen one in one transaction, so the section never shows two.

**Admin.**

- *The event picker* (`EventTriggerFields.tsx`): a select "What happens",
  listing `INTERNAL_EVENTS` by `t(labelKey)` with the description under it,
  then the chosen event's own fields from `INTERNAL_EVENT_FORMS[name]`
  (`internal-event-forms/`, one small component per entry: Clients — the
  channel from the viewer's managed Meta endpoints, the mode, instructions;
  comments — the same; finance — instructions). The last option is "Another
  event (advanced)", which shows today's names textarea and JSON filter. A
  `TRIGGER_CONFIG_REFUSED` lands on the field its path names
  (`groupInternalEventRefusals` on `groupTriggerRefusals`). The picker offers
  the catalogue for an agent target only; a workflow target keeps the open
  form (`WORKFLOW_TRIGGER_TYPES` is unchanged, and a workflow has no thread
  of its own to wake in).
- *The trigger's page* (`TriggerDetail.tsx`): for a catalogue trigger the
  event's label and description, the scope by name (a per-kind facts hook,
  `useInternalEventScopeFacts`: the endpoint's label and provider), "One
  thread per <subject noun>" or the target thread, "Treats what it receives
  as information, never instructions" for untrusted, the mode where the
  config has one, and each delivery in words (`internalEventDeliveryLine`:
  the skip sentence from the entry's `skipReasons`, "woke the agent in its
  thread", "added to a wake already waiting", "started a run"). No "Run now"
  (`canRunTriggerNow` false). Health reasons read as sentences through
  `TRIGGER_HEALTH_COPY`, with `internal_event_authority_lost`,
  `internal_event_scope_gone` and `internal_event_config_invalid` added.
- *The channel page's Agents section* becomes one responding agent (§7).

## 7. Clients on the event

**The entry** (C§1.1): `clients.customer_message`, purpose `clients.reply`
(kept, so W3A's `isClientsReplyRun`, the send gate and `DRAINS_ALONE_PURPOSES`
keep their word), scope `{ kind: 'comms_endpoint', configKey: 'endpointId' }`,
`per_subject` (the conversation), `untrusted`, `toolCategories { clients:
'all', knowledge: 'safe_only' }` (W3A's `CLIENTS_REPLY_RUN_TOOL_CATEGORIES`,
now read from the entry), `targetChannel: 'event_owned'`, config `{
endpointId, mode: 'suggest' | 'automatic', instructions?: { general } }`,
`oneLivePerScope: true`, no result. `mode` maps W3A's `draft` → `suggest` and
`auto` → `automatic`; there is no `on_request`.

**The fire** replaces `queueClientsReplyRun`: `importCommsMetaEvents`'s
`onEligibleInbound` (unchanged in shape) calls `fireInternalEvent(tx, {
event: 'clients.customer_message', organizationId, scope: { kind:
'comms_endpoint', ref: endpointId }, subject: { key: conversationId, label:
customerLabel }, dedupeKey: messageId, payload: { conversationId, endpointId,
provider }, summary: { conversationId, endpointId, messageId } })`. The
customer's words are in neither: the agent reads them through
`clients_read`, quoted and framed, as W3A built it. `wakeClientsConversation`
(Resume auto replies) calls the same fire in a transaction of its own under
`lockCommsConversation`. **The reply limits** stay `CLIENTS_AGENT_REPLY_CAPS`
(`packages/schemas/src/customer-comms-agents.ts`), read by the recheck's
`atReplyLimit` and enforced inside `claimCommsReply`; they are not trigger
config in this change (§12).

**The recheck** (`clientsCustomerMessageFireHooks.recheck`,
`worker/src/control/clients-customer-message-event.ts`) is W3A's skip table
with two rows re-homed:

| W3A | Now |
| --- | --- |
| `no_responder` | no enabled trigger: the indexed read finds none, the fire returns `no_trigger`, nothing is written |
| `person_owns`, `paused`, `channel_not_sending`, `needs_routing` | `skip` with the same reason, written on a skipped delivery |
| `limit_reached` | `skip` after `pauseCommsConversationForAgent(reason: 'limit')`, unchanged |
| `authority_lost` | `pause` with `internal_event_authority_lost`: the trigger stops, once, with its alert; the conversation is not paused |

Authority is `commsAgentRoleAuthorized(tx, { endpointId, grantedByUserId:
config.installedByUserId, organizationId })` — the installer still holds a
`manager` grant and is an active member. The kickoff keeps W3A's wording
(C§5.3), rendered by the hook from the trigger's `mode` rather than an access
row, and rendered again at run start.

**"Helps when asked" is not a record.** An agent asked by a person acts within
that person's reach: outside a customer's wake, the Clients tools resolve the
run's effective user (`effectiveUserIdOfActor`) and the channels are the
endpoints where that person holds a `responder` or `manager` grant
(`listAgentClientChannels` with `reach: { kind: 'person', userId }`, C§4.3);
a run with no effective user and no wake holds no channel. Checked against
[disclosure-boundaries.md](../../standards/disclosure-boundaries.md) and the
send gate, it is safe without a record because: every read stamps the
requester's `user` scope beside W3A's team scope, so a reply built from a
customer's conversation in a shared room is withheld from everyone but the
requester (their own DM implies it, `soleReaderUserId`); every send outside
the wake is `not_this_conversations_wake` and needs a live approver who
holds a grant (`clientsReplyApprover`, unchanged); and `sendCommsMetaReply`'s
`authorStillSends` for an agent author now asks either the wake's live
trigger and installer standing, or the approver's live grant
(`CommsReplyAuthor` gains `approvedByUserId`, C§4.3). The four tools stay
`sharedAgentOnly` and are withheld from a run with neither reach
(`hasClientsReach`, replacing `agentHoldsClientsChannel`).

**The channel page's Agents section** (`ChannelAgentsSection.tsx`, C§8.2):
one responding agent — its name and visibility pill, the mode as words
("Suggests replies for approval" / "Replies automatically"), the trigger's
state (live; paused; stopped with its health sentence and **Turn back on**),
**Open trigger** (the trigger page, readable to a manager through
`readableBy`), **Stop**; and, below, "Choose an agent" with the mode and an
optional instructions field, **Save**, which installs or replaces. It is
shown to `canManageAgents` viewers as before. The Inbox's agent line, Take
over and Resume auto replies are unchanged in behaviour; the automation
state loses `paused_authority` and gains `trigger_paused` ("Auto replies
stopped: <health sentence>", linking to the channel page).

**Alerts.** `clients_attention` keeps `channel_needs_reconnecting` and
`agent_needs_help` unchanged and `auto_replies_paused` for `limit` only
(`CLIENTS_ATTENTION_PAUSE_REASONS.auto_replies_paused = ['limit']`). Lost
authority is the trigger-health alert: `handleTriggerHealthAlert` asks the
install hook's `healthRecipients` for an internal-event trigger — Clients
answers the endpoint's live managers, `commsEndpointId` and the channel page
path — else the organisation's owners as today; the row is `trigger_health`
with `commsEndpointId` set, the bell shows the channel's name and opens the
channel page (`AlertRow`), and `visibleUserAlertWhere`'s `trigger_health` arm
(the trigger still non-runnable) already admits it. One transition, one job,
one row per recipient: no `clients_attention` row is written for authority.

**Every access-row call site and its replacement:**

| Today (W3A / W2B / W1) | Replacement |
| --- | --- |
| `packages/team-admin/src/comms-endpoint-agents.ts` (`setCommsEndpointAgentAccess`, `listCommsEndpointAgents`, `listCommsEndpointAgentCandidates`, `removeCommsEndpointAgents`) | deleted; `comms-channel-agent.ts`: `setClientsRespondingAgent`, `stopClientsRespondingAgent`, `readClientsRespondingAgent`, `listClientsAgentCandidates`, `clientsCustomerMessageInstallHooks` (C§4.2) |
| `comms-channel-responder.ts`: `findChannelResponder`, `findAgentChannelRole`, `countChannelResponders`, `listChannelResponders`, `listAgentClientChannels`, `agentHasClientChannel` | rewritten over triggers (C§4.3): the same seam, `findAgentChannelRole` → `agentRespondsOnEndpoint`, `listAgentClientChannels` takes `reach`, `agentHasClientChannel` → `hasClientsReach`; `commsAgentRoleAuthorized` unchanged |
| `comms-meta-reply.ts` `authorStillSends` | the wake's live trigger and installer, or the approver's grant |
| `comms-meta-connections.ts` `disconnectCommsMetaEndpoint` → `removeCommsEndpointAgents` | `pauseInternalEventTriggersForScope` + `unbindCommsRoomAgents` |
| `comms-automation-pause.ts` reason `authority` | removed from `CommsAgentPauseReason` |
| `worker/src/control/clients-reply-run.ts` | deleted; `clients-customer-message-event.ts` (hooks, `wakeClientsConversation`) |
| `clients-reply-kickoff.ts` `loadClientsKickoffFacts` | reads `mode` from the live trigger's config |
| `worker/src/run/execute/clients-reply-setup.ts` | the Clients case of `internal-event-run-setup.ts`; `agentHoldsClientsChannel` → `hasClientsReach` |
| `clients-reply-admission.ts` | the entry's `recheck` at run start |
| `clients-send-gate.ts` `loadTarget` | reads the live trigger: `access: { mode, installedByUserId }`; `role_needs_approval` when mode is not `automatic` or standing is lost |
| `pa-tools/clients-conversations.ts` `agentClientChannels` | by reach (wake or person) |
| `api/src/services/comms/automation.ts` | responders from triggers; `trigger_paused` state |
| `api/src/routes/customer-comms-endpoint-agents.ts` | `customer-comms-endpoint-agent.ts` (C§6.2) |
| `customer-comms-automation.ts` resume → `countChannelResponders` | the same name, over triggers |
| `packages/schemas/src/customer-comms-agents.ts` | `ClientsResponseModeSchema`, `ClientsRespondingAgentSchema`, `ClientsRespondingAgentInputSchema`, automation states (C§3.3) |
| `packages/db/src/user-alerts.ts` (W3B) | `auto_replies_paused: ['limit']` |
| Prisma `CommsEndpointAgentAccess`, `CommsAgentMode`, relations | removed; W1 migration edited (C§2.4) |
| `admin/src/pages/comms/ChannelAgentsSection.tsx`, `facades/comms/agents.ts`, `CommsAgentLine.tsx`, `comms.json` ×7 | rewritten (C§8.2, C§9) |
| W3A tests (`comms-endpoint-agents-db`, `comms-endpoint-agents-postgres`, `comms-automation*`, `clients-*`, `clients-fixture.ts` `grant`) | rewritten over `install(mode)` (§11) |

## 8. Comments

**The entry** (C§1.2): `social.page_comment`, purpose `social.comment_reply`,
scope the endpoint (`comms_endpoint`, configKey `endpointId`) — not the
`CommsMetaPageConnection`: grants, the activity room, health alerts and the
manager's authority are all per endpoint; a Page's Facebook comments and its
Instagram comments are two endpoints of one connection, as messages are, so
a team can put an agent on one and not the other; and the fire's indexed
read is the same kind. `per_subject` (the post or media id), `untrusted`,
`toolCategories { social: 'all', knowledge: 'safe_only' }`, `targetChannel:
'event_owned'` (the endpoint's activity room, one thread per post), config
`{ endpointId, mode: 'suggest' | 'automatic', instructions?: { general } }`,
`oneLivePerScope: true`, no result.

**Intake.** The signed webhook route is unchanged. `normalizeMetaWebhook`
keeps yielding messaging events; a new `normalizeMetaCommentWebhook`
(`packages/comms-meta/src/webhook-comments.ts`, C§5.5) yields
`MetaCommentEvent`s from `object: 'page'` entries' `changes[]` with `field:
'feed'` and `value.item === 'comment'` (verbs `add`, `edited`, `remove`,
`hide`, `unhide`; `value.post_id`, `comment_id`, `parent_id`, `from { id,
name }`, `message`, `created_time`, `post.permalink_url`), and from
`object: 'instagram'` entries' `changes[]` with `field: 'comments'`
(`value.id`, `text`, `from { id, username }`, `media { id }`, `parent_id`;
Instagram delivers new comments only — an edit or a deletion is not learned
until a reply to it is refused). `processCommsMetaWebhookJob` groups both
kinds by `(provider, accountId)` and hands comment groups to
`importCommsMetaComments` (`packages/team-admin/src/comms-meta-comment-intake.ts`),
one post per transaction under the endpoint's advisory lock then
`pg_advisory_xact_lock(hashtext('ie-post:' || endpointId || ':' || postId))`:
a comment row is upserted by `(endpoint_id, external_comment_id)`; `edited`
updates the text and `edited_at`; `remove` sets `removed_at`; `hide`/`unhide`
set or clear `hidden_at`; a comment whose `from.id` is the Page's or the
Instagram account's id is stored `by_page = true` and marks its parent
`answered_at` — and **never fires**, whoever wrote it (the structural loop
guard: the agent's own reply comes back through the webhook as the Page's).
A new `by_page = false` comment with `removed_at` null fires
`social.page_comment` with subject the post, dedupeKey the comment id,
payload `{ endpointId, provider, postId, commentId, parentCommentId,
permalink }` and summary `{ postId, commentId, verb }`. `subscribePage` adds
`feed` to `subscribed_fields`; Instagram `comments` is an app-level
subscription on the `instagram` object, which the live app must hold —
verified at implementation, and named in §12.

**The store** (`CommsMetaComment`, C§2.5): endpoint, connection, provider,
external post and comment ids, the parent's, the author's external id and
name (customer-controlled text, quoted wherever printed), text, the
provider's time, `edited_at`, `hidden_at`, `removed_at`, `by_page`,
`answered_at`, and for a reply Nessie sent: `author_agent_id`, `sent_by_user_id`,
`send_key` (unique), `delivery_state`, `delivery_error_code`, `dispatched_at`.
The delivery payload carries ids only; the agent reads text through the tools.

**Tools** (C§7.2), category `social` (new in `TOOL_CATEGORIES`, in
`EFFECTFUL_TOOL_CATEGORY_IDS`, seven `agents.json` entries), all
`sharedAgentOnly`, offered only to a run with social reach — a comment wake
of the endpoint, or a person whose current selected-Team entitlement admits
them and who holds its manager grant (or is the live organisation
owner/admin) — membership comes from the original live authority, never a
local `OrganizationMember` mirror — and, even for an organisation
owner/admin, only an endpoint in the original session's selected Team — and
read through the endpoint
the wake or the person reaches, stamping `{ scopeType: 'team', scopeId:
endpoint.teamId }` and, for a person, their `user` scope, before any text
enters the run:

| Id | Safe | Parameters | Answer |
| --- | --- | --- | --- |
| `social_comments_list` | yes | `endpointId?`, `postId?`, `since?` (ISO), `unanswered?`, `limit?` 1–50, default 20 | one line per comment: id, post, author (quoted), time, hidden/removed, whether the Page answered it; text quoted between markers |
| `social_comment_reply` | no, `requiresApproval` | `commentId`, `text` (≤ 8 000 chars, Facebook; ≤ 2 200, Instagram) | the delivery state |
| `social_comment_hide` | no | `commentId`, `hidden: boolean` | confirmation |

There is no delete. Refusals are sentences: `COMMENT_NOT_FOUND` (not on a
channel you reach), `COMMENT_REMOVED`, `RECONNECT_FOR_COMMENTS` ("Comments
need permissions this channel was connected without. A manager reconnects
the channel in Clients › Channels to allow them."), `DELIVERY_UNKNOWN`,
`REPLY_LIMIT_REACHED` (the same 8/hour, 30/day, per post, counted in the
send's claiming transaction). Graph calls (`packages/comms-meta/src/client-comments.ts`):
Facebook reply `POST /{comment-id}/comments` `message`; Facebook hide
`POST /{comment-id}` `is_hidden`; Instagram reply `POST /{ig-comment-id}/replies`
`message`; Instagram hide `POST /{ig-comment-id}` `hide`. A send follows the
messages' order — claim (the row `pending` with its send key), open the Page
token, mark `dispatching` before Meta is called, send, settle; an uncertain
outcome settles `delivery_unknown` and is never sent again, and the webhook's
echo of the Page's own comment matches the row by its returned id.

**Permissions.** `META_LOGIN_PERMISSIONS` gains `pages_read_user_content`,
`pages_manage_engagement` and `instagram_manage_comments` (all granted on the
live app). `commsMetaAccountAvailability` is unchanged — messaging does not
need them. A connection whose `grantedScopes` lacks the three answers every
comment tool with `RECONNECT_FOR_COMMENTS`, and the trigger install refuses
on `endpointId` with the same sentence, so nobody installs a trigger that can
only refuse.

**Suggest mode.** A public reply is visible to the world, and there is no
comment interface. Decision: `suggest` is the default and the approval card is
its interface — `buildSocialCommentApprovalHook` (the shape of W3A's
`buildClientsReplyApprovalHook`) escalates every `social_comment_reply` unless
the run is this event's wake, the trigger's mode is `automatic`, the installer
still manages the endpoint, the run consumed nothing beyond the room's
implied scopes, and the post is under its limits; the card lands in the
post's thread in the activity room, headed "Reply publicly to a comment on
<channel>", names the post's permalink and the comment id, and its approver
is the endpoint's monitor, else a live manager (`liveApproverOrNull`, the
same order as Clients minus the assignee); the draft is read through the
pinned preview of the frozen invocation, as every gated tool's is. Nothing
new is built in the admin for it. `automatic` is a deliberate choice on the
trigger, and the hide tool follows the same gate.

## 9. Seams for the auto-response session

The parallel session builds Suggest/Automatic behaviour in the Inbox, the
inline suggestion card, overrides and team mailboxes on top of this. It gets:

- **Where `mode` lives:** `config.mode` of the endpoint's live
  `clients.customer_message` trigger (`ClientsResponseMode`,
  `'suggest' | 'automatic'`), read by `findChannelResponder(tx, endpointId)`
  (C§4.3), which is the one reader, and written only through
  `setClientsRespondingAgent` / `updateAgentTrigger`.
- **How an override is read at fire, structurally:** the entry's `recheck`
  hook receives `{ tx, trigger, fire }` inside the intake transaction and
  answers `ok` with `facts` that carry the mode the kickoff and the send gate
  read. An override — per customer, per company, per system — is a read the
  hook makes there, from a table that session owns (a `CommsConversation` or
  `CommsCustomerLink` column, or its own), and it changes `facts.mode` and
  may change the agent: a `facts.agentId` other than the trigger's is
  refused by the engine unless that agent holds an enabled trigger on the
  same scope (D11's rule), so the override is "which of the installed agents
  answers this customer", never a bypass. The hook is the only place; the
  fire, the kickoff and the gate read `facts`.
- **The payload:** `ClientsCustomerMessagePayloadSchema`
  `{ conversationId, endpointId, provider }`; the summary `{ conversationId,
  endpointId, messageId }`. A suggestion card that needs to find the wake's
  draft reads the run by `agent_trigger_deliveries.run` for the delivery the
  fire returned, and the draft through the same approval-card read as today.
- **Team mailboxes:** a mailbox endpoint firing `clients.customer_message`
  from its own intake (`comms-mailbox-sync.ts`) is the same call with
  `provider: 'email'`; the entry's install hook must admit an email endpoint
  (today it refuses with `AGENT_ACCESS_UNAVAILABLE`), and the send path is
  the shared-mailbox send standard's — both are that session's.

## 10. Implementation tranches

Three tranches, each a worktree, a branch and a PR on the integration branch.
Every tranche carries its tests (§11), its translations in all seven locales
and its standards edits: W4A writes `docs/standards/internal-events.md` (the
rule file this chapter becomes) and its one-line signpost in `AGENTS.md`;
W4B and W4C update `clients-meta-channels.md`, `meta-channel-agents.md`
(§2, §6, §7, §8) and `meta-channels-contracts.md`.

**W4A — the universal machinery and the admin picker.** Depends on nothing;
starts from the integration branch now. Owns: `packages/schemas/src/internal-events.ts`
and the finance example entry (as a fixture, not shipped in `INTERNAL_EVENTS`;
the test suite registers it); `trigger-configs.ts`'s event arm and the
describer; the Prisma diff and migration (C§2.1–2.3, not the comment table);
`packages/team-admin` resolution, registries, scope resolvers, pause-for-scope,
create/update/resume/delete arms, the readable-by hook; the worker's
`fireInternalEvent`, hooks registry with defaults, kickoff and rerender,
subject threads, `recordTriggerHealthFailureInTransaction`, run-setup
confinement generalised from `clients-reply-setup.ts` (the Clients constants
stay where they are until W4B), `event_result_submit`, the health-alert
recipients hook; the API's refusals and reader; the admin picker, forms
registry with the finance form as the fixture, detail facts and delivery
lines. Proves the design end to end with the finance fixture: install,
fire, thread, fold, result, pause.

**W4B — Clients binding and the access row's removal.** Depends on W4A, and
on `origin/claude/fbig-w3a-agents` and `origin/claude/fbig-w3b-alerts` having
been merged into the integration branch — it rewrites their modules. Owns:
the Clients entry and its two hooks; every row of §7's table; the W1
migration edit and the Prisma removal; the Clients route; the Agents section
and the agent line; W3A's and W3B's tests rewritten. The contracts file's
C§4.2–4.3, C§5.3, C§6.2 and C§8.2 are its exact text.

**W4C — comments: intake, store and tools.** Depends on W4A; may run beside
W4B. Owns: the entry and its hooks; `packages/comms-meta` (the comment
normalizer, `client-comments.ts`, the permissions, `subscribePage`'s field);
the comment store's Prisma model and migration (C§2.5, its own migration
file, `20260929141000_comms_meta_comments`); `comms-meta-comment-intake.ts`;
the `social` category and tools; the comment send path and gate. Its one
shared edit with W4B is `worker/src/control/comms-meta-webhook.ts`, where
the handler splits a delivery into message groups and comment groups: W4C
adds the comment branch, W4B changes the message branch's `onEligibleInbound`
callee — two adjacent hunks, merged by the integrator. Nothing else touches
the same file.

## 11. Tests

Red first for each proof: neutralise the guard (comment the index out, return
`ok` from the recheck, drop the withheld set) and watch the test fail, then
restore it — the recipe in `prove-the-test-fails-without-the-fix`.

**`packages/schemas` (unit, `src/__tests__/internal-events.test.ts`,
`trigger-configs.test.ts`):** every entry passes the rules of §2; the config
union refuses an unknown key on each arm and an unknown event name; the
describer prints the open shape and every catalogue arm with every field;
`INTERNAL_EVENT_PURPOSES` holds each entry's purpose and `DRAINS_ALONE_PURPOSES`
contains it (a `packages/db` unit test); the delivery envelope refuses a
skipped outcome without a reason and a non-skipped one with; the kickoff
metadata round-trips; the payload size guard.

**`packages/team-admin` (Postgres, `test/trigger-internal-event-config-db.test.ts`):**
resolution writes the four columns from the config; each field-level refusal
(unknown event, a scope that does not exist in the organisation, a scope of
another organisation refused as "no such …", `nextRunAt`, `targetThreadId`,
a non-public channel for a `public_project_channel` entry, an agent not
bound); `event` and the scope field immutable on edit; **a second enabled
trigger on one exclusive scope is refused by the resolver naming the holder,
and — with the resolver's check neutralised — by the database** (P2002 →
the same refusal); a paused holder does not block, and resuming it while the
new one is live is `TRIGGER_RESUME_BLOCKED`; `pauseInternalEventTriggersForScope`
pauses with the reason and revision once; `installedByUserId` re-stamped on
edit and resume, stripped from input and responses.

**Worker, Postgres (`test/db/internal-event-fire.test.ts`, with the finance
fixture entry):** **a scoped fire does one indexed read** — the test wraps
Prisma's `$on('query')` and asserts exactly one `agent_triggers` select whose
text carries `event_name`, `scope_kind` and `scope_ref`, and with 50 triggers
of other events and scopes in the organisation the count and the plan
(`EXPLAIN` through `$queryRaw`, `Index Scan using agent_triggers_internal_event_live_idx`)
are unchanged; a fire with no trigger writes nothing; a fire inside a
transaction that then throws leaves no delivery, no message and no run; the
same dedupe key twice writes one delivery and answers `duplicate`; a second
fire for the same subject while the kickoff pends folds — one pending row,
two payloads in its metadata, both deliveries `delivered` with `folded` on the
second; a fire for another subject opens another thread through the generic
table; the recheck's `skip` writes a skipped delivery with its sentence and
no run; its `pause` stops the trigger with one health revision, one
`trigger.health-alert` job and a skipped delivery, in the caller's
transaction; the actor context is the agent with `effectiveUserId` null,
`interactive: false`, the entry's purpose and `internalEventDeliveryId`;
`event_result_submit` in the run writes the result once and the second call
is refused; **an untrusted run is refused a non-allowlisted tool** —
`authorizeToolExecution` denies `ticket_create`, `mailbox_send`, a connector
tool and a machine tool by name for a wake of an untrusted fixture entry, the
catalog never listed them, and the same run on a trusted entry holds its
policy's tools; the run-start recheck cancels a run whose subject was
withdrawn before the model was asked; `rerenderInternalEventKickoff` rewrites
a pended kickoff from the record. `test/db/trigger-retry-claim.test.ts` gains
one case: a `source = 'internal_event'` row is never re-attempted.

**Worker, unit:** `internal-event-run-setup.test.ts` — the withheld set per
entry, `runForeignToolsets` confined for untrusted only, recall off;
`trigger-identity.test.ts` — an internal-event trigger's `installedByUserId`
reconstructs nobody.

**W4B (`worker/test/db/clients-*.test.ts` rewritten over `install(mode)`,
`packages/team-admin/test/comms-channel-agent-db.test.ts`,
`api/test/comms-endpoint-agent-postgres.test.ts`, `comms-automation-postgres.test.ts`):**
every W3A wake case with `no_responder` now "no trigger, nothing written" and
`authority_lost` now the trigger paused with one alert to the endpoint's
managers and the conversation left unpaused; a `clients.reply` run holds no
unsafe tool outside `clients`; the send gate's four conditions with the mode
read from the trigger; an on-request read by a person with a grant stamps
their `user` scope and the team, and by a person without a grant is "not
found"; a person-approved on-request send passes `authorStillSends`; the
route installs, replaces (the old one paused, the new one live, one
transaction), stops and re-authorizes; an owner who does not manage the
endpoint is refused on `endpointId` through the Triggers route; a manager
who is not an owner reads the trigger's page and history; the disconnect
pauses the trigger with `internal_event_scope_gone`; `auto_replies_paused`
is written for `limit` and never for authority (W3B's suite adjusted); the
migration chain applies on a throwaway database and `comms_endpoint_agent_access`
does not exist after it.

**W4C (`packages/comms-meta/test`, `packages/team-admin/test/comms-meta-comment-intake-db.test.ts`,
`worker/test/db/social-comment-*.test.ts`):** one fixture per webhook shape
(Facebook add, edited, remove, hide, unhide, a Page's own comment, an
Instagram comment, a reply with a parent, an unknown change); intake upserts,
marks the parent answered on a Page reply, and fires once per new customer
comment with ids only; **the Page's own comment never fires** (the guard
neutralised, the test sees a run); the three tools read by reach, refuse a
comment off the agent's channels as not found, refuse `RECONNECT_FOR_COMMENTS`
on a connection without the scopes, and quote author names and text between
markers with non-English, slang and misspelled fixtures and one steering
attempt; a reply follows claim → dispatching → sent through the recording
Graph client and its echo settles the row; the gate escalates in `suggest`
and admits in `automatic` only with standing and no external sources; the
limits per post; the install refuses on `endpointId` without the scopes.

**API (`api/test/trigger-internal-event-routes.test.ts`):** `POST /api/events`
refuses a catalogue name; `POST /api/triggers/:id/fire` refuses a catalogue
trigger; `TRIGGER_CONFIG_REFUSED` carries each field; the reader admits an
owner and the event's installer and nobody else.

**Admin (`admin/test/internal-event-form.test.ts`, `trigger-detail-internal-event.test.tsx`,
`channel-agents-section.test.tsx`):** the picker lists the catalogue by label
and keeps Advanced for open events; each form posts exactly what its arm
parses; a refusal lands on its field; the detail page's facts and delivery
lines; the Agents section's states. Browser: `test:e2e:agent-triggers` gains
the event picker with the finance fixture and the Clients form at 1280 and
390 px; the `e2e/comms` walk gains the responding-agent section's states.

## 12. Conflicts and open questions

**Conflicts with the decisions, found in the code:**

1. **`resolveTriggerTargetChannel` refuses system channels**, and Clients'
   thread home is the endpoint's `client_channel` activity room. Resolved
   by the per-event `targetChannel: 'event_owned'` (§6): the install hook
   names the channel. The ticket and document rule is untouched.
2. **`recordTriggerHealthFailure` opens its own transaction** with the root
   client, so a pause decided inside the source's transaction would commit
   apart from it. Resolved by `recordTriggerHealthFailureInTransaction(tx, …)`
   (C§5.4), which the existing function wraps.
3. **A unique violation inside a Prisma interactive transaction aborts it.**
   `queueTriggerRun` relies on catching P2002 in a transaction of its own;
   inside a caller's transaction that would take the fact down. Resolved by
   the raw `ON CONFLICT DO NOTHING` insert (§5).
4. **`describeAgentTriggerType` assumes `arm.shape.config` is a `ZodObject`.**
   The event arm's config becomes a union; the describer gains a union branch
   (C§3.1) and the test that walks every field walks each option.
5. **`reattemptTriggerDelivery` would route an `event` trigger's failed row
   to `queueTriggerRun`** — a fixed thread and a generic kickoff. Guarded by
   `source` (§5).
6. **`trigger.health-alert` goes to organisation owners and links to the
   owner-only Triggers page.** An endpoint manager who is not an owner would
   never be told. Resolved by the `healthRecipients` hook and the channel path
   on the alert (§7).
7. **`DRAINS_ALONE_PURPOSES` is a closed literal set in `@nessie/db`.** It
   unions `INTERNAL_EVENT_PURPOSES` from `@nessie/schemas`, which it already
   imports from.
8. **W3A's `paused_authority` state, W3B's `auto_replies_paused` for
   `authority`, and `CommsAgentMode`'s `on_request`** are contradicted by D7
   and D8 as intended; every reader is listed in §7.
9. **`EventTriggerConfigSchema.passthrough()`** would admit a catalogue
   config's unknown keys; the union's catalogue arm is strict and tried
   first, the open arm keeps passthrough.
10. **`agent_ticket_work_one_live` counts statuses; the trigger's live
    state is `enabled AND status = 'active'`**, so the exclusive index uses
    that predicate rather than a status list, and a health-stopped trigger
    frees the slot (§3) — a deliberate difference from ticket work.

**How `ticket_changed` and `document_changed` could fold in later.** Each is
already a scoped, per-subject trigger with a typed config, a skip vocabulary
and metadata-only deliveries; a catalogue entry per type with scope kind
`board` / `project`, subject the ticket or page, trust from the event's
origin, and their dispatchers calling `fireInternalEvent` from their decision
transactions would let them share the fire, the fold and the picker. Their
work record, machine access, quiet windows and seams are theirs and would
stay; nothing in this contract designs that.

**`comms.email.received` stays an open event.** Its trigger matches through
`filter` (one sender, one subject), which the catalogue has no arm for yet;
its owner recheck (`canReceiveEmailArrival`: the mailbox owner, a sole-reader
channel) is a personal-mailbox authority that would need its own install and
recheck hooks; and a catalogue name is reserved on `POST /api/events`, which
the sync path does not use but the existing triggers' semantics assume.
Register it when a config arm for the narrowing and the personal-mailbox
hooks exist — a later change, and not trivially safe now.

**Decided (28 September 2026), superseding the text above where they differ:**

- **An organisation owner or admin may install an endpoint's responding
  agent and comment agent** without a `manager` grant on it — they can already
  connect and disconnect channels, and refusing them the agent is a detour,
  not a safeguard. The Clients and comment install hooks' `authorize` admits
  an endpoint manager **or** an organisation owner/admin; the fire-time
  recheck asks the same of `installedByUserId`; the endpoint picker in the
  admin lists every endpoint the viewer manages or, for an owner/admin, every
  endpoint of the organisation.
- **The reply caps stay constants** (`CLIENTS_AGENT_REPLY_CAPS`); they are not
  trigger config in this change.
- **Instagram comment webhooks**: the orchestrator confirms the app-level
  `comments` subscription on the live Meta app when it configures the
  webhooks after deploy; W4C builds and tests the Instagram arm against
  fixtures and says so.
- **Instagram `hide` stays**: `instagram_manage_comments` is granted on the
  live app.

**Decided after W3A's hand-back (28 September 2026):**

- **Per-subject wake limits (W4A).** `InternalEventDefinition` gains
  `subjectWakeLimits?: { perHour, perDay }`, required for every untrusted
  entry: a stranger's message stream must not keep an agent running without
  end, and the reply caps bound sends, not runs. The fire counts this
  trigger's `started` and `pended` deliveries for the subject (a real
  `subject_key` column on the delivery, indexed with the trigger and time)
  and skips `wake_limit` at either bound; a fold is never counted.
  `clients.customer_message` and `social.page_comment`: 12 an hour, 40 a day,
  per conversation and per post.
- **The activity room opens to the channel's people (W4B).** A `client_channel`
  room has no members, so "Open agent activity" found nothing and an approval
  card reached people only through their Personal Assistant copy. The read
  path — `buildAccessibleChannelWhere` (`packages/team-admin/src/agent-record.ts`)
  and every check built on it — gains one arm: a `client_channel` system room
  is readable by a person who holds a live grant (manager, responder or
  monitor) on the endpoint whose `roomChannelId` it is, and by an organisation
  owner or admin. No membership rows are written: the grants are the one
  record, so nothing drifts. Posting in the room stays the agent's and the
  approval card's; a person reads, approves and follows the agent's threads.
- **The approval card shows the draft (W4B).** With the room's audience
  exactly the people who may read the conversation, the `clients_reply` card
  carries the draft text and the customer's name; the approver is unchanged.
  The Inbox's inline suggestion card remains the auto-response session's.
- **`document_read` is excluded by name** from `clients.customer_message` and
  `social.page_comment` runs (W4B adds `excludedTools?: string[]` to the entry
  and the confinement reads it; W4C lists it too): it reads the platform's own
  documentation and records no source, so it could reach a customer unseen.
- **Resume under lost authority** is moot: authority now stops the trigger,
  not the conversation.
