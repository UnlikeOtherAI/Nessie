# Executor personal inference authority

Implementation foundation for the [approved ChatGPT plan](../plans/2026-10-13-executor-chatgpt.md).
This foundation does not enable sign-in, store an OpenAI credential or publish a
ChatGPT model. Those capabilities remain unavailable until the prerequisites below
are implemented and verified.

## Source and capability contract

`ExecutorInferenceSource` names computation, separately from transport. Existing
local hosts may omit it; that absence belongs only to the existing local-weights
contract. ChatGPT must declare `kind: chatgpt`, `processing: openai_cloud`,
`billingSource: personal_plan`, a local opaque profile id, account generation and
consent revision. Its selected provider is `executor/chatgpt`, never `local/ollama`.
Ordinary OAuth refresh does not change account generation.

The source projection is available on discovered models, capability snapshots,
signed attempt requests and result receipts. The existing host still refuses
ChatGPT attempts until a source-aware backend is integrated. Direct Desktop
Ollama hosting remains local-only. A transport connection or a binding id is
never proof of local computation.

Provider capacities are factual metadata. ChatGPT's source-specific model contract
admits the documented reference capacities without widening the existing local
weight bounds. Missing ChatGPT context or output capacity rejects the model.
Application input budgets and required output caps are separate future admission
decisions; this schema does not claim the SIWC wire accepts `max_output_tokens`.

## Private authority

`personalInferenceAuthorityDecision` is the shared structural predicate. A trusted
caller supplies live authenticated facts: server origin, identity issuer, stable
UOA subject reference, organisation/team/owner, private agent or the existing
sole-reader built-in overlay, original run root, and initiating person. An owned
team agent is insufficient. A background origin additionally names its durable
automation authorization and exact local background consent revision.

The team in a computer's principal is always the local `Team.id`. A computer's
`pairingTeamId` may hold a UOA team id instead; the principal resolves it, as
every other executor feature does, because agents, runs and the selected team
carry the local id.

The predicate validates the projection; it does not look up live membership or
prove an automation exists. Control-plane admission must derive these fields from
live records and validated lineage, never model arguments or a caller's visibility
claim. The signed executor payload carries `personalAuthority` beside `args` and
`owner`. The local dispatcher binds its run/agent/owner ids to that envelope.
Reserved `nessie/personal-authority` metadata passes it to local code only. Detached
session metadata retains the original proof; launch/resume rechecks the current
local protection fence. Fresh server dispatch must still revalidate live authority.

## One OS-account admission guard

Ordinary stdio-MCP cancellation signals the generation-checked visible process
tree before closing the transport. The transport records birth identity even
without a personal admission lease. This operational teardown is not positive
credential-custody evidence: releasing a personal host lease still requires
`stopTree` to prove termination. POSIX process-group and process-table sweeps
retain an unknown verdict because escaped, reparented descendants may remain.
Linux `/proc` scans treat both `ENOENT` and `ESRCH` as an enumerated process
having exited during the scan; other read failures invalidate the table. An
unrelated task exiting must not suppress generation-checked cancellation of
the live visible tree, and this handling supplies no positive custody verdict.

`PersonalInferenceGuard` uses the canonical owner-private
`~/.nessie/personal-inference` directory. Every packaged daemon registers; host
terminal/coding and custom stdio-MCP admissions register under the same exclusive
`admission.lock`. Credentials are written only by `activate`'s callback while that
lock remains held, after independent runtime-inventory verification and existing
session checks. The protection fence is durable before the callback runs. A failed
write retains it. The OS custodian compares server, issuer, stable owner subject
and owner reference. Each explicitly connected profile retains its own organisation,
team and background consent; one team's profile never automatically authorizes
another team. `deactivate(profileId, clearCredentials)` clears that profile's
credentials before removing its fence. Other connected profiles retain protection;
failed deletion retains it. Guard version 2 records the activating process's
PID/kernel generation before its callback can obtain or read credentials.
Restarted credential runtimes register before reading tokens. Removing the last
profile also requires positive absence or PID reuse for every recorded credential
runtime; unreadable/live owners retain the fence. A process cannot release its own
live credential claim. The final controller must never parse credential bytes:
POSIX credential CAS reads prior bytes in JS and therefore runs only inside a
registered process whose exit is independently proven. Unlinking files or aborting
fetch cannot erase strings retained in a live heap. A missing guard beside a profiles directory fails closed.

