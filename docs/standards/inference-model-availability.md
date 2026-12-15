# Model levels and where models run

Whoever runs Nessie chooses the models. An organisation chooses where they
run and who may choose each level. A person chooses a level and its Thinking
for an agent, never a model.

This file is the rule; `AGENTS.md` → "Architecture" carries the one-line
signpost. The contract is `packages/schemas/src/model-tier-plan.ts`, with
`model-residency.ts`, `model-level-access.ts`, `agent-thinking.ts` and
`model-hosting-regions.ts` beside it.

## The model in six rules

1. **Six tiers**, fixed: `low`, `medium`, `high`, `xhigh`, `max`, `ultra`
   (`AGENT_MODEL_TIERS`). The interface says "level" and names them Low,
   Medium, High, Extra high, Max and Ultra. Identifiers, routes and tables say
   tier.
2. **One plan per installation.** For each of three places the instance
   operator maps tiers to `{ provider, model, effort, deepEffort? }`: the
   model, its Standard thinking and, when offered, its Deep thinking. One
   model may serve several tiers at different efforts. A tier with no
   assignment is not offered.
3. **Three alternative places** (`MODEL_RESIDENCIES`, in this order
   everywhere): `global` (Anywhere, the default), `us` (United States only),
   `eu` (European Union only). The organisation's place is the default for
   its teams; its "Require these settings for every team" switch makes it
   binding. With the switch off a team may choose any place for itself.
4. **Who may choose each level** is the organisation's: Everyone, Admins only
   or No one. A team may make a level stricter while the switch is off.
5. **An agent on the organisation's models stores a tier and its Thinking**
   (`Agent.modelTier`, default `medium`; `Agent.thinking`, `quick`, `deep` or
   null for Standard) and no provider or model. The run's effort is the
   tier's Standard moved by the agent's Thinking.
6. **A person's own model is outside all of this.** A personal subscription,
   a model on their computer, and Claude Code or Codex signed in on their
   Nessie Computer keep their named pair and their own effort. Tiers, places,
   level access and Thinking never filter, restrict or re-route them.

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
(`MODEL_TIER_PLAN_SETTING_KEY`): `{ ladders: { global, us, eu },
referenceCredits, creditsPerUsd }`. It is the instance operator's alone:
`GET` / `PUT /api/v1/inference/tier-plan` are `requireSuperAdmin`, never an
organisation's owner.

- **A built-in plan answers until one is saved** (`BUILT_IN_MODEL_TIER_PLAN`):
  no ladder in any place, so Anywhere runs on the deployment's model and a
  region on nothing until the operator sets one up. The stored value may
  leave a place's ladder out, which means the built-in (empty) one
  (`composeModelTierPlan`). A ladder under a key that is no place any more
  (the removed `eu_us`) is dropped on read. A stored value that no longer
  parses reads as never saved, so the built-in plan answers rather than
  every run failing.
- **A region takes only a service locked to it.** `findModelTierPlanProblem`
  refuses a ladder that names a tier twice (`MODEL_TIER_PLAN_DUPLICATE_TIER`),
  a Deep thinking not above the tier's Standard
  (`MODEL_TIER_PLAN_DEEP_NOT_ABOVE_STANDARD`), and in `us` or `eu` a service
  that does not promise to process every request in that region
  (`MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY`, `isHostAllowedForResidency`).
  The promise is the service's, listed explicitly and exactly in
  `REGION_LOCKED_SERVICES`: Ledger's `openai-us` and `openai-eu` (OpenAI's
  data-residency endpoints), `anthropic-us` (Claude with
  `inference_geo: "us"`) and `bedrock-eu` (Claude on Amazon Bedrock's EU
  inference profiles). A vendor's ordinary service (`openai`, `anthropic`)
  makes no location promise and fits only Anywhere, wherever its company is.
  Super users › AI models shows each model's region with `hostingRegionOf`,
  which answers a locked service's promised region first.
