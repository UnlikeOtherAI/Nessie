import { DictationComposerFixture, installDictationFixture } from './dictation-fixture'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { type ModelTierPlanSettings } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom'

import {
  ModelProfilesScreen, type ProfileModelOption, type ProfileRow,
} from '../../src/components/features/inference-models/home/ModelProfilesScreen'
import { ModelsHome } from '../../src/components/features/inference-models/home/ModelsHome'
import { useModelsTab } from '../../src/components/features/inference-models/home/ModelsTabs'
import { VoiceAudioHome } from '../../src/components/features/inference-models/home/VoiceAudioHome'
import type {
  LevelsPolicy, ModelsHomeData, ModelsTeam, OwnComputersPolicy, ResidencyPolicy,
} from '../../src/components/features/inference-models/home/models-home-model'
import type { AccessChange } from '../../src/components/features/inference-models/home/level-access-model'
import {
  filterCatalogue, modelId, pageOf, type ModelTest,
} from '../../src/components/features/model-tiers/tier-plan-catalogue'
import {
  TIER_PLAN_TABS, TierPlanScreen, type TierPlanTab,
} from '../../src/components/features/model-tiers/TierPlanScreen'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { SiteAgentDrawerContext, type SiteAgentDrawerContextValue } from '../../src/providers/site-agent-context'
import {
  CHOICES, offersFor, planSettings, previewOf, residencySettings, seedFromSearch, type ResidencySeed,
} from './fixture-data'
import { pricedRow } from './pricing-data'
import '../../src/styles.css'

/**
 * Admin › AI models, Super users › Models and levels and Model profiles over
 * mock data, in every state a person can be in, for the pictures the design
 * was approved on. Switches, all in the query string:
 *   page=home|plan|profiles
 *   help=0|1                  help rail closed or open; absent, open on a wide screen only
 *   theme=<id>                a built-in theme; the product default, nessie, when absent
 *   globalRail=1              installed site agent with Help in the shared shell rail
 * home (Admin › AI models): one page for the organisation and the working team
 *   viewer=manager|teamAdmin|reader   an organisation owner or admin, the team's own owner or admin, or a member
 *   contacts=0                a reader with no owner or admin in their team to name
 *   noteam=1                  a session with no team: the organisation's side alone
 *   org=global|us|eu          the organisation's place; absent, it has chosen nothing
 *   required=1                "Require these settings for every team" is on
 *   own=global|us|eu          the team's own place
 *   without=global|us|eu      a place this Nessie has no model for
 *   access=ultra:admins,...   the organisation's level access; teamaccess= the team's stricter values
 *   elsewhere=, stricter=, ownplace=, agents=ultra:4   the counts the confirms read
 *   superuser=1               a super user, pointed at Super users › AI models from an empty place
 *   residency=loading|failed  the read is in flight, or succeeds on Retry
 *   viewer=reader&levels=failed  a member's model levels succeed on Retry
 *   standing=allowed|forbidden|checking|unavailable   who may set AI on people's own computers
 *   ownlock=1                 the organisation locked that policy for every team
 * plan (Super users › Models and levels):
 *   tab=global|us|eu|models
 *   state=saved|builtin|nocatalogue|withdrawn
 *   test=ok|failed|testing    a test on the second row of All models
 *   prices=<state>            the price disclosure's state on All models (pricing-data.ts)
 * profiles:
 *   state=first|some          no profile yet, or a few
 *   editor=new|<profile id>   with its editor open
 */

const TEAM: ModelsTeam = { id: '70000000-0000-4000-8000-000000000001', name: 'Studio' }
const CONTACTS = ['Olivia Owner', 'Adam Admin']

type OwnComputers = ModelsHomeData['ownComputers']

