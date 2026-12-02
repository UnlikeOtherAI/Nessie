import { CommsConnectionStartRequestSchema, UpdateMailboxConnectionProgramInputSchema } from '@nessie/schemas'
import { MailboxConnectionError, readEditableMailboxConnection } from '@nessie/team-admin'
import { z } from 'zod'
import { commsAdminBaseUrl } from '../../routes/comms/oauth-config.js'
import { mailboxActingMember } from '../../routes/mailbox-connections.js'
import { editMailboxConnection } from '../../services/mailbox-connection-edit.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { listCommsConnectionsForActor } from '../../services/comms/owned-connections.js'
import { startCommsOAuth } from '../../services/comms/oauth-start.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { requireChannelPublicOrigin, withChannelManagement } from './clients-channels.js'

const mailboxConnectionId = z.string().uuid()
  .describe('An IMAP/SMTP mailbox: mailboxConnectionId from nessie_clients_channel_get, or an id from nessie_clients_channel_mailboxes_list.')

/** A mailbox refusal as a tool answer: its code, its sentence, and the per-leg diagnosis naming the server. */
const mailboxAnswer = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof MailboxConnectionError)) throw error
    throw new CommsChannelError(error.refusal === 'connection_not_found' ? 404 : 400, error.refusal.toUpperCase(),
      error.message, undefined, error.diagnosis ? { diagnosis: error.diagnosis } : undefined)
  }
}

const oauthProvider = z.enum(['google', 'microsoft'])
const provider = z.enum([...oauthProvider.options, 'imap_smtp'])

export const clientsMailboxConnectTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_mailbox_connect_start', title: 'Start connecting an email address',
    effect: 'write', openWorld: true,
    description: 'For a personal Google or Microsoft mailbox, give the person the provider consent address and then call nessie_clients_mailbox_connect_result_get. For a Clients-only or IMAP/SMTP mailbox, send the person to the secure form.',
    inputSchema: { provider, loginHint: CommsConnectionStartRequestSchema.shape.loginHint },
    run: (context, input) => withChannelManagement(context, 'clients_write', async ({ deps }, actor) => {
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
  {
    name: 'nessie_clients_mailbox_get', title: 'Read an email account’s settings', effect: 'read',
    description: 'Read the name, username, mail servers and status of an IMAP/SMTP email account you may edit: your own, a shared one you administer, or one whose Clients channel you manage. The password is never returned.',
    inputSchema: { mailboxConnectionId },
    run: (context, input) => withChannelManagement(context, 'clients_read', (_runtime, actor) =>
      mailboxAnswer(() => readEditableMailboxConnection(context.prisma, {
        actor: mailboxActingMember(actor), connectionId: mailboxConnectionId.parse(input.mailboxConnectionId),
        organizationId: actor.tenant.organizationId,
      }))),
  },
  {
    name: 'nessie_clients_mailbox_update', title: 'Edit an email account', effect: 'write', openWorld: true,
    description: 'Edit a connected IMAP/SMTP email account in place: rename it (label), or change its username, ports or transport security. Send only the fields to change. Nessie signs in with the stored password to check new sign-in settings before saving them, and a rename also renames its Clients channel. The address cannot be changed. A new password, or moving the mailbox to another mail server, is done by the person in Edit on the account’s page.',
    inputSchema: { mailboxConnectionId, ...UpdateMailboxConnectionProgramInputSchema.shape },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps }, actor) => {
      const { mailboxConnectionId: id, ...fields } = input
      const changes = UpdateMailboxConnectionProgramInputSchema.parse(fields)
      if (Object.keys(changes).length === 0) {
        throw new CommsChannelError(400, 'NOTHING_TO_CHANGE', 'Send at least one field to change')
      }
      return mailboxAnswer(() => editMailboxConnection(deps, actor, mailboxActingMember(actor),
        mailboxConnectionId.parse(id), changes))
    }),
  },
]
