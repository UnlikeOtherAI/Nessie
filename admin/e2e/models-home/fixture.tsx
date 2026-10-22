import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom'

import {
  ModelChoicesScreen, type ChoicesSettings,
} from '../../src/components/features/inference-models/home/ModelChoicesScreen'
import {
  ModelProfilesScreen, type ProfileModelOption, type ProfileRow,
} from '../../src/components/features/inference-models/home/ModelProfilesScreen'
import { ModelsHome } from '../../src/components/features/inference-models/home/ModelsHome'
import type {
  CatalogueRow, ChoicesSummary, ModelsHomeData, ModelsScope, OwnComputersPolicy, ProfilesSummary,
} from '../../src/components/features/inference-models/home/models-home-model'
import { rowId } from '../../src/components/features/inference-models/home/models-home-model'
import { pricedRow } from './pricing-data'
import type { LevelDraft } from '../../src/components/features/model-tiers/model-tiers-draft'
import { hostingRegionOf, MODEL_HOSTING_REGIONS, type ModelHostingRegion } from '@nessie/schemas'
import { TabBar } from '../../src/components/primitives/TabBar'
import type { ModelTierChoice } from '../../src/facades/inference-models/model-tiers'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AdminSidebarNav } from '../../src/layouts/admin-shell/AdminSidebarNav'
import { SiteAgentDrawerContext, type SiteAgentDrawerContextValue } from '../../src/providers/site-agent-context'
import '../../src/styles.css'

/**
 * Admin › AI models and its two pages over mock data, in every state a person
 * can be in, for the pictures the design was approved on. Switches, all in
 * the query string:
 *   scope=organisation|team   whose models; the team is the one the person works in
 *   state=first|some          first: nothing decided anywhere yet
 *   help=0|1                  help rail closed or open; absent, open on a wide screen only
 *   page=home|choices|profiles
 *   source=inherit|own|locked the choices page's starting source (locked: set above)
 *   editor=new|<profile id>   the profiles page with its editor open
 *   test=ok|failed|testing    a test on the second row
 *   standing=allowed|forbidden|checking|unavailable   who may set AI on people's own computers
 *   regions=eu,us             the hosting regions that are on; absent, all three
 *   theme=<id>                a built-in theme; the product default, nessie, when absent
 *   globalRail=1              installed site agent with Help in the shared shell rail
 */

const TEAM: ModelsScope = { kind: 'team', teamId: '70000000-0000-4000-8000-000000000001', teamName: 'Product' }
const ORGANISATION: ModelsScope = { kind: 'organisation' }

type Seed = Omit<CatalogueRow, 'agentCount' | 'blockedByRegion' | 'enabled' | 'hostingRegion'>
  & { agents: number; off?: 'organisation' | 'team'; teamAgents?: number }

const seed = (
  provider: string, providerDisplayName: string, model: string, displayName: string, agents: number,
  extra: Partial<Pick<Seed, 'off' | 'teamAgents'>> = {},
): Seed => ({ agents, displayName, model, provider, providerDisplayName, ...extra })

const CATALOGUE: Seed[] = [
  seed('openai', 'OpenAI', 'gpt-5-nano', 'GPT-5 nano', 0),
  seed('openai', 'OpenAI', 'gpt-5-mini', 'GPT-5 mini', 6, { teamAgents: 2 }),
  seed('openai', 'OpenAI', 'gpt-5', 'GPT-5', 3, { teamAgents: 1 }),
  seed('anthropic', 'Anthropic', 'claude-sonnet-5', 'Claude Sonnet 5', 4, { teamAgents: 2 }),
  seed('anthropic', 'Anthropic', 'claude-opus-5', 'Claude Opus 5', 1),
  seed('google', 'Google', 'gemini-3-pro', 'Gemini 3 Pro', 0),
  seed('google', 'Google', 'gemini-3-flash', 'Gemini 3 Flash', 2, { teamAgents: 1 }),
  seed('kimi', 'Kimi', 'kimi-k2', 'Kimi K2', 2, { off: 'organisation' }),
  seed('deepseek', 'DeepSeek', 'deepseek-v3', 'DeepSeek V3', 0),
  seed('mistral', 'Mistral', 'mistral-large-3', 'Mistral Large 3', 0),
  seed('openrouter', 'OpenRouter', 'qwen/qwen3-235b', 'Qwen 3 235B', 0),
  seed('openrouter', 'OpenRouter', 'meta-llama/llama-4-maverick', 'Llama 4 Maverick', 0, { off: 'organisation' }),
  seed('xai', 'xAI', 'grok-4', 'Grok 4', 1, { off: 'team' }),
  seed('amazon', 'Amazon', 'nova-pro', 'Nova Pro', 0),
]

