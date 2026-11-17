# Model levels and where models run

Whoever runs Nessie chooses the models. An organisation chooses only where
they may run. A person chooses a level for an agent, never a model.

This file is the rule; `AGENTS.md` → "Architecture" carries the one-line
signpost. The contract is `packages/schemas/src/model-tier-plan.ts`.

## The model in five rules

1. **Six tiers**, fixed: `low`, `medium`, `high`, `xhigh`, `max`, `ultra`
   (`AGENT_MODEL_TIERS`). The interface says "level" and names them Low,
   Medium, High, Extra high, Max and Ultra. Identifiers, routes and tables say
   tier.
2. **One plan per installation.** For each of three residencies the instance
   operator maps tiers to `{ provider, model, effort }`. One model may serve
   several tiers at different efforts. A tier with no assignment is not
   offered.
3. **One residency per organisation**, which a team may narrow: `eu` (Europe
   only), `eu_us` (Europe and United States) or `global` (Anywhere, the
   default).
4. **An agent on the organisation's models stores a tier** (`Agent.modelTier`,
   default `medium`) and no provider or model. The tier's effort is the run's
   effort.
5. **A person's own model is outside all of this.** A personal subscription,
   a model on their computer, and Claude Code or Codex signed in on their
   Nessie Computer keep their named pair and their own effort. Tiers and
   residency never filter, restrict or re-route them.

## Lanes — one predicate

`isOrganisationModelLane` (`packages/team-admin/src/model-lanes.ts`) decides
which lane an agent or a private choice is on. A person's own model is any of:

- `modelSubscriptionId` set, or a provider in the `subscription/` namespace;
- `localInferenceBindingId` set, or a provider in the `local/` (Ollama) or
  `executor/` (a plan signed in on a Nessie Computer) namespace.

Everything else is the organisation's lane, a row with no pair included. A
`/` is illegal in a Ledger service id, so the namespaces cannot collide with
an organisation-paid pair. The migration applies the same predicate in SQL;
change the two together. No other code restates it.

A row on the organisation's lane that still carries a named Ledger pair (an
old replica wrote it during a deploy) is still on the organisation's lane:
the pair is ignored at run time and nulled by the next write.

## The plan

The plan is an `InstallationSetting` under `inference.modelTierPlan`
(`MODEL_TIER_PLAN_SETTING_KEY`): `{ ladders: { eu, eu_us, global },
referenceCredits, creditsPerUsd }`. It is the instance operator's alone:
`GET` / `PUT /api/inference/tier-plan` are `requireSuperAdmin`, never an
organisation's owner.

- **A built-in plan answers until one is saved** (`BUILT_IN_MODEL_TIER_PLAN`):
  a Mistral ladder for `eu` and `eu_us`, and no ladder for `global`. The
  stored value may leave a residency's ladder out, which means the built-in
  one; an explicit `[]` means none (`composeModelTierPlan`). A stored value
  that no longer parses reads as never saved, so the built-in plan answers
  rather than every run failing.
- **A host must stand inside its residency.** `findModelTierPlanProblem`
  refuses a ladder that names a tier twice (`MODEL_TIER_PLAN_DUPLICATE_TIER`)
  or a host outside the residency (`MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY`).
  The region is the host's, never the maker's: `hostingRegionOf`
  (`@nessie/schemas/model-hosting-regions.ts`) reads it off Ledger's service
  id, so a Qwen served through OpenRouter stands where OpenRouter's computers
  stand. Ledger publishes no region; the map is Nessie's reading of each
  service. A service it does not know fits only `global`
  (`isHostAllowedForResidency`).
- **A changed assignment must name a live model.** `writeModelTierPlan`
  checks every assignment whose pair differs from the plan in force against
  Ledger's live catalogue (`MODEL_TIER_PLAN_MODEL_UNAVAILABLE`). An unchanged
  assignment passes after its model was withdrawn, so one withdrawal never
  blocks every other edit; effort alone is not a change. A write that changes
  a pair needs the catalogue: an unreadable one answers `503` and writes
  nothing.
