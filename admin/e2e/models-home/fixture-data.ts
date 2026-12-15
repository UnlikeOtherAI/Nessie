import {
  AGENT_MODEL_TIERS,
  BUILT_IN_MODEL_TIER_PLAN,
  effectiveLevelAccess,
  hostingRegionOf,
  MODEL_LEVEL_ACCESS,
  MODEL_RESIDENCIES,
  MODEL_RESIDENCY_SURCHARGE_PERCENT,
  mayChooseLevel,
  regionLockOf,
  sortModelTierLadder,
  type AgentModelTier,
  type ModelLevelAccess,
  type ModelLevelAccessMap,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelTierAssignment,
  type ModelTierOffer,
  type ModelTierOffers,
  type ModelTierPlan,
  type ModelTierPlanChoice,
  type ModelTierPlanSettings,
} from '@nessie/schemas'

/**
 * Mock data for the AI models pictures: a model list as the model service
 * might publish it, the installation's plan over it, and what an
 * organisation, a team's admin or a member reads of it. Synthetic — no
 * picture claims a live catalogue, price or tariff.
 */

const choice = (
  provider: string, providerDisplayName: string, model: string, displayName: string,
): ModelTierPlanChoice => ({
  displayName, hostingRegion: regionLockOf(provider) ?? hostingRegionOf(provider), model, provider, providerDisplayName,
})

export const CHOICES: ModelTierPlanChoice[] = [
  choice('anthropic', 'Anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5'),
  choice('anthropic', 'Anthropic', 'claude-opus-5-5', 'Claude Opus 5.5'),
  choice('anthropic', 'Anthropic', 'claude-fable-5-2', 'Claude Fable 5.2'),
  choice('openai', 'OpenAI', 'gpt-6.1-terra', 'GPT-6.1 Terra'),
  choice('openai', 'OpenAI', 'gpt-6.1-sol', 'GPT-6.1 Sol'),
  choice('anthropic-us', 'Anthropic (United States)', 'claude-haiku-5-5', 'Claude Haiku 5.5'),
  choice('anthropic-us', 'Anthropic (United States)', 'claude-opus-5-5', 'Claude Opus 5.5'),
  choice('anthropic-us', 'Anthropic (United States)', 'claude-fable-5-2', 'Claude Fable 5.2'),
  choice('openai-us', 'OpenAI (United States)', 'gpt-6.1-terra', 'GPT-6.1 Terra'),
  choice('openai-us', 'OpenAI (United States)', 'gpt-6.1-sol', 'GPT-6.1 Sol'),
  choice('bedrock-eu', 'Amazon Bedrock', 'claude-haiku-5-5', 'Claude Haiku 5.5'),
  choice('bedrock-eu', 'Amazon Bedrock', 'claude-opus-5-5', 'Claude Opus 5.5'),
  choice('openai-eu', 'OpenAI (European Union)', 'gpt-6.1-terra', 'GPT-6.1 Terra'),
  choice('openai-eu', 'OpenAI (European Union)', 'gpt-6.1-sol', 'GPT-6.1 Sol'),
  choice('mistral', 'Mistral', 'mistral-large-4-0', 'Mistral Large 4'),
  // A host Nessie cannot place: it fits only Anywhere.
  choice('azure', 'Azure AI', 'phi-5', 'Phi-5'),
]

type Effort = ModelTierAssignment['effort']
const row = (tier: AgentModelTier, provider: string, model: string, effort: Effort, deepEffort?: Effort) =>
  ({ ...(deepEffort ? { deepEffort } : {}), effort, model, provider, tier })

/** The decided ladder: Claude and GPT through each place's own services; Europe runs Ultra on Opus. */
const ladderOn = (claude: string, gpt: string, ultra: ModelTierAssignment): ModelTierAssignment[] => [
  row('low', claude, 'claude-haiku-5-5', 'high', 'xhigh'),
  row('medium', claude, 'claude-haiku-5-5', 'xhigh', 'max'),
  row('high', gpt, 'gpt-6.1-terra', 'high', 'xhigh'),
  row('xhigh', gpt, 'gpt-6.1-sol', 'high', 'xhigh'),
  row('max', claude, 'claude-opus-5-5', 'high', 'xhigh'),
  ultra,
]

export const SAVED_PLAN: ModelTierPlan = {
  creditsPerUsd: 1300,
  ladders: {
    eu: ladderOn('bedrock-eu', 'openai-eu', row('ultra', 'bedrock-eu', 'claude-opus-5-5', 'max')),
    global: ladderOn('anthropic', 'openai', row('ultra', 'anthropic', 'claude-fable-5-2', 'xhigh')),
    us: ladderOn('anthropic-us', 'openai-us', row('ultra', 'anthropic-us', 'claude-fable-5-2', 'xhigh')),
  },
  referenceCredits: 1000,
}

