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
import { sendApiError } from '../lib/api.js'
import {
  FinanceEntityError,
  extractFinanceEntityQuery,
  readFinanceEntityRef,
  type FinanceEntityRef,
} from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const Empty = z.object({}).strict()
const readQueryAndEntity = (request: {
  query?: unknown
  headers: Record<string, string | string[] | undefined>
}) => {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  return { entityRef: entityRef ?? readFinanceEntityRef(request), query: rest }
}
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
    invoke?: (actor: AuthorizedActionContext, command: C,
      entityRef?: FinanceEntityRef) => Promise<FinanceNativeMutationResult>) => {
    app.route({ method, url: Base + path,
      handler: (request, reply) => boundary(request, reply, true, async (actor, protect) => {
      const { entityRef, query: rawQuery } = readQueryAndEntity(request)
      if (!parse(Empty, rawQuery, reply)) return undefined
      const command = parse(schema, request.body, reply)
      if (!command) return undefined
      const ref = entityRef ? { entityId: entityRef } : undefined
      try {
        return await protect([financeNativeRequirement(action)], async () => {
          if (!invoke) throw new FinanceNativeTransportUnavailable()
          return verifiedFinanceMutation(action, command, await invoke(actor, command, ref))
        })
      } catch (error) {
        if (error instanceof FinanceEntityError && error.code === 'not_found') {
          return sendApiError(reply, 404, 'FINANCE_ENTITY_NOT_FOUND', 'Finance entity not found')
        }
        throw error
      }
    }) })
  }
  register('/issuer', 'PUT', 'issuer.configure', FinanceNativeIssuerSetupSchema,
    (actor, command, entityRef) => services.configureFinanceNativeIssuer(
      deps.prisma, actor, command, undefined, undefined, entityRef,
    ))
  register('/series', 'POST', 'series.create', FinanceNativeSeriesCreateSchema,
    (actor, command, entityRef) => services.createFinanceNativeSeries(
      deps.prisma, actor, command, undefined, undefined, entityRef,
    ))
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