- **Nothing local enumerates the deployment's models.** Ledger does, per
  request (`listLedgerAgentModels`,
  `packages/team-admin/src/ledger-agent-model-catalog.ts`). A model is listed
  only when the deployment's Ledger key grants the endpoint its agent turns
  use (`ledgerAgentEndpoint`: `responses` for Ledger's `openai` service,
  `messages` for its `anthropic` service, `chat/completions` for every other).
  Every call still goes through Ledger; Claude runs on
  `packages/runtime/src/inference/connectors/ledger-claude.ts`, which never
  replays earlier thinking and always sends an output limit, as the OpenAI
  connector does, because Ledger bounds a prepaid team's call by it. A catalogue that cannot be read is
  said, never guessed: the plan page keeps the saved levels working and says
  models cannot be chosen right now.
- **A refusal names its row.** The route answers 400 with the code and
  `details: { residency, tier }`, so the page marks the level.
- **Audit:** `inference.model_tier_plan.updated` records how many tiers each
  residency has, whether a conversion is set and whether a plan is saved. No
  model names and no figures.

`referenceCredits` and `creditsPerUsd` drive the estimate each level shows
people ("1,000 credits ≈ 900 replies or 42 longer tasks"), worked out from
today's Ledger prices by `estimateModelPairs`. With no conversion set, no
estimate is shown. An estimate is two integers and the amount they are stated
for; no price, rate or token count leaves the server on this path.

## Residency

Residency is a `ScopedSetting` under `inference.residency`
(`MODEL_RESIDENCY_SETTING_KEY`), organisation → team, with no personal level.
Its own routes own it: `GET` / `PUT /api/inference/residency` (`requireOrgAdmin`;
a team must be inside the acting organisation). The generic
`PUT /api/settings/scoped/:key` refuses the key.

- **Narrowing is applied at read time.** `effectiveModelResidency` takes the
  organisation's value (default `global`) and narrows it by the team's
  (`narrowerModelResidency`). An organisation may therefore narrow below a
  team's stored value and the team simply follows.
- **The organisation's lock** makes every team use the organisation's value;
  the team's row is ignored and a team write is refused
  (`SETTING_LOCKED_ABOVE`). A lock may carry no value.
- **Refusals** (409): a team value wider than its organisation's
  (`MODEL_RESIDENCY_WIDER_THAN_ORGANISATION`); a residency this installation
  offers no tier for (`MODEL_RESIDENCY_UNAVAILABLE`). Clearing with
  `value: null` puts a team back on its organisation and an organisation back
  on `global`.
- **Audit:** `inference.model_residency.updated` with scope, team, value and
  lock.

## Resolution — one function, and it fails closed

`resolveOrganisationModel` (`packages/team-admin/src/model-tier-resolution.ts`)
answers what a tier runs on for a team: the plan's ladder for the team's
residency, through `resolveModelTierAssignment`. Every picker and every run
asks it. Its answer is one of:

- `assigned` — the tier itself; else the nearest assigned tier below; else
  the lowest above. Carries provider, model, effort and the tier actually
  used.
- `deployment_default` — the residency has no ladder and the deployment's
  configured model is hosted where the residency allows. `global` always
  admits it, so a fresh install with no plan runs as it always did.
- `unavailable` — this installation has no model for the residency.

The answer can never name a model outside the residency: a ladder's hosts are
checked when the plan is saved and the deployment default is admitted only
where its host passes. There is no fallback to another residency.

`listModelTierOffers` is the same resolution as a list: the tiers a team's
people may pick, in order, each named from the live catalogue and estimated.
An assignment the readable catalogue no longer lists is not offered; with the
catalogue unreadable nothing is dropped. A residency with no ladder offers one
Medium tier on the deployment default. `GET /api/inference/tiers[?agentId]`
serves it to any member, for the agent's own team or the session's.

## Writes — nobody names an organisation-paid model

- **Create and update** accept `modelTier`. `{ modelTier }` with no pair puts
  the agent on the organisation's lane at that tier and clears its pair and
  pointers. A named personal pair works as before and leaves `modelTier`
  untouched. Create with neither is the organisation's lane at `medium`.