// What 1,000 credits buy, falling as the level rises; a region costs 10% more. Figures are made up.
const ESTIMATES: Record<AgentModelTier, ModelTierOffer['estimate']> = {
  low: { replies: 2400, tasks: 110 },
  medium: { replies: 900, tasks: 42 },
  high: { replies: 310, tasks: 14 },
  xhigh: { replies: 120, tasks: 5 },
  max: { replies: 48, tasks: 2 },
  ultra: { replies: 21, tasks: null },
}
const estimateIn = (residency: ModelResidency, tier: AgentModelTier): ModelTierOffer['estimate'] => {
  const base = ESTIMATES[tier]
  const scale = 100 / (100 + MODEL_RESIDENCY_SURCHARGE_PERCENT[residency])
  return base && {
    replies: base.replies === null ? null : Math.round(base.replies * scale),
    tasks: base.tasks === null ? null : Math.round(base.tasks * scale),
  }
}

/** A ladder as people are offered it: named models, with what credits buy on each level. */
export const offersOf = (
  plan: ModelTierPlan,
  residency: ModelResidency,
  choices: readonly ModelTierPlanChoice[] = CHOICES,
): ModelTierOffer[] => sortModelTierLadder(plan.ladders[residency]).flatMap((assignment) => {
  const model = choices.find((entry) => entry.provider === assignment.provider && entry.model === assignment.model)
  return model ? [{
    ...assignment,
    displayName: model.displayName,
    estimate: plan.creditsPerUsd === null ? null : estimateIn(residency, assignment.tier),
    providerDisplayName: model.providerDisplayName,
  }] : []
})

export const previewOf = (plan: ModelTierPlan, choices: readonly ModelTierPlanChoice[] = CHOICES) =>
  Object.fromEntries(MODEL_RESIDENCIES.map((residency) => [residency, offersOf(plan, residency, choices)])) as
    ModelTierPlanSettings['preview']

const DEFAULT_MODEL = { hostingRegion: 'us' as const, model: 'claude-haiku-5-5', provider: 'anthropic' }

/**
 * What Super users › Models and levels reads. `state`: `saved`, `builtin`
 * (nothing saved), `nocatalogue` (the model list could not be read) or
 * `withdrawn` (a saved model the list no longer has).
 */
export const planSettings = (state: string | null): ModelTierPlanSettings => {
  const builtIn = state === 'builtin'
  const value = builtIn ? BUILT_IN_MODEL_TIER_PLAN : SAVED_PLAN
  const choices = state === 'withdrawn' ? CHOICES.filter((entry) => entry.model !== 'gpt-6.1-sol') : CHOICES
  return {
    catalogueError: state === 'nocatalogue'
      ? { code: 'LEDGER_MODEL_CATALOG_REQUEST_FAILED', message: 'The model service did not answer.' } : null,
    choices: state === 'nocatalogue' ? null : choices,
    deploymentDefault: DEFAULT_MODEL,
    preview: previewOf(value, choices),
    saved: !builtIn,
    value,
  }
}


/** Everything the address can say about where models run and who may choose a level. */
export type ResidencySeed = {
  /** Agents on each level, organisation-wide and in the working team. */
  agents: Partial<Record<AgentModelTier, number>>
  /** Counts the switch's confirms read. */
  impact: { elsewhere: number; ownPlace: number; stricter: number }
  /** The organisation's choice; `null` is "chosen nothing", which is Anywhere. */
  organisation: ModelResidency | null
  organisationAccess: ModelLevelAccessMap
  required: boolean
  /** Who is looking: an organisation owner or admin, the working team's owner or admin, or a member. */
  viewer: 'manager' | 'member' | 'teamAdmin'
  /** A place this Nessie has no model for. */
  without: ModelResidency | null
  /** The team's own place, and its stricter level values. */
  team: ModelResidency | null
  teamAccess: ModelLevelAccessMap
  /** No team in the session. */
  noTeam: boolean
}

const TEAM_ID = '70000000-0000-4000-8000-000000000001'

const accessMap = (value: string | null): ModelLevelAccessMap => Object.fromEntries((value ?? '').split(',')
  .map((pair) => pair.split(':'))
  .filter((pair): pair is [AgentModelTier, ModelLevelAccess] =>
    (AGENT_MODEL_TIERS as readonly string[]).includes(pair[0] ?? '')
    && (MODEL_LEVEL_ACCESS as readonly string[]).includes(pair[1] ?? '')))

const residencyParam = (value: string | null): ModelResidency | null =>
  MODEL_RESIDENCIES.find((residency) => residency === value) ?? null

