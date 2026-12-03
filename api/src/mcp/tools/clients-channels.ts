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
    name: 'nessie_clients_channel_sync', title: 'Sync a Clients channel', effect: 'write', openWorld: true,
    description: 'Sync incoming messages on a channel you manage. Set history to true for mailbox history. Meta sync queues recent conversations.',
    inputSchema: { endpointId, ...SyncInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ sync }, actor) =>
      sync(actor, endpointId.parse(input.endpointId),
        SyncInputSchema.parse({ history: input.history }))),
  },
  {
    name: 'nessie_clients_channel_rename', title: 'Rename a Clients channel', effect: 'write',
    description: 'Rename a channel you manage. A channel on an IMAP/SMTP mailbox is renamed together with that mailbox; a Google-backed email channel has only this name to change. The address is not changed.',
    inputSchema: { endpointId, ...CommsEndpointRenameInputSchema.shape },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return clientsCall(() => withClientsPerson(context, actor => renameChannel(
        context.prisma, actor, endpointId.parse(input.endpointId),
        CommsEndpointRenameInputSchema.shape.label.parse(input.label),
      )))
    },
  },
  {
    name: 'nessie_clients_channel_replies_set', title: 'Set channel replies', effect: 'write',
    description: 'Turn replies on or off for a Facebook or Instagram channel you manage.',
    inputSchema: { endpointId, ...CommsEndpointRepliesInputSchema.shape },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return clientsCall(() => withClientsPerson(context, actor => setChannelReplies(
        context.prisma, actor, endpointId.parse(input.endpointId),
        CommsEndpointRepliesInputSchema.shape.enabled.parse(input.enabled),
      )))
    },
  },
  {
    name: 'nessie_clients_channel_disconnect', title: 'Disconnect a Clients channel', effect: 'delete', openWorld: true,
    description: 'Disconnect a Clients-only email, Facebook or Instagram channel you manage. Set confirm to true to disconnect it.',
    inputSchema: { endpointId, ...CommsEndpointDisconnectInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps, meta }, actor) => {
      CommsEndpointDisconnectInputSchema.parse({ confirm: input.confirm })
      return disconnectChannel(context.prisma, actor, endpointId.parse(input.endpointId), {
        encryptionSecret: deps.encryptionKeyRing, client: meta?.client ?? null,
      })
    }),
  },
]