- **The one write-time validator**, `assertAgentModelSelection`
  (`packages/team-admin/src/agent-model-selection.ts`), refuses with HTTP 400:
  a named organisation-paid pair (`AGENT_MODEL_TIER_REQUIRED`); a tier the
  team's residency does not offer (`AGENT_MODEL_TIER_UNAVAILABLE` — offered
  means the tier itself is in the team's offers, not that resolution would
  fall back to a neighbour); a changed selection onto the organisation's lane
  where the residency offers nothing (`MODEL_RESIDENCY_HAS_NO_MODEL`).
  **An unchanged selection always passes**, so a rename never fails because
  the plan moved under the agent.
- **`GET /api/agents/models` lists personal options only**: subscriptions,
  local Ollama and local CLI engines. Tiers come from
  `GET /api/inference/tiers`.
- **Everything else that chooses a model goes through the same writer and
  validator**: a built-in agent's private choice (`selection` is `null`,
  `{ modelTier }` or a named personal model; a tier grant row is `model_tier`
  with everything else NULL, enforced by a CHECK constraint), the personal
  assistant's and the Designer's agent tools, the Agent Store's install
  (`modelTier` or a personal pair, exactly one), and a team's Clients
  translation policy (a tier).
- **Effort on the organisation's lane is the tier's.** An agent's own
  `effort` is stored and ignored there; the interface hides the field.

## Run time

- **Resolved once per run and pinned.** `admitRunOrganisationModel`
  (`worker/src/run/execute/organisation-model.ts`) runs at funding
  admission, when the organisation pays, and writes
  `runs.organisation_model_pin` (`RunOrganisationModelPinSchema`) with one
  conditional update, so two executors racing on a run end on one model. A
  retry, a resume and every continuation of the same work reuse the pin
  (`inheritRunContextFields`); a new run resolves again. A change to the plan
  or to the residency therefore applies from each agent's next run, which is
  what both screens say.
- **Whose residency.** The agent's team; for an organisation-wide agent such
  as a built-in, the team the run acts in; else the organisation
  (`organisationModelTeamId`).
- **Whose effort.** An assigned tier runs at the tier's effort. The deployment
  default runs at the agent's own.
- **`unavailable` starts no inference call.** The run fails with a terminal
  notice that names the remedy — an owner or admin changing where models run,
  or the operator setting a model for the place — and carries
  `metadata.organisationModelUnavailable: { code, residency, teamId }`
  (`organisation-model-unavailable.ts`). There is no durable alert to owners
  and admins yet: the state is reachable only by the operator emptying a
  ladder organisations are on, and the plan screen says so where that is
  done. A `UserAlertKind` for it is a follow-up
  ([capability health](capability-health-alerts.md)).
- **What a run picks for itself is a tier too.** The utility model
  (compaction and checkpoint notes, tool auto-review, bounded document
  analysis and research) and the worker's judges (contact names, CRM facts,
  record watches, memory extraction) run on the team's `low` tier through
  `resolveUtilityModel`; with no model for the residency they make no call.
  A team's Clients translation runs on `comms_translation_policies.model_tier`
  (`TRANSLATION_MODEL_UNAVAILABLE`, 409, when it resolves to nothing). No
  environment variable or local table names an organisation-paid model.
- **Budgets never replace the model.** They are advisory
  ([run budgets](tech-and-run-budgets.md)); there is no degrade decision.
- **A model profile is used only inside the residency.**
  `profileRouteWithinResidency` skips a profile whose host the target team's
  residency does not admit, at dispatch and at admission alike, and the run
  answers on the agent's tier. A run on an approved profile route
  (`Run.outcomeModelProvider`) is not resolved by tier, and a task worker
  inherits its parent's admitted model exactly.
- **SMS guest replies** answer on the agent's tier only when it resolves to
  the deployment's own Ledger service, because that client reaches one
  service; otherwise `PERSONAL_SMS_MODEL_UNAVAILABLE`.
- **The run's model snapshot** records `organisationModel`: the tier asked
  for, the tier used, the residency and whether the deployment default
  answered.
- **A person's own model has no organisation model gate.** The gate that
  checked ChatGPT on a person's computer against the organisation's model
  switches is gone with the switches;
  `LocalInferenceEnablement` ("AI on people's own computers") is the
  organisation's control over that lane.

## Migration

`20261110090000_model_tiers_and_residency` adds `agents.model_tier`,
`model_subscription_agent_grants.model_tier` and
`comms_translation_policies.model_tier`, and converts every earlier setting:

