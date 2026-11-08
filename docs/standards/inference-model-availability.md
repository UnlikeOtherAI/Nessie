# Model availability — the owner decides, and the decision is real

An organisation owner or admin governs which of the deployment's models may be used, on
`/admin/models` (**Admin › AI models**). This file is the
rule; `AGENTS.md` → "Architecture" carries the one-line signpost.

## The list is Ledger's, not Nessie's

Nothing local enumerates "every model available in the deployment". Ledger does,
per request, through `listLedgerAgentModels`
(`packages/team-admin/src/ledger-agent-model-catalog.ts`). The page therefore
reads the live catalogue and **left-joins** the organisation's own
`inference_models` rows onto it.

A model is listed only when the deployment's Ledger key grants the endpoint
its agent turns are sent to, which `ledgerAgentEndpoint` (`@nessie/runtime`)
names: `responses` for Ledger's `openai` service, `chat/completions` for every
other. OpenAI's current models refuse function tools on chat/completions
("use /v1/responses"), so the registry sends OpenAI turns through Ledger to
`/v1/openai/responses` (`connectors/ledger-openai.ts`, on the shared
`responses-connector.ts`), while embeddings and raw chat-shaped passthrough
calls keep `/v1/openai/chat/completions`. A key whose OpenAI grant lacks
`responses`, or a model Ledger lists as pricing-only, shows no OpenAI model.

Consequences that are not negotiable:

- **A pair with no local row is available.** Availability is stored as an
  exception list, never an allow-list, so a model Ledger adds tomorrow is usable
  tomorrow rather than invisible until somebody notices it.
- **A catalogue that cannot be read is said, never guessed.** The route answers
  `503` with Ledger's own error code and the page renders that instead of a
  list. A stale guess about what a deployment can run is worse than no list.
- **The page is paginated** through `PaginationParamsSchema` /
  `PaginationMetaSchema` with `total` required, like every other admin list. The
  cursor is the sorted `provider\0model` key, base64url-encoded and opaque.

## Filtering and catalogue-wide decisions

`GET /api/inference/model-catalog` accepts optional `provider` and `model`
filters. Both are case-insensitive partial matches; provider searches Ledger's
stable service key **and** its display name, while model searches the Ledger
model identifier. Filtering happens against the freshly read Ledger catalogue
*before* cursor pagination, so `meta.total`, the page rows, and the cursor all
describe the same filtered set.

`PATCH /api/inference/model-catalog/bulk` accepts `{ enabled, provider?,
model? }` and applies the decision to every matching pair in that same kind of
live catalogue read — never only the page of rows currently visible. Omitting
both filters means every currently offered Ledger pair. Its response reports
`updatedCount`, so the caller can state exactly how many availability decisions
were written. A filter that matches no live pair succeeds with `updatedCount:
0`; it never resurrects a local row for a model Ledger no longer offers.

All of the matched pair upserts happen in one database transaction. Provider
containers created for the operation remain `draft` and disabled, and existing
provider configuration is never changed, so a bulk availability decision cannot
become a routing override. The interactive transaction has an explicit 60-second
timeout (and a five-second acquisition limit): Ledger catalogues can contain
hundreds of pairs, and Prisma's five-second default would otherwise let a whole
catalogue decision expire before all upserts finish.

## A row this page writes is a container, never a routing override

The same two tables carry an older meaning. `worker/src/run/inference-provider.ts`
applies an organisation-level provider override only when the provider row is
`enabled = true AND lifecycle_status = 'approved'`, and routing profiles
hard-fail on a non-runnable provider or model.

So the provider row this page upserts for a Ledger service id is created
`lifecycle_status = 'draft'`, `enabled = false`, with no `base_url` and no
credential binding — a pure container satisfying `InferenceModel.providerId`.
Nothing the Models page writes can change where a run is dispatched. One column
never carries two meanings: **this page decides selectability, the control plane
decides routing.**

### Pre-existing rows are read as decisions, deliberately

A deployment that authored `inference_models` rows before this page existed —
through the API or the CLI — has its `enabled = false` rows read as "not
available" from now on. That is the honest reading of the column and it is
visible and one click from reversible on the page itself, which is better than
carving out a second flag to mean almost the same thing. Check the page after
upgrading a deployment that used the control-plane API directly.

## Disabling is enforced in two places, and both are required

