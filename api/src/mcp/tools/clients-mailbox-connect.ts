import { isLiveCommsTeamMember } from '@nessie/runtime'
import { CommsConnectionStartRequestSchema } from '@nessie/schemas'
import { z } from 'zod'
import { commsAdminBaseUrl } from '../../routes/comms/oauth-config.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { listCommsConnectionsForActor } from '../../services/comms/owned-connections.js'
import { startCommsOAuth } from '../../services/comms/oauth-start.js'
import { listGrantedMailboxes } from '../../services/mcp-agent/mailbox-grants.js'
import { mailActorOf } from '../../services/mcp-agent/mailbox-selection.js'
import { inheritedMicrosoftAccounts, inheritsMailboxAccess } from './clients-mail-accounts.js'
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
    description: 'Read Google or Microsoft accounts available to this program in this team. After consent, a newly connected account can also be discovered during the ten-minute sign-in window.',
    inputSchema: { provider: oauthProvider },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const selectedProvider = oauthProvider.parse(input.provider)
      const actor = context.actorContext
      const credentialId = actor.actionContext.agentCredentialId
      const mailActor = mailActorOf(actor)
      if (!credentialId || !mailActor || !await isLiveCommsTeamMember(context.prisma, mailActor)) {
        return { connections: [] }
      }
      const receipts = await context.prisma.ephemeralAuthToken.findMany({
        where: {
          kind: 'comms_oauth_state',
          organizationId: mailActor.organizationId,
          userId: mailActor.userId,
          subjectId: selectedProvider,
          expiresAt: { gt: new Date() },
          consumedAt: { not: null },
          AND: [
            { payload: { path: ['authorizationOrigin', 'actionContext', 'agentCredentialId'], equals: credentialId } },
            { payload: { path: ['teamId'], equals: mailActor.teamId } },
          ],
        },
        orderBy: { createdAt: 'desc' }, take: 50, select: { payload: true },
      })
      const receiptIds = new Set(receipts.flatMap(({ payload }) => {
        const id = z.object({ createdConnectionId: z.string().uuid() }).safeParse(payload)
        return id.success ? [id.data.createdConnectionId] : []
      }))
      const selected = selectedProvider === 'google'
        ? (context.scopes.includes('mail_read') ? (await listGrantedMailboxes(context.prisma, actor, inheritsMailboxAccess(context)))
          .filter(row => row.source === 'gmail').map(row => row.accountId) : [])
        : await inheritedMicrosoftAccounts(context)
      return listCommsConnectionsForActor(context.prisma, actor, {
        provider: selectedProvider,
        OR: [
          { id: { in: selected } },
          { id: { in: [...receiptIds] }, status: 'active', authorizationRevision: 0 },
        ],
      })
    },
  },
]
