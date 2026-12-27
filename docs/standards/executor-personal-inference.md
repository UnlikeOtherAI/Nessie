# Executor personal inference authority

**Scope:** Foundation for ChatGPT personal-plan inference (`executor/chatgpt`), private authority, `~/.nessie/personal-inference` guard, protected paths, reservations/receipts, background consent, and original UOA proof admission (sign-in/cred storage gated on prerequisites). Refs: [auth](../executor-protocol/personal-inference-auth.md), [backend](../testing/executor-chatgpt-backend.md), [platform](../testing/executor-chatgpt-platform-implementation.md).
**Gate:** `test:personal-inference` (`@nessie/team-admin`, `@nessie/api`, `@nessie/worker`, isolated migrated DB); [executor-personal-inference tests](../testing/executor-personal-inference.md).

## Source and capability contract

- `ExecutorInferenceSource` separates computation from transport (absent = legacy local-weights only). ChatGPT declares `kind: chatgpt`, `processing: openai_cloud`, `billingSource: personal_plan`, opaque local profile id, account generation (unchanged by OAuth refresh), and consent revision. Provider = `executor/chatgpt` (never `local/ollama`).
- Projection rides discovered models, capability snapshots, signed attempt requests, and receipts (existing host refuses ChatGPT until source-aware backend is integrated). Missing ChatGPT context or output capacity rejects model (no widening of local-weight bounds; SIWC wire does not claim `max_output_tokens`).
- Explicit effort is a constraint even when thinking display is off: verified ChatGPT supports `low`, `medium`, `high`, `xhigh`, `max`. Explicit `none` is refused pre-credential/POST (picker shows localized repair message and blocks save; never silently stripped).

## Private authority