const rowsFor = (scope: ModelsScope, first: boolean, regions: ModelHostingRegion[]): CatalogueRow[] =>
  CATALOGUE
    // A team never learns about a pair the organisation switched off.
    .filter((entry) => first || scope.kind === 'organisation' || entry.off !== 'organisation')
    .map((entry) => {
      const hostingRegion = hostingRegionOf(entry.provider)
      const blockedByRegion = hostingRegion !== null && !regions.includes(hostingRegion)
      const own = first ? true : scope.kind === 'organisation' ? entry.off !== 'organisation' : entry.off === undefined
      return {
        agentCount: scope.kind === 'team' ? entry.teamAgents ?? 0 : entry.agents,
        blockedByRegion,
        displayName: entry.displayName,
        enabled: own && !blockedByRegion,
        hostingRegion,
        model: entry.model,
        provider: entry.provider,
        providerDisplayName: entry.providerDisplayName,
      }
    })

const choicesOf = (rows: CatalogueRow[]): ModelTierChoice[] =>
  rows.filter((row) => row.enabled).map(({ displayName, model, provider, providerDisplayName }) =>
    ({ displayName, model, provider, providerDisplayName }))

const INSTALLATION_LEVELS: LevelDraft[] = [
  { label: '', pair: { model: 'gpt-5-nano', provider: 'openai' } },
  { label: '', pair: { model: 'gpt-5-mini', provider: 'openai' } },
  { label: '', pair: null },
  { label: '', pair: null },
  { label: '', pair: { model: 'claude-opus-5', provider: 'anthropic' } },
]
const ORGANISATION_LEVELS: LevelDraft[] = [
  { label: '', pair: { model: 'gpt-5-nano', provider: 'openai' } },
  { label: '', pair: { model: 'gpt-5-mini', provider: 'openai' } },
  { label: 'Deep work', pair: { model: 'claude-sonnet-5', provider: 'anthropic' } },
  // Kimi was a level until an owner switched it off on AI models.
  { label: '', pair: { model: 'kimi-k2', provider: 'kimi' } },
  { label: '', pair: { model: 'claude-opus-5', provider: 'anthropic' } },
]
const ORGANISATION_NAMES = ['Basic', 'Standard', 'Deep work', 'Expert', 'Premium']
const INSTALLATION_NAMES = ['Basic', 'Standard', 'Premium']

// Both the home's row and the choices page read one fact: nothing decided means
// Nessie's defaults are in force, and people can still pick any model by name.
const choicesSummary = (first: boolean): ChoicesSummary => first
  ? { kind: 'any', locked: false, names: INSTALLATION_NAMES, source: 'installation' }
  : { kind: 'only', locked: false, names: ORGANISATION_NAMES, source: 'organisation' }

const profilesSummary = (first: boolean): ProfilesSummary =>
  first ? { hidden: 0, offered: 0 } : { hidden: 1, offered: 4 }

const ownComputers = (first: boolean, standing: string | null): OwnComputersPolicy => {
  if (standing === 'forbidden' || standing === 'checking' || standing === 'unavailable') return { standing }
  if (first) return { canEdit: true, enabled: false, lockedForTeams: false, setAt: null, standing: 'allowed' }
  return { canEdit: true, enabled: true, lockedForTeams: false, setAt: 'organisation', standing: 'allowed' }
}

const choicesSettings = (
  scope: ModelsScope, first: boolean, source: string | null, choices: ModelTierChoice[],
): ChoicesSettings => {
  if (scope.kind === 'team') {
    const above = first
      ? { enabled: false, levels: INSTALLATION_LEVELS, source: 'installation' as const }
      : { enabled: true, levels: ORGANISATION_LEVELS, source: 'organisation' as const }
    return {
      above,
      choices,
      draft: { enabled: above.enabled, levels: above.levels, locked: false, source: source === 'own' ? 'own' : 'inherit' },
      lockedAbove: source === 'locked' ? 'organisation' : null,
      lockedLevels: above.levels,
    }
  }
  const own = source === null ? !first : source === 'own'
  return {
    above: { enabled: false, levels: INSTALLATION_LEVELS, source: 'installation' },
    choices,
    draft: { enabled: !first, levels: own ? ORGANISATION_LEVELS : INSTALLATION_LEVELS, locked: false, source: own ? 'own' : 'inherit' },
    lockedAbove: source === 'locked' ? 'installation' : null,
    lockedLevels: INSTALLATION_LEVELS,
  }
}