/** The organisation's policy and, under it, the team's: locked for teams, the team has no answer of its own. */
const ownComputers = (standing: string | null, lockedForTeams: boolean, team: boolean): OwnComputers => {
  if (standing === 'forbidden' || standing === 'checking' || standing === 'unavailable') {
    return { organisation: { standing }, team: team ? { standing } : null }
  }
  const organisation: OwnComputersPolicy = {
    canEdit: true, enabled: true, lockedForTeams, setAt: 'organisation', standing: 'allowed',
  }
  return {
    organisation,
    team: team ? { ...organisation, canEdit: !lockedForTeams, lockedForTeams: false } : null,
  }
}

/** What the address says about AI on people's own computers. */
const policyOf = (search: string): OwnComputers => {
  const params = new URLSearchParams(search)
  return ownComputers(params.get('standing'), params.get('ownlock') === '1', params.get('noteam') !== '1')
}

const profile = (
  id: string, name: string, status: ProfileRow['status'], pair: ProfileModelOption, guidance: string,
  extra: Partial<ProfileRow> = {},
): ProfileRow => ({
  dataHandling: '', enabled: true, guidance, id, intendedUses: '', latencyExpectation: '', limitations: '', multiStage: false,
  name, status, ...pair, ...extra,
})

const PROFILE_MODELS: ProfileModelOption[] = CHOICES.map(({ displayName, model, provider, providerDisplayName }) =>
  ({ displayName, model, provider, providerDisplayName }))

const profilesFor = (first: boolean): ProfileRow[] => {
  if (first) return []
  const by = (model: string) => PROFILE_MODELS.find((entry) => entry.model === model) ?? PROFILE_MODELS[0]!
  return [
    profile('p1', 'Quick discovery', 'offered', by('gpt-5-mini'),
      'Quick, cheap first looks; say what is uncertain.', { intendedUses: 'First looks, triage', latencyExpectation: 'A second or two' }),
    profile('p2', 'Planning and reasoning', 'offered', by('claude-opus-5-5'),
      'Break the work down and make the hard calls.', { limitations: 'Slow for small edits' }),
    profile('p3', 'Writing and production', 'offered', by('claude-sonnet-5-5'),
      'Write the finished piece in its editable form.'),
    profile('p4', 'Review and verification', 'offered', by('gpt-5'),
      'Check results against the brief and the evidence.'),
    profile('p5', 'Visual understanding', 'hidden', by('gemini-3-pro'),
      'Read pictures and screenshots.', { enabled: false }),
  ]
}

/** Super users › Models and levels over the mock plan: a save lands in local state, as the server would answer. */
const PlanFixture = ({ initialHelpOpen }: { initialHelpOpen?: boolean }) => {
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const state = params.get('state')
  const tab = TIER_PLAN_TABS.find((entry) => entry === params.get('tab')) ?? 'global'
  const test = params.get('test')
  const [settings, setSettings] = useState<ModelTierPlanSettings>(() => planSettings(state))
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [pageSize, setPageSize] = useState(25)
  const [tests, setTests] = useState<Record<string, ModelTest>>({})
  useEffect(() => setSettings(planSettings(state)), [state])

  const found = filterCatalogue(settings.choices ?? [], query)
  const shown = pageOf(found, page, pageSize)
  const seeded = (index: number): ModelTest | undefined => index !== 1 || !test ? undefined
    : test === 'testing' ? { kind: 'testing' }
      : test === 'failed'
        ? { kind: 'result', latencyMs: 0, message: 'The model `mistral-small-2603` does not exist or you do not have access to it.', ok: false }
        : { kind: 'result', latencyMs: 812, message: 'Hello! How can I help you today?', ok: true }
  const select = (next: TierPlanTab) => {
    const target = new URLSearchParams(location.search)
    target.set('tab', next)
    navigate(`${location.pathname}?${target.toString()}`)
  }

  return (
    <TierPlanScreen
      catalogue={{
        canNext: shown.page < shown.pageCount - 1,
        canPrevious: shown.page > 0,
        ...(settings.choices === null ? { error: settings.catalogueError?.message ?? '' } : {}),
        label: `${shown.start}–${shown.end} of ${shown.total}`,
        loading: false,
        models: shown.rows.map((choice, index) => {
          const result = tests[modelId(choice)] ?? seeded(index)
          return { ...pricedRow(choice, params.get('prices')), ...(result ? { test: result } : {}) }
        }),
        onPageChange: setPage,
        onPageSizeChange: setPageSize,
        onQueryChange: (value) => { setQuery(value); setPage(0) },
        onTest: (model) => {
          setTests((current) => ({ ...current, [modelId(model)]: { kind: 'testing' } }))
          window.setTimeout(() => setTests((current) => ({
            ...current,
            [modelId(model)]: { kind: 'result', latencyMs: 640, message: 'Hello! How can I help you today?', ok: true },
          })), 900)
        },
        page: shown.page,
        pageCount: shown.pageCount,
        pageSize,
        ...(params.get('prices') === 'no_collection' ? { paymentCollectionEnabled: false } : {}),
        query,
        total: shown.total,
      }}
      {...(initialHelpOpen === undefined ? {} : { initialHelpOpen })}
      onSave={(plan) => {
        setSettings((current) => ({
          ...current,
          preview: previewOf(plan),
          saved: true,
          value: plan,
        }))
        return Promise.resolve()
      }}
      onTabChange={select}
      settings={settings}
      tab={tab}
    />
  )
}

