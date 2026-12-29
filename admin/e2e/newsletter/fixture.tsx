import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { ChannelList } from '../../src/pages/comms/ChannelList'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'

import { ContactFormScreen } from '../../src/components/features/comms/contact-forms/ContactFormScreen'
import { ContactFormsHome } from '../../src/components/features/comms/contact-forms/ContactFormsHome'
import { CONTACT_FORMS_PATH, contactFormPath } from '../../src/components/features/comms/contact-forms/contact-form-model'
import { NewsletterBuilder } from '../../src/components/features/comms/newsletter/builder/NewsletterBuilder'
import { CampaignScreen } from '../../src/components/features/comms/newsletter/CampaignScreen'
import { NewsletterHome } from '../../src/components/features/comms/newsletter/NewsletterHome'
import { NewsletterRecordBlock } from '../../src/components/features/comms/newsletter/NewsletterRecordBlock'
import { newsletterCampaignPath } from '../../src/components/features/comms/newsletter/newsletter-model'
import { SignupFormScreen } from '../../src/components/features/comms/newsletter/signup/SignupFormScreen'
import { SIGNUP_FORMS_PATH, signupFormPath } from '../../src/components/features/comms/newsletter/signup/signup-model'
import { PageBody } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu'
import { useNewsletterCampaign, useRefreshNewsletter } from '../../src/facades/comms-newsletter/hooks'
import { initializeLocalization } from '../../src/i18n/i18n'
import { buildClientsMenuModel } from '../../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from '../../src/layouts/admin-shell/clients-menu/useClientsMenuExpansion'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ContactFormPublicPage } from '../../src/pages/ContactFormPublicPage'
import { NewsletterSubscribePage } from '../../src/pages/NewsletterSubscribePage'
import { NewsletterUnsubscribePage } from '../../src/pages/NewsletterUnsubscribePage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { installNewsletterApi } from './mock-api'
import { NOW, TEAM } from './mock-data'
import { personAt } from './mock-recipients'
import { RECORD_ID, SCENARIOS, type Scenario } from './mock-state'
import '../../src/styles.css'

/**
 * Clients › Newsletter over a mocked API: the components the routed pages
 * wire, reading the contract's own answers from `mock-api.ts`, with the clock
 * pinned. Switches, all in the query string:
 *   path=<route>        the screen, with its own search string: /comms/newsletter?tab=performance,
 *                       /comms/newsletter/campaigns/<id>?tab=recipients&show=unopened,
 *                       /comms/newsletter/campaigns/<id>/content, /newsletter/unsubscribe/<token>,
 *                       /fixture/record (the record page's newsletter section)
 *   state=<a,b>         the states the API is in: empty (a team that has sent nothing), sending,
 *                       paused-limit, paused-mailbox, no-senders, no-address (no postal address for the
 *                       footer), empty-list (the ready draft's list holds nobody), reading (the audience
 *                       stays at its first slice), crm-down (the CRM does not answer the audience step),
 *                       list-moved (the first send finds the list moved since it was read), picture-gone
 *                       (send, schedule and test refuse a picture that left the folder), loading (reads
 *                       never answer), failing (reads fail), retry-lists (first list read fails on name input),
 *                       conflict (the builder's save answers a conflict)
 *   help=0|1            the help rail closed or open to start
 *   designer=0|1        the builder's designer dock closed or open to start
 *   theme=<id>          a built-in theme; the product default, nessie, when absent
 */

const params = new URLSearchParams(window.location.search)
const flag = (name: string): boolean | undefined => (params.get(name) === '1' ? true : params.get(name) === '0' ? false : undefined)
const scenario = new Set((params.get('state') ?? '').split(',').flatMap((name) =>
  SCENARIOS.flatMap((known): Scenario[] => (known === name.trim() ? [known] : []))))

installNewsletterApi(scenario)

const Home = () => {
  const navigate = useNavigate()
  return (
    <NewsletterHome initialHelpOpen={flag('help')} now={NOW} onOpenCampaign={(id) => void navigate(newsletterCampaignPath(id))}
      onOpenForm={(id) => void navigate(signupFormPath(id))} />
  )
}

/** One signup form, as the routed page wires it. */
const SignupForm = () => {
  const navigate = useNavigate()
  const { formId = '' } = useParams()
  return (
    <SignupFormScreen formId={formId} onBack={() => void navigate(SIGNUP_FORMS_PATH)}
      onDeleted={() => void navigate(SIGNUP_FORMS_PATH)} onOpenRecord={() => void navigate('/fixture/record')} />
  )
}

const Campaign = () => {
  const navigate = useNavigate()
  const { campaignId = '' } = useParams()
  return (
    <CampaignScreen
      campaignId={campaignId}
      now={NOW}
      onBackToList={() => void navigate('/comms/newsletter')}
      onEditContent={(id) => void navigate(`${newsletterCampaignPath(id)}/content`)}
      onOpenCampaign={(id) => void navigate(newsletterCampaignPath(id))}
      onOpenRecord={() => void navigate('/fixture/record')}
    />
  )
}