1. **The picker.** `listAgentModelOptionsForUser`
   (`packages/team-admin/src/agent-model-options.ts`) filters its Ledger arm by
   `loadDisabledModelPairs`, so `GET /api/agents/models` stops offering a
   disabled pair. The availability set is awaited *outside* the two independent
   `allSettled` arms on purpose: a read that failed would have to fall open, and
   falling open means offering a pair the owner switched off.
2. **The write-time validator.** `assertAgentModelSelection`
   (`packages/team-admin/src/agent-model-selection.ts`) refuses a disabled pair
   with `AGENT_MODEL_DISABLED_FOR_ORGANIZATION` (HTTP 400). A picker-only filter
   would be bypassed by the personal assistant's `agent_create`/`agent_config`
   tools and by any client posting the pair directly.

**Personal model subscriptions (Your AI plans on Connected accounts) are deliberately unfiltered.** An organisation
owner has no standing to enable, disable or spend a person's own consumer plan —
see [`personal-model-subscriptions.md`](personal-model-subscriptions.md). The
page copy states the omission so it reads as a decision.

## The enforcement decision for agents already pinned

**An agent already pinned to a pair that is later disabled keeps working, and
the fact is surfaced rather than left silent.** Chosen over failing the run:

- A disable that kills running agents makes the control unusable — nobody would
  flip a switch whose blast radius they cannot see beforehand.
- The run-time security boundary is elsewhere. Write-time validation is UX
  (the same split personal subscriptions already make); availability is an
  organisational preference, not an authorization.

It is not silent, in three places:

- **Before the decision:** each row on the Models page states how many agents
  are currently pinned to that exact pair (`agentCount`, from a `groupBy` over
  the agents `countedAgentWhere` names, `api/src/services/agent-model-pins.ts`:
  **not deleted** — `Agent` is soft-deleted, and a count inflated by agents
  somebody already removed answers neither "this strands three agents" nor
  "nobody uses it" — and **not a subtask helper**, which copies its parent's
  model and ends with its task). Nothing renders a zero — a pair nobody uses
  says nothing, so the column reads as the list of rows that need care.
- **And after it, on the same row:** the count is a button, and on a pair
  that is turned off it reads "Still used by N agents". It opens those agents
  (`GET /api/agents/pinned?provider=&model=[&teamId=]`), each linking to its
  page, so an owner who turned a model off can find and move who still runs on
  it. The list is the viewer's own agent entitlement cut to the pair and read
  through the same `countedAgentWhere`, so it can be shorter than the count
  only by other people's private agents, which the dialog says in words; a
  team's catalogue lists that team's agents.
- **After it, where it is discovered:** the agent model picker (an agent's
  Settings tab and New agent) no longer offers the pair, so the existing "selection is unavailable" branch
  fires and `ModelUnavailableNotice` names both possible causes — retired
  upstream, or switched off here — with an owner-or-admin link to the Models page.
  The two causes are indistinguishable from the client by construction: a
  filtered list cannot say why something is not in it.
- **On any attempt to move another agent onto it:** the validator's 400, whose
  message names Admin › AI models.

`assertAgentModelSelection` takes `previousSelection` so an *unchanged* disabled
pair passes. Without it, disabling a model would block renaming, re-prompting or
re-scoping every agent already on it — a disable that bricks edits is not
"keeps working".

## Teams can narrow, never widen, the organization decision

A `TeamInferenceModelAvailability` row is a product-specific setting on the
existing UOA-backed `Team`; it is not another copy of a team, a Ledger
catalogue, or an organization allow-list. It records a team’s local decision
for one pair. No row inherits `enabled: true`, so a team can disable a pair and
later re-enable it without changing any other team.

The organization remains the hard upper bound. Before the team catalogue does
filtering, pagination, counting, or writing, it reads Ledger and removes every
organization-disabled pair. Therefore an organization-disabled pair cannot be
listed, cannot receive a team decision, and cannot be re-enabled by a team.
Team routes also verify that the route’s `teamId` belongs to the acting
organization; their agent counts are scoped to that exact team.

`GET /api/teams/:teamId/inference/model-catalog` and its single-pair and bulk
`PATCH` variants use the same provider/model partial filters, cursor page
contract, and `{ enabled, updatedCount }` bulk result as the organization
catalogue. They use the existing Team Settings organization-admin gate
(`requireOrgAdmin`: owner or admin, for any team of the organisation). The
page reads a team's pages without a pagination scope of its own: its
`?scope=team:<id>` names the team and a scope change drops the cursor. Bulk
writes share the organization catalogue’s bounded 60-second interactive
transaction because a live Ledger catalogue can contain hundreds of pairs.

