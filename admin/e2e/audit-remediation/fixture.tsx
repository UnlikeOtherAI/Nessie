import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { KnowledgeProvider, useKnowledge } from '../../src/components/features/knowledge/KnowledgeProvider'
import { KnowledgeDocumentPane } from '../../src/components/features/knowledge/KnowledgeDocumentPane'
import { KnowledgeEditorPane } from '../../src/components/features/knowledge/KnowledgeEditorPane'
import { PageEditor } from '../../src/components/features/knowledge/PageEditor'
import { useKnowledgePage } from '../../src/facades/knowledge/hooks'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { DocumentWindowPage } from '../../src/pages/DocumentWindowPage'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AnnouncementConfirmationPeople } from './announcement-confirmation-people-fixture'
import { InvitationPeople } from './invitation-people-fixture'
import '../../src/styles.css'

const ID = '10000000-0000-4000-8000-000000000001'
const SPACE = '73000000-0000-4000-8000-000000000001'
const EXISTING = '73000000-0000-4000-8000-000000000050'
const mode = new URLSearchParams(location.search).get('mode') ?? 'creation-recovery'
const queries = new QueryClient({ defaultOptions: {
  queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
} })
const client = createApiClient({ baseUrl: '', token: 'documents-fixture' })
const session = { me: { user: { id: ID, roleIds: ['owner'], superAdmin: false, preferences: {} },
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
  context: { organizationId: ID, projectId: ID, teamId: ID },
  session: { issuedAt: '2026-10-15T12:00:00Z', sessionId: 'documents-fixture-session' } }, token: 'documents-fixture',
sessionState: 'authenticated' } as never

const CreationControls = () => {
  const { editor, openCreate, openPageId, pageById, selectedSpace } = useKnowledge()
  const query = useKnowledgePage(openPageId ?? undefined)
  const page = openPageId ? pageById(openPageId) : undefined
  return <div className="h-full">
    {editor ? <KnowledgeEditorPane spaceName="Recovery documents" /> : <>
      <button onClick={() => openCreate(null)}>New recovery document</button>
      <output aria-label="Saved document">{openPageId ?? ''}</output>
      {page ? <KnowledgeDocumentPane bodyQuery={query} breadcrumbPages={[]} canWrite
        fullPage={query.data} page={page} selectedSpaceId={SPACE}
        spaceName={selectedSpace?.name ?? 'Recovery documents'} /> : null}
    </>}
  </div>
}

const LateAcknowledgement = () => {
  const [spaceId, setSpaceId] = useState('late-space-A')
  const [pending, setPending] = useState(false)
  const [shown, setShown] = useState(true)
  const resume = useRef<(() => void) | null>(null)
  return <>
    {['late-space-A', 'late-space-B'].map((id) => <button key={id} onClick={() => setSpaceId(id)}>{id}</button>)}
    <button onClick={() => setShown(true)}>Open editor</button>
    <button disabled={!pending} onClick={() => { resume.current?.(); resume.current = null }}>Release save</button>
    {shown ? <div className="h-[70vh]"><PageEditor mode="create" pending={pending}
      onCancel={() => setShown(false)} onSubmit={async () => {
        setPending(true)
        await new Promise<void>((done) => { resume.current = done })
        setPending(false)
      }} pages={[]} spaceId={spaceId} spaceName={spaceId} /></div> : null}
  </>
}

activateTeamContent({ apiOrigin: location.origin, userId: ID, organizationId: ID, teamId: ID })
document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={queries}>
  <AuthSessionContext.Provider value={session}><ApiClientProvider client={client}>
    <MemoryRouter initialEntries={[`/documents/${SPACE}/${EXISTING}`]}><LocalBackProvider><ToastProvider>
      <main className="h-screen overflow-auto p-6">
        {mode === 'invitation-people' ? <InvitationPeople />
          : mode === 'announcement-confirmation-people' ? <AnnouncementConfirmationPeople />
          : mode === 'late-ack' ? <LateAcknowledgement /> : mode === 'document' ? <Routes>
          <Route path="/documents/:spaceId/:pageId" element={<DocumentWindowPage />} />
        </Routes> : <KnowledgeProvider spaceId={SPACE}><CreationControls /></KnowledgeProvider>}
      </main>
    </ToastProvider></LocalBackProvider></MemoryRouter>
  </ApiClientProvider></AuthSessionContext.Provider>
</QueryClientProvider>)
