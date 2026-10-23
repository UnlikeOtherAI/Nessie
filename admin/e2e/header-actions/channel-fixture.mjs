import { AgentRecordSchema } from '@nessie/schemas'
import { createDashboardFixture, ids } from '../dashboard-designer/fixtures.mjs'
import { channels } from '../read-cache/fixtures.mjs'

/** Existing chat workspace data with explicit membership and conversation kinds. */
export const createChannelHeaderFixture = ({ state = 'joined' } = {}) => {
  if (!['joined', 'joinable', 'agent', 'assistant', 'self'].includes(state)) throw new Error('Unknown channel state')
  const assistant = state === 'assistant'
  const subject = state === 'agent' || assistant
  const channel = { ...channels[0], id: ids.channel, defaultThreadId: ids.thread, dashboardId: null,
    label: assistant ? 'Personal Assistant' : subject ? 'Delivery assistant' : state === 'self' ? 'Reader' : 'Delivery room',
    type: subject || state === 'self' ? 'dm' : 'standard', visibility: subject || state === 'self' ? 'private' : 'public',
    viewerCanManage: false, viewerCanManageAgents: false, viewerIsMember: state !== 'joinable',
    dmUserId: state === 'self' ? ids.user : null,
    systemChannelType: assistant ? 'personal_assistant' : null }
  const agent = AgentRecordSchema.parse({ id: ids.agent, name: 'Delivery assistant', role: 'Delivery updates', status: 'idle',
    visibility: assistant ? 'private' : 'team', ownerUserId: assistant ? ids.user : null,
    agentKind: assistant ? 'personal_assistant' : 'shared', surfacePolicy: assistant ? 'dm_only' : 'shared',
    browserEnabled: true, channelIds: [ids.channel], homeChannelId: ids.channel, systemManaged: assistant,
    todosEnabled: false, createdAt: channel.createdAt, updatedAt: channel.updatedAt,
    lastActivityAt: channel.createdAt })
  const fallback = createDashboardFixture({ workspaceChannel: true, personalAssistant: assistant })
  return {
    ...fallback, path: `/channels/${ids.channel}/threads/${ids.thread}`, channel, agent,
    respond: async (route, request = route.request()) => {
      const path = new URL(request.url()).pathname
      const json = data => route.fulfill({ json: { data } })
      if (path === '/api/channels') return json([channel])
      if (path === `/api/channels/${ids.channel}`) return json({ access: 'full', channel,
        viewerIsMember: channel.viewerIsMember })
      if (path === '/api/agents') return json(subject ? [agent] : [])
      if (path === '/api/personal-assistant' && assistant) return json({ agent, channel, thread: null })
      return fallback.respond(route)
    },
  }
}