Admission publishes a fully written, synced, secured process-generation claim
through an atomic hard link. A crash before publication leaves a nonblocking draft;
a crash afterwards leaves a reclaimable PID/kernel-start/unique-token claim.
Recovery confirms death or PID reuse and serializes recovery of that exact token,
including recovery-owner crashes. Live or unreadable live owners are never stolen.
Wall-clock age is not a recovery criterion. Unknown/malformed claims fail closed.

Registrations carry process identity and a guard version. They are cooperative
runtime evidence, not OS isolation or a complete independent process inventory.
Host leases persist child PID/start/containment evidence before losing the transport
or coding handle. PID-only birth evidence remains unknown rather than guessing a
generation. An uncertain process tree keeps its registration; transport closure
alone must not release it. `stopTree` returns an explicit positive verdict only
after inspection following termination; failed Windows exchanges, unavailable
process tables, surviving descendants and an uncontained naturally exited root
retain the lease. A confirmed no-spawn failure releases it. Runtime
compatibility verification must reconcile any remaining registrations against
actual process/session evidence; it must never discard them simply to permit login.

A process group/table sweep alone cannot exclude a descendant that escaped and
reparented before inspection, even if all observed members stopped. Such a stop
retains the lease. The native Windows Job birth identity supports a contained stop;
POSIX cgroup/native lifetime reconciliation and custom SDK-stdio birth containment
remain prerequisites for releasing those uncertain registrations. This foundation
does not present an observed stop as a complete containment proof.

While any profile is protected, every unisolated arbitrary terminal, coding
agent and custom stdio program is refused, including owner-private work and
cached catalogue/call sessions. Private run authority permits inference; it is
not credential-inaccessible host isolation. A Windows Job proves lifetime only.
Activation refuses all outstanding arbitrary host leases instead of terminating
sessions silently. The exact compiled control bridge can expose passive controls,
but its launch/resume/Queue/Push/Steer paths encounter the same refusal. A similarly
named custom program receives no exemption. Unrestricted host execution returns
only after the last profile's credentials and every credential-bearing process
are positively cleared. Proven isolated execution is a later capability.

Unpackaged development/test runtimes retain inactive behavior and are not eligible
credential holders. Independent activation verification must reject such a live
participant rather than pretending it is a protected packaged runtime.

## Protected files and exports

`personal-inference-paths.ts` is the one exclusion policy. It resolves real parents,
including aliases and missing destination tails. Workspace grants cannot overlap
the canonical protected subtree in either direction. Existing reads and writes
recheck the root; an old HOME-sized grant is refused. Sandbox snapshots, guest
copies and DeepTest source snapshots reuse that same workspace admission. No
provider credential is placed in a COW copy or a product file result.

## Prerequisites before authentication

There is deliberately no production default for `verifyRuntimeInventory`.
Authentication is not allowed to substitute the registry itself or a constant
successful verdict. It must independently account for old/unmanaged daemons and
detached host sessions and establish their compatible executable/runtime identity.

Windows SYSTEM/service connections cannot select a separate guard by their own
HOME. Authentication must prove the interactive-user connection context and
account for privileged service participants against that same protection scope;
unknown context blocks activation. Service-pipe OAuth token transport is forbidden.

The next tranche must supply that verifier/context boundary, fresh server authority
projections, scoped profile lifecycle and source-aware backend before any credential
write becomes reachable. Cloud disclosure/region policy, billing and unknown-usage
settlement remain separate required consumers of the source contract.

The standalone executor ChatGPT backend uses only the documented public SIWC
catalogue and Responses endpoints through a mandatory scoped auth consumer.
Its composed backend keeps local and cloud discovery independent and dispatches
only to the explicit source. Production composition remains local-only until
the verified auth consumer and source-aware server resource admission are wired.
Provider wire details and fixture evidence are in
[ChatGPT backend verification](../testing/executor-chatgpt-backend.md).

Focused authority regression invocation and the limits of its evidence are in
[personal inference tests](../testing/executor-personal-inference.md).
The staged OAuth and explicit companion host-delegation contract is documented
in [personal inference auth](../executor-protocol/personal-inference-auth.md);
its pending activation prerequisites remain mandatory.


