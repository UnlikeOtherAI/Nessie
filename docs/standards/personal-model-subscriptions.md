# Personal model subscriptions (Your AI plans on Connected accounts) — the owner's plan, the owner's grant

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.


A person links an AI provider connection they control — Kimi and GLM with a
pasted console key, **xAI Grok with Nessie's own
device-code sign-in**, and a **DeepSeek API key charged to that person's own
topped-up or granted API balance** — and the agents **they own** run on it
instead of the organization's Ledger credits. Rules that must not drift:

- **A link is Nessie's own grant.** Never read, import, or accept a vendor
  CLI's stored credentials (`~/.codex/auth.json`, `~/.grok/auth.json`, keychain
  items): providers rotate refresh tokens and invalidate the previous one, so
  two apps sharing one grant log each other out. One grant, one refresh owner.
- **Device-code linking is server-side, leased, and confirmed.** The token
  exchange happens on the server, so no credential passes through the browser.
  Polling holds one lease per state row and honours the provider's own interval
  and `slow_down`, because several tabs or replicas hammering a shared public
  client would get it throttled for everyone. And a first link parks its
  credential in the vault under a pending name until the person confirms WHICH
  account signed in — that confirmation is the whole defence against the
  device-flow confused deputy, where somebody else enters your code and their
  account would otherwise be attached to your team silently. A relink
  binds the `providerAccountId` already on the row and refuses a different one.
- **An id_token is read strictly, and a grant without a refresh token is
  refused.** Exact issuer, audience equal to the client id, expiry, and a
  stable subject, all fail-closed — a relink's account match is only as good as
  this reading. A response carrying no `refresh_token` is refused at link time
  rather than working until the first expiry and then dying silently.
- **Vendor client ids are the vendor's own public clients**, and Nessie says so
  rather than impersonating their CLI: xAI's consent screen may name "Grok Build" because
  the client is shared — the linking copy tells the person that. Every endpoint
  xAI's discovery document names must be on `x.ai`, or the device grant is
  refused.
- **Server-side Codex is retired.** Legacy identifiers, account rows, selected
  models and run history remain readable with an explicit computer-repair reason;
  no start, exchange, confirmation, refresh, discovery or inference resolves a
  Codex credential or reaches the network. Never silently remove the selection
  or fall back to Ledger. Grok keeps the shared Responses transport. The
  [non-rolling credential-authority cutover](../deployment/server-codex-retirement.md)
  tombstones active/pending grants after complete stop proof and durably fences
  incompatible rollback before mutation. ChatGPT sign-in and inference belong
  on the executor under the [approved plan](../plans/2026-10-13-executor-chatgpt.md),
  using Nessie's own supported registration; no vendor client ID or CLI import.
- **Token values live in the vault, never in PostgreSQL**, in a **dedicated,
  separately-ACLed** vault project (`NESSIE_SUBSCRIPTION_VAULT_*`) rather than
  the shared personal partition, which also holds a person's ordinary captured
  secrets. `model_subscription_credentials` holds only the pointer, and a
  deployment with no vault refuses linking in words — never a column fallback.
  Explicit local development may use the temporary in-process store described
  in [local CTO verification](../testing/local-cto.md); it never writes token
  values to disk and cannot be enabled outside local mode.
  Deleting a pointer tombstones the vault secret in the same transaction, or a
  cascade strands a live refresh token nothing can address.
- **The lane is pinned at run admission and never falls back.**
  `resolveRunSubscriptionBinding` consumes its captured funding owner’s live authority and
  persists the subscription plus its credential epoch on the `Run`, so a
  mid-run relink cannot switch accounts and a continuation whose binding died
  fails closed. Anything that merely *looks* like a subscription — unknown
  adapter, dangling pointer — is `unavailable`, never Ledger: falling back
  would move a person's spend onto the organization with nobody agreeing to it.
- **Organization budgets gate organization spend, so they do not gate this
  lane.** `applyBudgetGate` and its mid-run probe skip a pinned run: blocking
  would refuse a run the organization is not paying for. No budget ever
  substitutes a run's model. The per-run backstop envelope still applies.
- **Exclusion from cost is structural**: `TokenLedgerEvent.billingSource` +
  `modelSubscriptionId` decide it, never the absence of a pricing profile.
  Attribution follows the subscription **owner**, not whoever posted, and the
  writer reads the run's own pin so no terminal path can forget to stamp it.
