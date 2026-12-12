# Target contract and migration plan

This is a proposed design. [The activation map](activation-map.md) describes
the inspected implementation; [the overview](overview.md) fixes its revision
and scope. Names in examples below are proposed event/action vocabulary.

## One logical path

Each agent-trigger connection owns a small workflow. Start with the simplest
default, `event → this agent`; open its steps directly from that trigger.
Allow deterministic steps before and after, a bounded classifier or composition
step, and an explicit no-agent outcome. Multiple trigger connections may use
different procedures for the same agent or intentionally share a published
workflow. No mandatory model-authored setup, giant workflow or second Clients
designer is needed.

```text
Incoming message / committed fact / explicit request / due schedule
  → source verification and canonical storage
  → typed event, committed with its durable dispatch
  → configured trigger match and authority admission
  → pinned workflow version and workflow run
  → deterministic actions / explicit classifier or agent step / durable wait
  → authorized result or effect and durable receipt
```

An agent becomes an action a workflow may choose to execute. Simple
conversation response uses a built-in trigger matcher and one-step default
workflow, configured at the agent/channel connection rather than creating a
trigger configuration per message. Preserve room membership, explicit mention,
direct-message and eligibility rules before admitting a turn; retain optional
semantic engagement and current thread serialization/response latency. A
person does not have to author a graph just to talk. The existing trigger
scheduler and workflow runner remain the execution owners.

"Only triggers" applies to new logical assignments. Approval answers, timer
wakes, task completion and crash recovery carry signals into an already
authorized workflow. They do not rerun root trigger matching or create a new
assignment. Any successor physical Run retains its root activation ancestry.
This prevents retries from sending twice or refreshing a depleted budget.
Every new root Run must be created by a workflow step descended from one
activation receipt that records its matched trigger delivery or correlated
set of deliveries. There is no alternate admission service allowed to
create a root Run without that ownership.

## Clients: every incoming message uses this boundary

Canonical `clients.message_received` must sit after normalized `CommsMessage`
storage and before responder selection. All supported conversation providers
call it: shared email, SMS/MMS, Facebook Messenger and Instagram DMs. New adapters must implement
it to become message-capable. It is not an email-specific event renamed later.

Public comments are included in unification through their existing typed
`social.page_comment` event and the same trigger/workflow runtime. They retain
public-reply authority and their own source record; they are not coerced into
private `CommsMessage` conversations. Ordinary Nessie chat and private mailbox
events likewise use their own schemas through that same runtime.

The event carries IDs/references and structural facts:

- Stable event/source receipt ID and schema version; source revision when
  updates are supported; occurred and received timestamps.
- Organization and selected team, endpoint, conversation, stream and canonical
  message IDs; external provider IDs in a provider-owned reference.
- Direction and actor kind, historical/import status, attachment references,
  source trust, and causation/correlation IDs.
- Capability references for supported content kinds, reply routes, draft,
  attachment, approval, delivery/read status and provider reply-window rules.
- Source authorization/consent revision reference. An external sender is
  untrusted content authorship, never the workflow's execution principal.

Do not put message bodies, subjects, credentials, arbitrary provider objects
or copied human profiles in a generic trigger log. Authorized actions resolve
exact content just in time, with disclosure provenance on their outputs.
Attachment-only messages remain messages. Reading/transcribing an attachment
is a separate, visibly priced action, not an invisible intake model call.

Deduplicate source receipts before dispatch. Store message + dispatch in one
transaction; use the existing PostgreSQL queue as the outbox, retaining each
provider's canonical receipt. Source sync can succeed without a responder;
record no-match/disabled reasons without inventing an agent run. Do not put
the workflow's long-running actions inside the provider intake transaction.

Responses, imports, receipts and echoes need explicit event semantics:

- A real new inbound customer message may start or signal a workflow.
- A sender's later message while work is active folds/signals by conversation
  policy, with bounded batches; it must not compete with an old snapshot send.