const profile = (
  id: string, name: string, status: ProfileRow['status'], pair: ProfileModelOption, guidance: string,
  extra: Partial<ProfileRow> = {},
): ProfileRow => ({
  dataHandling: '', enabled: true, guidance, id, intendedUses: '', latencyExpectation: '', limitations: '', multiStage: false,
  name, status, ...pair, ...extra,
})

const option = ({ displayName, model, provider, providerDisplayName }: CatalogueRow): ProfileModelOption =>
  ({ displayName, model, provider, providerDisplayName })

const profilesFor = (rows: CatalogueRow[], first: boolean): ProfileRow[] => {
  if (first) return []
  const by = (model: string) => option(rows.find((row) => row.model === model) ?? rows[0]!)
  return [
    profile('p1', 'Quick discovery', 'offered', by('gpt-5-mini'),
      'Quick, cheap first looks; say what is uncertain.', { intendedUses: 'First looks, triage', latencyExpectation: 'A second or two' }),
    profile('p2', 'Planning and reasoning', 'offered', by('claude-opus-5'),
      'Break the work down and make the hard calls.', { limitations: 'Slow for small edits' }),
    profile('p3', 'Writing and production', 'offered', by('claude-sonnet-5'),
      'Write the finished piece in its editable form.'),
    profile('p4', 'Review and verification', 'offered', by('gpt-5'),
      'Check results against the brief and the evidence.'),
    profile('p5', 'Visual understanding', 'hidden', by('gemini-3-pro'),
      'Read pictures and screenshots.', { enabled: false }),
  ]
}

