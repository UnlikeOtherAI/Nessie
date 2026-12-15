import {
  CommsEndpointDisconnectInputSchema, CommsEndpointEnrollInputSchema, CommsEndpointRenameInputSchema,
  CommsEndpointRepliesInputSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { z } from 'zod'
import { PublicOriginConfigError } from '../../lib/public-origin.js'
import { getClientsChannel, enrollClientsChannel, listAvailableChannelMailboxes } from '../../services/comms/channels.js'
import { SyncInputSchema } from '../../services/comms/channel-inputs.js'
import { disconnectChannel, renameChannel, setChannelReplies } from '../../services/comms/channel-lifecycle.js'
import { CLIENTS_UNAVAILABLE, clientsCall, type McpChannelManagement } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { withClientsPerson } from './clients-person.js'

export const endpointId = z.string().uuid().describe('A channel id from nessie_clients_channel_list.')

export const requireChannelPublicOrigin = (context: McpToolContext): string => {
  if (!context.publicOrigin) throw new PublicOriginConfigError()
  return context.publicOrigin
}

/** A change runs as the person with their authority prepared (`withClientsPerson`); a read as the connection actor. */
export const withChannelManagement = async <T>(
  context: McpToolContext,
  scope: 'clients_read' | 'clients_write',
  work: (runtime: McpChannelManagement, actor: AuthorizedActionContext) => Promise<T>,
) => {
  requireScope(context.scopes, scope)
  const runtime = context.clients?.channelManagement
  if (!runtime) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => scope === 'clients_write'
    ? await withClientsPerson(context, actor => work(runtime, actor))
    : await work(runtime, context.actorContext))
}

const ChannelUpdateActionSchema = z.enum(['rename', 'replies_set', 'sync', 'disconnect'])

export const runRenameChannel = async (context: McpToolContext, rawEndpointId: unknown, rawLabel: unknown) => {
  requireScope(context.scopes, 'clients_write')
  return clientsCall(() => withClientsPerson(context, actor => renameChannel(
    context.prisma, actor, endpointId.parse(rawEndpointId),
    CommsEndpointRenameInputSchema.shape.label.parse(rawLabel),
  )))
}

export const clientsChannelTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_channel_get', title: 'Read a Clients channel', effect: 'read',
    description: 'Read a channel in this team, including sync health, last sync, history, replies, connection state and your permissions.',
    inputSchema: { endpointId },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      return clientsCall(() => getClientsChannel(
        context.prisma, context.actorContext, endpointId.parse(input.endpointId),
      ))
    },
  },
  {
    name: 'nessie_clients_channel_mailboxes_list', title: 'List mailboxes available to add', effect: 'read',
    description: 'List connected mailboxes you can add as Clients email channels in this team.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      return listAvailableChannelMailboxes(context.prisma, context.actorContext)
    },
  },
  {
    name: 'nessie_clients_channel_email_add', title: 'Add an email channel', effect: 'write',
    description: 'Add a read-only email channel from a connected mailbox returned by nessie_clients_channel_mailboxes_list.',
    inputSchema: CommsEndpointEnrollInputSchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return clientsCall(() => withClientsPerson(context, actor => enrollClientsChannel(context.prisma, actor,
        CommsEndpointEnrollInputSchema.parse(input))))
    },
  },
  {
    name: 'nessie_clients_channel_update', title: 'Update, sync or disconnect a Clients channel', effect: 'write', openWorld: true,
    effectForInput: ({ action }) => action === 'disconnect' ? 'delete' : 'write',
    description: 'Manage a Clients channel you administer: `action` rename (with `label`), replies_set (with `enabled` for Facebook/Instagram), '
      + 'sync (optional `history` for mailbox history; Meta queues recent conversations), or disconnect (delete runner; requires `confirm: true`).',
    inputSchema: {
      action: ChannelUpdateActionSchema,
      endpointId,
      label: CommsEndpointRenameInputSchema.shape.label.optional(),
      enabled: CommsEndpointRepliesInputSchema.shape.enabled.optional(),
      history: SyncInputSchema.shape.history.optional(),
      confirm: CommsEndpointDisconnectInputSchema.shape.confirm.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const action = ChannelUpdateActionSchema.parse(input.action)
      if (action === 'rename') return runRenameChannel(context, input.endpointId, input.label)
      if (action === 'replies_set') {
        requireScope(context.scopes, 'clients_write')
        return clientsCall(() => withClientsPerson(context, actor => setChannelReplies(
          context.prisma, actor, endpointId.parse(input.endpointId),
          CommsEndpointRepliesInputSchema.shape.enabled.parse(input.enabled),
        )))
      }
      if (action === 'sync') {
        return withChannelManagement(context, 'clients_write', ({ sync }, actor) =>
          sync(actor, endpointId.parse(input.endpointId),
            SyncInputSchema.parse({ history: input.history ?? false })))
      }
      return withChannelManagement(context, 'clients_write', ({ deps, meta }, actor) => {
        CommsEndpointDisconnectInputSchema.parse({ confirm: input.confirm })
        return disconnectChannel(context.prisma, actor, endpointId.parse(input.endpointId), {
          encryptionSecret: deps.encryptionKeyRing, client: meta?.client ?? null,
        })
      })
    },
  },
]