- Historical import indexes/stores content but does not authorize replies.
- Outgoing sends, delivery/read status, provider echoes and retry duplicates
  never masquerade as new customer messages. Statuses may signal an existing
  wait or an explicitly configured status trigger.
- Human assignment, pause, grant revocation, changed folder policy or changed
  conversation/send revision invalidate pending automated actions through the
  same existing checks, even if a workflow has already matched.

Use an endpoint to select the admitted **responder** trigger/workflow, and
enforce exclusive response ownership at the conversation/reply-claim/send-fence
boundary. A conversation can span several endpoints/streams; those must not
independently send competing replies. Separately authorized observational
workflows may fan out, but cannot each claim the response slot. During migration choose one
owner for a source: legacy responder or new workflow, never both. Channel
specific rules live in typed admission/dispatch services, not duplicated
graph expressions or prompt instructions.

## Trigger, workflow and action responsibilities

**Trigger:** which structural event, source/scope, optional structural filters,
enabled state, target workflow version, concurrency/coalescing and authority
grant. Extend the existing `AgentTrigger` contract and target relation;
eventually replace direct agent targets with one-step workflow installations.
Preserve trigger IDs/history during migration.

**Workflow:** the ordered procedure, branch decisions, step inputs/outputs,
selected model steps, waits, failures and result destinations. Reuse the
guarded sequence/classifier tree. Do not add a general DAG, arbitrary code
node, second scheduler or second queue. Structural conditions use typed
guards; natural-language meaning uses an explicit model step, never keyword,
regex or language-detection heuristics. Published workflow definitions are
immutable and a run pins both the definition and relevant action versions.

Multiple trigger inputs connect to shared next steps, with explicit any/all
and timer-race semantics as defined in [timers and joins](timers-and-joins.md).
This is a required extension to the current sequence/classifier tree, which
cannot express those joins today. It need not introduce arbitrary cycles or
an unrestricted DAG to support bounded convergence and durable waits.

**Action:** a typed, reusable capability with input/output schema, required
grants, source/disclosure rules, effect classification, retry safety,
idempotency key, timeout and cost attribution. Start with actions needed by
the pilot. Extract/reuse the owning domain service before exposing it; do
not duplicate provider logic in the runner or enable every agent builtin.

