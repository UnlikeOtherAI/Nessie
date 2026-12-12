# Personal ChatGPT inference through the executor

Status: approved by Astra for technical architecture and user experience on
2026-10-13. Reviewed design commit: `0ac069cafaff46aeca3a1b520dbaf221830b28a9`.
All identified design blockers are resolved; implementation may proceed against
this plan. Approval is a design review, not OpenAI partner approval or a
substitute for implementation tests, rendered/native flows or live verification.

Changed on 11 November 2026: wherever this plan refuses unisolated terminal,
coding and custom stdio-MCP execution while a profile is protected (the custody
barrier, the shared admission lock, the first-use explanation and the Host
boundary row), that rule no longer holds. A signed-in plan and the programs
agents start share the computer, by the owner's decision; the current boundary
is the executor's `SECURITY.md` and
[executor personal inference](../standards/executor-personal-inference.md).

Background controls and Windows/macOS implementation are integrated as of
2026-10-14. The local console owns account and computer-level background consent;
the saved private automation owns its explicit grant. The installed Linux mock
journey proves withdrawal, fresh reauthorization and unaffected foreground work.
Windows uses the actual interactive owner's service pairing and an opt-in console
doorway. macOS producers and launch consumers select the immutable root release.
See [implementation and platform evidence](../testing/executor-chatgpt-platform-implementation.md)
and [the installed Linux guide](../testing/executor-chatgpt-installed-linux.md).

These are implementation and mock-provider results. Real OpenAI OAuth/inference
has not been exercised. The 10 November personal-agent correction below supersedes the former hosted activation restriction. Signed
installed Windows activation still requires a compatible signed service/tray
candidate and removal or replacement of incompatible registered launch consumers.
Signed installed macOS activation requires the matching Developer ID Application
identity, notarization and the approved app-bundled helper.
Unsigned development artifacts were built without installing or publishing them;
no ad-hoc signing or authentication override substitutes for that evidence.

## Outcome and scope

A person connects their own ChatGPT account on their computer. They can select
it for any of their private agents in the selected Nessie team. Their executor
holds the credentials and makes the OpenAI requests; Nessie's control plane
continues to schedule work, enforce access, and receive inference results.
Nessie adds no inference fee or markup. A shared team, organisation, or global
agent cannot consume that person's ChatGPT allowance.

Kimi, GLM and DeepSeek API-key connections retain their existing server-side
path. Grok is outside this change. This work neither builds the planned family
product nor changes Nessie's service pricing. Each eligible family member would
need their own account; one person's plan is never a family or team pool.

On 10 November the owner clarified the intended contract: this is a personal
agent on Nessie Computer, using the same public Codex OAuth client and loopback
PKCE mechanism as OpenClaw. The computer owns a fresh grant, exchanges and
refreshes tokens locally, and calls ChatGPT’s Codex Responses endpoint itself.
The Nessie deployment only schedules work and receives inference over its
existing authenticated WebSocket connection. This applies to hosted Nessie as
well as local and self-hosted servers; server deployment mode is not a
provider-registration prerequisite. Existing SIWC registrations retain their
exact local mapping; new connections use the personal-agent flow.

## Evidence and constraints

Official references checked on 2026-10-13:

