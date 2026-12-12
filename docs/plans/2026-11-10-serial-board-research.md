# Sponsored serial board research

Status: implementation candidate. The scoped external verification report records
the exercised revision and its results. No production authorization, agent,
ticket or run is created by this plan.

## Result and owning surfaces

An ordinary person-owned shared agent researches one whole company ticket at a
time. A separate coordinator places company tickets on their existing project
board, reviews the research and prepares unsent outreach. The canonical board
is the backlog. Task Sets, a second ticket queue and recurring chat prompts are
not part of this capability.

The existing agent **Triggers → Add a trigger yourself → Ticket change** editor owns the opt-in. The
board's existing **Configure Board Settings → Project Manager** doorway links
to that saved rule. The person chooses the exact board, pickup columns,
coordinator, researcher, completion column, receiving coordinator rule and CRM
tools. Existing ticket rules retain their human-origin admission behavior when
the opt-in is absent. Neither an agent nor a paired credential can authorize
this mode, even when acting for the person.

## Authority contract

The opt-in is a separate server-owned authorization, with a fresh identifier,
the exact selected team/project/board, the two agent identities, a digest of the exact pickup/follow/completion/instruction
and target-channel scope, and tool fingerprints, and the person's original authority reference. It is not
inferred from `ownerOrigin`, `startedByUserId`, the mover, the latest editor,
the agent owner or the deployment's CRM sync identity.

Capture only the real human request after consuming its admitted authority.
Persist stable references, never names, membership or copied roles. Prepare
current UOA authority through the application's original admission factory
before product locks; consume that same receipt, compare the persisted
authorization and check current project/board rights inside the effect
transaction. Source and destination disclosure checks remain independent.
Changing authority-bearing fields creates a new authorization generation and
holds existing work until deliberately reconciled. Disabling/revoking prevents
new pickup and new effects. Missing or revoked authority requires a person;
an unavailable authority service retains ownership and retries distinctly.

The actor remains the researcher, `purpose=ticket.work`, with no
`effectiveUserId` and no human UOA identity attached to the actor. CRM sponsorship
is a separately prepared, process-local capability, bound to the persisted
work, exact original authorization, run/executor fence and permitted registry
fingerprint. Serialization cannot manufacture it. Ordinary `no_person`
refusals remain in place outside this lane.

DeepCRM receives the real sponsor's subject and original assurance reference
with the real agent/run/tool-call provenance. It still decides that person's
current CRM rights. A sponsored call does not become `actor=human`, does not
borrow another login and does not add a local CRM or identity authority.
Native approval/confirmation requests hold this work; the researcher cannot
confirm them or acquire the approver's identity as a general continuation.

## Local input delivery and output

The opted-in `ticket.work` keeps its real machine origin. A process-owned,
nonserializable source capability binds the saved sponsor to the exact rule,
work, run/executor, researcher, selected team, project, board, channel, binding
revision and host epoch. The current selected-team local-model switch and
original source audience are checked at consumption. It admits only the active researcher-owned
`local/ollama` `local_weights` lane. It grants no personal-plan, CLI or cloud route.
The selecting editor/host custodian still prepares and consumes their own
standing binding authority. Sponsorship never substitutes for that sign-in,
current team sharing, or source disclosure.

Prepare original sponsor and binding authority before locks. Consume under the
researcher, ticket, run, binding and host fences. Retain content-free input
receipts beside the encrypted canonical attempt using the explicit
`board_research_local` recipient. Host polling prepares its bounded canonical
candidate window outside locks, consumes the same source at pickup and each
native accept/lease renewal under admission locks,
and compares exact request/component digests before opening input bytes. A late
unprepared candidate waits for the next normal host poll. Missing proof, changed
sources, expired/unavailable or revoked authority holds the queued attempt with
a finite reason. It never grants all machine-origin attempts admission.

Refresh original authority and exact source receipts again before model frames
or completed output, including receipt recovery. Goals without this lane's
source contract and unsupported context receipts fail closed. A physical model
receipt accepted after authority withdrawal stays durable; it cannot release
output, complete the company, dispatch another request or release serial
ownership. This is bounded fixture-provider proof at the supported worker/host
service request-and-receipt boundary, not installed local-model acceptance.

## Claim and backlog

Take an advisory transaction lock on the researcher identity before selecting
work, then take the canonical ticket, thread and run fences in their existing
order. All pickup paths for that researcher must participate, including
ordinary human-origin rules. Query canonical live `AgentTicketWork` records,
unsettled effects and runs before claiming another company. A model slot is
not this lock and a worker lease expiring does not release company ownership.

