# UOA session assurance custody

**Scope:** Encrypted UOA assurance custody, live admission, revocation push/pull, captured proofs across agents/voice/computers/workers/notifications, org SSO intents.
**Gate:** `pnpm uoa:revocations:ready`; `api/test/request-admission-round-trips.test.ts`.

## Custody and publication

- `UoaAssuranceCredential`: stores confidential UOA ref encrypted under independent keyring (purpose `uoa.assurance`; rotation covers refresh creds + custody). `UoaSessionIdentity` (JWTs, queues, personal auths) carries random local UUID only.
- Row binds assurance id, `sub`, client domain, org, team, epoch; `assurance_connection_id` only when signed (never inferred). Links source refresh family on commit.
- Code/debug/refresh exchange commits custody pre-admission (no membership/local session; failed admission leaves expiring ref, never allow). Issuance/rotation publish custody id in same tx as family/successor; prior rows keep immutable scope.
- `createUoaSubjectAssertion` + billing actors decrypt exact custody id at signing boundary; missing/expired/revoked/mismatched never borrow another proof. Confidential refs never enter `/me`, queue payloads, logs, or redirects.

## Live admission

- Refresh keeps UOA's new refresh expiry capped by original assurance expiry (not previous transport token). Signed config: `7d` unremembered / `30d` remembered (default on; new sessions only).
- `validateUoaAssurance` (`POST /org/assurance/validate`) → `allowed`|`denied`|`unavailable` (never reuses allow on failure). `recheckBy`: absolute deadline capped `30m` (`UOA_DECISION_MAX_AGE_MS`), never slides without fresh read. UOA min assurance version refuses legacy proofless assertions.
- `GET /org/me` includes `assurance` (`validate` fields + `org_id`, `team_id`). Exact org/team + active + unexpired (`assuranceReportedByOrgMe`) → 1 call instead of 2; unusable falls back to validate; refusal/outage decides without validate. (Source notes both `30m` `UOA_DECISION_MAX_AGE_MS` and `60s` cap.)
- Team switch gets verified target successor before signing service-access confirm (independent of custom SSO billing); lost confirm keeps pending intent so replay recovers same successor pre-publish.

## Delivery state

- `POST /api/auth/uoa/revocations` (machine-only): checks raw JSON bytes with `UOA_REVOCATION_KEYS` (JSON map, ≤3 overlapping keys, never OAuth secret), timestamp, exact `UOA_DOMAIN` audience, full scope. Enabled post-registration + readiness handshake.
- Push + pull share idempotent receipt `(consumer, event_id)` (conflict refuses). Worker `30s` sweep under cross-process lock commits page + opaque cursor atomically; expired cursor runs full live proof walk with high-water checkpoint captured **before** walk; outage keeps receipt/progress.
- Events trigger fresh validation of exact proof (delayed event cannot revoke newer valid proof). Refusal revokes custody + captured agent/voice creds atomically; family revoked only if current custody matches. Org/connection events never bump global `tv`. Expired ciphertext erased in batches of `100` (`FOR UPDATE SKIP LOCKED`), keeping queued work/durable records.
- `pnpm uoa:revocations:ready` (`UOA_REVOCATION_KEYS`, `UOA_REVOCATION_READY_KEY_ID`, one-use `UOA_REVOCATION_READY_CHALLENGE`, normal UOA env): submits domain-bound HMAC + v1 caps, never prints/sends secret, requires strict ack (no billing/SSO enablement). Readiness stays off until consumer inventory + live UOA pass.

## Agent credentials

