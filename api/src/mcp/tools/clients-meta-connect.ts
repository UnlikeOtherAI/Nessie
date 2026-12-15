import { CommsMetaConnectCompleteInputSchema } from '@nessie/schemas'
import { z } from 'zod'
import { finishMetaConnect } from '../../services/comms/meta-connect.js'
import { withChannelManagement } from './clients-channels.js'
import type { McpToolDefinition } from '../tool-context.js'

const selectionSchema = CommsMetaConnectCompleteInputSchema.omit({ teamId: true })
const sessionId = z.string().uuid().describe('A session id from nessie_clients_channel_connect_start (provider meta).')

export const clientsMetaConnectTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_meta_connect_complete', title: 'Complete Facebook or Instagram connection',
    effect: 'write', openWorld: true,
    description: 'Connect or reconnect the Pages and Instagram accounts from nessie_clients_channel_connect_get (provider meta). Choose accounts in the current team and whether replies are enabled.',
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
