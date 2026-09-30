# Rate Limiting & Brute-Force Protection

> Team isolation cutover: fixed original-process counter and aggregate brokers
> are verified on restricted PostgreSQL. Production process wiring and deployment
> configuration inspection remain prerequisites; the browser release does not
> promote this backend foundation.

For the auth-specific rules — which routes are public, how the global hook
decides, what a self-guarding handler adds — see
[deployment-modes-and-auth-spec/authentication.md](deployment-modes-and-auth-spec/authentication.md)
→ "### Rate limiting". This file is the mechanism and the full bucket table.

## 1) One limiter

There is exactly one rate limiter in the API: the Postgres-backed fixed-window
counter store in `api/src/services/rate-limit.ts` (`RateLimiter`), constructed
once in `createServerContext` and threaded through `RouteDeps` and the MCP
registrar context. Inbound counters use the API process's original BOOT and fixed AUTH brokers.
The worker's outbound UOA pacing (§5) requires its own original governance
source; it cannot borrow the inbound BOOT counter or serving table grants.

There used to be two. A hard-coded in-process `Map` in `api/src/lib/rate-limit.ts`
covered four routes with its own thresholds, its own per-replica store and its
own IP canonicalisation, while this limiter covered the auth family — and both
governed `POST /api/auth/session`. The in-process one is gone; its four routes
are buckets in the table below (`threadMessageIp`, `agentWriteIp`,
`mailboxDiscoverIp`, and login, which already had one).

- **Storage**: `rate_limit_buckets` (migration
  `20260724120000_auth_rate_limit_buckets`) — one row per
  `(bucket, key_hash, window_start)` with an atomic upsert-increment, safe
  across replicas and restarts. `auth_count_request_rate_limit` in immutable
  `20260930131600_original_boot_request_counters` checks the signed original
  API BOOT, generation, worker evidence and live deployment before counting and
  after lock waits. Its input is exactly `{bucket,keyHash}`. SQL chooses the
  reviewed rule and its window from the real database clock. Crossing a window
  during a row wait rolls back with `40001`; an optional bounded retry retains
  the same original BOOT. Each count erases at most 100 expired rows of its own
  compiled bucket. Serving and control logins cannot read or mutate the table.
- **Key hashing**: store keys are `sha256(bucket:identity)` — raw IPs and user
  ids are never persisted in the counters table. The bucket name lives only in
  the store key, the audit `resourceId` and the ops-health breakdown, never in
  the rule. The fixed broker never accepts a caller-selected limit,
  clock or cutoff.
- **One pairing table**: `API_RATE_LIMIT_CONTRACT` in `@nessie/config` owns all
  29 bucket names and preserved thresholds. The config loader, schema and route
  pairing use this manifest; actual PostgreSQL proof checks the exact SQL
  manifest against it. `assertCompiledApiRateLimits` refuses a configuration
  override at process startup. Overrides cannot silently disappear or weaken
  the fixed broker.
- **Client IP**: always Fastify's resolved `request.ip`, which honours
  `X-Forwarded-For` only up to `NESSIE_API_TRUSTED_PROXY_HOPS` hops
  (`createFastifyTrustProxyConfig`, wired in `api/src/index.ts`). Forwarded
  headers are never trusted otherwise. IPv6 client addresses are bucketed by
  their `/64` prefix — the smallest routed allocation — so an attacker holding
  a routed `/64` cannot rotate addresses for fresh counters; IPv4 is bucketed
  per full address.
- **Per-IP AND per-account**: login, refresh, step-up, MCP secret writes and
  subscription device codes maintain both counters on every hit; the request is
  rejected when either trips, so one IP spraying many accounts hits the IP cap
  while one account attacked from many IPs hits the account cap. The login
  account identity is the email normalized (`trim().toLowerCase()`) exactly
  like the account lookup in `loadSessionUserByEmail`, so case and whitespace
  variants of one address share a single counter.
- **429 + Retry-After**: rejected requests get `RATE_LIMITED` 429 with a
  `retry-after` header in seconds.
- **Audit**: a lockout emits exactly one `auth.rate_limit.lockout` audit event
  (`outcome: denied`) per bucket per window — on the transition, i.e. the hit
  that pushes the bucket's counter to `max + 1`. Requests rejected while the
  bucket is already locked out emit nothing. Authenticated routes use the
  original Team audit source. A pre-login IP, account hint or cookie tuple
  grants no tenant audit authority: pre-authentication transitions enter the
  process log with hashed identity metadata, never a synthetic organisation.