/** The content route as the routed page wires it, with the designer dock's switch. */
const Content = () => {
  const navigate = useNavigate()
  const { campaignId = '' } = useParams()
  const campaign = useNewsletterCampaign(campaignId)
  const refresh = useRefreshNewsletter()
  const [opened, setOpened] = useState(0)
  if (!campaign.data) return <p className="p-6 text-sm">Loading {campaignId}…</p>
  return (
    <NewsletterBuilder
      campaign={campaign.data}
      initialDesignerOpen={flag('designer')}
      key={`${campaign.data.id}:${opened}`}
      onDone={() => { void refresh(); void navigate(newsletterCampaignPath(campaignId)) }}
      onReload={() => { void campaign.refetch().then(() => setOpened((count) => count + 1)) }}
    />
  )
}

/** The newsletter section of a person's record, under a header that stands in for the record page's own. */
const RecordSection = () => (
  <>
    <ScreenHeader onBack={() => undefined} title={personAt(0).name} />
    <PageBody><NewsletterRecordBlock recordId={RECORD_ID} /></PageBody>
  </>
)

/** The admin's Clients column beside the page, so the Newsletter row is seen where it lives. */
const Shell = ({ children }: { children: React.ReactNode }) => {
  const { pathname, search } = useLocation()
  const { t: comms } = useTranslation('comms')
  const { controller } = useClientsMenuExpansion()
  const menu = buildClientsMenuModel({
    accounts: [{ id: 'support', label: 'hello@acmecoffee.cz', provider: 'email' }],
    contactCounts: { all: 1936, unlinked: 0, suggestions: 0 },
    counts: { all: 7, assigned: 4, mine: 3, unassigned: 0 },
    onAddChannel: () => undefined,
    onCreateContact: () => undefined,
    onCreateList: () => undefined,
    onDeleteList: () => undefined,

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

const ContactForms = () => {
  const navigate = useNavigate()
  return <ContactFormsHome onOpen={(id) => void navigate(contactFormPath(id))} />
}

const ContactFormRoute = () => {
  const navigate = useNavigate()
  const { formId = '' } = useParams()
  return (
    <ContactFormScreen formId={formId} onBack={() => void navigate(CONTACT_FORMS_PATH)}
      onDeleted={() => void navigate(CONTACT_FORMS_PATH)} onOpenRecord={() => undefined} />
  )
}

const Fixture = () => (
  <Routes>
    <Route element={<ContactFormPublicPage />} path="/contact/:formId" />
    <Route element={<ContactFormPublicPage />} path="/contact/:formId/:outcome" />
    <Route element={<Shell><ContactForms /></Shell>} path="/comms/contact-forms" />
    <Route element={<Shell><ContactFormRoute /></Shell>} path="/comms/contact-forms/:formId" />
    <Route element={<NewsletterUnsubscribePage />} path="/newsletter/unsubscribe/:token" />
    <Route element={<NewsletterSubscribePage />} path="/newsletter/subscribe/:formId" />
    <Route element={<NewsletterSubscribePage />} path="/newsletter/subscribe/:formId/:outcome" />
    <Route element={<Shell><SignupForm /></Shell>} path="/comms/newsletter/forms/:formId" />
    <Route element={<Shell><Home /></Shell>} path="/comms/newsletter" />
    <Route element={<Shell><Campaign /></Shell>} path="/comms/newsletter/campaigns/:campaignId" />
    <Route element={<Shell><Content /></Shell>} path="/comms/newsletter/campaigns/:campaignId/content" />
    <Route element={<Shell><RecordSection /></Shell>} path="/fixture/record" />
    <Route element={(
      <Shell>
        <div className="p-6"><div className="record-list-frame flex min-h-[26rem]"><ChannelList /></div></div>
      </Shell>
    )} path="/fixture/channels" />
    <Route element={<p className="p-6 text-sm">Unknown fixture path.</p>} path="*" />
  </Routes>
)

// The signed-in person as the session describes them: the newsletter reads its team's name from here.
const me = {
  auth: { providerType: 'local' },
  context: { organizationId: 'org', teamId: TEAM.id },
  memberships: [{
    organizationId: 'org', organizationName: 'Acme',
    projects: [{ projectId: 'project', projectName: 'Acme', teams: [{ teamId: TEAM.id, teamName: TEAM.name }] }],
  }],
  // An agent's picture asks whose assistant it is by the viewer's own id.
  user: { id: '70000000-0000-4000-8000-000000000001' },
}

const client = createApiClient({ baseUrl: '', token: 'newsletter-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { me, token: 'newsletter-fixture' } as never
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Newsletter fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}>
          <MemoryRouter initialEntries={[params.get('path') ?? '/comms/newsletter']}>
            <LocalBackProvider><AssistantFixtureProvider><Fixture /></AssistantFixtureProvider></LocalBackProvider>
          </MemoryRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