- every agent gets a tier: the level of the simple-choices ladder that was in
  force for it whose model it ran (levels 1–5 become `low`–`max`), else the
  tier named like its effort;
- an agent on the organisation's lane loses its pair, so a model somebody
  pinned by name is no longer pinned;
- a built-in's private Ledger choice becomes a private tier, and a team's
  translation model a translation tier;
- the installation's old default ladder seeds the plan's `global` ladder, at
  Medium effort;
- hosting regions become a residency (`residencyForHostingRegions`: a list
  with China is `global`, else one with the United States is `eu_us`, else
  `eu`);
- the old simple-choices rows are deleted.

`20261110120000_run_organisation_model_pin` adds the run's pin column.

The organisation and team model switches (`inference_models.enabled`,
`TeamInferenceModelAvailability`) are no longer read as availability.

## The test button

`POST /api/inference/models/test` sends `Hi` as the only message to one exact
pair and reports the reply verbatim, the latency, or a structured failure
carrying the provider's own words. It lives on the All models tab of Super
users › AI models. The machine-only
[fixed-bank evaluation transport](../testing/tool-group-evaluation-transport.md)
shares that page's authenticated context.

- **Destination is per client, not per call.** `createInferenceService` rewrites
  the base URL to `/v1/<serviceId>` once, at construction, so testing pair
  (P, M) builds its own `createModelClient({ ...config.model, serviceId: P,
  modelName: M })` and `close()`s it afterwards. On Ledger its connector is
  the one a run on P would use (`resolveRuntimeProvider(P)`, else
  `openai-compatible`), so OpenAI is tested on Responses and Claude on
  Messages rather than on the deployment's default provider.
- **Never hand-roll a fetch to a provider URL.** Going through
  `createModelClient` inherits IP-pinned egress; the root `eslint.config.js`
  egress block fails the build otherwise ([`egress.md`](egress.md)).
- **It is billed.** Attribution is mandatory on a signing deployment, so the
  call carries the caller's own provenance and appears in the token ledger.
  The interface says the call is real and billed.
- **No system prompt, and room to think.** Some providers refuse a system
  prompt outright, and reasoning models spend completion tokens before they
  write. The probe sends the user turn alone with a 1024-token cap.
- **One retry for a transient refusal.** A 429 or 5xx is retried once after a
  short pause inside the same deadline. A second 429 is reported with a plain
  note that the model is rate-limited, not broken.
- **Name the pair, not the connector.** The probe replaces the runtime's
  leading connector label with the tested provider and keeps the provider's
  words after it unchanged.
- **A failure is a result, not an exception.** The route answers 200 with
  `ok: false` and the provider's message.

## Surface

