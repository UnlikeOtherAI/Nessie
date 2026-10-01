# Worker isolation implementation

The worker tranche implements the reviewed claim, fresh admission, scoped
hydration and execution protocol. This record distinguishes source closure,
implemented handlers and actual restricted PostgreSQL evidence. A registry
milestone is not evidence that the complete worker can run or be deployed.

## Closed discovery manifest

[`worker/src/sweeps/manifest.json`](../../../../worker/src/sweeps/manifest.json)
contains all 62 operation kinds in the approved control-plane manifest. Each
entry names the actual mapped table and key, approved structural candidate
columns, fixed candidate predicate, source fence columns, authority class and
existing source anchor. The runtime broker consumes only these compiled kinds;
a caller cannot supply a table, columns, predicate, target tuple or authorizer.

Every product target requires its canonical non-null organisation/team pair
and active isolation state. The broker returns opaque target/receipt identifiers,
the pair, revision, fence and lease facts only. It does not return any candidate
column, source configuration, label, body, credential, arbitrary JSON or bytes.
The explicit organisation, identity, descriptor and fixed control operations
remain separate and cannot pass their receipts to content admission.

Candidate predicates may conservatively select a structural superset when
eligibility previously required content. The corresponding named continuation
checks the complete original predicate after exact-team admission. Such
operations use the broker's bounded round-robin cursor so healthy early rows
cannot starve later due rows. In particular, embedding content hashes and model
comparison, DeepWater identity/purpose and delivery block, spreadsheet engine
compatibility and configured mail retention are scoped checks.

Configured human work needs a private, immutable authorizer/source envelope.
Configured anchors use their dedicated `source_authority_generation` plus the
captured ref/fence. Children retain their own immutable original grant snapshot;
they never inherit a mutable parent's latest grant. `targetRevisionColumns`
records row lifecycle progress separately from that configured source fence.
`authorizerColumn` alone is not live authority. An absent envelope is refused;
the broker must never read an old config/metadata identity blob and infer an
actor. The API tranche supplies live UOA/source admission. DeepCRM's last
attempt, health and identity revision, and mail retention deadline need explicit
structural envelope columns before those broker predicates are tightened.
Until those columns exist, only the bounded structural superset is discovered
and all eligibility/configuration reads remain scoped.

`pending_thread_batch` has a bigint source key. A database-issued opaque target
UUID maps it internally; a body cannot choose a replacement sequence or thread.
Replay pruning similarly uses a closed storage-lane discriminator, and the
leased identifier is deleted only under its exact team's admitted scope.

Existing multi-source subpasses also have distinct compiled source variants:
ticket work, standing executor policy and dead ticket job for
`ticket_work_reconcile`; browser session and personal grant for
`cloud_browser_expiry`; Gmail action and abandoned SMTP action for
`gmail_send_due`. Each variant needs its own source grant, receipt and fence.
The broker chooses the variant. A caller cannot choose a replacement table,
predicate or authorizer, and one variant's scope cannot run the others.

[`mechanical-graphs.json`](../../../../worker/src/sweeps/mechanical-graphs.json)
records the worker-owned mechanical continuations' target and parent equality
paths, CRUD verbs, lifecycle columns and fixed output sinks. The database
policy compiler must constrain these graphs to the selected receipt and the
canonical team pair; it cannot turn mechanical admission into all-team access.
Root-owned queue expiry, push-claim expiry, replay pruning and runner controls,
and API-owned maintenance graphs, are deliberately owned by those tranches.
Identity references and provider credential resolution use their named control
services. These graphs never grant product handlers access to identity tables.
Receipt revision advances are database AFTER guards in the same content
transaction as the lifecycle update; source configuration changes invalidate
the original grant instead of being blessed by another connection.

The standalone source validator checks exact 62-kind closure against the
approved document, mapped schema table/key/column names, maximum page size,
authority class and absence of JSON/byte projections:

```sh
python3 worker/src/sweeps/validate-manifest.py
```

This check passes against the current canonical-team schema and closed registry.
It does not execute broker SQL, exercise RLS, establish source authority or
prove a user flow. Those checks remain required with the integrated broker,
worker handlers and restricted database fixture.

## Worker operation lifetime

The worker adapters retain the runtime's original opaque claim hook. A new
standalone Prisma/pg or named service operation refreshes that hook; callback
transactions admit once and keep their pinned client until completion. Lazy
queries cannot cross claim or transaction lifetimes, and inherited callbacks
cannot reuse a retired frame. Prepared tools, caller-facing stream iterators
and job-created service bundles capture that exact original frame. An iterator
cannot start or resume under another active job, including after its first yield.
Named provider results and each streaming chunk are rechecked before returning
private output; network calls cannot occur in a content transaction. These
adapters do not create team or control authority.

Worker file reads use the same original-frame iterator boundary for every byte
chunk. Storage bytes never enter the wrapper's ordinary Node readable buffer,
which would let a later callback consume already buffered private content. The
worker's existing awaited-iterator consumers remain supported; raw buffer/data
consumption refuses. Refusal cancels only the already opened storage/provider
object outside product authority and cannot disclose its cleanup result.
Dashboard tool bundles and their nested methods retain their originating frame
instead of caching the first job's Prisma/FileService handle process-wide.

