import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { ContactNotices } from '../../src/components/features/comms/contacts/ContactNotices'
import { ContactHistory } from '../../src/components/features/comms/contacts/ContactSections'
import { InboxCard } from '../../src/components/features/comms/dashboard/InboxCard'
import { AccessReadoutDialog } from '../../src/components/features/knowledge/finder/AccessReadoutDialog'
import { useContact } from '../../src/facades/comms-contacts/hooks'
import { useCommsOverviewQueue } from '../../src/facades/comms/overview'
import { useProjects } from '../../src/facades/projects/hooks'
import { initializeLocalization, LANGUAGE_STORAGE_KEY } from '../../src/i18n/i18n'
import { ProjectPeopleSection } from '../../src/pages/project/settings/ProjectPeopleSection'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import '../../src/styles.css'

const TEAM = '88888888-8888-4888-8888-888888888888'
const CONTACT = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

/** Real facade reads and shared surfaces, with only HTTP replaced by the runner. */
const Surfaces = () => {
  const [readoutOpen, setReadoutOpen] = useState(false)
  const projects = useProjects()
  const contact = useContact(CONTACT)
  const queue = useCommsOverviewQueue('assigned', 1, TEAM)
  const project = projects.data?.[0]
  const detail = contact.data?.status === 'ready' ? contact.data.contact : null
  return (
    <main className="grid gap-6 p-4" style={{ maxWidth: 920 }}>
      {project ? <div data-testid="people"><ProjectPeopleSection canModify project={project} /></div> : null}
      {project ? <>
        <button onClick={() => setReadoutOpen(true)} type="button">Who can see this</button>
        <AccessReadoutDialog access={{ mode: 'project', projectId: project.id, projectName: project.name, memberCount: 2 }}
          onClose={() => setReadoutOpen(false)} open={readoutOpen} />
      </> : null}
      {detail ? (
        <div className="grid gap-4" data-testid="contact-history">
          <ContactNotices contact={detail} onReview={() => undefined} />
          <ContactHistory contact={detail} />
        </div>
      ) : null}
      <InboxCard now={Date.now()} onPage={() => undefined} onTab={() => undefined}
        queue={queue} tab="assigned" teamId={TEAM} />
    </main>
  )
}

const AdmittedSurfaces = () => {
  const { sessionState } = useAuthSession()
  return sessionState === 'authenticated' ? <Surfaces /> : null
}

localStorage.setItem(LANGUAGE_STORAGE_KEY, 'en-GB')
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionProvider>
      <ApiClientProvider>
        <AgentIdentityProvider>
          <MemoryRouter><AdmittedSurfaces /></MemoryRouter>
        </AgentIdentityProvider>
      </ApiClientProvider>
    </AuthSessionProvider>
  </QueryClientProvider>,
)