const Fixture = () => {
  const [modelsTab] = useModelsTab()
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const page = params.get('page') ?? 'home'
  const help = params.get('help')
  const initialHelpOpen = help === '0' ? false : help === '1' ? true : undefined
  const [policy, setPolicy] = useState<OwnComputers>(() => policyOf(location.search))
  const [seed, setSeed] = useState<ResidencySeed>(() => seedFromSearch(location.search))
  const [retried, setRetried] = useState(false)
  const retry = () => setRetried(true)
  // The address is the only input that changes these.
  const search = location.search
  useEffect(() => {
    setPolicy(policyOf(search))
    setSeed(seedFromSearch(search))
  }, [search])
  const canManage = seed.viewer === 'manager'
  const team = seed.noTeam ? null : TEAM

  const go = (next: Record<string, string | null>) => {
    const target = new URLSearchParams(location.search)
    for (const [key, value] of Object.entries(next)) {
      if (value === null) target.delete(key)
      else target.set(key, value)
    }
    navigate(`${location.pathname}?${target.toString()}`)
  }

  const residency: ResidencyPolicy | null = seed.viewer === 'member' ? null
    : params.get('residency') === 'loading' ? { state: 'loading' }
      : params.get('residency') === 'failed' && !retried
        ? { message: 'Where models run could not be loaded.', retry, state: 'failed' }
        : { settings: residencySettings(seed), state: 'ready' }
  const offers = offersFor(seed, false)
  const levels: LevelsPolicy | null = seed.viewer !== 'member' || !team ? null
    : params.get('levels') === 'failed' && !retried
      ? { message: 'Could not load model levels.', retry, state: 'failed' }
      : {
        offers: offers.tiers,
        referenceCredits: offers.referenceCredits,
        residency: offers.residency,
        residencySource: offers.residencySource,
        state: 'ready',
        surchargePercent: offers.surchargePercent,
      }
  const data: ModelsHomeData = {
    canManage,
    contacts: seed.viewer !== 'member' || params.get('contacts') === '0' ? [] : CONTACTS,
    levels,
    ownComputers: policy,
    residency,
    superUser: params.get('superuser') === '1',
    team,
  }
  // A write lands in the seed, as the server would answer it.
  const access = (change: AccessChange) => setSeed((current) => {
    const key = change.level === 'team' ? 'teamAccess' : 'organisationAccess'
    const next = { ...current[key] }
    if (change.access) next[change.tier] = change.access
    else delete next[change.tier]
    return { ...current, [key]: next }
  })

  const main = page === 'dictation' ? <DictationComposerFixture /> : page === 'plan' ? (
    <PlanFixture {...(initialHelpOpen === undefined ? {} : { initialHelpOpen })} />
  ) : page === 'profiles' ? (
    <ModelProfilesScreen
      {...(params.get('editor')
        ? { initialEditor: params.get('editor') === 'new' ? { kind: 'new' as const } : { id: params.get('editor')!, kind: 'profile' as const } }
        : {})}
      {...(initialHelpOpen === undefined ? {} : { initialHelpOpen })}
      models={PROFILE_MODELS}
      onBack={() => go({ editor: null, page: 'plan' })}
      onSave={() => Promise.resolve(true)}
      profiles={profilesFor(params.get('state') === 'first')}
    />
  ) : (
    modelsTab === 'audio' ? <VoiceAudioHome /> : <ModelsHome
      data={data}
      {...(initialHelpOpen === undefined ? {} : { initialHelpOpen })}
      onOwnComputersChange={(level, enabled) => setPolicy((current) => {
        const at = level === 'team' ? current.team : current.organisation
        if (at?.standing !== 'allowed') return current
        const next: OwnComputersPolicy = { ...at, enabled, setAt: level }
        return level === 'team' ? { ...current, team: next } : { ...current, organisation: next }
      })}
      onOwnComputersLockChange={(lockedForTeams) => setPolicy((current) => ({
        organisation: current.organisation.standing === 'allowed'
          ? { ...current.organisation, lockedForTeams } : current.organisation,
        team: current.team?.standing === 'allowed' ? { ...current.team, canEdit: !lockedForTeams } : current.team,
      }))}
      onAccessChange={access}
      onPlaceChange={(level, value) => setSeed((current) => level === 'team'
        ? { ...current, team: value }
        : { ...current, organisation: value })}
      onRequireChange={(required) => setSeed((current) => ({ ...current, required }))}
    />
  )

  // The installed site agent moves Help into the shell's shared rail. Exercise
  // that layout inside a bounded phone viewport, as in the native shell.
  const globalRail = params.get('globalRail') === '1'
  const drawer: SiteAgentDrawerContextValue = {
    enabled: true,
    mode: 'help',
    setMode: () => undefined,
    show: () => undefined,
    fallbackOpen: false,
    closeFallback: () => undefined,
    registerRail: () => () => undefined,
    globalRail: true,
  }
  const superUser = page !== 'home'

  return (
    <div className={`flex flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row ${globalRail ? 'h-screen overflow-hidden' : 'min-h-screen'}`}>
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch">
        <AdminSidebarNav canManageOrganization isAdmin isOwner={false} isSuperAdmin={superUser} isUoaSession
          pathname={superUser ? '/admin/advanced/super-users' : '/admin/models'} />
      </div>
      {globalRail ? (
        <div className="phone-navigation-page phone-navigation-page--fill">
          <main className="min-w-0 flex-1 overflow-clip">
            <SiteAgentDrawerContext.Provider value={drawer}>{main}</SiteAgentDrawerContext.Provider>
          </main>
        </div>
      ) : <main className="flex min-h-screen min-w-0 flex-1 flex-col">{main}</main>}
    </div>
  )
}

// The sidebar reads the session for what the viewer may see; the pictures need none signed in.
const session = { me: null, token: null } as AuthSessionContextValue
const client = createApiClient({ baseUrl: '', token: 'models-home-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('AI models fixture root is missing.')
document.documentElement.dataset.theme = new URLSearchParams(window.location.search).get('theme') ?? 'nessie'
installDictationFixture()
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <AuthSessionContext.Provider value={session}>
          <BrowserRouter><AssistantFixtureProvider><Fixture /></AssistantFixtureProvider></BrowserRouter>
        </AuthSessionContext.Provider>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
