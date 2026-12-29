import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  type AgentModelTier,
  type AgentThinking,
  type ModelTierPlanSettings,
  type WriteModelLevelAccessBody,
  type WriteModelResidencyBody,
  type WriteModelResidencyRequiredBody,
  type WriteModelTierPlanBody,
} from '@nessie/schemas'
import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { AgentModelField } from '../../src/components/features/agents/designer/AgentModelField'
import { ModelsHomeScreen } from '../../src/components/features/inference-models/home/ModelsHomeScreen'
import { AgentModelChip } from '../../src/components/features/model-tiers/AgentModelChip'
import { ModelTierLabel } from '../../src/components/features/model-tiers/ModelTierLabel'
import {
  keptLevelNotice, offerForTier, presetTier, tierOfOption, tierOptions,
} from '../../src/components/features/model-tiers/tier-options'
import { TIER_PLAN_TABS, TierPlanScreen, type TierPlanTab } from '../../src/components/features/model-tiers/TierPlanScreen'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { CuratedProfile } from '../../src/facades/inference-profiles/hooks'
import type { AgentModelOption } from '../../src/lib/api-client'
import { ModelProfilesPage } from '../../src/pages/admin/ModelProfilesPage'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { AgentThinkingField } from '../../src/components/features/agents/designer/AgentThinkingField'
import {
  offersFor, planSettings, previewOf, residencySettings, SAVED_PLAN, seedFromSearch,
} from '../models-home/fixture-data'
import '../../src/styles.css'

/**
 * Model levels and where models run, in the real components over a stubbed
 * API (docs/standards/inference-model-availability.md).
 *
 * `TierPlanScreen` (fed as its route feeds it), `ModelsHomeScreen`,
 * `AgentModelField`, `ModelTierLabel` and `AgentModelChip` render; only the
 * transport is fake, and every write lands on `window.__modelTiersFixture.writes`
 * for the runner. `?scenario=` picks: `plan` (Super users › Models and levels;
 * `&state=withdrawn` with a saved model the list no longer has, `&tab=`),
 * `residency` (Admin › AI models working in the Studio team, with the seed
 * switches `models-home/fixture-data.ts` reads: `org`, `own`, `required`,
 * `access`, `teamaccess`, the counts, and `viewer=manager|teamAdmin|reader`;
 * `readError=residency|levels` fails the first settings or offers request,
 * `readError=refresh` fails the settings read after a change),
 * `profiles` (organisation owner unless `superuser=1`; `state=nocatalogue|offline`
 * fails the first model read, `refuse=once` refuses the first edit),
 * `picker` (an agent's model field with the levels, a linked plan, who may
 * choose each level — `&access=` — and Thinking; `&current=<tier>` the agent's
 * stored level, `&admin=1` an admin choosing) and `labels` (an agent's level named on
 * the About tab and in a channel's agent drawer).
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'plan'
const TEAM_ID = '70000000-0000-4000-8000-000000000001'
const AGENT_ID = '70000000-0000-4000-8000-000000000002'
const USER_ID = '70000000-0000-4000-8000-000000000004'
const superAdmin = scenario === 'profiles' && params.get('superuser') === '1'
const profilePath = '/api/v1/inference/routing-profiles'
let profile: CuratedProfile = {
  id: '70000000-0000-4000-8000-000000000007', enabled: true, label: 'Quick discovery',
  lifecycleStatus: 'approved', mode: 'single',
  routeGraph: { stages: [{ id: 'answer', model: 'claude-haiku-5-5', provider: 'anthropic', role: 'executor' }] },
}

type Write = { body: unknown; path: string }
const fixture = {
  plan: planSettings(params.get('state')),
  planReads: 0,
  profileReads: 0,
  modelReads: { residency: 0, levels: 0 },
  releaseRetry: null as (() => void) | null,
  seed: seedFromSearch(location.search),
  writes: [] as Write[],
}
// The team admin can change Studio's choices without managing the organisation.
const organisationMember = fixture.seed.viewer !== 'manager'
const viewerAdmin = fixture.seed.viewer !== 'member'
/** The one read, as the server answers it for the seed's viewer: a member is refused. */
const residencyNow = () => residencySettings(fixture.seed)
Object.assign(window, { __modelTiersFixture: fixture })