A signed private-authority projection is also bound to the daemon's actual
locally paired API origin before command dispatch. Another pairing cannot
nominate the protected origin merely by signing matching owner/subject fields.
Missing legacy metadata still follows the guard's inactive/protected decision;
malformed or foreign authority is rejected whenever it is supplied.

### Original personal inference reservations

The trusted dispatcher projects only the current physical run ID onto an inherited
private authority. Source, owner, root, binding and natural capacities stay pinned.
It commits the deterministic root reservation and immutable delegation snapshot
with the sealed attempt before queue delivery. Main ChatGPT calls omit the unsupported
output limit; an explicitly smaller required ceiling refuses before dispatch.
Interrupted published calls retain unknown usage without approximate settlement.
A purpose-bound authenticated accepted receipt may settle its original reservation
after cancellation or connection renewal, without reviving a run, admitting new
work or replaying a provider request. This sink does not grant claim/frame authority.
Caller wiring and signed integration remain required before activation.

Cloud termination receipts record two distinct monotonic timestamps on the
original attempt: transport release and positively confirmed provider termination.
A false receipt releases cloud transport capacity while provider usage stays
unknown. A later true receipt adds provider proof only to that original attempt;
it cannot release a newer call using the same task admission. Neither timestamp
invents token usage or settles a root reservation. Physical false receipts still
retain uncertain slots. Poll and admission projections carry exact cloud source
generation/consent; a weights-only poll cannot claim cloud work.

Verified nonacceptance is separate from local `acceptedAt`: that local timestamp
precedes provider submission. The trusted backend emits closed evidence only for
a typed pre-POST refusal or a structured HTTP 400/401/403/429 rejection. The signed
error receipt has no generated output or usage. Its original reservation becomes
unused; this releases liability rather than estimating tokens. Invalid envelopes,
5xx/timeouts, incomplete streams and cancellation remain unknown. A provider
termination timestamp alone never releases unknown token liability.

Optional deployment consumers have separate omission boundaries. Conversation
titles capture source omission inside the send transaction, using the stable
sender reference independently of an optional UOA billing session. Custom agent
and existing private builtin grant row locks fence that capture against Save.
Missing sender or builtin grant defers optional title work; legacy jobs without
captured source also omit it. A later model selection cannot remove captured
omission. Eligible jobs still check the current private model and captured
personal runs before reading title input. One-on-one judgement checks captured source and the owner's
private model before loading a private window; structural reply/card routing
continues. Completion memory extraction is omitted for personal runs, and queued
consolidation/extraction first check the actual thread for any captured personal
source, including when their current run is deployment funded, then recheck the
original source run before reading transcript
or invoking deployment judge, utility, capture or embeddings clients. Extraction
receives that original run ID separately from its synthetic accounting origin.
Missing original source refuses optional extraction. Admitted personal builtin
contexts expose neither deployment model clients nor memory capture clients.
Automatic recall and reply embedding enqueue omit personal runs; requested
memory save/search and portrait generation refuse actionably before raw client
access. Unsupported mandatory reviewers retain the human approval gate. The
shared sweep/backfill embedding pipeline remains separate source admission work;
this omission boundary does not establish its safety or enable activation.
Compaction and other requested capabilities still require source-aware support.

Personal provider dispatch requires a durable successful server accept ACK first.
A delayed ACK keeps POST blocked; a failed, fenced or lost ACK starts no POST and
can produce signed pre-dispatch nonacceptance. The physical weights host retains
its separate acceptance behavior. On worker interruption, original root/physical
run/attempt locks serialize recovery with acceptance. Accepted attempts retain
unknown liability. A never-accepted attempt first irreversibly closes its lease
and dispatch authority under those locks, then releases only its original unused
reservation and exact cloud transport slot. A concurrent accept therefore wins
with unknown liability or loses to a closed attempt; it cannot submit after
unused settlement. Actual database fixtures hold both lock orders.

A physical-weights dispatch can consume its exact already-completed receipt
after the host reconnects, with current owner, binding and policy checks intact.
An unfinished old-epoch request cannot generate again. Personal ChatGPT dispatch
keeps its exact admitted host epoch, including on this completed-receipt path.

Runtime invocation/result provider types include the actual `executor/chatgpt`
source. This structural result identifier does not register a deployment model
connector and cannot turn a missing personal admission into a paid route.

