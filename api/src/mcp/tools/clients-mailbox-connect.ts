import { CommsConnectionStartRequestSchema } from '@nessie/schemas'
import { z } from 'zod'
import { commsAdminBaseUrl } from '../../routes/comms/oauth-config.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { listCommsConnectionsForActor } from '../../services/comms/owned-connections.js'
import { startCommsOAuth } from '../../services/comms/oauth-start.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { requireChannelPublicOrigin, withChannelManagement } from './clients-channels.js'

const oauthProvider = z.enum(['google', 'microsoft'])
const provider = z.enum([...oauthProvider.options, 'imap_smtp'])

export const clientsMailboxConnectTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_mailbox_connect_start', title: 'Start connecting an email address',
    effect: 'write', openWorld: true,
    description: 'For a personal Google or Microsoft mailbox, give the person the provider consent address and then call nessie_clients_mailbox_connect_result_get. For a Clients-only or IMAP/SMTP mailbox, send the person to the secure form.',
    inputSchema: { provider, loginHint: CommsConnectionStartRequestSchema.shape.loginHint },
    run: (context, input) => withChannelManagement(context, 'clients_write', async ({ deps }) => {
      const selectedProvider = provider.parse(input.provider)
      if (selectedProvider === 'imap_smtp') {
        const origin = commsAdminBaseUrl(deps.config)
        if (!origin) {
          throw new CommsChannelError(503, 'ADMIN_ORIGIN_NOT_CONFIGURED', 'The secure mailbox form has no configured address')
        }
        return { formUrl: `${origin}/admin/email-addresses/new?clients=1` }
      }
      const body = CommsConnectionStartRequestSchema.parse({
        loginHint: input.loginHint,
        ...(selectedProvider === 'google' ? { capabilities: ['gmail.read', 'gmail.compose', 'gmail.send', 'gmail.modify'] } : {}),
      })
      return startCommsOAuth(deps, context.actorContext, selectedProvider, body,
        () => requireChannelPublicOrigin(context))
    }),
  },
  {
    name: 'nessie_clients_mailbox_connect_result_get', title: 'Read connected email accounts', effect: 'read',
    description: 'After the person approves Google or Microsoft consent, read your connected accounts and their status for that provider in this team.',
    inputSchema: { provider: oauthProvider },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const selectedProvider = oauthProvider.parse(input.provider)
      const { connections } = await listCommsConnectionsForActor(context.prisma, context.actorContext)
      return { connections: connections.filter(connection => connection.provider === selectedProvider) }
    },
  },
]
