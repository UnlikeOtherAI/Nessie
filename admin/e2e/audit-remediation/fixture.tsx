import { ApiClientProvider as CoreApiProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, MemoryRouter, Route, RouterProvider, Routes } from 'react-router-dom'
import { AgentCardProse } from '../../src/components/features/channels/AgentCardBlocks'
import { MessageMarkdown } from '../../src/components/features/channels/MessageMarkdown'
import { StreamingMessageRow } from '../../src/components/features/channels/ChannelTransientMessageRows'
import { NewsContent } from '../../src/components/features/announcements/NewsContent'
import { SavedSelect, SavedTextField } from '../../src/components/features/comms/newsletter/SavedFields'
import { PageEditor } from '../../src/components/features/knowledge/PageEditor'
import { useAuthedObjectUrlFromPath } from '../../src/lib/uploads'
import { useUpdateNewsletterCampaign } from '../../src/facades/comms-newsletter/hooks'
import { useProjectBoards } from '../../src/facades/boards/hooks'
import { useProjects } from '../../src/facades/projects/hooks'
import { projectKeys } from '../../src/facades/projects/keys'
import { useSessionMe } from '../../src/facades/auth/hooks'
import { usePatchQueue } from '../../src/hooks/usePatchQueue'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { DocumentWindowPage } from '../../src/pages/DocumentWindowPage'
import { KnowledgeProvider, useKnowledge } from '../../src/components/features/knowledge/KnowledgeProvider'
import { KnowledgeEditorPane } from '../../src/components/features/knowledge/KnowledgeEditorPane'
import { ProjectGeneralSection } from '../../src/pages/project/settings/ProjectGeneralSection'
import { BoardColumnsEditor } from '../../src/pages/project/settings/BoardColumnsEditor'
import { ConnectSourceDialog } from '../../src/pages/project/settings/ConnectSourceDialog'
import { IntegrationConnect } from '../../src/pages/admin/integrations/IntegrationConnect'
import { ProjectToolConnections } from '../../src/pages/settings/connections/ProjectToolConnections'
import { TicketsAccountControls } from '../../src/pages/settings/connections/TicketsAccountControls'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ApiClientProvider } from '../../src/providers/ApiClientProvider'
import { TeamQueryProvider } from '../../src/providers/TeamQueryProvider'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { HistoricalAuthors } from './historical-authors-fixture'
import { AgentCardPeople } from './agent-card-people-fixture'
import { MachineAttribution } from './machine-attribution-fixture'
import { DmPeople } from './dm-people-fixture'
import { SourcePeople } from './source-people-fixture'
import { CallReaders } from './call-readers-fixture'
import { CommsAssigneePeople } from './comms-assignee-people-fixture'
import { CommsMessagePeople } from './comms-message-people-fixture'
import { AnnouncementConfirmationPeople } from './announcement-confirmation-people-fixture'
import { InvitationPeople } from './invitation-people-fixture'
import { campaigns } from '../newsletter/mock-data'
import '../../src/styles.css'