/**
 * The address as a seed. `org`, `own` and `without` name places;
 * `required=1` turns the switch on; `access=ultra:admins,max:no_one` and
 * `teamaccess=high:admins` set who may choose; `elsewhere`, `stricter`,
 * `ownplace` and `agents=ultra:4` are the counts; `viewer` is
 * `manager|teamAdmin|member` (`reader` reads as member); `noteam=1` drops the team.
 */
export const seedFromSearch = (search: string): ResidencySeed => {
  const params = new URLSearchParams(search)
  const viewer = params.get('viewer')
  const count = (key: string) => Number(params.get(key) ?? 0) || 0
  return {
    agents: Object.fromEntries((params.get('agents') ?? 'ultra:4,max:2').split(',').map((pair) => pair.split(':'))
      .filter((pair) => (AGENT_MODEL_TIERS as readonly string[]).includes(pair[0] ?? ''))
      .map(([tier, value]) => [tier, Number(value) || 0])),
    impact: { elsewhere: count('elsewhere'), ownPlace: count('ownplace'), stricter: count('stricter') },
    noTeam: params.get('noteam') === '1',
    organisation: residencyParam(params.get('org')),
    organisationAccess: accessMap(params.get('access')),
    required: params.get('required') === '1',
    team: residencyParam(params.get('own')),
    teamAccess: accessMap(params.get('teamaccess')),
    viewer: viewer === 'teamAdmin' ? 'teamAdmin' : viewer === 'reader' || viewer === 'member' ? 'member' : 'manager',
    without: residencyParam(params.get('without')),
  }
}

const laddersOf = (without: ModelResidency | null): ModelResidencySettings['ladders'] => Object.fromEntries(
  MODEL_RESIDENCIES.map((residency) => [residency, residency === without ? [] : offersOf(SAVED_PLAN, residency)]),
) as ModelResidencySettings['ladders']

/** What Admin › AI models reads: the one residency read, at team scope unless the session has no team. */
export const residencySettings = (seed: ResidencySeed): ModelResidencySettings => {
  const organisation = seed.organisation ?? 'global'
  const organisationAccess = effectiveLevelAccess({ organisation: seed.organisationAccess, required: true, team: null })
  const manager = seed.viewer === 'manager'
  return {
    canEdit: { organisation: manager, team: !seed.noTeam && !seed.required },
    impact: manager ? {
      agentsOnLevel: seed.agents,
      teamsElsewhere: seed.impact.elsewhere,
      teamsStricterLevels: seed.impact.stricter,
      teamsWithOwnPlace: seed.impact.ownPlace,
    } : null,
    ladders: laddersOf(seed.without),
    organisation: {
      chosen: seed.organisation !== null, levelAccess: organisationAccess, required: seed.required, value: organisation,
    },
    referenceCredits: 1000,
    scope: seed.noTeam ? 'organization' : 'team',
    surchargePercent: MODEL_RESIDENCY_SURCHARGE_PERCENT,
    team: seed.noTeam ? null : {
      effective: seed.required ? organisation : seed.team ?? organisation,
      effectiveLevelAccess: effectiveLevelAccess({
        organisation: seed.organisationAccess, required: seed.required, team: seed.teamAccess,
      }),
      levelAccess: seed.teamAccess,
      source: seed.required ? 'organisation_required' : seed.team ? 'team' : 'organisation_default',
      value: seed.team,
    },
    teamAgentsOnLevel: seed.noTeam ? null : Object.fromEntries(
      Object.entries(seed.agents).map(([tier, value]) => [tier, Math.min(value ?? 0, 1)]),
    ),
    teamId: seed.noTeam ? null : TEAM_ID,
  }
}

/** What the working team's people are offered (`GET /api/v1/inference/tiers`), for the seed's viewer. */
export const offersFor = (seed: ResidencySeed, isAdmin: boolean): ModelTierOffers => {
  const settings = residencySettings(seed)
  const residency = settings.team?.effective ?? settings.organisation.value
  const map = settings.team?.effectiveLevelAccess ?? settings.organisation.levelAccess
  const access = (tier: AgentModelTier): ModelLevelAccess => map[tier] ?? 'everyone'
  return {
    referenceCredits: 1000,
    residency,
    residencySource: settings.team?.source ?? 'organisation_default',
    surchargePercent: MODEL_RESIDENCY_SURCHARGE_PERCENT[residency],
    tiers: settings.ladders[residency]
      .filter((offer) => access(offer.tier) !== 'no_one')
      .map((offer) => ({
        ...offer, access: access(offer.tier), selectable: mayChooseLevel(access(offer.tier), isAdmin),
      })),
  }
}
