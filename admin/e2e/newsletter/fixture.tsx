import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'

import { CampaignReport } from '../../src/components/features/comms/newsletter/CampaignReport'
import { CampaignSetup } from '../../src/components/features/comms/newsletter/CampaignSetup'
import { EmailBuilder } from '../../src/components/features/comms/newsletter/email-builder/EmailBuilder'
import { NewsletterHome } from '../../src/components/features/comms/newsletter/NewsletterHome'
import { usePresetTemplates } from '../../src/components/features/comms/newsletter/newsletter-presets'
import { initialNewsletterState, resetNewsletterStore, useNewsletterState } from '../../src/components/features/comms/newsletter/newsletter-store'
import { UnsubscribePage, type UnsubscribeState } from '../../src/components/features/comms/newsletter/public/UnsubscribePage'
import { TEAM } from '../../src/components/features/comms/newsletter/newsletter-mock-data'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu'
import { initializeLocalization } from '../../src/i18n/i18n'
import { buildClientsMenuModel } from '../../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from '../../src/layouts/admin-shell/clients-menu/useClientsMenuExpansion'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

/**
 * Clients › Newsletter over mock data: the same components the routed pages
 * wire, with the clock pinned. Switches, all in the query string:
 *   path=<route>        the screen, with its own search string: /comms/newsletter?tab=performance,
 *                       /comms/newsletter/campaigns/c-10?tab=recipients&show=unopened,
 *                       /comms/newsletter/campaigns/c-draft-1/content, /newsletter/unsubscribe/<token>
 *   state=empty         a team that has sent nothing yet
 *   help=0|1            the help rail closed or open to start
 *   designer=0|1        the builder's designer dock closed or open to start
 *   theme=<id>          a built-in theme; the product default, nessie, when absent
 */

const NOW = Date.parse('2026-10-13T10:00:00.000Z')

const params = new URLSearchParams(window.location.search)
const flag = (name: string): boolean | undefined => (params.get(name) === '1' ? true : params.get(name) === '0' ? false : undefined)

resetNewsletterStore(initialNewsletterState(params.get('state') === 'empty' ? { campaigns: [] } : {}))

const campaignPath = (id: string) => `/comms/newsletter/campaigns/${encodeURIComponent(id)}`

const Home = () => {
  const navigate = useNavigate()
  usePresetTemplates()
  return <NewsletterHome initialHelpOpen={flag('help')} now={NOW} onOpenCampaign={(id) => void navigate(campaignPath(id))} />
}

const CampaignScreen = () => {
  const navigate = useNavigate()
  const { campaignId = '' } = useParams()
  const { campaigns } = useNewsletterState()
  usePresetTemplates()
  const campaign = campaigns.find((row) => row.id === campaignId)
  if (!campaign) return <p className="p-6 text-sm">No campaign {campaignId}.</p>
  const open = (id: string) => void navigate(campaignPath(id))
  return campaign.status === 'sent' || campaign.status === 'sending'
    ? <CampaignReport campaign={campaign} onDuplicated={open} onOpenCampaign={open} onOpenContact={() => undefined} />
    : <CampaignSetup campaign={campaign} now={NOW} onDeleted={() => void navigate('/comms/newsletter')} onDuplicated={open}
        onEditContent={() => void navigate(`${campaignPath(campaign.id)}/content`)} />
}

const ContentScreen = () => {
  const navigate = useNavigate()
  const { campaignId = '' } = useParams()
  const { campaigns } = useNewsletterState()
  usePresetTemplates()
  const campaign = campaigns.find((row) => row.id === campaignId)
  if (!campaign) return <p className="p-6 text-sm">No campaign {campaignId}.</p>
  return <EmailBuilder campaign={campaign} initialDesignerOpen={flag('designer')} onDone={() => void navigate(campaignPath(campaign.id))} />
}

const PublicScreen = () => {
  const { token = '' } = useParams()
  const [state, setState] = useState<UnsubscribeState>(token === 'expired' ? 'expired' : token === 'already' ? 'already' : 'ask')
  return (
    <UnsubscribePage contactEmail="hello@acmecoffee.cz" email="jana.novakova@example.cz" listName="Newsletter"
      onResubscribe={() => setState('resubscribed')}
      onUnsubscribe={() => setState('done')} state={state} teamName={TEAM.name} />
  )
}

/** The admin's Clients column beside the page, so the Newsletter row is seen where it lives. */
const Shell = ({ children }: { children: React.ReactNode }) => {
  const { pathname, search } = useLocation()
  const { t: comms } = useTranslation('comms')
  const { controller } = useClientsMenuExpansion()
  const menu = buildClientsMenuModel({
    accounts: [{ id: 'support', label: 'hello@acmecoffee.cz', provider: 'email' }],
    contactCounts: { all: 1936, suggestions: 0 },
    counts: { all: 7, assigned: 4, mine: 3, unassigned: 0 },
    onConnectMailbox: () => undefined,
    onCreateContact: () => undefined,
    onCreateList: () => undefined,
    onDeleteList: () => undefined,
    onRenameList: () => undefined,
    pathname, search, t: { comms },
    teamOpenCounts: {}, teams: [],
  })
  return (
    <div className="flex h-dvh min-h-0 bg-[color:var(--bg)] text-[color:var(--tx)]">
      <div className="hidden w-64 shrink-0 overflow-y-auto md:block"><SidebarMenu expansion={controller} model={menu} /></div>
      <main className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-[color:var(--main)]">{children}</main>
    </div>
  )
}

const Fixture = () => (
  <Routes>
    <Route element={<PublicScreen />} path="/newsletter/unsubscribe/:token" />
    <Route element={<Shell><Home /></Shell>} path="/comms/newsletter" />
    <Route element={<Shell><CampaignScreen /></Shell>} path="/comms/newsletter/campaigns/:campaignId" />
    <Route element={<Shell><ContentScreen /></Shell>} path="/comms/newsletter/campaigns/:campaignId/content" />
    <Route element={<p className="p-6 text-sm">Unknown fixture path.</p>} path="*" />
  </Routes>
)

const client = createApiClient({ baseUrl: '', token: 'newsletter-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { me: null, token: 'newsletter-fixture' } as never
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Newsletter fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}>
          <MemoryRouter initialEntries={[params.get('path') ?? '/comms/newsletter']}>
            <LocalBackProvider><Fixture /></LocalBackProvider>
          </MemoryRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
