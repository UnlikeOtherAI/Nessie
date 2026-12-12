import {
  CommsEndpointAgentInputSchema, CommsAccountActivitySchema, CommsActivityHistorySchema, PaginationParamsSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { z } from 'zod'

import { listCommsActivityHistory } from '../../services/comms/activity-history.js'
import { loadCommsAccountActivity } from '../../services/comms/account-activity.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { endpointId } from './clients-channels.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import type { CommsEndpointAgentAccess } from '../../services/comms/endpoint-agent-access.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { withClientsPerson } from './clients-person.js'

/*
 * Which agents answer a Clients channel, in which role, with which
 * instructions, and which channels one agent is on — the channel page's
 * Agents section and the agent's Access tab, as tools. Each calls the same
 * service as those screens (`createCommsEndpointAgentAccess`), so only the
 * channel's manager may change or read a channel's agents, and an agent's
 * channels are read inside the selected team by anyone who may see it.
 */

const agentId = z.string().uuid().describe('A team agent id.')

// A change saves its grantor's authority, so it runs with the person's authority prepared (`withClientsPerson`).
const withAgents = async <T>(context: McpToolContext, required: 'clients_read' | 'clients_write',
  work: (access: CommsEndpointAgentAccess, actor: AuthorizedActionContext) => Promise<T>) => {
  requireScope(context.scopes, required)
  const access = context.clients?.endpointAgents
  if (!access) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    try {
      return required === 'clients_write'
        ? await withClientsPerson(context, actor => work(access, actor))
        : await work(access, context.actorContext)
    } catch (error) {
      // A grantor whose UOA authority is gone is told the channel does not exist, as the route says.
      if (error instanceof Error && error.message === 'UOA_AUTHORIZATION_DENIED') {
        return { code: 'NOT_FOUND', error: 'Channel or agent not found' }
      }
      throw error
    }
  })
}

const ChannelAgentsReadModeSchema = z.enum(['assigned', 'candidates'])
const ChannelAgentActionSchema = z.enum(['set', 'remove'])

export const clientsChannelAgentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_channel_agents_get', title: 'Read channel agents, candidates or an agent’s channels', effect: 'read',
    description: 'Pass `endpointId` to read the agents on a Clients channel you manage (`mode`: assigned, default) or eligible team agents (`mode`: candidates). '
      + 'Or pass `agentId` to read the Clients channels that agent is on in this team.',
    inputSchema: {
      endpointId: endpointId.optional(),
      agentId: agentId.optional(),
      mode: ChannelAgentsReadModeSchema.optional(),
    },
    run: (context, input) => withAgents<unknown>(context, 'clients_read', (access) => {
      if (Boolean(input.endpointId) === Boolean(input.agentId)) {
        return Promise.resolve({ code: 'INVALID_INPUT', error: 'Pass either endpointId or agentId.' })
      }
      if (input.agentId) {
        return access.agentChannels(context.actorContext, agentId.parse(input.agentId))
      }
      const mode = ChannelAgentsReadModeSchema.parse(input.mode ?? 'assigned')
      const channel = endpointId.parse(input.endpointId)
      return mode === 'candidates'
        ? access.candidates(context.actorContext, channel)
        : access.list(context.actorContext, channel)
    }),
  },
  {
    name: 'nessie_clients_channel_activity_get', title: 'Read channel agent activity', effect: 'read',
    description: 'List agent activity threads on a Clients channel you can see, or pass `threadId` to read one exact thread and its activity room.',
    inputSchema: {
      endpointId,
      threadId: z.string().uuid().optional().describe('Pass a threadId from the list to read that thread.'),
      ...PaginationParamsSchema.shape,
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { endpointId: id, threadId, ...query } = input
      return clientsCall(async () => {
        if (threadId !== undefined) {
          const result = await loadCommsAccountActivity(context.prisma, context.actorContext,
            endpointId.parse(id), z.string().uuid().parse(threadId))
          if (!result) throw new CommsChannelError(404, 'NOT_FOUND', 'Account activity not found')
          return CommsAccountActivitySchema.parse(result)
        }
        const result = await listCommsActivityHistory(context.prisma, context.actorContext, endpointId.parse(id),
          PaginationParamsSchema.parse(query))
        if (!result) throw new CommsChannelError(404, 'NOT_FOUND', 'Account activity not found')
        return { ...CommsActivityHistorySchema.parse(result.data), meta: result.meta }
      })
    },
  },
  {
    name: 'nessie_clients_channel_agent_set', title: 'Add, update or remove a channel’s agent', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    description: 'Add/update (`action`: set, default) or remove (`action`: remove, delete runner) an agent on a Clients channel you manage. '
      + 'Roles: read, on_request, draft, auto (one agent per channel may draft or reply). Omit instructions to keep them; empty string removes them. '
      + 'On a shared email channel, set questionChannelId to a project channel the agent belongs to, or null to clear it.',
    inputSchema: {
      action: ChannelAgentActionSchema.default('set'),
      endpointId,
      agentId,
      mode: CommsEndpointAgentInputSchema.shape.mode.optional(),
      instructions: CommsEndpointAgentInputSchema.shape.instructions
        .describe('What the team tells this agent about this channel, up to 4,000 characters.'),
      questionChannelId: CommsEndpointAgentInputSchema.shape.questionChannelId
        .describe('A project channel the agent belongs to. Pass null to clear it.'),
    },
    run: (context, input) => withAgents<unknown>(context, 'clients_write', (access, actor) => {
      const action = ChannelAgentActionSchema.parse(input.action ?? 'set')
      const channel = endpointId.parse(input.endpointId)
      const agent = agentId.parse(input.agentId)
      if (action === 'remove') return access.remove(actor, channel, agent)
      const { action: _action, endpointId: _c, agentId: _a, ...settings } = input
      return access.set(actor, channel, agent, CommsEndpointAgentInputSchema.parse(settings))
    }),
  },
]
