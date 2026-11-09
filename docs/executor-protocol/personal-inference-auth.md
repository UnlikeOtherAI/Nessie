# Personal inference authentication and host delegation

The [approved plan](../plans/2026-10-13-executor-chatgpt.md) owns this machine-only
protocol. Its eventual human doorway is the selected connection's AI accounts
section in the existing local Computer console. Server challenges and public key
delegation do not enable local OAuth or quota use by themselves.

The shared agent model picker groups `personal_plan` choices under Your AI
plans and binds their exact computer/model manifest on Save, including private
built-in funding choices. It discloses OpenAI cloud processing and zero Nessie
inference fee; the chat and list availability labels name ChatGPT separately
from local weights. The admin `test:personal-inference` Turbo gate covers binding
selection and funding separation. The existing headless
`test:e2e:local-ollama-agents` journey also exercises this picker and disclosure
at 1280 and 390 pixels. These consumers do not activate authentication or
advertise an unavailable native connection flow.
The effort form uses the shared `AgentEffort` contract, including the personal
source's `max` choice; provider output limits remain a separate capability.
The shared usage doorway opens `https://chatgpt.com/settings/usage`, as linked
by the [official SIWC cookbook](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt).
It carries no account or credential parameters and is available beside the
selected personal model; the source's opaque profile namespace is never a
human-facing model label.
Private model catalogues, funding, availability and own-host lists are keyed by
the admitted content generation. Account, API-origin, organisation and team
transitions cannot reuse a previous source projection or picker placeholder,
including the globally shared PA/Designer agent IDs. This is a presentation
fence; every server action still performs its independent authority checks.
The local-Ollama controls filter explicit `local_weights` hosts. A ChatGPT model's
disclosure uses its separate host and owned computer doorway, and built-in
availability reads the caller's effective private source instead of the shared
agent row's provider. Host presence is never reinterpreted as local processing.

## Implemented contract checkpoint

`personal-challenge` and `personal-delegation` are signed daemon operations.
The server builds a one-use, short-lived challenge bound to API origin, current
executor epoch, `chatgpt` role, local opaque profile id, companion key fingerprint,
and current owner/selected-team principal. Consumption rechecks that principal,
requires the machine's attestation and the companion's Ed25519 possession proof,
and atomically consumes the challenge. Unknown, expired, reused or mismatched
proofs fail. Hosted mode categorically refuses these operations.

The computer accepts a challenge only while its expiry is at most 60 seconds
ahead of its own clock, and a delegated context at most 15 minutes ahead. The
server therefore issues a challenge for 40 seconds and a context for 14 minutes
(`api/src/services/executor-personal-lifetimes.ts`): issued at the bounds
themselves, every computer whose clock ran behind the server by more than one
round trip refused the answer and could not add a plan.

The existing local-weights host remains separate. Delegated hosts have explicit
`chatgpt` role, exact profile/team association and their own public key. They do
not masquerade as Desktop, use the service machine key, or replace the existing
executor's local host. Delegation tables contain public authority references only;
OpenAI account/client mappings and tokens never enter the database.

UOA authority uses only stable subject/reference data plus fresh subject-asserted
UOA API membership and epoch checks. An org/admin role does not substitute for the
exact team's membership. An unbound local install uses its own membership records;
a UOA-bound install has no local membership or profile-mirror fallback. Known
existing identity debt is tracked [separately](../plans/2026-10-13-uoa-identity-authority-debt.md).

Signed ChatGPT attempts require the typed private authority to survive parsing and
match their run id. Provider context/output capacities and `xhigh`/`max` effort
are admitted for the explicit cloud source, while the existing local attempt
limits remain 1,000,000/100,000 tokens and low/medium/high effort. The backend's
documented natural output bound remains the required hard-cap admission rule.

## Provider OAuth boundary

