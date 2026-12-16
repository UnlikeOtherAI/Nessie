import { z } from 'zod'
import {
  activateChannelSender, listChannelGrantCandidates, listChannelGrants, removeChannelGrant,
  setChannelGrant, setChannelMonitor,
} from '../../services/comms/channel-access.js'
import { ActivateInputSchema, GrantInputSchema, MonitorInputSchema, RemoveGrantInputSchema } from '../../services/comms/channel-inputs.js'
import { contactPublisher } from './clients-contact-access.js'
import { clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { endpointId, withChannelManagement } from './clients-channels.js'
import { withClientsPerson } from './clients-person.js'

const userId = z.string().uuid().describe('A member id from nessie_clients_channel_access_get (mode candidates).')
const AccessReadModeSchema = z.enum(['grants', 'candidates'])
const AccessWriteActionSchema = z.enum(['grant_set', 'remove', 'monitor_set'])

export const clientsChannelAccessTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_channel_access_get', title: 'Read channel access grants or eligible members', effect: 'read',
    description: 'Read access grants and the monitor (`mode`: grants, default) or current team members eligible for access (`mode`: candidates) on a Clients channel you manage.',
    inputSchema: { endpointId, mode: AccessReadModeSchema.default('grants') },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const mode = AccessReadModeSchema.parse(input.mode ?? 'grants')
      if (mode === 'candidates') {
        return withChannelManagement(context, 'clients_read', ({ deps }) =>
          listChannelGrantCandidates(deps, context.actorContext, endpointId.parse(input.endpointId)))
      }
      return clientsCall(() => listChannelGrants(
        context.prisma, context.actorContext, endpointId.parse(input.endpointId),
      ))
    },
  },
  {
    name: 'nessie_clients_channel_access_set', title: 'Change channel access grants or monitor', effect: 'write',
    effectForInput: ({ action }) => action === 'remove' ? 'delete' : 'write',
    description: 'Manage team member access on a Clients channel you manage: `action` grant_set (requires `userId` and `role`), '
      + 'remove (delete runner; requires `userId` and `remove: true`, keeping at least one manager), or monitor_set (requires `monitorUserId`, a manager).',
    inputSchema: {
      action: AccessWriteActionSchema,
      endpointId,
      userId: userId.optional(),
      role: GrantInputSchema.shape.role.optional(),
      remove: RemoveGrantInputSchema.shape.remove.optional(),
      monitorUserId: MonitorInputSchema.shape.monitorUserId.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const action = AccessWriteActionSchema.parse(input.action)
      if (action === 'grant_set') {
        return withChannelManagement(context, 'clients_write', ({ deps }, actor) =>
          setChannelGrant(deps, actor, endpointId.parse(input.endpointId), userId.parse(input.userId),
            GrantInputSchema.parse({ role: input.role })))
      }
      if (action === 'remove') {
        RemoveGrantInputSchema.parse({ remove: input.remove })
        return clientsCall(() => withClientsPerson(context, async actor => {
          const result = await removeChannelGrant(context.prisma, actor,
            endpointId.parse(input.endpointId), userId.parse(input.userId))
          if (actor.tenant.teamId) await contactPublisher(context)(actor.tenant.organizationId, actor.tenant.teamId)
          return result
        }))
      }
      return withChannelManagement(context, 'clients_write', ({ deps }, actor) =>
        setChannelMonitor(deps, actor, endpointId.parse(input.endpointId),
          MonitorInputSchema.parse({ monitorUserId: input.monitorUserId })))
    },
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