Claimed timers start outside product ALS and dispatch only the broker-selected
target. Local timers and compiled queue control ticks share the same fixed
continuation. Control timers retain no team or worker claim context.

The dedicated `test:team-isolation` worker task includes fifteen lifetime cases,
two timer cases and an actual restricted PostgreSQL worker test. The database
case captures a queued job from its original human session and claims it with a
private worker boot receipt. It checks sibling reads and writes, pinned callback
transactions, and session revocation while a provider request is suspended.
Private output, persistence, event publication and a prepared tool must refuse
after that revocation. Only fixture construction and bounded negative-effect
assertions use the private migrator. This strict task requires its explicit
private fixture variables and cannot silently skip. The private-fixture Turbo
run passed all 18 cases with zero skips on 2026-09-30. Retained-stream, byte-read
and saved-service-method cases also prove that a second active frame cannot
borrow the first frame; original-frame continuation still succeeds.

The uncached runtime `test:queue-isolation` task preserves the historical drain,
four-worker concurrency, lease-loss, retry and stale-settlement scenarios using
the same real source capture and private boot receipt fixture. It runs through
Turbo with dependency builds and all ten restricted-fixture variables. Controlled
lease expiration changes only an owned fixture job; serving claim, hydration,
renewal and settlement use the restricted runtime and fixed dispatch operations.
The private-fixture Turbo run passed all 13 cases with zero skips on 2026-09-30.
Expiry uses a genuine fixed mechanical sweep receipt and refuses a different
eligible same-team job; ordinary human admission cannot call that retirement
lane. The suite makes no assertion about global candidates or receipt counts.

The focused worker task builds the database, runtime and schema packages that
these adapter tests actually import. Full worker compilation and its complete
unit/database suites remain separate required checks; this narrower receipt
proof does not establish a package-wide build or deployment result.

Focused ESLint passed for the changed adapters, worker wiring and tests. The
required full worker rebuild was attempted again after these changes and stops
on shared knowledge/MCP/team-admin canonical-team and profile projections,
plus pending shared control, recipient-preference and fixed-effect exports.
The focused worker and queue passes do not establish a successful full rebuild.

## Production worker wiring

`index.ts` creates the shared standalone authority/dispatch factories. Normal
subscriptions bind the queue's fresh original-claim hook; control subscriptions
never hydrate product payloads. Provider services, model inference, streams,
Prisma and worker pg operations retain this lifetime. Immediate and prepared
tool dispatch also rechecks the original proof before dispatch and before private
results enter another model turn. The transfer worker admits each 10-page,
25-second transaction separately, with provider/blob work outside transactions.

The old global timer bodies and runner label scans are removed. Fixed configured
and mechanical registries select one receipt target, including separate ticket,
Gmail/SMTP and browser variants. The pending-thread continuation resolves the
broker's opaque identifier to its exact bigint sequence inside admitted scope.
The task-set, trigger, reminder, dashboard/board, delegation, mailbox, embedding,
workflow, document and execution handlers all accept the selected target key.
Knowledge, run, notification, automation and organization subscriptions now have
cohesive registration modules rather than one 724-line file.

Startup key separation, scheduled registry sync,
automatic membership and runner registration use fixed shared control services.
An identity control tick has no current interactive identity or Team authority.
Standing-policy execution never substitutes a saved/current author link or
retires every policy of an author; canonical denial retirement belongs to the
AUTH exact-source lifecycle. Ticket dequeue mutates only the leased work and its
policy. Structural broker ordering retains priority, queue age and home-machine
preference; an exact-target continuation does not renumber another policy.

The actual complete index/embedded-worker evaluation exposed a call to the
nonexistent `descriptor_sync_code_descriptors(jsonb)`. Builtin definitions already
come from canonical runtime code, with Team tool surfaces registering their own
`TEAM_TOOL` rows under current admission. Startup no longer calls that duplicate
global writer. Its unused fixed-purpose facade is removed. The genuine per-boot
key-separation guard and separate native public-connector producer remain required
for their own operations. Real HTTP and RLS evaluation must establish both Teams'
builtin registry/settings behavior before this startup correction is accepted.

Directory names, tool access and several worker liveness checks now use the
fresh current-team directory or original TeamAdmission. The canonical project
owner is Project.teamId; channel formatters read Channel.project directly.
Approval liveness refuses a departed pinned approver instead of widening the
request to other channel readers.

The organization-only `knowledge:backfill-markdown` live CLI is retired.
Historical markdown repair belongs to the reviewed offline migration/archive
stage and may repair only exact validated source/team lineage; unresolved rows
remain held. Existing user-driven page rebuilds retain their original admitted
page/job source. `history:backfill-messages` accepts no organization, actor or
cursor arguments. One invocation runs a bounded fixed `pending_message_embedding`
sweep, and each continuation admits only the selected message before its pinned
embedding claim/enqueue. It reports aggregate examined/queued counts and closes
its worker boot even if content-service initialization fails.