const modelRead = async (kind: 'residency' | 'levels') => {
  const attempt = ++fixture.modelReads[kind]
  const fault = params.get('readError')
  const failAt = fault === kind ? 1 : fault === 'refresh' && kind === 'residency' ? 2 : null
  if (!failAt) return
  if (attempt === failAt) throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
  if (attempt === failAt + 1 && params.get('holdRetry') === '1') {
    await new Promise<void>((resolve) => { fixture.releaseRetry = resolve })
  }
}

const get = async (path: string): Promise<unknown> => {
  const url = new URL(path, location.origin)
  if (url.pathname === profilePath) {
    fixture.profileReads += 1
    if (!superAdmin) throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
    return [profile]
  }
  if (url.pathname === '/api/v1/inference/tier-plan') {
    fixture.planReads += 1
    if (scenario === 'profiles') {
      if (!superAdmin) throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
      if (fixture.planReads > 1) return planSettings(null)
      if (params.get('state') === 'offline') throw new ApiClientError('Unavailable', 'UNAVAILABLE', 503)
    }
    return fixture.plan
  }
  if (url.pathname === '/api/v1/inference/residency') {
    await modelRead('residency')
    if (!viewerAdmin) throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
    return residencyNow()
  }
  if (url.pathname === '/api/v1/inference/tiers') {
    await modelRead('levels')
    return offersFor(fixture.seed, viewerAdmin)
  }
  if (url.pathname === '/api/v1/identity/organizations/current') {
    return { administration: { status: organisationMember ? 'forbidden' : 'allowed' }, id: TEAM_ID, name: 'Kilo Mayo' }
  }
  if (url.pathname === '/api/v1/workflows/settings/scoped') return { settings: [] }
  if (url.pathname === '/api/v1/identity/teams') return [{ id: TEAM_ID, name: 'Studio' }]
  if (url.pathname === '/api/v1/identity/users') {
    return [
      { displayName: 'Olivia Owner', email: 'olivia@example.test', id: '70000000-0000-4000-8000-000000000005', role: 'owner' },
      { displayName: 'Mia Member', email: 'mia@example.test', id: USER_ID, role: 'member' },
    ]
  }
  throw new Error(`The fixture has no answer for GET ${path}`)
}

const put = async (path: string, body: unknown): Promise<unknown> => {
  fixture.writes.push({ body, path })
  if (path === '/api/v1/inference/tier-plan') {
    const value = (body as WriteModelTierPlanBody).value ?? SAVED_PLAN
    fixture.plan = {
      ...fixture.plan,
      preview: previewOf(value),
      saved: true,
      value,
    }
    return fixture.plan
  }
  const { canEdit } = residencyNow()
  const teamWrite = path !== '/api/v1/inference/residency/required'
    && (body as WriteModelResidencyBody).scope === 'team'
  if (!viewerAdmin || !(teamWrite ? canEdit.team : canEdit.organisation)) {
    throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
  }
  if (path === '/api/v1/inference/residency') {
    const write = body as WriteModelResidencyBody
    fixture.seed = write.scope === 'team'
      ? { ...fixture.seed, team: write.value }
      : { ...fixture.seed, organisation: write.value }
    return residencyNow()
  }
  if (path === '/api/v1/inference/residency/required') {
    fixture.seed = { ...fixture.seed, required: (body as WriteModelResidencyRequiredBody).required }
    return residencyNow()
  }
  if (path === '/api/v1/inference/level-access') {
    const write = body as WriteModelLevelAccessBody
    const key = write.scope === 'team' ? 'teamAccess' : 'organisationAccess'
    const next = { ...fixture.seed[key] }
    if (write.access) next[write.tier] = write.access
    else delete next[write.tier]
    fixture.seed = { ...fixture.seed, [key]: next }
    return residencyNow()
  }
  throw new Error(`The fixture has no answer for PUT ${path}`)
}