Queued personal attempts retain `personalInputAuthority`, a bounded, content-free
projection issued from the sealed provider input and additive consumed-source
sink. It binds the original request digest and each ordered wire component's
digest/adapter/source receipts. Compaction retains inherited source receipts.
The projection contains scope/author/version references and hashes, never prompt
text, identity profiles or credentials. This retention alone grants no admission;
queued poll and durable acceptance must independently revalidate it before
opening request bytes. Historical settlement authority stays separate.

Cloud claim and acceptance consume the retained proof through independent live
admission, before decryption/lease and before the successful ACK that permits a
provider POST. Current resource generation/consent, private binding/owner grant,
source/model/capacities, original private root, current physical claim fence and
fresh selected-team settings/entitlements/cloud hosting policy are mandatory.
Controller capture retains exact Goal and inherited source receipts for main,
worker, utility, reviewer and compaction calls; missing capture refuses actionably.
Live message/document/skill/Goal references and owner-only private authors are
rechecked for the actual OpenAI recipient. Receipt-only authentication never
admits these source reads or new work. Accepted revocation retains unknown
original liability; never-accepted interruption closes dispatch before unused.

Public host reads expose the closed role (`local_weights` or `chatgpt`), product
computer label, and nullable stable profile/team references. ChatGPT rows are
scoped to the authenticated caller's selected team; local weights retain their
existing own-host list. Global PA/Designer availability admits the caller
through their own selected-team agent DM, as the conversation list does, and
resolves only that caller's exact private grant, then checks current source,
resource, model, principal and cloud policy. Optional `inference` detail exposes
source/provider/model and the owned executor computer doorway only to its exact
custodian. Availability is an eligibility projection, never a substitute for the
queued admission or independent native runtime activation proof.


Private custom creation uses `POST /api/agents` with `visibility: private` and
`executorModelSelection: {hostId, modelName, manifestDigest}`. Provider, model
and non-null subscription fields cannot accompany that selection. The API
prepares the current owned observation and activates it in the same transaction
as the agent and private home. Failure publishes none of them. This path omits
optional deployment avatar/style work and never queries the paid catalogue.
`GET /api/agents/models?scope=private_create` reads only the actual human's
selected-team executor observations and already cached own subscription model
metadata before an agent exists; it needs no Ledger
catalogue or UOA billing session. Existing-agent and draft scopes are exclusive.
The home remains the private agent chat and the doorway is its model chooser.

The draft subscription arm only reads the existing bounded metadata cache after
revalidating the linked account's current owner/status/credential epoch. Cache
absence or expiry omits those rows without vault access or provider discovery.
The ordinary model catalogue remains the existing route for deployment/default
and uncached subscription choices; the free executor arm is independent of it.

The existing New agent form chooses this draft scope from its one reducer and
offers the private catalogue as soon as it arrives, even if the ordinary
catalogue fails. Changing the audience to the team removes executor choices;
returning to private preserves the explicit model selection in the draft.
Create sends the observed host/model/digest selection directly, with no
preliminary Ledger selection or separate activation request. A connected plan
is never automatically selected as the default.

ChatGPT connections live in Connected accounts → Your AI plans, with an
in-context computer doorway beside the model choice and private conversation
composer. Computer → AI models reuses the same host status and repair controls,
parameterized by the explicit source role. Cloud controls name ChatGPT and
the actual computer; Ollama controls retain their local-only words. A control
plane disconnect withdraws agent access and directs the owner to sign out on
the computer to remove local provider credentials. It does not claim a browser
request erased local credentials.

The private PA/Designer drawer reads the owner's current funding projection
before naming its model. A shared channel uses the shared agent definition;
its model chip and readiness never borrow the reader's private plan choice.
Usage links point to ChatGPT's usage settings and display no estimated quota.

Computer, catalogue, availability and private funding reads require an admitted
team content generation. Retirement stops reads (including manual retries) and
clears their presentation synchronously. Every result also checks the initiating
generation before reaching cache, so a late response from a prior API origin,
account, organisation or team cannot paint after a switch. Reauthentication of
the same identity still gets a fresh generation. Server scope remains authority.

A missing personal model offers repair in Connected accounts, not organisation
model administration. Its warning uses the source label and never renders the
opaque profile namespace from the stored model identifier.
The shared model label also names the personal plan on About. Unsupported stored
`none` effort stays visible with a localized repair message and blocks saving;
the picker never changes it silently or offers it for ChatGPT. Supported effort
choices include `max`. Shared agent configuration is not changed by private funding.