| Screen | Element | Goes to |
|---|---|---|
| Super users → "AI models" (super admin only) | — | `/admin/advanced/models` — home of the plan: a tab per place (Europe only, Europe and United States, Anywhere) with six level rows, and All models (`?tab=`, with the list's `model`, `page` and `limit` in the address) |
| Super users → AI models, a place tab | a model field, an effort and Remove per level; the reference amount and credits per dollar | the plan itself. No Save: a model, an effort or a removal sends the whole plan; a number is sent once it is left, and a number that is not one is held, unsent, with its rule shown |
| Super users → AI models → All models | every model Ledger lists, where it is hosted, which levels use it, its prices, Test | finding what to put on a level. Nothing is switched on or off here |
| Super users → "Model profiles" (super admin only) | the named models for kinds of work | `/admin/advanced/model-profiles` |
| Admin sidebar → "AI models" (everybody) | — | `/admin/models` — where models run for the organisation and for the working team, on one page; somebody who is not an owner or admin reads what applies to their team and whom to ask |
| AI models, owners and admins | "Where models run": the organisation's three choices, each listing its models; a choice with no model set up is greyed and says so; a change is confirmed first | the organisation's residency |
| AI models, owners and admins | "Where models run for *team*": "Same as the organisation" and the narrower choices, shown only when the working team has one to make | the working team's residency |
| AI models, owners and admins | "Lock where models run for every team" | the organisation's lock |
| AI models, everybody | "Levels people choose from": the working team's six levels with what each runs on and its estimate; "Not offered here" for a level with no model | — |
| AI models, owners and admins | "AI on people's own computers": the organisation's switch and lock, and the working team's switch while it is not locked | the policy itself (`LocalInferenceEnablement`), shown to the organisation-administration standing only |
| The working team's page → Overrides | "Where models run" with its inheritance chip | `/admin/models` |
| New agent and an agent's Settings → model field | the levels offered to the agent's team, by name, with a cost meter and the model in small type; then the person's own models | picks a level, or an own model |
| An agent's page → About, and a channel's agent drawer | the level's name and cost, the model in small type | — |
| The model field, with nothing offered | `ModelUnavailableNotice`: no model is set up for where this team's models may run; owner-or-admin link | `/admin/models` |

**One page, no switch.** `/admin/models` shows the organisation's choice and,
under it, the narrowing of it by the team the person is working in
(`ModelsHomeScreen`). An owner or admin changes either in place; each level is
read and written through its own `scope` of the one route. Another team's
choice is that team's: teams are wholly independent
([team model](team-model.md)), so the page names no other team and an owner
or admin switches team to reach it. Anybody else sees no control: the page
shows the residency and levels in force for their team (`GET
/api/inference/tiers`, which any member may read) and names the owners and
admins to ask (`AdministratorContact`, [scoped-settings.md](scoped-settings.md)).
Each level carries its own "AI on people's own computers" policy, shown only
to the standing its reads require (`resolveOrganizationAdministrationAccess`,
`useOrganizationAdministration`).

**A tier in the admin's pickers** is an `AgentModelOption` with provider
`nessie/tier` and the tier id as its model (`tier-options.ts`); writes send
`modelTier` only. The screens are drawn from view models
(`models-home-model.ts`, `tier-plan-draft.ts`) that the containers fill from
the facades and `admin/e2e/models-home` fills with mock data, so the pictures
the design was approved on are of the shipped components.

Registered in `admin/src/router-lazy-pages.ts`, `admin/src/router.tsx`,
`admin/src/layouts/admin-shell/admin-nav-items.tsx` and
`admin/src/navigation/admin-organization-surfaces.ts`, each enforced by its
own admin test. Browser coverage: `test:e2e:model-tiers` (behaviour) and
`test:e2e:models-home` (every state, pictured); see
[browser suites](../testing/browser-suites.md).

## Run routing verification

Export `DATABASE_URL` for an exclusive migrated PostgreSQL database and `TZ=UTC`,
then run `pnpm exec turbo run test:organisation-model --filter=@nessie/worker --concurrency=1`.
The real runner test checks the saved tier pin, outgoing main-request model,
ledger model, resume pin and refusal without an inference request when the team's
residency has no model. Its mock provider explicitly reports the scripted tier
model; the mock server otherwise reports its default, independently of the request.

## Customer price disclosure

Super users → AI models → All models uses the Ledger model alias as the
collapsed row label. Each row has a keyboard-accessible disclosure button;
clicking the row also opens it. Test stays independent of it. Details show the
published model name, provider identity and UOA-rated credits per million
input/output tokens, cached input when supplied, and labelled conditional
price dimensions.

`POST /api/inference/model-prices` accepts at most 100 provider/model pairs.
It loads fresh authenticated Ledger service cards for the allowed chat
catalogue and sends those backend cards to UOA's
`POST /billing/v1/model-prices` with the selected team's exact subject, the
customer-lifecycle app key and an actor signed for exactly that endpoint. Nessie
refuses a missing lifecycle key before sending the request. UOA alone
selects current monthly contract/tariff terms and converts USD cost to credits.
Nessie verifies product/org/team/user, ordered model pairs, credit units and the
five-minute expiry. Raw costs and private terms never reach the browser.
The page says prices use the selected team's current terms.

A missing side stays unknown. Non-token, unsupported currency, dynamic and
invalid prices are unavailable, never zero. Structured peak/off-peak rates
retain their provider conditions; no schedule is inferred from a label. Expired
conditional evidence is withheld. Prices refresh each minute and on focus;
expired UOA quotes are not displayed. These advisory rates do not reserve
credits or freeze a future charge. Actual settlement remains UOA-owned and
uses independent Ledger receipt evidence. When UOA disables payment collection,
the page says usage is still tracked in credits and no payment is collected.