- Issuance + every MCP call share one captured-proof owner: stable person ref + exact team matching custody + live UOA roles (local mirror never authorizes bound agent). Missing/corrupt/expired/revoked refuses all (incl. read-only); outage is retryable.
- Refreshless device grant expires ≤ original assurance (shown in prompt + token response). Refreshing connection uses `agent_grant` custody (until revoked or `90d` unused, rechecked every use, never session proof; feed/recheck walks session proofs only; [lasting connections](paired-agents.md#lasting-connections)). Redemption + cred commit atomically; transient UOA failure rolls back.

## Voice and retained delegation provenance

- Voice issuance/rotation share captured-proof admission (cannot outlive custody). Call retains original ID + epoch across team switches; new tool calls/rotation recheck source; outage retryable.
- Push regs, executor pairings, personal inference challenges/grants store originating proof separately from public principal (never reconstructed from later login).

### Computers hold their own grant

- `Executor.pairingUoaIdentity` = executor's own UOA agent connection grant, issued post code claim / enrollment confirm / Confirm (`attachExecutorOwnerGrant`). `executor-owner-grants` sweep renews daily (`touch: true`) while signed `lastSeenAt` < `1d`. Refused renewal revokes grant + captured work; revoked/removed computer revokes locally + UOA. Grant cannot confirm ownership/pair. Missing delegation env/`NESSIE_API_PUBLIC_URL`/UOA refusal keeps sign-in proof.
- Login/refresh/team switch auto-recovers owner's private computers seen < `1d` still on sign-in (needs newly issued session with custody + open family + signed machine conn; never heartbeat/guest/admin-for-other/other sign-ins). Per-owner/per-team DB lock; UOA issues grant outside tx; rechecks session/key/owner/gen/grant under lock; failed install retires unused grant. Non-blocking; one inventory notice to owner in team. Removed/revoked never recover; revoked grant stays revoked post-prune.
- Manual fallback: `POST /api/v1/executors/:executorId/owner-confirmation` (**Confirm it’s mine**). Neither changes owner gen or adopts retained history.

### Saved proofs name a person

- Any live sign-in of private computer's owner controls it post-admission; generic program grants cannot (only a live computer's grant controls ticket work).
- `resolveUoaPersonStandIn` (`personStandIn`): saved proof if live; else same person's live custody in same org/team/`tv` (1. their computer's grant, 2. newest open sign-in). Saved origin never mutates. `tv` bump (sign-out all/password/2FA), removal, or computer revoke still stops work. Invitation attention rows store stable IDs only.

## Organisation settings and start intents

- `GET /api/v1/identity/organizations/current/sso` (owner/admin live status); `POST /api/v1/identity/organizations/current/sso/management-continuation` (requires live `manage_sso`). URL must match UOA origin + exact `/auth` query (config URL, `flow=organisation_management`, org ID, random S256 challenge + state; no fragment/token/authority/expiry). No enablement/editor/subscription gate in Nessie.
- Opaque `sso_intent` → PKCE `ssoIntent` → forwarded as `sso_intent` for configured UOA provider only (direct providers/unsupported native redirects refuse; grants no admission).
- `@nessie/runtime` display cache; `invalidateUoaLiveCaches` drops display + held decisions. Exact-team hydrator uses bounded `subject_ids` (missing/unreadable → `null`, never local profile).

### App-owned proof resolution

- Each API/worker owns its encrypted-custody resolver (passed explicitly to signer/roster/billing/clients; never in actor records/queues). Missing resolver fails closed as unavailable. Null executor person names render translated Unknown user (never leftover local profile).

## Human work admission

- `createUoaHumanAdmission` (per app/worker) verifies `User.uoaSub`, org/team bindings, local custody every use. Bounded map holds decisions until absolute deadline (≤`30m`, never slides); miss fetches assurance + membership concurrently; outage never reuses allow; `{ fresh: true }` bypasses; cleared by `invalidateUoaLiveCaches`.
- `prepare(scope)` returns decision + opaque process-local receipt (copied arrays/maps, never queued); `consume(tx, scope, receipt)` does zero HTTP, locks custody `FOR SHARE`, rechecks scope/revocation/expiry (prepare outside locks, consume inside; invalid → `expired`). `prepareAgentEntitlementScope` retries once; outage → `503 UOA_AUTHORIZATION_UNAVAILABLE` (never 404).
- `prepareActorHumanAuthority` (private Symbol; survives trusted spreads; stripped by JSON/schema/queue) / `consumeActorHumanAuthority`. Entitlement reader never uses `ProductAccountLink`; transitional stored-identity callers fail closed on bound orgs.

### HTTP request admission

- `api/src/services/request-admission.ts`: single decision supplies live org/team roles + membership (no second `/org/me`). One uncached DB round trip (order: token, `tv`, revocation + live refresh row, team bindings, custody — `api/test/request-admission-round-trips.test.ts`).
- `GET`/`HEAD` (no `Upgrade`) + `presenceOnly` (`/api/v1/identity/presence/heartbeat`, `/api/v1/identity/push-surfaces/heartbeat`) reuse held decision until `recheck_by` (≤`30m`; presence gets no renderable body). Revocation/webhook runs `invalidateUoaLiveCaches` + `PgRealtimeTransport.publishUoaChange` (`uoa` NOTIFY msg; all API/workers drop org or all on person-wide; reconnect drops all). All other methods, `Upgrade`, switches, invites, executor/cred grants, `fresh: true` check UOA afresh.
- `seedUoaOrgMeRequestScope` hands read-only `/org/me` copy to read handlers (never writes; dropped on invalidation). Org-only recovery (`sessionAuthority: 'organization'`): `GET`/`HEAD`/heartbeat may use `createHeldUoaRequestAuthorization` (`30m`, allow-only); writes read `/org/me` afresh. Billing verifies org role + team every request. Admission builds no `/me` (`GET /api/auth/me` does).