Eligible backlog consists of current, nonarchived tickets in the explicitly
chosen board/pickup columns and types, with qualifying canonical events from
the exact coordinator or a current human board editor. Do not turn a system,
source, token or arbitrary-agent event into a human event. Selection uses
ticket priority descending, ticket creation time ascending and task id ascending as a stable
tie-breaker, and repeats current placement, assignment and policy predicates
after acquiring the locks. A stale event cannot redirect work to another team,
project or board. Existing per-event deliveries retain their dedupe keys.

Create the live work, its stable thread, initial run and dispatch job atomically.
The work names the actual starting event; `startedByUserId` stays null for an
agent-origin start. Audit authorship records `agent:<coordinator>` and the
separate authorization identifier. Duplicate jobs and simultaneous pickups
reconcile to the existing work. No copied queue position or polling product is
introduced.

## Effects and uncertain outcomes

The existing `RunToolEffect` is insufficient for a whole-company invariant:
its key is one run/tool-call and terminal or suspended runs delete it. Generic
DeepCRM transport failure also returns a failed tool answer without proving
that a write was not applied. A later company continuation must not use that
answer to mint a new write.

Before a sponsored CRM mutation, commit an immutable intent tied to the
canonical work, run, invocation fence, authorization generation, registry
fingerprint and canonical argument hash. Retain its original provider
idempotency reference and resulting provider identifiers as operation metadata;
do not persist a second CRM record. Unknown/in-flight intents block further
mutations, readiness and release of the company slot, including after run
termination, archive, reassignment or authorization revocation.

A deterministic provider refusal proving no dispatch may settle not-applied.
A successful response retains its canonical result hash and receipt. An identical
observed mutation intent in the same work reuses that receipt across invocation
ids without dispatching again; current CRM content still requires readback. A network miss, worker
loss or unobserved database settlement remains unknown. Reconcile by supported
provider readback or the provider's documented exact-key mechanism; never
generate another key or infer success from a reply. Existing canonical create
receipts can be reused only for operations they actually cover. Note/relation
writes need their own proven provider boundary or must hold safely when unknown.
No general retry promise follows from the record-create contract. The persisted
intent snapshot retains the original product-authorization references even if
the ticket, run or rule disappears; it copies no CRM content or identity profile.

## Readiness, handoff and next company

Completion is a deliberate supported action on the admitted work, not a reply,
completed inference, column rename or the generic To-do's terminal status.
The researcher supplies the ticket Checklist, source references, verified CRM
record/note/relation references, saved dossier/version and a contact/defer/reject
disposition. Required research steps and their results must exist. The Checklist contains research steps; coordinator review happens after this handoff.
It is not a research step to mark complete on the coordinator’s behalf. Verify current document links,
source audience, successful provider readback and the absence of uncertain
effects; compare the same evidence snapshot again under the completion lock.

The researcher first moves the ticket to Review through the ordinary authorized
`ticket_move` operation. That move alone never completes research. One later
transaction rechecks the current Review placement and records an immutable
`research_ready` TaskEvent with the evidence references, ends work with
`research_complete`, records the pending authorized coordinator handoff and
enqueues the canonical dispatch wake. The receiving transaction rechecks actual current placement and assignment,
assigns the ticket to the exact coordinator and admits its exact receiving rule.
A later move, reassignment, archive or deletion wins over the delayed handoff.
The coordinator receives the saved ticket/checklist/evidence links in its own work thread.
It reviews and may prepare an unsent draft through its existing permitted
human-authorized path; research sponsorship grants it no new send authority.

The same committed wake selects the next eligible company under the researcher
lock. Its admission does not depend on the completed run returning successfully.
Duplicate or out-of-order completion events cannot hand off or release twice.
Administrative teardown is not research-ready and cannot manufacture a handoff.
Blocked work retains its checkpoint and ownership. Pause/revoke preserves
evidence and unresolved effects; resume re-admits the original authority or
requires an explicit new authorization and reconciliation.

## Model and internal process boundaries

The research policy requires the researcher's own admitted local-model binding.
Run admission rechecks it and retains the existing per-run binding/revision/epoch
fences. Missing, changed or offline binding holds work without cloud fallback.
Main inference and generative helpers use that admitted lane. No local host
enrollment, physical pool or coordinator binding is copied. Independent
embeddings/indexing remain a separately disclosed processing boundary.