## Notification and identity boundaries

Worker recipient and profile reads use the shared live exact-team directory.
People search has no positive roster cache or persisted profile fallback;
bound teams refuse missing or unavailable SSO authority. Original author roles
cannot become recipient roles. Departed authors have an unavailable-person label.
Project and channel references use the admitted team's live descriptor and the
canonical `Project.teamId` owner.

Every native endpoint, native retry and browser endpoint repeats original claim,
recipient access and current notification-preference checks. Message previews
and localized copy render from the preference projection obtained for that
attempt. Recipient settings must come from the recipient's own registered UOA
authority through the fixed shared broker. An author's settings are never a
recipient projection; missing or revoked recipient authority prevents delivery.
The worker does not persist a UOA settings mirror.

Silent call cancellation uses a separate fixed target assertion. It reads no
human roster, profile or preferences and cannot render a profile-based payload.
Its runtime and database permission must bind the original cancellation topic,
exact closed call, revision and invite recipient before endpoint effects.
Push-send claims now use the native organization, team, notification and endpoint
compound key for insert, conflict, release and completion.

Lease expiry enqueues the fixed workflow completion intent only in the pinned
transaction that actually made the instance terminal. `workflow.environment.finish`
accepts only an instance ID. Its newly admitted human job compares the instance
and workflow's immutable captured source and exact step link before finishing,
and repeats that closure before a generative followup. The mechanical cleanup
does not load workflow configuration or synthesize an authorizer.

The compiled mechanical graph now also covers exact execution-lease renewal,
expired push-send claim removal and expired processing-attempt retirement.
Renewal is bound to the original runner boot and extends only its own acknowledged
lease, by at most five minutes. Queue-attempt retirement changes only status,
the fixed expiry reason and the lock timestamp; it cannot hydrate a payload.
Push-claim expiry is a team operation and can delete only its own expired target.
The manifest validator checks every mechanical worker continuation, including
both cloud-browser variants, against a distinct compiled permission graph.

API maintenance, reconciliation and realtime replay graphs are owned by their
respective implementation tranches. Execution-lease expiry's workflow continuation
still requires a separate fresh original configured-child admission; the mechanical
expiry permission must not grant workflow configuration or a generative enqueue.

The Gmail action discovery predicate uses actual lifecycle enum values. Due held
sends have `state = sending` and a reached `send_after`; stale validation is the
same state with a null deadline and an expired claim. Stale creating, updating
and dispatching states require the existing two-minute claim threshold. An
ambiguous create/send becomes visible as unknown delivery and is never resent.

API card expiry uses the actual `open` enum. Its separate temporary-login variant
expires an open due card even after its wait run ended; recovery of an already
expired card requires that exact run to remain `waiting_input`. The discovery
predicate reads only scalar lifecycle and typed run-reference metadata. The
private API shape predicates still gate every card/grant/session continuation.
Local inference has separate deadline, terminal-attempt retention and acknowledged
frame retention variants; each has its own compiled root and effect graph.
Terminal retention cannot repeatedly re-expire an already expired attempt or
hydrate encrypted request, result or frame content. Source validation now checks
API graph coverage and exact variant root table/key equality as well as the worker
mechanical consumers. These are source-contract checks, not positive lease proof.

## Remaining worker delivery

The shared control services, recipient-owned preference projection and fixed
workflow/cancellation effects must land before the full worker rebuild can pass.
Complete worker unit/database suites, notification retry/provider delivery,
all fixed sweep consumer/effect paths and parent integrated verification remain
required. In particular, the exact mechanical message-embedding claim and child
job path needs its own positive restricted-database proof; the repaired CLI's
source wiring is not that proof. No production or shared development database
has been changed by this tranche.


## Mechanical value closure

`worker/src/sweeps/mechanical-value-contracts.json` records the exact terminal
values, fixed JSON projections, digest/model rules, close-owner derivation and
queue/provider effects beside the target graphs. Omitted columns are immutable
and uncompiled contracts remain refused. Parent equality and a column whitelist
alone do not admit an arbitrary INSERT or change its permissible values.

Browser expiry skips last-look URL/title/screenshot capture. Those bytes need
a separately captured original provider/user authority; maintenance cannot
create that authority. Expiry and context retirement retain fixed failure
codes instead of provider error text. The PostgreSQL compiler and actual-role
positive/negative tests still own the final proof of these contracts.

Manifest validation (62 kinds) and focused browser-source/test ESLint pass.
The new browser expiry transport regressions are wired through the existing
Turbo `test:team-isolation` task. Their first run stopped in the runtime
dependency build on two private natural-key selectors changed by core30;
no browser tests ran and no database/production proof is claimed for them.

Subscription tombstone retries persist only `SUBSCRIPTION_SECRET_REMOVE_FAILED`. Provider failure text, response bodies and credential fragments do not enter the retry row; a sentinel regression exercises the real retirement coordinator under its original admission.
