# Personal model subscriptions (AI inference provider on Connected accounts)

Authoritative standard (`AGENTS.md` points here). Owners link personal AI provider connections so **agents they own** run on their own plan/balance instead of org Ledger credits.

| Provider | Link method | Notes |
| --- | --- | --- |
| Kimi | pasted console key | active |
| GLM (Z.ai) | pasted console key | active |
| DeepSeek | pasted API key (personal API balance, not consumer plan) | verify via `GET https://api.deepseek.com/models` (no generation); inference pinned to `https://api.deepseek.com/v1`; default `deepseek-flash` (never alias `deepseek-v4-flash`); uses compiled `deepseek` dialect ([inference-reasoning.md](inference-reasoning.md)) + pinned egress |
| xAI Grok | server-side device-code OAuth | active ([Grok OAuth inference](#grok-oauth-inference)) |
| Anthropic | excluded | subscription creds unlicensed for 3rd-party platforms (served via Ledger) |
| Server-side Codex | **retired** | legacy rows/models/history readable w/ repair reason; zero network/cred resolution; never drop selection or fall back to Ledger. Non-rolling cutover: [server-codex-retirement.md](../deployment/server-codex-retirement.md). ChatGPT belongs on executor (computer-owned local grant, no server cred/request movement). |

## Core invariants

- **One catalogue per picker request:** existing agent picker reads viewer plans once beside local options (reuses admitted team + built-in status). Look up supplier names only for visible plan options + exact current assignment (request-, supplier-, team-scoped cache). Account discovery runs 4 accounts concurrently in list order, preserving live owner/credential/restriction checks.
- **Nessie's own grant only:** never read/import vendor CLI creds (`~/.codex/auth.json`, `~/.grok/auth.json`, keychain) — token rotation logs apps out. One grant, one refresh owner.
- **Device-code linking:** server-side token exchange (never in browser), one lease per state row honoring provider interval + `slow_down`. First link parks token in vault under pending name until user confirms **which** account signed in (confused-deputy defense). Relink binds existing `providerAccountId` and rejects any mismatch.
- **Strict `id_token` & refresh requirement:** fail closed on exact issuer, audience == client ID, expiry, stable subject. Reject responses lacking `refresh_token` at link time.
- **Public vendor client IDs:** disclose shared client name in linking copy (e.g. xAI "Grok Build"). All xAI discovery endpoints must be on `x.ai`.
- **Vault-only tokens:** dedicated separately-ACLed vault project (`NESSIE_SUBSCRIPTION_VAULT_API_URL`, `_TOKEN`, `_PROJECT_ID`, optional `_ENVIRONMENT`). `model_subscription_credentials` stores pointer only; unset vault refuses linking with message (no column fallback). Local dev may use in-memory store in [local-cto.md](../testing/local-cto.md) (never writes disk, local mode only). Deleting pointer tombstones vault secret in same transaction.
- **Pinned at run admission, zero fallback:** `resolveRunSubscriptionBinding` re-derives live entitlement and persists subscription + credential epoch on `Run` (mid-run relink cannot switch; dead binding fails closed). Unknown adapter / dangling pointer -> `unavailable`, never Ledger.
- **Org budgets & cost accounting:** org usage targets skip subscription runs (no org budget alert; budgets never stop runs or swap models). Exclusion is structural via `TokenLedgerEvent.billingSource` + `modelSubscriptionId` (never missing price profile). Attribution follows subscription **owner** from the run's pin.
- **Picker order & Designer visibility:** `orderModelOptionsForPicker` (client-side only) puts user plans first under **Your subscriptions**. Preselected defaults + Design Assistant shortlist stay Ledger-first. Designer catalogue lists all linked plans in full in its own group (`global-agent-model-catalogue.ts`: home DM uses `listAgentModelOptionsForUser`, page sidebar gets picker list, shared-channel face reads none); never recommend unasked.
- **One write validator:** `assertAgentModelSelection` (`@nessie/team-admin`) gates create, update, clone, PA `agent_create`. Ownership transfer & clone strip subscription. Write-time check is UX; run-time gate is security boundary.
- **Refresh discipline:** short locked claim, network call outside tx, epoch CAS, never retry refresh grant on transport failure, 5-min proactive margin, failure transitions only while failing epoch is current. Only adapter-defined auth codes set `needs_reauthorization` (HTTP 403 may be entitlement/policy/quota).

## Detail

- **Two egress lanes (no proxy):** `resolveStageProviderConfig` short-circuits deployment/org chain to adapter base URL + user token. Non-Ledger origin => `createProviderRequestHeadersResolver` omits `X-Nessie-Context` / `X-UOA-Delegation`.
- **Generative inference only:** main turns, delegates, compaction, checkpoint notes use run's lane. Engagement decisions, embeddings/memory (incl. post-run memory extractor), avatar generation stay deployment-billed.
- **Utility model is `null`:** helper calls stay on the run's own model (never org Low tier).
- **Package, routes, surfaces:**
  - Package: `@nessie/model-subscriptions` (adapters, vault store, coordinator)
  - API: `/api/v1/inference/model-subscriptions*`
  - Settings: Connected accounts › AI inference provider (`/settings/accounts?tab=ai`, [accounts.md](accounts.md)) -> `/settings/accounts/ai-plan:<id>` (Link again bound to account, Disconnect, agents list, Check access).
  - Picker: agent About tab (`/admin/agents/:id`), New agent Configure (`/admin/agents/new?mode=configure`, links to settings if none linked), Designer (`subscription/<key>` + `modelSubscriptionId` to disambiguate accounts; `worker/test/db/designer-model-catalogue.test.ts`).
- **Assistant tool:** PA + Designer refresh linked-plan metadata via `account_connections_list` (incl. `needs_reauthorization`; no credential/account label leaked to model, picks no billing lane). PA delegates model edits to Designer (owner's ordinary agents only).

## Account model discovery

- **Single catalogue:** `resolveSubscriptionModels` (owner-scoped) backs AI-plan page, Designer picker, validation, assistant tools, run admission. Active adapters read authenticated provider metadata at code-owned endpoints (legacy Codex refused before cred resolution). Listed ID != guaranteed paid access.
- **Cache & safety:** 5-min TTL keyed by account + credential generation (200-entry cap). Auth, active status, owner membership, model restrictions re-read on every use. Pinned safe fetch, no redirects, 10 s timeout, 1 MiB response cap. No creds or provider diagnostics cached/returned.
- **Refresh route:** `POST /api/v1/inference/model-subscriptions/:id/models/refresh` (owner-scoped, rate-limited) invalidates generation cache and clears recorded model restrictions on success.
- **Authoritative provider list:** Kimi, Grok, DeepSeek, Z.ai pass through provider IDs (exact, incl. dashes), display names, descriptions, capacities; no fallback catalogue, no inferred version labels for moving aliases. Additions/removals/empty lists apply on refresh. Errors surface explicitly. DB stores selections + refusals only.
- **Run admission pinning:** revalidate model, account, generation; persist capacity on `Run.modelContextWindowTokens`; recheck generation per stage. Unknown Kimi capacity defaults conservatively to `262,144` tokens (no substring 1M guess). Continuations/compaction/delegates/history lookup share pin (later lower confirmed capacity may shrink, never grow).
- **Kimi overloaded 401 parsing:** model denial / context restriction creates model-specific, generation-scoped restriction (keeps e.g. coding alias usable; notice suggests refresh/other model, not reconnect); only real credential failure requests reconnection.
- **Grok discovery:** same OAuth API origin as Responses transport; exact selected ID sent in native request `model` field.
- **Tests:** migrated disposable `DATABASE_URL` + `pnpm exec turbo run test:model-discovery` (filters: runtime, model-subscriptions, team-admin, worker, api). Local E2E: `@nessie/admin test:e2e:model-subscription-deepseek` (phone + desktop). Neither proves live account tier.

## Grok OAuth inference

- Transport: shared subscription Responses as `grok-subscription` -> `POST https://api.x.ai/v1/responses` (OAuth bearer + `X-XAI-Token-Auth: xai-grok-cli`, `store: false`, omits Codex `reasoning.summary`).
- Discovery: `https://auth.x.ai` (verification URL may be on `accounts.x.ai`); refresh pinned to `https://auth.x.ai/oauth2/token`.
- Eligibility/quotas controlled by xAI (SuperGrok / X Premium+); inference `403` stays entitlement/policy error (no auto-reauth, no Ledger fallback). No cookie scraping, grant import, Realtime voice, or provider-hosted code exec/research tools.
- Refs: [xAI OIDC discovery](https://auth.x.ai/.well-known/openid-configuration), [Hermes Grok OAuth](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/guides/xai-grok-oauth.md).

## Personal connections and agent visibility

- Personal connections fund **private agents** or **personal choices on built-ins** only (never team agents; promotion clears it; computer share cannot override). A team agent on its owner's own Codex, or on a team Codex API profile: [local-cli-engines.md#funding-and-sharing](local-cli-engines.md#funding-and-sharing).
- **Table `model_subscription_agent_grants`:** stores agent, account, supplier, model, version; composite subscription FK enforces tenant + supplier identity. Ordinary grants are agent-wide; built-in grants set `scope_user_id` (requester's sole-reader home only; global definitions immutable; shared rooms never spend it).
- **Lifecycle:** funding changes recheck standing machine policies via suspension service (cannot manage/inspect/revoke prior supplier's connection). Clone + ownership transfer strip personal funding; durable temp workers cannot inherit it (inline helpers keep saved agent identity).
- **Run-time proof:** admission pins subscription, credential epoch, model, grant version (inherited by continuations/restarts). Dispatch rechecks grant + live supplier membership before and after cred resolution. Supplier standing uses **only** run's captured sign-in (`fundingOwnerAuthority`: requester or configured authorizer); `assertAgentModelFunding` never rebuilds a UOA read (identity-less read in UOA org always denies). Non-supplier starter in UOA org cannot spend supplier's plan (notice says why, not reconnect); UOA outage retries. Replacing/revoking/relinking stops in-flight run (no purse swap or Ledger fallback). Billing names actual owner.
- **Team-owned / editor UX:** picker records acting user as supplier (does not transfer ownership). Authorized editors may retain exact existing supplier-funded choice while editing other fields (no reusable token or peer catalogue).
- **Built-in private selection & model-only mode:** same model field + Save bar writes funding grant only (never global def). Built-in dropdown also lists org->team narrowed Ledger models (`GET /api/v1/agents/models?agentId=`) with null `subscription_id` (DB check restricts null `subscription_id` to non-empty `scope_user_id`; validated via `assertAgentModelSelection`; private `model_tier` overrides shared tier under team residency via `worker/src/run/execute/organisation-model.ts`). Shared model-only view adds no Ledger choices. Built-ins also offer user's approved local bindings (`local_inference_binding_id`, provider `local/ollama`; [local-ollama-agents.md](local-ollama-agents.md)).
- **No separate assignment UI:** model dropdown is sole replacement surface (owners disconnect from Connected accounts; editors replace w/ Ledger model; picking built-in's resolved default clears private grant via Save, checking grant version). Funding read exposes actual resolved shared route (incl. deployment default when stored model/provider null). Single-grant revocation for readonly shared config is machine-only API.
- **E2E:** `@nessie/admin test:e2e:team-ai-connections` (desktop + phone, migrated isolated DB): supplier attribution, hidden private labels/catalogues, disabled current rows (keyboard + mouse refused), DB regressions for grant writes/races/clone-strip/revocation.