The agent picker and every Ledger selection validator receive the resulting
agent’s `teamId`. They remove or refuse team-disabled pairs with
`AGENT_MODEL_DISABLED_FOR_TEAM`; an unchanged pinned selection still passes, so
turning a team pair off does not interrupt or brick an existing agent.

A built-in (the Personal Assistant and the other global agents) has no team of
its own, so its picker answers for the person's selected team, and a person's
private Ledger choice for it is checked against that team when saved and
against the run's owning team when a run starts. Because one choice follows the
person into every team, a team that switched the pair off gets the built-in's
shared model rather than the choice — see
[personal model subscriptions](personal-model-subscriptions.md).

## Simple model choices

Up to five fixed levels (1 cheapest, 5 most capable), each mapped to one
Ledger pair and optionally renamed. The instance operator sets default levels
for every organisation; an organisation or a team may set its own, and may
switch on a simplified agent model picker that offers only the levels. Simple
agent setup offers the levels whether or not the picker is restricted to
them. Plans, contracts and surfaces:
[2026-09-28-simple-model-choices.md](../plans/2026-09-28-simple-model-choices.md)
and [2026-10-05-agent-setup-modes.md](../plans/2026-10-05-agent-setup-modes.md).

- **Presentation, not authorization.** The levels decide what the picker offers
  and how a model is named to people; they authorize nothing. Availability
  stays the only authorization: `assertAgentModelSelection` is unchanged, and an
  agent already on a model that is not a level keeps it and shows its real
  name. So the effective read (`GET /api/inference/model-tiers`,
  `resolveEffectiveModelTiers`) is deliberately **not** filtered by
  availability — the picker intersects the levels with its own already
  filtered options, which is how a switched-off level stops being offered, and
  every other surface only needs the name. It answers for the team
  `GET /api/agents/models` answers for (`resolveAgentModelTeam`): the agent's
  own when editing one, else the session's. A named agent must be one the
  caller may see, else `404 AGENT_NOT_FOUND`; a system-managed agent (the
  Personal Assistant) is seen on the agent list's terms, by any member of the
  organisation, because its read-only Settings still names its model from this
  read. Every other agent keeps the ownership check.
- **`tiers` is the picker's; `ladder` is Simple setup's.** `enabled` keeps its
  one meaning — whether the picker is restricted to the levels — and `tiers`
  is empty unless it is. `ladder` is the levels in force whether or not it is,
  sorted, each with its `estimate`, and is empty only when no scope set a
  level. A surface that asks "which levels exist here" reads `ladder`; only
  the picker reads `tiers`.
- **The installation is the cascade's root.** `inference.modelTiers`
  (`MODEL_TIERS_SETTING_KEY`) resolves installation → organisation → team,
  most specific wins, stopping at the first level marked `locked`, with no
  personal level. The organisation and team levels are `ScopedSetting` rows
  ([scoped-settings.md](scoped-settings.md)); the installation's is the one
  `installation_settings` row under the same key, composed in front of that
  cascade by `composeModelTierCascade`
  (`packages/team-admin/src/model-tiers-cascade.ts`) rather than as a second
  ordering. An installation lock is the answer for every organisation and
  team; an organisation lock makes the organisation's resolved value its
  teams'. A row left below a lock is ignored, not deleted, and answers again
  when the lock goes. An installation value with no levels is not a ladder —
  the walk goes on as if it had none — but its two numbers still give every
  other ladder its estimates. A settings answer carries `above` — what the
  level would use with no row of its own — and names `installation`,
  `organization` or `team` as where a value or lock came from; an
  installation value appears there as levels only, its two numbers left out.
- **One dedicated route per level.** The organisation and team levels are read
  and written through `GET`/`PUT /api/inference/model-tiers/settings`
  (`packages/team-admin/src/model-tiers.ts`), gated like the catalogues: an
  owner or admin, for the organisation and for any team of it. An
  organisation's `value: null` clears its row so it uses the installation's,
  and may carry `locked`, a lock with no value pinning the installation's
  levels for every team. Under an installation lock an organisation's or a
  team's ladder is refused with 409 `SETTING_LOCKED_ABOVE` and clearing
  passes; under an organisation lock a team's write is refused, clearing
  included. The generic `PUT /api/settings/scoped/:key` refuses the key with
  400 `SETTING_KEY_RESERVED`, because a ladder is validated against the live
  catalogue and a generic write would skip that; the generic read still
  answers, from the organisation and team rows alone.
