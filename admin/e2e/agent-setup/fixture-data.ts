import {
  AgentRecordSchema,
  estimateModelTierYield,
  type ModelTierAssignment,
  type ModelTierOffers,
  type ModelTierTokenPrice,
} from '@nessie/schemas'

import type { AgentModelOption, AgentRecord } from '../../src/lib/api-client'

/**
 * What the agent-setup fixture answers with
 * (docs/plans/2026-10-05-agent-setup-modes.md). `?levels=` picks what the
 * team is offered: `three` (the default — Low, Medium, High, each with an
 * estimate), `five` (Low to Max, one with a single figure, one on a model
 * with no published price), `bare` (three levels on an installation that
 * states no conversion, so no estimates) and `none` (this Nessie has no model
 * for where the team's models may run).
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

/** The models the levels run on, by id, as the model service names them. */
const MODELS: Record<string, { displayName: string; providerDisplayName: string }> = {
  'claude-opus-5': { displayName: 'Claude Opus 5', providerDisplayName: 'Anthropic' },
  'claude-sonnet-5': { displayName: 'Claude Sonnet 5', providerDisplayName: 'Anthropic' },
  'gemini-3-pro': { displayName: 'Gemini 3 Pro', providerDisplayName: 'Google' },
  'gpt-5-mini': { displayName: 'GPT-5 mini', providerDisplayName: 'OpenAI' },
  'gpt-5-nano': { displayName: 'GPT-5 nano', providerDisplayName: 'OpenAI' },
}

const plan: AgentModelOption = {
  displayName: 'GPT-5 (ChatGPT Plus)',
  model: 'gpt-5',
  modelSubscriptionId: '71000000-0000-4000-8000-000000000006',
  provider: 'openai-subscription',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
}

/** `GET /api/v1/agents/models`: a person's own models. The organisation's are the levels. */
export const modelOptions = (): AgentModelOption[] => [plan]

/** US dollars per million tokens, as the model service publishes them. Gemini has none. */
const prices: Record<string, ModelTierTokenPrice> = {
  'claude-opus-5': { inputPerMillion: 15, outputPerMillion: 75 },
  'claude-sonnet-5': { inputPerMillion: 3, outputPerMillion: 15 },
  'gpt-5-mini': { inputPerMillion: 0.25, outputPerMillion: 2 },
  'gpt-5-nano': { inputPerMillion: 0.05, outputPerMillion: 0.4 },
}
const REFERENCE_CREDITS = 10_000
const CREDITS_PER_USD = 1300

const three: ModelTierAssignment[] = [
  { effort: 'none', model: 'gpt-5-nano', provider: 'openai', tier: 'low' },
  { effort: 'medium', model: 'gpt-5-mini', provider: 'openai', tier: 'medium' },
  { effort: 'high', model: 'claude-sonnet-5', provider: 'anthropic', tier: 'high' },
]
// Extra high's dearest model buys 46 replies or 2 longer tasks; Max's has no
// published price, so it carries no estimate.
const five: ModelTierAssignment[] = [
  ...three,
  { effort: 'high', model: 'claude-opus-5', provider: 'anthropic', tier: 'xhigh' },
  { effort: 'high', model: 'gemini-3-pro', provider: 'google', tier: 'max' },
]

/** `GET /api/v1/inference/tiers`: the levels as the server answers them, each with its estimate at the prices above. */
export const tierOffers = (levels: string): ModelTierOffers => {
  if (levels === 'none') {
    return { referenceCredits: null, residency: 'eu', residencySource: 'organisation_default', surchargePercent: 10, tiers: [] }
  }
  const creditsPerUsd = levels === 'bare' ? null : CREDITS_PER_USD
  const tiers = (levels === 'five' ? five : three).map((assignment) => ({
    ...assignment,
    displayName: MODELS[assignment.model]?.displayName ?? assignment.model,
    estimate: estimateModelTierYield({
      creditsPerUsd,
      price: prices[assignment.model] ?? null,
      referenceCredits: REFERENCE_CREDITS,
    }),
    providerDisplayName: MODELS[assignment.model]?.providerDisplayName ?? assignment.provider,
    // `admins=xhigh` and the like make a level open to admins only.
    access: (levels.includes(`admins=${assignment.tier}`) ? 'admins' : 'everyone') as 'admins' | 'everyone',
    selectable: !levels.includes(`admins=${assignment.tier}`),
  }))
  return {
    referenceCredits: tiers.some((tier) => tier.estimate) ? REFERENCE_CREDITS : null,
    residency: 'global',
    residencySource: 'organisation_default',
    surchargePercent: 0,
    tiers,
  }
}

const tool = (id: string, label: string, category: string, description: string, extra: Record<string, unknown> = {}) =>
  ({ builtin: true, category, description, enabled: true, id, label, ...extra })

/** `GET /api/v1/integrations/tools`: enough of the catalogue for the web question and a tool list worth folding. */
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

/** An agent that exists, for its Settings tab: on Medium, or on its owner's own plan. */
export const agent = (current: string): AgentRecord => AgentRecordSchema.parse({
  channelIds: [],
  createdAt: '2026-09-30T09:00:00.000Z',
  defaultRunCreditCap: null,
  effort: 'medium',
  id: AGENT_ID,
  lastActivityAt: '2026-10-01T09:00:00.000Z',
  ...(current === 'custom'
    ? { model: plan.model, modelSubscriptionId: plan.modelSubscriptionId, provider: plan.provider }
    : { modelTier: 'medium' }),
  name: 'Delivery Helper',
  organizationId: ORG,
  ownerUserId: USER,
  role: 'Customer support',
  status: 'idle',
  systemManaged: false,
  systemPrompt: 'Answer customers\' questions about delivery times.',
  teamId: TEAM,
  todosEnabled: false,
  toolPolicy: current === 'mixed' ? { web_fetch: false } : {},
  updatedAt: '2026-10-01T09:00:00.000Z',
  // A subscription is a choice for its owner's private agent. Shared agents
  // deliberately exclude these catalogue rows, even for their owner.
  visibility: current === 'custom' ? 'private' : 'team',
})
