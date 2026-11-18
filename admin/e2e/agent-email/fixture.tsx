import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { AgentEmailSection } from '../../src/components/features/agents/AgentEmailSection'
import { ApprovalGate } from '../../src/components/features/channels/ApprovalGate'
import { useApprovalRequest } from '../../src/facades/approvals/hooks'
import { agentMessageDisplayText } from '../../src/i18n/agent-failure-notice'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { PageBody, Section } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AgentMailboxPage } from '../../src/pages/AgentMailboxPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { activateTeamContent } from '../../src/lib/team-content-context'
import '../../src/styles.css'

// Every state is an API response supplied by the headless journey, never a
// parallel implementation of the controls or the mailbox.
const agentId = '77777777-7777-4777-8777-777777777777'
const Access = () => <div className="flex h-full flex-col">
  <ScreenHeader title="Research — Access" />
  <PageBody><Section title="Email"><AgentEmailSection agentId={agentId} /></Section></PageBody>
</div>
const Review = () => {
  const id = '55555555-5555-4555-8555-555555555555'
  const approval = useApprovalRequest(id)
  // `?review&tool=<id>` reviews another tool's approval through the same card.
  const toolName = new URLSearchParams(location.search).get('tool') ?? 'email_send'
  const notice = { version: 1, key: 'approval_tool', partial: false, toolName }
  return <ToastProvider><div className="flex h-full flex-col">
  <ScreenHeader title="Email review" />
  <PageBody>{!approval.data || approval.data.status === 'pending' ? <p data-testid="hosted-review-notice">
    {agentMessageDisplayText({ content: '', metadata: { approvalGate: { notice } } })}
  </p> : null}<ApprovalGate metadata={{ approvalGate: {
    action: 'tool.invoke', approvalId: id,
    status: 'pending', toolName,
  } }} /></PageBody>
</div></ToastProvider>
}
await initializeLocalization()
// Match the existing pagination fixture's admitted presentation namespace.
activateTeamContent({ apiOrigin: location.origin, userId: 'fixture-reader',
  organizationId: 'fixture-org', teamId: 'fixture-team' })
const session = { token: 'agent-email-fixture', me: null } as never
const client = createApiClient({ baseUrl: '', token: 'agent-email-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Agent email fixture root is missing.')
createRoot(root).render(
  <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}><ApiClientProvider client={client}>
    <BrowserRouter><LocalBackProvider>
      <main className="h-dvh bg-[color:var(--main)] text-[color:var(--tx)]">
        <Routes>
          <Route path="/admin/agents/:agentId/mailbox" element={<AgentMailboxPage />} />
          <Route path="*" element={new URLSearchParams(location.search).has('review') ? <Review /> : <Access />} />
        </Routes>
      </main>
    </LocalBackProvider></BrowserRouter>
  </ApiClientProvider></AuthSessionContext.Provider></QueryClientProvider>,
)