const ID = '10000000-0000-4000-8000-000000000001'
const CREATION_SPACE = '73000000-0000-4000-8000-000000000001'
const FILE = '/api/attachments/10000000-0000-4000-8000-000000000002'
const params = new URLSearchParams(location.search)
const mode = params.get('mode') ?? 'markdown'
const client = createApiClient({ baseUrl: '', token: 'audit-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
const plain = (text: string) => text
const me = {
  user: { id: ID, roleIds: ['owner'], superAdmin: false, preferences: {} },
  context: { organizationId: ID, projectId: ID, teamId: ID },
}
const session = { me, token: 'audit-fixture', sessionState: 'authenticated', applyMeResponse: async () => {} } as never

const Project = () => {
  const projects = useProjects()
  const cache = useQueryClient()
  const project = projects.data?.[0]
  return project ? <>
    <button onClick={() => cache.setQueryData(projectKeys.all, [{ ...project, visibility: 'protected' }])}>
      Simulate protected refresh
    </button>
    <ProjectGeneralSection canModify project={project} />
  </> : <p>Loading project</p>
}

const Board = () => {
  const boards = useProjectBoards(ID)
  const board = boards.data?.[0]
  return board ? <BoardColumnsEditor
    bindableStates={['A', 'B', 'C'].map((name) => ({
      sourceId: ID, sourceName: 'Linear', externalStateId: name, externalStateName: name, category: 'todo',
    }))}
    boardId={ID}
    columns={board.columns}
    onSaveError={() => {}}
    onSaved={() => {}}
    projectId={ID}
  /> : <p>Loading board</p>
}

const Newsletter = () => {
  const [campaign, setCampaign] = useState(campaigns()[0]!)
  const update = useUpdateNewsletterCampaign()
  return <>
    <SavedTextField label="Subject" maxLength={100} value={campaign.subject}
      onSave={async (subject) => setCampaign(await update.mutateAsync({ id: campaign.id, patch: { subject } }))} />
    <SavedSelect label="Follow up" value={campaign.previewText}
      onSave={async (previewText) => setCampaign(await update.mutateAsync({ id: campaign.id, patch: { previewText } }))}
    >
      <option value="">None</option><option value="A">A</option><option value="B">B</option>
    </SavedSelect>
  </>
}

const Markdown = () => <>
  <section aria-label="Agent prose"><AgentCardProse className="p-4" markdown="![agent](https://beacon.example/agent)" /></section>
  <section aria-label="Unknown prose"><MessageMarkdown renderInlineText={plain}>
    {'![unknown](https://beacon.example/unknown)'}
  </MessageMarkdown></section>
  <section aria-label="Human prose"><MessageMarkdown allowRemoteImages renderInlineText={plain}>
    {'![human](https://human.example/shared.png)'}
  </MessageMarkdown></section>
  <section aria-label="Attachment">
    <MessageMarkdown renderInlineText={plain}>{`![attached](${FILE})`}</MessageMarkdown>
  </section>
  <section aria-label="Reviewed inventory"><MessageMarkdown renderInlineText={plain}
    renderImage={({ src }) => src === 'approved' ? <img alt="reviewed" src="/approved-picture.svg" /> : null}>
    {'![reviewed](approved)\n\n![unreviewed](https://beacon.example/unreviewed)'}
  </MessageMarkdown></section>
  <StreamingMessageRow agent={null} displayName="Agent" entry={{ content: '![stream](https://beacon.example/stream)' } as never}
    isDedicatedAgentConversation renderContent={plain} token="audit-fixture" />
</>

const Drafts = () => {
  const [destination, setDestination] = useState('space-A')
  return <>
    {['space-A', 'space-B', 'folder-C'].map((id) => <button key={id} onClick={() => setDestination(id)}>{id}</button>)}
    <div className="h-[70vh]">
      <PageEditor mode="create" onCancel={() => {}} onSubmit={async () => {}} pages={[]}
        parentPageId={destination === 'folder-C' ? 'folder-C' : null}
        spaceId={destination === 'folder-C' ? 'space-A' : destination} spaceName={destination} />
    </div>
  </>
}

const CreationRecovery = () => <KnowledgeProvider spaceId={CREATION_SPACE}><CreationControls /></KnowledgeProvider>
const CreationControls = () => {
  const { editor, openCreate, openPageId } = useKnowledge()
  return <div className="h-full">
    {editor ? <KnowledgeEditorPane spaceName="Recovery documents" /> : <>
      <button onClick={() => openCreate(null)}>New recovery document</button>
      <output aria-label="Saved document">{openPageId ?? ''}</output>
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

const Rollback = () => {
  const [values, setValues] = useState({ mail: false, sms: false, calls: false })
  const queue = usePatchQueue<Partial<typeof values>>(
    (patch) => client.patch('/api/rollback', patch),
    (discarded) => setValues((current) => Object.fromEntries(Object.entries(current)
      .map(([key, value]) => [key, key in discarded ? false : value])) as typeof current),
  )
  return <>{(['mail', 'sms', 'calls'] as const).map((key) => <button aria-pressed={values[key]} key={key}
    onClick={() => { const next = !values[key]; setValues({ ...values, [key]: next }); queue.save({ [key]: next }) }}>
    {key}
  </button>)}</>
}

const Attachment = () => {
  const [token, setToken] = useState('first-person')
  const [shown, setShown] = useState(true)
  return <>
    <button onClick={() => {
      activateTeamContent({ apiOrigin: location.origin, userId: 'second-person', organizationId: ID, teamId: ID })
      setToken('second-person'); setShown(false)
    }}>Switch reader</button>
    <button onClick={() => setShown(true)}>Read again</button>
    {shown ? <AttachmentBytes key={token} token={token} /> : null}
  </>
}
const AttachmentBytes = ({ token }: { token: string }) => {
  const url = useAuthedObjectUrlFromPath(FILE, token)
  return url ? <img alt="private attachment" src={url} /> : <p>Unavailable</p>
}

const EntitledContent = () => {
  const { me: live } = useAuthSession()
  const data = useQuery({ queryKey: projectKeys.all, queryFn: () => client.get<Array<{ name: string }>>('/api/projects') })
  return <><p>{live?.user.roleIds.join(',')}</p>{data.data?.map((row) => <p key={row.name}>{row.name}</p>)}</>
}
const Entitlements = () => {
  const poll = useSessionMe()
  const context = useTeamContentContext()
  return <>
    <button onClick={() => void poll.refetch()}>Refresh permissions</button>
    {context.key ? <TeamQueryProvider key={context.generation}><EntitledContent /></TeamQueryProvider> : null}
  </>
}

const Fixture = () => mode === 'project' ? <Project /> : mode === 'board' ? <Board />
  : mode === 'prime' ? <p>Cache primer</p>
  : mode === 'oauth' ? <ConnectSourceDialog open projectId={ID} onClose={() => {}} onCreated={() => {}} />
  : mode === 'integration' ? <IntegrationConnect accounts={[]} slug="linear" />
  : mode === 'accounts' ? <ProjectToolConnections accounts={[]} loading={false} />
  : mode === 'reconnect' ? <TicketsAccountControls connectionId={ID} onRemoved={() => {}} />
  : mode === 'newsletter' ? <Newsletter /> : mode === 'drafts' ? <Drafts /> : mode === 'rollback' ? <Rollback />
  : mode === 'late-ack' ? <LateAcknowledgement />
  : mode === 'creation-recovery' ? <CreationRecovery />
  : mode === 'historical-authors' ? <HistoricalAuthors />
  : mode === 'agent-card-people' ? <AgentCardPeople />
  : mode === 'machine-attribution' ? <MachineAttribution />
  : mode === 'dm-people' ? <DmPeople />
  : mode === 'source-people' ? <SourcePeople />
  : mode === 'call-readers' ? <CallReaders />
  : mode === 'comms-assignee-people' ? <CommsAssigneePeople />
  : mode === 'comms-message-people' ? <CommsMessagePeople />
  : mode === 'announcement-confirmation-people' ? <AnnouncementConfirmationPeople />
  : mode === 'invitation-people' ? <InvitationPeople />
  : mode === 'attachment' ? <Attachment /> : mode === 'announcement' ? <NewsContent /> : mode === 'document' ? <Routes>
    <Route path="/documents/:spaceId/:pageId" element={<DocumentWindowPage />} />
  </Routes> : <Markdown />

activateTeamContent({ apiOrigin: location.origin, userId: ID, organizationId: ID, teamId: ID })
document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
const root = document.getElementById('root')!
const FixtureFrame = () => <LocalBackProvider><ToastProvider>
  <main className="h-screen overflow-auto p-6"><Fixture /></main>
</ToastProvider></LocalBackProvider>
createRoot(root).render(<QueryClientProvider client={queries}>
  {mode === 'entitlements' ? <AuthSessionProvider><ApiClientProvider><Entitlements /></ApiClientProvider></AuthSessionProvider>
    : <AuthSessionContext.Provider value={session}><CoreApiProvider client={client}>
      {['historical-authors', 'agent-card-people', 'dm-people', 'call-readers'].includes(mode) ? <RouterProvider router={createMemoryRouter([
        { path: '*', element: <FixtureFrame /> },
      ])} /> : <MemoryRouter initialEntries={[`/documents/${ID}/${ID}`]}><FixtureFrame /></MemoryRouter>}
    </CoreApiProvider></AuthSessionContext.Provider>}
</QueryClientProvider>)