- **The installation's setup is the instance operator's.** `GET`/`PUT
  /api/inference/model-tiers/installation`
  (`packages/team-admin/src/model-tiers-installation.ts`) answer only
  `User.superAdmin`, through the same `requireSuperAdmin` as the other
  instance routes, and `403` everyone else, an organisation's owner included.
  The value is the levels, the picker default, the reference amount of credits
  an estimate is stated for and the credits a US dollar of model cost
  consumes here (`creditsPerUsd`, null where this installation does not
  charge credits). A level must be a live Ledger pair with no organisation
  filter — an organisation that switched a pair off is simply not offered that
  level — and a value with no levels checks nothing against the catalogue.
  Both answer `preview`: the saved levels with what people are shown on them
  now.
- **Only pairs the scope may use.** A level's pair must be a live Ledger pair
  selectable at the scope being written — the picker's own filter
  (`isModelPairSelectableAtScope`: not switched off for the organisation, nor at
  a team for that team; at the installation, any live pair). Refusals carry
  their own codes at every level —
  `MODEL_TIERS_DUPLICATE_LEVEL`, `MODEL_TIERS_DUPLICATE_MODEL`,
  `MODEL_TIERS_EMPTY` (switched on with no level), `MODEL_TIER_MODEL_UNAVAILABLE`
  — with the level in `details.level`. A catalogue that cannot be read refuses
  a ladder with 503 and Ledger's code, since nothing can be checked; the
  settings read still answers, with `choices: null` and `catalogueError`.
- **An unchanged level passes.** As `previousSelection` does for agents, a
  level on the same level and pair as this scope's stored value is accepted
  after its pair was switched off or withdrawn; otherwise turning one model off
  would block renaming every other level. It stays saved, is absent from
  `choices` so the admin flags it, and the picker does not offer it. Moving it
  to another level is a change, and is refused.
- **What credits buy is worked out from today's prices, never typed.** Every
  level on the ladder carries an estimate, whichever scope chose its model:
  `estimateModelTierYield` (`@nessie/schemas`, the one place the arithmetic
  lives) over the installation's `creditsPerUsd` and reference amount and the
  price Ledger publishes for the level's model
  (`listLedgerModelServicePrices`, the catalogue the picker reads), in typical
  replies and longer tasks of fixed size (`MODEL_TIER_REFERENCE_WORKLOADS`),
  rounded down to two significant figures, a figure below one left unsaid. It
  is null with no installation value or no conversion, for a model with no
  published price or one rate unpublished, for a free model, and for every
  level when the price list cannot be read — which never fails the levels
  read. `referenceCredits` is
  the installation's when any level has an estimate, else null.
  `model-tier-estimates.ts` holds the price list in the process for at most a
  minute and stores nothing; an organisation's own pricing profiles are not
  consulted. Only the two integers and the reference amount reach a person who
  is not the operator — no price, rate or token count — which is the narrow
  display exception [customer-billing.md](customer-billing.md) states.
- **A write is audited as policy.** `inference.model_tiers.updated` records the
  scope, the team, whether simple choices are on, the tier count and the lock —
  no model names. `inference.model_tiers.installation_updated` records whether
  the installation's default is on, the tier count, whether a conversion is
  set, and the lock — no model names and no figures.

## Hosting regions

An organisation whose rule is written by geography — "nothing hosted in
China" — turns a region off once, on AI models, rather than switching models
off one by one and watching for new ones. Three regions, Europe, the United
States and China, each on or off; the setting is `inference.hostingRegions`
(`MODEL_HOSTING_REGIONS_SETTING_KEY`, a list of the regions that are on; no
row means all three), an organisation or team `ScopedSetting` written through
the generic route, which validates the list.

- **The region is the host's, never the maker's.** It is read off Ledger's
  service id (`hostingRegionOf`, `@nessie/schemas/model-hosting-regions.ts`):
  a Qwen served through OpenRouter stands where OpenRouter's computers stand.
  Ledger publishes no region, so the map is Nessie's reading of each service;
  a service it does not know has no region, is listed under none, and is
  never switched off by this rule — the page says so in its help.
- **A team narrows, never widens.** `loadAllowedHostingRegions` reads the
  organisation's row and the team's and intersects them; under the
  organisation's lock the team's row is ignored. The page shows a region the
  organisation turned off as off and not pressable at a team.
