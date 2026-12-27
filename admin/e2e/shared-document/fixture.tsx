import { createApiClient, ApiClientProvider } from '@nessie/client-core'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { KnowledgePane } from '../../src/components/features/knowledge/KnowledgePane'
import { AccessReadoutDialog } from '../../src/components/features/knowledge/finder/AccessReadoutDialog'
import { ShareDialog } from '../../src/components/features/knowledge/finder/ShareDialog'
import { FinderRow } from '../../src/components/features/knowledge/finder/FinderRow'
import { GetInfoDialog } from '../../src/components/features/knowledge/finder/GetInfoDialog'
import { DocumentPublicLinkSettings } from '../../src/components/features/knowledge/DocumentPublicLinkSettings'
import { PageBody } from '../../src/components/shared/PageBody'
import { ScreenHeader } from '../../src/components/shared/ScreenHeader'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { knowledgeKeys } from '../../src/facades/knowledge/keys'
import type { ShareableDocument } from '../../src/components/features/knowledge/useDocumentLinkShare'
import { ORGANIZATION, PERSON, TEAM, SPACE, PAGE, TITLE, SHARER, TEAM_NAME, teamAccess } from './fixtures'
import '../../src/styles.css'

const params = new URLSearchParams(location.search)
const token = 'shared-document-fixture'
const client = createApiClient({ baseUrl: '', token })
const session = {
  me: { auth: { providerType: params.get('provider') === 'uoa' ? 'uoa' : 'local-bootstrap' },
    user: { id: PERSON, displayName: SHARER }, context: { teamId: TEAM } },
  token,
  sessionState: 'authenticated',
  startupSettled: true,
} as never
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const useFixturePage = () => useQuery({
  queryKey: knowledgeKeys.page(PAGE),
  queryFn: () => client.get<ShareableDocument>(`/api/v1/knowledge/pages/${PAGE}`),
})
const DocumentPane = () => {
  const { data } = useFixturePage()
  return <KnowledgePane shareDocument={data} title={TITLE}>
    <PageBody><p>Doors open at 09:00. Registration is in the main hall.</p></PageBody>
  </KnowledgePane>
}

const SharingFromFinder = ({ personal }: { personal: boolean }) => {
  const [open, setOpen] = useState(false)
  const [infoOpen, setInfoOpen] = useState(false)
  const { data } = useFixturePage()
  return <PageBody>
    <div role="listbox" aria-label="Documents">
      <FinderRow id={PAGE} columnActive sharedByLink={data?.sharedByLink} title={TITLE} kind="document" variant="item" />
    </div>
    <button className="admin-button admin-button-secondary" onClick={() => setOpen(true)} type="button">Sharing…</button>
    <button className="admin-button admin-button-secondary" onClick={() => setInfoOpen(true)} type="button">Get Info</button>
    {infoOpen ? <GetInfoDialog onClose={() => setInfoOpen(false)} open
      target={{ kind: 'page', pageId: PAGE, title: TITLE, sharedByLink: data?.sharedByLink }} /> : null}
    {open && (personal
      ? <ShareDialog onClose={() => setOpen(false)} open pageId={PAGE} spaceId={SPACE} subjectKind="document" title={TITLE} />
      : <AccessReadoutDialog access={teamAccess} onClose={() => setOpen(false)} open pageId={PAGE}
        subjectKind="document" title={TITLE} />)}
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
                <Route path="/knowledge-base/spaces/:space" element={<DocumentPane />} />
                <Route path="/fixture/personal" element={<SharingFromFinder personal />} />
                <Route path="/fixture/team" element={<SharingFromFinder personal={false} />} />
                <Route path="/admin/security" element={<>
                  <ScreenHeader title="Document sharing" />
                  <PageBody><DocumentPublicLinkSettings organizationName={ORGANIZATION}
                    team={{ id: TEAM, name: TEAM_NAME }} /></PageBody>
                </>} />
              </Routes>
            </main>
          </LocalBackProvider>
        </MemoryRouter>
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
