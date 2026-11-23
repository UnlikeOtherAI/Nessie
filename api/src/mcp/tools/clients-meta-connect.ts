import { CommsMetaConnectCompleteInputSchema } from '@nessie/schemas'
import { z } from 'zod'
import { startMetaConnect, readMetaConnect, finishMetaConnect } from '../../services/comms/meta-connect.js'
import { requireChannelPublicOrigin, withChannelManagement } from './clients-channels.js'
import type { McpToolDefinition } from '../tool-context.js'

const selectionSchema = CommsMetaConnectCompleteInputSchema.omit({ teamId: true })
const sessionId = z.string().uuid().describe('A session id from nessie_clients_meta_connect_start.')

export const clientsMetaConnectTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_meta_connect_start', title: 'Start Facebook or Instagram connection',
    effect: 'write', openWorld: true,
    description: 'Start connecting or reconnecting Facebook and Instagram. Give the consent address to the person to open, then call nessie_clients_meta_connect_get.',
    inputSchema: {},
    run: (context) => withChannelManagement(context, 'clients_write', ({ meta }) =>
      startMetaConnect(context.prisma, context.actorContext, meta, () => requireChannelPublicOrigin(context))),
  },
  {
    name: 'nessie_clients_meta_connect_get', title: 'Read Facebook and Instagram connection', effect: 'read',
    description: 'Read your Meta connection session, available pages and accounts, and the selected team after the person signs in.',
    inputSchema: { sessionId },
    run: (context, input) => withChannelManagement(context, 'clients_read', ({ deps }) =>
      readMetaConnect(context.prisma, context.actorContext, sessionId.parse(input.sessionId), deps.encryptionKeyRing)),
  },
  {
    name: 'nessie_clients_meta_connect_complete', title: 'Complete Facebook or Instagram connection',
    effect: 'write', openWorld: true,
    description: 'Connect or reconnect the Pages and Instagram accounts from nessie_clients_meta_connect_get. Choose accounts in the current team and whether replies are enabled.',
    inputSchema: {
      sessionId,
      targetTeamId: CommsMetaConnectCompleteInputSchema.shape.teamId.describe('The selected team id from the connect session.'),
      ...selectionSchema.shape,
    },
    run: (context, input) => withChannelManagement(context, 'clients_write', ({ deps, meta }) => {
      const { sessionId: id, targetTeamId, ...selection } = input
      return finishMetaConnect(context.prisma, context.actorContext, sessionId.parse(id),
        CommsMetaConnectCompleteInputSchema.parse({ ...selection, teamId: targetTeamId }), deps.encryptionKeyRing, meta)
    }),
  },
]
