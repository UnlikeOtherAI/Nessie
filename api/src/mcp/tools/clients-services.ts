import {
  CommsEndpointServiceInputSchema, CommsEndpointServicePauseInputSchema,
  CommsEndpointServiceRemoveInputSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import type { McpClientsRuntime } from '../clients-runtime.js'
import { listConversationServiceRequests } from '../../services/comms/conversation-service-requests.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const endpointId = z.string().uuid().describe('A channel id from nessie_clients_service_channels_list.')
const serviceId = z.string().uuid().describe('A service id from the list, or a new caller-generated UUID for creation.')
const ids = z.object({ endpointId, serviceId }).strict()
const withServices = async <T>(context: McpToolContext, required: 'clients_read' | 'clients_write',
  work: (services: McpClientsRuntime['services']) => Promise<T>) => {
  requireScope(context.scopes, required)
  if (!context.clients?.services) return CLIENTS_UNAVAILABLE
  return clientsCall(() => work(context.clients!.services))
}

export const clientsServiceTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_service_channels_list', title: 'List channels with service management', effect: 'read',
    description: 'Discover the selected team’s channels whose services you may manage, including website chat.',
    inputSchema: {},
    run: (context) => withServices(context, 'clients_read', async (services) => ({
      channels: await services.channels(context.actorContext),
    })),
  },
  {
    name: 'nessie_clients_service_list', title: 'List channel services', effect: 'read',
    description: 'Read a channel’s service definitions, revisions, limits, pause state and latest health.',
    inputSchema: { endpointId },
    run: (context, input) => withServices(context, 'clients_read', async (services) =>
      services.list(context.actorContext, endpointId.parse(input.endpointId))),
  },
  {
    name: 'nessie_clients_service_save', title: 'Save a channel service', effect: 'write',
    description: 'Create or edit a typed customer service through the channel’s canonical writer. Supply a stable '
      + 'service UUID; saving never grants a new app account, browser or calendar permission.',
    inputSchema: { endpointId, serviceId, service: CommsEndpointServiceInputSchema },
    run: (context, input) => withServices(context, 'clients_write', async (services) =>
      services.save(context.actorContext, endpointId.parse(input.endpointId), serviceId.parse(input.serviceId),
        CommsEndpointServiceInputSchema.parse(input.service))),
  },
  {
    name: 'nessie_clients_service_pause', title: 'Pause or resume a channel service', effect: 'write',
    description: 'Pause or resume an existing service, preserving its definition and request history.',
    inputSchema: { endpointId, serviceId, ...CommsEndpointServicePauseInputSchema.shape },
    run: (context, input) => withServices(context, 'clients_write', async (services) =>
      services.pause(context.actorContext, endpointId.parse(input.endpointId), serviceId.parse(input.serviceId),
        CommsEndpointServicePauseInputSchema.parse({ paused: input.paused }).paused)),
  },
  {
    name: 'nessie_clients_service_delete', title: 'Delete a channel service', effect: 'delete',
    description: 'Remove a service only when its canonical writer permits deletion; open requests block removal.',
    inputSchema: { endpointId, serviceId, ...CommsEndpointServiceRemoveInputSchema.shape },
    run: (context, input) => withServices(context, 'clients_write', async (services) => {
      const parsed = ids.parse({ endpointId: input.endpointId, serviceId: input.serviceId })
      CommsEndpointServiceRemoveInputSchema.parse({ remove: input.remove })
      return services.remove(context.actorContext, parsed.endpointId, parsed.serviceId)
    }),
  },
  {
    name: 'nessie_clients_service_requests_list', title: 'List conversation service requests', effect: 'read',
    description: 'Read a conversation’s service outcomes and links to their agent activity. Customer field values stay private.',
    inputSchema: { conversationId: z.string().uuid() },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const requests = await listConversationServiceRequests(context.prisma, context.actorContext,
        z.string().uuid().parse(input.conversationId))
      return requests ? { requests } : { code: 'NOT_FOUND', error: 'Conversation not found' }
    },
  },
]
