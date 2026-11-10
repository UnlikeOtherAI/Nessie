import { ApiClientProvider } from '@nessie/client-core'
import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'

import { AgentsList } from '../../src/components/features/agents/AgentsList'

import { AgentAboutTab } from '../../src/components/features/agents/page/AgentAboutTab'
import { AgentAdvancedTab } from '../../src/components/features/agents/page/AgentAdvancedTab'
import { agentAdvancedSurfaces } from '../../src/components/features/agents/page/agent-page-tabs'
import { NewAgentFlow } from '../../src/components/features/agents/page/NewAgentFlow'
import { useAgentConfigForm } from '../../src/components/features/agents/page/useAgentConfigForm'
import { agentKeys } from '../../src/facades/agents/keys'
import { useAgentModelFunding } from '../../src/facades/agents/model-funding'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { AgentRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ModelLevelsPage } from '../../src/pages/admin/ModelLevelsPage'
import { RetiredReferencesFixture } from './retired-references'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { ModelChoicesEditor } from '../../src/pages/admin/ModelChoicesPage'
import { SiteAgentsPage } from '../../src/pages/admin/SiteAgentsPage'
import { AGENT_ID } from './fixture-data'
import { client, installSession } from './fixture-server'
import { NewAgentPage } from '../../src/pages/AgentDetailPage'
import { ChannelsPage } from '../../src/pages/ChannelsPage'
import { NavigationAgentDestination } from '../support/NavigationAgentDestination'
import { ConnectionsPage } from '../../src/pages/settings/ConnectionsPage'
import { NavigationFixtureFrame } from '../support/NavigationFixtureFrame'
import { withModelAccountAnswers } from '../support/model-account-client'
import { withMemoryAnswers } from './memory-client'
import { withAgentPageAnswers } from './page-client'
import { KnowledgeProvider } from '../../src/components/features/knowledge/KnowledgeProvider'
import { KnowledgeBasePage } from '../../src/pages/KnowledgeBasePage'
import '../../src/styles.css'
import '../../src/providers/notifications.css'

/**
 * Simple and Advanced agent setup in the real components over a stubbed API
 * (docs/plans/2026-10-05-agent-setup-modes.md).
 *
 * `?scenario=` picks the screen: `new` (New agent, with `&mode=` as the
 * address would carry it and `&pref=advanced` for a person who last used
 * Advanced), `settings` (an agent's About tab, which holds its settings; `&current=custom` puts it on
 * a model that is no level, `&current=mixed` leaves one web tool off,
 * `&refuse=web` refuses the agent's writes, `&readonly=1` is a reader,
 * `&builtin=1` a built-in agent), `installation` (Advanced › Default model
 * levels; `&installation=empty` before anything is saved, `&super=0` for
 * somebody who is not the operator) and `organisation` (AI models' levels
 * under an installation; `&own=1` with a ladder of its own,
 * `&locked=installation` under the operator's lock, `&installation=empty`
 * with no installation ladder at all). `&levels=` picks the ladder
 * (`fixture-data.ts`); `&designer=no-credits` refuses the Design Assistant and
 * `&designer=slow` keeps it running until it is stopped.
 */

const params = new URLSearchParams(location.search)
const scenario = params.get('scenario') ?? 'new'

const navigationJourney = params.get('navigation') === '1'
const basename = params.get('basename') ?? '/'
installSession({ preserveStorage: navigationJourney })

const SettingsForm = ({ agent, funding }: { agent: AgentRecord;
  funding?: ReturnType<typeof useAgentModelFunding>['data'] }) => {
  const builtIn = params.get('builtin') === '1'
  const reader = params.get('readonly') === '1'
  // As the agent page decides it: only the model is edited where the rest is not the viewer's.
  const modelOnly = builtIn || reader
  const form = useAgentConfigForm({ agent, coreDocuments: [], modelOnly, funding })
  // The instructions read, as the page hands it to About once it has arrived.
  const documents = { data: { core: { state: 'active' }, coreDocuments: [], space: { canRead: true } },
    isError: false, isPending: false, isPlaceholderData: false } as unknown as
    NonNullable<Parameters<typeof AgentAboutTab>[0]['documents']>
  // `&tab=advanced` draws the Advanced tab, which holds the to-dos switch and Delete.
  const advanced = params.get('tab') === 'advanced'
  return (
    <div className="flex h-screen min-h-0 flex-col">

      <div className="flex min-h-0 flex-1 flex-col" data-testid={`agent-tab-${advanced ? 'advanced' : 'about'}`}>
        {advanced
          ? <AgentAdvancedTab agent={agent} builtIn={builtIn} canEdit={!reader}
            surfaces={agentAdvancedSurfaces(agent)} />
          : <AgentAboutTab agent={agent} builtIn={builtIn} canEdit={!reader} form={form}
            {...(builtIn ? {} : { documents })} onSelectView={() => undefined} />}
      </div>
    </div>
  )
}

