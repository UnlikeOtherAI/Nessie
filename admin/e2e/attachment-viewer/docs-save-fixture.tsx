import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { AttachmentRecordSchema } from '@nessie/schemas'
import { MessageAttachments } from '../../src/components/shared/MessageAttachments'
import { useAttachmentViewer } from '../../src/components/shared/AttachmentViewer'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { createApiClient } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const token = 'attachment-docs-fixture'
activateTeamContent({ apiOrigin: location.origin, userId: 'viewer', organizationId: 'org', teamId: 'team' })
const apiClient = createApiClient(token)
const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
const file = AttachmentRecordSchema.parse({
  id: '10000000-0000-4000-8000-000000000001', organizationId: '10000000-0000-4000-8000-000000000099',
  messageId: '10000000-0000-4000-8000-000000000088', filename: 'pasted-text.txt', mime: 'text/plain', kind: 'file',
  sizeBytes: '72000', hasThumbnail: false, createdAt: '2026-10-20T12:00:00Z',
})

const Fixture = () => {
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  return <main className="min-h-screen bg-[var(--main)] p-4 text-[var(--tx)]">
    <h1>Chat files</h1><MessageAttachments attachments={[file]} onOpenAttachment={openAttachment} />
    <button className="admin-button admin-button-secondary mt-8" onClick={() => openAttachment({
      ...file, messageId: undefined, knowledgePageId: '10000000-0000-4000-8000-000000000077',
      downloadPath: `/api/knowledge-base/attachments/${file.id}/download`,
    })} type="button">Open existing Docs file</button>
    {attachmentViewer}
  </main>
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={{ token } as AuthSessionContextValue}>
    <ApiClientProvider client={apiClient}><QueryClientProvider client={client}>
      <BrowserRouter><LocalBackProvider><Fixture /></LocalBackProvider></BrowserRouter>
    </QueryClientProvider></ApiClientProvider>
  </AuthSessionContext.Provider>,
)
