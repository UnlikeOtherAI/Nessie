import { useUsers } from '../../src/facades/users/hooks'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ChannelDecisionPolicySchema, ChannelRecordSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { RouterProvider, createMemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import { ConversationDetails } from '../../src/components/features/channels/details/ConversationDetails'
import { useChannels } from '../../src/facades/channels/hooks'
import { channelKeys } from '../../src/facades/channels/keys'
import { initializeLocalization } from '../../src/i18n/i18n'
import { detailsPath } from '../../src/components/features/channels/details/details-sections'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import type { AgentRecord, ChannelRecord } from '../../src/lib/api-client'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import '../../src/styles.css'

/**
 * A room's Details › How agents respond, driven through the real panel: the
 * header's Details doorway, the section strip, the policy editor and its Save.
 * Only the API is substituted — writes land in `stored` and are listed in
 * `writes` — so the flow is the product's own.
 *
 * The router is a memory router whose location is mirrored into this page's
 * own `?at=`: a reload starts the router where it was, which is how the run
 * proves a section is part of the address rather than component state. Every
 * router navigation's kind is recorded, so it can prove a section switch
 * replaces rather than pushes.
 */

const uuid = (digit: number) => `${digit.toString().repeat(8)}-1111-4111-8111-111111111111`
const AGENT_ID = uuid(7)
const CHANNEL_ID = uuid(1)
let stored = ChannelRecordSchema.parse({
  id: CHANNEL_ID, label: 'product-decisions', topic: 'Weekly product decisions', description: 'Keep useful context.',
  type: 'standard', scope: 'project', visibility: 'public', organizationId: uuid(2), projectId: uuid(3),
  projectName: 'Product', teamId: uuid(4), teamName: 'Design', defaultThreadId: uuid(5),
  viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true, muted: false,
  viewerCanConfigureAnnouncements: true, viewerCanPost: true,
  adminOnlyPosting: false, mandatoryAnnouncements: false,
  decisionPolicy: null, createdAt: '2026-09-21T10:00:00.000Z', updatedAt: '2026-09-21T10:00:00.000Z',
})
let failNextSave = new URLSearchParams(window.location.search).get('failFirstSave') === '1'
let holdNextSave = false
let releaseSave: (() => void) | null = null
const writes: unknown[] = []
const actions: string[] = []

const people = new URLSearchParams(window.location.search).get('people')
let failDirectory = people === 'directory'
let failProject = people === 'project'
const client = {
  get: async (path: string) => {
    if (path === '/api/v1/identity/users') {
      if (failDirectory) {
        failDirectory = false
        throw new Error('Directory offline')
      }
      return people ? [
        { id: uuid(6), displayName: 'Channel reader', channelIds: [CHANNEL_ID] },
        { id: uuid(8), displayName: 'Sales guest', channelIds: [], guest: true },
        { id: uuid(9), displayName: 'Taylor', channelIds: [] },
        { id: uuid(0), displayName: 'Retired', channelIds: [], deactivatedAt: '2026-09-21T10:00:00.000Z' },
      ] : []
    }
    if (path === `/api/v1/tasks/projects/${stored.projectId}/members`) {
      if (failProject) {
        failProject = false
        throw new Error('Project roster offline')
      }
      return [{ userId: uuid(8) }]
    }
    return path === `/api/v1/messaging/channels/${CHANNEL_ID}`
      ? { access: 'full', viewerIsMember: true, channel: stored }
      : null
  },
  patch: async (path: string, body: Record<string, unknown>) => {
    if (failNextSave) {
      failNextSave = false
      throw new Error('Unable to save channel. Try again.')
    }
    const reason = body.mandatoryAnnouncements === true && stored.visibility !== 'public'
      ? 'public_required'
      : body.visibility === 'protected' && stored.mandatoryAnnouncements ? 'mandatory_enabled' : null
    if (reason) throw new ApiClientError('Fixture policy conflict', 'CHANNEL_ANNOUNCEMENT_POLICY', 409, { reason })
    if (body.decisionPolicy) ChannelDecisionPolicySchema.parse(body.decisionPolicy)
    writes.push(body)
    stored = ChannelRecordSchema.parse({
      ...stored, ...body, updatedAt: new Date(Date.parse(stored.updatedAt) + 1).toISOString(),
    })
    // Notification saves return only the viewer's choice. No event or follow-up read is guaranteed.
    if (path.endsWith('/notifications')) return { muted: stored.muted }
    queryClient.setQueryData(channelKeys.all, [stored])
    const result = stored
    if (holdNextSave) {
      holdNextSave = false
      await new Promise<void>((resolve) => { releaseSave = resolve })
    }
    return result
  },
} as unknown as ApiClient

const agents = [{
  id: AGENT_ID, name: 'Decision keeper', role: 'Keeps the decision log', status: 'idle',
  visibility: 'team', channelIds: [stored.id],
}] as unknown as AgentRecord[]
// Keep the seeded directory and its observer in one team. Restoring a browser
// account after mount can discard the query under the open Details panel.
const context = { organizationId: stored.organizationId, teamId: stored.teamId }
const user = { id: uuid(6), displayName: 'Channel reader', roleIds: ['member'] }
activateTeamContent({ apiOrigin: location.origin, userId: user.id, ...context })
const session = {
  token: null, me: { context, user, auth: { providerType: 'local-bootstrap' } },
} as unknown as AuthSessionContextValue
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
queryClient.setQueryData(channelKeys.all, [stored])

const Conversation = () => {
  const usersQuery = useUsers()
  const navigate = useNavigate()
  const location = useLocation()
  const channel = useChannels({ enabled: false }).data?.[0]
  useEffect(() => {
    Object.assign(window, {
      __channelDecisionsFixture: {
        actions,
        agentId: AGENT_ID,
        failNextSave: () => { failNextSave = true },
        holdNextSave: () => { holdNextSave = true },
        saving: () => releaseSave !== null,
        releaseSave: () => { releaseSave?.(); releaseSave = null },
        refresh: (update: Partial<ChannelRecord>) => {
          stored = ChannelRecordSchema.parse({
            ...stored, ...update, updatedAt: new Date(Date.parse(stored.updatedAt) + 1).toISOString(),
          })
          queryClient.setQueryData(channelKeys.all, [stored])
        },
        saved: () => stored,
        writes,
      },
    })
  }, [])
  if (!channel) throw new Error('The simulated channel left the directory')
  return (
    <main className="min-h-screen bg-[var(--bg)] p-4 text-[color:var(--tx)]">
      <h1 className="mb-4 text-lg font-semibold">#{channel.label}</h1>
      {/* The conversation header's gear: Details, carrying the room's own `?tab=`. */}
      <button
        className="admin-button admin-button-secondary"
        onClick={() => void navigate(detailsPath(channel.id, 'general', location.search))}
        type="button"
      >
        Details
      </button>
      <ConversationDetails
        agentTools={[]}
        agents={agents}
        usersQuery={usersQuery}
        boundAgents={agents}
        channel={channel}
        channelUsers={usersQuery.data?.filter((person) => person.channelIds.includes(channel.id)) ?? []}
        currentUserId={user.id}
        onClose={() => void navigate(`/channels/${channel.id}`)}
        onOpenTool={() => {}}
        personalAssistantPresences={[]}
        threadId={null}
      />
    </main>
  )
}

const peopleRoute = people === 'project' ? '/info/members/add' : '/info/members'
const initial = new URLSearchParams(window.location.search).get('at')
  ?? `/channels/${CHANNEL_ID}${people ? peopleRoute : '?tab=messages'}`
const router = createMemoryRouter(
  [{
    element: <LocalBackProvider><PhoneNavigationProvider><Conversation /></PhoneNavigationProvider></LocalBackProvider>,
    path: '/channels/:channelId/*',
  }],
  { initialEntries: [initial] },
)
router.subscribe((state) => {
  actions.push(state.historyAction)
  const at = `${state.location.pathname}${state.location.search}`
  window.history.replaceState(null, '', `?at=${encodeURIComponent(at)}`)
})

// The panel's words come from the catalogue, as in the app: without it every
// label is its key and nothing in the panel can be found by name.
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <AuthSessionContext.Provider value={session}>
      <ApiClientProvider client={client}>
        <RouterProvider router={router} />
      </ApiClientProvider>
    </AuthSessionContext.Provider>
  </QueryClientProvider>,
)