- **One predicate.** The regions ride on `ScopeDisabledModelPairs` and
  `isModelPairSelectableAtScope`, so the picker, the simple choices and the
  Agent Store's install plan refuse a blocked host exactly as they refuse a
  switched-off pair; `assertAgentModelSelection` refuses it with
  `AGENT_MODEL_HOSTING_REGION_BLOCKED` (an unchanged selection still passes);
  the catalogue rows carry `hostingRegion` and `blockedByRegion`, and a blocked
  row's `enabled` is false whatever its own switch says. Agents already on a
  blocked model keep working, like any switched-off pair.
- **On the page:** a "Hosted in" row of three pressable region names under
  the Models description; turning one off asks first, because it takes every
  model hosted there with it. Each row shows its region beside its provider
  and, when blocked, "Not allowed here" with its switch disabled.

## The test button

The machine-only [fixed-bank evaluation transport](../testing/tool-group-evaluation-transport.md)
shares this page's authenticated context, with durable scoped claims and
readback; it does not change the greeting test or expose arbitrary inference.

`POST /api/inference/models/test` sends `Hi` as the only message to one exact
pair and reports the reply verbatim, the latency, or a structured failure
carrying the provider's own words.

- **Destination is per client, not per call.** `createInferenceService` rewrites
  the base URL to `/v1/<serviceId>` once, at construction, so testing pair
  (P, M) builds its own `createModelClient({ ...config.model, serviceId: P,
  modelName: M })` and `close()`s it afterwards.
- **Never hand-roll a fetch to a provider URL.** Going through
  `createModelClient` inherits IP-pinned egress; the root `eslint.config.js`
  egress block fails the build otherwise ([`egress.md`](egress.md)).
- **It is billed.** Attribution is mandatory on a signing deployment, so the
  call carries the owner's own provenance and appears in the token ledger. The
  UI says the call is real and billed.
- **No system prompt, and room to think.** Some providers refuse a system
  prompt outright, and reasoning models spend completion tokens before they
  write. The probe sends the user turn alone with a 1024-token cap; a 64-token
  cap reported healthy reasoning models as "returned no text".
- **One retry for a transient refusal.** A 429 or 5xx is retried once after a
  short pause inside the same deadline, because free OpenRouter models are
  throttled upstream constantly. A second 429 is reported with a plain note
  that the model is rate-limited, not broken.
- **Name the pair, not the connector.** The runtime labels an HTTP failure
  with the deployment's connector (`deepseek`), which read as the wrong model
  answering. The probe replaces that leading label with the tested provider and
  keeps the provider's words after it unchanged.
- **A failure is a result, not an exception.** The route answers 200 with
  `ok: false` and the provider's message, because only the provider's own words
  let an owner tell a bad key from a retired model from a timeout.

## Surface

