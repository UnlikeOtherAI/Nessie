# Rate Limiting & Brute-Force Protection

> Status: implemented (issue #211; consolidated in the 2026-09-05 API
> architecture review, FO3-3 / FO3-6 / FO3-7 / FO4-1).

For the auth-specific rules — which routes are public, how the global hook
decides, what a self-guarding handler adds — see
[deployment-modes-and-auth-spec/authentication.md](deployment-modes-and-auth-spec/authentication.md)
→ "### Rate limiting". This file is the mechanism and the full bucket table.

## 1) One limiter

There is exactly one rate limiter in the API: the Postgres-backed fixed-window
counter store in `api/src/services/rate-limit.ts` (`RateLimiter`), constructed
once in `createServerContext` and threaded through `RouteDeps` and the MCP
registrar context. (The worker paces its own *outbound* calls to UOA on the
same table and the same statement; that is §5, not a second limiter.)

There used to be two. A hard-coded in-process `Map` in `api/src/lib/rate-limit.ts`
covered four routes with its own thresholds, its own per-replica store and its
own IP canonicalisation, while this limiter covered the auth family — and both
governed `POST /api/auth/session`. The in-process one is gone; its four routes
are buckets in the table below (`threadMessageIp`, `agentWriteIp`,
`mailboxDiscoverIp`, and login, which already had one).

- **Storage**: `rate_limit_buckets` (migration
  `20260724120000_auth_rate_limit_buckets`) — one row per
  `(bucket, key_hash, window_start)` with an atomic upsert-increment, safe
  across replicas and restarts. The statement itself lives in
  `packages/db/src/rate-limit-window.ts`, not here: it is shared with the
  worker's outbound pacer (§5), so the two move the same rows with the same SQL
  instead of drifting. There is no Redis in this stack; Postgres is
  the only shared store and the endpoints in question already touch it per
  request. Windows are fixed rather than sliding so each identity costs one
  row per live window; ~2% of hits sweep rows from expired windows **within
  their own bucket** (buckets run on different windows, so a short-window
  sweep must never touch a longer bucket's live rows), keeping the table
  bounded by active keys with no background job.
- **Key hashing**: store keys are `sha256(bucket:identity)` — raw IPs and user
  ids are never persisted in the counters table. The bucket name lives only in
  the store key, the audit `resourceId` and the ops-health breakdown, never in
  the rule. Rules are plain `{max, windowMs}` thresholds so they load verbatim
  from config.
- **One pairing table**: `RATE_LIMIT_BUCKETS` and `rateLimitFor` in
  `api/src/routes/auth-rate-limit.ts` are the single place a bucket name is
  paired with its `config.api.rateLimit.<name>` rule. Every guard resolves its
  pair through `rateLimitFor(config, name)` (or `rateLimitForRules`, for the
  one guard handed `config.api.rateLimit` rather than the whole config), so a
  bucket without a matching rule is a compile error rather than a call site
  quietly borrowing an unrelated rule.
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
  bucket is already locked out emit nothing: unauthenticated events serialize
  on the zero-org audit advisory lock, so per-request emission would make a
  flood of rejections costlier than acceptances and drown the audit table.
  Authenticated routes emit through the standard `emitAuditEvent` chokepoint
  under the caller's org hash chain; unauthenticated routes (pre-login,
  refresh, OAuth callback) have no caller org, so the event is written under
  the synthetic zero-UUID system org with the true identity only as a hash in
  metadata.
- **Ops visibility**: cumulative `checks` / `limited` / `storeErrors` /
  `limitedByBucket` counters are exposed on `GET /api/ops/health`
  (`rateLimit`). They are per-process since boot.