/** The Settings tab over the stored agent, so a write that lands redraws it as the page would. */
const SettingsScenario = () => {
  const agent = useQuery({
    queryFn: () => client.get<AgentRecord>(`/api/agents/${AGENT_ID}`),
    // Under the agents' family root, so the update's own invalidation reaches it.
    queryKey: [...agentKeys.all, 'agent-setup-fixture', AGENT_ID],
  })
  const modelOnly = params.get('builtin') === '1' || params.get('readonly') === '1'
  const funding = useAgentModelFunding(AGENT_ID, agent.data?.teamId ?? undefined, Boolean(agent.data) && modelOnly)
  return agent.data && (!modelOnly || !funding.isPending)
    ? <SettingsForm agent={agent.data} funding={funding.data} /> : null
}

const framed = (body: ReactNode) => {
  const content = <ToastProvider>
    <div data-ready="true" style={{ background: 'var(--main)', color: 'var(--tx)', minHeight: '100vh' }}>
      <AssistantFixtureProvider>{body}</AssistantFixtureProvider>
    </div>
  </ToastProvider>
  return navigationJourney ? content : <LocalBackProvider>{content}</LocalBackProvider>
}

const entry = (() => {
  switch (scenario) {
    case 'retired': return '/retired-references'
    case 'list': return `/admin/agents?scope=${params.get('scope') ?? 'shared'}`
    case 'settings': return `/admin/agents/${AGENT_ID}`
    case 'installation': return '/admin/advanced/model-levels'
    case 'organisation': return '/admin/models'
    default: return `/admin/agents/new${params.get('mode') ? `?mode=${params.get('mode')}` : ''}`
  }
})()

const routeDefinitions = [
  { element: framed(<RetiredReferencesFixture />), path: '/retired-references' },
  { element: framed(<div className="h-screen"><KnowledgeProvider><KnowledgeBasePage /></KnowledgeProvider></div>),
    path: '/knowledge-base/agents/:agentId' },
  { element: framed(<div className="h-screen"><ChannelsPage /></div>), path: '/channels/:channelId' },
  { element: framed(<ConnectionsPage />), path: '/settings/accounts' },
  { element: framed(<div className="h-screen"><AgentsList /></div>), path: '/admin/agents' },
  { element: framed(<div className="h-screen"><SiteAgentsPage /></div>), path: '/admin/site-agents' },
  {
    element: framed(
      <div className="h-screen">
        {navigationJourney ? <NewAgentPage />
          : <NewAgentFlow onBack={() => undefined} onCreated={() => undefined} />}
      </div>,
    ),
    path: '/admin/agents/new',
  },
  { element: framed(navigationJourney ? <NavigationAgentDestination /> : <SettingsScenario />),
    path: '/admin/agents/:agentId' },
  { element: framed(<div className="h-screen"><ModelLevelsPage /></div>), path: '/admin/advanced/model-levels' },
  // The organisation's Simple choices, as the AI models page mounts them, over the fixture's stubbed settings.
  {
    element: framed(
      <div className="h-screen" data-testid="model-tiers-organization">
        <ModelChoicesEditor modelsScope={{ kind: 'organisation' }} scope={{ kind: 'organisation' }} scopeValue="organisation" />
      </div>,
    ),
    path: '/admin/models',
  },
  // A doorway followed out of the screen under test lands here, and says where it went.
  { element: framed(<p data-testid="left-to">left</p>), path: '*' },
]
const router = createMemoryRouter(navigationJourney
  ? [{ element: <NavigationFixtureFrame />, children: routeDefinitions }] : routeDefinitions,
{ basename, initialEntries: [`${basename === '/' ? '' : basename}${params.get('at') ?? entry}`] })
Object.assign(window, { __agentSetupRouter: router })