Optional message embeddings retain server-derived per-message source admission.
Send and completion producers stamp it under the same agent model Save lock;
private PA/Designer choices resolve the channel's exact sole-reader grant before
first-use input is loaded. Explicit executor choices and earlier personal run
provenance omit deployment embeddings. Omission is monotonic in storage and
cannot be cleared by changing a later model, channel choice or backfill payload.
Other private Ledger and subscription routes keep ordinary embedding behavior.
Public channels with no DM key remain eligible; the shared source predicate is a
total boolean so its negation also admits ordinary queued writes and sweeps.
Historical null admission is classified from metadata before text reads. Missing
structural home authority refuses optional embedding. Sweep selects identifiers,
then source admission precedes content loading; backfill and delayed jobs use the
same gate. No omitted content is sent to the deployment embedding client.

The send's source stamp also governs post-commit automatic memory capture, whose
extraction and embedding clients use deployment inference. The producer updates
its returned message metadata from the transaction's admission decision; the
original Prisma create result still has the default source before that stamp.
Private or unresolved messages omit capture before reading those clients. This
shared delivery path covers typed sends, conversation opening and voice handoff.
Later model changes cannot widen the send's recorded source decision.


Personal result receipts remain in encrypted protected storage until exact result
ACK; the physical cache's expiry and eight-row limit do not discard cloud work.
Cloud origin admission is bounded before durable acceptance/provider dispatch;
the custody producer retains original host/parent epochs, key fingerprint and
immutable attempt/source/fences without prompt or token bytes. It must provide
exclusive journal writer authority or process-safe serialization. Unknown writes
and deletes force an independent protected reload before further mutation.
`PersonalReceiptTransport` retains that admission and submits original-purpose
HTTPS result/termination receipts when current live transport fails. The Loop's
`reconcileReceipts()` is available while stopped or paused and never claims or
replays provider work. Native custody/producer composition remains a separate
activation requirement; availability of the callbacks is not readiness proof.

Explicit effort is a constraint even when the thinking display is disabled.
The current verified ChatGPT model supports low, medium, high, xhigh and max.
An explicit none is refused before inference credentials or provider POST; it
must not disappear into an omitted effort and a provider default. An operational
caller with no explicit effort remains distinct from a user selecting none.

Local unattended consent is advertised as `personalBackgroundConsentRevision` on the exact observed ChatGPT model/source. Absent or null denies unattended inference; a positive revision must equal the automation grant's retained local background revision. It is independent of the account's cloud disclosure consent revision. This observation alone never grants an automation: explicit durable owner authorization for that exact automation and source is also required.

Personal results and terminations always pass through original signed receipt custody before encrypted journal/termination intent deletion, including live sessions. The read-only `/api/local-inference/daemon/receipts/status` authenticates a typed original recovery receipt using historical result authority and returns only `{acknowledged:true,resultDigest:string|null}` from that exact stored attempt. It neither settles the recovery body nor reads prompt/result bytes, admits work, renews a profile or dispatches inference. Retained origins whose live ACK lost local custody state recover automatically from this server proof and resubmit their exact original termination; no usage or provider-stop proof is invented.

Per-automation product grants are explicit owner actions at `POST /api/triggers/:triggerId/personal-inference-authorization` with `{authorize, expectedRevision}`. Grants bind the current private scheduled trigger definition, exact owner/team/principal, observed source/model/binding and local background consent. Revocation increments the retained revision and removes the grant. No creator identity, admin status or model-authored tool call grants permission. Unattended inference is default-deny and requires both current local consent and the exact owner grant at dispatch and acceptance. The grant control lives on the existing saved private automation detail page
as one switch named for the agent. Pressed while local background consent is
still missing, it waits — the status is read again every five seconds and the
page says “Waiting for you to allow it on Studio Mac” with the computer's name —
and makes the same explicit grant once the computer agrees; there is no
separate check-again step. A grant stays per automation; the switch never
grants an agent's other scheduled tasks.

The automation grant action belongs to the trigger lifecycle registrar. Malformed
retained principal/source/inventory metadata refuses with the same actionable
authority response; it never becomes a default provider or an inferred grant.

Automation grant production and consumption share one definition digest and
metadata reader. The reader compares exact owner/principal, automation revision,
source/generation/consent, binding/model and root target. Acceptance may retain
the trigger row lock while checking the current grant. The reader grants no
native consent and cannot turn a trigger's creator into an authorizing owner.

