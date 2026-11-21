import { createApiClient, ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { KnowledgePane } from '../../src/components/features/knowledge/KnowledgePane'
import { AccessReadoutDialog } from '../../src/components/features/knowledge/finder/AccessReadoutDialog'
import { ShareDialog } from '../../src/components/features/knowledge/finder/ShareDialog'
import { DocumentPublicLinkSettings } from '../../src/components/features/knowledge/DocumentPublicLinkSettings'
import { PageBody } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { PERSON, TEAM, SPACE, PAGE, TITLE, SHARER } from './fixtures'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
const token = 'shared-document-fixture'
const client = createApiClient({ baseUrl: '', token })
const session = {
  me: { auth: { providerType: 'local-bootstrap' },
    user: { id: PERSON, displayName: SHARER }, context: { teamId: TEAM } },
  token,
} as never
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const documentPane = <KnowledgePane shareDocument={{ id: PAGE, spaceId: SPACE, title: TITLE }} title={TITLE}>
  <PageBody><p>Doors open at 09:00. Registration is in the main hall.</p></PageBody>
</KnowledgePane>

const SharingFromFinder = ({ personal }: { personal: boolean }) => {
  const [open, setOpen] = useState(false)
  return <PageBody>
    <button className="admin-button admin-button-secondary" onClick={() => setOpen(true)} type="button">Sharing…</button>
    {open && (personal
      ? <ShareDialog onClose={() => setOpen(false)} open pageId={PAGE} spaceId={SPACE} subjectKind="document" title={TITLE} />
      : <AccessReadoutDialog access={{ mode: 'space', spaceId: SPACE, spaceName: 'Workshop', visibility: 'team',
        memberUserCount: 0, memberAgentCount: 0, writeRestricted: false, canManageAccess: true }}
        onClose={() => setOpen(false)} open pageId={PAGE} />)}
  </PageBody>
}

document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queries}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <MemoryRouter initialEntries={[params.get('path') ?? `/knowledge-base/spaces/${SPACE}`]}>
          <LocalBackProvider>
            <main className="h-dvh bg-[color:var(--main)] text-[color:var(--tx)]">
              <Routes>
                <Route path="/knowledge-base/spaces/:space" element={documentPane} />
                <Route path="/fixture/personal" element={<SharingFromFinder personal />} />
                <Route path="/fixture/team" element={<SharingFromFinder personal={false} />} />
                <Route path="/admin/security" element={<>
                  <ScreenHeader title="Document sharing" />
                  <PageBody><DocumentPublicLinkSettings teamId={TEAM} /></PageBody>
                </>} />
              </Routes>
            </main>
          </LocalBackProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
