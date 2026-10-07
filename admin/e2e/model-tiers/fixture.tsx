import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'

import { AgentModelField } from '../../src/components/features/agents/designer/AgentModelField'
import { ModelChoicesScreen } from '../../src/components/features/inference-models/home/ModelChoicesScreen'
import type { ModelsScope } from '../../src/components/features/inference-models/home/models-home-model'
import { AgentModelChip } from '../../src/components/features/model-tiers/AgentModelChip'
import { draftWrite, type TiersDraft } from '../../src/components/features/model-tiers/model-tiers-draft'
import { ModelTierLabel } from '../../src/components/features/model-tiers/ModelTierLabel'
import { Notice } from '../../src/components/primitives/Notice'
import type {
  ModelTier,
  ModelTierChoice,
  ModelTiersSettings as Settings,
  ModelTiersValue,
  WriteModelTiersSettingsBody,
} from '../../src/facades/inference-models/model-tiers'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentModelOption } from '../../src/lib/api-client'
import { toChoicesSettings } from '../../src/pages/admin/choices-settings'
import '../../src/styles.css'

/**
 * Simple model choices over a stubbed API
 * (docs/plans/2026-09-28-simple-model-choices.md).
 *
 * The real `ModelChoicesScreen` (over `toChoicesSettings`, exactly as the
 * route feeds it), `AgentModelField`, `ModelTierLabel` and `AgentModelChip`
 * render; only the transport is fake, and every write lands on
 * `window.__modelTiersFixture.writes` for the runner. `?scenario=` picks:
 * `organisation` (the owner's ladder, one level on a model switched off
 * since), `team` (a team using its organisation's choices), `locked` (a team
 * whose organisation locked them), `empty` (an organisation with nothing set
 * yet), `picker` (an agent's model field with choices on, a linked plan and
 * an agent on a model outside the choices when `&current=kimi`) and `labels`
 * (an agent's model named by its choice on the About tab and in a channel's
 * agent drawer).
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'organisation'
const TEAM_ID = '70000000-0000-4000-8000-000000000001'
const AGENT_ID = '70000000-0000-4000-8000-000000000002'
const TEAM: ModelsScope = { kind: 'team', teamId: TEAM_ID, teamName: 'Product' }

const choice = (provider: string, providerDisplayName: string, model: string, displayName: string): ModelTierChoice =>
  ({ displayName, model, provider, providerDisplayName })

const choices: ModelTierChoice[] = [
  choice('openai', 'OpenAI', 'gpt-5-nano', 'GPT-5 nano'),
  choice('openai', 'OpenAI', 'gpt-5-mini', 'GPT-5 mini'),
  choice('openai', 'OpenAI', 'gpt-5', 'GPT-5'),
  choice('anthropic', 'Anthropic', 'claude-sonnet-5', 'Claude Sonnet 5'),
  choice('anthropic', 'Anthropic', 'claude-opus-5', 'Claude Opus 5'),
  choice('google', 'Google', 'gemini-3-pro', 'Gemini 3 Pro'),
]

const tiers: ModelTier[] = [
  { label: null, level: 1, model: 'gpt-5-nano', provider: 'openai' },
  { label: null, level: 2, model: 'gpt-5-mini', provider: 'openai' },
  { label: 'Deep work', level: 3, model: 'claude-sonnet-5', provider: 'anthropic' },
  { label: null, level: 5, model: 'claude-opus-5', provider: 'anthropic' },
]

// Kimi was a level-4 model until an owner switched it off on this page.
const withdrawn: ModelTier = { label: null, level: 4, model: 'kimi-k2', provider: 'kimi' }
const orgValue: ModelTiersValue = { enabled: true, tiers: [...tiers.slice(0, 3), withdrawn, tiers[3]!] }

const settingsFor = (scenarioName: string): Settings => {
  if (scenarioName === 'team' || scenarioName === 'locked') {
    return {
      above: { setAtScope: 'organization', value: { enabled: true, tiers } },
      catalogueError: null,
      choices,
      own: { locked: false, value: null },
      resolved: {
        lockedAtScope: scenarioName === 'locked' ? 'organization' : null,
        setAtScope: 'organization',
        value: { enabled: true, tiers },
      },
      scope: 'team',
      teamId: TEAM_ID,
    }
  }
  const own = scenarioName === 'empty' ? null : orgValue
  return {
    // No installation defaults: the organisation's ladder is the top of the cascade here.
    above: { setAtScope: null, value: null },
    catalogueError: null,
    choices,
    own: { locked: false, value: own },
    resolved: { lockedAtScope: null, setAtScope: own ? 'organization' : null, value: own },
    scope: 'organization',
    teamId: null,
  }
}

const fixture = {
  settings: settingsFor(scenario),
  writes: [] as WriteModelTiersSettingsBody[],
}
Object.assign(window, { __modelTiersFixture: fixture })

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  if (url.pathname === '/api/inference/model-tiers/settings') return fixture.settings
  if (url.pathname === '/api/inference/model-tiers') return { enabled: true, tiers }
  throw new Error(`The fixture has no answer for GET ${path}`)
}

const put = async (path: string, body: WriteModelTiersSettingsBody): Promise<unknown> => {
  if (path !== '/api/inference/model-tiers/settings') throw new Error(`The fixture has no answer for PUT ${path}`)
  fixture.writes.push(body)
  const value = body.value
  fixture.settings = {
    ...fixture.settings,
    own: { locked: body.locked ?? false, value },
    resolved: { ...fixture.settings.resolved, setAtScope: value ? body.scope : 'organization', value: value ?? fixture.settings.resolved.value },
  }
  return fixture.settings
}

const client = {
  delete: async () => ({ ok: true }),
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
  patch: async () => ({ ok: true }),
  post: async () => ({ ok: true }),
  put,
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const asOption = (entry: ModelTierChoice): AgentModelOption => ({ ...entry, source: 'ledger' })
const kimi: AgentModelOption = {
  displayName: 'Kimi K2', model: 'kimi-k2', provider: 'kimi', providerDisplayName: 'Kimi', source: 'ledger',
}
const plan: AgentModelOption = {
  displayName: 'GPT-5 (ChatGPT Plus)',
  model: 'gpt-5',
  modelSubscriptionId: '70000000-0000-4000-8000-000000000003',
  provider: 'openai-subscription',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
}
const pickerOptions: AgentModelOption[] = [...choices.map(asOption), kimi, plan]

const PickerScenario = () => {
  const startOn = params.get('current') === 'kimi' ? kimi : pickerOptions[1] ?? null
  const [selected, setSelected] = useState<AgentModelOption | null>(startOn)
  return (
    <div className="max-w-xl" data-testid="picker">
      <AgentModelField
        agentId={AGENT_ID}
        disabled={false}
        loading={false}
        model={selected?.model ?? ''}
        onLocalBindingChange={() => undefined}
        onSelect={setSelected}
        options={pickerOptions}
        provider={selected?.provider ?? ''}
        selected={selected}
        streaming={false}
        tiers={tiers}
      />
    </div>
  )
}

const LabelsScenario = () => (
  <div className="grid max-w-xl gap-8">
    <dl className="grid gap-2 text-sm sm:grid-cols-[10rem_1fr]" data-testid="about">
      <dt className="text-[color:var(--tx3)]">Role</dt>
      <dd className="text-[color:var(--tx)]">Sales researcher</dd>
      <dt className="text-[color:var(--tx3)]">Model</dt>
      <dd className="text-[color:var(--tx)]">
        <ModelTierLabel displayName="GPT-5 mini" model="gpt-5-mini" provider="openai" providerDisplayName="OpenAI" tiers={tiers} />
      </dd>
      <dt className="text-[color:var(--tx3)]">Another agent</dt>
      <dd className="text-[color:var(--tx)]">
        <ModelTierLabel displayName="Kimi K2" model="kimi-k2" provider="kimi" providerDisplayName="Kimi" tiers={tiers} />
      </dd>
    </dl>
    <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold" data-testid="drawer-chips">
      <span className="rounded bg-[var(--overlay-weak)] px-1.5 py-0.5 uppercase tracking-[0.16em] text-[color:var(--tx3)]">
        idle
      </span>
      <AgentModelChip agentId={AGENT_ID} model="claude-opus-5" provider="anthropic" />
    </div>
  </div>
)

/** The Simple choices page as its route feeds it, over the fake transport. */
const ChoicesScenario = () => {
  const [settings, setSettings] = useState(fixture.settings)
  const [saved, setSaved] = useState(false)
  const team = settings.scope === 'team'
  const onSave = (draft: TiersDraft) => {
    void put('/api/inference/model-tiers/settings', draftWrite(draft, settings.scope, team ? TEAM_ID : undefined))
      .then((next) => {
        setSettings(next as Settings)
        setSaved(true)
      })
  }
  return (
    <div className="flex h-screen flex-col" data-testid={`model-tiers-${settings.scope}`}>
      <ModelChoicesScreen
        key={JSON.stringify(settings.own)}
        initialHelpOpen={false}
        notice={saved ? <Notice role="status" size="sm" tone="success">Simple model choices saved.</Notice> : null}
        onBack={() => undefined}
        onSave={onSave}
        scope={team ? TEAM : { kind: 'organisation' }}
        settings={toChoicesSettings(settings)}
      />
    </div>
  )
}

const Scenario = () => {
  if (scenario === 'picker') return <PickerScenario />
  if (scenario === 'labels') return <LabelsScenario />
  return <ChoicesScenario />
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}>
      <MemoryRouter>
        <main className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
          <Scenario />
        </main>
      </MemoryRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
