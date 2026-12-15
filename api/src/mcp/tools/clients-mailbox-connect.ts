import { isLiveCommsTeamMember } from '@nessie/runtime'
import { CommsConnectionStartRequestSchema } from '@nessie/schemas'
import { z } from 'zod'
import { commsAdminBaseUrl } from '../../services/comms/oauth-config.js'
import { CommsChannelError } from '../../services/comms/channel-error.js'
import { listCommsConnectionsForActor } from '../../services/comms/owned-connections.js'
import { startCommsOAuth } from '../../services/comms/oauth-start.js'
import { listGrantedMailboxes } from '../../services/mcp-agent/mailbox-grants.js'
import { mailActorOf } from '../../services/mcp-agent/mailbox-selection.js'
import { startMetaConnect, readMetaConnect } from '../../services/comms/meta-connect.js'
import { inheritedMicrosoftAccounts, inheritsMailboxAccess } from './clients-mail-accounts.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { requireChannelPublicOrigin, withChannelManagement } from './clients-channels.js'

const startProvider = z.enum(['google', 'microsoft', 'imap_smtp', 'meta'])
const resultProvider = z.enum(['google', 'microsoft', 'meta'])
const sessionId = z.string().uuid().describe('Required when provider is meta; returned by nessie_clients_channel_connect_start.')

export const clientsMailboxConnectTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_channel_connect_start', title: 'Start connecting an email or Meta channel',
    effect: 'write', openWorld: true,
    description: 'Start connecting a channel: `google` or `microsoft` returns an OAuth consent address; `meta` starts Facebook/Instagram consent; '
      + '`imap_smtp` returns the secure browser form URL. Check the outcome with nessie_clients_channel_connect_get (or nessie_clients_mailbox_list for IMAP/SMTP).',
    inputSchema: { provider: startProvider, loginHint: CommsConnectionStartRequestSchema.shape.loginHint },
    run: (context, input) => withChannelManagement(context, 'clients_write', async ({ deps, meta }, actor) => {
      const selectedProvider = startProvider.parse(input.provider)
      if (selectedProvider === 'meta') {
        return startMetaConnect(context.prisma, context.actorContext, meta, () => requireChannelPublicOrigin(context))
      }
      if (selectedProvider === 'imap_smtp') {
        const origin = commsAdminBaseUrl(deps.config)
        if (!origin) {
          throw new CommsChannelError(503, 'ADMIN_ORIGIN_NOT_CONFIGURED', 'The secure mailbox form has no configured address')
        }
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
    name: 'nessie_clients_channel_connect_get', title: 'Read connected Google, Microsoft or Meta accounts', effect: 'read',
    description: 'Read Google or Microsoft accounts available to this program in this team (including a newly connected account during the ten-minute window), '
      + 'or pass `provider: meta` with `sessionId` to read a Meta connection session and its available Pages and Instagram accounts.',
    inputSchema: { provider: resultProvider, sessionId: sessionId.optional() },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const selectedProvider = resultProvider.parse(input.provider)
      if (selectedProvider === 'meta') {
        return withChannelManagement(context, 'clients_read', ({ deps }) =>
          readMetaConnect(context.prisma, context.actorContext,
            sessionId.parse(input.sessionId), deps.encryptionKeyRing))
      }
      const actor = context.actorContext
      const credentialId = actor.actionContext.agentCredentialId
      const mailActor = mailActorOf(actor)
      if (!credentialId || !mailActor || !await isLiveCommsTeamMember(context.prisma, mailActor)) {
        return { connections: [] }
      }
      const receipts = await context.prisma.commsOAuthState.findMany({
        where: { organizationId: mailActor.organizationId, userId: mailActor.userId, provider: selectedProvider,
          expiresAt: { gt: new Date() }, consumedAt: { not: null }, AND: [
            { payload: { path: ['authorizationOrigin', 'actionContext', 'agentCredentialId'], equals: credentialId } },
            { payload: { path: ['teamId'], equals: mailActor.teamId } },
          ] },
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
