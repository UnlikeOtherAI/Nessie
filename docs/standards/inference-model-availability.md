# Model availability — the owner decides, and the decision is real

An organisation owner governs which of the deployment's models may be used, on
`/admin/models` (**Admin › AI models**). This file is the
rule; `AGENTS.md` → "Architecture" carries the one-line signpost.

## The list is Ledger's, not Nessie's

Nothing local enumerates "every model available in the deployment". Ledger does,
per request, through `listLedgerAgentModels`
(`packages/team-admin/src/ledger-agent-model-catalog.ts`). The page therefore
reads the live catalogue and **left-joins** the organisation's own
`inference_models` rows onto it.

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

## Request shape — how runs reach a pair

A Ledger pair is served on one or both of two wire shapes, which the listing's
`endpoints` say: `chat/completions` (Ledger's `/v1/:serviceId/chat/completions`)
and `messages` (its `/v1/:serviceId/messages`, the Anthropic Messages protocol,
on which a request carries `cache_control` breakpoints and a Claude model
reads its prefix back from the provider's cache). The catalogue reader lists a
pair when it serves either and carries the shapes as `requestShapes`
(`listLedgerAgentModels`); Ledger's own Anthropic service serves Claude as
Messages alone, so before this rule Claude could not be listed at all.

**A pair served on one shape needs no decision.** The shape a run speaks
(`resolveModelRequestShape`) is: the row's shape where Ledger serves it; for a
pair Ledger serves on exactly one shape, that shape — Claude on Ledger's own
Anthropic service is Anthropic Messages with nothing to decide, and it is
offered to agents at once; and for a pair served both ways, Chat Completions
— every pair there was — until the owner moves it. Nothing that worked before
changes: a Chat-only pair is exactly what it was.

**One field, read by the worker from the row, never from the catalogue.**
`inference_models.request_shape` (`InferenceRequestShape`: `chat-completions`,
`anthropic-messages`; null is none) is read by `resolveStageProviderConfig`
with one indexed query, whatever the row's lifecycle — like `enabled`, it is a
Models-page fact, not a routing override: it changes which protocol a run
speaks to the same Ledger service, never where a run is dispatched. A run on a
pair with no recorded shape takes Chat Completions, and Ledger refuses it in
its own words when it does not serve that, so the one served shape of a
Messages-only pair is **recorded on the row at the points where the API has
already read the catalogue** (`recordServedRequestShape`): an agent saved
with the pair (the write-time validator, every write path), a level of the
simple model choices saved with it, and the pair's availability decided at
the organisation or a team. Never on a page read. A row created this way is
`enabled: true` — recording the wire is not a disable — and a shape the owner
chose is never overwritten. A Chat-only pair records nothing: a run takes
Chat Completions without a row.

**Only a pair served both ways is decided, by the owner.** Its organisation
row shows "Reached as" under the model's name — a select over the shapes
Ledger serves, Chat Completions until chosen — written by
`PATCH /api/inference/model-catalog/request-shape`; a shape Ledger does not
serve the pair on is refused (`DEPLOYMENT_MODEL_REQUEST_SHAPE_NOT_SERVED`),
and writing it for a pair with no row creates the row `enabled: true`. A
team's catalogue shows the choice in words and no control: a team narrows
availability, never the wire. A pair served as Anthropic Messages alone shows
that in the model's small type and no control; a Chat-only pair shows
nothing, because there is nothing to know. The lanes themselves and what each
sends are in [tech-and-run-budgets.md](tech-and-run-budgets.md) → "Lanes and
cache markers"; the Messages lane also needs Ledger to publish
`max_output_tokens` for the pair, which the run names when it is missing.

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
  upstream, or switched off here — with an owner-only link to the Models page.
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

## Simple model choices

An organisation or a team may switch on a simplified agent model picker: up to
five fixed levels (1 cheapest, 5 most capable), each mapped by an administrator
to one Ledger pair and optionally renamed. Plan, contract and surfaces:
[2026-09-28-simple-model-choices.md](../plans/2026-09-28-simple-model-choices.md).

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
- **One `ScopedSetting` key, one dedicated route.** `inference.modelTiers`
  (`MODEL_TIERS_SETTING_KEY`) cascades organisation → team with no personal
  level ([scoped-settings.md](scoped-settings.md)). A team with no row uses the
  organisation's ladder; `locked` is the organisation's alone, and under it a
  team's own ladder is refused with 409 `SETTING_LOCKED_ABOVE`. The key is read
  and written through `GET`/`PUT /api/inference/model-tiers/settings`
  (`packages/team-admin/src/model-tiers.ts`), gated like the catalogues: the
  organisation is its owner's, a team is an owner's or admin's for a team of
  the organisation. The generic `PUT /api/settings/scoped/:key` refuses the key
  with 400 `SETTING_KEY_RESERVED`, because a ladder is validated against the
  live catalogue and a generic write would skip that; the generic read still
  answers.
- **Only pairs the scope may use.** A level's pair must be a live Ledger pair
  selectable at the scope being written — the picker's own filter
  (`isModelPairSelectableAtScope`: not switched off for the organisation, nor at
  a team for that team). Refusals carry their own codes —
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
- **A write is audited as policy.** `inference.model_tiers.updated` records the
  scope, the team, whether simple choices are on, the tier count and the lock —
  no model names.

## The test button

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
| Admin sidebar → Organisation | "AI models", shown to owners and admins | `/admin/models` — home |
| AI models, organisation scope → a pair Ledger serves both ways | "Reached as" select under the model's name (Chat Completions until chosen) | decides the pair's request shape; the team scope reads it; a pair served on one shape shows it in small type and no control |
| An agent's page → Settings → Model and limits (and New agent) → model picker | `ModelUnavailableNotice`, owner-only link | `/admin/models` |
| A team's page (Admin → Teams → the team) | Overrides → "Models this team may use" and "AI on people's own computers" | `/admin/models?scope=team:<id>` — product-policy narrowing |
| AI models, either scope | "Simple model choices", above the catalogue | home of the choices; a team uses its organisation's or sets its own |
| An agent's page → Settings → Model and limits (and New agent) → model picker | with choices on: the choices by name, a cost meter, the model in small type | picks a choice |
| An agent's page → About, and a channel's agent drawer | the choice's name and cost, the model in small type | — |
| A team's page → Overrides | "Simple model choices" row with inheritance chips | `/admin/models?scope=team:<id>` |

**One page, a scope switch.** `/admin/models` is the organisation's catalogue
and every team's narrowing of it, chosen by `?scope=organisation|team:<id>`
(the Organisation pages' switch, [scoped-settings.md](scoped-settings.md)).
The scopes follow the routes' gates, not the session's team: the organisation
is offered to its owner (`GET /api/inference/model-catalog` is `requireOwner`)
and every team of the organisation to any owner or admin (the team routes are
`requireOrgAdmin`). An admin therefore sees the organisation listed disabled,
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
refusal.

Registered in `admin/src/router-lazy-pages.ts`, `admin/src/router.tsx`,
`admin/src/layouts/admin-shell/admin-nav-items.tsx` and
`admin/src/navigation/admin-organization-surfaces.ts` — all four, each
enforced by its own admin test.

Organization decisions continue to use `inference_providers` and
`inference_models`. Team decisions are persisted by the immutable
`20260920120000_team_inference_model_availability` migration.
