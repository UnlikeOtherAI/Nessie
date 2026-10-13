import { AgentRecordSchema, estimateModelTierYield, type ModelTier, type ModelTierTokenPrice } from '@nessie/schemas'

import type {
  EffectiveModelTiers,
  InstallationModelTiersSettings,
  InstallationModelTiersValue,
  ModelTierChoice,
  ModelTiersSettings,
} from '../../src/facades/inference-models/model-tiers'
import type { AgentModelOption, AgentRecord } from '../../src/lib/api-client'

/**
 * What the agent-setup fixture answers with
 * (docs/plans/2026-10-05-agent-setup-modes.md). `?levels=` picks the ladder:
 * `three` (the default — Basic, Standard, Advanced, each with an estimate),
 * `five` (every level, one with a single figure, one on a model with no
 * published price), `bare` (three levels on an installation that states no
 * conversion, so no estimates), `unusable` (levels whose models are all
 * switched off here) and `none` (nobody has set levels).
 *
 * Estimates are worked out here the way the server does it — the real
 * `estimateModelTierYield` over the prices below — so the fixture's figures
 * are ones the product could show.
 */

export const ORG = '71000000-0000-4000-8000-000000000001'
export const TEAM = '71000000-0000-4000-8000-000000000002'
export const PROJECT = '71000000-0000-4000-8000-000000000003'
export const USER = '71000000-0000-4000-8000-000000000004'
export const AGENT_ID = '71000000-0000-4000-8000-000000000005'

const choice = (provider: string, providerDisplayName: string, model: string, displayName: string): ModelTierChoice =>
  ({ displayName, model, provider, providerDisplayName })

export const choices: ModelTierChoice[] = [
  choice('openai', 'OpenAI', 'gpt-5-nano', 'GPT-5 nano'),
  choice('openai', 'OpenAI', 'gpt-5-mini', 'GPT-5 mini'),
  choice('openai', 'OpenAI', 'gpt-5', 'GPT-5'),
  choice('anthropic', 'Anthropic', 'claude-sonnet-5', 'Claude Sonnet 5'),
  choice('anthropic', 'Anthropic', 'claude-opus-5', 'Claude Opus 5'),
  choice('google', 'Google', 'gemini-3-pro', 'Gemini 3 Pro'),
]

const kimi: AgentModelOption = {
  displayName: 'Kimi K2', model: 'kimi-k2', provider: 'kimi', providerDisplayName: 'Kimi', source: 'ledger',
}
const plan: AgentModelOption = {
  displayName: 'GPT-5 (ChatGPT Plus)',
  model: 'gpt-5',
  modelSubscriptionId: '71000000-0000-4000-8000-000000000006',
  provider: 'openai-subscription',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
}

/** `GET /api/agents/models`: the organisation's models first, as the server sends them. */
export const modelOptions = (levels: string): AgentModelOption[] => levels === 'unusable'
  ? [kimi, plan]
  : [...choices.map((entry): AgentModelOption => ({ ...entry, source: 'ledger' })), kimi, plan]

/** US dollars per million tokens, as the model service publishes them. Gemini has none. */
const prices: Record<string, ModelTierTokenPrice> = {
  'claude-opus-5': { inputPerMillion: 15, outputPerMillion: 75 },
  'claude-sonnet-5': { inputPerMillion: 3, outputPerMillion: 15 },
  'gpt-5': { inputPerMillion: 1.25, outputPerMillion: 10 },
  'gpt-5-mini': { inputPerMillion: 0.25, outputPerMillion: 2 },
  'gpt-5-nano': { inputPerMillion: 0.05, outputPerMillion: 0.4 },
}
const REFERENCE_CREDITS = 10_000
const CREDITS_PER_USD = 1300

