# Model levels and where models run

**Scope:** Installation model-tier plan, organisation/team residency, level access, Thinking, runtime resolution, model test probe, and customer price disclosure.
**Contracts:** `packages/schemas/src/model-tier-plan.ts`, `model-residency.ts`, `model-level-access.ts`, `agent-thinking.ts`, `model-hosting-regions.ts`.

## Core invariants

1. **Fixed tiers (`AGENT_MODEL_TIERS`):** `low`, `medium`, `high`, `xhigh`, `max`, `ultra` (UI says "level"; code/routes/DB say `tier`).
2. **One plan per installation (`InstallationSetting` key `inference.modelTierPlan`):** Operator maps `{ global, us, eu }` ladders to `{ provider, model, effort, deepEffort? }` (`GET`/`PUT /api/v1/inference/tier-plan`, `requireSuperAdmin`). Unassigned tier = not offered.
3. **Three places (`MODEL_RESIDENCIES`):** `global` (Anywhere, default), `us`, `eu`. Org place is default for teams; org lock switch ("Require these settings for every team") forces all teams to org place & org level access.
4. **Agent storage:** Org-lane agents store `Agent.modelTier` (default `medium`) + `Agent.thinking` (`quick`|`deep`|null=Standard) and **no** provider/model pair. Agent's own `effort` is ignored on org lane (used only when place has no ladder / deployment default).
5. **Personal lane is separate (`isOrganisationModelLane`, `packages/team-admin/src/model-lanes.ts`):** `modelSubscriptionId` / `subscription/*`, `localInferenceBindingId` / `local/*` (Ollama), or `executor/*` (CLI engines). Never filtered, restricted, or re-routed by tiers, residency, level access, or Thinking (governed separately by `LocalInferenceEnablement`). Keep SQL migration predicate in sync with TS.

## Installation plan & Ledger catalog

- **Built-in fallback (`BUILT_IN_MODEL_TIER_PLAN`):** Empty ladders (Anywhere → deployment default; `us`/`eu` → unavailable). Legacy `eu_us` dropped on read; unparseable stored plan falls back to built-in.
- **Region-locked services (`REGION_LOCKED_SERVICES`, `findModelTierPlanProblem`):** `us`/`eu` accept only services promising that region (`openai-us`, `openai-eu`, `anthropic-us` with `inference_geo:"us"`, `bedrock-eu`). Ordinary `openai`/`anthropic` fit `global` only. Runtime & offers exclude stored assignments failing current hosting rules (no silent fallback to deployment default).
- **Validation (400 with `details: { residency, tier }`):** `MODEL_TIER_PLAN_DUPLICATE_TIER`, `MODEL_TIER_PLAN_DEEP_NOT_ABOVE_STANDARD`, `MODEL_TIER_PLAN_HOST_OUTSIDE_RESIDENCY`, `MODEL_TIER_PLAN_MODEL_UNAVAILABLE` (checked against live Ledger catalog `listLedgerAgentModels` only when pair changes; unreadable catalog → `503`).
- **Live catalog (`packages/team-admin/src/ledger-agent-model-catalog.ts`):** Never enumerate models locally. Endpoint map (`ledgerAgentEndpoint`): `openai`/`openai-us`/`openai-eu` → `responses`; `anthropic`/`anthropic-us`/`bedrock-eu` → `messages` (`ledger-claude.ts`: never replays earlier thinking, always sends output limit); others → `chat/completions`.
- **Estimates:** `referenceCredits` & `creditsPerUsd` compute integer reply/task estimates (`estimateModelPairs`); no raw prices/rates/tokens leak. Audit: `inference.model_tier_plan.updated` (counts/flags only).

## Residency, level access & Thinking

All writes to `inference.residency` and `inference.levelAccess` go through `packages/team-admin/src/model-residency-store.ts` (tx + per-org advisory lock; generic `PUT /api/v1/workflows/settings/scoped/:key` refuses both).

