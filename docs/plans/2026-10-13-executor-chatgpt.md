# Personal ChatGPT inference through the executor

Status: proposed; awaiting Astra's technical and user-experience review.
Implementation must not start until review findings are resolved and Astra
explicitly approves the revised plan. Approval is a design review, not OpenAI
partner approval or a substitute for implementation verification.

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

Initial availability is local and self-hosted deployments using OpenAI's
supported local Sign in with ChatGPT (SIWC) contract. The paid/hosted product
remains unavailable for this route until OpenAI grants the appropriate
integration and its supplied contract is implemented. The interest application
is prepared separately and remains unsubmitted; it is not approval. No hidden
override should turn the hosted product into an unapproved local client.

## Evidence and constraints

Official references checked on 2026-10-13:

- [SIWC local overview](https://developers.openai.com/siwc/token-sharing-open-source)
- [Registration and sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in)
- [Accounts and sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions)
- [Models and inference](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)
- [Preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations)
- [UI guidance](https://developers.openai.com/siwc/ui-ux-guidelines)
- [SIWC terms](https://openai.com/policies/sign-in-with-chatgpt-terms/)

The commercial pricing question remains with OpenAI: the public no-charge
clause is broader than merely adding no markup, while the UX guidance discusses
separate app charges. Do not invent a paid-gate exemption or change product
pricing on the user's behalf. The initial self-hosted path adds no paid upgrade
gate; hosted activation requires resolution of that commercial question.

The executor authenticates as **Nessie**, using its own supported registration.
It does not impersonate OpenClaw, import Codex CLI credentials, share another
application's OAuth registration, or attempt to bypass provider limits.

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

Disconnect first fences local credentials and active calls, clears local token
material, withdraws discovery and revokes the grant where supported. Report a
remote-revocation failure without retaining usable local credentials. Stop
requests when credentials, pairing or the local user's permission is revoked.

### 3. Private-agent and request authority

Enforce one shared predicate at model listing/selection and again at every
provider dispatch. For custom agents require `visibility=private`, exact owner,
exact selected team, live membership/entitlement, and owner/custodian equality.
For shared built-in rows, allow only the existing person's private model-choice
overlay in their sole-reader conversation; never mutate the global definition.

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

### 4. Inference and accounting

List models and call the documented public Responses endpoint from the
executor, using the local access token. Use `store:false`, streaming and the
supported input/tool shapes; do not transplant the old Codex backend URL or
unsupported request fields. SIWC model discovery uses `models[]` with visible
slugs, rather than the local OpenAI endpoint's `data[]`. Namespaced tools need
their own documented mapping. In particular, `max_output_tokens` is not
supported by this SIWC route: enforce bounded operational calls locally and
retain conservative unknown usage on interrupted requests; never serialize an
unsupported cap merely because another backend accepts it. Refactor the
existing Responses mapping into a
proper shared exported boundary if reused, preserving Grok's contract.

Handle chunked SSE, bounded buffers, tool-call identity/argument assembly,
reasoning, usage, cancellation, provider errors and terminal completion. An EOF
without a valid terminal response is not success. An accepted request with an
unknown outcome must not be sent again automatically; recover through the
existing durable invocation/receipt mechanism. Do not silently truncate tools,
drop unsupported inputs, or switch provider/account/model after a failure.

Use an explicit personal-plan billing/source value and carry it on every
invocation and terminal ledger path. Token telemetry is usage information,
never Nessie inference revenue. Organisation credit charging/degradation does
not apply, while technical run limits and security checks still do. Utility
calls and task workers must retain the same authorized source and owner;
otherwise fail, never fall back to paid or shared inference. Preserve existing
local-model and other subscription accounting semantics.

Quota failures offer **Manage usage**. Expired/revoked authorization offers
**Sign in again**. Offline computer offers the existing computer recovery
doorway. None silently falls back to organisation credits.

### 5. Retire the server-side Codex path safely

Reject new Codex device starts, exchanges, confirmations, refreshes, model
discoveries and inference server-side. Keep enough legacy metadata to show a
repairable existing account row, rather than crashing serialization or silently
removing a selected agent's funding choice.

A new immutable data migration fences existing Codex credential epochs and
grants, tombstones active and pending vault pointers using the existing durable
cleanup mechanism, and marks affected selections as requiring connection on a
computer. Never download or transfer old tokens to a machine. Already-admitted
runs/continuations fail closed and do not change to Ledger billing. Resolve
multi-replica/rolling-upgrade behavior before release; older workers must not
continue to refresh or resurrect a fenced credential.

## User experience

Apply `skills/ui-design/SKILL.md` and the navigation/design-system standards.
The experience has one owner and contextual entry points:

| Surface | What the person does |
| --- | --- |
| Local Nessie Computer console, selected team's **AI accounts** section | Connect/disconnect ChatGPT, see account and status, opt in to authorized background use, manage provider usage |
| Existing **Connected accounts / Your AI plans** | See ChatGPT availability and the computer it uses; reach the existing owned-computer setup/detail doorway |
| Existing private agent model picker | Choose a discovered ChatGPT model on their computer and save the existing agent settings |
| Private conversation composer/model display | See **Using ChatGPT plan**, reach usage, and repair an unavailable connection |

The web application never performs the OAuth token exchange or proxies tokens.
Reuse an existing trusted app-opening doorway if available. Otherwise provide
clear local-console steps and a working install/computer link; do not promise
an unimplemented one-click deep link. Linux/headless users receive the supported
CLI instructions for running sign-in on the actual executor host, not a pasted
token field or instructions to expose a callback publicly.

First use: explain personal-only usage, OpenAI cloud processing, computer
availability and no Nessie inference fee. The action is **Continue with ChatGPT**.
After local sign-in, show the connected account locally and a clear success
state. No provider identity claims that aren't needed leave the machine.
Selecting ChatGPT is explicit; local-only agents are not converted silently.

Returning use: show status and **Manage usage**; offer reauthentication only
when needed. The computer remains necessary for requests, even when the person
uses Nessie from a phone. Explain offline, disconnected, approval unavailable,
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
2. Sol runtime tranche: local auth/profile/refresh, Responses adapter and
   composed executor backend, CLI lifecycle, focused tests and runtime docs.
3. Sol control-plane tranche: source contracts, private/run-lineage admission,
   disclosure, ledger accounting, old Codex retirement, migration and tests.
   It starts from an integrated contract checkpoint, not a guessed schema.
4. Sol UX/native tranche: account/model-picker/composer entry points, shared
   local console, Windows/macOS trusted bridge, translations and browser/native
   verification. It starts after its CLI and source contracts are integrated.
5. Orchestrator integrates and reviews each tranche in its own branch, checks
   the complete brief, obtains Astra review of final evidence, then opens one
   PR. Merge only after required checks are green and local rendered journeys
   pass. Push every scoped commit and safely remove only this run's worktrees
   and merged branches at delivery.

Prefer coherent sequential tranches where contracts are coupled. At most two
implementation agents run concurrently once their ownership is independent.
Every agent has a separate worktree and branch; no product edits in another
agent's tree. Reviewers do not merge or publish the application form.

## Acceptance and verification

| Area | Required evidence |
| --- | --- |
| OAuth | Callback forgery/replay, mismatched client/account/nonce, absent plan scope, provider denial, cancel/timeout, successful local callback |
| Credential lifecycle | Two-process refresh race, logout during refresh/login, refresh ambiguity, profile switch, restart, owner-only files, no secrets in API/browser/log output |
| Authority | Own private custom agent and private built-in succeed; owned team agent, other owner/team, shared invocation, admin override, clone/share/transfer, forged automation lineage and revoked background consent fail before provider request |
| Disclosure | Complete source coverage and actual OpenAI cloud/region policy; no local-only claim or cloud-policy bypass |
| Transport | Local and ChatGPT models coexist; selected source pinned; tools/stream/error/EOF/cancel/duplicate delivery and restart receipts; no automatic retry of unknown accepted requests |
| Billing | All main/utility/delegated/failed/continued calls retain personal source and zero Nessie inference charge; organisation billing never receives fallback spend |
| Migration | Existing active/pending Codex grants become unusable, durable token cleanup survives failure, old selected agents show repair; other providers remain functional; upgrade-path fixture passes |
| Reachability | Fresh install to local sign-in to model selection to private conversation; returning reconnect, quota, offline, revoke, background opt-in, shared-agent rejection; keyboard and 390/1280 px screenshots |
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