Worker resolution and signed queued claim/accept now read that grant for a
scheduled private root. The retained origin includes the exact grant revision;
editing or regranting cannot silently replace an admitted origin. Acceptance
retains the trigger row lock in its existing root/run/source transaction so
revocation cannot race it into spending on stale permission. Missing local
background consent still denies every background call. Native consent controls and the in-context owner authorization UI are implemented.
Withdrawal fences active background admission and future dispatch. Re-enabling
local consent increments its revision and requires a fresh automation grant;
foreground use remains available. See [platform evidence](../testing/executor-chatgpt-platform-implementation.md).

Personal inference exposes one public domain facade in team-admin. Original
interruption settlement lives there for API and worker consumers: it retains
accepted unknown liability and only releases never-accepted work after closing
its dispatch authority. Reuse this implementation for grant revocation; do not
import worker internals into API or invent zero usage to release a request.

Grant publication completes before reconciling original automation attempts, so
the writer never acquires run locks while holding its agent and trigger locks.
Revoked, replaced or edited grants stop the addressed background attempts and
publish the existing transport wake. The retained grant revision is also read by
each replica's reconnect/periodic reconciliation, covering a crash or lost wake
after publication. Reconciliation reads the current host's exact model and
background revision under the same resource/host ordering as acceptance; an
origin's retained revision is never substituted for live local permission.
Acceptance and reconciliation retain original root/run locks;
accepted calls keep unknown liability until a real original receipt arrives.
This does not stop interactive requests or fabricate provider termination.

Local background permission has its own positive revision, compared against
the current native publication; it is independent of account generation and
cloud disclosure consent. Withdrawal/re-enabling must advance that revision,
so an old automation grant cannot regain authority or invalidate interactive
model selections. The credential actor advertises the guard's source-bound local
revision, checks it before leasing inference access and observes withdrawal on
active background leases. Foreground requests retain their existing source.
New background receipt origins require current local permission; historical
original receipts remain recoverable after withdrawal. The native owner action
uses the same admission lock and independent inventory as activation. The local console and per-automation UI are implemented. Installed Linux mock
verification covers withdrawal, fresh authorization and preserved foreground use;
signed Windows/macOS installed activation remains separately gated.

The automation status read is shared with the grant writer's private-target and
live-source checks. `GET /api/triggers/:triggerId/personal-inference-authorization`
returns only eligibility, current permission state and revision; it cannot issue
a grant or expose the source principal, provider registration or task prompt.
The existing trigger detail owns its Allow/Turn off controls, reached from the
agent's Triggers rows. A member may read their own private scheduled target
through that same detail reader; source ownership and selected-team entitlement
remain required, without organization administration rights or an admin override.

Packaged Linux, macOS and Windows controllers use the same native inventory
handoff. The Windows reply additionally requires a service-owned stable machine
epoch; every platform requires its exact kernel process generation, native
creator, current guard version and complete compatible inventory before key
creation or access. macOS unsigned candidates cannot satisfy Developer ID
provenance. Windows user-state references cannot replace service machine
authority. Enabling the controller path does not declare an installed package
compatible: old or unproven alternate consumers keep activation unavailable.


### Original human proof at admission

A personal source validates three separate original authorizations: the paired
executor or delegated host, the editor who selected the binding, and the person
who authorized the run. A later login or the host owner's proof cannot replace
any of them. Binding selection stores the complete original UOA identity reference
once; legacy bindings without that reference require a new explicit selection.
Run admission reads the immutable original captured by the central run enqueue.

The application prepares opaque, process-local receipts before opening a protected
transaction. Under source and policy locks it consumes those exact receipts and
rechecks scope, custody, epochs, keys and immutable source references without
network calls. Executor source locks precede agent policy, root and resource locks
across selection, Save, private creation and attempt acceptance. Missing admission
dependencies, revoked proof and upstream outages
hold new work. An unavailable check preserves the queued run or attempt for retry;
it does not revoke the source, decrypt input or close the original reservation.
Existing historical receipt settlement remains bounded to its
original attempt and cannot authorize another operation. Unbound local membership
continues through its canonical local authority.

Personal host custody references the stable local user identifier rather than a
mirrored organization membership. UOA-bound installations need no local membership
row to establish custody; live UOA authorization remains required.
