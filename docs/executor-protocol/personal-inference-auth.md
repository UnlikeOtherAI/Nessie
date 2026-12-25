# Personal inference authentication and host delegation

**Scope:** Machine-only ChatGPT (`personal_plan`) OAuth, delegated host authority, native credential custody, immutable run admission, and original-attempt receipt settlement.
**Doorway:** Selected connection's AI accounts section in the local Computer console; shared model picker groups `personal_plan` under Your AI plans; usage link `https://chatgpt.com/settings/usage` (no params; [SIWC cookbook](https://developers.openai.com/cookbook/articles/sign-in-with-chatgpt)).
**Related:** [managed-runtime-custody.md](managed-runtime-custody.md) | [overview.md](overview.md)

## Invariants

- OpenAI account/client credentials and tokens never enter the DB; delegation tables store public authority references only.
- Hosted mode categorically refuses `personal-challenge` and `personal-delegation`.
- Delegated `chatgpt` hosts remain distinct from `local_weights` / Desktop hosts (never impersonate Desktop, never use service machine key, never share resource rows across `(profile, accountGeneration, consent)` tuples).
- `InferenceBillingSource.personal_plan` records zero Nessie fee with exact source tuple + custodian; org-cost queries include Ledger funding only.
- UOA-bound installs never fall back to local membership/profile mirrors; org/admin role never substitutes for exact team membership.
- Live-work auth and historical `personal_receipt` auth are strictly separated; receipt scope never authorizes claim, frames, admission, or provider POST replay.
- `never_accepted_closed` / `personal_not_accepted` permits disposal only (no settlement, slot clear, or retry).
- All OpenAI OAuth endpoints use shared IP-pinned egress (`safeFetch`/`pinnedFetch`); no ambient `fetch` or redirects.

## 1. UI, Picker & Projection Separation

- Model picker binds exact computer/model manifest on Save (incl. private built-in overlays: structurally identified PA and `agent-designer` only; other shared builtins excluded). Discloses OpenAI cloud processing and zero Nessie fee separately from local weights.
- `AgentEffort` preserves `xhigh`/`max` for `personal_plan` (live model still validates); `local_weights` keeps 1,000,000/100,000 token caps and `low`/`medium`/`high`.
- Private catalogues, funding, availability, and host lists key by admitted content generation (fencing account, API-origin, org, and team switches, incl. global PA/Designer IDs).
- Public host projection requires `{role, displayLabel, personalProfileId|null, personalTeamId|null}` (`chatgpt` has executor transport + both refs; `weights` has neither). Selected-team query excludes other teams' cloud hosts even for the same custodian.
- Owned agent availability may add caller/team-scoped `inference: {source, provider, model, hostId, executorId, computerLabel}` (no creds/email/display name/provider ID).
- Gates: admin `test:personal-inference`, `test:e2e:local-ollama-agents` (1280 & 390 px).

## 2. Challenge, Delegation & Lifetimes

| Field / Op | Contract |
| --- | --- |
| `personal-challenge` | One-use, short-lived, bound to API origin (shared public-origin resolver: `api.publicUrl` self-hosted, trust-scoped request fallback local only), current executor epoch, `chatgpt` role, opaque profile ID, companion key fingerprint (`sha256:<64 hex>`), owner + selected team principal. |
| `personal-delegation` | Rechecks principal + origin; requires machine attestation + companion Ed25519 proof; consumes challenge atomically. Unknown/expired/reused/mismatched fail. |
| Lifetimes (`api/src/services/executor-personal-lifetimes.ts`) | Server issues challenge **40 s** (computer accepts ≤**60 s** ahead), delegated context **14 min** (computer accepts ≤**15 min** ahead) to tolerate clock skew. |
| Reattestation | Exposes distinct `hostConnectionEpoch` + parent `connectionEpoch` (never assumes epoch 1); parent/key change mid-confirm fences response. Renews delegation epochs without altering original receipt pins. |
| Live delegated daemon auth | Resolves retained companion public key; verifies profile/team/owner/origin, parent epoch, lifetime, explicit server config context; revalidates fresh principal inside each write txn. Pins initial signed executor/delegation/pubkey/fingerprint/parent epoch across fresh read. |

## 3. Provider OAuth Boundary (OpenAI SIWC)

