# Configuration reference

The optional first-party Site agent pilot uses
`NESSIE_SITE_AGENT_PILOT_INSTALLATION_ID`, forwarded by production Compose's
API `env_file`. It must name the source team's existing installation with the
exact canonical admin origin. See [Site Agent Toolbox](../site-agent-toolbox.md)
for the required UOA/Ledger authority, teaching and current-page boundaries.
Standalone installations use the same canonical admin origin without the pilot
variable. Their dedicated frame document is origin-gated by the admin Nginx
`auth_request`; the API image includes the built standalone script through its
`@nessie/site-agent-browser` workspace dependency.

Chapter of [deployment.md](../deployment.md). Config layering and the full environment-variable table: Google scopes and Meet, graceful shutdown and health probes, object storage, agent email, connected mailboxes, the MCP secret store.

## Configuration reference

Runtime config is layered: `nessie.config.json` (mounted read-only into the API
and worker) ← environment variables (`ConfigEnvMap` in `packages/config`). Key
production settings:

| Setting | Where | Value |
|---------|-------|-------|
| Personal Kelpie gateway | `KELPIE_CONNECT_RESOURCE` | Exact HTTPS resource URL, normally `https://api.nessie.works/api/kelpie/connect`. Unset disables new WebSocket connections. UOA must allow the identical resource and the registered native Kelpie app must grant `kelpie.connect`; existing native clients need one fresh hosted sign-in. Existing UOA signer/domain credentials and the at-rest encryption ring are required. See [Kelpie connectivity](../standards/kelpie-connectivity.md). |
| Mode | `NESSIE_MODE` | `selfHosted` (disables dev login, requires CORS allowlist) |
| DeepCRM MCP endpoint | `NESSIE_DEEPCRM_MCP_URL` | Optional instance-level endpoint for a separately installed DeepCRM service; defaults to `https://api.deepcrm.live/mcp`. Set before `seed:connectors` to a credential-free HTTPS URL ending in `/mcp`, with no query or fragment. The MCP SSRF guard also requires a public address, so local/LAN-only installations are not yet supported. Clients reaches it with each reader's own UOA sign-in, so a URL change needs no reconnection. This is a trusted operator setting, never a request field. |
| DeepCRM app key | `DEEPCRM_MCP_APP_KEY` | Optional. The `dck_` key that DeepCRM's operator issued to this Nessie (`scripts/generate-app-key.mjs nessie`, registered in DeepCRM's `DEEPCRM_APPS` with this instance's JWKS URL, issuer and UOA domain). The production `nessie` registry entry also grants only `subjectTools: ["crm_consent_set"]` for public newsletter and contact-form consent writes; a matching key without that grant still receives HTTP 401 for those writes. With the key and UOA signer settings, Clients reaches DeepCRM as each signed-in person, with nothing to connect. UOA also needs a confidential-delegation mapping from this instance's UOA domain and product `nessie` to the DeepCRM origin with scope `ai.invoke`. Without the key, Clients says DeepCRM is not set up. A malformed key, or one reused from another secret, stops startup. |
| MCP alias origins | `NESSIE_MCP_ALIAS_ORIGINS` | Optional. Other origins that serve the MCP endpoint at `/mcp` by proxying it to this API; production sets `https://nessie.works`, whose web container passes `/mcp`, `/mcp/server-card` and `/.well-known/oauth-protected-resource[/mcp]` to `nessie-api` (`infrastructure/docker/web-nginx.conf`). A request arriving through a listed origin gets that origin back as the protected resource, in the metadata and in the 401 challenge, and sign-in accepts `<origin>/mcp` as the `resource`; MCP clients refuse metadata naming any other address than the one they were given (RFC 9728 §3.3), which is why this is a proxy and not a redirect. Comma-separated bare origins, parsed as strictly as `NESSIE_LANDING_ORIGIN`. Only listed origins are ever named back, so a forged `Host` cannot steer it. Unset: the API's own origin only. |
| Glama ownership claim | `NESSIE_GLAMA_CLAIM` | Optional. The `glama_claim_…` token from Glama's claim panel; the API serves it at `/.well-known/glama.json` as Glama's connector schema describes, proving which Glama account runs this API host, and answers 404 there while it is unset. A setting and not a file in the code, so a self-hosted install never publishes Nessie Cloud's claim. Public by nature and bound to the claiming Glama account; production sets it in `docker-compose.prod.yml` and it must stay published ([MCP directory submissions](../mcp-directory-submissions.md#glama)). |
| OpenAI plugin domain token | `NESSIE_OPENAI_APPS_CHALLENGE` | Optional. The token OpenAI's plugin portal shows when it verifies the MCP host; the API serves it verbatim as plain text at `/.well-known/openai-apps-challenge`, and answers 404 there while it is unset. Public by nature: it proves who runs the host, it unlocks nothing. Printable ASCII, no spaces. |
| Memory service | `NESSIE_REMEMBER_URL`, `NESSIE_REMEMBER_SECRET` | The whole pairing with the remember.ninja service agents learn through. `NESSIE_REMEMBER_URL` is its HTTPS origin and the one switch, pinned to `https://api.remember.ninja` in `docker-compose.prod.yml` on the API and the worker. `NESSIE_REMEMBER_SECRET` is the secret the two services share (32–128 URL-safe characters; Remember holds it as `RN_LEARNING_SECRET`), installed on deploy from the Actions secret of the same name. Unset address: this Nessie has no memory service. Set address with a missing or malformed secret or `NESSIE_API_PUBLIC_URL`: the API and the worker do not start, naming the variable. Nothing is granted in UnlikeOtherAI and nothing is stored per person; the deploy verifies the pairing after rollout. Trusted operator settings, never a request field. See [agent memories](../standards/agent-memories.md#pairing). |
| Local memory service transport | `NESSIE_REMEMBER_LOCAL_PIPE`, `NESSIE_REMEMBER_LOCAL_CA_FILE` | Optional on Windows with `NODE_ENV=development`. Set the relay suffix and the local drive path of the Remember TLS CA certificate together on the API and worker. See [same-machine development pairing](../standards/agent-memories.md#same-machine-development-pairing). |
| DB URL | `DATABASE_URL` / `NESSIE_DB_URL` | `postgresql://nessie:***@nessie-postgres:5432/nessie` |
| DB pool size | `NESSIE_DB_POOL_MAX`, `NESSIE_DB_POOL_MIN` | optional; per-process Postgres pool bounds, default `10` / `2`; production sets `10` explicitly on the API and worker. One API replica opens `poolMax` Prisma connections + `poolMax` on the shared `pg.Pool` (realtime fan-out, memory capture and thought search all use that one pool) + 2 dedicated LISTEN clients (realtime, local inference) — `poolMax * 2 + 2`, i.e. 22 by default; the worker `poolMax * 2 + 1`. Multiply by replica count, count the blue-green swap's second API replica, and keep the total under Postgres `max_connections`; lower `poolMax` before adding replicas rather than after exhausting connections. Production's sum: [request timing](request-timing.md#connection-pool-size). |
| Slow-query log | `NESSIE_DB_SLOW_QUERY_MS` | optional; default `250`, `0` turns it off. API and worker log each Prisma operation at or over it as `[db.slow-query]` with model, operation, duration and route pattern — never arguments. See [request timing](request-timing.md#slow-query-log), which also documents the `Server-Timing` header. |
| Slow-request log | `NESSIE_SLOW_REQUEST_MS` | optional; default `500`, `0` turns it off. The API logs each request at or over it as `[request.slow]` with its route pattern, each UOA call (path shape, offset, duration, status and UOA's own queue and total time) and the database operations that took the most time: never a URL, argument or identifier. See [request timing](request-timing.md#slow-request-log). |
| API bind port | `NESSIE_API_PORT`, `PORT` | `NESSIE_API_PORT` wins and is what production pins (the API container's internal `5554`). `PORT` is a lower-precedence fallback for runtimes that choose the port for you (Cloud Run, Heroku, Fly) and inject nothing else; unset, both fall back to `5454`. |
| Shutdown deadline | `NESSIE_SHUTDOWN_TIMEOUT_MS` | optional; default `25000`. Hard ceiling on the API's and gateway's graceful drain — see "Graceful shutdown and health probes" below. Keep it under the orchestrator's own grace period (`terminationGracePeriodSeconds`, `docker stop -t`) or the runtime SIGKILLs first and the drain buys nothing. |
| Worker run concurrency | `NESSIE_WORKER_RUN_CONCURRENCY` | optional, worker only; default `4`. How many agent runs (`run.execute`) and engagement decisions (`orchestrate.decide`) one worker process holds at once; every other queue topic runs one job at a time per subscription. Each held run keeps its own queue lease, drain signal and settle, and they share the worker's pool, so raise `NESSIE_DB_POOL_MAX` with it. A value that is not a positive integer stops the worker at startup. The worker's queue claims are woken by Postgres notifications on one extra dedicated `LISTEN` connection (`nessie_queue`, `nessie_local_inference`), not by polling — see [work durability](../standards/horizontal-scaling/work-durability.md#a-queue-consumer-claims-because-it-was-told-never-on-a-clock). |
| Worker ↔ API internal channel | `NESSIE_API_INTERNAL_ORIGINS`, `NESSIE_INTERNAL_SERVICE_SECRET` | Required for a standalone worker; the worker refuses to start without them. `NESSIE_API_INTERNAL_ORIGINS` is a comma list of in-network API origins, one per replica (production: `http://nessie-api:5554`, the alias every replica carries on the db network; never the bare `api`, which collides on the shared network), parsed as strictly as `NESSIE_LANDING_ORIGIN`; the worker holds one WebSocket to each, on which local-model reply frames reach it without touching Postgres. `NESSIE_INTERNAL_SERVICE_SECRET` (at least 32 characters, the same value on the API and worker containers, never logged) is the bearer on that upgrade. The API reads the same secret to admit the worker; without it the channel answers 401 to every upgrade. The API's embedded local-mode worker uses the API's in-process relay and needs neither. Production sets both in `docker-compose.prod.yml` from the host `.env`; `redeploy.sh` runs `ensure-internal-service-secret.sh` before migrations, which generates `NESSIE_INTERNAL_SERVICE_SECRET` there once when it is missing, keeps a configured one and fails the deploy on one shorter than 32 characters, never printing the value. Origins without a secret, or a shorter secret, stop startup, which is why the redeploy also proves the worker stays up ([redeploying](redeploying.md)). |
| CORS | `NESSIE_CORS_ORIGINS` | `https://nessie.works,https://app.nessie.works` (the legacy origin serves installed native shells; Tauri origins are allowed in code: `tauri://localhost`, `http://tauri.localhost`) |
| Family address | `NESSIE_FAMILY_ORIGIN` | Optional. The one address every family uses, a bare origin such as `https://family.nessie.works` (https, or http on `localhost` and `*.localhost` for development; anything else stops startup). The family website is that host's root and the admin is its `/app` folder; no family has a host of its own ([family addresses](../standards/team-hosts.md#a-family-has-no-address-of-its-own)). Setting it admits the origin to CORS and the stream CORS headers by exact comparison, adds `<origin>/app/login` to the signed sign-in config's `redirect_urls`, makes `/api/hosts/resolve` answer that host with `interfaceApp: { interface: 'family', basePath: '/app' }` and `signInOrigin: <origin>`, and makes `/api/hosts/address` and the switch and sign-in handoffs send a family to `<origin>/app`. Outside the repository it also needs: the `family.nessie.works` Caddy block proxying to `nessie-web` (with `tls force_automate { key_type p256 }`), the origin added to `NESSIE_LANDING_ORIGIN` if the landing's team list should answer it, and UOA accepting `<origin>/app/login` as a redirect of this product's integration. Unset: families are still created, and every family's address answers `null` — the app opens a family wherever the person already is (a local install) |
| Landing team list | `NESSIE_LANDING_ORIGIN` | `https://nessie.works,https://www.nessie.works` — the exact origins `GET /api/auth/landing-teams` answers, comma-separated like `NESSIE_CORS_ORIGINS` (trimmed, empties dropped). Each entry must be a bare `http(s)` origin; a path, query, fragment, credentials or an unparseable entry fails config load. Deliberately not in `NESSIE_CORS_ORIGINS`. Unset: the landing shows no "Your teams" section ([team-hosts.md](../standards/team-hosts.md)) |
| Trusted proxy hops | `NESSIE_API_TRUSTED_PROXY_HOPS` | `1` behind the production Caddy proxy; default `0` ignores `X-Forwarded-For`. Forwarded addresses determine the client IP used for authentication rate limits. |
| Trusted proxy peers | `NESSIE_API_TRUSTED_PROXY_PEERS` | Comma-separated proxy IPs, CIDRs, or service names prefixed with `dns:`. Defaults to `loopback`. Production Compose uses `dns:caddy,dns:nessie-web` (because `nessie-web` proxies `https://nessie.works/mcp`, `/mcp/server-card` and `/.well-known/oauth-protected-resource*` to `nessie-api` with Caddy's forwarded headers untouched) and refreshes their addresses every 30 seconds while serving requests, plus a rate-limited refresh on an unknown peer during a container swap. Only listed peers count toward the hop limit. |
| Auth brute-force limits | `NESSIE_RATE_LIMIT_*` (`_MAX` / `_WINDOW_MS` per rule) | Postgres-backed fixed-window counters (`rate_limit_buckets`) on login (`LOGIN_IP` 10/10min, `LOGIN_ACCOUNT` 5/10min), refresh (`REFRESH_IP` 30, `REFRESH_ACCOUNT` 20), bootstrap (`BOOTSTRAP_IP` 10), MCP OAuth start/callback (`MCP_OAUTH_IP` 20), MCP secret writes (`MCP_SECRET_WRITE_IP` 20, `MCP_SECRET_WRITE_ACCOUNT` 10), MCP endpoint OAuth client registration (`AGENT_CLIENT_REGISTRATION_IP` 60), executor daemon challenges (`EXECUTOR_DAEMON_IP` 60), model host connection challenges (`LOCAL_INFERENCE_CHALLENGE_IP` 600), step-up password re-proof (`STEP_UP_IP` 10, `STEP_UP_ACCOUNT` 5), and personal model-subscription device codes (`SUBSCRIPTION_DEVICE_IP` 240, `SUBSCRIPTION_DEVICE_ACCOUNT` 120). Trips return 429 + `Retry-After` and emit an `auth.rate_limit.lockout` audit event; the store fails open with a loud log on outage. Counters on `/api/ops/health`. Full table: [rate-limiting.md](../rate-limiting.md) |
| Public API origin | `NESSIE_API_PUBLIC_URL` | `https://api.nessie.works` in production. Used to mint OAuth redirect URIs outside an HTTP request (personal-assistant `connector_authorize`); defaults to `http://localhost:<port>` |
| Public admin origin | `NESSIE_ADMIN_PUBLIC_URL` | `https://nessie.works` in production, set on both API and worker. Browser sign-in and UOA callbacks use `https://nessie.works/login`. `NESSIE_NATIVE_ADMIN_PUBLIC_URL` separately retains the installed native shell origin. The worker needs it to construct newsletter links before sending; leaving it unset strands confirmation jobs. UOA separately pins this origin on Nessie's billing lifecycle app key and authors Checkout/Portal return URLs; callers cannot supply or widen them through Nessie. |
| Existing Plaid connections | `NESSIE_PLAID_ENVIRONMENT`, `NESSIE_PLAID_CLIENT_ID`, `NESSIE_PLAID_SECRET` | Retain the matching credentials to disconnect an existing grant. New Plaid connections are disabled. |
| Existing Salt Edge connections | `NESSIE_SALTEDGE_ENVIRONMENT`, `NESSIE_SALTEDGE_APP_ID`, `NESSIE_SALTEDGE_SECRET`, `NESSIE_SALTEDGE_PRIVATE_KEY` | Retain the original credentials and signing key to disconnect an existing grant. New Salt Edge connections are disabled. |
| Bank connections through finAPI | `NESSIE_FINAPI_ENVIRONMENT`, `NESSIE_FINAPI_CLIENT_ID`, `NESSIE_FINAPI_CLIENT_SECRET` | Configure the API with matching finAPI Access and Web Form 2.0 client credentials. Choose `sandbox` for a trial or `production` for a licensed installation. Nessie lists eligible XS2A banks from the client directory and opens the read-only hosted form for the selected bank ID. To check which countries a client can use, read `availableBankGroups` from `GET /api/v2/clientConfiguration`. UK coverage uses the `GB` group. finAPI manages changes to that list. Refresh reads the latest available finAPI data. Automatic bank updates also depend on the provider’s batch configuration and the customer’s consent. [Country coverage](https://www.finapi.io/en/products/country-coverage/) |
| Hosted admin fault reporting | `NESSIE_SENTRY_DSN` (GitHub Actions secret or manual Compose `.env`) | Optional build input for `VITE_SENTRY_DSN`; points only to the UnlikeOtherAI Sentry `nessie-admin` project in the EU region. The browser bundle contains the public ingestion DSN. Unset disables fault reporting. No Nessie user, organisation, page URL, exception message or raw stack is sent. |
| Fault reporting | `NESSIE_API_SENTRY_DSN`, `NESSIE_WORKER_SENTRY_DSN`, `NESSIE_GATEWAY_SENTRY_DSN`, `VITE_SENTRY_DSN`, `VITE_WEB_SENTRY_DSN` | Optional per-surface Sentry destinations. See [fault reporting](#fault-reporting) for build-time and runtime settings. |
| Ledger routing | `LEDGER_PUBLIC_URL`, `LEDGER_PROXY_TOKEN`, `LEDGER_DEEPWATER_MCP_URL`, `NESSIE_MODEL_BASE_URL`, `NESSIE_MODEL_API_KEY` | `LEDGER_PUBLIC_URL=https://ledger.unlikeotherai.com`; DeepWater uses `https://ledger.unlikeotherai.com/v1/mcp/deepwater`; builtin web search uses `/v1/serper/search`, or a multi-provider Purpose API when `NESSIE_LEDGER_SEARCH_PURPOSE_API_ID` is set (next row); configure inference with `https://ledger.unlikeotherai.com/v1/openai`, which Nessie rewrites per request to Ledger's `/v1/:serviceId/*` route for OpenAI, Kimi, MiniMax, DeepSeek, or a custom adapter. `LEDGER_PROXY_TOKEN` is Nessie's dedicated, product-bound Ledger app API key used for DeepWater and Serper; `NESSIE_MODEL_API_KEY` is configured with that same Nessie key for the Ledger model transport. Never reuse another product's app key or a webhook signing secret. Inference signing is best-effort by deployment and mandatory once available: with the `UOA_*` signer configured, every Ledger inference request carries signed non-null user/org/team/agent/run attribution, requires a linked SSO identity with UOA delegation, and fails before fetch when that identity is missing; with no signer configured at all, inference dispatches on `NESSIE_MODEL_API_KEY` alone and Ledger enforces per token whether signed provenance is also required (see "Ledger inference without UOA" below). Tool calls also carry their stable tool-call id. Direct provider keys, including `SERPER_API_KEY`, are not consumed. The deployment-wide model URL wins; when it is absent and an approved organization provider record resolves to Ledger, Nessie signs after route resolution. User-triggered background jobs persist origin and fail before provider dispatch if it cannot be resolved. A background job has no session, so under signing its origin must carry the originating session's UOA identity, captured where one existed — a knowledge save or agent tool write, a person's send, or the run reply to them — exactly as scheduled triggers capture it; there is no system signing path and no local identity fallback. `knowledge.embed` and `message.embed` jobs whose origin has none (backfills, the message sweep, agent notices) skip the provider call on a signing deployment: knowledge chunks stay lexically searchable, and the message projection is recorded `skipped` with `last_error = uoa_identity_unavailable` instead of dead-lettering. Workflow execution additionally checks queued actor/scope against its durable run and installation. DeepWater enablement fails closed when its adapter URL, Nessie app API key, UOA signing/client settings, or first-party catalog is absent. Integration-managed instances reject generic test, refresh, healthcheck, secret, and delete operations; team enablement is their sole lifecycle path. Personal DeepWater credentials are unsupported. |
| UOA commercial billing boundary | `UOA_BILLING_APP_KEY_NESSIE`, `UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE`, `UOA_BASE_URL` | Nessie's own `uoa_app_` customer-lifecycle key bound in UOA to the `nessie` service, exact actor issuer/audience/key, public half of the dedicated RS256 actor key, and `https://nessie.works` return origin. The app key and private JWK are separate GitHub Actions secrets. The deploy runner cryptographically validates both before its dependency-free host installer atomically updates the root-readable `.env`; neither may be reused by Ledger or another product. Every credits/add-on read, top-up/automatic-top-up/add-on action, customer-statement, Checkout, Portal, cancellation-preview, cancellation-confirm, and direct-session access-confirmation request carries a fresh 45-second actor JWT for the exact linked UOA user/org/team, with the audience pinned to the exact endpoint path that request hits (derived from the validated request path at the point the request is built, never a hard-coded list). Direct access is confirmed only after direct SSO exchange and before local session issuance; UOA failure blocks login and indirect product use never calls the seam. Nessie fixed-allowlists UOA's action id/path/body and renders UOA's display-ready remaining-credit model; browsers cannot provide upstream paths, action bodies, return URLs, app keys, actor assertions, balances, or commercial calculations. |
| DeepWater research events | `DEEPWATER_EVENTS_SECRET` | Optional. The HMAC-SHA256 key DeepWater signs its research events to Nessie with — DeepWater holds the same value as `NESSIE_EVENTS_SIGNING_SECRET` — 32 to 128 URL-safe characters, distinct from every other key. Installed into the production host `.env` from the GitHub Actions secret of the same name by `infrastructure/compose/set-deepwater-events-secret.sh`, which removes it when the secret is unset; an absent secret never fails the deploy. Unset (or shorter than 32 characters), `POST /api/integrations/deep-water/events` answers 503 `DEEP_WATER_EVENTS_UNCONFIGURED`, DeepWater keeps retrying for up to seven days, and the watch through Ledger serves alone. [Standard](../standards/deepwater.md) |
| DeepTest2 service | `DEEPTEST_APP_KEY`, `NESSIE_DEEPTEST_API_URL` | Optional. `DEEPTEST_APP_KEY` is the `dtk_` key Nessie presents to DeepTest2; DeepTest2 holds only its SHA-256 in `DT_APPS_JSON` with this instance's issuer and JWKS URL. `NESSIE_DEEPTEST_API_URL` is DeepTest2's API origin (`https://api.deeptest.live`), which is also the audience of every delegation. Install both on the production host with `printf '%s\n' "$key" | infrastructure/compose/set-deeptest-app-key.sh`, then recreate `nessie-api` and `nessie-worker`. UOA also needs a confidential-delegation mapping from this instance's UOA domain and product `nessie` to that origin with scope `ai.invoke`. Without both values Dev › DeepTest shows the service as not set up; KYC and the organisation agreement still work because they go to UOA directly. A malformed key, or one reused from another secret, stops startup. |
| DeepSignal MCP on a self-hosted server | `NESSIE_DEEPSIGNAL_MCP_ENABLED` | To start without DeepSignal, set this to `false` on both the API and the worker in `selfHosted` mode and leave `DEEPSIGNAL_MCP_APP_KEY` unset. This lets UOA fetch Nessie's config before it issues `UOA_CLIENT_SECRET`. DeepSignal requests are refused. A configured app key conflicts with this setting. Omit the switch when enabling DeepSignal. The switch has no effect in `hosted` mode. |
| DeepSignal MCP boundary | `DEEPSIGNAL_MCP_APP_KEY` | DeepSignal-issued, Nessie-only `dsk_` application key. Required by default at API and worker startup in hosted/self-hosted modes and installed into the production host `.env` from the same-named GitHub Actions secret. It must differ from every configured secret-bearing environment credential (Ledger/model/billing, UOA signing/client, auth/session, DB, storage, email/admin, provider, push, or webhook credentials) and every encrypted per-org DeepSignal webhook signing secret; API and worker startup validate both boundaries. The user-scoped managed instance stores only this env reference; each outbound chat/history/digest/action request adds exact `ai.invoke` UOA delegation and fresh signed Nessie provenance independently. There is no OAuth or personal-credential fallback. |
| UOA directory webhooks | `UOA_DIRECTORY_WEBHOOK_SECRET` | Dedicated random secret of at least 32 characters, matching UOA’s configured target for `UOA_DOMAIN`. The API receives it from the host-only Compose `.env` through its existing `env_file`; it must stay out of signed public config. Unset returns 404 on the receiver. See [directory events](../standards/uoa-directory-events.md) for registration, signatures and live verification. |
| Auth signing secret | `NESSIE_AUTH_SECRET` | 32-byte hex; signs sessions and bootstrap tokens. It is not an at-rest encryption root. |
| At-rest encryption key ring | `NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION`, `NESSIE_ENCRYPTION_KEY_RING` (JSON object), optional `NESSIE_ENCRYPTION_LEGACY_KEY` | Required outside local mode. The active version selects a distinct root for purpose-bound AES-GCM envelopes across every durable auth-secret store (UOA, connector, mailbox, browser, webhook, dashboard, push, board and executor data). Retain former version entries until the rotation command reports zero conflicts; retain the legacy auth root only for the same migration period. |
| Session TTLs | `NESSIE_AUTH_TOKEN_TTL`, `NESSIE_AUTH_REFRESH_TOKEN_TTL` | optional, seconds; access JWT default 1800 (30 min), rotating refresh cookie default 2592000 (30 days). See [auth spec](../deployment-modes-and-auth-spec/overview.md) |
| Model (chat) | `NESSIE_MODEL_PROVIDER`, `NESSIE_MODEL_BASE_URL`, `NESSIE_MODEL_API_KEY` | Hosted production routes OpenAI-compatible chat through Ledger; direct provider keys are not used by Nessie. A Ledger `NESSIE_MODEL_BASE_URL` always takes its bearer from `NESSIE_MODEL_API_KEY` and never inherits `OPENAI_API_KEY`/`OPENAI_CHAT_API_KEY`; startup fails if a Ledger URL is set with no key at all. |
| Agent avatar images | `NESSIE_LEDGER_IMAGE_PURPOSE_API_ID` | Optional. When set, agent-avatar "Generate with AI" routes image generation through this Ledger **Purpose API** (`/v1/purpose/:id/images/generations`) on `NESSIE_MODEL_BASE_URL`'s Ledger host, so Ledger owns the image provider fallback chain (e.g. Gemini image primary, OpenAI `gpt-image-2` fallback) behind one endpoint. Unset keeps the direct `/v1/openai/images/generations` service route, which fails when OpenAI's key is exhausted. Uses the same `NESSIE_MODEL_API_KEY` bearer and signed identity as chat; the token must hold a grant for that Purpose API. **A portrait that fails says why:** the error names which of the two routes was asked (`Ledger purpose image route <id>` or `Ledger OpenAI service image route`), the HTTP status, Ledger's own error code and a redacted one-line excerpt of its response body, and a run out of time reads as a timeout rather than a refusal. Creation never fails over a picture, so the reason is logged instead: `request.log.warn` on `POST /api/agents` and `[worker.agent-avatar]` in the worker for an agent made in chat. |
| Web search | `NESSIE_LEDGER_SEARCH_PURPOSE_API_ID` | Optional. When set, builtin `web_search` and the search card's pager post to this Ledger **Purpose API** (`/v1/purpose/:id/search`) instead of the single-provider `/v1/serper/search` route, so Ledger walks a priority list of search providers (Serper, SerpAPI, Brave, Perplexity…), spills to the next one on a 429, and answers in its canonical `search.v1` shape. Adding a provider is then a Ledger route change with no Nessie deploy. Uses the same `LEDGER_PROXY_TOKEN` bearer and signed identity; the token must hold a grant for that Purpose API. Unset keeps the Serper route. [Standard](../standards/web-search.md) |
| Model (embeddings) | `NESSIE_EMBEDDING_PROVIDER`, `NESSIE_EMBEDDING_MODEL`, `NESSIE_EMBEDDING_SERVICE_ID`, `NESSIE_EMBEDDING_BASE_URL`, `NESSIE_EMBEDDING_API_KEY` | Optional; every unset field inherits the chat provider, so a deployment that sets none of these embeds exactly as before. Set them when the chat provider serves no embeddings endpoint — DeepSeek does not, and Ledger answers `403 embeddings is not allowed for deepseek`. `NESSIE_EMBEDDING_SERVICE_ID` is the Ledger `/v1/:serviceId/*` segment embeddings are rewritten to; without it the segment defaults to the provider name, which is meaningless for `openai-compatible`. Production uses `openai-compatible` + `jina` + `jina-embeddings-v3`, inheriting the Ledger host and key. **Changing the embedding model is a schema change** — see "Embedding model and vector width" below. |
| Auth providers (SSO) | `nessie.config.json` `auth.providers` | see SSO below |
| Nessie Support | `NESSIE_SUPPORT_TEAM_ID`, `UOA_APP_IDENTIFIER`, `UOA_CONFIG_URL` | `NESSIE_SUPPORT_TEAM_ID` is the id of the Nessie team that answers reports from every team on this install (on Nessie Cloud, UnlikeOtherAI's support team); its `nessie` Clients channel is created on the first report. Unset, agents never offer a report. The offer is also behind the UnlikeOtherAuthenticator feature flag `inline_customer_support`, read from UOA's `/apps/startup` for the App `UOA_APP_IDENTIFIER` with `UOA_CONFIG_URL`; it stays on unless UOA answers `false`. [Standard](../standards/nessie-support.md) |
| Other coding sessions | `UOA_APP_IDENTIFIER`, `UOA_CONFIG_URL` | The UnlikeOtherAuthenticator feature flag `other_coding_sessions` on the same App and endpoint as Nessie Support. Off unless UOA answers `true`: Dev then lists Codex, Claude and terminal sessions beside T3 Code's and offers New session. [Standard](../standards/dev-section.md#other-coding-sessions) |
| Feedback → GitHub | `NESSIE_GITHUB_TOKEN`, `NESSIE_GITHUB_OWNER`, `NESSIE_GITHUB_REPO` | token (repo-scoped PAT) required to file issues from the Feedback section; owner/repo default to `UnlikeOtherAI`/`Nessie`. Without a token, feedback is stored but no issue is created (`status: saved`) |
| Storage backend | `NESSIE_STORAGE_PROVIDER` | `s3` in prod (MinIO); `filesystem` in local dev. **`filesystem` is refused outside `local` mode** and, because it is also the default, a `hosted`/`selfHosted` deployment that sets nothing here fails to start rather than writing uploads to a disk no other container can read — see "Single-host settings refused outside `local`" below |
| Storage endpoint | `NESSIE_STORAGE_ENDPOINT`, `NESSIE_STORAGE_REGION`, `NESSIE_STORAGE_FORCE_PATH_STYLE` | `http://nessie-minio:9000`, `us-east-1`, `true` (path-style is required for MinIO) |
| Storage bucket/creds | `NESSIE_STORAGE_BUCKET`, `NESSIE_STORAGE_ACCESS_KEY_ID`, `NESSIE_STORAGE_SECRET_ACCESS_KEY` | bucket defaults to `nessie`; the key id/secret double as the MinIO root user/password (host `.env`) |
| Max upload size | `NESSIE_MAX_UPLOAD_BYTES` | default `5368709120` (5 GiB); also pins the API multipart limit |
| Public signature pictures | `NESSIE_STORAGE_PUBLIC_ASSET_URL` | **Unset by default.** The base URL at which the bucket's anonymously readable `public/` prefix is served, path-style and including the bucket — e.g. `https://assets.nessie.works/nessie`. Set, saving the email-signature template copies its pictures to `public/email-signature/<org>/<attachment>.<ext>` and emails link pictures too big to ride inline there instead of the API mirror. Requires the edge setup in "Public signature pictures" below; unset, everything stays on the API exactly as before |
| Signed-URL downloads | `NESSIE_STORAGE_PUBLIC_ENDPOINT`, `NESSIE_STORAGE_SIGNED_DOWNLOAD_MIN_BYTES` | **Unset on this deployment, deliberately.** Set the first and a download over the second (default 8 MiB) is answered as a `302` to a short-lived signed URL instead of being piped through the API, which is what otherwise pins a multi-GiB transfer to one instance. It is the store's address *as a browser sees it* and is not derived from `NESSIE_STORAGE_ENDPOINT`: MinIO here is `nessie-minio:9000` on a private Docker network with no ingress, so a signed URL naming it would be unreachable. Setting it also asserts the address answers with an `Access-Control-Allow-Origin` covering the admin origin, because the admin follows the redirect from `fetch()`. Unset, every download is proxied exactly as before |
| Run effort targets | `NESSIE_RUN_BACKSTOP_MAX_TOKENS`, `NESSIE_RUN_BACKSTOP_MAX_TOOL_CALLS`, `NESSIE_RUN_BACKSTOP_MAX_ITERATIONS`, `NESSIE_RUN_BACKSTOP_MAX_WALLCLOCK_MS`, `NESSIE_RUN_BACKSTOP_MAX_COST_CENTS` | optional positive integers, unset by default. Advice only: the smaller of the deployment and agent target feeds one prompt reminder. Nothing stops, is refused or is stored as a limit, and a malformed value is ignored |
| Work idle limit | `NESSIE_WORK_IDLE_LIMIT_MS` | optional positive whole milliseconds; default 1800000 (thirty minutes). A tool call without its own deadline, a streamed model call or a local model's generation ends only after this long with no sign of life, and every sign restarts it. Set it higher for a deployment whose work is slower; there is no lower default. Malformed values fail closed |
| Cache-read token weight | `NESSIE_CACHE_READ_WEIGHT` | optional; fraction of the input-token price a cache-read token counts for against the run token budget when the org has no pricing rows for the model (default `0.25`). With pricing rows the weight is `cacheReadPerMillion / inputPerMillion` and this value is unused |
| Agent instructions advice | `NESSIE_AGENT_CORE_TOKEN_BUDGET` | optional positive whole number; default 2000 estimated tokens. Above it the agent page says the instructions are long. Advice only: a save and every run admit the complete files. |
| Retired: run auto-continuations | `NESSIE_RUN_AUTO_CONTINUATIONS` | ignored since 8 Dec 2026. A non-interactive run continues from its checkpoint for as long as each run makes progress (calls at least one tool); there is no generation count. Remove it from deployment environments. |
| Delegate cap | `NESSIE_MAX_DELEGATES_PER_RUN` | optional; max `delegate` sub-agent calls per run (default `16`) |
| Web Push public key | `NESSIE_WEBPUSH_PUBLIC_KEY` | optional; VAPID public key served to browsers. Enables browser web push when set with the two below. See [web-push.md](../web-push.md) |
| Web Push private key | `NESSIE_WEBPUSH_PRIVATE_KEY` | optional; VAPID private key that signs push JWTs (secret) |
| Web Push subject | `NESSIE_WEBPUSH_SUBJECT` | optional; VAPID subject, a `mailto:`/`https:` operator-contact URI. Generate the trio with `node scripts/generate-vapid-keys.mjs` |
| Connected mailboxes | `NESSIE_MAILBOX_TIMEOUT_MS` | SMTP/IMAP mailboxes people connect themselves. No configuration is required to enable them; this only bounds how long a mail server may take (default 20000 ms). See "Connected mailboxes (SMTP/IMAP)" below. |
| Agent email (SES) | `NESSIE_EMAIL_SES_REGION`, `NESSIE_EMAIL_DOMAIN`, `NESSIE_EMAIL_INBOUND_S3_BUCKET`, `NESSIE_EMAIL_SNS_TOPIC_ARN` (+ optional `NESSIE_EMAIL_SES_ACCESS_KEY_ID`/`_SECRET_ACCESS_KEY`, `NESSIE_EMAIL_INBOUND_S3_PREFIX`, `NESSIE_EMAIL_CONFIGURATION_SET`, `NESSIE_EMAIL_INBOUND_RETENTION_DAYS`, `NESSIE_EMAIL_CUSTOM_DOMAINS`, `NESSIE_AGENT_MAIL_MAX_SENDS_PER_HOUR`, `NESSIE_AGENT_MAIL_MAX_INBOUND_BYTES`) | Hosted agent mailboxes. All four required fields must be present or the feature stays off and names the missing ones; credentials omitted ⇒ the AWS SDK default chain (instance profile / IRSA). Full AWS setup, IAM and operating notes: "Agent email (Amazon SES)" below. |
| Comms Slack client id | `NESSIE_COMMS_SLACK_CLIENT_ID` | optional; Slack app OAuth client id for the Individual Communications Connector. Also read by the API OAuth-start (`oauth-config.ts`) to build the authorize URL |
| Comms Slack client secret | `NESSIE_COMMS_SLACK_CLIENT_SECRET` | optional (secret); Slack app OAuth client secret used for the code→token exchange |
| Comms Slack signing secret | `NESSIE_COMMS_SLACK_SIGNING_SECRET` | optional (secret); Slack Events API request-signing secret (`v0` HMAC). Slack registers only when all three of the above are set |
| Slack posting | `NESSIE_SLACK_POSTING_ENABLED` | optional, `true` or `false`, default `false`. Lets Slack sign-in ask for the `chat:write` user scope and agents post as the person (`slack_message_post`), each post after the person approves its text. Turn it on only after `chat:write` is listed under User Token Scopes in the Slack app registration, because Slack refuses every sign-in that asks for a scope the app does not list. Then set it in the host `.env` (API and worker both read it) and redeploy; people then reconnect Slack. While it is off, the Slack page and its Verified card say posting is not available yet. Order and enforcement: [comms connector → Posting to Slack](../standards/comms-connector.md#posting-to-slack) |
| Comms Google client id | `NESSIE_COMMS_GOOGLE_CLIENT_ID` | optional; Google OAuth client id for the Gmail + Meet connector. Also read by the API OAuth-start |
| Comms Google client secret | `NESSIE_COMMS_GOOGLE_CLIENT_SECRET` | optional (secret); Google OAuth client secret for the code→token exchange. Google and the `google_meet` call provider are configured only when the id + secret are both set |
| Comms Google Pub/Sub topic | `NESSIE_COMMS_GOOGLE_PUBSUB_TOPIC` | optional; fully-qualified `projects/<p>/topics/<t>` for Gmail `users.watch` push notifications. optional events with independent 10-minute recovery polling; configure the authenticated push audience and service account below |
| Gmail push audience | `NESSIE_COMMS_GOOGLE_PUBSUB_AUDIENCE` | exact authenticated push JWT audience, normally `${NESSIE_API_PUBLIC_URL}/api/comms/webhooks/google`; missing means Gmail push fails closed |
| Gmail push service account | `NESSIE_COMMS_GOOGLE_PUBSUB_SERVICE_ACCOUNT` | exact dedicated Pub/Sub push service-account email; API validates signed `email` and `email_verified`; never a downloaded key |
| Comms Microsoft client id | `NESSIE_COMMS_MICROSOFT_CLIENT_ID` | optional; Microsoft Entra OAuth application client id for personal Outlook mail. Enables Microsoft discovery and OAuth start. Register the exact callback `${NESSIE_API_PUBLIC_URL}/api/comms/connections/microsoft/callback` and allow personal or organisational accounts as required. |
| Comms Microsoft client secret | `NESSIE_COMMS_MICROSOFT_CLIENT_SECRET` | optional (secret) for a confidential web-client registration; omit only when the Entra application is deliberately configured as a PKCE public client. API and worker must receive the same registration values. |
| Clients: Facebook & Instagram app | `NESSIE_META_APP_ID`, `NESSIE_META_APP_SECRET` (secret), `NESSIE_META_WEBHOOK_VERIFY_TOKEN` (secret) | optional; the three together turn on Facebook Page and Instagram channels in Clients. The secret also verifies Meta's webhook signature. With some but not all three set, the API and the worker log the missing names and the feature stays off. Register the exact redirect `${NESSIE_API_PUBLIC_URL}/api/comms/meta/callback` and the webhook `${NESSIE_API_PUBLIC_URL}/api/comms/webhooks/meta`. See [Facebook and Instagram in Clients](../clients-facebook-instagram.md) |
| Clients: Facebook Login configuration | `NESSIE_META_LOGIN_CONFIG_ID` | optional; a Facebook Login for Business configuration id. Without it the seven permissions are requested as `scope` |
| Clients: Graph API version | `NESSIE_META_GRAPH_VERSION` | optional; default `v26.0` |
| Clients: Mailchimp import app | `NESSIE_MAILCHIMP_CLIENT_ID`, `NESSIE_MAILCHIMP_CLIENT_SECRET` (secret) | optional; the two together offer Mailchimp in Add contacts › Import. Without them the source is not drawn. Register the exact redirect `${NESSIE_API_PUBLIC_URL}/api/comms/import-sources/mailchimp/callback`. A sign-in lasts one import and its token is erased when the read ends. See [contact lists and import sources](../standards/comms-contact-lists.md#import-sources) |
| Clients: LinkedIn import app | `NESSIE_LINKEDIN_CLIENT_ID`, `NESSIE_LINKEDIN_CLIENT_SECRET` (secret) | optional; the two together add **Connect LinkedIn** to the LinkedIn source, which otherwise takes the export file alone. The app needs LinkedIn’s Member Data Portability API (3rd Party) product, which LinkedIn offers for members in the EU, the EEA and Switzerland. Register the exact redirect `${NESSIE_API_PUBLIC_URL}/api/comms/import-sources/linkedin/callback` |
| Clients: WhatsApp template approval | `NESSIE_WHATSAPP_AWS_REGION`, `NESSIE_WHATSAPP_SNS_TOPIC_ARN`; optional `NESSIE_WHATSAPP_AWS_ACCESS_KEY_ID`, `NESSIE_WHATSAPP_AWS_SECRET_ACCESS_KEY` (secret) | optional; region and topic together turn on Submit for approval through AWS End User Messaging Social and the status events route. Subscribe the topic over HTTPS to `${NESSIE_API_PUBLIC_URL}/api/comms/outreach/whatsapp/events`. The key pair is all or nothing; without it the AWS default chain is used. See [outreach](../standards/outreach.md#whatsapp-approval) |
| Clients: Human Agent window | `NESSIE_META_HUMAN_AGENT_TAG` | optional; `true` lets a person reply for 7 days instead of 24 hours. Set it only after Meta granted the Human Agent feature; an agent's reply never uses it |
| Clients SMS: account | `TWILIO_ACCOUNT_SID` | Optional capability; together with all four settings below enables the SMS provider runtime. Use the account that owns the mobile numbers and regulatory resources. |
| Clients SMS: API key | `TWILIO_API_KEY_SID` | The account's API key SID for server-to-Twilio requests. API and worker receive the same key. |
| Clients SMS: API secret | `TWILIO_API_KEY_SECRET` | Secret for API-key authentication; never a webhook signing token or customer payload. |
| Clients SMS: webhook token | `TWILIO_AUTH_TOKEN` | Secret account Auth Token used only to verify Twilio webhook signatures. An API-key secret cannot substitute for it. |
| Clients SMS: callback origin | `NESSIE_SMS_PUBLIC_ORIGIN` | Exact public HTTPS API origin, for example `https://api.nessie.works`, with no path, query, fragment or embedded credentials. API and worker must agree. |
| Clients SMS: operator organisation | `NESSIE_SMS_OPERATOR_ORGANIZATION_ID` | Optional; the Nessie organisation id (`organizations.id`) of the organisation that owns the Twilio account. Number applications from that organisation answer Twilio's business classification and sub-assignment questions as a direct customer; every other organisation applies as the operator's customer. Unset, every organisation is a customer. Not a secret. See [Clients SMS runtime](#clients-sms-runtime). |
| Clients SMS: business registers | `NESSIE_COMPANIES_HOUSE_API_KEY` (secret) | Optional; the Companies House REST API key (HTTP Basic, the key as username and an empty password, `https://api.company-information.service.gov.uk`) with which a UK registration number on a number application is looked up. Czechia's ARES needs no key. Installed into the production host `.env` for API and worker from the GitHub Actions secret of the same name by `infrastructure/compose/set-companies-house-api-key.sh`, which removes it when the secret is unset; an absent secret never fails the deploy. Unset, UK numbers are simply not looked up. See [Clients SMS runtime](#clients-sms-runtime). |
| Clients SMS and telephone profile: UOA prices and payment | `UOA_SMS_ENTITLEMENT_APP_KEY_NESSIE`, `UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE` (secrets) | Optional; dedicated `uoa_app_` keys for UOA's SMS billing routes, used with the commercial billing boundary above. The entitlement key signs final quotes, quote verification, a number's payment status and prepaid reservations; the customer-lifecycle key starts a number's subscription, the standing incoming hold, an agent's sending grant and UOA-owned personal telephone profile actions. Without them the action that needs one refuses with `UOA_BILLING_UNCONFIGURED`, naming the missing key. |
| Telephone Voice billing runtime | `NESSIE_UOA_VOICE_RUNTIME_APP_KEY` (secret) | Dedicated UOA `VOICE_RUNTIME` app key for Voice grant reads, quotes, reservations, claims, receipts and releases. Human grant creation uses the customer-lifecycle key and a fresh selected-team actor. The machine key alone cannot grant or enable calls. |
| Clients SMS: UOA billing recovery | `UOA_SMS_RUNTIME_APP_KEY_NESSIE` (secret) | Optional; the machine key API and worker use, with no person present, to attach or end a number's billing, read and retire standing holds and grants, and claim, settle or release text charges. Without it buying a number refuses with `BILLING_UNAVAILABLE` and the prepaid controls report billing as unavailable. |
| Telephone verification rate limit | `NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_IP_MAX`, `NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_IP_WINDOW_MS`, `NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_ACCOUNT_MAX`, `NESSIE_RATE_LIMIT_TELEPHONE_VERIFICATION_ACCOUNT_WINDOW_MS` | Optional overrides for code-send attempts; defaults are 30 per IP and 5 per signed-in account in 15 minutes. UOA also enforces its own challenge limits. |
| Jitsi call domain | `NESSIE_JITSI_DOMAIN` | optional; hostname (and optional port) used for server-minted Jitsi links. Defaults to `meet.jit.si`; do not include a scheme or path |
| Call ring timeout | `NESSIE_CALL_RING_TIMEOUT_MS` | optional; delayed durable queue timeout for an unanswered call. Defaults to `45000` (45 seconds). Never implemented with an API-process timer. |
| Active-call expiry | `NESSIE_CALL_MAX_ACTIVE_HOURS` | optional; worker sweep backstop for a call that remains active without an explicit end. Defaults to `8` hours. |

Communications connectors register from env at API and worker startup via
`@nessie/comms-providers`; a provider whose vars are unset simply does not
register, and its sync jobs park cleanly on `ConnectorNotRegisteredError`.
Startup logs one line listing the registered providers (no secrets).

### Clients SMS runtime

SMS phone assets and Clients endpoints use the shared `resolveCommsSmsRuntime`
runtime, separately from individual Communications Connectors. Put the five
SMS settings in the existing host-only
`/srv/nessie/infrastructure/compose/.env` through the operator's approved secret
configuration process. Both `nessie-api` and `nessie-worker` already inherit this
same file through `env_file`; their explicit Compose environments do not override
these keys. No additional secret pass-through or image build argument is needed.
Restart through the normal [redeployment procedure](redeploying.md), rather than
placing credentials in Git, frontend build variables, command output or a config
payload. Hosted legal evidence uses the API and worker's existing shared object
storage configuration.

All five values are required. Missing or invalid configuration leaves SMS
unconfigured; format validation does not establish provider account entitlement.
The runtime reads the names from `SMS_PROVIDER_SETTINGS` in `@nessie/schemas`,
and the API logs one warning at startup when some are set but the set is
incomplete or invalid.
`GET /api/sms/status` reports configured capability separately from quotation
availability. Fresh provider reads still determine inventory, regulatory and
owned-number readiness. Org administrators reach assets and applications through
the Admin menu's Phone numbers row; the selected team's phone-number controls
assign its responsible agent, and inbound messages appear in the existing
Clients inbox.

Without the provider, every SMS administration route answers
`503 SMS_NOT_CONFIGURED` before the organisation-administration check, the
status read answers without probing billing, and the Admin shows one settled
explanation naming the five settings (never their values) and this section. A
team's Phone numbers tab and the Clients Add channel SMS card say only that SMS
is not set up on this server. Setting the values and restarting `nessie-api`
and `nessie-worker` is the whole remedy.

**Who the operator is.** Twilio asks every business number application how the
number is used: by the business itself (`DIRECT_CUSTOMER`, not sub-assigned) or
placed by an independent software vendor in a product it sells to that business
(`INDEPENDENT_SOFTWARE_VENDOR`, sub-assigned). Nobody is asked this in Nessie.
The one structural fact that answers it is whether the applying organisation is
the one that owns the Twilio account, named by
`NESSIE_SMS_OPERATOR_ORGANIZATION_ID` beside the five settings above (API and
worker). Find the id with
`SELECT id FROM organizations WHERE external_org_id = '<UOA organisation id>'`.
An invalid value logs one warning and names no operator. The registration
authority is answered the same way, from the business's registered country.

**Review sweep.** Every ten minutes one worker replica (under the
`sms-application-review-sweep` lock) asks the provider about up to twenty
applications still under review (`pending`, `reviewing` or `provisional`, with
a bundle, not cancelled) that nobody checked in the last ten minutes, oldest
check first (`sweepSmsApplicationReviews` in `@nessie/team-admin`). Each is the
same sync as the application page's Check status (`syncSmsApplicationStatus`):
it records the provider's status, validity and check time and, for anything but
an approval, fences the application's numbers. One that fails is logged with its
id and the pass goes on. It runs only where the SMS provider is configured; the
application page keeps its own once-a-minute check while it is open. A decision it records (approved,
rejected or expired) puts one alert in the submitter's bell, as Check status and
the provider's callback do ([user alerts](../standards/user-alerts.md#sms-application-decisions)).

**Business registers.** While a person fills in a number application, the
admin asks `GET /api/sms/registers/:country/:number` (organisation owners and
admins, like every SMS administration read) once typing pauses. The one adapter
per country lives in `@nessie/team-admin` `sms-business-registers.ts` and dials
out through `safeFetch` with redirects refused: Czechia reads ARES
(`ares.gov.cz`, public, no key, about 500 requests a minute), and the United
Kingdom reads Companies House when `NESSIE_COMPANIES_HOUSE_API_KEY` is set (600
requests per five minutes per key; the production key is restricted to the
production host's IP, so a local or CI server never has a working one). Only an
active company that answers for exactly the number asked counts as a match; its
legal name, legal form (company, partnership or sole trader, from ARES
`pravniForma` or the Companies House company type) and registered office prefill
the application, all editable. No
match, a country without an adapter, an unset key and any failure answer
`{ match: null }`, and the admin shows nothing. Nothing from a register is
stored except what the person then saves, and no officer or personal data is
read. Tests inject the transport and never call either register.

The exact signed callback paths are `/api/comms/webhooks/sms/inbound` (immutable
allocation query), `/api/comms/webhooks/sms/status` (persisted send query), and
`/api/comms/webhooks/sms/regulatory`. Number/service configuration and application
submission generate the complete callback URLs; an untrusted forwarded origin
is never used for signature validation. Do not configure all allocated numbers
with an unversioned generic inbound URL.

Telephone call-progress callbacks use the same configured Twilio account and
public API origin at `/api/voice/telephone/status?callId=<call UUID>`. The API
validates Twilio's signature and account, then records only an existing call's
sequenced status. The selected team's Calls responder configures the number's
VoiceUrl separately from its SMS webhook. Outbound requests attach the status
callback to the admitted call. Calling also requires a live UOA Voice grant,
reservation and Ledger audio entitlement; an SMS number alone does not enable it.

Only documented SMS-capable mobile inventory is supported. Live regulatory
requirements and same-business legal addresses/evidence govern acquisition.
Documented GB/CZ/DE domestic long-code registration rules are distinct from
destination/carrier compatibility and account permissions. No generic hosted
identity or QR capability is enabled; geo-permission mutation and Advanced
Opt-Out retain their documented Console-only disposition.

The supported UOA SMS customer quotation/rating contract is not yet available.
Final quotation, outbound financial admission and destination entitlement remain
explicit injected service boundaries with no production default or substitute
environment price table. Acquisition and sends that need those authorities
refuse honestly; configured country, application, evidence and owned-number
management remain reachable. Nessie does not calculate customer prices, choose
an ad hoc FX policy or introduce tariff/subscription administration. See the
[production provider ledger](../testing/clients-sms-production-provider.md) for
official sources, recovery semantics and verification limits.

### Fault reporting

Self-hosted services send no Sentry events with the default empty DSNs.
Choose a destination per surface and set only the values you want to enable.
The browser values are baked into static assets, so change them before
rebuilding. Server values are read when the process starts.

| Surface | Destination | Release and environment |
| --- | --- | --- |
| API | `NESSIE_API_SENTRY_DSN` | `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT` |
| Worker | `NESSIE_WORKER_SENTRY_DSN` | `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT` |
| Push gateway | `NESSIE_GATEWAY_SENTRY_DSN` | `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT` |
| Admin browser bundle | `VITE_SENTRY_DSN` | `VITE_SENTRY_RELEASE`, `VITE_SENTRY_ENVIRONMENT` |
| Public website bundle | `VITE_WEB_SENTRY_DSN` | `VITE_SENTRY_RELEASE`, `VITE_SENTRY_ENVIRONMENT` |
| CLI process | `NESSIE_CLI_SENTRY_DSN` | `SENTRY_RELEASE`, `SENTRY_ENVIRONMENT` |
| Desktop native reporter | `NESSIE_DESKTOP_SENTRY_DSN` | Desktop bundle version. Environment follows the native build mode. |
| Mobile JavaScript reporter | `EXPO_PUBLIC_SENTRY_DSN` | Application ID, version and build number. Environment follows the Expo build mode. |
| Executor Node runtime | `NESSIE_EXECUTOR_SENTRY_DSN` | Fixed `nessie-executor` release and `production` environment. |

Put runtime settings and manual Compose build arguments in the host-only
`infrastructure/compose/.env`. Use the built revision for the release and a
deployment label such as `production` for the environment. The Node reporter
falls back to `NODE_ENV` when `SENTRY_ENVIRONMENT` is unset. Production Compose
uses the API, worker and gateway DSNs listed above. Existing API and worker
installations may retain `NESSIE_SERVER_SENTRY_DSN` as their fallback.
Set each destination explicitly and leave the others empty to enable only the
reporters you want. Outside production Compose, the Node DSN resolver still
accepts the shared `NESSIE_SENTRY_DSN` and `SENTRY_DSN` environment variables
if no valid service-specific DSN is configured.

For manual admin builds, migrate the old `NESSIE_SENTRY_DSN` setting in the
host `.env` to `VITE_SENTRY_DSN`, then rebuild the admin image. The legacy
name remains a fallback for that build argument in production Compose.

Hosted browser images take the admin DSN from the `NESSIE_SENTRY_DSN` GitHub
Actions secret and the web DSN from `NESSIE_WEB_SENTRY_DSN`. Both are public
ingestion addresses once built into the browser bundle. The nginx policies
allow the exact EU Sentry ingestion origin used by Nessie Cloud. To use a
different ingestion origin, update the corresponding nginx `connect-src`
policy before building.

The CLI and executor runtime opt in independently of server reporting. Desktop can receive its
DSN at build time or when launched. A runtime value takes precedence, and an
empty or invalid runtime value disables its native reporter. Mobile reads
`EXPO_PUBLIC_SENTRY_DSN` at bundle time. See [mobile crash reporting](../running-the-apps/mobile.md#native-crash-reporting-prerequisite)
for how the mobile reporters share coverage. An embedded worker uses the API
process's reporter. Set the worker DSN on a standalone worker.

Nessie's shared reporters rebuild Sentry events from an allowlist of diagnostic
fields, such as a fault code, error class, release, route template, or
sanitized code location. Reports exclude raw error messages, conversation
content, requests and headers, secrets and tokens, account names and email
addresses, and absolute local paths. Call sites must supply fixed diagnostic
codes and templates. Default SDK integrations, breadcrumbs and tracing are
disabled in the shared browser and Node reporters.

The shared reporters discard known noise such as expected client status codes,
aborts, and extension faults. The browser reporter deduplicates and defaults
to ten reports per page. The Node reporter defaults to 30 nonfatal reports per
process per minute and suppresses repeat fingerprints within 60 seconds. Fatal
reports bypass that limiter and can flush before exit. These limits apply per
reporter, so set Sentry project quotas for fleet-wide limits.

See [build and release](../standards/build-and-release.md#hosted-admin-diagnostics)
for private source maps and native symbols, and [mobile crash reporting](../running-the-apps/mobile.md#native-crash-reporting-prerequisite)
for native collection.

### At-rest encryption rotation

This is a deliberate **machine-only operator maintenance capability**; it has no
customer UI. Its executable entry point is:

```sh
pnpm --filter @nessie/api rotate:at-rest-secrets [--batch-size 1..1000]
```

It authenticates and conditionally rewrites every durable encrypted-at-rest
store: UOA refresh credentials, `mcp_oauth_secret` OAuth/MCP/push/browser and
dashboard references, product webhook secrets, board-source credentials and
webhook secrets, communications credentials, temporary Clients import staging,
mailbox passwords, cloud-browser
session capabilities, team database role passwords, executor command
payloads/results, and crash-resume checkpoints for runs and inline workers. It prints only a
per-store `{rotated, conflicts}` report, never plaintext or root material. A
conflict exits `2`; authentication/configuration failure exits `1`. There is no
dry run because the report is a verified result of authenticated conditional
writes, and a rerun is safe.

Import staging is included while its `stagingCiphertext` is non-null, even
before an expired batch is swept. Its authenticated purpose is
`comms.customer-import.<batch id>`. The conditional ciphertext update preserves
a concurrent preview write or cancellation; the 24-hour retention limit does
not exempt staging from rotation before retiring a root.

The `run_checkpoints` and `run_worker_contexts` counts cover every stored
crash state. The command authenticates each sealed archive for its run and,
for an inline worker, its worker key. It also seals legacy inline JSON and
gzip archives. A concurrent save or clear wins and counts as a conflict.
The command preserves continuation notes, execution fences and worker byte
counts. Use the rotation command from the checkpoint-aware release and check
that both counts appear before retiring a root. See the
[worker cutover and rollback procedure](upgrade-paths.md#sealed-crash-checkpoints).

Follow this exact sequence: deploy API and worker with the old and new roots in
`NESSIE_ENCRYPTION_KEY_RING`, with
`NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION` selecting the new opaque label; run the
command; verify zero failures and zero conflicts (rerun after concurrent writes
until conflicts are zero); then remove the old ring entry. For legacy ciphertext,
also retain the old `NESSIE_AUTH_SECRET` only as
`NESSIE_ENCRYPTION_LEGACY_KEY` through that verification, then remove it. The
three credential `key_version` columns are string metadata mirrors of the
authenticated envelope, updated in the same write; they never choose a key.
Removing a retained root early fails closed for its remaining ciphertext; it
does not fall back to a signing key or another purpose.

### Single-host settings refused outside `local`

Three capabilities only work while one process owns the machine's disk. Nessie
runs the API and the worker as separate containers even at one host, and as N
copies of each when it scales, so all three are **refused** in `hosted` and
`selfHosted` mode. Each refusal names the setting, the mode, and what to use
instead. `local` keeps all three: there the API runs the worker embedded in its
own process. The rule and its wording live in
`packages/config/src/local-only.ts`; the reasoning is
[horizontal-scaling/overview.md](../standards/horizontal-scaling/overview.md) invariant 7.

| Capability | Refused where | What to do instead |
|---|---|---|
| `NESSIE_STORAGE_PROVIDER=filesystem` — and it is the **default**, so a deployment that sets nothing is refused too | `loadConfig`, so the API and the worker both **fail to start** | `NESSIE_STORAGE_PROVIDER=s3` with `NESSIE_STORAGE_BUCKET`, `NESSIE_STORAGE_ENDPOINT`, `NESSIE_STORAGE_ACCESS_KEY_ID` and `NESSIE_STORAGE_SECRET_ACCESS_KEY`, plus `NESSIE_STORAGE_REGION` and `NESSIE_STORAGE_FORCE_PATH_STYLE=true` for MinIO (which is what production runs) |
| Execution environment templates with provider `docker` | The worker's provider chokepoint. Provisioning fails loudly and the runner probe records the provider `offline` with the same reason. **Terminating is never refused**, so an operator who mounted the Docker socket can still drain containers an upgrade would otherwise strand. Creating such a template still succeeds — it is simply inert | Create templates with provider `gcloud`, then terminate whatever `docker` already provisioned and confirm on the host whose daemon started each container that it is gone |
| The `file_read` / `file_write` / `file_glob` builtin tools | The worker's builtin dispatcher, as a failed tool result the agent can read and act on | Reach files through the knowledge base or an MCP server every worker can call |

An upgrade that trips the first one is a start-up failure with the full
sentence on stderr, not a degraded boot. If a self-hosted install genuinely was
storing uploads on local disk, copy that directory into the bucket before
changing the variable — nothing migrates it.

### Team databases (Tables)

Each team's tables live in a Postgres database of its own, created the first
time the team makes a table or starts an import
([team tables](../standards/team-tables.md)). A default install and production
need no new setting: team databases are created beside the main one. The API
and the worker read the same settings through `@nessie/config`
(`packages/config/src/team-data-config.ts`); a malformed value stops startup,
and no error repeats a value, because an admin address carries a password.

| Setting | Default | Meaning |
|---------|---------|---------|
| `NESSIE_TEAM_DATA` | on | Exactly `on` or `off`. `off` hides the Tables section, answers `not_available` on every `/api/tables` route, withholds the `table_*` agent tools from every run and the `nessie_table_*` MCP tools from every listing (a call that reaches one anyway answers that Tables are not available), and stops the daily purge. Any other value stops startup |
| `NESSIE_TEAM_DATA_SERVERS` | unset | Optional JSON array, `[{"key":"primary","adminUrl":"postgres://…/postgres"}]`, 1 to 64 servers with distinct keys (`[a-z][a-z0-9_-]{0,39}`). Each `adminUrl` is a `postgres://` or `postgresql://` address whose role may create roles and databases. Unset: one server, `primary`, at `DATABASE_URL` with the database name replaced by `postgres`. It carries passwords, so keep it with the other secrets in the host environment |
| `NESSIE_TEAM_DATA_NEW_ON` | `primary` | The server key new team databases are created on. Must name a server in the list |
| `NESSIE_TEAM_DATA_POOL_MAX` | `3` | Team connections one process may hold at once, across every team (1 to 64). Add it to the connection sum in [request timing](request-timing.md#connection-pool-size) |
| `NESSIE_TEAM_DATA_MAX_TABLES` | `200` | Tables per team |
| `NESSIE_TEAM_DATA_MAX_COLUMNS` | `300` | Columns per table, at most 1,600 |
| `NESSIE_TEAM_DATA_MAX_ROWS` | `250000` | Rows per table. Team tables have no column indexes; raise this only with that in mind |
| `NESSIE_TEAM_DATA_MAX_BYTES` | `2147483648` (2 GiB) | Size of one team database; past it writes are refused and deletes still work |

The admin role must be able to create roles and databases. Production's
`nessie` role is the cluster superuser, so it can. Each team role's password
is sealed with the encryption key ring and re-sealed by the at-rest rotation
below. Backups: [operations](operations.md#team-databases).

### Graceful shutdown and health probes

Three endpoints, three different questions. Point each probe at the right one.

| Endpoint | Question | Fails (503) when |
|----------|----------|------------------|
| `GET /api/health` | Is this process alive? | It has begun draining (`status: "draining"`). Nothing else. |
| `GET /api/health/ready` | May this replica take new requests? | Its `SELECT 1` fails, or it is draining. |
| `GET /api/ops/health` | How is the deployment doing? | Never — it is a super-admin **report** (worker heartbeats, queue depth, dead jobs, rate-limiter counters), not a probe. |

**Point the load balancer at `/api/health/ready`.** Worker heartbeats
deliberately do not gate it. They used to, which meant a worker outage — or an
ordinary worker deploy — would 503 every API replica at once and empty the
pool, taking the product down over a subsystem the API does not need in order
to answer a request. That signal now lives only on `/api/ops/health`, where a
person reads it.

On `SIGTERM`/`SIGINT` the API drains rather than dying where it stands:

1. readiness flips to 503, so the load balancer stops sending new work;
2. every SSE stream gets a final `retry: 2000` + `event: shutdown` frame and is
   ended, and every WebSocket is closed with code `1012` ("service restart") —
   clients reconnect to a surviving replica in about a second instead of
   waiting out a full backoff on a reset socket. Fastify will not do this
   itself: `forceCloseConnections` defaults to `'idle'`, and an open stream is
   an in-flight request, so `close()` alone would wait for a client that may
   never hang up;
3. `app.close()` runs the shutdown hooks — LISTEN client, pools, Prisma,
   maintenance timers, and in `local` mode the embedded worker;
4. exit `0`. A drain still unfinished after `NESSIE_SHUTDOWN_TIMEOUT_MS`
   (default 25 s) exits `1`, so a wedged shutdown shows up as a non-zero exit
   instead of a silent SIGKILL.

The push gateway does the same, minus step 2 (it holds no client connections):
its `app.close()` is what ends the APNs HTTP/2 session with a GOAWAY, and
without it every deploy dropped the dead-token verdicts still in flight.

Both processes handle the signal only when started as the main module, so an
embedder keeps its own signal handling.

### Google scopes, capabilities and verification tiers

Each deployment registers its **own** Google Cloud OAuth client, so the
verification burden is yours, not Nessie's. Which scopes a connection may ask
for is declared in `packages/schemas/src/google-capabilities.ts`; Personal →
Google (`/settings/google`) renders that catalog, connects an account with all
or only the selected permissions, and its account page's Permissions section
grants one capability at a time without reconnecting.

Google sorts the relevant scopes into tiers, and the tier decides the review:

| Capability | Scope | Tier |
|---|---|---|
| `gmail.read` | `gmail.readonly` | restricted |
| `gmail.compose` | `gmail.compose` | restricted |
| `gmail.modify` | `gmail.modify` | restricted |
| `gmail.send` | `gmail.send` | sensitive |
| `calendar.read` / `calendar.freebusy` / `calendar.write` | `calendar.readonly` / `calendar.freebusy` / `calendar.events` | sensitive |
| `meet.create` | `meetings.space.created` | sensitive |
| `contacts.read` | `contacts.readonly`, `directory.readonly` | sensitive |

**Restricted** scopes require Google's CASA security assessment for a *public*
OAuth client. The internal-use exception is narrower than "we self-host": it
applies only when every user belongs to the **same** Team/Cloud Identity
organization, the Cloud project is owned by that organization, **and** the
consent screen is set to **Internal**. A deployment serving users outside one
Team org needs the assessment before it can ask for `gmail.readonly` or
`gmail.compose`. Sending alone (`gmail.send`) is only *sensitive*, so a
send-only deployment avoids the assessment entirely.

Re-confirm these tiers against Google's current OAuth verification FAQ before
enabling a capability; Google moves scopes between tiers.

Two consequences worth knowing operationally:

- **Google cannot revoke one scope.** `/revoke` ends the whole grant. Removing
  a single capability is therefore a *local* block, enforced when a tool asks
  for a credential; the connection still holds the scope at Google until the
  person disconnects.
- **A person can decline individual scopes** on the consent screen. Nessie
  stores what Google returned, so a partially-granted connection shows the
  refused capability as "Declined at Google" rather than silently behaving as
  though it were granted.

### Google Meet link setup

Google Meet link minting uses the existing per-user Google communications OAuth
connection. Before offering `google_meet` as a team's call provider:

1. Select the Google Cloud project that owns the configured OAuth client and
   enable the Meet REST API:

   ```sh
   gcloud config set project <project-id>
   gcloud services enable meet.googleapis.com
   ```

2. In Google Cloud Console, update the OAuth consent screen to declare
   `https://www.googleapis.com/auth/meetings.space.created`. Google classifies
   this as a Sensitive scope; it permits managing Meet spaces this application
   created, not only creating them. Complete Google's production verification
   before deployment.
3. Keep the existing web OAuth client and callback URI, and configure its id and
   secret through `NESSIE_COMMS_GOOGLE_CLIENT_ID` and
   `NESSIE_COMMS_GOOGLE_CLIENT_SECRET`. Consent-screen and external web-client
   management are Console steps; `gcloud` does not expose a general API for
   them.
4. Put an external consent screen into **In production** status. Testing mode is
   capped at 100 test users and its refresh tokens expire after seven days.

New and reauthorized Google connections request the Meet scope incrementally
with `include_granted_scopes=true`. Existing connections that lack it receive a
typed `MEET_SCOPE_MISSING` refusal and must be reauthorized; Nessie never
silently widens a user's grant.

### Object storage (MinIO)

File uploads — chat attachments, avatars/logos, and knowledge-base **file nodes**
+ **page attachments** — are stored in object storage through the single
`@nessie/runtime` `FileService`. Production runs a dedicated `nessie-minio`
container on the `db` network (the shared host has no S3); `nessie-minio-setup`
creates the bucket on each deploy. Set `NESSIE_STORAGE_ACCESS_KEY_ID` /
`NESSIE_STORAGE_SECRET_ACCESS_KEY` (and optionally `NESSIE_STORAGE_BUCKET`) in the
host `.env` — they are the MinIO root credentials and the app's S3 credentials.
The Compose server image is pinned to
`quay.io/minio/minio:RELEASE.2025-07-23T15-54-02Z`, with its bucket-setup client
pinned to `quay.io/minio/mc:RELEASE.2025-07-21T05-28-08Z`; do not switch either
back to the withdrawn Docker Hub `minio/*:latest` tags. Local dev keeps
`filesystem` (zero setup); to exercise the S3 path locally, run a MinIO container
and set the `NESSIE_STORAGE_*` vars.

CI's multi-instance smoke uses those same MinIO and client versions as official
GitHub release binaries, with SHA-256 hashes pinned in `.github/workflows/ci.yml`.
Quay began refusing anonymous pulls of the pinned images; the smoke fixture
extracts the server's Debian package in runner-temporary storage, verifies health
and creates its shared bucket before either API starts. Production Compose is
independent of this disposable test fixture.

Uploads that can be previewed also get a small WebP **thumbnail** stored beside
the original (`<key>.thumb.webp`) so chat feeds never transfer a full-resolution
file to paint a preview. Raster images are thumbnailed inline at upload; PDFs and
awkward image formats go through the `attachment.thumbnail` worker job. PDF first
pages are rasterized by **`@hyzyla/pdfium`**, a pure-WebAssembly build of PDFium:
it needs **no system packages and no per-architecture native binaries**, so the
`Dockerfile.app` image is unchanged and stays architecture-independent. Keep it
that way — a native PDF or video renderer would add hundreds of megabytes per
architecture, and the GPL/AGPL options (MuPDF, Poppler, ffmpeg) are not
licence-compatible with this product. No new environment variables.

Every store/delete updates the `storage_usage_events` ledger, so per-org/team/
space/uploader usage is always known; thumbnails are quota-gated with their
original and write their own `store.thumbnail` / `delete.thumbnail` events, so
usage stays an exact sum. A per-scope cap (`Budget.storageLimitBytes`)
blocks uploads (HTTP 507) when exceeded. The cap is set in the admin **Budgets**
screen ("Storage cap (GB)") alongside spend caps, and current usage shows in the
knowledge-base header. `MinIO` data lives in the `nessie_miniodata` volume — back
it up alongside `nessie_pgdata`.

### Public signature pictures

Email-signature pictures over the inline limit
([email signatures](../standards/email-signatures.md)) can be served straight
from MinIO instead of through the API. Off by default; turning it on takes
three steps, in this order:

1. **Bucket policy — in the repo.** `nessie-minio-setup` runs
   `mc anonymous set download "local/<bucket>/public"` on every deploy:
   anonymous GET on the `public/` prefix only, nothing else in the bucket.
   Only `FileService.publishPublicObject` writes there. `nessie-minio` also
   joins the `edge` network (alias `nessie-minio`) so Caddy can reach it.
2. **Edge — on the host.** Add a DNS record and a Caddy site block. DNS
   (Cloudflare, `nessie.works` zone): `A assets` → `178.105.82.46`, DNS only
   (grey cloud), like the other product hosts. Caddy
   (`/srv/infra/caddy/Caddyfile`, backed up, `caddy validate`, then
   `caddy reload`):

   ```caddyfile
   assets.nessie.works {
   	tls force_automate {
   		key_type p256
   	}
   	@public_read {
   		method GET HEAD
   		path /nessie/public/*
   	}
   	handle @public_read {
   		reverse_proxy nessie-minio:9000 {
   			header_up Host nessie-minio:9000
   			header_down -Server
   			header_down -X-Amz-Request-Id
   			header_down -X-Amz-Id-2
   		}
   		header X-Content-Type-Options nosniff
   	}
   	handle {
   		respond "Not found" 404
   	}
   }
   ```

   Replace `nessie` in the path if `NESSIE_STORAGE_BUCKET` differs. The
   `tls force_automate { key_type p256 }` stanza is required because
   `*.nessie.works` covers this label too
   ([team hosts](../standards/team-hosts.md)); `assets` is already in
   `PRODUCT_RESERVED_LABELS`, and it also belongs in UOA's `reserved_labels`
   and in `infrastructure/edge/tenant-hosts-probe.sh`'s host list before the
   edge's Caddy next moves. Only GET and HEAD under `/<bucket>/public/` reach
   MinIO; listing the bucket, any other key, and every write answer 404 at the
   edge. Check it: a published picture's URL answers `200` with its image type,
   `https://assets.nessie.works/nessie/` and
   `https://assets.nessie.works/nessie/<org>/<any key>` answer `404`.
3. **Variable.** Set `NESSIE_STORAGE_PUBLIC_ASSET_URL=https://assets.nessie.works/nessie`
   in the host `.env` (Compose passes it to the API and the worker) and
   redeploy. Existing templates keep linking the API mirror until an admin
   saves the signature once, which publishes its pictures.

Public copies are stored bytes: each writes a `store.public` usage event and
its removal a `delete.public` one, at organisation scope, quota-gated like any
upload. Unsetting the variable again sends emails back to the API mirror;
copies already made stay until the template drops their pictures.

**The store's permissions are checked, not assumed.** Saving the template
writes each copy and then fetches it back anonymously at
`NESSIE_STORAGE_PUBLIC_ASSET_URL/<key>` — exactly as a recipient's mail app
will. Only a copy that answers `200`, with an image type and its exact size, is
ever linked. A store that refuses the write (`[email-signature] public copy
failed`) or the anonymous read (`[email-signature] public copies are not
anonymously readable`) is logged as an error and the save still succeeds:
every picture keeps the API mirror link, which always works, and the copies
that could not be read are removed. So a wrong bucket policy never puts a
broken picture into an email; fix the store and save the signature again.

#### On Amazon S3 instead of MinIO

The code is the same — the S3 backend writes the public copy with its
`Content-Type` and `Cache-Control` and **no ACL**, so it works with S3's
default *Bucket owner enforced* object ownership (ACLs disabled). What differs
is who may read `public/`, because S3 turns **Block Public Access** on for
every new bucket and the MinIO `mc anonymous set download` line has no S3
equivalent:

- **Recommended — CloudFront with Origin Access Control.** Deploy
  `infrastructure/aws/public-assets.yaml` with the bucket's name (and,
  optionally, a custom hostname plus a us-east-1 ACM certificate). It adds a
  distribution that reads the bucket as a service and a bucket-policy
  statement letting *that distribution only* `s3:GetObject` on `public/*`. All
  four Block Public Access settings stay on, and every key outside `public/`
  still answers `403`. Set `NESSIE_STORAGE_PUBLIC_ASSET_URL` to the stack's
  `PublicAssetUrl` output — the CloudFront address, **with no bucket in the
  path** (unlike the MinIO value). `AWS::S3::BucketPolicy` replaces an existing
  policy, so merge the statement by hand into a bucket that already has one.
- **Alternative — a public bucket policy.** Turn off the bucket's
  `BlockPublicPolicy` and `RestrictPublicBuckets` (and the account-level ones,
  if set) and attach `{"Effect":"Allow","Principal":"*","Action":"s3:GetObject",
  "Resource":"arn:aws:s3:::<bucket>/public/*"}`. The base URL is then
  `https://<bucket>.s3.<region>.amazonaws.com`. Prefer CloudFront: this one
  depends on account-wide settings someone else may tighten later — which the
  read-back check would catch, but only at the next save.
- **The application's IAM principal** needs `s3:PutObject`, `s3:GetObject` and
  `s3:DeleteObject` on `arn:aws:s3:::<bucket>/*` (its uploads already need
  them; a policy narrowed to other prefixes must add `public/*`). It needs no
  `s3:PutObjectAcl` and no `s3:PutBucketPolicy`.
- **Verify after switching:** save the company signature once, then check
  the API log for either error above; a clean save means every copy was read
  back anonymously and is now linked.

### Agent email (Amazon SES)

Hosted agent mailboxes give each agent its own address (`{mailboxId}@agent.nessie.works`,
under the `agent.` subdomain of `NESSIE_EMAIL_DOMAIN`).
Amazon SES is integrated **directly** — the deployment's own account sends and
receives, so an address is unique per deployment and there is no intermediary
service.

The feature is **off unless configured**, and partial configuration is named
rather than degraded: the mailbox read answers that email is unavailable, the
agent's Email section (its page's Access tab) says so, the inbound route answers `503`, and the worker logs
`[worker.agent-email] disabled` at boot and registers no handlers. Required:
`NESSIE_EMAIL_SES_REGION`, `NESSIE_EMAIL_DOMAIN`,
`NESSIE_EMAIL_INBOUND_S3_BUCKET`, `NESSIE_EMAIL_SNS_TOPIC_ARN`. Credentials are
optional — omit them to use the AWS SDK default chain (instance profile / IRSA).

**Authoritative guide: [docs/agent-email.md](../agent-email.md)** — the full AWS
click-path and CLI (domain + DKIM, MX, the receipt rule into S3 + SNS, the
configuration set, IAM, self-subscription), every environment variable,
verification commands, and the operating rules that matter in production
(deployment-wide suppression, why an ambiguous send is never retried, and why a
deleted address is retired permanently).

### Connected mailboxes (SMTP/IMAP)

The other half of agent email needs **no deployment configuration at all**: a
person or a team connects a mailbox that already exists, the provider keeps the
mail, and nothing is stored here but a password sealed with the purpose-bound
at-rest encryption key ring and an audit trail. The only setting is
`NESSIE_MAILBOX_TIMEOUT_MS` (default
`20000`), which bounds how long a mail server may take per read.

The address-first discovery route uses the reviewed provider registry, MX
fingerprints, secure mail/JMAP/Exchange-Online SRV records, and domain-owned
HTTPS autoconfiguration. It never receives a password. Its HTTPS requests use
the shared SSRF-safe pinned transport, same-origin redirect policy, a 64 KiB
response cap, and a three-second shared deadline. JMAP is detected but is not a
runtime connector yet; unknown, contradictory, or uncorroborated external SRV
results go to Advanced settings instead of becoming a credential destination.
Google and Microsoft discovery offer OAuth only when their connector
registration above is present. Apple third-party authorization is not
registered by Nessie today, so iCloud uses its reviewed app-specific-password
IMAP/SMTP path.

Worth knowing when locking a network down: the API and the worker open raw TCP
connections to the IMAP and SMTP hosts people configure — always over TLS, and
always to an address vetted against the same private-range rules as HTTP egress.
Guide: [docs/connected-mailboxes.md](../connected-mailboxes.md).

### MCP OAuth secret store

`packages/mcp-manage/src/mcp-oauth-secret-store.ts` provides a persistent,
AES-256-GCM-encrypted Postgres-backed `SecretStore` (table `mcp_oauth_secret`,
under the deployment's versioned at-rest encryption key ring). The API requires this in production — the MCP
route registrar refuses to boot with the in-memory stub under
`NODE_ENV=production`. The same resolver is wired into API and worker dispatch,
so an authorized connector receives its decrypted credential only at the
provider boundary.

User-authored MCP connectors are limited to HTTP/SSE remote endpoints. The API
and worker reject stdio process execution from catalog or instance data, and
MCP endpoint plus OAuth authorization/token URLs must pass the shared SSRF guard
before save or use. Private, local, link-local, and metadata-network targets
should be exposed through remote MCP runners instead of direct cloud callbacks.

### Project board sources (Jira, Linear, Trello, GitHub)

GitHub repository boards use Open, In Progress and Closed. The reserved
`in-progress` label puts an open issue in In Progress; closed issues always
render in Closed. Moving a ticket in Nessie updates the GitHub state and adds or
removes that label, creating its definition on first use. Closing an issue on
GitHub leaves any progress label unchanged. New repository sources use read/write
mode; existing read-only choices remain explicit. Dedicated repository boards
initialize these three columns automatically; mixed boards keep their layout.
Versioned history recovery repairs existing mirrors without rewinding either
sync clock or dropping the saved comment page.


A project's boards can mirror work from another system
([the design](../plans/2026-09-05-project-boards-external-sources-and-custom-fields/overview.md)).
People connect their own accounts inside Board settings → Connected sources.
Linear and GitHub accept personal tokens without a deployment OAuth app.

**Linear needs nothing here.** Its adapter offers a personal API key, which a
person creates in their own Linear account and pastes into Board settings → Connected sources, so it is registered on every deployment. Setting
`NESSIE_BOARD_LINEAR_CLIENT_ID` / `_SECRET` adds *sign in with Linear* beside
the key; it does not gate Linear being available.

**GitHub also needs no deployment app.** The dialog accepts a personal access
token, verifies it using `GET https://api.github.com/user`, and stores it through
the existing encrypted connection path. A classic token can use `repo`,
`read:project` and `read:org`; repository hooks additionally need `admin:repo_hook`.
Without hook permission the existing periodic sync remains available. Token
scopes are not inferred from the account response; provider operations enforce
the actual grants. See [GitHub authentication](https://docs.github.com/en/rest/authentication/authenticating-to-the-rest-api).

**A provider that can only be signed in to, and has no credentials here, is not
registered.** Jira and Trello are absent from the connect picker rather
than offered and broken, and any queued job naming one parks with
`PROVIDER_NOT_CONFIGURED` instead of failing in a way that reads like an outage.
Configuring one is the only thing that turns it on — there is no
per-organisation switch. Asking for a sign-in on a provider registered without
an app is refused by name, `PROVIDER_OAUTH_NOT_CONFIGURED`.

| Variable | Provider | Where it comes from |
| --- | --- | --- |
| `NESSIE_BOARD_LINEAR_CLIENT_ID` / `_SECRET` | Linear | **Optional.** An OAuth application in Linear's workspace settings, to offer *sign in with Linear* as well as the API key. Redirect URI: `<NESSIE_API_PUBLIC_URL>/api/board-sources/connections/linear/callback` |
| `NESSIE_BOARD_LINEAR_WEBHOOK_SECRET` | Linear | **Optional, and rarely needed.** The signing secret of an *app-level* webhook, for a deployment that configured one on its OAuth app. A source registers its own webhook first (below), which needs nothing here. |
| `NESSIE_BOARD_JIRA_CLIENT_ID` / `_SECRET` | Jira Cloud | An OAuth 2.0 (3LO) app in the Atlassian developer console, with `read:jira-work write:jira-work read:jira-user offline_access`. Same callback path with `/jira/`. |
| `NESSIE_BOARD_GITHUB_CLIENT_ID` / `_SECRET` | GitHub | **Optional.** Adds OAuth alongside personal token entry. An OAuth app or GitHub App. Scopes `repo read:project read:org`. Same callback path with `/github/`. |
| `NESSIE_BOARD_GITHUB_WEBHOOK_SECRET` | GitHub | **Optional.** An App-level webhook secret, for `X-Hub-Signature-256`. A repository source registers its own hook with a secret this deployment mints, so this is only for a Projects v2 board or an App webhook you already run. |
| `NESSIE_BOARD_TRELLO_API_KEY` / `_API_SECRET` | Trello | A Power-Up's key and secret. In the Power-Up's Trello Auth settings, add the exact origin of `NESSIE_API_PUBLIC_URL` to Allowed Origins. Trello returns the token to the API in the browser that approved access. Native apps open the system browser, where the account owner signs in to the same team and chooses Trello. When serving the admin and API on separate origins, allow the API’s exact `/api/board-sources/connections/trello/launch` URL in the admin’s `form-action` policy. |

`NESSIE_API_PUBLIC_URL` must be set for webhooks: it is what the worker uses to
mint the callback URL it registers with the vendor. Without it, sources still
sync on their polling interval.

For production GitHub board sources, store `NESSIE_BOARD_GITHUB_CLIENT_ID` and
`NESSIE_BOARD_GITHUB_CLIENT_SECRET` as repository Actions secrets with those exact
names. Register the app under UnlikeOtherAI with homepage `https://nessie.works`
and redirect URI `https://api.nessie.works/api/board-sources/connections/github/callback`.
The Deploy workflow sends the pair over SSH standard input to
`infrastructure/compose/set-github-board-credentials.mjs` before promotion. The
installer atomically updates the host-only Compose `.env` with mode `0600`, so
both API and worker receive the same pair. Values never enter command arguments
or logs. Both absent disables the provider and removes the managed pair; a
partial, multiline or malformed pair fails before changing the file. A verified
tree predating the installer skips configuration until a supported tree ships.
After deployment, connect the person's GitHub account in Admin → Apps and
connections → GitHub, then attach the repository to its destination board in
the project's Connected tools settings. The feedback-only `NESSIE_GITHUB_TOKEN`
does not configure this OAuth connection.

**A source registers its own callback.** After its first successful sync, the
worker asks the provider to call
`<NESSIE_API_PUBLIC_URL>/api/board-sources/webhooks/<provider>/<token>` for that
container alone — Linear `webhookCreate` scoped to the team, Jira a JQL-scoped
webhook, Trello a board webhook, GitHub a repository hook. So a deployment that
registered no app-level webhook still gets changes in seconds rather than on the
next poll, and an installation connected with a pasted API key gets them too.
Removing a source un-registers it.

Two of them will refuse, and that is not a fault: **only a Linear workspace
admin may manage webhooks** (an OAuth grant would need the `admin` scope, which
this adapter does not ask for), and a GitHub repository hook needs admin on the
repository. A refusal leaves the source on its declared poll and the board says
which it is running on — *Live* against *every 5 min* on the board's source
strip. GitHub Projects v2 has no per-source hook at all and always polls.

Where the provider mints the signing secret rather than accepting ours — Linear
hands it back exactly once, at creation — it is sealed onto the source row with
the same envelope credentials use and decrypted only to verify a delivery.

Credentials are encrypted at rest with the deployment's purpose-bound,
versioned key ring through the same sealed-secret seam the communications
connector and the MCP secret store use, in `board_source_connection_credentials`.
No route returns
them, and only `loadBoardSourceConnectionContext` decrypts one.

Jira's webhooks are unsigned and expire after 30 days, so a Jira source carries
a per-source callback token whose **hash** is all that is stored; a delivery
that cannot present the token is dropped, and a renewal sweep re-registers
before the 30 days are up. Every other provider signs its deliveries, against
the secret that source's own registration returned and falling back to the
app-level secret above.

### Ireland SMS and the global provisioning plane

Set `TWILIO_REGION=ie1` for Ireland SMS. The existing `TWILIO_API_KEY_SID`,
`TWILIO_API_KEY_SECRET` and `TWILIO_AUTH_TOKEN` must then all belong to IE1;
Auth Tokens are regional too. Set `TWILIO_US1_API_KEY_SID`,
`TWILIO_US1_API_KEY_SECRET` and `TWILIO_US1_AUTH_TOKEN` separately for the same
account's US1 number provisioning, regulatory and pricing operations. The last
one verifies regulatory callbacks; inbound SMS and delivery callbacks use the
IE1 token. Both API and worker read these from the shared Compose `.env`.
Missing US1 credentials or an invalid region disable the SMS runtime. Omitting
`TWILIO_REGION` retains the original US1 deployment; it never creates an automatic
fallback when IE1 is selected.

Messages, Messaging Services, number SMS webhooks and Lookup v2 use their
`*.dublin.ie1.twilio.com` hosts with IE1 credentials. Number inventory,
acquisition/release, legal addresses, regulatory evidence and provider pricing
use their documented global APIs with the explicitly configured US1 credentials.
The v3 regional configuration API is US1-only. New number routing sets only
`messagingRegion=ie1` and reads it back before creating service membership or
activating the number. Acquisition does not install an inbound SMS webhook in
US1. A pre-service routing failure can be retried safely; an uncertain service
creation retains the existing reconciliation fence. Existing Messaging Services
are never silently migrated: a region mismatch requires an explicit operator
migration before Nessie can activate the number. Runtime region changes require
a deployment and deliberate migration of existing senders/services.

IE1 refuses +1 senders/recipients and MMS. SMS sends never retry in US1. These
limits also apply to agents; existing UOA funding, registration and destination
permission gates remain required.

This is EU SMS workload residency, not a promise that every provider resource
or regulatory identity/document stays in the EU. Twilio's statement covers
message bodies and end-user numbers within Twilio up to telecom interconnection;
carrier processing and support access have exceptions. Number ownership,
routing configuration and account billing are globally shared resources.

Sources checked 2026-10-11: [IE1 messaging](https://www.twilio.com/docs/global-infrastructure/messaging-api-with-twilio-regions),
[feature limits](https://www.twilio.com/docs/global-infrastructure/messaging-eu-feature-availability),
[regional configuration](https://www.twilio.com/docs/global-infrastructure/inbound-processing-api#v3-region-configuration-api),
[credentials](https://www.twilio.com/docs/global-infrastructure/manage-regional-api-credentials),
[Lookup](https://www.twilio.com/docs/lookup/using-lookup-with-twilio-regions), and
[SMS residency](https://www.twilio.com/docs/global-infrastructure/sms-eu-data-residency).

### Operator evidence for SMS destinations

Twilio geo permissions are managed in Console. Nessie does not treat its team
allowlist or a provider price as proof that the account can send. Before enabling
outbound countries, the operator must inspect **Messaging → Settings → Geo
permissions** for the exact account, and the current Twilio SMS country guidelines
for the supported mobile sender/destination route, including any registrations.
Only confirmed countries belong in `NESSIE_SMS_DESTINATION_EVIDENCE` (JSON):

```json
{
  "version": 1,
  "accountSid": "<exact owning Twilio AC SID>",
  "region": "ie1",
  "source": "twilio-console-and-country-guidelines",
  "observedAt": "<UTC timestamp of actual inspection>",
  "routes": [{ "senderCountry": "<confirmed sender ISO country code>",
    "destinationCountries": ["<confirmed destination ISO country code>"] }]
}
```

This example deliberately contains no usable evidence. Never replace the
placeholders with assumed entitlement. Record the Console/account and country
source evidence in the operator's private deployment record. Install the JSON in
both API and worker environments and redeploy. A calendar deadline must not disable
a standing customer number. Older JSON may contain `expiresAt`, which is ignored.
Review Twilio Monitor Events for SMS geographic-permission changes and remove affected
routes promptly when permissions change or a route becomes unavailable. Twilio rejects
sends to disabled destinations. Each destination check verifies account, region,
observation time, exact sender/destination country pair and current provider service
membership. Missing, future-dated or malformed evidence refuses sending
and destination enablement. The number's operator-managed destination allowlist remains the narrower
permission layer; customers request international texts through support. This is a bounded operator attestation, not continuous automatic
monitoring of Console permissions or a carrier-delivery guarantee.

The source of this limitation is [Twilio SMS Geo Permissions](https://www.twilio.com/docs/messaging/guides/sms-geo-permissions).
Country rules are independent; for example [UK SMS guidelines](https://www.twilio.com/en-us/guidelines/gb/sms).
No-bundle eligibility and sender registration remain separate gates; destination
evidence does not approve regulatory applications or authorize customer charges.

For each inspected sender country, the same evidence route can establish sender
registration through `senderRegistration: {"state":"not-required"}` only when
current official guidelines confirm no separate sender registration applies to
this number type and use. If separate registration applies, inspect the approved
registration for each number and use
`senderRegistration: {"state":"verified","numberSids":["PN…"]}` with its exact
Twilio number SID. Evidence expiry must not outlive that registration. A purchased
number or approved numbering bundle alone is not proof of messaging registration.
This supports any provider-supported country without a business launch-country
list, while retaining regional exclusions and fresh account/number ownership
checks. Supplying evidence without sender registration leaves sender readiness
unconfirmed. Without operator evidence, only the older documented domestic
GB/CZ/DE sender checks remain; destination admission still requires evidence.
Countries whose numbering rules cannot be established by the regulatory API stay
unavailable; no empty response is treated as permission to skip a bundle.

SMS number routing and missed inbound callbacks recover in the worker without a browser;
see [number setup and support](../testing/sms-number-setup.md). Support must update
both verified operator evidence and the exact number allowlist after changing a
Twilio geo permission. The `comms.updated` event contains only IDs and invalidates
the selected-team Clients inbox through its existing authenticated socket.

## Central Browserbase billing

`UOA_BROWSER_RUNTIME_APP_KEY_NESSIE` is a dedicated UOA Browser runtime app key,
separate from `UOA_BILLING_APP_KEY_NESSIE`. Configure it as an Actions secret
before deploying the central browser change. Deploy installs it into the host
Compose environment through SSH stdin for both API and worker. Missing or reused
keys refuse deployment. The Browserbase project/key is configured once by an
instance superuser inside Nessie. See [central browser billing](../standards/central-browser-billing.md).

## Builderella monitor

To enable [build monitoring in Dev](../testing/builderella-builds.md), mount
the protected team mapping, certificates and viewer logins in the API and worker
and set `NESSIE_BUILDERELLA_CONFIG` to the absolute mapping path in both.
Only the API needs the separate control login for a person who can stop builds.
Leave the setting unset to run without this integration. Granting Dev access
alone grants no fleet access. Apply the database migrations before enabling
the reader and allow the worker to reach the configured controller over HTTPS.
