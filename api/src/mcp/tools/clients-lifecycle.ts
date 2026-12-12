import { SalesRulesSchema, SalesRulesUpdateSchema, SalesStageCorrectionSchema } from '@nessie/schemas'
import { z } from 'zod'
import { conversationSalesStage, salesLifecycleSettings } from '../../services/comms/sales-lifecycle.js'
import { CLIENTS_UNAVAILABLE, clientsCall } from '../clients-runtime.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'

const stageRead = SalesStageCorrectionSchema.pick({ streamId: true }).extend({
  conversationId: z.string().uuid(),
})
const stageCorrection = stageRead.merge(SalesStageCorrectionSchema)

const salesRules = async (context: McpToolContext, changes?: z.infer<typeof SalesRulesUpdateSchema>) => {
  const uoaAssuranceResolver = context.clients?.outbox?.uoaAssuranceResolver
  if (!uoaAssuranceResolver) return CLIENTS_UNAVAILABLE
  return clientsCall(async () => SalesRulesSchema.parse(await salesLifecycleSettings(
    { prisma: context.prisma, uoaAssuranceResolver }, context.actorContext, changes,
  )))
}

export const clientsLifecycleTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_clients_sales_stages_get', title: 'Read sales stages', effect: 'read',
    description: 'Read the selected team’s sales stages, rules version, and whether you can edit them.',
    inputSchema: {},
    run: async (context) => {
      requireScope(context.scopes, 'clients_read')
      return salesRules(context)
    },
  },
  {
    name: 'nessie_clients_sales_stages_update', title: 'Change sales stages', effect: 'write',
    description: 'Save the full sales stage list in its new order. Read the version and stages with '
      + 'nessie_clients_sales_stages_get first. To archive a stage, omit it and map its key to an active replacement.',
    inputSchema: SalesRulesUpdateSchema.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      return salesRules(context, SalesRulesUpdateSchema.parse(input))
    },
  },
  {
    name: 'nessie_clients_conversation_sales_stage_get', title: 'Read a conversation’s sales stage', effect: 'read',
    description: 'Read the sales stage, generation and stage choices for a conversation stream. Get the stream ID '
      + 'from nessie_clients_conversation_get. Requires manager access to the relationship’s channels.',
    inputSchema: stageRead.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      const { conversationId, streamId } = stageRead.parse(input)
      return clientsCall(() => conversationSalesStage(
        context, context.actorContext, conversationId, streamId,
      ))
    },
  },
  {
    name: 'nessie_clients_conversation_sales_stage_update', title: 'Correct a conversation’s sales stage', effect: 'write',
    description: 'Set the sales stage for a conversation stream you manage. Read the stage choices and generation '
      + 'with nessie_clients_conversation_sales_stage_get first.',
    inputSchema: stageCorrection.shape,
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      const { conversationId, ...correction } = stageCorrection.parse(input)
      return clientsCall(() => conversationSalesStage(
        context, context.actorContext, conversationId, correction.streamId, correction,
      ))
    },
  },
]
