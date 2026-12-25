# Simple model choices

Ondrej, 2026-09-28: an organisation or a team can switch on a simplified model
picker. People then choose between plain-language levels — cheap to most
capable — instead of reading provider model names. The real model is always
printed in small type underneath, so anybody who wants to know can see it.

## Decisions

- **Five fixed levels, not a free-form list.** Level 1–5 each carry a default
  name and a one-line description that the admin translates; an administrator
  maps a level to one Ledger model and may rename it. A level with no model is
  simply not offered. Fixed levels keep the cost cue (a 1–5 meter) meaningful
  and keep the default names translatable.

  | Level | Default name | Default description |
  |---|---|---|
  | 1 | Basic | Lowest cost. Fine for simple, routine work. |
  | 2 | Standard | A good balance of cost and quality for most work. |
  | 3 | Advanced | Stronger reasoning, at a higher cost. |
  | 4 | Expert | For complex, demanding work. |
  | 5 | Premium | The most capable model, and the most expensive. |

- **One setting, one cascade.** The configuration is the `ScopedSetting` key
  `inference.modelTiers` (organisation → team; there is no personal level). A
  team either uses the organisation's choices (no team row) or sets its own
  complete ladder, unless the organisation locked it
  ([scoped-settings.md](../standards/scoped-settings.md)).
- **Presentation, not authorization.** Simple choices decide what the agent
  model picker offers and how a model is named to people. Availability on
  `/admin/models` stays the only authorization
  ([inference-model-availability.md](../standards/inference-model-availability.md)):
  the write-time validator is unchanged, and an agent already on a model that
  is not one of the choices keeps it and shows its real name.
- **Only models the scope may use.** A level's model must be a live Ledger
  pair that is available at the scope being edited (organisation-disabled
  pairs, and at a team also team-disabled pairs, are refused). A level whose
  model is later switched off or withdrawn stays saved, is flagged on the
  admin page, and is not offered in the picker.
- **A person's own plans and computers are untouched.** In simple mode the
  picker replaces the Ledger catalogue with the levels; "Your AI plans" and
  local models still list below, because an organisation has no standing over
  them ([personal-model-subscriptions.md](../standards/personal-model-subscriptions.md)).

## Contract

### Schemas — `@nessie/schemas` `model-tiers.ts`

```ts
export const MODEL_TIER_LEVELS = [1, 2, 3, 4, 5] as const
export const MODEL_TIERS_SETTING_KEY = 'inference.modelTiers'

export const ModelTierSchema = z.object({
  level: z.number().int().min(1).max(5),
  /** A custom name; null means the level's default (translated by the admin). */
  label: z.string().trim().min(1).max(40).nullable(),
  provider: z.string().min(1),
  model: z.string().min(1),
})

/** The stored value. Levels and pairs are unique; enabled needs ≥ 1 tier. */
export const ModelTiersValueSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema).max(5),
})

/** What a person picking a model gets. `tiers` is empty when disabled. */
export const EffectiveModelTiersSchema = z.object({
  enabled: z.boolean(),
  tiers: z.array(ModelTierSchema), // sorted by level
})

export const ModelTierChoiceSchema = /* AgentModelOption's ledger fields:
  provider, providerDisplayName, model, displayName, description? */

export const ModelTiersSettingsSchema = z.object({
  scope: z.enum(['organization', 'team']),
  teamId: z.string().uuid().nullable(),
  /** This level's own row; value null means this level inherits. */
  own: z.object({ value: ModelTiersValueSchema.nullable(), locked: z.boolean() }),
  /** What is in force at this level and where it came from. */
  resolved: z.object({
    value: ModelTiersValueSchema.nullable(),
    setAtScope: z.enum(['organization', 'team']).nullable(),
    lockedAtScope: z.enum(['organization', 'team']).nullable(),
  }),
  /** Live Ledger pairs selectable at this scope; null when unreadable. */
  choices: z.array(ModelTierChoiceSchema).nullable(),
  catalogueError: z.object({ code: z.string(), message: z.string() }).nullable(),
})

export const WriteModelTiersSettingsBodySchema = z.object({
  scope: z.enum(['organization', 'team']),
  teamId: z.string().uuid().optional(),
  /** null clears this level (a team then uses the organisation's choices). */
  value: ModelTiersValueSchema.nullable(),
  /** Organisation only: teams may not set their own. Ignored at a team. */
  locked: z.boolean().optional(),
})
```

### Routes

| Route | Gate | Answer |
|---|---|---|
| `GET /api/inference/model-tiers?agentId=` | any signed-in member | `EffectiveModelTiers`, resolved for the same team `GET /api/agents/models` uses (the agent's team, else the session team) |
| `GET /api/inference/model-tiers/settings?scope=organization` | owner (as the organisation catalogue) | `ModelTiersSettings` |
| `GET /api/inference/model-tiers/settings?scope=team&teamId=` | owner or admin, team in the organisation (as the team catalogue) | `ModelTiersSettings` |
| `PUT /api/inference/model-tiers/settings` | same gates by `scope` | `ModelTiersSettings` after the write |

Write refusals (400 unless noted): `MODEL_TIERS_DUPLICATE_LEVEL`,
`MODEL_TIERS_DUPLICATE_MODEL`, `MODEL_TIERS_EMPTY` (enabled with no tier),
`MODEL_TIER_MODEL_UNAVAILABLE` (pair not selectable at the scope — an
unchanged level passes, as `previousSelection` does for agents),
`SETTING_LOCKED_ABOVE` (409, team under an organisation lock), `503` with
Ledger's code when the catalogue cannot be read for validation. The generic
`PUT /api/settings/scoped/:key` refuses this key, so validation cannot be
bypassed. A write emits `inference.model_tiers.updated` (scope, teamId,
enabled, tier count, locked — no model names needed).

### Admin facade — `admin/src/facades/inference-models/model-tiers.ts`

```ts
useEffectiveModelTiers(agentId?: string)               // GET /api/inference/model-tiers
useModelTierSettings(scope: 'organization' | 'team', teamId?: string)
useSaveModelTierSettings()                             // PUT, invalidates both
```

## Surface

| Screen | Element | Goes to |
|---|---|---|
| Admin › AI models (both scopes) | "Simple model choices" section above the catalogue — home | — |
| An agent's Settings › Model and limits, New agent | the model picker lists the levels, cheapest first, each with a cost meter and its model in small type; a person's own plans and computers follow | picks a level |
| The Design Assistant on those pages | is shown, and may set, only what the picker offers | — |
| An agent's About tab, a channel's agent drawer | the level name and cost, real model in small type | — |
| A team's page › Overrides | "Simple model choices" row with inheritance chips | `/admin/models?scope=team:<id>` |

As built:

- A new agent starts on the lowest level offered, and waits for the choices
  to load, so it never starts on a model they hide.
- An agent already on a model outside the choices keeps it: the picker lists
  it under "Current model" by its real name.
- Choices that are on but offer nothing — every level's model switched off or
  withdrawn — say so in the picker rather than showing the catalogue again.
- A failed read of the effective choices lists every model: the read decides
  presentation, not what may run.
- The Agent Designer's chat proposal card is not relabelled. Its model
  dropdown is card content the Designer writes, so it follows the models the
  Designer is shown, not this picker.

Browser proof: `pnpm --filter @nessie/admin test:e2e:model-tiers` (a pure
fixture suite, 1280 and 390 px).