- **Stored plans obey the current hosting rules.** Runtime resolution, the
  offered levels and the last-level guard exclude a stored assignment whose
  service does not promise the selected region, including plans saved before
  this rule. If a non-empty ladder has no admitted assignment, the place is
  unavailable until the operator corrects it; it does not silently use the
  deployment default. The stored plan remains available for that correction.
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
  use (`ledgerAgentEndpoint`: `responses` for Ledger's OpenAI services —
  `openai`, `openai-us`, `openai-eu` — `messages` for its Anthropic services —
  `anthropic`, `anthropic-us`, `bedrock-eu` — and `chat/completions` for every
  other; an explicit map, never an id's prefix). A run on a service with no
  runtime provider of its own is `openai-compatible`, and the connector
  registry builds the Responses or the Messages connector for these the same
  way.
  Every call still goes through Ledger; Claude runs on
  `packages/runtime/src/inference/connectors/ledger-claude.ts`, which never
  replays earlier thinking and always sends an output limit, as the OpenAI
  connector does, because Ledger bounds a prepaid team's call by it. A catalogue that cannot be read is
  said, never guessed: the plan page keeps the saved levels working and says
  models cannot be chosen right now.
- **A refusal names its row.** The route answers 400 with the code and
  `details: { residency, tier }`, so the page marks the level.
- **Audit:** `inference.model_tier_plan.updated` records how many tiers each
  place has, whether a conversion is set and whether a plan is saved. No
  model names and no figures.

`referenceCredits` and `creditsPerUsd` drive the estimate each level shows
people ("1,000 credits ≈ 900 replies or 42 longer tasks"), worked out from
today's Ledger prices by `estimateModelPairs`. With no conversion set, no
estimate is shown. An estimate is two integers and the amount they are stated
for; no price, rate or token count leaves the server on this path.

## Where models run

The place is a `ScopedSetting` under `inference.residency`
(`MODEL_RESIDENCY_SETTING_KEY`), organisation → team, with no personal level.
Its own routes own it; the generic `PUT /api/v1/workflows/settings/scoped/:key` refuses
this key and `inference.levelAccess`. Every write of either key goes through
`packages/team-admin/src/model-residency-store.ts`, in one transaction under
one advisory lock per organisation.

- **The organisation's row is the default** (`global` when nothing is
  chosen). **Its `locked` flag is the "Require these settings for every team"
  switch**, written together with the lock on the organisation's
  `inference.levelAccess` row (`writeModelResidencyRequired`) and read from
  the residency row alone.
- **Switch off:** a team may choose any of the three places for itself (its
  own row), wider than the organisation's included; a team with no row
  follows the organisation and moves with it.
- **Switch on:** every team runs in the organisation's place. Team rows are
  kept and ignored at read time, so turning the switch off brings them back.
  A team write is refused (`SETTING_LOCKED_ABOVE`, 409), clearing included.
- **The answer and its source:** `effectiveModelResidency` returns the place
  and why (`ModelResidencySource`: `organisation_required`,
  `organisation_default` or `team`).
- **Refusals** (409): a place this installation offers no level for
  (`MODEL_RESIDENCY_UNAVAILABLE`). Clearing with `value: null` puts a team
  back on its organisation and an organisation back on `global`, and is
  always allowed.
- **Price:** a team in one region costs the providers' surcharge,
  `MODEL_RESIDENCY_SURCHARGE_PERCENT` (per place; 0 for Anywhere). It is
  returned on every read; no server string restates the figure.

Routes (`api/src/routes/model-residency-routes.ts`):

- `GET /api/v1/inference/residency?scope=organization|team&teamId=` returns
  `ModelResidencySettings`: the organisation's place, `chosen`, `required`
  and level access; the team's own and effective values with their source;
  what each place offers; the surcharges; per-tier agent counts; and
  `canEdit`. `teamId` is the working team at organisation scope and the team
  itself at team scope.
