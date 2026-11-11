import {
  BUILT_IN_MODEL_TIER_PLAN,
  hostingRegionOf,
  MODEL_RESIDENCIES,
  narrowerModelResidency,
  sortModelTierLadder,
  type AgentModelTier,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelTierOffer,
  type ModelTierPlan,
  type ModelTierPlanChoice,
  type ModelTierPlanSettings,
} from '@nessie/schemas'

/**
 * Mock data for the AI models pictures: a model list as the model service
 * might publish it, the installation's plan over it, and what an organisation
 * or a team reads of it. Synthetic — no picture claims a live catalogue, price
 * or tariff.
 */

const choice = (
  provider: string, providerDisplayName: string, model: string, displayName: string,
): ModelTierPlanChoice => ({
  displayName, hostingRegion: hostingRegionOf(provider), model, provider, providerDisplayName,
})

export const CHOICES: ModelTierPlanChoice[] = [
  choice('mistral', 'Mistral', 'ministral-8b-2512', 'Ministral 3 8B'),
  choice('mistral', 'Mistral', 'mistral-small-2603', 'Mistral Small 4'),
  choice('mistral', 'Mistral', 'mistral-large-4-0', 'Mistral Large 4'),
  choice('mistral', 'Mistral', 'codestral-2508', 'Codestral'),
  choice('openai', 'OpenAI', 'gpt-5-nano', 'GPT-5 nano'),
  choice('openai', 'OpenAI', 'gpt-5-mini', 'GPT-5 mini'),
  choice('openai', 'OpenAI', 'gpt-5', 'GPT-5'),
  choice('anthropic', 'Anthropic', 'claude-haiku-5-5', 'Claude Haiku 5.5'),
  choice('anthropic', 'Anthropic', 'claude-sonnet-5-5', 'Claude Sonnet 5.5'),
  choice('anthropic', 'Anthropic', 'claude-opus-5-5', 'Claude Opus 5.5'),
  choice('google', 'Google', 'gemini-3-flash', 'Gemini 3 Flash'),
  choice('google', 'Google', 'gemini-3-pro', 'Gemini 3 Pro'),
  choice('deepseek', 'DeepSeek', 'deepseek-v4-flash', 'DeepSeek V4 Flash'),
  choice('deepseek', 'DeepSeek', 'deepseek-v4', 'DeepSeek V4'),
  choice('kimi', 'Kimi', 'kimi-k3', 'Kimi K3'),
  choice('alibaba', 'Alibaba Cloud', 'qwen3.8-max', 'Qwen 3.8 Max'),
  // A host Nessie cannot place: it fits only Anywhere.
  choice('azure', 'Azure AI', 'phi-5', 'Phi-5'),
]

const row = (tier: AgentModelTier, provider: string, model: string, effort: ModelTierOffer['effort']) =>
  ({ effort, model, provider, tier })

/**
 * A plan the operator has saved: Europe on Mistral, a mix for Europe and
 * United States, DeepSeek at the cheap end of Anywhere.
 */
export const SAVED_PLAN: ModelTierPlan = {
  creditsPerUsd: 1300,
  ladders: {
    eu: BUILT_IN_MODEL_TIER_PLAN.ladders.eu,
    eu_us: [
      row('low', 'openai', 'gpt-5-nano', 'none'),
      row('medium', 'mistral', 'mistral-small-2603', 'none'),
      row('high', 'anthropic', 'claude-sonnet-5-5', 'medium'),
      row('xhigh', 'openai', 'gpt-5', 'high'),
      row('max', 'anthropic', 'claude-opus-5-5', 'high'),
      row('ultra', 'anthropic', 'claude-opus-5-5', 'max'),
    ],
    global: [
      row('low', 'deepseek', 'deepseek-v4-flash', 'none'),
      row('medium', 'deepseek', 'deepseek-v4-flash', 'medium'),
      row('high', 'deepseek', 'deepseek-v4', 'high'),
      row('xhigh', 'anthropic', 'claude-sonnet-5-5', 'high'),
      row('max', 'anthropic', 'claude-opus-5-5', 'high'),
    ],
  },
  referenceCredits: 1000,
}