The local OAuth provider uses the official
[registration/sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
and [session lifecycle](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
contract. It registers Nessie with `dynamic_agent_client`, exchanges only with the
issued client id, preserves registration and host identity for returning sign-in,
and uses the exact 127.0.0.1 loopback path with PKCE/state/nonce. Identity verifies
the OpenAI JWKS signature, issuer, audience, expiry, nonce and selected subject.
A verified identity without plan-use scopes remains identity-only.

HTTP responses are bounded, redirects are refused, endpoints stay on OpenAI's
issuer, JWT verification uses the maintained `jose` library, and failures expose
stable codes rather than provider text or credential bodies. Refresh sends the
saved client/refresh grant with no scope override. A successful refresh must
return nonempty access and replacement refresh tokens; malformed HTTP 200 replies
never restore or retry the spent predecessor. Remote revocation is bounded
and reports confirmation separately from local deletion.

The challenge origin comes from the shared public-origin resolver: configured
`api.publicUrl` on self-hosted deployments, with trust-scoped request fallback
only in local mode. Consumption rechecks that origin. A person carrying a UOA
subject, or a UOA-bound team, cannot use locally mirrored membership merely
because the provider or organization mapping is unavailable.

## Required activation work still pending

This checkpoint supplies contracts and OAuth primitives, not a credential store
or an enabled production account. The actual profile lifecycle, cross-process
refresh/disconnect CAS, independent installed/live runtime verification, native
interactive-user custody, persistent service-wide host admission barrier, and
delegated transport/receipt-only authentication must land before any token write
is reachable. No fixture verifier may enable production activation.

Windows service callers must be impersonated and match the exact pairing's
`paired-by.sid`; missing ownership or an administrator substitute refuses. The
service attests only a fresh server-built challenge. No provider token or private
key crosses its control pipe. While a personal custodian is protected, arbitrary
SYSTEM host execution is forbidden across all pairings; isolated/non-host service
capabilities remain available. Disappearance of the companion cannot lift this
durable barrier. A verified non-elevated companion owns its key, credentials and
outbox; ordinary restart reattests that key without repeating OAuth.

Expiry, parent revoke/re-pair, or UOA authority loss blocks new inference. Original
receipts need a separate restricted reconciliation authority after such fencing;
they must never imply permission to replay a provider POST. Native mutation and
outbox cleanup evidence are part of that required transport checkpoint.

## Focused verification

Export a dedicated `DATABASE_URL` and run `turbo run test:chatgpt-auth
--filter=@nessie/executor --filter=@nessie/api --concurrency=2`, alongside `test:personal-inference` for
schemas. OAuth fixtures generate signed test ID tokens and make no real provider
request. Database migration/delegation races, real native custody, active-fetch
fencing and end-to-end account lifecycle evidence remain pending. No live OAuth
or personal quota smoke has been performed by these fixtures.


## Native state mutation boundary

`createPersonalStateMutation()` is the shared credential/outbox state adapter.
Its contract is `mutate(path, {operation:'replace',bytes,expectedDigest|null})`
or `mutate(path, {operation:'delete',expectedDigest})`, `ensureDirectory(path)`
and `barrier(directory)`. The expected digest is SHA-256 of the complete prior
bytes; null explicitly means absence. A conflicting state is never overwritten.
Failure/timeout is not proof that a mutation did not occur: callers must retain
their fence and reconcile actual state. No secret bytes enter arguments, helper
responses or logs.

Windows uses the packaged native helper, whose personal-state commands require
its pinned release signature without a development-build exemption. The helper
resolves `GetUserProfileDirectoryW` from its process token, refuses elevated and
service identities and session-zero tokens, and accepts only that profile's `.nessie/personal-inference`
subtree. It checks reparse points and hard links, verifies owner-only DACLs and
holds ancestor directory handles without delete sharing. A kernel `LockFileEx`
serializes mutations and barriers within each directory; process death releases
the lock automatically. New bytes are written privately and flushed through a
writable file handle before same-directory `MoveFileExW` replacement with
`MOVEFILE_WRITE_THROUGH`. Deletion removes bytes rather than moving them to a
tombstone. A later locked barrier removes abandoned drafts and reads/validates
the committed namespace, including absence. This supplies **process-crash**
publication and cleanup evidence. It does not claim directory fsync, privileged
volume flush, or a tested physical power-loss guarantee. The relevant supported
primitives are [MoveFileExW](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-movefileexw),
[FlushFileBuffers](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-flushfilebuffers)
and [LockFileEx](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-lockfileex).

POSIX uses a recoverable process-generation claim, file sync and directory sync
under the same directory mutation barrier. Both platforms remain scoped to the
user's protected tree; this adapter does not replace the mandatory runtime
inventory or service-wide execution barrier and cannot itself enable sign-in.

Native tests exercise actual filesystem CAS conflicts, concurrent writers,
replacement/deletion and abandoned-draft cleanup. Those primitives can be tested
in an isolated temporary namespace without allowing an unsigned helper to
activate production OAuth. Interactive non-elevated release provenance and the
service-wide barrier require separate platform evidence before activation.


## Control-plane source and original-attempt pins

The additive control-plane migration stores only stable authority references:
`AgentLocalInferenceBinding.inferenceSource` and `personalPrincipal`,
`LocalInferenceResource.inferenceSource`, and `Run.personalInferenceSnapshot`.
A personal run snapshot carries exact source/profile/account-generation/consent,
principal/private-agent/owner-origin/root, model slug/digest/capacities and
binding/host generations. Worker assignments carry the same snapshot and refuse
any differing duplicate binding field. No field is a provider credential or a
second UOA identity/membership authority; live membership is always read anew.

Each attempt stores the admitted source/authority, immutable
`personalDelegationSnapshot` (delegation/executor/original parent epoch/key
fingerprint), and `rootReservationRunId`/`rootReservationInvocationId` before
provider dispatch. Companion reattestation may renew current delegation epochs,
but never changes these original receipt pins. Receipt-only authentication
cannot authorize claim, frames, admission or a provider replay.

The existing physical host and resource remain intact. A delegated ChatGPT host
has separate source-bound resources for every profile/account-generation/consent
tuple; changing its current resource pointer never moves or releases outstanding
old admissions. The attachment is independently signed by the resource key and
must match the host role/profile. A direct Desktop host accepts local weights
only. These contracts alone do not activate production composition.


Model listing and inactive binding preparation share the fresh host-principal
reader in `@nessie/team-admin`. The API wrapper re-exports the same implementation;
worker admission and Save must use it too. Personal options require an explicit
agent in the selected team and exact private ownership (or the owner's builtin
choice), live delegated custody and a fresh source-bearing inventory. The option
labels OpenAI cloud processing and personal-plan funding independently of the
executor transport. Preparing stores the exact source and principal references,
provider slug and factual capacities; ordinary token refresh changes none of them.
Save/dispatch/receipt consumers remain activation prerequisites.


Save revalidates the prepared principal with the same live host reader, exact
private ownership/team, source-bearing inventory and host generations. Builtin
Save changes only that person's existing private grant; it cannot mutate the
shared definition. The activated provider comes from the verified binding.
A personal selection bypasses deployment catalogue discovery only after finding
its exact prepared source/model, and is never normalized to a paid route.
The cloud policy reader checks the factual OpenAI provider slug/hosting region
and the selected executor/model pair separately at listing, preparation and Save.
A new additive capacity migration admits factual ChatGPT context windows without
widening ordinary Ollama or owner-configured endpoint limits.

Only the structurally identified Personal Assistant and `agent-designer` global
or tenant builtin definitions have the private-overlay exception. Other shared
builtin definitions remain unavailable for personal ChatGPT. Global lookup is
permitted only for those exact definitions; the prepared binding and private
grant still belong to the selected organisation/team and owner.
Listing, preparation and Save compare the entire observed source against the
host's current attached resource. A recent old inventory cannot restore a
withdrawn account generation or consent revision. The agent and worker effort
contracts preserve `max`; the source backend must still validate the exact
live model's supported reasoning effort.

## Native writer fencing and cleanup

Each state-changing native invocation now waits for a complete length/digest
stdin gate. Before sending that gate the parent publishes a shared child PID
and kernel-start claim under `native-writer-admission.lock`. A timeout, output
overflow or stdin error requests termination and waits for the actual child close.
If exit remains unknown, the durable claim remains; later processes must prove
that exact child generation gone before any mutation or cleanup barrier runs.
Neither a transport abort nor `kill()` returning true clears it. A parent crash
before the complete gate cannot release a writer. POSIX barriers remove validated
private single-link `.state-draft-*` orphans under their directory lock and then
sync the directory. Focused fixtures cover delayed writers, failed termination,
stdin failure, positively observed close, and an actual process killed after
its private draft was flushed but before rename.


OAuth discovery, JWKS, code exchange, rotation and revocation all use the shared
IP-pinned egress transport. The bounded OpenAI-owned HTTPS origin and redirect
checks remain mandatory; no ambient global-fetch path is admitted.


Live delegated daemon authentication resolves the retained companion public key,
checks exact profile/team/owner/origin, parent epoch and delegation lifetime,
then revalidates fresh principal authority within each write transaction. It
requires an explicit server configuration context: an old caller without it
cannot authenticate a ChatGPT host. Existing local-weights/Desktop authentication
keeps its established key shape. Receipt-only authentication is separate from these live-work fences and uses
the original immutable per-attempt delegation snapshot.


Recovery removes validated unpublished writer-metadata drafts under the shared
admission lock, then reconciles dead generation claims before considering live
writers. An accumulated historical file count does not disable recovery. Unknown
or foreign shapes remain fenced; the recovery fixture covers 300 abandoned
metadata drafts without manual deletion.

## Immutable run admission

Run admission reads `personalInferenceSnapshot` before mutable provider routing.
It rechecks the actual private agent or supported builtin overlay, current
resource generation, retained principal, live membership and factual OpenAI
policy. A structured owner-authored message in the root's sole-reader private
conversation proves interactive lineage; shared origins are refused even when
the executing agent is private. Background requests currently refuse until a
trusted durable per-automation owner authorization producer exists; creator
identity or a global background checkbox is not substituted for that evidence.
Continuations retain the complete source snapshot. Attempt authority derives the
current physical run ID while retaining its admitted root; it cannot change the
account, owner, selected team, model or binding.

The delegated snapshot fingerprint uses the existing canonical tagged form
`sha256:<64 lowercase hex characters>`, matching the challenge and retained
companion key. No representation conversion silently changes receipt authority.


`InferenceBillingSource.personal_plan` is structural and distinct from
`local_device` and server subscriptions. Metering takes it only from the durable
personal run snapshot. The token writer makes no price/provider catalogue lookup,
drops reported monetary costs and records zero Nessie inference fee with the
exact source tuple and custodian. A personal invocation without that funding pin
is refused rather than priced. Existing organization-cost queries include only
Ledger funding. Root-budget transaction exports reuse the ordinary allowance
implementation so executor attempt publication can share the reservation commit;
receipt-only settlement has a separate transaction entry point with no admission.

## Original-attempt receipt authority

Receipt projection accepts only result/termination bodies for an originally
accepted attempt owned by the retained companion key. It independently reads the
stored source tuple, private/root authority, immutable delegation snapshot,
original run/model/binding snapshot and resource-admission fence. No prompt bytes
or current profile/parent permission are required. Revocation and a renewed
parent epoch cannot authorize fresh work through this path. The projection's
`personal_receipt` kind carries the original host epoch without rewriting the
current host record. Transaction rechecks require an explicit matching receipt
purpose; the default and every claim/frame/control purpose refuse. Intake and
settlement consumers must preserve those distinctions.


Continuation receipts compare the original admission authority after projecting
only its `runId` to the stored physical attempt's run. Principal, agent, origin,
root and sole-reader pins remain exact; a later run cannot adopt another origin.


Live host projection pins the initial signed executor, delegation, public key,
fingerprint and parent epoch across its independent fresh read. A reconnect or
reattest between those reads cannot replace the envelope's epoch with a newer
one for the same person. Historical receipt authentication keeps its original
immutable attempt epoch and does not use this live-work projection.

## Source claim and policy fencing

Source publication and every execution claim serialize on the same locked Run
row. Initial personal publication requires `pending`, no executor token and no
opposite source; a repeated publication must match the full immutable snapshot
and transport pins. A personal claim requires that exact snapshot in the SQL
compare-and-set; every nonpersonal claim requires SQL NULL. A stale Ledger
resolver therefore cannot claim after personal publication, and personal
publication cannot rewrite a route already claimed by Ledger. Database races
hold the actual row lock and prove the competing operation waits before release.

The personal resolver shares the existing selected-team executor-inference
setting, fresh entitlement and binding policy-version reader with local weights.
Disabling or revoking policy remains effective after Save. Same-principal PA
and Designer helper admission resolves the owner's private overlay before
comparing the inherited binding; it never compares a global definition's empty
binding with the private choice.


Historical receipt reads scope the physical run through its thread's channel
organisation. Termination retry authority uses the original attempt's retained
admission ID and exact resource, fence and run pins; it does not require the
admission's mutable current attempt pointer after release. Settlement still
checks its own current slot fence before changing capacity. The signed envelope
purpose must exactly match the receipt purpose and cannot be supplied by a
consumer override.

Historical HTTPS receipt delivery uses only the fixed
`/api/local-inference/daemon/receipts/result` and `/termination` paths. The paired
origin receives a fresh signature over the receipt body with the original host
and parent connection epochs. The API independently loads accepted original
attempt authority and denies every live-work purpose. No new socket, provider
request, readmission or current-profile authority is acquired. Exact result digest
replay is harmless; source/admission/fence mismatches refuse. Trusted host producer
composition and signed end-to-end checkpoint verification remain required.

Custom MCP discovery and calls validate the signed private authority's run ID
without requiring the separate coding bridge's `owner` payload. When that
bridge owner exists its agent/person pins must still match. The session manager
uses the authority for host admission and strips it before sending a custom
program its MCP request. Only the compiled trusted coding bridge receives it
for its subsequent host dispatch checks. Actual paired-origin validation remains
mandatory before either operation reaches this dispatcher.


Guard version 2 refuses all unisolated terminal/coding/custom stdio execution
while any personal profile is protected, even with valid private-owner authority.
Existing leases prevent activation; they are never silently stopped to sign in.
The fence and activating credential-process generation are published before the
credential callback. Restarts register before token reads. Last-profile removal
requires token deletion and positive clearance of every credential-runtime
process; unknown/live processes keep the fence. The separate final controller
handles only public metadata and process proof. POSIX CAS reads token bytes in
JS, so it must execute in a registered short-lived credential process, not that
controller. Provider usage uncertainty and receipt outboxes survive local process
termination independently.

The one-shot OAuth listener binds only `127.0.0.1` on an ephemeral port before
authorization. It validates exact Host/path, unique state, selected issued client,
nonce and PKCE, consumes at most one callback, and fences late successful exchange
on cancel or expiry. Its result stays in the credential runtime; it does not
persist tokens, enable inference, or send credentials through a service pipe.
Identity-only results are distinct from plan permission. Profile activation,
independent inventory and service-wide custody proof remain prerequisites.


A never-accepted attempt has a separate `never_accepted_closed` receipt disposition.
The server must have irreversibly closed it with `personal_not_accepted`, a terminal
time and a terminal state; its original deterministic root reservation must be
exactly `unused` with zero counters. The retained original key/source/root/fence
checks still apply. Only an empty, no-usage typed `not_sent` result or positively
confirmed transport disposal can authenticate. Consumers record disposal digest or
transport proof only, retaining that terminal closure for ACK-loss retries; they
cannot settle usage, revive work, clear a newer slot or replay the provider call.

POSIX credential directories and every descendant remain owner-only. Existing
ancestors outside the protected subtree may be traversable, including a general
`~/.nessie` directory with mode 755, but must be ordinary nonsymlink directories
owned by the user or root and not writable by another user. These checks run before
and after directory creation, and before mutation/barrier operations even when the
leaf already exists. The adapter never chmods a person's general state directory.

A `never_accepted_closed` receipt scope grants disposal only. Its result sink
CAS-records the exact empty typed `not_sent` result digest while preserving server
terminal state, reason and time, so lost-ACK retry remains provable. Its termination
sink acknowledges only the exact retained original source/resource/admission/run/
fence and marks transport release; it never asserts provider termination, creates
Ledger events, settles usage or clears a newer slot. The original root reservation
must already be canonical unused. Cloud delivery failures preserve both encrypted
result and versioned termination outboxes while unrelated roots may claim; native
mutation/barrier errors still propagate. Physical receipt behavior remains separate.

The focused `personal-inference-never-accepted-flow` database fixture joins the
actual coordinator, queue admission, signed HTTPS intake and receipt sinks: failed
or fenced accept sends no provider POST; automatic server closure makes original
outboxes disposable; a different admitted root completes with one mock POST and
zero Nessie fee. Its file mutation/namespace adapter is a test fixture, not installed
native factory compatibility or activation evidence. Central verification is pending.

New Linux credential/runtime registrations retain the kernel boot ID as well as
PID/start jiffies. A different, independently read boot positively clears the old
credential process generation even when the new boot repeats its numeric PID and
start tick. An unreadable boot keeps protection. Historical registrations lacking
a boot ID retain the previous conservative PID/start interpretation; no format
change declares a legacy physical coordinator alive or dead. Production profile
composition must require boot-born native proof; earlier inactive primitives did
not enable authentication and are not a migration authority for credentials.


The public local-console boundary is `PersonalChatgptConnectIntentSchema` and
`PersonalChatgptConsoleOperationSchema`: status/start carry exact API origin,
executor, organisation and team, with an optional retained opaque profile ID;
cancel carries only the local operation ID; disconnect requires a profile ID.
An intent is a doorway, never membership, custody or inference authority. The
owning native process independently reloads the exact local pairing and fresh
server eligibility/principal. It cannot sign in another computer merely because a
web caller nominated that executor ID. Status is limited to typed phase/reason,
plan permission, host restriction and pending operation ID, plus opaque scope.
Neither contract carries OAuth URL/state/code, credentials or identity profiles.
The CLI grammar is `personal-chatgpt status|start|cancel|disconnect`; implementation
and fixed existing-console native bridge wiring remain part of this tranche.


Managed Linux custody uses the native [creation and inventory contract](managed-runtime-custody.md).
Its scope is installed immutable releases and actual kernel process generations;
reading current files beside an already-running Node process is not launch proof.
The native callback holds the machine and account admission locks through guard
publication. A persistent public inventory-transition claim keeps later launches
fenced after uncertain helper exit; normal supervisor tree clearance or a new
kernel boot permits automatic recovery. These primitives do not enable a token
store or OAuth consumer by themselves. Windows service and macOS managed runtime
consumers remain separate required platform implementations.

Live personal claim and durable acceptance now revalidate the original attempt's
source before opening encrypted request bytes. The server locks original root,
physical run, shared agent writer/policy, then resource/host before lifecycle's
attempt lock. This serializes unused interruption and source publication without
inverting transport settlement's resource/attempt order. The exact immutable Run,
binding/revision/model/capacities, delegation epochs/key, attached profile/generation/
consent resource, private custom or supported builtin owner grant, sole reader,
original private human message, and fresh selected-team/UOA policy must all agree.

Retained `personalInputAuthority` includes the controller's complete source
receipts, including inherited context and exact Goal archives, in addition to
ordered component digests and the additive consumed-source receipt. Mandatory
capture fails actionably when the source controller is unavailable. Before
request decryption, the recipient gate checks fresh owner reach, exact private
authors, live message/document/skill versions and Goal lineage for OpenAI cloud.
After authorized decryption the ordered wire component digests must match before
any response returns the request. Missing/invalid proof never grants a new lease.
Historical receipt scope is refused for claim/accept before source input reads.

An accepted personal poll is never returned for execution again, including a
freshly signed retry of its original poll ID. Lost acceptance ACK uses original
signed nonacceptance/receipt reconciliation; it cannot readmit a provider POST.

Control renewal has its own live admission purpose: an already accepted row may
remain active while its exact source is still authorized, and becomes fenced on
withdrawal. This does not relax claim/poll replay refusal. The source admission
fixtures enter through signature, purpose and durable sequence verification.

The public host projection requires `role`, `displayLabel`, nullable
`personalProfileId` and nullable `personalTeamId`. A ChatGPT role has executor
transport and both scoped references; a weights role has neither. The authenticated
selected-team query excludes cloud hosts from every other team, even for the same
custodian. Cloud inventory is projected only for the exact attached resource
source and host profile; a mixed inventory cannot expose another team's profile.
Owned agent availability may add `inference` with source/provider/model and
`hostId`, `executorId`, `computerLabel`. It is caller/team scoped and contains no
credential, email, account display name or provider account identifier.


New Linux state-lock publications use claim version 2 with the actual kernel boot
ID plus PID/start generation, including credential refresh locks. Same-boot live
and unreadable owners remain protected; a different positively read boot permits
automatic recovery even when numeric generations repeat. Readers retain version 1
claim semantics and physical-only raw-PID recovery. A format upgrade never treats a
live historical process as absent. Credential rotation has its closed filename
`credential.lock`, independently of physical coordinator mutation state.


Local profile metadata stores only scoped opaque references, OpenAI-issued client
registration/account mapping, stable external host ID, public status and process
birth evidence. It is not Nessie/UOA membership authority. Public status deliberately
projects only the shared console fields; status never opens credential files.
Credential access requires an explicit current registered-runtime authority and the
production durable state consumer. Profile refresh has its own cross-process
`credential.lock`; it first publishes a no-token spent marker, then makes one grant
request, and publishes validated replacements only under exact digest CAS and live
account/generation/consent authority. Ambiguous/malformed/fenced refresh never restores
or retries the predecessor. Ordinary refresh changes token revision only. Remote
revocation failure still removes local tokens and confirms the native mutation
barrier; final host-fence removal remains a separate public controller's process
clearance operation. Deterministic transaction fixtures are not activation proof.


The local companion renews its profile authority through the existing paired API
transport. It reloads exact local executor/origin/epoch before the challenge and
after confirmation, validates the server-built digest, exact selected team/owner,
issued key fingerprint, expiry and nonce, and proves possession of the user-local
Ed25519 key. The context exposes distinct server-derived `hostConnectionEpoch`
and parent `connectionEpoch`; a host reconnect never assumes epoch 1. Parent/key
changes during confirmation fence the response. These tests use signed deterministic
Nessie responses, not real UOA or provider credentials. Windows production must
supply its approved interactive-user/service attestation path instead of reading a
service machine key into this process.


The managed Linux credential admission producer now consumes the held native
inventory callback and fresh paired server context. It publishes both the global
host restriction and boot-born credential-process registration before a token read
or exchange, then supplies the actual state mutation factory and a live scoped
credential authority. Unknown installed launchers, other generations and stale
profile/owner/consent metadata refuse it. The Linux operation/host consumer now
composes this factory; actual installed-release verification remains required.
Linux browser authorization uses the user's fixed local D-Bus desktop portal
OpenURI operation, not a spawned browser under the credential process. Only the
code-owned OpenAI authorization endpoint is accepted; output/errors never expose
URL/state/ID hints through the public console contract.

The local CLI public command is `personal-chatgpt --operation-stdin --state-dir
<absolute paired state directory>`. Its bounded stdin accepts the shared
`PersonalChatgptConsoleOperationSchema`; stdout consists only of shared public
status JSON lines. A start without `acknowledgeHostRestriction: true` returns
`host_restriction_acknowledgement_required` before key generation or OAuth.
The owning computer must explain that terminal, coding and custom stdio MCP
execution will be unavailable across its pairings while any personal credentials
or unresolved protected outcomes remain. The first Linux implementation is
deliberately foreground: after the credential child acknowledges native custody,
the public controller prints status and waits for the entire managed child tree.
Status, cancel and disconnect may be invoked from a second terminal. It never
uses `unref` or transport abort as credential-process clearance. Windows and
macOS return typed unsupported-context reasons; they do not use the Linux factory.

The child publishes the global guard and boot-born credential registration before
creating its user signing/AES keys, opening the OAuth listener or reading tokens.
First-use empty guard publication precedes public profile directories; a missing
guard beside existing profiles still refuses rather than resetting protection.
Issued OpenAI client/subject and external-host registration are retained before
token CAS publication. Restart resumes the same exact scoped mapping and signing
key; ordinary refresh changes neither source generation nor consent revision.
Disconnect custody permits deletion only, never another token load/grant. Fresh
paired-machine signed `chatgpt.disconnect` permanently revokes that profile's work
delegation while preserving original receipt-only authentication on the server.

Each active profile actor owns a cross-process `profile-runtime.lock` for its
encrypted journal's full lifetime. Four content-free origins reserve worst-case
outcome space before journal reservation, durable accept and provider POST.
Original source, private authority, admission, host and parent epochs are retained;
historical HTTPS submissions sign the original scope with fresh sequence/time.
Unknown usage is never replaced with zero. Journal/coordinator absence callbacks
run outside the origin directory lock to avoid inverting journal persistence's
lock order, and exact scope/ACK snapshots are rechecked before origin cleanup.
Disconnect retries old outcomes without claims or provider replay. It clears
resource/user keys only after exact ACKs and durable outbox absence; a separate
public controller then proves credential process generations stopped before
lifting the last host restriction. Nonsecret registration mappings remain.

Origin format 2 requires a durable `invocationPrepared` marker after the accepted
ACK and before backend entry; inference access independently checks the exact
prepared origin. An absent marker is evidence only in that producer format, never
an assumption about older state. Reserved-without-result entries are reconstructed
only before session startup or after its scheduler drains. The original source and
model produce an empty error with unknown usage; unprepared entries first commit
`preProviderClosed` and may carry trusted `not_sent`. That fence prevents a later
invocation and permits nondispatch transport disposal. Prepared entries retain
unknown usage/termination, without replaying the provider. Reconstructed results
are encrypted before submission and retire reservations only after exact original
signed ACK. All-slot/all-termination namespace absence is required before resource
key deletion, including a crash before receipt-directory creation.

The public controller retains child ownership even when startup ACK exceeds its
15-second bound. It drains late public ACK bytes and awaits actual managed tree
close; timeout never detaches custody or fabricates process stop. Start handoff is
serialized account-wide and reloads the selected scope, so concurrent consoles do
not create duplicate OAuth attempts. Connection failures retry within the same
registered actor. An uncertain refresh remains nonretryable; an explicit subsequent
sign-in may CAS-delete its no-token spent marker before a new verified code grant.
The issued client/account mapping remains unchanged. Real pairing-code raw public
keys are normalized and matched to their local private key before preparing a
canonical SPKI challenge.

Remote parent/provider revocation is bounded best effort on disconnect. An
unavailable or revoked parent cannot permanently block local tooling once every
credential/key/outbox is positively absent and every credential process is stopped.
Pending historical outcomes still require their exact original server ACK and keep
custody. Disconnected old profiles cannot start with their permanently retired key;
a fresh scoped profile retains only the nonsecret issued registration mapping.

Signed disconnect immediately revokes only the profile's exact delegated ChatGPT
host and clears its live presence, so the account/model doorway cannot retain a
ready-looking retired source. Historical receipt authorization still resolves that
retained host without requiring live status or unrevoked membership; its original
key, attempt, source and admission pins remain mandatory.

Linux native supervisor probes use a retained directory descriptor to bind and
connect to the private filesystem socket. This bounds the kernel socket address
independently of the canonical OS home length; the inode still lives in the
verified `managed-runtimes` directory. The native peer UID/PID, nonce, birth,
loaded release and independent inventory checks remain required. Descriptor
lookup is socket addressing only, never substituted for loaded-code evidence.

Personal receipt acknowledgement must pass through original-epoch custody even
when the live socket is healthy. A stopped actor can repair earlier socket ACKs
that retired the encrypted journal before recording the custody proof: a separate
historically signed status read returns only the server's retained original result
digest. The typed recovery receipt authenticates that read and is never settled
as a new outcome. Only after actual local journal/termination absence may custody
persist the returned digest and resubmit the exact original transport termination.
Prepared work stays provider-unconfirmed; no usage, outcome or provider POST is
invented. Missing proof, publication failure or unavailable server keeps the keys
and global host restriction until automatic reconciliation succeeds.