- **The picker leads with a person's own plans; nothing else does.** The model
  list a person browses puts their linked subscriptions above the Ledger
  catalogue, under a "Your subscriptions" heading — a Ledger catalogue runs to
  hundreds of models and their own handful was unreachable at the bottom of it.
  Order carries meaning everywhere else, and there it stays Ledger-first: the
  model a new agent is preselected with, and the shortlist the Design Assistant
  is shown, both come off the Ledger entries, because a default nobody chose
  must never put an agent's spend on somebody's personal plan. So the
  presentation order is the client's (`orderModelOptionsForPicker`), never the
  catalogue's. **The Designer still sees every plan the person linked.** Its
  generated catalogue lists them in their own group, in full and never behind
  the deployment shortlist, with the exact pair to pass
  (`global-agent-model-catalogue.ts`): the home-DM face reads them through
  the picker's own `listAgentModelOptionsForUser`, the page sidebar receives
  them in the picker's list, and the shared-channel face — advising everyone,
  holding no write verb — reads none. A Designer handed the Ledger catalogue
  alone told a person who had just linked Kimi that no such connector existed.
  The rule the group states is the picker's: a plan goes on an agent when the
  person asks for it, never as a recommendation nobody chose.
- **One validator, every write path.** `assertAgentModelSelection`
  (`@nessie/team-admin`) gates create, update, clone and the PA
  `agent_create` tool; ownership transfer and clone strip the selection,
  because a subscription is not transferable. Write-time validation is UX; the
  run-time gate is the security boundary.
- **Refresh discipline:** an owned claim held through publication, the network call outside any
  transaction, compare-and-swap on the epoch, never a transport-failure retry
  of a refresh grant, a 5-minute proactive margin, and failure transitions
  applied only while the failing epoch is still current. Only adapter-defined
  authentication codes and indeterminate refresh outcomes reach `needs_reauthorization` — 403 is also entitlement,
  policy and quota, which a relink button cannot fix.

Rationale, field lessons and phasing:
[docs/plans/2026-09-02-personal-model-subscriptions.md](../plans/2026-09-02-personal-model-subscriptions.md).

## Authority and credential generations

Listing, discovery, selection and spending consume the original admitted actor
or the run’s live funding-owner reader. UOA-bound organisations never consult
a local membership mirror. Unbound installations still read their current
local membership; missing proof and outages never grant access.

Every vault write has a unique generation name and a durable staging journal
recorded before I/O. A transaction publishes its pointer only while its staging
deadline and owned subscription epoch or device lease remain valid. Replacing
or removing a pointer records cleanup in that same transaction. Readers wait
for refresh publication; a losing writer never returns its staged token.
An uncertain refresh, failed publication or expired refresh claim retires the
old pointer and requires the existing reconnect flow. Claims are never stolen
to retry one-shot tokens.

Device polling holds an attempt ID until its interval or pending grant is
published. Confirmation owns a separate lease and consumes the state in the
same transaction that publishes the subscription. Cancel and expiry clear the
state and record cleanup together. The API recovery sweep handles at most 50
expired refreshes, 50 expired device attempts and 50 deletion intents per pass,
under its existing lock and timer. Failed deletions remain durable and retry;
legacy tombstones pointing at active or unconsumed credentials are deferred.

The generation migration requires stopping all previous API and worker
holders before migration and starting only the new writers. The drain
manifest records this semantic incompatibility despite additive columns.
Do not roll back to legacy stable-name writers while generation cleanup runs.
See [lifecycle verification](../testing/subscription-credential-lifecycle.md)
for the focused tests and manual recovery paths.

## Detail

Moved verbatim out of the former `AGENTS.md` → "Personal model subscriptions — run your own agents on your own plan".


A person links a plan or API balance they control and the agents **they own**
run on it instead of the organisation's Ledger credits. Kimi and GLM use
pasted console keys, DeepSeek uses a pasted API key against the person's
own topped-up or granted balance, and xAI Grok uses the
device-code OAuth flow. OpenAI server-side Codex is retired; its legacy rows
are repairable through a computer connection. Anthropic is deliberately excluded — subscription
credentials are not licensed for third-party agent platforms, and Nessie
already serves Claude through Ledger. The invariants (own grant never a CLI
import, vault-only token storage in a dedicated project, run-admission pinning
with no Ledger fallback, budget gates skipped, structural `billingSource`, one
shared validator, the refresh/epoch discipline): stated above.
Spec:
[docs/plans/2026-09-02-personal-model-subscriptions.md](../plans/2026-09-02-personal-model-subscriptions.md).