| Endpoint (`api/src/routes/model-residency-routes.ts`) | Actor | Rules & Error Codes |
|---|---|---|
| `GET /api/v1/inference/residency?scope=organization\|team&teamId=` | Org owner/admin (all + org-wide `impact` counts, no team names); team owner/admin (working team) | Returns org/team chosen & effective place (`ModelResidencySource`: `organisation_required`\|`organisation_default`\|`team`), `MODEL_RESIDENCY_SURCHARGE_PERCENT`, offers, per-tier counts, `canEdit`. |
| `PUT /api/v1/inference/residency` `{ scope, teamId?, value }` | Org admin, or team admin when unlocked | `409 SETTING_LOCKED_ABOVE` (team write while locked); `409 MODEL_RESIDENCY_UNAVAILABLE` (place has no levels). `value: null` clears (always allowed). Audit: `inference.model_residency.updated`. |
| `PUT /api/v1/inference/residency/required` `{ required }` | Org admin only | Locks both `inference.residency` and `inference.levelAccess` together; team rows retained & ignored while locked. Audit: `inference.model_residency.required_updated`. |
| `PUT /api/v1/inference/level-access` `{ scope, teamId?, tier, access }` | Org admin, or team admin when unlocked | Values: `everyone` (default/absent), `admins`, `no_one`. Team may only tighten (`409 MODEL_LEVEL_ACCESS_LOOSER_THAN_ORGANISATION`). Cannot close last offered level (`409 MODEL_LEVEL_ACCESS_LAST_LEVEL`). Audit: `inference.model_level_access.updated`. |
| `GET /api/v1/inference/tiers[?agentId]` | Any member | Drops `no_one` tiers; adds `access`, `selectable`, `residency`, `residencySource`, `surchargePercent`. |
| `GET /api/v1/agents/models` | Any member | Personal options only (subscriptions, Ollama, local CLI). |

- **Admin check (`isModelLevelAdmin`):** On UOA-bound orgs, consumes process-local admission receipt (UOA org role + target team UOA role; never local membership rows; superuser flag alone does not qualify). Local membership applies only without an IdP.
- **Level access scope:** Governs all agent/built-in/Store/PA/Designer selections via `assertAgentModelSelection`. `no_one` omits tier from offers and shifts existing agents on next run to nearest offered below (else lowest above) while preserving stored tier; `admins` never moves existing agents. Does **not** govern agent usage, utility model (`low`), or Clients translation (`levelAccess: 'ignore'`).
- **Thinking (`agent-thinking.ts`):** `quick` = 1 step below Standard (never `none`; offered when Standard >= `medium`); `deep` = `deepEffort` (when set; same access as its level). Write-time refusal on new invalid choice: `400 AGENT_THINKING_UNAVAILABLE`, `400 AGENT_MODEL_SELECTION_CONFLICT` (with personal model). Runtime unsupported choice falls back to Standard.
- **Write validator (`assertAgentModelSelection`, `packages/team-admin/src/agent-model-selection.ts`):** Refuses `400`: `AGENT_MODEL_TIER_REQUIRED` (named org pair), `AGENT_MODEL_TIER_UNAVAILABLE`, `AGENT_MODEL_TIER_ADMINS_ONLY`, `AGENT_THINKING_UNAVAILABLE`, `MODEL_RESIDENCY_HAS_NO_MODEL`. Unchanged selection always passes. Built-in tier grant rows enforce `model_tier` non-null + all pair cols NULL via CHECK.

## Runtime resolution & pinning

- **Single resolver (`resolveOrganisationModel`, `packages/team-admin/src/model-tier-resolution.ts`):** Returns `assigned` (exact → nearest below → lowest above), `deployment_default` (no ladder & host allowed in place), or `unavailable` (never falls back across places).
- **Pinned once per run (`admitRunOrganisationModel`, `worker/src/run/execute/organisation-model.ts`):** Writes `runs.organisation_model_pin` via conditional update at funding admission; retries/resumes/continuations inherit pin (`inheritRunContextFields`; legacy `eu_us` pins still decode on resume only). New runs resolve fresh.
- **Team scope (`organisationModelTeamId`):** Agent's team (or run's team for org-wide built-ins, else org).
- **Unavailable handling (`organisation-model-unavailable.ts`):** Starts no inference; posts terminal notice with `metadata.organisationModelUnavailable: { code, residency, teamId }`.
- **Utility, translation, profiles & SMS:** Utility/judge models use `resolveUtilityModel` (`low` tier, ignores level access). Translation uses `comms_translation_policies.model_tier` (`409 TRANSLATION_MODEL_UNAVAILABLE`). Model profiles skip hosts outside place (`profileRouteWithinResidency`). Budgets never degrade models. SMS guest replies require tier resolving to deployment Ledger service (`PERSONAL_SMS_MODEL_UNAVAILABLE`).