The current [workflow tool registry](../../../packages/runtime/src/workflow-tools.ts#L3)
contains `web_search`, `web_fetch`, `state_get`, `state_put`, `message_send`
and `change_detect`. Its [dispatcher](../../../worker/src/run/workflow-builtin-tools.ts#L52)
is separate from [agent tool authorization](../../../worker/src/run/execute/tool-authorization.ts#L252).
An expanded workflow capability contract must enforce equivalent live grants,
installation scope, approval and disclosure at dispatch. Reusing a tool's
implementation does not automatically reuse its admission policy.

## Authority, privacy and lineage are prerequisites

Separate workflow authorship, event authorship, execution principal, source
grant, funding principal and output audience. Capture an explicit standing
consent when enabling unattended work, using existing stable UOA subject/epoch
references and product-specific grants. Do not create another identity store,
persist profile copies, adopt the current session, or make the trigger
creator an automatic proxy user. Where valid unattended inference authority
cannot be represented, stop with a visible reauthorization requirement.

Check the selected team and entitlements at configuration, activation and
each sensitive step/retry. Owner/admin roles never bypass another team's or
a person's private data. Recheck current authority after waits and before
every external effect. UOA/Ledger remain identity/commercial authorities;
existing root technical budget and explicit model/provider pins remain in
force. Track classifier, nested helpers, embeddings and failed calls too.

Private connected mail needs a distinct owner-bound installation capability
and private output home. Replace both current workflow-denial guards only
after equivalent checks exist at dispatcher, workflow start, content read,
effect and replay. Shared Clients authority cannot be reused for private mail.
Hosted agent inbox consent is a third domain, not an interchangeable owner.

Persist a logical root activation reference through Run, workflow step,
Task Set item, child delegation and continuation. A trigger delivery is not
copied into a field whose uniqueness permits only one physical Run. Existing
workflow-parent fields travel through mailbox/queue payloads, but are not
durable Run columns; make queryable provenance explicit. Keep the single-use
step-completion claim separate from ancestry so successor runs cannot advance
the same workflow twice. Do not synthesize false history for old records.

## Recovery and safe effects

Keep source delivery dedupe, workflow overlap locks, thread serialization,
queue attempt fencing, run ownership, checkpoints and task-set journals.
Extend these seams; do not wrap them in another competing state machine.

Use a stable logical effect key across dispatch attempts, plus distinct
attempt/lease identity. Database-local effects and their receipts can commit
together. External effects need provider idempotency or durable outcome
reconciliation. If dispatch may have succeeded and no receipt proves the
result, surface `outcome_unknown`; do not blindly retry the send. Exactly-once
external delivery is not a promise the new architecture can make.

The existing workflow `message_send` creates a channel message in a separate
transaction from step completion ([write](../../../worker/src/run/workflow-builtin-tools.ts#L307),
[finish](../../../worker/src/control/workflows.ts#L934)). The current write
has no stable step-effect uniqueness key. Close that replay window before
reusing it for dependable workflow notifications. Its channel predicate is
organization-scoped ([target check](../../../worker/src/control/workflow-message-send.ts#L55));
new disclosure-bearing actions also require selected-team and audience checks.
This is a code-observed limitation, not a reproduced production incident.

Durable waits for approval, human reply, timer or child completion must hold
state without running an LLM. Freeze the exact operation/content/source
revision being approved. Editing it invalidates approval. Bind signals to
the exact waiting step and consume them once, including signal-before-wait
races. Specify whether waits release overlap capacity; retain per-conversation
response ownership while waiting. The current workflow has no dedicated
waiting status and its suspended running steps occupy overlap capacity.

## Concrete workflows and reusable actions

### First pilot: shared Clients email draft for review

```text
clients.message_received (email-capable endpoint)
  → existing responder eligibility + live grant + conversation revision
  → read exact message and bounded authorized conversation context
  → compose_draft: one bounded model call, no tools
  → persist draft tied to source/send revision
  → existing Clients review surface
  → wait for human Send/Edit/Cancel
  → revalidate frozen draft, source and approval
  → existing mail send service and delivery receipt
```

Reuse [prepareCommsEmailDraft](../../../api/src/services/comms/email-draft.ts#L37)
after refactoring its human-route-only authority into an explicit governed
capability. It currently returns a draft and never sends; a durable workflow
draft/review receipt is still needed, wired to the existing `clients_reply`
approval contract or a deliberately implemented equivalent. The current
helper is not already wired to that review flow. Do not call it with a fabricated human
context. The pilot has zero general agent loops. It requires a composition
model; model quality and cost must be evaluated, not assumed cheaper because
the call is bounded. No classifier is needed merely to choose an already
configured draft-only procedure. If reply/no-reply meaning is part of a
different procedure, make that an explicit classifier with a no-op outcome.

This is one template on the common Clients event contract. SMS/MMS,
Messenger and Instagram use provider-appropriate actions and
their own grants, reply windows and draft/approval capabilities. A workflow
must refuse unsupported actions at save/admission, not silently fall back to
an expensive agent. Text, files and other content use the same intake contract
with typed content/attachment references. WhatsApp and a Clients web-chat
widget are not implemented inbound adapters at the audited base; a future
implementation must use this same contract. Public comments retain their
distinct `social.page_comment` schema and public-reply authority while using
the same workflow target contract.

### Hosted agent inbox

```text
hosted_mail.message_received
  → existing source generation / consent / spam / loop admission
  → optional bounded reply/no-reply classifier
  → no_reply: finish, retaining independent indexing
  → reply: deterministic context fetch → bounded composition or agent step
  → exact draft/approval/send capability already required by this mailbox
```

Preserve the current Jev decision, prompt/capability recheck, exact source hash
and generation, and bounded recovery. Jev is already used to avoid main-agent
spend. Savings come from removing the remaining avoidable general-agent work,
not adding another classifier that asks the same question.

### Private connected mailbox

```text
comms.email.received
  → owner/team/private-home grant and folder/arrival baseline checks
  → read exact authorized provider message by receipt
  → optional classifier / bounded composition / explicit agent reasoning
  → private draft or private notification
  → exact owner approval/standing consent and provider send receipt
```

Do not imply every operation exists on every provider. Gmail already has
draft and organization actions; connected IMAP has exact reads, mark-read and
human compose/send flows; hosted Spam/restore is manager-gated. No broad IMAP
move/delete action or generic email notification service is assumed.

Actions initially worth extracting: canonical exact read and thread resolve;
responder admission; bounded composition; draft persistence; exact approval
and send; provider-supported filing; content-free link notification. Providers
share the action contract while retaining their implementations, grants and
source fences. `message_send` is a Nessie channel post, not provider email send.

## Intercepting and optimizing a workflow

Make each step inspectable: why it matched or stopped, which version ran,
authorized input/output references, elapsed time, attempts and actual cost.
Redact private content and credentials; workflow visibility does not grant
source access. Reuse the existing run/step views and accounting.

Allow a person with the relevant authority to pause future admissions, change
the next published version, add an approval or deterministic guard, replace
an agent step with a narrower action, and test against authorized fixtures.
For an active run, interception takes effect only at a defined safe boundary.
Never mutate its pinned graph or promise to undo an already dispatched effect.

Replay defaults to side-effect-suppressed evaluation. A deliberate fresh live
replay is a separately authorized activation with a new identity; retry of an
uncertain effect is not that replay. Compare variants on the same source
fixtures; publish the chosen version explicitly. Automatic self-optimization
or silently changing the model is outside this proposal.

The owning home is existing Automations → Workflows/Triggers. In-context
doorways belong in Clients channel responder settings, the conversation's
workflow result/review, hosted agent mailbox settings, private account
automation settings, and agent trigger settings. Reuse the same workflow
editor and run detail, parameterized by source scope. Do not add a separate
Clients workflow engine or duplicate designer. Existing mobile designer
limitations remain explicit; phone review/pause/approval must still work.

## Ordered implementation tranches

| Order | Deliverable and dependency | Completion proof |
| --- | --- | --- |
| 1. Contracts and coverage | Canonical activation envelope, Clients incoming-message adapter contract for all supported sources, source/authority taxonomy and run ancestry. Inventory all business procedures and timers, not only Run creators. Reconcile current mail and run-liveness branches. Record existing creator paths with a shrinking allowlist; no broad runtime behavior change yet. | Every audited family has an owner, event/signal kind and migration test. Runtime counts distinguish missing provenance from zero activations. |
| 2. Minimum workflow safety and joins | Explicit standing execution/funding consent, selected-team/source/action admission, immutable published definition, stable effect receipts, durable review/approval wait and signal claim. Multiple triggers share steps; correlated any/all joins and reply-or-timeout use the shared scheduler. Reuse pending approved workflow-plan work. | Revocation, replay, join/signal races and exact approval tests pass; trigger-started paid steps use authorized attribution or fail visibly. |
| 3. Clients foundation and first pilot | Every currently supported Clients inbound provider emits the common event. Legacy responder behavior is an explicit default workflow; one endpoint can select the draft-only email template. Cut over once per source; no dual sending. | All provider intake contract tests pass, including non-text/duplicate/echo/history cases. Email pilot performs bounded draft composition, review and exact human send through the real flow. |
| 3b. Monitor trigger | The requested [Monitor](monitor-trigger.md) uses the same schedule engine, source/action authority and join targets. Extract safe fetch/comparison services; commit observation/checkpoint and change dispatch together. | Baseline/no-change/change/error, concurrent/crashed polling, SSRF and trigger-join tests pass. Checks invoke no LLM; changing content activates the connected workflow once. |
| 4. Broaden message workflows | Provider-specific Clients reply actions, hosted inbox workflow and private connected-mail capability. Mailbox controls expose the same workflow selection and run evidence. | Existing provider grants/loop protections remain effective; private source and shared-channel disclosure tests both pass. Measured quality/cost comparison includes model utilities/indexing. |
| 5. Remaining starts and domain triggers | Chat/mentions, to-do/manual/restart, executor and integration handoffs; workflow targets for internal, document and ticket triggers with their domain adapters. | Equivalent user behavior, ordering, latency and authority; no new root run outside the canonical admission service. |
| 6. Continuation and batch convergence | Signals for approvals/cards, Goals, reminders, research, delegation and ticket sessions; workflow-owned adapter to existing Task Set processor. Tighten creator ratchet and remove retired launch paths. | Every new Run/inline call/Task Set attempt traces to a root activation and exact step/attempt; continuations do not duplicate effects, renew authority or reset budgets. |
| 7. Other business procedures | Follow [the broader inventory](outside-workflows.md): research delivery, Agent Store preparation, optional ingestion/review/learning, and permitted sync/notification actions. Preserve protected domain state owners. | Each inventoried procedure is migrated, exposed as an authorized action, or explicitly retained as infrastructure. No hidden semantic/model stage is omitted from costs. |

Each tranche includes its documentation, focused server checks and relevant
user surface in the same delivery. No blanket native rebuild is needed.
Phase 1 is not permission to route private content into an ungoverned runner.
The first product rollout waits for phase 2's prerequisites. Do not defer all
Clients providers until after an email-specific engine has been built.

## Migration and validation gates

1. Baseline observed activations by family, model calls, paid/unpriced cost,
   queue/draft/response latency and outcome quality. No saving percentage or
   schedule estimate is established by this static audit.
2. Run new matching in shadow mode against metadata and existing receipts:
   no extra provider calls, drafts, messages or LLM evaluations. Compare
   selected source/actor/scope and no-op reasons with current behavior.
3. Cut over one configured endpoint/trigger scope to one execution owner.
   Pin active runs. Rollback selects the old definition for future admissions;
   in-flight effects retain receipts and original semantics. Never replay
   history automatically on deployment or silently enable new authority.
4. Validate duplicate/out-of-order events, signal-before-wait, multi-instance
   claims, crashes before/after dispatch, provider success with lost receipt,
   partial batches, new customer message during draft, and revocation during
   every wait. Unknown effects stay unknown until reconciled.
5. Assert zero generative calls for structurally ignored/duplicate/historical
   messages; no general agent loop for the draft-only pilot; and exactly the
   intended explicit model steps for semantic branches. Include English,
   Czech, slang and misspellings in semantic fixtures.
6. Preserve customer/tenant privacy, direct owner-only mail denial and indirect
   disclosure denial. Confirm a workflow edit cannot widen its grants or send
   scope and a source read cannot leak through logs/run outputs.
7. Run changed-package checks through Turbo with an isolated migrated
   `DATABASE_URL`, following the existing mail/Clients and liveness suites.
   Relevant browser suites run headless locally on the prescribed host,
   never in CI; verify Clients channel setup, conversation review, pause,
   approval, reload and selected-team switching at desktop/mobile widths.
8. Enforce the final creator rule in static checks and runtime admission:
   every root Run belongs to a workflow step after its matched trigger
   delivery or explicit correlated delivery set;
   ordinary source handlers cannot call `run.create`/enqueue directly;
   authorized continuation/Task Set adapters must supply verified ancestry
   without rematching or minting a fresh root delivery.
   Historical rows retain honest legacy provenance.

Existing live stuck items remain evidence for the shipped recovery logic.
Never delete, cancel or hand-edit them to make a migration appear healthy.