- **Ops visibility**: cumulative `checks` / `limited` / `storeErrors` /
  `limitedByBucket` counters are exposed on `GET /api/ops/health`
  (`rateLimit`). They are per-process since boot.
- **Fleet visibility**: `auth_read_request_rate_limit_windows(originalBoot,{})`
  returns numeric current-window aggregates for the compiled buckets only.
  It exposes no hashes, row IDs, raw identities or Team data. A second process
  sees the first process's counted hits. An unavailable original source returns
  an unavailable summary, without fabricated zeros.
- **Unavailable counter**: an absent, retired or expired original BOOT, missing
  broker, malformed result or database outage refuses the request with
  `RATE_LIMIT_UNAVAILABLE` 503 and increments the process's `storeErrors`.
  Store failure never grants a request.

Machine pairing is deliberately stricter: its eight-digit code is protected by
additional **fail-closed** counters in `executor-pairing-codes.ts`, backed by the
same atomic Postgres store. Minting permits five attempts per source per ten
minutes; preview and claim share ten attempts per account and per source per
ten minutes. Machine polling and signed decisions share 120 attempts per source
per minute. IPv6 sources share their /64 counter. A store failure returns 503
and does no pairing work; lockout returns 429 with `Retry-After`. The ordinary
global request limit still applies. Codes, keys and signatures never enter the
counter identity or audit log.

## 2) Where the check runs

`registerGlobalAuthHook` (`api/src/lib/global-auth-hook.ts`) builds the API-wide
check from the shared limiter and config, and applies it in an **`onRequest`**
hook — before the JSON body parser buffers the payload and before multipart
accepts up to `storage.maxUploadBytes`. The cheapest rejection a server can make
must not be its most expensive one. Actor resolution stays at `preHandler`.

Which bucket governs a request is decided by `resolveGlobalRateLimitBucket`:

1. `GET /api/auth/me` → `authMeIp`; `GET /api/auth/landing-teams` → `landingTeamsIp`.
2. A `POST` whose route pattern is named in the table → that bucket.
3. A `POST` to one of the executor-daemon session routes →
   `executorDaemonSessionIp`. The daemon's image upload is not one of them: it
   is named in the table (`executorAttachmentIp`).
4. Any write under `/api/agents…` → `agentWriteIp`.
5. Otherwise, **any route declaring `config.public`** → `publicRouteIp`.
6. Otherwise, no limit.

Point 5 is the important one: coverage of a public route is a property of being
public, not of somebody remembering to add a guard. A handler that also guards
itself (login, refresh, bootstrap, SSO authorize, MCP OAuth, subscription
device codes) keeps its own tighter bucket **in addition to** that floor — the
floor is never a replacement for it.

Exempt: `/api/health`, `/api/health/ready`, and the realtime SSE/WebSocket
streaming endpoints carry no limits.

## 3) Buckets

Every rule is `{max, windowMs}` under `api.rateLimit` in `nessie.config.json`.
The loader still recognizes the named environment settings below, but the
isolated backend refuses values that differ from the compiled manifest. Before
backend promotion, inspect only these nonsecret settings and the corresponding
configuration rules. A nondefault deployment needs an exact reviewed protected
rule-install contract; arbitrary caller limits are not an alternative. See
[deployment/configuration.md](deployment/configuration.md).

Applied by the handler:

