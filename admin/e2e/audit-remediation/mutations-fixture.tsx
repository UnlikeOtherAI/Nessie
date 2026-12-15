import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { parseOrganizationId, parseProjectId, parseTeamId, parseUserId, type MeResponse } from '@nessie/schemas'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { AgentCardProse } from '../../src/components/features/channels/AgentCardBlocks'
import { ChannelMessageBody } from '../../src/components/features/channels/ChannelMessageBody'
import { MessageMarkdown } from '../../src/components/shared/MessageMarkdown'
import { StreamingMessageRow } from '../../src/components/features/channels/ChannelTransientMessageRows'
import { NewsContent } from '../../src/components/features/announcements/NewsContent'
import { SavedSelect, SavedTextField } from '../../src/components/features/comms/newsletter/SavedFields'
import { useNews } from '../../src/facades/announcements/hooks'
import { useUpdateNewsletterCampaign } from '../../src/facades/comms-newsletter/hooks'
import { useProjectBoards } from '../../src/facades/boards/hooks'
import { useProjects } from '../../src/facades/projects/hooks'
import { projectKeys } from '../../src/facades/projects/keys'
import { usePatchQueue } from '../../src/hooks/usePatchQueue'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { ProjectGeneralSection } from '../../src/pages/project/settings/ProjectGeneralSection'
import { BoardColumnsEditor } from '../../src/pages/project/settings/BoardColumnsEditor'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { campaigns } from '../newsletter/mock-data'
import '../../src/styles.css'

const ID = '10000000-0000-4000-8000-000000000001'
const FILE = '/api/attachments/10000000-0000-4000-8000-000000000002'
const mode = new URLSearchParams(location.search).get('mode')
const client = createApiClient({ baseUrl: '', token: 'audit-fixture' })
const queries = new QueryClient({ defaultOptions: {
  queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
} })
const plain = (text: string) => text
const me: MeResponse = {
  user: { id: parseUserId(ID), email: 'reader@example.test', displayName: 'Fixture reader',
    roleIds: ['owner'], superAdmin: false, safeguardingReviewer: false, preferences: {} },
  context: { organizationId: parseOrganizationId(ID), projectId: parseProjectId(ID),
    teamId: parseTeamId(ID), teamInterface: 'work', supervised: false, bootstrapMode: false },
  session: { sessionId: ID, issuedAt: '2026-10-15T12:00:00.000Z', expiresAt: '2050-01-01T00:00:00.000Z' },
  auth: { providerId: 'local', providerType: 'local-bootstrap', autoRedirectToSso: false },
  memberships: [],
}
const session = { me, token: 'audit-fixture', sessionState: 'authenticated' } as never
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
    showMapping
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

const channelMessage: ThreadMessageRecord = {
  id: '10000000-0000-4000-8000-000000000010', threadId: ID, role: 'user', userId: ID,
  author: { id: ID, displayName: 'Fixture human' }, agentId: null, metadata: {}, attachmentCount: 0,
  content: '', createdAt: '2026-10-15T12:00:00.000Z', reactions: [],
}
const channelCases: Array<{ label: string; image: string; patch: Partial<ThreadMessageRecord> }> = [
  { label: 'confirmed human', image: 'https://human.example/channel-confirmed.png', patch: {} },
  { label: 'missing author', image: 'https://beacon.example/channel-missing', patch: { author: null } },
  { label: 'mismatched author', image: 'https://beacon.example/channel-mismatch',
    patch: { author: { id: '10000000-0000-4000-8000-000000000003', displayName: 'Other fixture human' } } },
  // A conflicting human author projection must not override the assistant role.
  { label: 'assistant', image: 'https://beacon.example/channel-assistant', patch: { role: 'assistant' } },
  { label: 'agent', image: 'https://beacon.example/channel-agent', patch: { agentId: ID } },
]
const ignoreAction = () => {}
const ChannelImages = () => <>{channelCases.map(({ label, image, patch }, index) => (
  <section aria-label={`Channel ${label}`} key={label}>
    <ChannelMessageBody canDelete={false} canEdit={false} editingContent="" isEditingMessage={false}
      isExternalAgentConversation={false} meUserId={ID} readOnly renderContent={plain}
      message={{ ...channelMessage, ...patch, id: `10000000-0000-4000-8000-${String(20 + index).padStart(12, '0')}`,
        content: `![channel-${label.replaceAll(' ', '-')} within channel](${image})` }}
      onAddReaction={ignoreAction} onCancelEdit={ignoreAction} onChangeEditingContent={ignoreAction}
      onConfirmDelete={ignoreAction} onStartEdit={ignoreAction} onSubmitEdit={ignoreAction}
      resolveReactorName={() => 'Fixture human'} token="audit-fixture" updatePending={false} />
  </section>
))}</>

const Markdown = () => <>
  <ChannelImages />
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

const Announcement = () => {
  const news = useNews()
  return <NewsContent news={news} />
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

activateTeamContent({ apiOrigin: location.origin, userId: ID, organizationId: ID, teamId: ID })
document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(<QueryClientProvider client={queries}>
  <AuthSessionContext.Provider value={session}><ApiClientProvider client={client}>
    <MemoryRouter><LocalBackProvider><ToastProvider>
      <main className={mode === 'markdown' ? 'min-h-screen p-6' : 'h-screen overflow-auto p-6'}>
      {mode === 'project' ? <Project /> : mode === 'board' ? <Board />
        : mode === 'newsletter' ? <Newsletter /> : mode === 'rollback' ? <Rollback />
        : mode === 'announcement' ? <Announcement /> : <Markdown />}
    </main></ToastProvider></LocalBackProvider></MemoryRouter>
  </ApiClientProvider></AuthSessionContext.Provider>
</QueryClientProvider>)
