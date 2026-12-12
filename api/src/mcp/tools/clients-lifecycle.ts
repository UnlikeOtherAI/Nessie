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
    name: 'nessie_clients_sales_stage_get', title: 'Read team or conversation sales stages', effect: 'read',
    description: 'Omit `conversationId`/`streamId` to read the selected team’s sales stages and rules version; '
      + 'pass both to read one conversation stream’s current sales stage, generation and choices.',
    inputSchema: {
      conversationId: z.string().uuid().optional(),
      streamId: SalesStageCorrectionSchema.shape.streamId.optional(),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_read')
      if (input.conversationId !== undefined || input.streamId !== undefined) {
        const { conversationId, streamId } = stageRead.parse(input)
        return clientsCall(() => conversationSalesStage(context, context.actorContext, conversationId, streamId))
      }
      return salesRules(context)
    },
  },
  {
    name: 'nessie_clients_sales_stage_set', title: 'Update team or conversation sales stages', effect: 'write',
    description: 'Save the team’s sales stages (`stages`, `version`, optional `replacements`) or correct a '
      + 'conversation stream’s stage (`conversationId`, `streamId`, `stage`, `generation`). '
      + 'Read current state with nessie_clients_sales_stage_get first.',
    inputSchema: {
      conversationId: z.string().uuid().optional(),
      ...Object.fromEntries(Object.entries(SalesStageCorrectionSchema.shape).map(([k, v]) => [k, v.optional()])),
      ...Object.fromEntries(Object.entries(SalesRulesUpdateSchema.shape).map(([k, v]) => [k, v.optional()])),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'clients_write')
      if (input.conversationId !== undefined || input.streamId !== undefined) {
        const { conversationId, ...correction } = stageCorrection.parse(input)
        return clientsCall(() => conversationSalesStage(
          context, context.actorContext, conversationId, correction.streamId, correction,
        ))
      }
      return salesRules(context, SalesRulesUpdateSchema.parse(input))
    },
  },
]