| Bucket | Surface | Env prefix | Default |
|---|---|---|---|
| `loginIp` | `POST /api/auth/session` | `NESSIE_RATE_LIMIT_LOGIN_IP_` | 10 / 10 min |
| `loginAccount` | same, per email | `NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_` | 5 / 10 min |
| `refreshIp` | `POST /api/auth/refresh`, UOA team exchange | `NESSIE_RATE_LIMIT_REFRESH_IP_` | 30 / 10 min |
| `refreshAccount` | same, per presented token's user | `NESSIE_RATE_LIMIT_REFRESH_ACCOUNT_` | 20 / 10 min |
| `bootstrapIp` | `POST /api/auth/bootstrap` | `NESSIE_RATE_LIMIT_BOOTSTRAP_IP_` | 10 / 10 min |
| `ssoAuthorizeIp` | `GET /api/auth/providers/:id/authorize` | `NESSIE_RATE_LIMIT_SSO_AUTHORIZE_IP_` | 20 / 10 min |
| `mcpOauthIp` | MCP OAuth start + callback, App connect | `NESSIE_RATE_LIMIT_MCP_OAUTH_IP_` | 20 / 10 min |
| `mcpSecretWriteIp` | `PUT`/`DELETE /api/mcp/instances/:id/credentials…` | `NESSIE_RATE_LIMIT_MCP_SECRET_WRITE_IP_` | 20 / 10 min |
| `mcpSecretWriteAccount` | same, per actor | `NESSIE_RATE_LIMIT_MCP_SECRET_WRITE_ACCOUNT_` | 10 / 10 min |
| `stepUpIp` | current-password re-proof (`POST /api/auth/password`, executor access changes and workspace promotions) | `NESSIE_RATE_LIMIT_STEP_UP_IP_` | 10 / 10 min |
| `stepUpAccount` | same, per actor | `NESSIE_RATE_LIMIT_STEP_UP_ACCOUNT_` | 5 / 10 min |
| `subscriptionDeviceIp` | personal model-subscription device-code start/poll/confirm/cancel | `NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_IP_` | 240 / 10 min |
| `subscriptionDeviceAccount` | same, per actor | `NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_ACCOUNT_` | 120 / 10 min |

Applied by the global hook:

