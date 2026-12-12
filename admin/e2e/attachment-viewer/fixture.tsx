import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AttachmentRecordSchema } from '@nessie/schemas'
import { MessageAttachments } from '../../src/components/shared/MessageAttachments'
import { EmailMessageAttachments } from '../../src/components/features/mailbox/EmailMessageAttachments'
import { useAttachmentViewer } from '../../src/components/shared/AttachmentViewer'
import { ChannelMessageRow } from '../../src/components/features/channels/ChannelMessageRow'
import { KnowledgeProvider } from '../../src/components/features/knowledge/KnowledgeProvider'
import { FileNodeViewer } from '../../src/components/features/knowledge/FileNodeViewer'
import { FinderRow } from '../../src/components/features/knowledge/finder/FinderRow'
import type { KnowledgePageRecord } from '../../src/facades/knowledge/hooks'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { LocalBackProvider, useLocalBackSnapshot } from '../../src/navigation/LocalBackContext'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { DocxFixture } from './docx-fixture'
import { WorkbookFixture, workbookClient } from './workbook-fixture'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const files = [
  ['pasted-source.txt', 'text/plain'],
  ['settings.json', 'application/json'],
  ['component.tsx', 'application/octet-stream'],
  ['report.pdf', 'application/pdf'],
  ['archive.zip', 'application/zip'],
  ...(new URLSearchParams(location.search).has('media') ? [['recording.m4a', 'audio/mp4'], ['clip.webm', 'video/webm']] : []),
].map(([filename, mime], index) => AttachmentRecordSchema.parse({
  id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  organizationId: '10000000-0000-4000-8000-000000000099', filename, mime,
  kind: 'file', sizeBytes: '246810', hasThumbnail: false, createdAt: '2026-10-20T12:00:00Z',
}))
const token = 'attachment-viewer-fixture'
const session = { token } as AuthSessionContextValue
const workbookMode = new URLSearchParams(location.search).has('workbook')
const client = workbookMode ? workbookClient : createApiClient({ baseUrl: '', token })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const rowMessage: ThreadMessageRecord = {
  id: '10000000-0000-4000-8000-000000000080', threadId: '10000000-0000-4000-8000-000000000081',
  content: 'Here is the long source file.', role: 'user', userId: 'viewer', attachmentCount: files.length,
  createdAt: '2026-10-20T12:00:00Z',
}
activateTeamContent({ apiOrigin: location.origin, userId: 'viewer', organizationId: 'org', teamId: 'team' })

const documentPage: KnowledgePageRecord = {
  id: '10000000-0000-4000-8000-000000000020', spaceId: '10000000-0000-4000-8000-000000000021',
  title: new URLSearchParams(location.search).get('filename') ?? 'report.pdf', summary: null, kind: 'file', metadata: null, parentPageId: null,
  position: 0, status: 'published', labels: [], publishedVersionId: '10000000-0000-4000-8000-000000000022',
  latestVersion: {
    id: '10000000-0000-4000-8000-000000000022', pageId: '10000000-0000-4000-8000-000000000020',
    versionNumber: 1, body: null, bodyRef: null, attachmentId: '10000000-0000-4000-8000-000000000004',
    sourceContentHash: null, authorType: 'user', authorId: 'viewer', changeComment: null,
    createdAt: '2026-10-20T12:00:00Z',
  },
  publishedVersion: null, sourceRef: 'fixture', visibilityReason: 'fixture', policyChainTrace: [],
  createdAt: '2026-10-20T12:00:00Z', updatedAt: '2026-10-20T12:00:00Z',
}

const Fixture = () => {
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token)
  const [activeActions, setActiveActions] = useState<string | null>(null)
  const back = useLocalBackSnapshot()
  if (new URLSearchParams(location.search).has('privacy')) return (
    <main className="min-h-screen bg-[color:var(--main)] p-4 text-[color:var(--tx)]">
      <button className="admin-button admin-button-secondary" type="button" onClick={() => openAttachment({
        ...files[0]!, filename: 'PRIVATE_FINANCE_FILENAME.txt',
        privateContent: new URLSearchParams(location.search).has('private'),
        downloadPath: '/api/v1/finance/drafts/10000000-0000-4000-8000-000000000001/files/' + files[0]!.id,
      })}>Read evidence</button>
      <output data-testid="attachment-back-label">{back?.active?.label ?? ''}</output>
      {attachmentViewer}
    </main>
  )
  if (workbookMode) return <WorkbookFixture />
  if (new URLSearchParams(location.search).has('docx')) return (
    <KnowledgeProvider spaceId={documentPage.spaceId}><DocxFixture page={documentPage} /></KnowledgeProvider>
  )
  if (new URLSearchParams(location.search).has('indexing')) return (
    <main className="min-h-screen bg-[color:var(--main)] p-4 text-[color:var(--tx)]">
      <h1 className="mb-4 text-xl">Documents</h1>
      <FinderRow columnActive id={documentPage.id} kind="file" title="report.docx" variant="item"
        indexing={{ state: 'not_indexed', reason: 'too_large' }} indexingFamilyLabel="Word document"
        meta="160 MB" onOpen={() => { location.search = '?documents=1&filename=report.docx' }} />
    </main>
  )
  if (new URLSearchParams(location.search).has('documents')) return (
    <KnowledgeProvider spaceId={documentPage.spaceId}><div className="h-screen"><FileNodeViewer screen canWrite={false} onOpenHistory={() => undefined}
      onUploadVersion={() => undefined} page={documentPage} /></div></KnowledgeProvider>
  )
  return (
    <main className="min-h-screen bg-[color:var(--main)] p-4 text-[color:var(--tx)]">
      <h1 className="text-xl">Chat files</h1>
      <section aria-label="Chat files"><MessageAttachments attachments={files} onOpenAttachment={openAttachment} /></section>
      <h2 className="mt-8 text-lg">Received mail files</h2>
      <EmailMessageAttachments attachments={files.map((file) => ({ ...file, sizeBytes: Number(file.sizeBytes) }))}
        onOpen={openAttachment} token={token} />
      <h2 className="mt-8 text-lg">Message row</h2>
      <section aria-label="Chat message" className="admin-chat-surface mt-4">
        <ChannelMessageRow activeActionMessageId={activeActions} agentMap={new Map()}
          assistantFallbackName="Assistant" editingContent="" editingMessageId={null} getPresence={() => null}
          isDedicatedAgentConversation={false} isExternalAgentConversation={false} meAvatar={{}}
          meDisplayName="Viewer" meUserId="viewer" message={rowMessage} onAddReaction={() => undefined}
          onCancelEdit={() => undefined} onChangeEditingContent={() => undefined} onConfirmDelete={() => undefined}
          onOpenAttachment={openAttachment} onOpenThread={() => undefined} onStartEdit={() => undefined}
          onSubmitEdit={() => undefined} personalAssistantPresence={null} renderContent={(text) => text}
          resolveReactorName={() => 'Viewer'} setActiveActionMessageId={setActiveActions} token={token}
          updatePending={false} />
      </section>
      {attachmentViewer}
    </main>
  )
}

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <BrowserRouter><LocalBackProvider><ToastProvider><Fixture /></ToastProvider></LocalBackProvider></BrowserRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