- **Fail-open**: any store error (DB outage, missing migration) logs a loud
  `[rate-limit] FAIL-OPEN` line, increments `storeErrors`, and allows the
  request — availability beats lockout.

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
Each is independently overridable with the `NESSIE_RATE_LIMIT_<NAME>_MAX` and
`NESSIE_RATE_LIMIT_<NAME>_WINDOW_MS` environment variables listed below (e.g.
`NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX=3`) — see also the configuration reference
in [deployment/configuration.md](deployment/configuration.md).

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
| `stepUpIp` | current-password or sign-in-code re-proof (`POST /api/auth/password`, executor access changes and workspace promotions with the codes that confirm them, and `POST /api/secrets/reveal-verification[/challenge]`) | `NESSIE_RATE_LIMIT_STEP_UP_IP_` | 10 / 10 min |
| `stepUpAccount` | same, per actor | `NESSIE_RATE_LIMIT_STEP_UP_ACCOUNT_` | 5 / 10 min |
| `secretRevealAccount` | showing a secret's value (`POST /api/secrets/:reference/reveal`), per person; answered `429 SECRET_REVEAL_RATE_LIMITED` | `NESSIE_RATE_LIMIT_SECRET_REVEAL_ACCOUNT_` | 30 / 10 min |
| `subscriptionDeviceIp` | personal model-subscription device-code start/poll/confirm/cancel | `NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_IP_` | 240 / 10 min |
| `subscriptionDeviceAccount` | same, per actor | `NESSIE_RATE_LIMIT_SUBSCRIPTION_DEVICE_ACCOUNT_` | 120 / 10 min |
| `newsletterSubscribeIp` | a signup form submit with a solved challenge, per place | `NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_IP_` | 20 / min |
| `newsletterSubscribePlainIp` | a signup form submit without one (a plain form post) | `NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_PLAIN_IP_` | 5 / min |
| `newsletterSubscribeForm` | same, per form | `NESSIE_RATE_LIMIT_NEWSLETTER_SUBSCRIBE_FORM_` | 600 / hour |
| `newsletterSignupAddress` | a signup's confirmation email, per address | `NESSIE_RATE_LIMIT_NEWSLETTER_SIGNUP_ADDRESS_` | 1 / 5 min |
| `newsletterSignupAddressDay` | same, per address per day | `NESSIE_RATE_LIMIT_NEWSLETTER_SIGNUP_ADDRESS_DAY_` | 5 / day |
| `newsletterChallengeIp` | `GET /api/newsletter/forms/:id/challenge`, per place | `NESSIE_RATE_LIMIT_NEWSLETTER_CHALLENGE_IP_` | 60 / min |
| `contactSubmitIp` | a contact form submit with a solved challenge, per place | `NESSIE_RATE_LIMIT_CONTACT_SUBMIT_IP_` | 20 / min |
| `contactSubmitPlainIp` | a contact form submit without one (a plain form post) | `NESSIE_RATE_LIMIT_CONTACT_SUBMIT_PLAIN_IP_` | 5 / min |
| `contactSubmitForm` | same, per form | `NESSIE_RATE_LIMIT_CONTACT_SUBMIT_FORM_` | 600 / hour |
| `contactMarketingAddress` | a contact form's marketing confirmation email, per address | `NESSIE_RATE_LIMIT_CONTACT_MARKETING_ADDRESS_` | 1 / 5 min |
| `contactMarketingAddressDay` | same, per address per day | `NESSIE_RATE_LIMIT_CONTACT_MARKETING_ADDRESS_DAY_` | 5 / day |
| `contactChallengeIp` | `GET /api/contact/forms/:id/challenge`, per place | `NESSIE_RATE_LIMIT_CONTACT_CHALLENGE_IP_` | 60 / min |
| `channelWebhookHook` | `POST /api/channel-webhooks/:token`, per webhook | `NESSIE_RATE_LIMIT_CHANNEL_WEBHOOK_HOOK_` | 60 / min |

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
| `channelWebhookIp` | `POST /api/channel-webhooks/:token` | `NESSIE_RATE_LIMIT_CHANNEL_WEBHOOK_IP_` | 600 / min |
| `agentEmailInboundIp` | `POST /api/integrations/email/inbound` | `NESSIE_RATE_LIMIT_AGENT_EMAIL_INBOUND_IP_` | 600 / min |
| `agentClientRegistrationIp` | `POST /mcp/oauth/register` (OAuth client registration for the MCP endpoint; ChatGPT registers from shared egress addresses, once per person connecting) | `NESSIE_RATE_LIMIT_AGENT_CLIENT_REGISTRATION_IP_` | 60 / 10 min |
| `executorDaemonIp` | `POST /api/executor-daemon/challenge` (pairing) | `NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_IP_` | 60 / 10 min |
| `localInferenceChallengeIp` | `POST /api/local-inference/daemon/challenge` (one per model-host connection: a computer's own models, each ChatGPT plan, Claude Code and Codex, per team, for every computer behind one address; it shared the pairing rule until 11 November 2026, where one failing host left a whole network's models reconnecting) | `NESSIE_RATE_LIMIT_LOCAL_INFERENCE_CHALLENGE_IP_` | 600 / 10 min |
| `executorDaemonSessionIp` | daemon claim / heartbeat / descriptor / command poll + receipt, enrollment submit | `NESSIE_RATE_LIMIT_EXECUTOR_DAEMON_SESSION_IP_` | 6 000 / min |
| `executorAttachmentIp` | `POST /api/executor-daemon/commands/attachment` (a daemon's image upload, body up to ~5.6 MB) | `NESSIE_RATE_LIMIT_EXECUTOR_ATTACHMENT_IP_` | 120 / min |
| `executorSyncIp` | every `POST /api/executor-daemon/sync/*` (folder sync's signed JSON routes) | `NESSIE_RATE_LIMIT_EXECUTOR_SYNC_IP_` | 300 / min |
| `executorSyncDownloadIp` | `GET …/sync/pages/:pageId/versions/:versionId/bytes` (a version's bytes; no body, one request per file in an initial sync) | `NESSIE_RATE_LIMIT_EXECUTOR_SYNC_DOWNLOAD_IP_` | 1 200 / min |
| `executorSyncBytesIp` | `PUT …/sync/uploads/:uploadId/parts/:partNumber` (an 8 MiB upload part) | `NESSIE_RATE_LIMIT_EXECUTOR_SYNC_BYTES_IP_` | 120 / min |
| `publicRouteIp` | every other route declaring `config.public`, including the MCP OAuth authorize, token and revoke endpoints | `NESSIE_RATE_LIMIT_PUBLIC_ROUTE_IP_` | 1 200 / min |

Every executor-daemon route pairs through this table for its per-IP limit. The
image upload alone adds a limit of its own, in its handler: 60 signed attempts
a minute per executor, counted after the signature is checked so an unsigned
request cannot spend another executor's allowance
([command-attachments.md](executor-protocol/command-attachments.md)).
Folder sync does the same after its signature: 600 signed calls, 600
downloads and 60 upload parts a minute per executor (`FOLDER_SYNC_RATE`,
[folder-sync.md](standards/folder-sync.md)). Downloads have their own window
because an initial sync is one download per file: 600 a minute brings a team
of 5,000 files down in about nine minutes, where the old shared 120-a-minute
byte bucket stalled a 224-file sync on 429s. The per-IP download floor is
twice that, so two computers behind one NAT sync at full rate.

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

Tune the tradeoff with `NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_MAX` /
`NESSIE_RATE_LIMIT_LOGIN_ACCOUNT_WINDOW_MS` (raising the max or shortening the
window makes a forced lockout harder) and `NESSIE_RATE_LIMIT_LOGIN_IP_*`
(raising the attacker-side cost per lockout).
## 5) The worker's outbound pacer shares the store

`RateLimiter` is the only limiter on **inbound** requests. There is one more
limit in the deployment, pointed the other way: the automatic-membership
worker paces its own calls **to** UnlikeOtherAI
(`worker/src/control/automatic-membership/rate-limit.ts`) at 5/s per
organisation and 20/s for the whole deployment, so a reconciliation walking a
fifty-thousand-member roster does not become a thundering herd against UOA.

It is not a second limiter. Both go through `@nessie/db`'s
`rate-limit-window.ts`, which owns the `rate_limit_buckets` statement and the
bucket-scoped prune; only the policy differs, and the two policies are named:

| | `countRateLimitHit` (API guard) | `takeRateLimitSlot` (worker pacer) |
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


Refresh and UOA team exchange count the source IP before looking up the cookie,
then count the resolved user in a separate account-only guard. The account
bucket must use `account:<userId>`, never another `ip:` key. Accounts sharing an
IP retain independent account budgets; changing IP does not reset an account
budget. API CORS exposes `Retry-After` so tenant and canonical browsers can
observe the actual cooldown.