Facts not restated there:

- **Two egress lanes, never a proxy.** A subscription run opens no Ledger
  connection at all — `resolveStageProviderConfig` short-circuits the whole
  deployment/organisation chain and returns the adapter's own base URL and the
  person's token. Signing needs no special case: the effective URL is not a
  Ledger origin, so `createProviderRequestHeadersResolver` already declines to
  attach `X-Nessie-Context`/`X-UOA-Delegation`.
- **DeepSeek is an API-balance connection, not a consumer plan.** Its key is
  verified with the documented no-generation
  [`GET https://api.deepseek.com/models`](https://api-docs.deepseek.com/api/list-models/)
  route, while inference is pinned to `https://api.deepseek.com/v1`. The
  default is the canonical `deepseek-flash` (DeepSeek-V4.1-Flash); the older
  `deepseek-v4-flash` spelling is an upstream alias, never the default Nessie
  advertises. The lane runs the compiled `deepseek` connector's one dialect —
  thinking on for the streamed turn, off for silent utility calls, the
  documented `max_tokens` field, and every assistant turn's
  `reasoning_content` replayed so DeepSeek accepts the tool-result round
  ([inference-reasoning.md](inference-reasoning.md)). What the lane adds is
  the pinned egress every direct DeepSeek key gets, never a second wire
  contract.
- **Generative inference only.** Main turns, delegates, compaction and
  checkpoint notes follow the run's lane. Engagement decisions (made on the
  boot-time model client before a run exists), embeddings and memory, avatar
  generation stay deployment-billed — a
  "subscription-only" agent still produces some Ledger events by design. The
  model-judged post-run memory extractor is part of this memory lane: it uses
  the deployment utility route and never reads or changes the source run's
  personal-subscription pin.
- **Utility model is explicitly null** for a subscription run: the utility
  model is the organisation's Low tier, so a person's plan never pays for it
  and every helper call stays on the run's own model.
- Package `@nessie/model-subscriptions` (adapters, vault store, coordinator);
  routes `/api/model-subscriptions*`; surfaces are the Your AI plans
  section on Connected accounts' AI plans tab (`/settings/accounts?tab=ai`),
  whose plans are rows of the one accounts list ([accounts](accounts.md)),
  each opening its account page (`/settings/accounts/ai-plan:<id>`) with Link
  it again — the same dialog, bound to that plan, so a different account is
  refused — Disconnect, the agents running on it and Check access; the
  **Your subscriptions** group in the model picker on an agent's About tab
  (`/admin/agents/:id`) and in New agent's Configure mode
  (`/admin/agents/new?mode=configure`), which also carries the "Link a
  personal subscription…" doorway to that tab when none is linked, and the
  Designer's own conversation: its catalogue's "own linked plans" group, and
  `agent_create` / `agent_update` taking the `subscription/<key>` pair plus
  `modelSubscriptionId` when two accounts at one provider must be told apart
  (`worker/test/db/designer-model-catalogue.test.ts`).
- Vault configuration is `NESSIE_SUBSCRIPTION_VAULT_API_URL` /
  `_TOKEN` / `_PROJECT_ID` (+ optional `_ENVIRONMENT`). Unset ⇒ the settings
  section says the feature is unavailable and linking is refused, unless the
  explicit local-only temporary store is enabled.

Both the Personal Assistant and Agent Designer can refresh linked-plan metadata
through `account_connections_list`, including a plan needing reauthorization.
They check before asserting that an unlisted plan is unlinked. The read carries
no credential or account label into the model and does not choose a billing
lane. The Personal Assistant hands model changes to the Designer; selection
remains limited to the person's own ordinary agents.

## Account model discovery

`resolveSubscriptionModels` is the single owner-scoped catalogue used by the
Connected accounts AI-plan page, Agent Designer picker, selection validation,
assistant tools and run admission. The four active adapters use authenticated provider metadata at code-owned
endpoints. Legacy Codex discovery is refused before credential resolution.
A provider listing confirms a listed identifier, not successful paid access.
Missing credential storage makes discovery unavailable; failed discovery returns an explicit
account error and cannot silently validate a new model selection.