- [SIWC local overview](https://developers.openai.com/siwc/token-sharing-open-source)
- [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
- [GPT-6.1 Sol model capabilities](https://developers.openai.com/api/docs/models/gpt-6.1-sol)
- [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [UI guidance](https://developers.openai.com/siwc/ui-ux-guidelines)
- [SIWC terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)

The personal-agent connection adds no inference fee or markup. Nessie service
pricing is unchanged. The earlier hosted-registration prerequisite was a
mismatch with this computer-owned personal-agent contract and is removed.

Nessie Computer identifies itself as `nessie-computer` while using the public
personal-agent client. Every named connection gets its own authorization grant.
It never imports another app’s stored credentials, shares refresh ownership,
or bypasses provider account limits.

Current implementation findings:

- `executor/src/local-inference-runtime.ts` already starts a signed host
  session, with durable encrypted receipts, cancellation and connection epochs.
- `executor/src/local-inference-backend.ts` separates model discovery and
  streaming from that transport. Today one backend replaces the other; the new
  source must coexist with Ollama or the configured local OpenAI endpoint.
- `localInferenceOwnerUserId` checks ownership, not `Agent.visibility`.
  Ownership alone would let a person-owned team agent spend the owner's quota.
- `worker/src/run/execute/local-inference-dispatch.ts` validates prompt source
  provenance and the host recipient before delivering a request. ChatGPT adds
  another recipient: OpenAI. Computer access is not cloud-processing consent.
- `agentAnswersOnLocalModel` currently treats any local binding as local-only.
  Adding ChatGPT under that assumption would mislabel cloud computation.
- `packages/model-subscriptions` currently performs Codex device login,
  credential refresh and calls on the server. This path must be retired,
  including old tokens and pending device grants, without breaking other keys.

## Technical design

### 1. One transport, explicit inference source

Reuse the executor's authenticated, bounded request/receipt transport. Refactor
its reusable boundaries before adding a new consumer. Do not introduce an HTTP
proxy, arbitrary endpoint relay, second queue, or second agent loop.

Add an explicit source discriminator carried through discovery, binding,
admission, dispatch, receipt, capabilities and presentation. ChatGPT is an
executor-routed **cloud** source, distinct from local weights and loopback
OpenAI-compatible servers. Its provider selection must not masquerade as
`local/ollama`; a dedicated `executor/chatgpt` provider pair routes through the
shared transport. Preserve existing provider identifiers for existing local
selections. Old hosts that cannot advertise the new source cannot receive it.

Discovery composes the existing local backend with the ChatGPT backend, using
collision-free model IDs. An unavailable ChatGPT source must not hide working
local models. An unavailable local service must not hide working ChatGPT models.
The backend must be enabled/disabled without requiring a full re-pairing.
For this release, the new source is advertised by the paired executor only,
including the executor helper distributed with Desktop. The separate direct
Desktop Ollama host remains local-only; its short startup deadline must not
become an OAuth wait and it must not gain a second ChatGPT implementation.

Keep model metadata conservative: only models and capabilities supported by the
live account and documented protocol are advertised. Do not invent context or
output limits or infer them from model names. Missing metadata needed for safe
admission makes that model unavailable with an actionable reason.
Keep provider capacity separate from an application's effective input budget.
For example, the documented `gpt-6.1-sol` capacity is 1,050,000 context tokens
and 128,000 output tokens; the current local-model schema's 1,000,000/100,000
ceilings cannot be applied as factual provider limits. Resolve the exact
discovered slug through verified capability metadata, extend the source-specific
contract, and admit the model only if the live account also lists it. This is
the reference model for the ordinary-call acceptance fixture, not a promise of
availability on every plan.

### 2. Local account lifecycle

The connection belongs to the local OS user and the exact paired Nessie
connection (server, owner, selected team and executor identity). No automatic
sharing between pairings, owners, teams or computers. All that owner's private
agents in the selected team may deliberately select it; connecting does not
silently switch every existing agent's model.

Use the documented SIWC flow: stable per-installation host identity, loopback
listener started before the system browser, PKCE S256, one-use state and nonce,
exact redirect URI, issued client ID, verified ID-token signature/issuer/
audience/expiry/subject/nonce, and explicit plan-usage scope validation. Reject
unexpected callback hosts, paths, methods, clients, accounts and duplicate
callbacks. Never put tokens or authorization URLs in telemetry or command logs.

Store credentials only in protected executor state outside any checkout, using
the existing owner-only atomic storage and native file protections. Credential
profiles and host IDs are not UOA identity or membership stores. UOA stays the
authority for Nessie identity; no duplicated Nessie email/profile records.
OS file protections isolate other OS users; they do not isolate programs running
as the same user. The product execution boundary below is required too.

Keep the provider-issued client/account mapping and stable host ID after sign-out.
Distinct workspace registrations remain distinct even if email or subject
matches. Reauthenticate with the saved issued client ID and fresh PKCE/state/
nonce; never overwrite the active profile until the replacement is validated.
Represent signed-in identity without plan-use authorization separately from a
usable inference connection; it advertises no models and spends no quota.

Use one cross-process synchronization boundary for login, refresh, disconnect
and account replacement; the daemon, CLI and native UI must not race a rotating
refresh token. Persist a credential generation with compare-and-swap. A late
refresh or callback cannot resurrect a disconnected profile. Do not replay an
ambiguous refresh request that may already have rotated its grant.

Keep account identity, model binding generation and consent revision distinct
from ordinary access-token refresh. A normal refresh does not invalidate agent
selections. Switching account, reconnecting after revoked authorization, or
removing consent invalidates prior bindings until the owner explicitly repairs
them. A stable host ID must survive restart and routine sign-in.

The local UI/CLI lifecycle exposes safe status, start, cancel and disconnect
operations. OAuth state/PKCE and tokens never pass through the hosted web app.
Concurrent starts return the existing attempt or a clear busy result. Timeouts,
cancel and app shutdown close the loopback listener and expire pending state.
Native bridges only operate on a validated, locally owned connection directory;
no arbitrary path or URL supplied by hosted content is trusted.

#### Windows service and interactive-user custody

Astra approved this implementation refinement on 2026-10-13. Windows pairing
state and the machine signing key belong to the SYSTEM service; ChatGPT tokens
and inference belong to an interactive-user companion. Neither the machine
private key nor provider tokens cross the service pipe. The companion uses the
existing inference socket, attempt queue and durable receipt protocol, and is
presented as another source on the same computer, not another pairing.

The control plane issues a short-lived, single-use challenge binding its API
origin, executor ID and current daemon epoch, explicit ChatGPT host role,
delegated public-key fingerprint, stable owner subject and exact profile
organisation/team scope. The service impersonates that exact pipe connection
and requires the recorded pairing-owner SID; missing custody evidence or an
administrator substitute is refused. It attests only the server-built challenge
with its machine key, and the companion proves possession of its user key.
The server independently verifies current pairing ownership and fresh UOA
membership, then consumes the challenge and installs the scoped delegation in
one transaction. Neither component signs arbitrary caller-supplied blobs.

Preserve the physical local-weights host and its resource. Add an explicit
role-scoped delegated-host association and authority constraint, with bounded
key generation, parent epoch, scope, expiry and revocation. Do not label the
companion as a direct Desktop host or fall back to machine authentication.
Claim admission uses its separate cloud-profile resource and funding; it never
borrows Ollama capacity or stop proof. Ordinary service restart reattests the
retained user key without repeating OAuth registration or login. Re-pairing,
revocation, expiry, key replacement and UOA access loss fence new and active
work. User-owned durable receipts retain original attempt/source/root/fence
provenance; an expired parent may authorize restricted reconciliation of an
already-owned attempt, never new inference or a replay of the provider POST.

Before the first OAuth token-returning exchange, a persistent service-wide
custody barrier must prove
incompatible SYSTEM host command, coding and custom stdio-MCP processes stopped
across all service pairings. Such processes can read an interactive user's
files despite user-only file protections. While protected profiles exist,
all unisolated arbitrary host execution is refused, including owner-private
terminal, coding and custom stdio-MCP work under an interactive user. A private
authority, non-elevated token or Job Object does not prevent same-user credential
reads. Only narrowly trusted internal control/inference operations and proven
credential-inaccessible isolated capabilities can remain available. One owner's
private authority cannot authorize unrestricted SYSTEM access to another
owner's protected files. The barrier survives service and companion crashes;
removal requires proof of user credential deletion and clearance of every
credential-bearing process, not companion disappearance or a local fetch abort.
This extends the existing product-granted execution boundary, not protection
against an independently compromised administrator.

The existing Connect ChatGPT action starts the companion under the current
user. An absent companion directs the person to open Nessie on that computer;
a signed-out Windows session makes the source unavailable and retains its
selection. Background use stays explicitly authorized and user-session bounded.
Before login, explain the concrete effect on terminal, coding and custom MCP
tools, including private agents' use of them. Never silently terminate sessions.

Disconnect first fences new requests, withdraws discovery and immediately aborts
or fences active provider calls. Retain unknown usage unless a trustworthy
terminal receipt arrives; a local abort does not prove remote generation stopped.
Then reconcile any in-flight refresh under the lifecycle lock and revoke the latest renewable
session through the discovery document's revocation endpoint. Bound transient
retries, then clear all local access, refresh and ID tokens regardless of remote
success. Retain only registration mapping and host identity. If revocation cannot
be confirmed, explain how to disconnect Nessie in ChatGPT settings. A late refresh
cannot restore local spend authority. Pairing/permission revocation also stops
requests and invalidates selections.

### 3. Protect personal credentials from product-granted host access

The guarantee covers inference and host access granted through Nessie. It cannot
protect against a compromised OS account or arbitrary programs the owner starts
independently. Do not describe owner-only files, a keychain, process lifecycle
groups or an auth-command denylist as same-user process isolation.

Use one OS-account-wide protection guard and admission lock shared by every
pairing, daemon, detached coding host and local auth operation. While personal
credentials are available, refuse every unisolated full-host terminal,
coding-agent and custom stdio-MCP execution, including correctly authorized
private-owner work. Authority governs inference spending; it cannot stand in for
credential confinement. Check cached MCP calls and session resume/steer under the
same barrier across every pairing. Profiles
for different quota custodians may not be concurrently active under this same
OS identity. Separate OS users/computers remain the way to host those concurrently.

Sign-in publishes durable protection and registers the credential-owning process
under that admission lock before the first token-returning OAuth exchange,
including an exchange whose response is not saved. Protection covers in-memory
tokens, refresh, callback and CAS-reader processes until positive process
clearance. It
refuses activation while any unisolated arbitrary host session exists, any participating
runtime is too old, or runtime/session ownership cannot be verified. Show the
actual sessions/computers requiring closure or an update; never silently kill
them. Track compatible runtime generations and active/detached sessions in the
shared guard; recheck at daemon startup, dispatch, reconnect and resume. A trusted
internal bridge exemption never permits arbitrary child execution. Unknown
authority fails closed. Local-console actions taken directly by the owner can
manage their account without being agent execution.

Always exclude the canonical credential subtree from product workspace reads,
writes, enumeration, exports and guest-copy inputs, using one shared path policy
that covers aliases/symlinks. Reject overlapping folder grants or exports with
an actionable explanation; a HOME-sized grant is not permission to copy tokens.
The isolated guest command runner may remain available when its workspace is
proven free of protected state and its mounts cannot expose host credentials,
readable credential-bearing process state or credential-bearing IPC.

Astra identified this correction on 2026-10-13 during implementation review:
the previous private-owner exception allowed a supported same-user shell or MCP
program to read local tokens and return them through ordinary server-bound output.
The initial release uses refusal until actual credential-inaccessible isolation
is proven. Canary-secret journeys must establish refusal or isolation through
terminal, coding and custom MCP output paths before any token-returning exchange
or credential storage is reachable.

This guard controls admissions by cooperating Nessie runtimes; it is not a sandbox
for previously compromised host processes. Existing unmanaged/unverifiable host
execution prevents activation. Supporting simultaneous untrusted full-host
programs would require a separate OS identity or VM and is outside this release.

### 4. Private-agent and request authority

Enforce one shared predicate at model listing/selection and again at every
provider dispatch. For custom agents require `visibility=private`, exact owner,
exact selected team, live membership/entitlement, and owner/custodian equality.
For shared built-in rows, allow only the existing person's private model-choice
overlay in their sole-reader conversation; never mutate the global definition.
This includes the private Personal Assistant and Designer experience. Every
shared/global execution of those same definitions remains ineligible.

Pin source, owner, team, host, account generation, consent revision and model
identity at run admission. Recheck live authority before initial dispatch, each
subsequent model call, replay and continuation. Clone, transfer, publishing or
sharing must clear or invalidate the personal selection transactionally. A
private-to-team edit cannot preserve an active plan-funded run unnoticed.

Prove the initiating authority through structured run lineage. A direct run
must be the account owner's activity. A background run requires durable,
explicit owner authorization for the relevant automation, in addition to a
local opt-in to background plan use. A blanket checkbox does not authorize
another user's requests. Missing/contradictory lineage fails closed, including
delegation, handoff, reminder and continuation paths. Private agents reached
from shared team work must not inherit the plan just because they are private.

Retain the complete existing source-provenance checks. Separately enforce
cloud-processing/region/data-egress policy for the actual OpenAI recipient,
using the same policy used for approved cloud inference. Do not let the local
transport label bypass a cloud restriction. Switching from a local model to
ChatGPT must explain that prompts leave the computer for OpenAI.
Preserve internal source receipts through provider-input finalization,
compaction and generated utility prompts. Those receipts authorize disclosure
but are never appended to the provider prompt. Broad generated-input coverage
does not erase inherited source restrictions.

### 5. Inference and accounting

List models and call the documented public Responses endpoint from the
executor, using the local access token. Use `store:false`, streaming and the
supported input/tool shapes; do not transplant the old Codex backend URL or
unsupported request fields. SIWC model discovery uses `models[]` with visible
slugs, rather than the local OpenAI endpoint's `data[]`. Namespaced tools need
their own documented mapping. In particular, `max_output_tokens` is unsupported
by this SIWC route. Refactor the existing Responses mapping into a proper shared
exported boundary if reused, preserving Grok's contract.

Separate three things in admission: a required output cap, the provider's
documented natural maximum, and client time/byte guards. An ordinary call with
no required output cap uses the existing `reserveRootInference` unbounded-token
reservation (`unboundedTokens: true`) and omits the unsupported wire field.
Existing cumulative policy and Stop/Pause/turn/run controls still apply. A hard
output cap is admissible only if an applicable documented provider maximum
already satisfies it; otherwise refuse before dispatch, or omit an explicitly
optional auxiliary operation. Never claim client cancellation enforces a token
cap or proves the provider has stopped. Test a normal main-agent call with the
reference model above and an explicit lower hard cap that must be refused.

Give ChatGPT a cloud-source concurrency resource per profile, separate from the
physical Ollama resource, while retaining the common transport. Do not use the
Ollama non-expiring slot or `confirm-ollama-stopped` recovery for cloud calls.
On an uncertain cloud outcome, keep that invocation's reservation/receipt as
unknown; unrelated eligible roots may use the profile once local transport
cleanup releases its concurrency slot. Releasing a slot never settles liability
or authorizes replay of the accepted invocation.

Handle chunked SSE, bounded buffers, tool-call identity/argument assembly,
reasoning, usage, cancellation, provider errors and terminal completion. An EOF
without a valid terminal response is not success. An accepted request with an
unknown outcome must not be sent again automatically; recover through the
existing durable invocation/receipt mechanism. Do not silently truncate tools,
drop unsupported inputs, or switch provider/account/model after a failure.
Only a trustworthy terminal receipt settles actual usage. In particular, do not
reuse the current user-interruption branch that confirms approximate reserved
usage. Keep the unknown liability on the affected root if no receipt can be
recovered. Since 8 December 2026 unknown usage is metering only and never blocks
continuation ([run budgets](../standards/tech-and-run-budgets.md)); do not clear
the liability, create a replacement root automatically or promise a provider
receipt that may never come.

Use an explicit personal-plan billing/source value and carry it on every
invocation and terminal ledger path. Token telemetry is usage information,
never Nessie inference revenue. Organisation credit charging/degradation does
not apply, while technical run limits and security checks still do. Utility
calls and task workers must retain the same authorized source and owner;
otherwise fail, never fall back to paid or shared inference. Preserve existing
local-model and other subscription accounting semantics.

Keep computation locality separate from funding eligibility. Audit conversation
titles, engagement decisions, review, compaction, memory extraction and
capability-worker calls explicitly: any permitted model call inherits the pinned
personal source, owner, disclosure basis and accounting. Optional auxiliaries
that cannot meet that contract are omitted deterministically; essential work
fails with an actionable reason. Merely changing `agentAnswersOnLocalModel` to
false must not re-enable deployment-paid title generation or other hidden spend.

Quota failures offer **Manage usage**. Expired/revoked authorization offers
**Sign in again**. Offline computer offers the existing computer recovery
doorway. None silently falls back to organisation credits.

### 6. Retire the server-side Codex path safely

Reject new Codex device starts, exchanges, confirmations, refreshes, model
discoveries and inference server-side. Keep enough legacy metadata to show a
repairable existing account row, rather than crashing serialization or silently
removing a selected agent's funding choice.

This requires a non-rolling credential-authority cutover. A new-code epoch check
alone cannot constrain an older process holding tokens: today's refresh writes
the vault before its database compare-and-swap, and pending confirmation can race
retirement. Use the existing incompatible-migration deployment seam:

1. Register the immutable retirement migration in
   `api/prisma/deploy-incompatible-migrations.json`, with credential authority as
   the incompatibility reason. Serialize deployment and quiesce admission.
   Before any retirement mutation, durably persist and enforce a compatibility
   floor outside release files for automatic, manual and rollback promotion.
   From this point, only verified builds with server Codex disabled may start.
2. Disable automatic restart of the old generation, drain and stop every
   credential-capable API, embedded/dedicated worker and device/refresh poller.
   Extend `redeploy.sh`'s stop-proof to the actual runtime inventory, including
   legacy replicas and separately launched supported workers. Unproven stop
   prevents migration and restart; do not assume a new binary's check protects
   credentials held by an old binary.
3. With old holders stopped, migrate active and pending grants/epochs to retired,
   tombstone every reachable legacy vault pointer for durable deletion and mark
   affected selections as requiring a computer connection. Never transfer tokens
   to the executor. Preserve repairable selection metadata and run history.
4. Run the replacement binary's idempotent cleanup/reconciliation before opening
   admission. Verify no active or pending server-Codex authority remains; retry
   durable cleanup failures without reviving grants. Already-admitted runs and
   continuations fail closed with a recorded reason, never Ledger fallback.
5. Verify the already-enforced compatibility floor before reopening admission.
   Allow only compatible builds that categorically reject server Codex. Roll forward
   on failure or use a verified compatibility build; application rollback must
   not restore legacy credential state from a backup.

Document and enforce the same stop/migrate/reconcile/start sequence for self-host
Compose. Mixed generations are unsupported and must be rejected. Hosted local
ChatGPT remains disabled even after retirement succeeds. Update deployment and
recovery documentation with this explicit exception to ordinary blue-green
rollout and backup rollback advice. Test paused old refresh and confirmation
crossing cutover, incomplete stop proof, cleanup failure and rollback rejection.

## User experience

Apply `skills/ui-design/SKILL.md` and the navigation/design-system standards.
The experience has one owner and contextual entry points:

| Surface | What the person does |
| --- | --- |
| Local Nessie Computer console, selected team's **AI** tab | Connect/disconnect ChatGPT, see account and status, opt in to authorized background use, manage provider usage |
| Existing **Connected accounts / AI plans**, reused on computer details | See each named ChatGPT connection and its computer; choose a model from that account’s reported catalogue. Hosted Nessie offers the same computer-owned personal sign-in doorway |
| Existing private agent model picker | Choose a ChatGPT connection for a private agent. A connection-level model choice controls which model it offers; without one, the existing per-agent choice remains |
| Private conversation composer/model display | See **Using ChatGPT plan**, reach usage, and repair an unavailable connection |

The connection’s model choice is an owner-only product setting in the selected
team. Saving updates the matching private bindings and the owner’s built-in
overlays, advances their revisions and fences older prepared selections. A
pinned task still using the connection blocks a model switch; its run snapshot
is never rewritten. Names and model metadata arrive in signed reports, while
provider credentials and requests stay on the computer.

The web application never performs the OAuth token exchange or proxies tokens.
Reuse an existing trusted app-opening doorway if available. Otherwise provide
clear local-console steps and a working install/computer link; do not promise
an unimplemented one-click deep link. Linux/headless users receive the supported
CLI instructions for running sign-in on the actual executor host, not a pasted
token field or instructions to expose a callback publicly.

First use: explain personal-only usage, OpenAI cloud processing, computer
availability and no Nessie inference fee once. The action is **Sign in with
ChatGPT**. Before opening OAuth, report incompatible host sessions or folder
grants and offer their existing management doorway. Explain the persistent
consequence plainly: while connected, unisolated terminal, coding and custom MCP
tools are unavailable, including for the account owner's private agents. Only
narrowly trusted operations or proven credential-inaccessible isolated tools can
remain available.
Do not surprise an existing team user with a silent tool failure after sign-in.

After local sign-in, show the account locally and **Choose a model in Nessie**,
opening the existing selected-team agent/settings route through the navigation
framework (or an explicit supported link). Show identity-only authorization as
**ChatGPT plan use is not enabled** with the appropriate reauthorization action.
No provider identity claims that aren't needed leave the machine. Selecting
ChatGPT is explicit; local-only agents are not converted silently. The privacy
confirmation is not repeated for every message or normal token refresh.

Background use starts off. Opting in names the selected account, computer and
team; each eligible automation separately records the owner's authorization.
The account row links to those authorized automations and a disable control.
Disabling background use fences active background calls and future dispatch,
preserves their recorded state and leaves interactive private use available.

Returning use: show status and **Manage usage**; offer reauthentication only
when needed. The computer remains necessary for requests, even when the person
uses Nessie from a phone; name the required computer on the phone's model/status
row and show **Manage usage** beside the selected ChatGPT model. Explain offline,
disconnected, approval unavailable,
missing model, limit reached and failed/cancelled sign-in where each occurs.

Shared/team agents do not offer the personal source. A previously private agent
being shared must choose valid replacement inference before saving, with a
plain explanation. Do not silently change its funding. Family UI is out of scope.

Admin copy uses all seven existing locales and shared components. Local console
changes reuse its shared macOS/Windows assets and trusted native command bridge;
do not fork a second account management screen per platform.

## Delivery ownership and sequence

1. Orchestrator writes this plan. Sol validates the existing runtime seams.
   Astra independently reviews the technical boundaries and first-use/returning
   UX, including adversarial authority and failure cases. Resolve blockers and
   obtain explicit approval of the exact revised plan before implementation.
2. Sol contracts/authority tranche: source and capability contracts, private/run
   lineage and host-access authority, shared OS-user protection guard, workspace
   exclusion, lifecycle admission races, focused tests and protocol docs. Define
   source/funding distinctions here before dependent consumers implement them.
3. Sol runtime tranche, from the integrated contracts: local auth/profile/refresh,
   Responses adapter and composed executor backend, separate cloud concurrency,
   CLI lifecycle, focused tests and runtime docs. Authentication stays unavailable
   until the guard's authority and compatibility checks pass.
4. Sol control-plane tranche: binding/dispatch disclosure, all main and auxiliary
   accounting, unknown-usage behavior, server-Codex retirement, concrete deployment
   cutover/rollback floor, migration and tests. It starts from the integrated
   prerequisite branches, not guessed schema.
5. Sol UX/native tranche: account/model-picker/composer entry points, shared
   local console, Windows/macOS trusted bridge, translations and browser/native
   verification. It starts after its CLI and source contracts are integrated.
6. Orchestrator integrates and reviews each tranche in its own branch, checks
   the complete brief and verification evidence, then opens one
   PR. Merge only after required checks are green and local rendered journeys
   pass. Push every scoped commit and safely remove only this run's worktrees
   and merged branches at delivery.

Prefer coherent sequential tranches where contracts are coupled. At most two
implementation agents run concurrently once their ownership is independent.
Every agent has a separate worktree and branch; no product edits in another
agent's tree. Reviewers do not merge or publish the application form.

Implementation started on 2026-10-13. Sol owns the contracts/authority foundation
on `codex/chatgpt-sol-runtime`, then the dependent runtime and user-facing work.
A second Sol owns the independent legacy retirement/deployment cutover on
`codex/chatgpt-sol-retirement`. The orchestrator reviews and integrates both into
`codex/executor-chatgpt-login`; retirement changes must land before account-route
work depends on them. The orchestrator reviews implementation and final evidence;
Astra is excluded from all further work under the user's latest instruction.
The user requested one subsequent scope assessment, which is complete. It
changes no activation or verification requirements and authorizes no further
Astra work; implementation and evidence review remain with the orchestrator.
The orchestrator owns the shared admin picker, private funding surfaces,
computer/account doorways, translations and their headless browser verification.
Portable verification uses an isolated Maxis checkout and dedicated databases;
native changes receive their platform-specific checks before final delivery.

The legacy retirement tranche is integrated. Sol now owns two coherent areas:
the runtime/account/native custody implementation on `codex/chatgpt-sol-runtime`,
and control-plane admission, provenance, billing and auxiliary-call isolation on
`codex/chatgpt-sol-controlplane`. The latter replaced the interrupted backend
worker after its pushed transport/coordinator checkpoints were integrated; its
uncommitted recovery draft is preserved outside the old read-only checkout and
subsumed by the new implementation. The old worker does not remain a writer.

The user's 2026-10-13 direction ends recurring Astra implementation reviews.
The orchestrator owns further code review and verification while implementation
continues. The user's subsequent instruction prohibits all further Astra use; the initial
plan approval and completed checkpoint reviews remain historical evidence.

Existing UOA identity debt was identified during implementation:
`User` still persists email, display name and avatar mirrors, and
`uoa-profile-mirror.ts` produces them. Those copies are not approved authority
for this feature. New login and delegation authorization must use the stable
UOA subject/reference and fresh API-backed membership/entitlement, with a
bounded revocation-aware cache and no mirror fallback. The proper removal and
data migration remains required under the
[UOA SSO gap analysis](2026-08-14-uoa-sso-gap-analysis.md), rather than adding
another compatibility copy to the executor path.

Checkpoint verification: Astra statically approved the repaired foundation and
retirement at `ec59bb3a3c9217f5c64fe70fa008fdb364f646b1`. Linux deployment
cutover tests passed six of six on Fedora at `3c80625bc` with real `flock`
coverage. Initial Windows foundation coverage exposed a missing-command test
that incorrectly assumed no process was spawned; the SDK starts a Windows
shell wrapper, so its retained guard was correct. Repair `a9c538ade` preserves
that fail-closed behavior. These checkpoints do not establish authentication
activation, live provider, native bridge or full feature completion.

At `e51cdbf00152cb8d64215ef2ed85f1068df46e8b`, the Maxis focused gate passed
80 of 82 tasks. Executor backend (40), executor authority/process guard (26),
executor OAuth (5), schema authority (5), API principal (4), worker continuation
redaction (8) and runtime Responses mapping (16) cases all passed without skips.
The only task failures were executor build/lint: an unused coordinator type and
an ambient OAuth fetch seam. Both repairs are integrated for a subsequent gate.
These deterministic fixtures establish their scoped contracts, not live account
access or native custody. In particular, simulated Windows security helpers do
not establish DACL, signed helper, interactive-user or service-barrier behavior.

Astra statically approved the immutable control-plane/resource contracts and,
at `ac613320d668cc62816bda97dc0dabda33496ae4`, the repaired private selection,
Save/cloud policy and delegated-key authentication checkpoints. That review
does not approve activation: trusted native inventory/barriers, credential
lifecycle, signed admission/dispatch, original-reservation late settlement,
auxiliary-call isolation and zero-fee attribution remain required. Native writer
review found a closed-union compile defect and abandoned metadata recovery gap;
both repairs are integrated. Actual Windows native tests at `628d8f187` passed
21 unit and five Job Object integration cases locally on Minis using its existing
MSVC toolchain; Maxis has no MSVC linker. These tests cover native file protection,
kernel-lock recovery and contained process lifetime, not signed installed-service
activation. At that source checkpoint, production composition and hosted ChatGPT
usage remained disabled; the 10 November personal-agent correction supersedes
the deployment-mode restriction.

Astra approved guard version 2 and the one-shot callback at `572749d50` as inactive
primitives. The eventual listener/profile consumer must run inside a registered
credential process; independent installed/live inventory and the native launch
barrier still gate activation. Receipt review found two recovery defects: personal
provider dispatch did not await durable acceptance, and never-accepted queued work
became unreconcilable unknown usage. Repair `171cdb509`, integrated at `0f1a894f6`,
orders acceptance before submission and transactionally fences never-accepted
work before releasing its original reservation. Static re-review and central
checks remain pending. Mixed-history and first-message optional consumers remain
under review; current model choice alone is not disclosure provenance.

## Acceptance and verification

| Area | Required evidence |
| --- | --- |
| OAuth | Callback forgery/replay, mismatched client/account/nonce, absent plan scope, provider denial, cancel/timeout, successful local callback |
| Credential lifecycle | Two-process refresh race, logout during refresh/login, refresh ambiguity, profile switch, restart, owner-only files, no secrets in API/browser/log output |
| Host boundary | All unisolated arbitrary terminal/coding/custom MCP execution, including owner-private and another pairing, refuses while protected; all existing unisolated leases block the first token-returning exchange; canary-secret terminal/coding/MCP output journeys prove refusal or isolation; concurrent sign-in/session admission cannot both succeed; memory/refresh/CAS-reader processes retain custody until positive clearance; HOME grants, symlinks and guest exports exclude credentials; unknown/old runtime refuses activation |
| Authority | Own private custom agent and private built-in succeed; owned team agent, other owner/team, shared invocation, admin override, clone/share/transfer, forged automation lineage and revoked background consent fail before provider request |
| Disclosure | Complete source coverage and actual OpenAI cloud/region policy; no local-only claim or cloud-policy bypass |
| Transport | Local and ChatGPT models coexist; selected source pinned; tools/stream/error/EOF/cancel/duplicate delivery and restart receipts; no automatic retry of unknown accepted requests |
| Limits and recovery | Reference model ordinary uncapped main call succeeds under unbounded reservation; unsupported lower hard cap refuses before dispatch; valid receipt settles actual usage; interrupted unknown root stays blocked while Ollama capacity is unaffected |
| Billing | All main/utility/delegated/failed/continued calls retain personal source and zero Nessie inference charge; organisation billing never receives fallback spend |
| Migration | Non-rolling stop-proof catches paused old refresh/confirmation and surviving pollers; active/pending grants retire, cleanup survives failure, incompatible rollback fails; repairable selection remains; other providers work; upgrade-path fixture passes |
| Reachability | Fresh install to guard/preflight to local sign-in to selected-team model selection to private conversation; returning reconnect, quota, phone/offline, revoke, background authorization/revocation, shared-agent rejection, unknown-usage recovery; keyboard and 390/1280 px screenshots |
| Platforms | Focused executor/TypeScript gates; Windows native build/tests on Maxis; macOS bridge SwiftLint/build/tests on dictator; Linux CLI lifecycle on suitable Linux host |

Read the full testing and build standards before implementation tests/migrations.
Run package tests through Turbo with dedicated migrated `DATABASE_URL`, bounded
concurrency, and required hosted test encryption fixtures. Run the changed
worker build before local API verification. No browser tests enter CI; use the
existing relevant headless harnesses and extend them for the new journeys.
Use dev hot reload, not a production admin build for browser iteration.

Check Maxis host plus Fedora guest activity before heavy work, coordinate via
ChatterBox if available, and do not contend with other worktrees' ports or DBs.
No real personal quota is spent by deterministic tests. A live OAuth/inference
smoke requires the user to sign in locally and authorize the test; report it
separately if pending. Do not claim provider approval, live validation or native
verification that did not occur.

Update the personal subscriptions/local inference/executor controls standards,
protocol contract and focused testing guide in the implementation PR. Keep the
brief and this plan in step with any scope decisions. Preserve the application
form until the user submits it or asks for submission.