const Fixture = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const params = new URLSearchParams(location.search)
  const scope = params.get('scope') === 'team' ? TEAM : ORGANISATION
  const first = params.get('state') === 'first'
  const page = params.get('page') ?? 'home'
  const help = params.get('help')
  const initialHelpOpen = help === '0' ? false : help === '1' ? true : undefined
  const test = params.get('test')
  const regionsParam = params.get('regions')
  const [regions, setRegions] = useState<ModelHostingRegion[]>(() => regionsParam === null
    ? [...MODEL_HOSTING_REGIONS]
    : MODEL_HOSTING_REGIONS.filter((region) => regionsParam.split(',').includes(region)))

  const [rows, setRows] = useState<CatalogueRow[]>(() => rowsFor(scope, first, regions))
  const [filters, setFilters] = useState({ model: '', provider: '' })
  const [policy, setPolicy] = useState<OwnComputersPolicy>(() => ownComputers(first, params.get('standing')))
  // The address is the only input that changes these.
  const standing = params.get('standing')
  useEffect(() => {
    setRows(rowsFor(scope, first, regions))
    setPolicy(ownComputers(first, standing))
  }, [first, regions, scope, standing])
  useEffect(() => {
    if (!test) return
    setRows((current) => current.map((row, index) => index !== 1 ? row : {
      ...row,
      test: test === 'testing'
        ? { kind: 'testing' }
        : test === 'failed'
          ? { kind: 'result', latencyMs: 0, message: 'The model `gpt-5-mini` does not exist or you do not have access to it.', ok: false }
          : { kind: 'result', latencyMs: 812, message: 'Hello! How can I help you today?', ok: true },
    }))
  }, [test])

  const query = (next: Record<string, string | null>): string => {
    const target = new URLSearchParams(location.search)
    for (const [key, value] of Object.entries(next)) {
      if (value === null) target.delete(key)
      else target.set(key, value)
    }
    return `${location.pathname}?${target.toString()}`
  }
  const go = (next: Record<string, string | null>) => navigate(query(next))

  const visible = rows.filter((row) =>
    (!filters.model.trim() || `${row.displayName} ${row.model}`.toLowerCase().includes(filters.model.trim().toLowerCase()))
    && (!filters.provider.trim() || `${row.provider} ${row.providerDisplayName}`.toLowerCase().includes(filters.provider.trim().toLowerCase())))

  const allChoices = choicesOf(rowsFor(ORGANISATION, first, regions))

  const data: ModelsHomeData = {
    ...(params.get('prices') === 'no_collection' ? { paymentCollectionEnabled: false } : {}),
    catalogue: {
      canNext: false, canPrevious: false, label: `Showing 1–${visible.length} of ${visible.length}`, loading: false,
      page: 0, pageCount: 1, pageSize: 25,
      rows: visible.map((row) => pricedRow(row, params.get('prices'))), total: visible.length,
    },
    choices: choicesSummary(first),
    filters,
    hosting: { allowed: regions, canEdit: true, organisationAllowed: scope.kind === 'team' ? [...MODEL_HOSTING_REGIONS] : null },
    ownComputers: policy,
    ...(scope.kind === 'organisation' ? { profiles: profilesSummary(first) } : {}),
    scope,
  }

  const strip = (
    <TabBar
      ariaLabel="Whose AI models"
      items={[{ label: 'Organisation', value: 'organisation' }, { label: TEAM.teamName, value: 'team' }]}
      onChange={(value) => go({ scope: value })}
      role="radiogroup"
      value={scope.kind}
    />
  )

  const main = page === 'choices' ? (
    <ModelChoicesScreen
      {...(initialHelpOpen === undefined ? {} : { initialHelpOpen })}
      onBack={() => go({ page: null, source: null })}
      onSave={() => Promise.resolve()}
      scope={scope}
      settings={choicesSettings(scope, first, params.get('source'), allChoices)}
    />
  ) : page === 'profiles' ? (
    <ModelProfilesScreen
      {...(params.get('editor')
        ? { initialEditor: params.get('editor') === 'new' ? { kind: 'new' as const } : { id: params.get('editor')!, kind: 'profile' as const } }
        : {})}
      {...(initialHelpOpen === undefined ? {} : { initialHelpOpen })}
      models={allChoices}
      onBack={() => go({ editor: null, page: null })}
      onSave={() => Promise.resolve(true)}
      profiles={profilesFor(rows, first)}
    />
  ) : (
    <ModelsHome
      choicesHref={query({ page: 'choices' })}
      data={data}
      {...(initialHelpOpen === undefined ? {} : { initialHelpOpen })}
      onBulk={(enabled) => setRows((current) => current.map((row) =>
        visible.some((match) => rowId(match) === rowId(row)) ? { ...row, enabled } : row))}
      onFilterChange={(key, value) => setFilters((current) => ({ ...current, [key]: value }))}
      onHostingChange={setRegions}
      onOwnComputersChange={(enabled) => setPolicy((current) =>
        current.standing === 'allowed' ? { ...current, enabled, setAt: scope.kind === 'team' ? 'team' : 'organisation' } : current)}
      onOwnComputersLockChange={(lockedForTeams) => setPolicy((current) =>
        current.standing === 'allowed' ? { ...current, lockedForTeams } : current)}
      onPageChange={() => undefined}
      onPageSizeChange={() => undefined}
      onShowAgents={() => undefined}
      onTest={(row) => {
        setRows((current) => current.map((entry) => rowId(entry) === rowId(row) ? { ...entry, test: { kind: 'testing' } } : entry))
        window.setTimeout(() => setRows((current) => current.map((entry) => rowId(entry) === rowId(row)
          ? { ...entry, test: { kind: 'result', latencyMs: 640 + Math.round(Math.random() * 600), message: 'Hello! How can I help you today?', ok: true } }
          : entry)), 900)
      }}
      onToggle={(row, enabled) => setRows((current) => current.map((entry) =>
        rowId(entry) === rowId(row) ? { ...entry, enabled } : entry))}
      profilesHref={query({ page: 'profiles' })}
      scopeStrip={strip}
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

  return (
    <div className={`flex flex-col bg-[color:var(--bg)] text-[color:var(--tx)] md:flex-row ${globalRail ? 'h-screen overflow-hidden' : 'min-h-screen'}`}>
      <div className="hidden w-64 shrink-0 md:block md:min-h-screen md:self-stretch">
        <AdminSidebarNav canManageOrganization isAdmin isOwner={false} isSuperAdmin={false} isUoaSession
          pathname="/admin/models" />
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

const client = createApiClient({ baseUrl: '', token: 'models-home-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('AI models fixture root is missing.')
document.documentElement.dataset.theme = new URLSearchParams(window.location.search).get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={client}>
        <BrowserRouter><AssistantFixtureProvider><Fixture /></AssistantFixtureProvider></BrowserRouter>
      </ApiClientProvider>
    </QueryClientProvider>,
  )
})
