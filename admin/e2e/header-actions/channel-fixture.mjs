import { AgentRecordSchema, ChannelRecordSchema, AgentConversationRecordSchema } from '@nessie/schemas'
import { createDashboardFixture, ids } from '../dashboard-designer/fixtures.mjs'
import { channels } from '../read-cache/fixtures.mjs'

/** Existing chat workspace data with explicit membership and conversation kinds. */
export const createChannelHeaderFixture = ({ state = 'joined', browser = true } = {}) => {
  if (!['joined', 'joinable', 'room-agent', 'agent', 'assistant', 'self'].includes(state)) {
    throw new Error('Unknown channel state')
  }
  const assistant = state === 'assistant'
  const subject = state === 'agent' || assistant
  const agentPresent = subject || state === 'room-agent'
  const channel = ChannelRecordSchema.parse({ ...channels[0], id: ids.channel,
    defaultThreadId: ids.thread, dashboardId: null,
    label: assistant ? 'Personal Assistant' : subject ? 'Delivery assistant' : state === 'self' ? 'Reader' : 'Delivery room',
    type: subject || state === 'self' ? 'dm' : 'standard', visibility: subject || state === 'self' ? 'private' : 'public',
    viewerCanManage: false, viewerCanManageAgents: false, viewerIsMember: state !== 'joinable',
    dmUserId: state === 'self' ? ids.user : null,
    ...(assistant ? { systemChannelType: 'personal_assistant' } : {}) })
  const agent = AgentRecordSchema.parse({ id: ids.agent, name: 'Delivery assistant', role: 'Delivery updates', status: 'idle',
    visibility: assistant ? 'private' : 'team', ownerUserId: assistant ? ids.user : null,
    agentKind: assistant ? 'personal_assistant' : 'shared', surfacePolicy: assistant ? 'dm_only' : 'shared',
    browserEnabled: browser, channelIds: [ids.channel], homeChannelId: ids.channel, systemManaged: assistant,
    todosEnabled: false, createdAt: channel.createdAt, updatedAt: channel.updatedAt,
    lastActivityAt: channel.createdAt })
  const fallback = createDashboardFixture({ workspaceChannel: true, personalAssistant: assistant })
  return {
    ...fallback, path: `/channels/${ids.channel}/threads/${ids.thread}`, channel, agent,
    respond: async (route, request = route.request()) => {
      const path = new URL(request.url()).pathname
      const json = data => route.fulfill({ json: { data } })
      if (path === '/api/v1/messaging/channels') return json([channel])
      if (path === `/api/v1/messaging/channels/${ids.channel}`) return json({ access: 'full', channel,
        viewerIsMember: channel.viewerIsMember })
      if (path === `/api/v1/agents/threads/${ids.thread}/conversation`) return json(AgentConversationRecordSchema.parse({
        id: ids.thread, agentId: ids.agent, title: channel.label, titleIsDefault: false, isGeneral: !subject,
        source: null,
        channel: { id: channel.id, label: channel.label, type: channel.type,
          systemChannelType: channel.systemChannelType ?? null, projectName: channel.projectName ?? null },
        startedByUserId: ids.user, lastActivityAt: channel.createdAt, lastMessagePreview: '', unreadCount: 0,
        activeRun: null, lastRunOutcome: null, ticket: null, document: null, createdAt: channel.createdAt,
      }))
      if (path === '/api/v1/agents') return json(agentPresent ? [agent] : [])
      if (path === '/api/v1/messaging/personal-assistant' && assistant) return json({ agent, channel, thread: null })
      return fallback.respond(route)
    },
  }
}
