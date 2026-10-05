import type {
  EffectiveModelTiers,
  InstallationModelTiersSettings,
  ModelTierChoice,
  ModelTiersSettings,
} from '../../src/facades/inference-models/model-tiers'
import type { AgentModelOption, AgentRecord } from '../../src/lib/api-client'

/**
 * What the agent-setup fixture answers with
 * (docs/plans/2026-10-05-agent-setup-modes.md). `?levels=` picks the ladder:
 * `three` (the default — Basic, Standard, Advanced, each with an estimate),
 * `five` (every level, one with a single figure, one with none), `bare` (three
 * levels and no estimates), `unusable` (levels whose models are all switched
 * off here) and `none` (nobody has set levels).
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

const three: EffectiveModelTiers['ladder'] = [
  { estimate: { replies: 2500, tasks: 120 }, label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
  { estimate: { replies: 600, tasks: 40 }, label: null, level: 2, model: 'gpt-5-mini', provider: 'openai' },
  { estimate: { replies: 150, tasks: 9 }, label: null, level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
]
const five: EffectiveModelTiers['ladder'] = [
  ...three,
  { estimate: { replies: 90, tasks: null }, label: 'Deep work', level: 4, model: 'gpt-5', provider: 'openai' },
  { estimate: null, label: null, level: 5, model: 'claude-opus-5', provider: 'anthropic' },
]

export const effectiveTiers = (levels: string): EffectiveModelTiers => {
  if (levels === 'none') return { enabled: false, ladder: [], referenceCredits: null, tiers: [] }
  const ladder = levels === 'five' ? five
    : levels === 'bare' ? three.map((tier) => ({ ...tier, estimate: null }))
      : three
  return {
    enabled: false,
    ladder,
    referenceCredits: ladder.some((tier) => tier.estimate) ? 1000 : null,
    tiers: [],
  }
}

export const installationSettings = (empty: boolean): InstallationModelTiersSettings => ({
  catalogueError: null,
  choices,
  locked: false,
  value: empty ? null : { enabled: false, referenceCredits: 1000, tiers: three },
})

const stripEstimates = (ladder: EffectiveModelTiers['ladder']) =>
  ladder.map(({ estimate: _estimate, ...tier }) => tier)

/** An organisation on Admin › AI models, with the installation's defaults above it. */
export const organisationSettings = (locked: boolean, own: boolean): ModelTiersSettings => {
  const installation = { enabled: false, tiers: stripEstimates(three) }
  const ownValue = own ? { enabled: true, tiers: stripEstimates(five).slice(1, 4) } : null
  return {
    above: { setAtScope: 'installation', value: installation },
    catalogueError: null,
    choices,
    own: { locked: false, value: ownValue },
    resolved: {
      lockedAtScope: locked ? 'installation' : null,
      setAtScope: ownValue && !locked ? 'organization' : 'installation',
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
export const agent = (current: string): AgentRecord => ({
  createdAt: '2026-09-30T09:00:00.000Z',
  defaultRunCreditCap: null,
  effort: 'medium',
  id: AGENT_ID,
  model: current === 'custom' ? kimi.model : 'gpt-5-mini',
  name: 'Delivery Helper',
  organizationId: ORG,
  ownerUserId: USER,
  provider: current === 'custom' ? kimi.provider : 'openai',
  role: 'Customer support',
  status: 'active',
  systemManaged: false,
  systemPrompt: 'Answer customers\' questions about delivery times.',
  teamId: TEAM,
  todosEnabled: false,
  toolPolicy: current === 'mixed' ? { web_fetch: false } : {},
  updatedAt: '2026-10-01T09:00:00.000Z',
  visibility: 'team',
} as unknown as AgentRecord)