- `PUT /api/v1/inference/residency` writes `{ scope, teamId?, value }`.
- `PUT /api/v1/inference/residency/required` writes `{ required }`.
- `PUT /api/v1/inference/level-access` writes `{ scope, teamId?, tier, access }`.

Every write answers with the settings read. **Who may:** the organisation's
owners and admins (`isAdminActor`) everything, for any team of the
organisation; the owners and admins of the working team (the session's
team, by `TeamMember.role`) that team's place and level access while the
switch is off, and nothing at organisation scope. **`impact`** — what the
switch would move (`teamsElsewhere`, `teamsStricterLevels`,
`teamsWithOwnPlace`) and agents per stored tier organisation-wide — is
returned to organisation owners and admins only, as counts, never team
names.

**Audit:** `inference.model_residency.updated` (scope, team, value),
`inference.model_residency.required_updated` (required) and
`inference.model_level_access.updated` (scope, team, tier, access).

## Who may choose a level

Level access is a `ScopedSetting` under `inference.levelAccess`
(`MODEL_LEVEL_ACCESS_SETTING_KEY`): a partial map of tier to `everyone`,
`admins` or `no_one`, organisation → team
(`packages/team-admin/src/model-level-access.ts`).

- **The organisation sets each level**; absent is Everyone, and writing
  Everyone stores no choice.
- **Switch off:** a team may make a level stricter (Everyone → Admins only →
  No one), never looser (`MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION`, 409);
  the value in force is the stricter of the two (`effectiveLevelAccess`).
  `access: null` clears a team's own value. **Switch on:** every team uses the
  organisation's values and a team write is refused (`SETTING_LOCKED_ABOVE`).
- **One level always stays open.** A write that would leave none of the
  levels the scope's place offers by the plan (its ladder, or the one Medium
  level the deployment's model is offered as) open to anyone is refused
  (`MODEL_LEVEL_ACCESS_LAST_LEVEL`, 409). The organisation's write is judged
  in the organisation's place. A team's stricter values combined with a
  later organisation write can still close a team's last level; its agents
  then fail as `unavailable` until a level is opened.
- **Admins** (`isModelLevelAdmin`) are the organisation's owners and admins
  (the caller's verified `isAdminActor` standing where there is one, else
  the membership row) and the owners and admins of the agent's team
  (`TeamMember.role`, the role a direct message's managers are read by). A
  platform super user is not one by that flag alone.
- **What it governs:** choosing a level for an agent, through every path
  that reaches `assertAgentModelSelection` — the agent form, the personal
  assistant's and the Designer's agent tools (as the person they act for),
  an Agent Store install (whose recommended level is offered only when the
  installer may choose it) and a built-in's private choice. A No one level
  is not offered (left out of `GET /api/v1/inference/tiers`), and an agent on
  one runs on the nearest offered level below, else the lowest above, from
  its next run; it keeps its stored tier and returns to it when the level is
  offered again. Admins only never moves an agent already on the level.
- **What it does not govern:** who may use an agent, the utility model on
  Low, and a team's translation level (`levelAccess: 'ignore'` on
  `resolveOrganisationModel`).

For a UOA-bound organisation, `isModelLevelAdmin` consumes the actor's
process-local admission receipt and uses its UOA organisation role and the
role keyed by the target team's stable UOA id. Captured actor role fields
are not authority.
It never uses a local membership row as a second authority. The API, agent
tools, Agent Store install and private model funding pass that admitted actor
to the same check. Local membership roles apply only to an install without
an IdP. A missing or mismatched UOA actor refuses the choice.

## Thinking

`Agent.thinking` is `quick`, `deep` or null (Standard); the contract is
`agent-thinking.ts`.

- **Standard** is the level's `effort`; **Quick** is one step below it and
  never `none` (offered when Standard is `medium` or higher); **Deep** is the
  level's `deepEffort` (offered when the operator set one).