// The fixture exposes the real page tools to its runner without registering a
// native WebMCP provider or exposing application APIs. Every action still uses
// a ref returned by the immediately preceding page_inspect call.
let pageEpoch = 0
const pageTools = createPageTools({
  document,
  epoch: () => String(pageEpoch),
  roots: () => siteAgentHostRoots(document),
  showHelp: () => false,
  back: () => router.navigate(-1),
})
const coverageInventory = () => {
  const supported: { role: string; name: string; operations: string[] }[] = []
  const excluded = { covered: 0, disabled: 0, fileInputs: 0, hidden: 0, private: 0,
    unsupportedEditable: 0, unnamed: 0 }
  const observedRoles = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio',
    'checkbox', 'radio', 'option', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton', 'switch', 'treeitem'])
  const candidates = siteAgentHostRoots(document).flatMap((root) =>
    [...root.querySelectorAll<HTMLElement>('button, a[href], input, textarea, select, summary, [role], [tabindex], [contenteditable]')])
  const seen = new Set<Element>()
  const visibleText = (element: Element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    const parts: string[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement
      if (!parent || parent.closest('script, style, template, input, textarea, select, option, [hidden], [aria-hidden="true"]')) continue
      const style = getComputedStyle(parent)
      if (parent.getClientRects().length && style.visibility !== 'hidden' && style.display !== 'none'
        && style.opacity !== '0') parts.push(node.textContent ?? '')
    }
    return parts.join(' ')
  }
  for (const element of candidates) {
    if (seen.has(element)) continue
    seen.add(element)
    const inputRole: Record<string, string> = { checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton',
      button: 'button', submit: 'button', reset: 'button', image: 'button' }
    const role = element.getAttribute('role') ?? (element instanceof HTMLAnchorElement ? 'link'
      : element instanceof HTMLButtonElement || element.tagName === 'SUMMARY' ? 'button'
        : element instanceof HTMLSelectElement ? 'combobox' : element instanceof HTMLTextAreaElement ? 'textbox'
          : element instanceof HTMLInputElement ? (inputRole[element.type] ?? 'textbox')
            : element.hasAttribute('tabindex') && element.tabIndex >= 0 ? 'control' : '')
    if (!role || (element.hasAttribute('role') && !observedRoles.has(role))) continue
    if (element instanceof HTMLInputElement && element.type === 'file') { excluded.fileInputs += 1; continue }
    if (element instanceof HTMLInputElement && element.type === 'password') { excluded.private += 1; continue }
    if (element.hasAttribute('contenteditable')) { excluded.unsupportedEditable += 1; continue }
    if (element.closest('[data-nessie-private], [data-nessie-site-agent-ignore]')) {
      excluded.private += 1; continue
    }
    const style = getComputedStyle(element)
    if (element.getClientRects().length === 0 || style.display === 'none' || style.visibility === 'hidden'
      || style.visibility === 'collapse' || style.opacity === '0'
      || element.closest('[hidden], [inert], [aria-hidden="true"]')) { excluded.hidden += 1; continue }
    if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true') {
      excluded.disabled += 1; continue
    }
    const labelledBy = (element.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
      .map((id) => { const label = document.getElementById(id); return label ? visibleText(label) : '' }).filter(Boolean).join(' ')
    const associatedLabel = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
      || element instanceof HTMLSelectElement ? [...(element.labels ?? [])].map(visibleText).join(' ') : ''
    const name = (element.getAttribute('aria-label') ?? (labelledBy || associatedLabel || visibleText(element)))
      .trim().replace(/\s+/g, ' ').slice(0, 160)
    if (!name) { excluded.unnamed += 1; continue }
    const operations = element instanceof HTMLSelectElement ? ['click', 'select']
      : element instanceof HTMLInputElement ? (['file', 'hidden', 'password'].includes(element.type) ? []
        : ['checkbox', 'radio'].includes(element.type) ? ['click'] : ['click', 'fill'])
        : element instanceof HTMLTextAreaElement ? ['click', 'fill'] : ['click']
    supported.push({ role, name, operations })
  }
  return { supported, excluded }
}
Object.assign(window, { __agentSetupWebMcp: {
  coverageInventory,
  execute: (name: string, args: unknown) => pageTools.execute(name, args),
  inspect: () => pageTools.execute('page_inspect', {}),
} })

/**
 * The screens mount once the session is in, as they do in the app. The Design
 * Assistant holds the content context it was mounted in, so a page that
 * mounted before sign-in settled would hold a retired one and send nothing.
 */
const SignedIn = ({ children }: { children: ReactNode }) =>
  useAuthSession().sessionState === 'authenticated' ? <>{children}</> : null

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionProvider>
      <ApiClientProvider client={params.get('page') === '1'
        ? withAgentPageAnswers(withMemoryAnswers(withModelAccountAnswers(client)))
        : params.get('memories') === '1' ? withMemoryAnswers(withModelAccountAnswers(client))
          : navigationJourney && params.get('assistantFixture') !== '1' ? withModelAccountAnswers(client) : client}>
        <SignedIn>
          <AgentIdentityProvider>
            <RouterProvider router={router} />
          </AgentIdentityProvider>
        </SignedIn>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
