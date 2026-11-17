import { CommsAgentModeSchema, CommsAgentInstructionsSchema } from '@nessie/schemas'
import { z } from 'zod'

import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import type { CommsEndpointAgentAccess } from '../../services/comms/endpoint-agent-access.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

/*
 * Which agents answer a Clients channel, in which role, with which
 * instructions, and which channels one agent is on — the channel page's
 * Agents section and the agent's Access tab, as tools. Each calls the same
 * service as those screens (`createCommsEndpointAgentAccess`), so only the
 * channel's manager may change or read a channel's agents, and an agent's
 * channels are read inside the selected team by anyone who may see it.
 */

const endpointId = z.string().uuid().describe('A channel id from nessie_clients_channel_list.')
const agentId = z.string().uuid().describe('A team agent id.')

const withAgents = async <T>(context: McpToolContext, required: 'clients_read' | 'clients_write',
  work: (access: CommsEndpointAgentAccess) => Promise<T>) => {
  requireScope(context.scopes, required)
  const access = context.clients?.endpointAgents
  if (!access) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => {
    try {
      return await work(access)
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
    name: 'nessie_clients_channel_agent_set', title: 'Set a channel\'s agent', effect: 'write',
    description: 'Add an agent to a Clients channel you manage, or change its role or its instructions there. '
      + 'Roles: read reads the channel and never answers, on_request helps when asked, draft drafts each reply for a person to approve, auto replies on '
      + 'its own; one agent per channel may draft or reply. Omit instructions to keep them; an empty string '
      + 'removes them.',
    inputSchema: {
      endpointId,
      agentId,
      mode: CommsAgentModeSchema,
      instructions: CommsAgentInstructionsSchema.optional()
        .describe('What the team tells this agent about this channel, up to 4,000 characters.'),
    },
    run: (context, input) => withAgents(context, 'clients_write', (access) =>
      access.set(context.actorContext, endpointId.parse(input.endpointId), agentId.parse(input.agentId), {
        mode: CommsAgentModeSchema.parse(input.mode),
        ...(input.instructions !== undefined
          ? { instructions: CommsAgentInstructionsSchema.parse(input.instructions) } : {}),
      })),
  },
  {
    name: 'nessie_clients_channel_agent_remove', title: 'Remove a channel\'s agent', effect: 'delete',
    description: 'Take an agent off a Clients channel you manage. Its role and instructions there are removed.',
    inputSchema: { endpointId, agentId },
    run: (context, input) => withAgents(context, 'clients_write', (access) =>
      access.remove(context.actorContext, endpointId.parse(input.endpointId), agentId.parse(input.agentId))),
  },
  {
    name: 'nessie_agent_clients_channels_list', title: 'List an agent\'s Clients channels', effect: 'read',
    description: 'Read the Clients channels an agent is on in this team: each channel, its kind, the agent\'s '
      + 'role, whether it has instructions there, and for a website chat the folders it answers from and its '
      + 'daily limit of automatic replies.',
    inputSchema: { agentId },
    run: (context, input) => withAgents(context, 'clients_read', (access) =>
      access.agentChannels(context.actorContext, agentId.parse(input.agentId))),
  },
]