const three: ModelTier[] = [
  { label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
  { label: null, level: 2, model: 'gpt-5-mini', provider: 'openai' },
  { label: null, level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
]
// Level 4's dearest model buys 46 replies or 2 longer tasks; level 5's has no
// published price, so it carries no estimate.
const five: ModelTier[] = [
  ...three,
  { label: 'Deep work', level: 4, model: 'claude-opus-5', provider: 'anthropic' },
  { label: null, level: 5, model: 'gemini-3-pro', provider: 'google' },
]

/** A ladder as the server answers it: each level with its estimate at the prices above. */
export const withEstimates = (
  tiers: readonly ModelTier[],
  value: Pick<InstallationModelTiersValue, 'creditsPerUsd' | 'referenceCredits'>,
): EffectiveModelTiers['ladder'] => tiers.map((tier) => ({
  ...tier,
  estimate: estimateModelTierYield({
    creditsPerUsd: value.creditsPerUsd,
    price: prices[tier.model] ?? null,
    referenceCredits: value.referenceCredits,
  }),
}))

export const effectiveTiers = (levels: string): EffectiveModelTiers => {
  if (levels === 'none') return { enabled: false, ladder: [], referenceCredits: null, tiers: [] }
  const ladder = withEstimates(levels === 'five' ? five : three, {
    creditsPerUsd: levels === 'bare' ? null : CREDITS_PER_USD,
    referenceCredits: REFERENCE_CREDITS,
  })
  return {
    enabled: false,
    ladder,
    referenceCredits: ladder.some((tier) => tier.estimate) ? REFERENCE_CREDITS : null,
    tiers: [],
  }
}

export const installationSettings = (empty: boolean): InstallationModelTiersSettings => {
  const value: InstallationModelTiersValue | null = empty ? null : {
    creditsPerUsd: CREDITS_PER_USD,
    enabled: false,
    referenceCredits: REFERENCE_CREDITS,
    tiers: three,
  }
  return {
    catalogueError: null,
    choices,
    locked: false,
    preview: value ? withEstimates(value.tiers, value) : [],
    value,
  }
}

/** An organisation on Admin › AI models, with the installation's defaults above it. */
export const organisationSettings = (locked: boolean, own: boolean, hasInstallation = true): ModelTiersSettings => {
  const installation = hasInstallation ? { enabled: false, tiers: three } : null
  const ownValue = own ? { enabled: true, tiers: five.slice(1, 4) } : null
  return {
    // With `&installation=empty` the operator has set nothing: no source to choose.
    above: { setAtScope: installation ? 'installation' : null, value: installation },
    catalogueError: null,
    choices,
    own: { locked: false, value: ownValue },
    resolved: {
      lockedAtScope: locked ? 'installation' : null,
      setAtScope: ownValue && !locked ? 'organization' : installation ? 'installation' : null,
      value: locked ? installation : ownValue ?? installation,
    },
    scope: 'organization',
    teamId: null,
  }
}

const tool = (id: string, label: string, category: string, description: string, extra: Record<string, unknown> = {}) =>
  ({ builtin: true, category, description, enabled: true, id, label, ...extra })

/** `GET /api/tools`: enough of the catalogue for the web question and a tool list worth folding. */
export const tools = [
  tool('web_search', 'Web Search', 'web', 'Search the public web.'),
  tool('web_fetch', 'Web Fetch', 'web', 'Read a public web page.'),
  tool('http_fetch', 'HTTP Fetch', 'web', 'Make a generic HTTP request.'),
  tool('deep_water_run_update', 'Deep research', 'web', 'Run deep research.', { requiresExplicitGrant: true }),
  tool('kb_search', 'Search knowledge', 'knowledge', 'Search the knowledge base.'),
  tool('kb_document_read', 'Read document', 'knowledge', 'Read a knowledge document.'),
  tool('message_send', 'Send message', 'conversation', 'Post a message.'),
  tool('file_read', 'Read file', 'files', 'Read a file.'),
]

/** An agent that exists, for its Settings tab: on Standard, or on a model that is no level. */
export const agent = (current: string): AgentRecord => AgentRecordSchema.parse({
  channelIds: [],
  createdAt: '2026-09-30T09:00:00.000Z',
  defaultRunCreditCap: null,
  effort: 'medium',
  id: AGENT_ID,
  lastActivityAt: '2026-10-01T09:00:00.000Z',
  model: current === 'custom' ? kimi.model : 'gpt-5-mini',
  name: 'Delivery Helper',
  organizationId: ORG,
  ownerUserId: USER,
  provider: current === 'custom' ? kimi.provider : 'openai',
  role: 'Customer support',
  status: 'idle',
  systemManaged: false,
  systemPrompt: 'Answer customers\' questions about delivery times.',
  teamId: TEAM,
  todosEnabled: false,
  toolPolicy: current === 'mixed' ? { web_fetch: false } : {},
  updatedAt: '2026-10-01T09:00:00.000Z',
  visibility: 'team',
})
