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

export const clientsChannelAgentTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_channel_agents_list', title: 'List a channel\'s agents', effect: 'read',
    description: 'Read the agents on a Clients channel you manage: each one\'s role, its instructions for this '
      + 'channel and whether the role is still authorized.',
    inputSchema: { endpointId },
    run: (context, input) => withAgents(context, 'clients_read', (access) =>
      access.list(context.actorContext, endpointId.parse(input.endpointId))),
  },
  {
    name: 'nessie_clients_channel_agent_candidates_list', title: 'List candidates for channel agents', effect: 'read',
    description: 'List team agents eligible for a role on a Clients channel you manage.',
    inputSchema: { endpointId },
    run: (context, input) => withAgents(context, 'clients_read', (access) =>
      access.candidates(context.actorContext, endpointId.parse(input.endpointId))),
  },
  {
    name: 'nessie_clients_channel_activity_list', title: 'List channel agent activity', effect: 'read',
    description: 'List agent activity threads on a Clients channel you can see. Use nessie_clients_channel_activity_get to open one.',
    inputSchema: { endpointId, ...PaginationParamsSchema.shape },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { endpointId: id, ...query } = input
      return clientsCall(async () => {
        const result = await listCommsActivityHistory(context.prisma, context.actorContext, endpointId.parse(id),
          PaginationParamsSchema.parse(query))
        if (!result) throw new CommsChannelError(404, 'NOT_FOUND', 'Account activity not found')
        return { ...CommsActivityHistorySchema.parse(result.data), meta: result.meta }
      })
    },
  },
  {
    name: 'nessie_clients_channel_activity_get', title: 'Read channel agent activity', effect: 'read',
    description: 'Read the activity room and exact thread from nessie_clients_channel_activity_list on a channel you can see.',
    inputSchema: { endpointId, threadId: z.string().uuid() },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      return clientsCall(async () => {
        const result = await loadCommsAccountActivity(context.prisma, context.actorContext,
          endpointId.parse(input.endpointId), z.string().uuid().parse(input.threadId))
        if (!result) throw new CommsChannelError(404, 'NOT_FOUND', 'Account activity not found')
        return CommsAccountActivitySchema.parse(result)
      })
    },
  },
  {
    name: 'nessie_clients_channel_agent_set', title: 'Set a channel\'s agent', effect: 'write',
    description: 'Add an agent to a Clients channel you manage, or change its role or its instructions there. '
      + 'Roles: read reads the channel and never answers, on_request helps when asked, draft drafts each reply for a person to approve, auto replies on '
      + 'its own; one agent per channel may draft or reply. Omit instructions to keep them; an empty string '
      + 'removes them. On a shared email channel, set questionChannelId to a project channel the agent belongs to, '
      + 'or null to clear it.',
    inputSchema: {
      endpointId,
      agentId,
      ...CommsEndpointAgentInputSchema.shape,
      instructions: CommsEndpointAgentInputSchema.shape.instructions
        .describe('What the team tells this agent about this channel, up to 4,000 characters.'),
      questionChannelId: CommsEndpointAgentInputSchema.shape.questionChannelId
        .describe('A project channel the agent belongs to. Pass null to clear it.'),
    },
    run: (context, input) => withAgents(context, 'clients_write', (access, actor) => {
      const { endpointId: channel, agentId: agent, ...settings } = input
      return access.set(actor, endpointId.parse(channel), agentId.parse(agent),
        CommsEndpointAgentInputSchema.parse(settings))
    }),
  },
  {
    name: 'nessie_clients_channel_agent_remove', title: 'Remove a channel\'s agent', effect: 'delete',
    description: 'Take an agent off a Clients channel you manage. Its role and instructions there are removed.',
    inputSchema: { endpointId, agentId },
    run: (context, input) => withAgents(context, 'clients_write', (access, actor) =>
      access.remove(actor, endpointId.parse(input.endpointId), agentId.parse(input.agentId))),
  },
  {
    name: 'nessie_agent_clients_channels_list', title: 'List an agent\'s Clients channels', effect: 'read',
    description: 'Read the Clients channels an agent is on in this team: each channel, its kind, the agent\'s '
      + 'role, whether it has instructions there, and for a website chat the folders it answers from and its '
      + 'automatic replies today and the number at which its managers are told.',
    inputSchema: { agentId },
    run: (context, input) => withAgents(context, 'clients_read', (access) =>
      access.agentChannels(context.actorContext, agentId.parse(input.agentId))),
  },
]