The catalogue caches successful metadata for five minutes, by account and
credential generation, with a 200-entry bound. Authorization, active status,
owner membership and model restrictions are re-read on every use. Metadata reads
use pinned safe fetch, no redirects, a ten-second timeout and a one-MiB response
limit. No credential or provider diagnostic enters the metadata cache or response.
`POST /api/model-subscriptions/:id/models/refresh` is owner-scoped, rate-limited,
and invalidates that generation's metadata. A successful explicit refresh also
clears its recorded model restrictions so a changed plan can be tried again.

The provider's authenticated model list is authoritative for every connector:
Kimi, Grok, DeepSeek and Z.ai. Nessie neither supplements omitted IDs nor
keeps a fixed fallback catalogue. Provider display names, descriptions and
capacities pass through; if a display name is absent, show the exact model ID,
including dashes. No version label is inferred for a moving alias. Refresh
replaces the catalogue, so additions, removals and empty lists take effect;
automatic reads fetch again after the five-minute cache expires. A failed
lookup returns an explicit error rather than a guessed catalogue. The database
stores selections and provider refusals, never an authoritative model list.

The account page owns model details and Refresh models. Its doorway is the linked
AI plan under Your settings → Connected accounts → AI plans. The Agent Designer
picker provides the in-context selection doorway and shows known context and
unverified access. Exact account IDs distinguish two accounts at one provider.

At run admission, the exact model, account and generation are revalidated and the
known context capacity is persisted on `Run.modelContextWindowTokens`. Each
inference stage checks its resolved credential generation against the run pin. If Kimi's
capacity is unknown, admission uses 262,144 tokens conservatively. Continuations,
compaction, inline delegates and history lookup use that same pin; a subsequently confirmed lower capacity may shrink it,
never increase it mid-run. No substring
model guess grants a one-million-token budget. Kimi's documented overloaded 401
errors are parsed as protocol diagnostics: a model denial or context restriction
creates a model-specific, generation-scoped restriction; only an actual credential
failure requests account reconnection. A failed K3 choice therefore leaves the
coding alias available. Admission notices point to model refresh or another
model choice rather than account reconnection for model-specific refusals. Grok discovery uses the same OAuth API origin as its Responses inference
transport; the exact selected identifier travels in the native request model field.

Focused durable evaluation: export a migrated disposable `DATABASE_URL`, then run
`pnpm exec turbo run test:model-discovery` with filters for runtime,
model-subscriptions, team-admin, worker and api. It covers native catalogue parsing,
cache generations, model-specific refusals, shared selection and run context pins.
The API gate also exercises real owner/member access to the Personal Assistant's
model list, team catalogue controls and model-tier inheritance. Model-route fixtures
parse the production model configuration schema, including its required provider.
The existing headless `@nessie/admin test:e2e:model-subscription-deepseek` evaluation
also covers exact model IDs, provider additions/removals, successful refresh and transient refresh failure
on phone and desktop viewports. These fixtures do not prove a live account's tier.

## Grok OAuth inference

Grok uses the shared subscription Responses transport as `grok-subscription`,
posting to `https://api.x.ai/v1/responses` with the owner's OAuth bearer token
and `X-XAI-Token-Auth: xai-grok-cli`. Text, streamed reasoning and function
calls use the shared Responses message/event mapping, including tool-result replay
and `store: false`. Grok omits Codex's reasoning-summary request option.
Device authorization discovers endpoints from `https://auth.x.ai`; the browser
verification URL may be on `accounts.x.ai`. Refresh uses the discovered contract's
pinned `https://auth.x.ai/oauth2/token` endpoint.

SuperGrok and linked X Premium+ accounts can sign in, but xAI decides inference
eligibility and quotas: successful OAuth consent alone does not prove access.
An inference 403 remains an entitlement/policy failure rather than automatically
forcing reauthorization or spending Ledger credits. This connector does not
scrape browser cookies, import another application's grant, or implement xAI
Realtime voice or provider-hosted code execution/research tools.