- `personalInferenceAuthorityDecision`: validates live facts supplied by trusted caller (server origin, issuer, stable UOA subject ref, org/team/owner, private agent or sole-reader built-in overlay, original run root, initiating person; background origin adds durable automation auth + exact local background consent revision). Team in computer principal is always local `Team.id` (`pairingTeamId` resolved if UOA id). Owned team agent is insufficient.
- Signed payload carries `personalAuthority` beside `args`/`owner` (bound to daemon's actual locally paired API origin; malformed/foreign rejected; reserved `nessie/personal-authority` passes to local code only). Detached metadata keeps original proof; launch/resume rechecks protection fence; fresh dispatch revalidates live authority.

## One OS-account admission guard

- `PersonalInferenceGuard` (`~/.nessie/personal-inference`, `admission.lock`): packaged daemons register; `activate`'s callback writes credentials only under held lock after independent runtime-inventory verification + session checks (fence durable pre-callback; failed write retains fence). OS custodian matches server, issuer, stable subject, owner ref; each profile keeps its own org/team/background consent (no cross-team spillover).
- Guard v2 records activating PID/kernel generation before callback reads creds. Restarted credential runtimes register pre-read. `deactivate(profileId, clearCredentials)` clears creds before removing fence (failed delete retains). Removing last profile requires positive absence/PID reuse of every recorded credential runtime (final controller never parses cred bytes; missing guard beside profiles dir fails closed).
- Claims publish via atomic hard link (PID/kernel-start/unique-token; recovery proves death/PID reuse — never wall-clock age; live/unreadable never stolen). Unpackaged dev/test runtimes stay inactive and are rejected by activation verification.
- **Shared OS account:** terminals, coding agents, and custom stdio MCP programs do *not* register and are not refused by protected profiles (they run as OS owner and can read token files like Codex/Claude Code sign-ins; Windows service keeps plan sign-ins under service account).
- Native inventory counts Nessie Computer's own runtimes only (other-version Nessie runtimes still refuse sign-in). Linux `/proc` treats `ENOENT`/`ESRCH` as exited (other errors invalidate table).

## Protected files and exports

`personal-inference-paths.ts` is the sole exclusion policy (resolves real parents, aliases, missing tails). Workspace grants cannot overlap protected subtree in either direction (old HOME-sized grants refused). Sandbox snapshots, guest copies, and DeepTest source snapshots reuse this admission; no creds in COW copies or file results.

## Prerequisites before authentication

- No production default for `verifyRuntimeInventory` (must independently verify unmanaged daemons + detached hosts; never substitute registry or constant true).
- Windows SYSTEM/service connections must prove interactive-user context + account for privileged service participants against same guard scope (unknown blocks activation; service-pipe OAuth token transport forbidden).
- Standalone ChatGPT backend uses documented SIWC catalogue + Responses endpoints via mandatory scoped auth consumer (local/cloud discovery independent; production remains local-only until wired).
- Packaged Linux/macOS/Windows controllers require kernel process generation, native creator, current guard version, complete compatible inventory (Windows adds service-owned stable machine epoch; macOS requires Developer ID provenance; user-state refs cannot replace service authority).

### Original personal inference reservations

- Trusted dispatcher projects physical run ID onto inherited private authority (keeps source/owner/root/binding/capacities pinned); commits deterministic root reservation + immutable delegation snapshot with sealed attempt pre-delivery. Main ChatGPT calls omit unsupported output limit (smaller required ceiling refuses pre-POST).
- **Receipts & termination:** two distinct monotonic timestamps on original attempt — transport release and confirmed provider termination. False receipt releases cloud transport slot keeping usage unknown; later true receipt marks provider proof on original attempt only (never releases newer call or invents tokens). Physical false receipts keep uncertain slots. Poll/admission projections carry exact cloud source generation/consent (weights-only poll cannot claim cloud work).
- **Verified nonacceptance:** distinct from local `acceptedAt` (pre-POST). Closed evidence only for typed pre-POST refusal or structured HTTP 400/401/403/429 (signed error receipt w/ no output/usage marks original reservation unused). Invalid envelopes, 5xx/timeouts, incomplete streams, cancellation stay unknown.
- **Accept ACK gate:** provider POST requires durable server accept ACK first (delayed/failed/fenced/lost ACK = no POST; may emit pre-dispatch nonacceptance). Recovery locks original root/physical run/attempt to serialize with acceptance: accepted keeps unknown liability; never-accepted irreversibly closes lease + dispatch authority before releasing unused reservation + exact cloud transport slot.
- **Epoch fencing:** physical-weights can consume completed receipt post-reconnect; ChatGPT keeps exact admitted host epoch even on completed-receipt path. Result provider type includes `executor/chatgpt` (does not register deployment connector or route to paid).
- **`personalInputAuthority`:** content-free projection from sealed input + consumed-source sink (request digest + per-component digest/adapter/source refs, never prompt/profile/creds).
- Poll + acceptance revalidate it plus current generation/consent, private binding/owner grant, model/capacities, original root, claim fence, and live selected-team settings/entitlements/cloud policy pre-decryption and pre-ACK. Live msg/doc/skill/Goal refs + owner-only private authors rechecked for OpenAI recipient.
- **Custody & recovery:** personal result receipts stay in encrypted protected storage until exact ACK (physical cache expiry/8-row limit don't discard). `PersonalReceiptTransport` + `reconcileReceipts()` submit original receipts while stopped/paused (no replay/claim). Read-only `/api/local-inference/daemon/receipts/status` authenticates original recovery receipt via historical result authority and returns `{acknowledged:true,resultDigest:string|null}` only.

## Deployment omission boundaries

- **Titles:** send txn captures source omission (stable sender ref, locks custom agent/private built-in grant against Save; missing sender/grant defers; legacy null omits). Monotonic — later model change cannot clear.
- **Judgement:** 1:1 checks captured source + private model pre-window (structural reply/card routing continues).
- **Memory & portraits:** extraction omitted for personal runs; consolidation/extraction check thread for captured personal source before reading transcript/deployment clients (passes original run ID separately from synthetic accounting origin). Admitted personal built-in contexts expose no deployment model/memory-capture clients. Requested save/search & portrait refuse pre-client; unsupported mandatory reviewers keep human gate.
- **Embeddings:** recall + message embeddings omit personal runs (monotonically stamped under Save lock; auto memory capture reads txn's stamped decision; sweep/backfill check admission pre-text; public non-DM channels eligible).

## Surfaces, private creation & generation guards

- Public host reads expose closed role (`local_weights` | `chatgpt`), computer label, nullable profile/team refs (ChatGPT scoped to selected team; local weights own-host list). Global PA/Designer availability resolves caller's sole-reader grant in selected-team DM.
- **Private custom creation:** `POST /api/v1/agents` with `visibility: private` + `executorModelSelection: {hostId, modelName, manifestDigest}` (no provider/model/non-null subscription fields; prepares + activates atomically with agent + home; omits avatar/style/paid catalogue). `GET /api/v1/agents/models?scope=private_create` reads own selected-team observations + cached valid subscription metadata (no Ledger/billing needed; exclusive of existing-agent scope; never auto-selects connected plan).
- UI: Connected accounts → AI inference provider; Computer → AI models (disconnect withdraws agent access only; tells owner to sign out locally). Private PA/Designer drawer shows owner's funding only (shared channel uses shared definition). Usage links point to ChatGPT settings (no quota estimate). Missing model warns with source label (never raw profile namespace).
- **Generation guard:** computer/catalogue/availability/funding reads bind to admitted team content generation; retirement cancels reads + clears state synchronously; late responses verify initiating generation before cache write.

## Unattended background consent & automation grants

- Local unattended consent rides observed model as `personalBackgroundConsentRevision` (independent of account generation and cloud disclosure consent; absent/null denies background). Re-enabling increments revision requiring fresh automation grant (foreground unaffected). Credential actor checks revision pre-lease and observes active-lease withdrawal.
- Per-automation grant: `GET|POST /api/v1/workflows/triggers/:triggerId/personal-inference-authorization` (`POST` `{authorize, expectedRevision}`), binding trigger digest, owner/team/principal, source/model/binding, and local consent (revoke bumps revision + drops grant). Default-deny; creator/admin/model calls never grant.
- UI switch waits (5 s poll) if local consent missing ("Waiting for you to allow it on {computer}"), then grants automatically.
- Acceptance retains trigger row lock in root/run/source txn (prevents revocation race). Grant publication finishes *before* reconciling original attempts (never holds run locks under agent/trigger locks); revoked/replaced/edited grants stop addressed background attempts via team-admin domain facade (API never imports worker internals) + transport wake + periodic replica reconciliation.

### Original human proof at admission

- Personal source validates 3 distinct original authorizations: paired executor/delegated host, binding editor, and run authorizer (later login or host owner cannot replace any). Binding selection stores complete original UOA identity ref once (legacy missing ref requires re-selection); run admission uses immutable original from central run enqueue.
- Prepare opaque process-local receipts pre-txn; consume under locks (no network calls). Lock order: **executor source → agent policy → root → resource**.
- Missing deps/revoked proof/outages hold new work (`unavailable` preserves queued run/attempt for retry without revoking, decrypting, or closing reservation). Host custody uses stable local user ID (no mirrored `OrganizationMember` needed for UOA-bound installs; live UOA auth required). Unbound local keeps canonical local authority.