- **At run time** `thinkingEffort` gives the effort; a stored choice the
  level no longer offers runs at Standard, so a plan change never fails a
  run. The deployment's model (a place with no ladder) ignores Thinking and
  runs at the agent's own effort, as before. The agent's own `effort` stays
  ignored on the organisation's models.
- **At write time** `assertAgentModelSelection` refuses a newly chosen
  Thinking the level does not offer (`AGENT_THINKING_UNAVAILABLE`, 400); a
  choice is new when the Thinking or the tier changes. Thinking sent with a
  person's own model is a conflict (`AGENT_MODEL_SELECTION_CONFLICT`). Deep
  has no access rule of its own: whoever may choose a level may choose its
  Deep.

## Resolution — one function, and it fails closed

`resolveOrganisationModel` (`packages/team-admin/src/model-tier-resolution.ts`)
answers what a tier runs on for a team: the plan's ladder for the team's
place, with No one levels taken out when `levelAccess: 'apply'` (an agent's
own tier), through `resolveModelTierAssignment`. Every picker and every run
asks it. Its answer is one of:

- `assigned` — the tier itself; else the nearest offered tier below; else
  the lowest above. Carries provider, model, the run's effort (the level's
  Standard moved by the agent's Thinking), `levelEffort`, `deepEffort` and
  the tier actually used.
- `deployment_default` — the place has no ladder and the deployment's
  configured model is hosted where the place allows. `global` always
  admits it, so a fresh install with no plan runs as it always did.
- `unavailable` — this installation has no model for the place, or none of
  its levels is offered.

The answer can never name a model outside the place: a ladder's hosts are
checked when the plan is saved and the deployment default is admitted only
where its host passes. There is no fallback to another place.

`listModelTierOffers` is the same resolution as a list: the tiers a team's
place offers, in order, each named from the live catalogue, estimated, and
carrying `deepEffort`. An assignment the readable catalogue no longer lists
is not offered; with the catalogue unreadable nothing is dropped. A place
with no ladder offers one Medium tier on the deployment default.
`listCallerModelTierOffers` drops No one tiers and adds `access` and
`selectable` for the person asking; `GET /api/v1/inference/tiers[?agentId]`
serves it to any member, for the agent's own team or the session's, with
`residency`, `residencySource` and `surchargePercent`.

## Writes — nobody names an organisation-paid model

- **Create and update** accept `modelTier` and `thinking`. `{ modelTier }`
  with no pair puts the agent on the organisation's lane at that tier and
  clears its pair and pointers; `thinking` omitted leaves it, null is
  Standard. A named personal pair works as before and leaves `modelTier` and
  `thinking` untouched. Create with neither is the organisation's lane at
  `medium`, Standard. A clone keeps its source's tier and Thinking.
- **The one write-time validator**, `assertAgentModelSelection`
  (`packages/team-admin/src/agent-model-selection.ts`), refuses with HTTP 400:
  a named organisation-paid pair (`AGENT_MODEL_TIER_REQUIRED`); a tier the
  team's place does not offer (`AGENT_MODEL_TIER_UNAVAILABLE` — offered
  means the tier itself is in the team's offers, not that resolution would
  fall back to a neighbour, and a No one tier is not offered); an Admins only
  tier chosen by somebody who is not an admin (`AGENT_MODEL_TIER_ADMINS_ONLY`);
  a Thinking the tier does not offer (`AGENT_THINKING_UNAVAILABLE`); a
  changed selection onto the organisation's lane where the place offers
  nothing (`MODEL_RESIDENCY_HAS_NO_MODEL`). **An unchanged selection always
  passes**, so a rename never fails because the plan or level access moved
  under the agent.
- **`GET /api/v1/agents/models` lists personal options only**: subscriptions,
  local Ollama and local CLI engines. Tiers come from
  `GET /api/v1/inference/tiers`.