const client = {
  delete: async () => ({ ok: true }),
  get,
  getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
  patch: async (path: string, body: Partial<CuratedProfile>) => {
    fixture.writes.push({ body, path })
    if (!superAdmin || path !== `${profilePath}/${profile.id}`) throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
    if (params.get('refuse') === 'once' && fixture.writes.length === 1) {
      throw new ApiClientError('Refused', 'PROFILE_SAVE_FAILED', 409)
    }
    profile = { ...profile, ...body }
    return profile
  },
  post: async (path: string, body: unknown) => {
    fixture.writes.push({ body, path })
    throw new Error(`Unexpected POST ${path}`)
  },
  put,
} as unknown as ApiClient

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
// Signed in and working in the Studio team: an owner, or — `viewer=teamAdmin|reader` — an organisation member.
const session = {
  me: {
    context: { organizationId: '70000000-0000-4000-8000-000000000006', teamId: TEAM_ID },
    user: { id: USER_ID, roleIds: [organisationMember ? 'member' : 'owner'], superAdmin },
  },
  sessionState: 'authenticated',
  startupSettled: true,
  token: null,
} as unknown as AuthSessionContextValue

const plan: AgentModelOption = {
  displayName: 'GPT-5 (ChatGPT Plus)',
  model: 'gpt-5',
  modelSubscriptionId: '70000000-0000-4000-8000-000000000003',
  provider: 'openai-subscription',
  providerDisplayName: 'ChatGPT',
  source: 'subscription',
}

/** An agent's model field as the form draws it: the levels, the kept-level line and Thinking. */
const PickerScenario = () => {
  const { t } = useTranslation('modelTiers')
  const offers = useMemo(() => offersFor(fixture.seed, params.get('admin') === '1').tiers, [])
  const stored = (params.get('current') as AgentModelTier | null) ?? null
  const options = useMemo(() => [plan, ...tierOptions(offers, t, stored)], [offers, stored, t])
  const [selected, setSelected] = useState<AgentModelOption | null>(
    () => params.get('current') === 'plan' ? plan
      : options.find((option) => option.model === (stored ?? presetTier(offers))) ?? null,
  )
  const [thinking, setThinking] = useState<AgentThinking>(() => (params.get('thinking') as AgentThinking | null) ?? 'standard')
  const tier = tierOfOption(selected)
  const level = tier ? offerForTier(offers, tier) : null
  const notice = keptLevelNotice(offers, tier, stored, t)
  const residency = offersFor(fixture.seed, false).residency
  return (
    <div className="grid max-w-xl gap-3" data-testid="picker">
      <AgentModelField
        agentId={AGENT_ID}
        disabled={false}
        loading={false}
        model={selected?.model ?? ''}
        onSelect={setSelected}
        options={options}
        provider={selected?.provider ?? ''}
        residency={residency}
        selected={selected}
        streaming={false}
        teamAgent={false}
      />
      {notice ? <p className="text-xs leading-5 text-[color:var(--tx2)]" data-testid="agent-level-kept">{notice}</p> : null}
      {level ? <AgentThinkingField level={level} onChange={setThinking} value={thinking} /> : null}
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
        <ModelTierLabel runsOn="Claude Haiku 5.5 · Anthropic" thinking="quick" tier="medium" />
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
      <AgentModelChip agentId={AGENT_ID} model={undefined} modelTier="high" provider={undefined} thinking="deep" />
    </div>
  </div>
)

/** Super users › Models and levels as its route feeds it, over the fake transport. */
const PlanScenario = () => {
  const [settings, setSettings] = useState<ModelTierPlanSettings>(fixture.plan)
  const [tab, setTab] = useState<TierPlanTab>(
    () => TIER_PLAN_TABS.find((entry) => entry === params.get('tab')) ?? 'global',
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
        onSave={(value) => put('/api/v1/inference/tier-plan', { value })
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
    <ModelsHomeScreen />
  </div>
)

const Scenario = () => {
  if (scenario === 'profiles') return <ModelProfilesPage />
  if (scenario === 'picker') return <PickerScenario />
  if (scenario === 'labels') return <LabelsScenario />
  if (scenario === 'residency') return <ResidencyScenario />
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
