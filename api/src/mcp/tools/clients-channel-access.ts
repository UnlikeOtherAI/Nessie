import { z } from 'zod'
import {
  activateChannelSender, listChannelGrantCandidates, listChannelGrants, removeChannelGrant,
  setChannelGrant, setChannelMonitor,
} from '../../services/comms/channel-access.js'
import { ActivateInputSchema, GrantInputSchema, MonitorInputSchema, RemoveGrantInputSchema } from '../../services/comms/channel-inputs.js'
import { clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { endpointId, withChannelManagement } from './clients-channels.js'
import { withClientsPerson } from './clients-person.js'

const userId = z.string().uuid().describe('A member id from nessie_clients_channel_grant_candidates_list.')

export const clientsChannelAccessTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_channel_grants_list', title: 'List channel access', effect: 'read',
    description: 'Read access grants and the monitor for a Clients channel you manage.',
    inputSchema: { endpointId },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      return clientsCall(() => listChannelGrants(
        context.prisma, context.actorContext, endpointId.parse(input.endpointId),
      ))
    },
  },
  {
    name: 'nessie_clients_channel_grant_candidates_list', title: 'List candidates for channel access', effect: 'read',
    description: 'List current members of this team who can be granted access to a channel you manage.',
    inputSchema: { endpointId },
    run: (context, input) => withChannelManagement(context, 'clients_read', ({ deps }) =>
      listChannelGrantCandidates(deps, context.actorContext, endpointId.parse(input.endpointId))),
  },
  {
    name: 'nessie_clients_channel_grant_set', title: 'Set channel access', effect: 'write',
    description: 'Grant or change responder or manager access on a channel you manage. Find the member with nessie_clients_channel_grant_candidates_list.',
    inputSchema: { endpointId, userId, ...GrantInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps }, actor) =>
      setChannelGrant(deps, actor, endpointId.parse(input.endpointId), userId.parse(input.userId),
        GrantInputSchema.parse({ role: input.role }))),
  },
  {
    name: 'nessie_clients_channel_grant_remove', title: 'Remove channel access', effect: 'delete',
    description: 'Remove a member’s access to a channel you manage. Move the monitor first if needed and keep at least one manager.',
    inputSchema: { endpointId, userId, ...RemoveGrantInputSchema.shape },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      RemoveGrantInputSchema.parse({ remove: input.remove })
      return clientsCall(() => withClientsPerson(context, actor => removeChannelGrant(context.prisma, actor,
        endpointId.parse(input.endpointId), userId.parse(input.userId))))
    },
  },
  {
    name: 'nessie_clients_channel_monitor_set', title: 'Set the channel monitor', effect: 'write',
    description: 'Choose a current team member with manager access as monitor for a channel you manage.',
    inputSchema: { endpointId, ...MonitorInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps }, actor) =>
      setChannelMonitor(deps, actor, endpointId.parse(input.endpointId),
        MonitorInputSchema.parse({ monitorUserId: input.monitorUserId }))),
  },
  {
    name: 'nessie_clients_channel_email_activate', title: 'Complete a mailbox handover', effect: 'write',
    description: 'Enable sending after a shared mailbox handover. The channel needs a verified mailbox, recent complete history, a monitor and a record of when the prior sender stopped.',
    inputSchema: { endpointId, ...ActivateInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps }, actor) => {
      const { endpointId: id, ...handover } = input
      return activateChannelSender(
        deps, actor, endpointId.parse(id), ActivateInputSchema.parse(handover),
      )
    }),
  },
]