## Model test probe & customer price disclosure

On **Models and levels → All models**, identify both the model and provider
in the accessible names for showing prices, hiding prices and testing. Two
providers can offer the same model. Each disclosure opens independently and
shows its own provider ID. Native lists already include the provider in the
row and open one model's details at a time.

- **`POST /api/v1/inference/models/test`** (Super users → AI models → All models): Builds fresh `createModelClient` per `(provider, model)` (`responses` for OpenAI, `messages` for Claude; never hand-roll fetch — [egress.md](egress.md)) and `close()`s it. Billed with caller provenance; user-only `Hi` prompt, 1024-token cap; 1 retry on 429/5xx; returns HTTP 200 `{ ok: false, ... }` on failure.
- **`POST /api/v1/inference/model-prices`:** Up to 100 `(provider, model)` pairs. Loads fresh backend Ledger cards → calls UOA `POST /billing/v1/model-prices` with selected team subject, `UOA_BILLING_APP_KEY_NESSIE`, and exact-path actor JWT. Verifies product/org/team/user, pair order, credit units, and 5-min expiry; raw costs/terms never reach browser; non-token/invalid/expired rates show unavailable (never 0); advisory only.

## Surfaces & verification

In the installation plan each model field names its level. A catalogue
option's accessible name includes the provider because several providers
can offer the same model ID. The selected field points to the provider
and hosting details, or to the unavailability warning. Replacing a model
name starts a search, even with a shorter term. Deleting without inserting
text shows the full list. Escape restores the existing selection.

The model tiers and Models home journeys click each residency card's named
radio. It covers the card, including its text. The wired journey checks an
organisation owner, a team admin with and without a lock, an unavailable
place, and a member whose settings read returns 403. The member still sees
the team's offers and administrator contact. On a failed residency or
level read, Retry reloads just that query. A failed refresh hides stale
choices. Retrying the read after a successful change never repeats the
write. The model tiers journey exercises both first reads and the refresh
after saving, at desktop and phone widths. For a shared fixture server,
set `NESSIE_MODELS_HOME_REUSE_SERVER=1`. Set `NESSIE_MODELS_HOME_ARTIFACTS_DIR`
and `NESSIE_MODEL_TIERS_ARTIFACTS_DIR` outside the checkout for captures.

### Model profile recovery

Only installation superusers read or edit model profiles. A failed
`tier-plan` read or a response with `choices: null` leaves the profile
editor open. **Reload models** reads just the model list. A successful empty list
still uses the picker's normal empty state. Multi-stage routes stay fixed.

Existing profiles save as a whole. A refusal restores the last saved
values. Retrying reapplies the attempted edit to the form so a later
change cannot silently undo it. A delayed response must leave newer
typing alone. The model tiers browser journey covers the two read failures,
an owner without superuser access, and a refused switch followed by a
rename and reopen. With both reads and writes failing, **Reload models**
must leave the refused edit alone and **Retry** must resend only that edit.
The journey checks both orders under `scenario=profiles&superuser=1&refuse=once`
with `state=offline` or `state=nocatalogue`. Repeat those cases with mocked
native responses on iOS and Android. No inference, live profile or provider is needed.

- **Admin screens:** `/admin/advanced/models` (super-admin plan per place + All models tab + `?tab=&model=&page=&limit=`), `/admin/advanced/model-profiles`, `/admin/models` (`ModelsHomeScreen` — org + working team place, lock switch, level access, `LocalInferenceEnablement`; non-admins see read-only + `AdministratorContact`). Pickers encode tiers as `provider: 'nessie/tier', model: <tier>`.
- **Run routing verification:** `DATABASE_URL=<exclusive> TZ=UTC pnpm exec turbo run test:organisation-model --filter=@nessie/worker --concurrency=1`. Browser: `test:e2e:model-tiers`, `test:e2e:models-home` ([browser-suites.md](../testing/browser-suites.md)).
