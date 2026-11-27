import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FINANCE_NATIVE_API_BASE as Base, FinanceNativeIssuerSetupSchema,
  FinanceNativeSeriesCreateSchema, FinanceNativeInvoiceCommitSchema, FinanceNativeCreditCommitSchema,
  FinanceNativeAllocationCreateSchema, FinanceNativeAllocationReverseSchema,
  FinanceNativeRefundRecordSchema, FinanceNativeAssociationRemapSchema,
  FinanceNativeMutationResultSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeSettlementCommitSchema } from '@nessie/schemas/finance-native-settlement'
import { financeNativeInputCommitment } from '../services/finance-native-core/index.js'
import { financeNativeRequirement } from '../services/finance-native-core/transaction.js'
import { sameFinanceNativeId, type FinanceNativeAction,
  type AuthorizedActionContext, type FinanceNativeMutationResult } from '@nessie/schemas'
import type { FinanceNativeTransportCommands, FinanceNativeTransportServices } from '../services/finance-native-transport/services.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse,
  financeNativeTransportOutput as output, FinanceNativeTransportUnavailable } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const Empty = z.object({}).strict()
type Command = { key: string; ledgerId: string; contractVersion: 1 }
export function verifiedFinanceMutation(action: FinanceNativeAction, command: Command, value: unknown) {
  const result = output(FinanceNativeMutationResultSchema, value)
  if (!sameFinanceNativeId(result.receipt.ledgerId, command.ledgerId)
    || !sameFinanceNativeId(result.receipt.key, command.key)
    || result.receipt.action !== action
    || result.receipt.inputHash !== financeNativeInputCommitment(action, command))
    throw new FinanceNativeTransportUnavailable()
  return result
}

export const registerFinanceNativeCommandRoutes = (app: FastifyInstance, deps: RouteDeps,
  services: FinanceNativeTransportServices, commands: Partial<FinanceNativeTransportCommands> = {}) => {
  const boundary = createFinanceNativeRouteBoundary(deps)
  const register = <C extends Command>(path: string, method: 'PUT' | 'POST', action: FinanceNativeAction,
    schema: z.ZodType<C>,
    invoke?: (actor: AuthorizedActionContext, command: C) => Promise<FinanceNativeMutationResult>) => {
    app.route({ method, url: Base + path,
      handler: (request, reply) => boundary(request, reply, true, async (actor, protect) => {
      if (!parse(Empty, request.query, reply)) return undefined
      const command = parse(schema, request.body, reply)
      if (!command) return undefined
      return protect([financeNativeRequirement(action)], async () => {
        if (!invoke) throw new FinanceNativeTransportUnavailable()
        return verifiedFinanceMutation(action, command, await invoke(actor, command))
      })
    }) })
  }
  register('/issuer', 'PUT', 'issuer.configure', FinanceNativeIssuerSetupSchema,
    (actor, command) => services.configureFinanceNativeIssuer(deps.prisma, actor, command))
  register('/series', 'POST', 'series.create', FinanceNativeSeriesCreateSchema,
    (actor, command) => services.createFinanceNativeSeries(deps.prisma, actor, command))
  register('/invoices', 'POST', 'invoice.issue', FinanceNativeInvoiceCommitSchema,
    commands.issueFinanceNativeInvoice && ((actor, command) =>
      commands.issueFinanceNativeInvoice!(deps.prisma, actor, command)))
  register('/credits', 'POST', 'credit.issue', FinanceNativeCreditCommitSchema,
    commands.issueFinanceNativeCredit && ((actor, command) =>
      commands.issueFinanceNativeCredit!(deps.prisma, actor, command)))
  register('/settlements', 'POST', 'settlement.record', FinanceNativeSettlementCommitSchema,
    commands.recordFinanceNativeSettlement && ((actor, command) =>
      commands.recordFinanceNativeSettlement!(deps.prisma, actor, command)))
  register('/allocations', 'POST', 'allocation.create', FinanceNativeAllocationCreateSchema,
    commands.allocateFinanceNativeSource && ((actor, command) =>
      commands.allocateFinanceNativeSource!(deps.prisma, actor, command)))
  register('/allocations/reverse', 'POST', 'allocation.reverse', FinanceNativeAllocationReverseSchema,
    commands.reverseFinanceNativeAllocation && ((actor, command) =>
      commands.reverseFinanceNativeAllocation!(deps.prisma, actor, command)))
  register('/refunds', 'POST', 'refund.record', FinanceNativeRefundRecordSchema,
    commands.recordFinanceNativeRefund && ((actor, command) =>
      commands.recordFinanceNativeRefund!(deps.prisma, actor, command)))
  register('/associations', 'POST', 'association.remap', FinanceNativeAssociationRemapSchema,
    commands.remapFinanceNativeAssociation && ((actor, command) =>
      commands.remapFinanceNativeAssociation!(deps.prisma, actor, command)))
}
