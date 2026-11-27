import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceNativeIdSchema, sameFinanceNativeId, type AuthorizedActionContext,
  type FinanceNativeMutationResult } from '@nessie/schemas'
import { FinanceNativeDisputePrefixSchema, FinanceNativeDisputeRecordCommandSchema,
  FinanceNativeDisputeResolveCommandSchema } from '@nessie/schemas/finance-native-disputes'
import { FINANCE_NATIVE_API_BASE as Base, FinanceNativeMutationResultSchema,
  FinanceNativeTransportSnapshotSchema } from '@nessie/schemas/finance-native-transport'
import { financeNativeInputCommitment } from '../services/finance-native-core/index.js'
import { financeNativeRequirement } from '../services/finance-native-core/transaction.js'
import { readFinanceNativeDisputeHistory, recordFinanceNativeDispute, resolveFinanceNativeDispute }
  from '../services/finance-native-disputes/index.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse,
  financeNativeTransportOutput as output, FinanceNativeTransportUnavailable } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const Path = Base + '/invoices/:documentId/disputes'
const InvoiceParams = z.object({ documentId: FinanceNativeIdSchema }).strict()
const Empty = z.object({}).strict()
type DisputeCommand = { ledgerId: string; invoiceId: string; key: string }

export const registerFinanceNativeDisputeRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const boundary = createFinanceNativeRouteBoundary(deps)
  app.get(Path, (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const params = parse(InvoiceParams, request.params, reply)
    if (!params) return undefined
    const snapshot = parse(FinanceNativeTransportSnapshotSchema, request.query, reply)
    if (!snapshot) return undefined
    return protect([{ resourceType: 'finance_invoice', action: 'view' }], async () =>
      output(FinanceNativeDisputePrefixSchema, await readFinanceNativeDisputeHistory(deps.prisma, actor,
        { snapshot, invoiceIds: [params.documentId.toLowerCase()] })))
  }))
  const register = <C extends DisputeCommand>(verb: 'record' | 'resolve', schema: z.ZodType<C>,
    mutate: (actor: AuthorizedActionContext, command: C) => Promise<FinanceNativeMutationResult>,
    resultId: (command: C) => string) => {
    const action = `dispute.${verb}` as const
    app.post(Path + '/' + verb, (request, reply) => boundary(request, reply, true, async (actor, protect) => {
      if (!parse(Empty, request.query, reply)) return undefined
      const params = parse(InvoiceParams, request.params, reply)
      if (!params) return undefined
      const command = parse(schema.refine(value => sameFinanceNativeId(value.invoiceId, params.documentId)),
        request.body, reply)
      if (!command) return undefined
      return protect([financeNativeRequirement(action)], async () => {
        const result = output(FinanceNativeMutationResultSchema, await mutate(actor, command))
        const receipt = result.receipt
        if (receipt.action !== action || !sameFinanceNativeId(receipt.ledgerId, command.ledgerId)
          || !sameFinanceNativeId(receipt.key, command.key) || !sameFinanceNativeId(receipt.resultId, resultId(command))
          || receipt.inputHash !== financeNativeInputCommitment(action, command))
          throw new FinanceNativeTransportUnavailable()
        return result
      })
    }))
  }
  register('record', FinanceNativeDisputeRecordCommandSchema,
    (actor, command) => recordFinanceNativeDispute(deps.prisma, actor, command), command => command.disputeId)
  register('resolve', FinanceNativeDisputeResolveCommandSchema,
    (actor, command) => resolveFinanceNativeDispute(deps.prisma, actor, command), command => command.resolutionId)
}