| Screen | Element | Goes to |
|---|---|---|
| Admin sidebar → Organisation | "AI models", shown to owners and admins | `/admin/models` — home: three settings rows (Simple choices, Model profiles, AI on people's own computers) over the catalogue, with a help rail |
| An agent's page → Settings → Model and limits (and New agent) → model picker | `ModelUnavailableNotice`, owner-or-admin link | `/admin/models` |
| A team's page (Admin → Teams → the team) | Overrides → "Models this team may use" and "AI on people's own computers" | `/admin/models?scope=team:<id>` — product-policy narrowing |
| AI models, either scope | the "Simple choices" row, stating the choices in force and whether people may still pick by name | `/admin/models/choices?scope=…` — home of the choices; a team uses its organisation's or sets its own, an organisation the installation's when it has levels; it saves as it changes, the whole ladder each time, and holds a ladder that would offer nothing |
| AI models, organisation | the "Model profiles" row, counting what is offered, waiting for approval and hidden | `/admin/models/profiles` — the organisation's named models for kinds of work, with approval |
| AI models, either scope | the "AI on people's own computers" row: what it does, then Off / On for everyone / On for the team, with its switch and the organisation's lock for every team | the policy itself (`LocalInferenceEnablement` key), shown to the organisation-administration standing only |
| Advanced sidebar, instance operator only | "Default model levels" | `/admin/advanced/model-levels` — home of the installation's levels, reference amount, credits per dollar and lock |
| New agent (Simple) and an agent's Settings (Simple) | one card per `ladder` level, with what credits buy on it | picks a level; "Suggest a setup" has the Design Assistant choose one |
| An agent's page → Settings → Model and limits (and New agent) → model picker | with choices on: the choices by name, a cost meter, the model in small type | picks a choice |
| An agent's page → About, and a channel's agent drawer | the choice's name and cost, the model in small type | — |
| A team's page → Overrides | "Simple model choices" row with inheritance chips | `/admin/models?scope=team:<id>` |

**One page, a scope switch.** `/admin/models` is the organisation's catalogue
and the narrowing of it by the team the person is working in, chosen by
`?scope=organisation|team:<id>` (the Organisation pages' switch,
[scoped-settings.md](scoped-settings.md)). The switch offers the organisation
and the **current team only** — teams are wholly independent, so another team's
narrowing is not this screen's business ([team model](team-model.md)) — plus a
team the address already names, so a team page's Overrides doorway still opens
(`currentTeamScopes`, `useModelsScope`). Its two pages, Simple choices and
Model profiles, resolve the scope the same way. The scopes follow the routes'
gates, not the session's team: the organisation is offered to its owners and
admins (`GET /api/inference/model-catalog` is `requireOrgAdmin`) and a team to
any owner or admin (the team routes are `requireOrgAdmin`). An admin therefore sees the organisation listed disabled,
with the reason, and lands on a team — which is written into the address, so a
toggle never targets a scope the address does not name. Test is the owner's at
either scope, so a team admin sees it disabled, saying who may send one. Each
scope carries its own "AI on people's own computers" policy
(`LocalInferenceEnablement` at `organization` or `team`), shown only to the
organisation-administration standing its reads require: on an organisation
bound to the sign-in provider, that provider's live capability, which owner or
admin alone is not; on an unbound local install, the local owner or admin
role. The server decides both with `resolveOrganizationAdministrationAccess`
and `/api/organizations/current` answers with the same resolver, so the admin
reads that one status (`useOrganizationAdministration`) and never re-derives
it — a local admin sees and sets the policy exactly as the routes allow. A
team's Overrides row into the policy follows the same answer: without the
standing it is greyed, saying who holds it, rather than a doorway into a
refusal. The same policy covers Claude Code and Codex already installed and
signed in on a person's computer: they are computer-hosted models like local
weights, offered only where it is on
([local Ollama agents](local-ollama-agents.md#claude-code-and-codex-on-a-computer)),
and spend the person's own plan, never this catalogue's credits.

Registered in `admin/src/router-lazy-pages.ts`, `admin/src/router.tsx`,
`admin/src/layouts/admin-shell/admin-nav-items.tsx` and
`admin/src/navigation/admin-organization-surfaces.ts` — all four, each
enforced by its own admin test. The two pages are registered in the first
two and the last, one step in from AI models (`toModels`); their Back returns
to the scope they came from, which the registry cannot know, so the screen owns
it (`flowOwnsBack`). The screens are drawn from a view model
(`models-home-model.ts`) that `ModelsScopeHome` fills from the facades and
`admin/e2e/models-home` fills with mock data, so the pictures the design was
approved on are of the shipped components; the design rules they follow are
in [design-system.md](design-system.md) → "The help rail".

Organization decisions continue to use `inference_providers` and
`inference_models`. Team decisions are persisted by the immutable
`20260920120000_team_inference_model_availability` migration.

## Customer price disclosure

Admin → AI models uses the Ledger model alias as the collapsed row label. Each
row has a keyboard-accessible disclosure button; clicking the row also opens it.
Test and availability controls remain independent. Details show the published
model name, provider identity and UOA-rated credits per million input/output
tokens, cached input when supplied, and labelled conditional price dimensions.

`POST /api/inference/model-prices` accepts at most 100 provider/model pairs from
the current org administrator. It loads fresh authenticated Ledger service cards
for the allowed chat catalogue and sends those backend cards to UOA's
`POST /billing/v1/model-prices` with the selected team's exact subject, the
customer-lifecycle app key and an actor signed for exactly that endpoint. Nessie
refuses a missing lifecycle key before sending the request. UOA alone
selects current monthly contract/tariff terms and converts USD cost to credits.
Nessie verifies product/org/team/user, ordered model pairs, credit units and the
five-minute expiry. Raw costs and private terms never reach the browser.
Organisation availability scope does not imply an organisation-wide price: the
page explicitly says prices use the selected team's current terms.

A missing side stays unknown. Non-token, unsupported currency, dynamic and
invalid prices are unavailable, never zero. Structured peak/off-peak rates
retain their provider conditions; no schedule is inferred from a label. Expired
conditional evidence is withheld. Prices refresh each minute and on focus;
expired UOA quotes are not displayed. These advisory rates do not reserve
credits or freeze a future charge. Actual settlement remains UOA-owned and
uses independent Ledger receipt evidence. When UOA disables payment collection,
the page says usage is still tracked in credits and no payment is collected.
