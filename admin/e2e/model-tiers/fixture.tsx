import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type {
  ModelTierPlanSettings,
  WriteModelResidencyBody,
  WriteModelTierPlanBody,
} from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { AgentModelField } from '../../src/components/features/agents/designer/AgentModelField'
import { ModelsScopeHome } from '../../src/components/features/inference-models/home/ModelsScopeHome'
import type { ModelsScope } from '../../src/components/features/inference-models/home/models-home-model'
import { AgentModelChip } from '../../src/components/features/model-tiers/AgentModelChip'
import { ModelTierLabel } from '../../src/components/features/model-tiers/ModelTierLabel'
import { tierOptions } from '../../src/components/features/model-tiers/tier-options'
import { TIER_PLAN_TABS, TierPlanScreen, type TierPlanTab } from '../../src/components/features/model-tiers/TierPlanScreen'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentModelOption } from '../../src/lib/api-client'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { offersOf, planSettings, residencySettings, SAVED_PLAN, type ResidencySeed } from '../models-home/fixture-data'
import '../../src/styles.css'

/**
 * Model levels and where models run, in the real components over a stubbed
 * API (docs/standards/inference-model-availability.md).
 *
 * `TierPlanScreen` (fed as its route feeds it), `ModelsScopeHome`,
 * `AgentModelField`, `ModelTierLabel` and `AgentModelChip` render; only the
 * transport is fake, and every write lands on `window.__modelTiersFixture.writes`
 * for the runner. `?scenario=` picks: `plan` (Super users › Models and levels;
 * `&state=withdrawn` with a saved model the list no longer has, `&tab=`),
 * `residency` (Admin › AI models at the organisation), `residency-team` (at a
 * team under an organisation on Europe and United States; `&orglock=1` with
 * the organisation's choice fixed for every team), `picker` (an agent's model
 * field with the levels and a linked plan) and `labels` (an agent's level
 * named on the About tab and in a channel's agent drawer).
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'plan'
const TEAM_ID = '70000000-0000-4000-8000-000000000001'
const AGENT_ID = '70000000-0000-4000-8000-000000000002'
const TEAM: ModelsScope = { kind: 'team', teamId: TEAM_ID, teamName: 'Product' }

const seed: ResidencySeed = {
  organisation: scenario === 'residency-team' ? 'eu_us' : null,
  organisationLocked: params.get('orglock') === '1',
  scope: scenario === 'residency-team' ? 'team' : 'organisation',
  team: null,
  without: null,
}

type Write = { body: unknown; path: string }
const fixture = {
  plan: planSettings(params.get('state')),
  residency: residencySettings(seed),
  seed,
  writes: [] as Write[],
}
Object.assign(window, { __modelTiersFixture: fixture })

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  if (url.pathname === '/api/inference/tier-plan') return fixture.plan
  if (url.pathname === '/api/inference/residency') return fixture.residency
  if (url.pathname === '/api/inference/tiers') {
    return { referenceCredits: 1000, residency: 'global', tiers: offersOf(SAVED_PLAN, 'global') }
  }
  if (url.pathname === '/api/organizations/current') return { administration: { status: 'allowed' }, id: TEAM_ID, name: 'Kilo Mayo' }
  if (url.pathname === '/api/settings/scoped') return { settings: [] }
  throw new Error(`The fixture has no answer for GET ${path}`)
}

const put = async (path: string, body: unknown): Promise<unknown> => {
  fixture.writes.push({ body, path })
  if (path === '/api/inference/tier-plan') {
    const value = (body as WriteModelTierPlanBody).value ?? SAVED_PLAN
    fixture.plan = {
      ...fixture.plan,
      preview: { eu: offersOf(value, 'eu'), eu_us: offersOf(value, 'eu_us'), global: offersOf(value, 'global') },
      saved: true,
      value,
    }
    return fixture.plan
  }
  if (path === '/api/inference/residency') {
    const write = body as WriteModelResidencyBody
    fixture.seed = write.scope === 'team'
      ? { ...fixture.seed, team: write.value }
      : { ...fixture.seed, organisation: write.value, organisationLocked: write.locked ?? false }
    fixture.residency = residencySettings(fixture.seed)
    return fixture.residency
  }
  throw new Error(`The fixture has no answer for PUT ${path}`)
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
// Signed in, so the page asks who may administer the organisation; nobody in particular.
const session = { me: null, sessionState: 'authenticated', startupSettled: true, token: null } as AuthSessionContextValue

const plan: AgentModelOption = {
  displayName: 'GPT-5 (ChatGPT Plus)',
  model: 'gpt-5',
  modelSubscriptionId: '70000000-0000-4000-8000-000000000003',
  provider: 'openai-subscription',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
}

const PickerScenario = () => {
  const { t } = useTranslation('modelTiers')
  const options = useMemo(() => [plan, ...tierOptions(offersOf(SAVED_PLAN, 'global'), t)], [t])
  const [selected, setSelected] = useState<AgentModelOption | null>(
    () => params.get('current') === 'plan' ? plan : options.find((option) => option.model === 'medium') ?? null,
  )
  return (
    <div className="max-w-xl" data-testid="picker">
      <AgentModelField
        agentId={AGENT_ID}
        disabled={false}
        loading={false}
        model={selected?.model ?? ''}
        onSelect={setSelected}
        options={options}
        provider={selected?.provider ?? ''}
        selected={selected}
        streaming={false}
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
        <ModelTierLabel runsOn="DeepSeek V4 Flash · DeepSeek" tier="medium" />
      </dd>
      <dt className="text-[color:var(--tx3)]">Another agent</dt>
      <dd className="text-[color:var(--tx)]">
        <ModelTierLabel displayName="GPT-5 (ChatGPT Plus)" provider="openai-subscription" tier={null} />
      </dd>
    </dl>
    <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold" data-testid="drawer-chips">
      <span className="rounded bg-[var(--overlay-weak)] px-1.5 py-0.5 uppercase tracking-[0.16em] text-[color:var(--tx3)]">
        idle
      </span>
      <AgentModelChip agentId={AGENT_ID} model={undefined} modelTier="max" provider={undefined} />
    </div>
  </div>
)

/** Super users › Models and levels as its route feeds it, over the fake transport. */
const PlanScenario = () => {
  const [settings, setSettings] = useState<ModelTierPlanSettings>(fixture.plan)
  const [tab, setTab] = useState<TierPlanTab>(
    () => TIER_PLAN_TABS.find((entry) => entry === params.get('tab')) ?? 'eu',
  )
  const [query, setQuery] = useState('')
  const found = (settings.choices ?? []).filter((choice) =>
    `${choice.displayName} ${choice.model} ${choice.providerDisplayName}`.toLowerCase().includes(query.toLowerCase()))
  return (
    <div className="flex h-screen flex-col" data-testid="tier-plan">
      <TierPlanScreen
        catalogue={{
          canNext: false,
          canPrevious: false,
          label: `1–${found.length} of ${found.length}`,
          loading: false,
          models: found.map((choice) => ({ ...choice, pricingState: 'unavailable' as const })),
          onPageChange: () => undefined,
          onPageSizeChange: () => undefined,
          onQueryChange: setQuery,
          onTest: () => undefined,
          page: 0,
          pageCount: 1,
          pageSize: 25,
          query,
          total: found.length,
        }}
        initialHelpOpen={false}
        onSave={(value) => put('/api/inference/tier-plan', { value })
          .then((next) => setSettings(next as ModelTierPlanSettings))}
        onTabChange={setTab}
        settings={settings}
        tab={tab}
      />
    </div>
  )
}

const ResidencyScenario = () => (
  <div className="flex h-screen flex-col" data-testid="models-residency-page">
    <ModelsScopeHome
      scope={scenario === 'residency-team' ? TEAM : { kind: 'organisation' }}
      scopeStrip={null}
    />
  </div>
)

const Scenario = () => {
  if (scenario === 'picker') return <PickerScenario />
  if (scenario === 'labels') return <LabelsScenario />
  if (scenario === 'residency' || scenario === 'residency-team') return <ResidencyScenario />
  return <PlanScenario />
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <ApiClientProvider client={client}>
      <AuthSessionContext.Provider value={session}>
        <MemoryRouter>
          <main className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
            <Scenario />
          </main>
        </MemoryRouter>
      </AuthSessionContext.Provider>
    </ApiClientProvider>
  </QueryClientProvider>,
)