## Consumer boundary contract

| Surface | Rule |
| --- | --- |
| Computers & sharing | Immutable `human_authority` JSON on commands; poll prepares pre-lock, checks machine conn + consumes in tx (outage keeps pending). Bindings keep human ref; revocation cancels matching commands, stops sessions/leases once all bindings withdrawn. Sharing receipt (fresh roster) expires `30s` from pre-read; tx consumes target snapshot + actor. |
| Realtime | Retains own proof, checked at delivery; memo never extends deadline; team boundary. |
| Chat CRM & welcome | Nullable `crm_identity_uoa_identity` / `welcome_publisher_uoa_identity` (widget delete clears both). CRM rechecks every op + consumes on link pub; missing legacy pauses. Cold welcome translations prepare publisher + consume pre-cache. Responder: `responder.displayName`. |
| Workers & mailboxes | Prepare once from queued scope + custody id; quiet calls check `15s`; retries await admission. Refused → defer reauth; outage → defer retry (no retry budget spent, receipts kept). Mailbox checks pre-prompt + consumes in tx (nonhuman needs machine purpose + exact binding). Task-set keeps pending + health state. Workflow recovery uses persisted context (service exec = own install). |
| Standing policies / handoffs | Policies prepare author origin pre-candidate, keep receipt through bind tx (no mirror). Handoffs/app connection offers consume prepared actor in write tx with canonical org role. |
| Rosters, sending & tickets | Clients assignment, channel send, dashboard people use selected-team directory + live display resolver (stable refs; null names). Ticket publication builds audience as original author; visibility checks get reader's facts + ref only. Reminder cancel & trigger settings consume admission pre-board-perms. |
| Notifications | Push admits each endpoint's proof pre-attempt (incl. retries); checks inactivity/reg pre- & post-admission. Outage releases claim + defers; refusal suppresses endpoint only; provider error prunes exact reg only. Labels from recipient's reader; no global badge totals. Checks source grants + disclosure basis. |
| Ticket work & reminders | `authorizerOrigin` ≠ effective actor; `ownerOrigin`/`owner_origin` immutable (trigger keeps legacy null); narrow owner grant leaves effective human unchanged. Reminder `authorization_origin` immutable (human/machine/null pending). Delivery prepares pre-lock, consumes in tx. Event authors/doc editors use attempt-local subject-keyed roster snapshot. |
| Context switch | Target stable bindings first; bound uses session's exact-team admission + project access (no mirror); drops org-wide local refresh markers. |
| Computer-only exec | Prepares binding source separately from general tool identity; bindings must agree on human/org/team/custody. Leases keep launch proof; reminder rebinds keep creating proof. Missing/mixed withholds access. |
| `Run.authorizationOrigin` | Frozen at enqueue (person, org, team, custody, machine source, separate billing origin; no roles/profiles); trigger blocks overwrite incl. null. `authorityCapturePending` marks pre-enqueue work (bound legacy null stays paused). Continuations restore source + billing origin (keep request ID). Retention preserves it. |
| Approvals & ownership | Retries re-admit saved resolver, replace serialized roles (outage/revoked stays retryable; private continuation separates approver vs owner). Ownership FKs reference `User` + org key. Agent create/transfer consume in write tx; different owner needs canonical membership snapshot pre-lock. |
| Executor withdrawal | Checks human proof + machine's separate authorizer; shared session/namespace stays open while any binding remains valid; later batch closes on last withdrawal. |
| Local model & saved settings | Local model = standing grant (`listOpenUoaSignIns` in team; locked/rechecked on consume; [local Ollama](local-ollama-agents.md#execution-and-storage)). Saved settings/unattended use `prepareSavedActorAuthority` pre-lock (exception: [Saved proofs name a person](#saved-proofs-name-a-person)); bound legacy null stays closed. |
