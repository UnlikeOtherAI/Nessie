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

const endpointId = z.string().uuid().describe('A channel id from nessie_clients_service_list (without endpointId).')
const serviceId = z.string().uuid().describe('A service id from the list, or a new caller-generated UUID for creation.')
const ids = z.object({ endpointId, serviceId }).strict()
const ServiceWriteActionSchema = z.enum(['save', 'pause', 'delete'])
const withServices = async <T>(context: McpToolContext, required: 'clients_read' | 'clients_write',
  work: (services: McpClientsRuntime['services']) => Promise<T>) => {
  requireScope(context.scopes, required)
  if (!context.clients?.services) return CLIENTS_UNAVAILABLE
  return clientsCall(() => work(context.clients!.services))
}

export const clientsServiceRequestsTool = (): McpToolDefinition => ({
  name: 'nessie_clients_service_requests_list', title: 'List conversation service requests', effect: 'read',
  description: 'Read a conversation’s service outcomes and links to their agent activity. Customer field values stay private.',
  inputSchema: { conversationId: z.string().uuid() },
  run: async (context, input) => {
    requireScope(context.scopes, 'clients_read')
    const requests = await listConversationServiceRequests(context.prisma, context.actorContext,
      z.string().uuid().parse(input.conversationId))
    return requests ? { requests } : { code: 'NOT_FOUND', error: 'Conversation not found' }
  },
})

export const clientsServiceTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_service_list', title: 'List channels with services or a channel’s services', effect: 'read',
    description: 'Omit `endpointId` to discover the selected team’s channels whose services you may manage, or pass `endpointId` to read that channel’s service definitions, revisions, limits, pause state and latest health.',
    inputSchema: { endpointId: endpointId.optional() },
    run: (context, input) => withServices(context, 'clients_read', async (services) =>
      input.endpointId !== undefined
        ? services.list(context.actorContext, endpointId.parse(input.endpointId))
        : { channels: await services.channels(context.actorContext) }),
  },
  {
    name: 'nessie_clients_service_write', title: 'Save, pause or delete a channel service', effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    description: 'Manage a typed customer service on a channel: `action` save (requires `service`; supply a stable `serviceId`), '
      + 'pause (requires `paused`), or delete (delete runner; requires `remove: true`; open requests block removal).',
    inputSchema: {
      action: ServiceWriteActionSchema,
      endpointId,
      serviceId,
      service: CommsEndpointServiceInputSchema.optional(),
      paused: CommsEndpointServicePauseInputSchema.shape.paused.optional(),
      remove: CommsEndpointServiceRemoveInputSchema.shape.remove.optional(),
    },
    run: (context, input) => withServices(context, 'clients_write', async (services) => {
      const action = ServiceWriteActionSchema.parse(input.action)
      const parsed = ids.parse({ endpointId: input.endpointId, serviceId: input.serviceId })
      if (action === 'save') {
        return services.save(context.actorContext, parsed.endpointId, parsed.serviceId,
          CommsEndpointServiceInputSchema.parse(input.service))
      }
      if (action === 'pause') {
        return services.pause(context.actorContext, parsed.endpointId, parsed.serviceId,
          CommsEndpointServicePauseInputSchema.parse({ paused: input.paused }).paused)
      }
      CommsEndpointServiceRemoveInputSchema.parse({ remove: input.remove })
      return services.remove(context.actorContext, parsed.endpointId, parsed.serviceId)
    }),
  },
]
