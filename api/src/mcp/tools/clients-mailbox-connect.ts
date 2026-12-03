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
    description: 'For a personal Google or Microsoft mailbox, give the person the provider consent address and then call nessie_clients_mailbox_connect_result_get. For any other (IMAP/SMTP) mailbox, send the person to formUrl: there they press Add channel, choose Email and then Personal or Team, and type the password themselves. Find the result with nessie_clients_mailbox_list.',
    inputSchema: { provider, loginHint: CommsConnectionStartRequestSchema.shape.loginHint },
    run: (context, input) => withChannelManagement(context, 'clients_write', async ({ deps }, actor) => {
      const selectedProvider = provider.parse(input.provider)
      if (selectedProvider === 'imap_smtp') {
        const origin = commsAdminBaseUrl(deps.config)
        if (!origin) {
          throw new CommsChannelError(503, 'ADMIN_ORIGIN_NOT_CONFIGURED', 'The secure mailbox form has no configured address')
        }
        // The doorway people use, so a mailbox connected for a program is the same
        // Personal or Team mailbox as one connected by hand, never a third kind.
        return { formUrl: `${origin}/comms/accounts`, steps: ['Add channel', 'Email', 'Personal or Team'] }
      }
      const body = CommsConnectionStartRequestSchema.parse({
        loginHint: input.loginHint,
        ...(selectedProvider === 'google' ? { capabilities: ['gmail.read', 'gmail.compose', 'gmail.send', 'gmail.modify'] } : {}),
      })
      return startCommsOAuth(deps, actor, selectedProvider, body,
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