Specs: [sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in), [profiles & sessions](https://developers.openai.com/siwc/token-sharing-open-source/profiles-and-sessions).

- Registers `dynamic_agent_client`; exchanges only w/ issued client ID; preserves registration & external host ID for returning sign-in.
- One-shot listener on `127.0.0.1:<ephemeral>`: validates exact Host/path, PKCE, state, nonce, selected client; consumes ≤1 callback; cancels/expires fence late exchange.
- Identity via `jose` against OpenAI JWKS (sig, issuer, audience, expiry, nonce, subject). Verified identity lacking plan-use scopes stays identity-only.
- Bounded responses, redirects refused, OpenAI issuer only, stable error codes (no provider text/creds).
- Refresh (`credential.lock`): publishes no-token spent marker first → single grant request (no scope override) → CAS-publishes nonempty access + replacement refresh tokens. Malformed HTTP 200 or uncertain refresh never restores/retries predecessor; later explicit sign-in may CAS-delete spent marker before new code grant.
- Remote revocation is bounded best-effort, reported separately from local deletion; Linux browser open uses D-Bus desktop portal `OpenURI` (no spawned browser child; never prints URL/state/ID).

## 4. Control-Plane Pins, Admission & Claim Fencing

| Surface | Contract |
| --- | --- |
| Schema pins | `AgentLocalInferenceBinding.{inferenceSource, personalPrincipal}`, `LocalInferenceResource.inferenceSource`, `Run.personalInferenceSnapshot`. Attached resource is independently signed by resource key and matched to `(role, profile, accountGeneration, consent)`. |
| Listing / Prep / Save (`@nessie/team-admin`) | Shared fresh host-principal reader checks explicit team agent, exact private ownership (or PA/Designer builtin overlay), live custody, fresh source-bearing inventory matching currently attached resource, factual OpenAI policy/region, executor/model pair. Builtin Save updates only owner's private grant. Bypasses deployment catalogue discovery (never normalized to paid route). |
| Immutable run admission | Reads `personalInferenceSnapshot` before mutable routing; rechecks private/builtin grant, resource gen, principal, live membership, OpenAI policy. Interactive lineage proven by owner-authored msg in root's sole-reader private conversation (shared origins refused). Background requests refused pending durable per-automation owner auth producer. Continuations keep full snapshot + admitted root, derive physical `runId`. |
| Lock order & claim CAS | Locks: original root → physical run → shared agent writer/policy → resource/host → lifecycle attempt lock (no inversion with settlement). Initial publication requires `pending`, no executor token, no opposite source; personal claim requires exact snapshot SQL match, nonpersonal requires SQL `NULL`. |
| `personalInputAuthority` | Complete source receipts (incl. inherited context + exact Goal archives), ordered component digests, consumed-source receipt. Recipient gate checks fresh owner reach, private authors, live msg/doc/skill versions, Goal lineage pre-decryption; ordered wire component digests rechecked post-decryption. Missing/invalid proof denies lease. |
| Accepted poll & renewal | Accepted personal poll is never re-dispatched (even re-signed). Control renewal uses separate live admission purpose (fences on withdrawal). |

## 5. Original-Attempt Receipt & Disposal Authority

- Each attempt pins immutable `personalDelegationSnapshot` (delegation/executor/original parent epoch/key fingerprint) + `rootReservationRunId`/`rootReservationInvocationId` pre-dispatch.
- **Paths:** fixed HTTPS `/api/local-inference/daemon/receipts/result` and `/termination` (signed w/ original host + parent epochs, fresh seq/time).
- **`personal_receipt` purpose:** accepts result/termination for accepted attempt owned by retained companion key; requires no prompt bytes or live profile/parent permission; matches physical `runId` while keeping original principal/agent/origin/root/sole-reader pins. Default and claim/frame/control purposes refuse; consumer cannot override purpose. Exact result digest replay is harmless.
- **Termination retry:** uses retained admission ID + exact resource/fence/run pins (not mutable current attempt pointer); settlement checks current slot fence.
- **`never_accepted_closed`:** server irreversibly closed w/ `personal_not_accepted`, terminal time/state, original root reservation `unused` w/ zero counters. Accepts empty no-usage `not_sent` result or confirmed transport disposal only. Preserves encrypted result + versioned termination outboxes on cloud failure; unrelated roots may claim.
- **Recovery status read:** stopped actor repairs earlier socket ACKs that retired journal pre-proof via historically signed status read returning retained original result digest only; never settled as new outcome. Only after actual local journal/termination absence may custody persist digest and resubmit transport termination. Prepared work stays provider-unconfirmed.
- **Custom MCP:** validates signed private authority `runId` (matching bridge `owner` if present); strips authority before custom stdio MCP requests; only compiled trusted coding bridge receives it.

## 6. Native Credential Custody & Process Fencing

| Platform / Layer | Contract |
| --- | --- |
| `createPersonalStateMutation()` | `mutate(path, {operation: 'replace', bytes, expectedDigest\|null} \| {operation: 'delete', expectedDigest})`, `ensureDirectory(path)`, `barrier(directory)`. SHA-256 of complete prior bytes (`null` = absent). Failure/timeout ≠ non-mutation (retain fence, reconcile). No secret bytes in args/responses/logs. |
| Windows helper | Pinned release signature (no dev exemption). Resolves `GetUserProfileDirectoryW` from process token; refuses elevated, service, session-0; accepts only `<profile>/.nessie/personal-inference`. Checks reparse/hard links, owner-only DACLs, ancestor handles w/o delete sharing, `LockFileEx`, flush + same-dir `MoveFileExW` (`MOVEFILE_WRITE_THROUGH`), hard delete. Process-crash guarantee only (not physical power-loss/dir-fsync). Service callers must impersonate `paired-by.sid` (no admin substitute, no token/privkey over control pipe). |
| POSIX / Linux | Owner-only descendants; traversable existing ancestors (e.g. `~/.nessie` 0755) must be ordinary non-symlink user/root dirs not writable by others (never chmodded). Process-gen claim + file/dir sync. **Claim v2** stores kernel boot ID + PID/start jiffies (different boot clears stale claim even on PID/tick reuse; unreadable boot keeps fence; v1 kept conservatively). `native-writer-admission.lock` records child PID/start pre-stdin-gate; timeout/overflow/kill keeps fence until exact child generation positively gone. Barriers remove `.state-draft-*` orphans + sync dir (recovery handles 300+ drafts). |
| Guard v2 history | Thru Nessie Computer 1.0.40, guard v2 blocked unisolated terminal/coding/custom stdio while any personal profile was protected. Later versions block none (Ondrej, 2026-11-11; executor `SECURITY.md`). Protection + boot-born credential-process registration still publish pre-key/OAuth/token read; missing guard beside existing profiles refuses. |
| Linux console CLI | `personal-chatgpt --operation-stdin --state-dir <abs>` (`PersonalChatgptConsoleOperationSchema` / `PersonalChatgptConnectIntentSchema`: `status\|start\|cancel\|disconnect`; `acknowledgeHostRestriction` optional/no-op for ≤1.0.40 compat). Foreground; waits for managed child tree (retains ownership past 15 s startup ACK timeout; account-wide serialized start handoff). Public status JSON only (no URL/state/code/creds/profiles). Windows/macOS return typed unsupported-context reasons. |
| Linux socket addressing | Supervisor probe binds/connects via retained dirfd in verified `managed-runtimes` (bounds `sun_path` independent of home length); peer UID/PID, nonce, birth, loaded release, and inventory checks still required. |
| Outbox & `chatgpt.disconnect` | `profile-runtime.lock` spans full journal lifetime. 4 content-free origins reserve outcome space pre-journal/accept/POST. **Origin format 2:** durable `invocationPrepared` marker post-accept/pre-backend; unprepared reserved-without-result commits `preProviderClosed` (`not_sent` allowed); prepared keeps unknown usage/termination. Reconstructed empty errors encrypted pre-submit, retired only after exact signed ACK. Signed `chatgpt.disconnect` immediately revokes only that profile's delegated ChatGPT host & presence (preserving historical receipt auth); clears resource/user keys only after exact ACKs + all-slot/termination absence; public controller proves credential processes stopped before lifting final restriction. Nonsecret registration mappings retained. |

## 7. Pending Activation & Focused Verification

- **Still pending before production token writes:** full profile lifecycle, cross-process refresh/disconnect CAS, independent installed/live runtime verification, Windows interactive-user/service `paired-by.sid` attestation & macOS managed runtime custody, persistent service-wide barrier, full delegated transport/receipt-only E2E proof, live OAuth/quota smoke.
- **Commands (`DATABASE_URL` set):**
  - `turbo run test:chatgpt-auth --filter=@nessie/executor --filter=@nessie/api --concurrency=2`
  - `test:personal-inference` (schemas/admin)
  - `personal-inference-never-accepted-flow` (DB fixture; mock adapter, not installed native proof)
