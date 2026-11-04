import { AssistantFixtureProvider } from '../help-header/AssistantFixtureProvider'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom'

import { NewsletterRecordBlock } from '../../src/components/features/comms/newsletter/NewsletterRecordBlock'
import { BatchScreen } from '../../src/components/features/comms/outreach/BatchScreen'
import { OutreachConversationChip } from '../../src/components/features/comms/outreach/OutreachConversationChip'
import { OutreachHome } from '../../src/components/features/comms/outreach/OutreachHome'
import { OutreachApprovalCard } from '../../src/components/features/comms/outreach/OutreachApprovalCard'
import { ClientsSetupGuide } from '../../src/components/features/comms/setup/ClientsSetupGuide'
import { useApprovalRequest } from '../../src/facades/approvals/hooks'
import { CommsOutreachTemplatePage } from '../../src/pages/comms/CommsOutreachTemplatePage'
import { OUTREACH_HOME_PATH, outreachBatchPath } from '../../src/components/features/comms/outreach/outreach-model'
import { PageBody } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { SidebarMenu } from '../../src/components/shared/sidebar-menu'
import { initializeLocalization } from '../../src/i18n/i18n'
import { buildClientsMenuModel } from '../../src/layouts/admin-shell/clients-menu/buildClientsMenuModel'
import { useClientsMenuExpansion } from '../../src/layouts/admin-shell/clients-menu/useClientsMenuExpansion'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { installOutreachApi, SCENARIOS, type Scenario } from './mock-api'
import { CONVERSATION_ID, NOW, RECORD_ID, TEAM, id } from './mock-data'
import '../../src/styles.css'

/**
 * Clients › Outreach over a mocked API: the components the routed pages wire,
 * reading the contract's own answers from `mock-api.ts`, with the clock
 * pinned. Switches, all in the query string:
 *   path=<route>    /comms/outreach, /comms/outreach/batches/<id>?show=failed,
 *                   /fixture/conversation (a conversation header's "Sent in" line),
 *                   /fixture/record (a person's Marketing & messages section)
 *   state=<a,b>     empty, reading, list-moved, loading, failing (see mock-api.ts)
 *   help=0|1        the help rail closed or open to start
 */

const params = new URLSearchParams(window.location.search)
const flag = (name: string): boolean | undefined => (params.get(name) === '1' ? true : params.get(name) === '0' ? false : undefined)
const scenario = new Set((params.get('state') ?? '').split(',').flatMap((name) =>
  SCENARIOS.flatMap((known): Scenario[] => (known === name.trim() ? [known] : []))))

installOutreachApi(scenario)

const Home = () => {
  const navigate = useNavigate()
  return <OutreachHome initialHelpOpen={flag('help')} onOpenBatch={(batchId) => void navigate(outreachBatchPath(batchId))} />
}

const Batch = () => {
  const navigate = useNavigate()
  const { batchId = '' } = useParams()
  return <BatchScreen batchId={batchId} now={NOW} onBack={() => void navigate(OUTREACH_HOME_PATH)}
    onOpen={(path) => void navigate(path)} />
}

/** The line under a conversation's header, under a header that stands in for the reader's own. */
const Conversation = () => (
  <>
    <ScreenHeader onBack={() => undefined} title="Jana Nováková" />
    <div className="px-[var(--page-gutter)]"><OutreachConversationChip conversationId={CONVERSATION_ID} /></div>
  </>
)

/** A person's Marketing & messages section, under a header that stands in for the record page's own. */
const Record = () => (
  <>
    <ScreenHeader onBack={() => undefined} title="Jana Nováková" />
    <PageBody><NewsletterRecordBlock recordId={RECORD_ID} /></PageBody>
  </>
)

const Approval = () => {
  const approval = useApprovalRequest(id('a', 1))
  return <><ScreenHeader title="Winter menu" /><PageBody>
    <OutreachApprovalCard active={approval.data?.status === 'pending'} approval={approval.data}
      failed={approval.isError} onRetry={() => void approval.refetch()} />
  </PageBody></>
}

const Setup = () => <><ScreenHeader title="Clients" /><PageBody>
  <ClientsSetupGuide canAddChannel canConfigureRecords channels={[]}
    mailboxesAvailable={false} onAddChannel={() => undefined} onUseNessieRecords={() => undefined}
    records={{ canUseNessie: true, failure: null, pending: false, provider: null }} />
</PageBody></>

/** The admin's Clients column beside the page, so the Outreach section is seen where it lives. */
const Shell = ({ children }: { children: React.ReactNode }) => {
  const { pathname, search } = useLocation()
  const { t: comms } = useTranslation('comms')
  const { controller } = useClientsMenuExpansion()
  const menu = buildClientsMenuModel({
    accounts: [{ id: 'support', label: 'hello@acmecoffee.cz', provider: 'email' }],
    contactCounts: { all: 1936, suggestions: 0, unlinked: 0 },
    counts: { all: 7, assigned: 4, mine: 3, unassigned: 0 },
    onConnectMailbox: () => undefined, onCreateContact: () => undefined, onCreateList: () => undefined,
    onDeleteList: () => undefined, pathname, search, t: { comms }, teamOpenCounts: {}, teams: [],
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
    <Route element={<Shell><CommsOutreachTemplatePage /></Shell>} path="/comms/outreach/templates/:templateId" />
    <Route element={<Shell><Approval /></Shell>} path="/fixture/approval" />
    <Route element={<Shell><Setup /></Shell>} path="/fixture/setup" />
    <Route element={<Shell><Home /></Shell>} path="/comms/outreach" />
    <Route element={<Shell><Batch /></Shell>} path="/comms/outreach/batches/:batchId" />
    <Route element={<Shell><Conversation /></Shell>} path="/fixture/conversation" />
    <Route element={<Shell><Record /></Shell>} path="/fixture/record" />
    <Route element={<Shell><p className="p-6 text-sm">A page outside Outreach.</p></Shell>} path="*" />
  </Routes>
)

const me = {
  auth: { providerType: 'local' },
  user: { id: id('2', 1), displayName: 'Alex Example', roleIds: [] },
  context: { organizationId: 'org', teamId: TEAM.id },
  memberships: [{ organizationId: 'org', organizationName: 'Acme', projects: [{ projectId: 'project',
    projectName: 'Acme', teams: [{ teamId: TEAM.id, teamName: TEAM.name }] }] }],
}

const client = createApiClient({ baseUrl: '', token: 'outreach-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { me, token: 'outreach-fixture' } as never
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Outreach fixture root is missing.')
document.documentElement.dataset.theme = params.get('theme') ?? 'nessie'
void initializeLocalization().then(() => {
  createRoot(root).render(
    <QueryClientProvider client={queries}>
      <AuthSessionContext.Provider value={session}>
        <ApiClientProvider client={client}>
          <MemoryRouter initialEntries={[params.get('path') ?? OUTREACH_HOME_PATH]}>
            <LocalBackProvider><AssistantFixtureProvider><Fixture /></AssistantFixtureProvider></LocalBackProvider>
          </MemoryRouter>
        </ApiClientProvider>
      </AuthSessionContext.Provider>
    </QueryClientProvider>,
  )
})