Contract references: [xAI OIDC discovery](https://auth.x.ai/.well-known/openid-configuration)
and [Hermes' Grok OAuth implementation](https://github.com/NousResearch/hermes-agent/blob/main/website/docs/guides/xai-grok-oauth.md).

## Personal connections funding shared agents

AI connections remain personal and owner-managed. A person may assign their own
connection to any shared agent they can currently access, through the agent's
Settings model dropdown and the page's existing Save. Connections are managed
in the existing personal Connected accounts page; Teams has no separate account
or per-agent assignment interface. Own subscriptions lead the dropdown under
Your subscriptions, including when simple model tiers are enabled. Another
supplier's exact current selection is visible, greyed out and unselectable,
under Current model; their other accounts and catalogue are never offered.
The selected connection identifies its provider, team and supplier as
`Kimi for Coding — Team (Connection owner)`, with the model underneath; names are resolved
through the UOA directory at read time, never stored on grants.

`model_subscription_agent_grants` records the exact agent, account, supplier,
model and version. Its composite subscription foreign key enforces tenant and
supplier identity. Ordinary grants are agent-wide. A built-in grant names the
requester in `scope_user_id` and applies only in that requester's sole-reader
home; global agent definitions remain immutable and shared rooms cannot spend
that private grant. Another member may replace a shared agent's selection with
their own connection, under a version check and the shared agent edit lock.
Funding changes recheck standing machine policies through the existing suspension
service, just as model edits do. They cannot
revoke, inspect, manage or repurpose the previous supplier's connection. Clone
and ownership-transfer paths strip personal funding; stored temporary workers
cannot inherit it. Inline helpers keep the original saved agent identity.

Admission pins subscription, credential epoch, model and grant version on the
run; continuations and restarts inherit those pins. Dispatch rechecks the grant and supplier's
live membership before credential resolution and again afterwards. The supplier's
standing is proven only by the run's own captured sign-in — the requester's, or the
configured authorizer's — through the worker's human-authority admission
(`fundingOwnerAuthority`); `assertAgentModelFunding` never rebuilds a UOA read
itself, because an identity-less read in a UOA organisation is always a denial.
In a UOA organisation a run somebody other than the supplier started therefore
cannot spend the supplier's plan; its notice says so instead of asking for a
reconnect, and a UOA outage retries the run rather than refusing it. Replacing,
revoking or relinking a selection stops an existing run rather than changing its
purse or falling back to Ledger. Billing names the actual connection owner.
The ordinary model picker also records the acting person as supplier for a
team-owned agent; choosing personal inference does not take ownership of it.
An authorized agent editor may retain the exact existing supplier-funded
selection while changing unrelated configuration, without obtaining a reusable
account selection token or another person's model catalogue.

The headless `@nessie/admin test:e2e:team-ai-connections` evaluation walks this
worktree's team page and existing agent model editor at desktop and phone widths against a migrated isolated
database. It checks supplier attribution, hidden private account labels and
catalogues, and disabled current rows with keyboard and mouse selection refused. Grant
writes, races, clone stripping and runtime revocation have database regressions.

The built-in private selection and a shared agent whose general configuration
is read-only use the same model field and Save bar in model-only mode. They
write the explicit funding grant, never the global definition or other fields.

A built-in's private selection is not limited to a person's own plans. Its
dropdown also lists every Ledger model the person's team allows — the same
organisation → team narrowed list `GET /api/agents/models?agentId=` answers for
any agent — and the private row may store that pair with a null
`subscription_id`. Such a row is the organisation's spend and names no plan; a
database check keeps a null `subscription_id` to private (non-empty
`scope_user_id`) rows, so an agent-wide grant always names a plan. Writing one
goes through `assertAgentModelSelection` with the picker's team, so an
organisation-, team- or region-blocked pair is refused and an unchanged choice
still passes. At run admission a private tier (`model_tier`) replaces the
shared row's tier for that run, which then resolves through the installation's
plan under the run's team residency like any agent's
(`worker/src/run/execute/organisation-model.ts`); a private personal model
keeps its pair and effort. A shared agent shown model-only gains no Ledger
choices — its Ledger model is its configuration, edited by its editors. A
built-in also offers the models on the person's own computers: the private row
then points at the person's own approved binding
(`local_inference_binding_id`, provider `local/ollama`), activated through the
same one commit as an agent's Save; see
[local Ollama agents](local-ollama-agents.md).

The per-agent assignment list and grant-revocation dialog were deliberately
removed at the user's request: model replacement belongs only to the existing
model dropdown. Connection owners still disconnect their account from Connected
accounts, and authorized ordinary editors can replace personal inference with
an available Ledger model there. Selecting a built-in's available default model clears the caller's private
grant through the same dropdown and Save. The funding read presents the actual
shared route resolved by the same selection function as worker execution,
including the deployment default when the built-in's stored model/provider are
null. It remains a choice even when the private plan's model is unavailable;
revocation checks the caller's grant version and never edits the shared agent.
For readonly shared configuration,
explicit single-grant revocation remains a machine-only funding API operation
rather than a second assignment interface.