- **Everything else that chooses a model goes through the same writer and
  validator**: a built-in agent's private choice (`selection` is `null`,
  `{ modelTier }` or a named personal model; a tier grant row is `model_tier`
  with everything else NULL, enforced by a CHECK constraint), the personal
  assistant's and the Designer's agent tools, the Agent Store's install
  (`modelTier` or a personal pair, exactly one), and a team's Clients
  translation policy (a tier, not governed by level access).
- **Effort on the organisation's lane is the tier's, moved by Thinking.** An
  agent's own `effort` is stored and ignored there; the interface hides the
  field.

## Run time

- **Resolved once per run and pinned.** `admitRunOrganisationModel`
  (`worker/src/run/execute/organisation-model.ts`) runs at funding
  admission, when the organisation pays, and writes
  `runs.organisation_model_pin` (`RunOrganisationModelPinSchema`) with one
  conditional update, so two executors racing on a run end on one model. A
  retry, a resume and every continuation of the same work reuse the pin
  (`inheritRunContextFields`); a new run resolves again. A change to the plan
  or to the place therefore applies from each agent's next run, which is
  what both screens say.
- **Whose place.** The agent's team; for an organisation-wide agent such as a
  built-in, the team the run acts in; else the organisation
  (`organisationModelTeamId`).
- **Whose effort.** An assigned tier runs at its Standard moved by the
  agent's Thinking (`thinkingEffort`), and a No one tier is skipped for the
  nearest offered one. The deployment default runs at the agent's own effort
  and ignores Thinking. A built-in's private tier runs at Standard.
- **`unavailable` starts no inference call.** The run fails with a terminal
  notice that names the remedy — an owner or admin changing where models run,
  or the operator setting a model for the place — and carries
  `metadata.organisationModelUnavailable: { code, residency, teamId }`, and
  its text names the place (Anywhere, United States only, European Union
  only)
  (`organisation-model-unavailable.ts`). There is no durable alert to owners
  and admins yet: it can follow the operator emptying a ladder or an upgrade
  excluding legacy assignments that no longer promise the selected region.
  The operator can correct the retained plan. A `UserAlertKind` for it is a follow-up
  ([capability health](capability-health-alerts.md)).
- **What a run picks for itself is a tier too.** The utility model
  (compaction and checkpoint notes, tool auto-review, bounded document
  analysis and research) and the worker's judges (contact names, CRM facts,
  record watches, memory extraction) run on the team's `low` tier through
  `resolveUtilityModel`, never governed by level access; with no model for
  the place they make no call.
  A team's Clients translation runs on `comms_translation_policies.model_tier`
  (`TRANSLATION_MODEL_UNAVAILABLE`, 409, when it resolves to nothing). No
  environment variable or local table names an organisation-paid model.
- **Budgets never replace the model.** They are advisory
  ([run budgets](tech-and-run-budgets.md)); there is no degrade decision.
- **A model profile is used only inside the place.**
  `profileRouteWithinResidency` skips a profile whose host the target team's
  place does not admit, at dispatch and at admission alike, and the run
  answers on the agent's tier. A run on an approved profile route
  (`Run.outcomeModelProvider`) is not resolved by tier, and a task worker
  inherits its parent's admitted model exactly.
- **SMS guest replies** answer on the agent's tier only when it resolves to
  the deployment's own Ledger service, because that client reaches one
  service; otherwise `PERSONAL_SMS_MODEL_UNAVAILABLE`.
- **The run's model snapshot** records `organisationModel`: the tier asked
  for, the tier used, the place and whether the deployment default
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
- hosting regions become a place (then `residencyForHostingRegions`: a list
  with China is `global`, else one with the United States is `eu_us` — since
  rewritten as `eu`, below — else
  `eu`);
- the old simple-choices rows are deleted.

