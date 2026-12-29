import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { ApprovalGate } from '../../src/components/features/channels/ApprovalGate'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { invalidateApprovalRealtime } from '../../src/facades/approvals/realtime'
import { WsServerMessageSchema } from '@nessie/schemas'
import '../../src/styles.css'

const id = '80000000-0000-4000-8000-000000000001'
const fileId = '80000000-0000-4000-8000-000000000002'
const agentId = '80000000-0000-4000-8000-000000000003'
const previewPath = `/api/v1/workflows/approvals/${id}/ticket-comment/files/${fileId}`
const params = new URLSearchParams(location.search)
const draft = params.get('draft')
const draftReads: string[] = []
const deadline = draft === 'expires' ? new Date(Date.now() + 60_000).toISOString() : '2099-10-08T14:00:00.000Z'
let mode = params.get('mode') ?? 'pending'
const decision = params.get('decision')
const setup = decision === 'setup'
const documentCard = decision && !setup && decision !== 'ordinary'
const action = documentCard ? 'knowledge.page.publish' : 'tool.invoke'
const toolName = setup ? 'dev_thread_provision' : documentCard ? undefined : decision ? 'schedule_task' : 'ticket_comment_add'
let answered = decision === 'unknown'
let releaseRead = () => {}
const afterDecision = new Promise<void>(resolve => { releaseRead = resolve })
const decisionRow = () => ({
  id, action, toolName, context: setup ? { setupOperation: 'install_sdk', setupComponent: 'Demo SDK 3.1',
    setupMachine: 'Studio' } : documentCard ? { pageId: fileId, spaceId: agentId } : {},
  reason: documentCard ? 'Publish the handbook' : 'Schedule a reminder',
  status: answered ? decision === 'review_required' ? 'expired' : 'approved' : 'pending',
  ...(documentCard && answered ? { documentPublicationOutcome: decision } : {}),
})
const posts: unknown[] = []
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const client = {
  get: async (path: string) => {
    if (decision && path === `/api/v1/workflows/approvals/${id}`) {
      if (answered && params.has('holdRead')) await afterDecision
      return decisionRow()
    }
    if (path === `/api/v1/workflows/approvals/${id}`) return {
      id, action: 'tool.invoke', toolName: 'ticket_comment_add', agentId,
      status: mode === 'rejected' ? 'rejected' : ['unknown', 'posted', 'not-copied'].includes(mode) ? 'approved' : 'pending',
      requiredApproverUserId: 'owner',
      context: { publicationPreview: true, publicationUnconfirmed: mode === 'unknown', publicationPosted: ['posted', 'not-copied'].includes(mode),
        publicationNotCopied: mode === 'not-copied',
        headline: 'Post the login fix update', audience: 'People who can read KM-1 will see the comment and screenshot.' },
    }
    if (path === `/api/v1/workflows/approvals/${id}/ticket-comment`) {
      draftReads.push(path)
      if (draft === 'retry' && draftReads.length === 1) throw new ApiClientError('Try again.', 'UNAVAILABLE', 503)
      if (mode === 'rejected') {
        // A newer decision must hide the last successful read even before a
        // slower GET returns its denial.
        await afterDecision
        throw new ApiClientError('Not found', 'NOT_FOUND', 404)
      }
      // The reader can still inspect the frozen draft after delivery. The
      // approval's context, not this body, records whether Nessie got a copy.
      if (draft === 'readable' || draft === 'expires' || draft === 'retry' || draft === 'mismatch') return {
        approvalId: draft === 'mismatch' ? agentId : id, body: 'The login error is fixed.', files: [], awaitsAnswer: false,
        destination: { ticketTitle: 'Login fails', externalKey: 'KM-1', provider: 'linear' },
        expiresAt: deadline,
        state: mode === 'unknown' ? 'unknown' : mode === 'posted' ? 'approved' : mode === 'not-copied' ? 'completed' : 'pending',
      }
      if (['closed', 'unknown', 'posted', 'not-copied'].includes(mode)) throw new ApiClientError('Not found', 'NOT_FOUND', 404)
      return { approvalId: id, body: `The login error is fixed.\n\n![Login confirmation](${previewPath})`,
        awaitsAnswer: true, destination: { ticketTitle: 'Login fails', externalKey: 'KM-1', provider: 'linear' },
        expiresAt: deadline, state: 'pending', files: [{ id: fileId,
          filename: 'login.png', mime: 'image/png', sizeBytes: 70,
          previewPath: draft === 'wrong-file' ? previewPath.replace(id, agentId) : previewPath, inline: true }] }
    }
    if (path.startsWith('/api/v1/agents')) return []
    if (path.startsWith('/api/v1/identity/users')) return []
    return null
  },
  post: async (_path: string, body: unknown) => {
    posts.push(body)
    if (!decision) return { ok: true }
    answered = true
    if (decision === 'review_required') throw new ApiClientError('Request publication again.', 'DOCUMENT_REVIEW_REQUIRED',
      409, { status: 'expired', documentPublicationOutcome: 'review_required' })
    return decisionRow()
  },
} as unknown as ApiClient

declare global {
  interface Window {
    __ticketPublication: {
      releaseRead: () => void; posts: unknown[]; draftReads: string[]; setMode: (next: string) => Promise<void>
    }
  }
}
window.__ticketPublication = { releaseRead, posts, draftReads, setMode: async next => {
  mode = next
  // The same production consumer receives the content-free committed-state notification.
  invalidateApprovalRealtime(queryClient, WsServerMessageSchema.parse({ type: 'event',
    event: 'approval.resolved', ts: new Date().toISOString(),
    data: { approvalId: id, taskId: '80000000-0000-4000-8000-000000000004', agentId,
      outcome: next === 'rejected' ? 'rejected' : 'approved', resolvedAt: new Date().toISOString() } }))
} }
const session = { me: { user: { id: 'owner' } } } as AuthSessionContextValue
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}><ApiClientProvider client={client}>
    <AuthSessionContext.Provider value={session}><MemoryRouter><LocalBackProvider><ToastProvider><AgentIdentityProvider>
      <main className="mx-auto min-h-screen max-w-3xl bg-[var(--main)] p-4 text-[var(--tx)]">
        <ApprovalGate metadata={{ approvalGate: { action, approvalId: id, status: 'pending', toolName } }} />
      </main>
    </AgentIdentityProvider></ToastProvider></LocalBackProvider></MemoryRouter></AuthSessionContext.Provider>
  </ApiClientProvider></QueryClientProvider>,
)