// What 1,000 credits buy, falling as the level rises. Figures are made up.
const ESTIMATES: Record<AgentModelTier, ModelTierOffer['estimate']> = {
  low: { replies: 2400, tasks: 110 },
  medium: { replies: 900, tasks: 42 },
  high: { replies: 310, tasks: 14 },
  xhigh: { replies: 120, tasks: 5 },
  max: { replies: 48, tasks: 2 },
  ultra: { replies: 21, tasks: null },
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
    estimate: plan.creditsPerUsd === null ? null : ESTIMATES[assignment.tier],
    providerDisplayName: model.providerDisplayName,
  }] : []
})

const DEFAULT_MODEL = { hostingRegion: 'cn' as const, model: 'deepseek-v4-flash', provider: 'deepseek' }

/** Anywhere with no ladder runs on the deployment's default model, offered as one level. */
const defaultOffer: ModelTierOffer = {
  displayName: 'DeepSeek V4 Flash',
  effort: 'medium',
  estimate: null,
  model: DEFAULT_MODEL.model,
  provider: DEFAULT_MODEL.provider,
  providerDisplayName: 'DeepSeek',
  tier: 'medium',
}

const laddersOf = (plan: ModelTierPlan, without: ModelResidency | null) => Object.fromEntries(
  MODEL_RESIDENCIES.map((residency) => {
    if (residency === without) return [residency, []]
    const offers = offersOf(plan, residency)
    return [residency, offers.length === 0 && residency === 'global' ? [defaultOffer] : offers]
  }),
) as ModelResidencySettings['ladders']

/**
 * What Super users › Models and levels reads. `state`: `saved`, `builtin`
 * (nothing saved: Nessie's starting models), `nocatalogue` (the model list
 * could not be read) or `withdrawn` (a saved model the list no longer has).
 */
export const planSettings = (state: string | null): ModelTierPlanSettings => {
  const builtIn = state === 'builtin'
  const value = builtIn ? BUILT_IN_MODEL_TIER_PLAN : SAVED_PLAN
  const choices = state === 'withdrawn' ? CHOICES.filter((entry) => entry.model !== 'gpt-5') : CHOICES
  return {
    catalogueError: state === 'nocatalogue'
      ? { code: 'LEDGER_MODEL_CATALOG_REQUEST_FAILED', message: 'The model service did not answer.' } : null,
    choices: state === 'nocatalogue' ? null : choices,
    deploymentDefault: DEFAULT_MODEL,
    preview: {
      eu: offersOf(value, 'eu', choices),
      eu_us: offersOf(value, 'eu_us', choices),
      global: offersOf(value, 'global', choices),
    },
    saved: !builtIn,
    value,
  }
}

export type ResidencySeed = {
  /** The organisation's choice; `null` is "chosen nothing", which is Anywhere. */
  organisation: ModelResidency | null
  organisationLocked: boolean
  /** A residency this Nessie has no model for. */
  without: ModelResidency | null
  scope: 'organisation' | 'team'
  /** The team's own choice, at a team. */
  team: ModelResidency | null
}

/** What Admin › AI models reads at one scope. */
export const residencySettings = (seed: ResidencySeed): ModelResidencySettings => {
  const organisation = seed.organisation ?? 'global'
  const ladders = laddersOf(SAVED_PLAN, seed.without)
  if (seed.scope === 'organisation') {
    return {
      effective: organisation,
      ladders,
      organisation: null,
      own: { locked: seed.organisationLocked, value: seed.organisation },
      referenceCredits: 1000,
      scope: 'organization',
      teamId: null,
    }
  }
  const team = seed.organisationLocked ? null : seed.team
  return {
    effective: team ? narrowerModelResidency(team, organisation) : organisation,
    ladders,
    organisation: { locked: seed.organisationLocked, value: organisation },
    own: { locked: false, value: team },
    referenceCredits: 1000,
    scope: 'team',
    teamId: '70000000-0000-4000-8000-000000000001',
  }
}