Use the ticket Checklist for shared deliverables. An optional preauthored generic
team To-do may be adopted by exact existing instance id, without company-text
template creation or title overrides after scoped reads. Persist its reference
on the canonical work/ticket. To-do status alone never accepts research.
Research sponsorship confines board mutations to the current work’s ticket. It
exposes no mail, Outbox, Send, credentials, setup or delegation operations.

## Verification and delivery gate

Use original UOA preparation/consume against a real isolated PostgreSQL database,
mocking only bounded upstream HTTP. Assert that bound paths never read copied
local membership/profile rows or a later product-account login. Cover missing,
revoked, expired and unavailable original authority separately; forged/serialized
capabilities; sibling teams/projects/boards/agents; changed tool fingerprints;
human versus machine audit; and retained default rule refusals.

Use transaction barriers to prove competing pickups overlap. Exercise duplicate
and out-of-order events, simultaneous completions, next-ticket ordering, lost
workers, pending effects, restarts, moves, reassignments, archive/delete,
pause/revoke and explicit recovery. A terminal run without readiness starts no
next company. A local-lane outage uses no cloud call. CRM unknown outcomes must
not repeat under a new run or invocation id.

Through supported settings and worker interfaces, configure demo rules, queue
two demo companies, retain the first through a blocked/unknown effect, verify the separate successful-evidence path, hand it to the coordinator and observe exactly one next-company admission. Unknown native effects remain held;
the fixture must not clear them by hand or claim automatic reconciliation.
Use deterministic bounded providers; this proves the local test journey only.
Capture actual base and final changed settings/states at desktop 1280 and phone
390 with matching theme/data. Evidence belongs outside the checkout.

All supported UI locales, the affected public docs section, immutable release
note and focused-gate catalogue ship with the implemented behavior. Do not change
the existing sales/local guides to promise this capability before it works.
No native build, production configuration, pilot or 50-company execution is
authorized by this implementation tranche.

## Dossier operation and evidence precision

Only the process-owned admitted board-work dossier operation forwards
`inferenceOrigin: null` to canonical Markdown page creation/edit. It keeps the
actual agent author, original disclosure basis and deterministic persistence
checks. Its save transaction consumes the original sponsor and rechecks current
human and machine folder rights, document/version source rights, project space,
task and executor fence. No `originatingUserId` is derived from sponsorship.
General agent/document writes retain the existing origin requirement.

In the native provider, null does not skip Markdown projection, text chunk
persistence or deterministic document-link replacement. The worker callback
skips `knowledge.embed` enqueue for that operation. The version may still carry
`embedding_source=deployment`; null is not a permanent embedding-omission marker.
Do not promise semantic vector retrieval or automatic recall that
would depend on the omitted indexing. Direct document reads, ticket/CRM links,
metadata and text paths remain subject to their normal rights. Separately
initiated indexing and the deployment embedding lane are separate boundaries.

Readiness directly reads the full stored Markdown, pins page/version/attachment
and SHA-256, checks the canonical `(taskId,pageId)` ticket-link identity, and
records them on the ready event. The event also retains exact CRM record and
dossier-link identifiers and record URLs, attributed as the researcher’s
references to observed readback effect IDs. The model judges what the research
means; deterministic code does not infer a tool’s meaning or prove arbitrary
CRM content from a successful search. The coordinator reviews the full dossier,
Checklist and source/CRM links before preparing unsent outreach. A coordinator’s
ordinary ticket-work actor inherits neither CRM sponsorship nor mail rights.

Readback calls require both explicit human selection and the exact pinned
provider descriptor’s `readOnlyHint:true`. A human checkbox cannot relabel a
mutation. Unknown effects retain provider request id, tool, argument hash, the original product-authorization
reference snapshot (never credentials, profiles or memberships),
original run/tool-call/executor fence, sponsor generation and observed-result
hash if available. They survive run/task loss and block serial admission.
They park existing work with `research_effect_uncertain`. Successful approved
reads do not themselves clear an earlier unknown write.

Current native CRM note/relation/update transport has no supported exact-key
reconciliation contract. Automatic replay/resume is deliberately absent. Before
it can be claimed, DeepCRM must return an authenticated lookup by the original
request/idempotency key, with applied/not-applied/unknown, the original tool and
argument hash, team, machine/sponsor provenance and stable effect/record/note/
relation/document-link IDs. A generic complete response or failed transport
cannot substitute for that contract. No new generic transport or shadow CRM
store is introduced here.