| Bucket | Surface | Env prefix | Default |
|---|---|---|---|
| `authMeIp` | `GET /api/auth/me` | `NESSIE_RATE_LIMIT_AUTH_ME_IP_` | 600 / min |
| `landingTeamsIp` | `GET /api/auth/landing-teams` | `NESSIE_RATE_LIMIT_LANDING_TEAMS_IP_` | 120 / min |
| `hostsTeamIp` | `GET /api/hosts/team` | `NESSIE_RATE_LIMIT_HOSTS_TEAM_IP_` | 60 / min |
| `threadMessageIp` | `POST /api/threads/:threadId/messages` | `NESSIE_RATE_LIMIT_THREAD_MESSAGE_IP_` | 60 / min |
| `mailboxDiscoverIp` | `POST /api/mailbox-connections/discover` | `NESSIE_RATE_LIMIT_MAILBOX_DISCOVER_IP_` | 30 / min |
| `agentWriteIp` | any `POST`/`PUT`/`PATCH`/`DELETE` under `/api/agents` | `NESSIE_RATE_LIMIT_AGENT_WRITE_IP_` | 60 / min |
| `triggerWebhookIp` | `POST /api/triggers/webhook`, `POST /api/triggers/:triggerId/webhook` | `NESSIE_RATE_LIMIT_TRIGGER_WEBHOOK_IP_` | 120 / min |
| `commsWebhookIp` | `POST /api/comms/webhooks/slack`, `…/google` | `NESSIE_RATE_LIMIT_COMMS_WEBHOOK_IP_` | 600 / min |
| `boardSourceWebhookIp` | `POST /api/board-sources/webhooks/:provider[/:token]` | `NESSIE_RATE_LIMIT_BOARD_SOURCE_WEBHOOK_IP_` | 600 / min |
| `agentEmailInboundIp` | `POST /api/integrations/email/inbound` | `NESSIE_RATE_LIMIT_AGENT_EMAIL_INBOUND_IP_` | 600 / min |
| `executorDaemonIp` | `POST /api/executor-daemon/challenge` (pairing) | `NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_IP_` | 60 / 10 min |
| `executorDaemonSessionIp` | daemon claim / heartbeat / descriptor / command poll + receipt, enrollment submit | `NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_SESSION_IP_` | 6 000 / min |
| `executorAttachmentIp` | `POST /api/executor-daemon/commands/attachment` (a daemon's image upload, body up to ~5.6 MB) | `NESSIE_RATE_LIMIT_EXECUTOR_ATTACHMENT_IP_` | 120 / min |
| `publicRouteIp` | every other route declaring `config.public` | `NESSIE_RATE_LIMIT_PUBLIC_ROUTE_IP_` | 1 200 / min |

Every executor-daemon route pairs through this table for its per-IP limit. The
image upload alone adds a limit of its own, in its handler: 60 signed attempts
a minute per executor, counted after the signature is checked so an unsigned
request cannot spend another executor's allowance
([command-attachments.md](executor-protocol/command-attachments.md)).

## 4) Per-account lockout DoS tradeoff

Per-account limiting carries a known abuse cost — the same one NIST SP 800-63B
calls out for account-level throttling: anyone who knows a victim's email can
burn the victim's account bucket with failed attempts and lock the legitimate
user out of the password path until the window expires. We accept this tradeoff
deliberately:

- The per-IP cap still applies to every attempt, so forcing one account lockout
  costs the attacker their own IP budget (default 10 login attempts per 10 min
  per IP, with IPv6 bucketed per `/64`) — a mass lockout campaign needs a large
  address pool to be effective.
- Windows are fixed and short: the lockout self-heals at the next window
  (default 10 min) with no operator action and no persistent flag on the
  account.
- The victim keeps unaffected paths in the meantime: SSO code exchanges are
  keyed off the client IP only (the upstream identity is unknown until the
  exchange succeeds), and refresh tokens use their own separate buckets.

Changing this tradeoff requires a reviewed deployment rule contract. The loader
recognizes `NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX`,
`NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_MS` and `NESSIE_RATE_LIMIT_LOGIN_IP_*`,
but the isolated backend refuses an override until the compiled broker agrees.
## 5) The worker's outbound pacer shares the store

`RateLimiter` is the only limiter on **inbound** requests. There is one more
limit in the deployment, pointed the other way: the automatic-membership
worker paces its own calls **to** UnlikeOtherAI
(`worker/src/control/automatic-membership/rate-limit.ts`) at 5/s per
organisation and 20/s for the whole deployment, so a reconciliation walking a
fifty-thousand-member roster does not become a thundering herd against UOA.

The API's inbound broker and the outbound pacer use distinct source authorities
and bucket rules. The existing outbound implementation is in `@nessie/db`'s
`rate-limit-window.ts`; it requires a fixed original governance-source broker
before the backend isolation cutover. Ordinary serving credentials cannot use
that deployment metadata table. The two policies remain:

| | `auth_count_request_rate_limit` (API guard) | `takeRateLimitSlot` (worker pacer) |
|---|---|---|
| Counts | every attempt, refused ones included | only admitted calls (`DO UPDATE … WHERE count < max`) |
| Why | the lockout audit reads the counter, so a flood must be visible in it | the pacer polls while it waits and must not spend the slots it is waiting for |
| On refusal | 429 + `Retry-After`, request rejected | sleeps to the next window and asks again |

The pacer's caps used to be two module-scope token buckets, which made the
deployment-wide cap `20 × N` across N workers and gave one organisation `5 × N`
whenever two workers reconciled it (horizontal-scaling audit 5.6). It waits
rather than throwing and holds no connection or transaction while it sleeps.

**The wait is bounded, and the ceiling is itself a counted cap.** Each call
draws its own ceiling (30–60 s) rather than sharing a constant, because a
constant is a deadline every co-launched waiter agrees on and a sweep that
starts a hundred reconciliation jobs together would discharge them together —
the herd the wide cap exists to prevent, arriving through the ceiling. Past its
ceiling a call does not simply proceed: it competes for a third deployment-wide
allowance (`uoa.automatic_membership.overshoot`, 2/s), so while the store
answers the deployment's upstream rate is at most `20 + 2` per window **however
many waiters there are**. Only a call still refused at 4× its own ceiling
proceeds uncounted, at error level. Admitting rather than refusing is
deliberate: no caller has a "refused" branch better than failing a person's
membership grant.

Two clocks that used to be the calling process's are now the database's. The
window is floored from `NOW()` inside the statement — `window_start` is part of
the conflict key, so a process-computed window put a clock-skewed replica on a
private row with a private counter, invisibly. The expired-row sweep's cutoff is
`NOW() - one window` for the mirror-image reason: a fast clock must not delete
the live window a slower replica is still counting in. A failed sweep also logs
as a sweep, never as `FAIL-OPEN` — that line means the cap is currently off, and
nothing else may claim it.

`worker/test/db/automatic-membership-rate-limit.test.ts` drives two clients
against one database to hold all of that, including one client whose wall clock
is deliberately wrong.
