import {
  ClientsOutreachReadInputSchema, OutreachBatchListQuerySchema, OutreachRecipientQuerySchema,
} from '@nessie/schemas'
import {
  listOutreachBatchRecipients, listOutreachBatches, loadOutreachBatch, outreachAgentBatchWhere, outreachBatchView,
  outreachBatchWhere, readOutreachSettings,
} from '@nessie/team-admin'

import { clientsReadRefusal } from '../execute/clients-agent-access.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'
import { agentClientChannels, stampClientsRead } from './clients-conversations.js'

/*
 * `clients_outreach_read` (docs/standards/outreach.md → "Agent tools"): the
 * person's own Outreach reads, with the agent's reader — the batches leaving
 * from the channels it was added to, any role, and those it proposed. A
 * batch outside them answers exactly as a missing one does. Reads only.
 */

export const CLIENTS_OUTREACH_NOT_FOUND = 'No batch with that id is on a Clients channel you were added to.'

export const runClientsOutreachReadTool = async (
  context: BuiltinToolRuntimeContext, input: Record<string, unknown>,
): Promise<{ outputPreview: string }> => {
  const confined = clientsReadRefusal(context.actorContext)
  if (confined) throw new Error(confined)
  const action = ClientsOutreachReadInputSchema.parse(input)
  const channels = await agentClientChannels(context, 'read')
  const scope = { organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) }
  const readable = outreachAgentBatchWhere({ agentId: context.agentId,
    endpointIds: channels.map((channel) => channel.endpointId) })
  stampClientsRead(context, [{ teamId: scope.teamId }])
  const readableBatch = async (batchId: string): Promise<void> => {
    const found = await context.prisma.outreachBatch.count({ where: { AND: [outreachBatchWhere(scope, batchId),
      readable] } })
    if (found === 0) throw new Error(CLIENTS_OUTREACH_NOT_FOUND)
  }
  let result: unknown = null
  switch (action.action) {
    case 'batch_list':
      result = await listOutreachBatches(context.prisma, scope, OutreachBatchListQuerySchema.parse(action.query ?? {}),
        readable)
      break
    case 'batch_get':
      await readableBatch(action.batchId)
      result = outreachBatchView(await loadOutreachBatch(context.prisma, scope, action.batchId))
      break
    case 'recipients_list':
      await readableBatch(action.batchId)
      result = await listOutreachBatchRecipients(context.prisma, scope, action.batchId,
        OutreachRecipientQuerySchema.parse(action.query ?? {}))
      break
    case 'settings_get':
      result = await readOutreachSettings(context.prisma, scope)
      break
  }
  return { outputPreview: JSON.stringify(result) }
}