`20261110120000_run_organisation_model_pin` adds the run's pin column.

`20261117170000_places_levels_thinking` adds `agents.thinking` (every agent
starts on Standard), rewrites a stored `eu_us` place as `eu` (the
organisation's switch — the row's lock — kept as it was) and removes the
plan's `eu_us` ladder. Existing run pins and inherited worker snapshots still
decode the historical `eu_us` value: a resume keeps its originally pinned
provider, model, effort and recorded place. It is never accepted as a new
configuration choice or reinterpreted as an EU-only promise.

The organisation and team model switches (`inference_models.enabled`,
`TeamInferenceModelAvailability`) are no longer read as availability.

## The test button

`POST /api/v1/inference/models/test` sends `Hi` as the only message to one exact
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
| Super users → "AI models" (super admin only) | — | `/admin/advanced/models` — home of the plan: a tab per place (Anywhere, United States only, European Union only) with six level rows, and All models (`?tab=`, with the list's `model`, `page` and `limit` in the address) |
| Super users → AI models, a place tab | a model field, Standard thinking, Deep thinking and Remove per level; the reference amount and credits per dollar | the plan itself. No Save: a model, a thinking value or a removal sends the whole plan; a number is sent once it is left, and a number that is not one is held, unsent, with its rule shown |
| Super users → AI models → All models | every model Ledger lists, where it is hosted, which levels use it, its prices, Test | finding what to put on a level. Nothing is switched on or off here |
| Super users → "Model profiles" (super admin only) | the named models for kinds of work | `/admin/advanced/model-profiles` |
| Admin sidebar → "AI models" (everybody) | — | `/admin/models` — where models run for the organisation and for the working team, on one page; somebody who is not an owner or admin reads what applies to their team and whom to ask |
| AI models, organisation owners and admins | "Where models run": the organisation's three places, each with its price and its models; a place with no model set up is greyed and says so; a change is confirmed first | the organisation's place |
| AI models, organisation owners and admins | "Require these settings for every team" | the organisation's switch, which locks place and level access together; confirmed first when it moves teams |
| AI models, organisation owners and admins, and the working team's owners and admins while the switch is off | "Where models run for *team*": "Follow the organisation" and the three places; read-only while the switch is on | the working team's place |
| AI models, everybody | "Levels people choose from": the working team's six levels with what each runs on, its estimate and who can choose it; a select per level for those who may change it (the team's only stricter) | the organisation's and the team's level access |
| AI models, owners and admins | "AI on people's own computers": the organisation's switch and lock, and the working team's switch while it is not locked | the policy itself (`LocalInferenceEnablement`), shown to the organisation-administration standing only |
| The working team's page → Overrides | "Where models run" with its inheritance chip | `/admin/models` |
| New agent and an agent's Settings → model field | the levels offered to the agent's team, by name, with a cost meter and the model in small type (a level the person may not choose is listed disabled with the reason); Thinking (Quick, Standard, Deep) under a level; then the person's own models | picks a level and its Thinking, or an own model |
| An agent's page → About, and a channel's agent drawer | the level's name and cost, "Quick thinking" or "Deep thinking" when not Standard, the model in small type | — |
| The model field, with nothing offered | `ModelUnavailableNotice`: no model is set up for the team's place; owner-or-admin link | `/admin/models` |

**One page.** `/admin/models` shows the organisation's place, its switch, the
place of the team the person is working in, and the levels with who can
choose each (`ModelsHomeScreen`). An owner or admin changes either in place;
each level is read and written through its own `scope` of the routes above. Another team's
choice is that team's: teams are wholly independent
([team model](team-model.md)), so the page names no other team and an owner
or admin switches team to reach it. Anybody else sees no control: the page
shows the place and levels in force for their team (`GET
/api/v1/inference/tiers`, which any member may read) and names the owners and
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

`POST /api/v1/inference/model-prices` accepts at most 100 provider/model pairs.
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
