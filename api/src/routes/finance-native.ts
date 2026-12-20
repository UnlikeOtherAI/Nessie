import { allocateFinanceNativeSource, reverseFinanceNativeAllocation, recordFinanceNativeRefund } from '../services/finance-native-allocation/index.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceNativeSettlementRecordSchema, sameFinanceNativeId } from '@nessie/schemas'
import { FinanceNativeSettlementReviewSchema } from '@nessie/schemas/finance-native-settlement'
import { createFinanceNativeReviewedServices } from './finance-native-composition.js'
import { FINANCE_NATIVE_API_BASE as Base, FinanceNativeTransportContextSchema, FinanceSettlementCapabilitiesSchema,
  FinanceNativeIssuerQuerySchema, FinanceNativeIssuerStateSchema, FinanceNativeSeriesQuerySchema,
  FinanceNativeSeriesSchema, FinanceNativeRecoveryQuerySchema,
  FinanceNativeRecoveredOperationSchema, FinanceNativeTransportSnapshotSchema, FinanceNativeTransportOperationSchema } from '@nessie/schemas/finance-native-transport'
import { FinanceNativeSetupReconciliationSchema } from '@nessie/schemas/finance-native-setup'
import { FinanceNativeIssuerSetupSchema } from '@nessie/schemas/finance-native-operations'
import { financeNativeRequirement } from '../services/finance-native-core/transaction.js'
import { createFinanceNativeTransportServices, type FinanceNativeTransportServices,
  type FinanceNativeTransportCommands,
  type FinanceNativeTransportSettlementReaders } from '../services/finance-native-transport/services.js'
import { createFinanceNativeContextBoundary, createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse,
  financeNativeTransportOutput as output, FinanceNativeTransportUnavailable } from './finance-native-boundary.js'
import { registerFinanceNativeDeliveryRoutes } from './finance-native-delivery.js'
import { registerFinanceDocumentLifecycleRoutes, type DocumentLifecycleOperations } from './finance-document-lifecycle.js'
import { registerFinanceNativeCommandRoutes } from './finance-native-commands.js'
import { registerFinanceNativeDisputeRoutes } from './finance-native-disputes.js'
import { registerFinanceNativeReadRoutes } from './finance-native-reads.js'
import { registerFinanceIssuerProposalRoutes } from './finance-issuer-proposals.js'
import { registerFinanceDocumentProposalRoutes } from './finance-document-proposals.js'
import { registerFinanceNativeBrandingRoutes } from './finance-native-branding.js'
import { extractFinanceEntityQuery, readFinanceEntityRef } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const Empty = z.object({}).strict()
const readEntityFromReq = (request: { query?: unknown; headers: Record<string, string | string[] | undefined> }) => {
  const { entityRef, rest } = extractFinanceEntityQuery(request.query)
  const ref = entityRef ?? readFinanceEntityRef(request)
  return { entityRef: ref ? { entityKey: ref } : undefined, query: rest }
}
const Id = z.string().uuid()
const IssuerQuery = z.object({ ledgerId: Id,
  version: z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number)
    .pipe(z.number().int().max(2147483647)).optional() }).strict()
export type FinanceNativeRouteOptions = {
  reviewed?: () => Pick<ReturnType<typeof createFinanceNativeReviewedServices>, 'settlements' | 'lifecycle'>
  delivery?: () => ReturnType<typeof createFinanceNativeReviewedServices>['delivery']
  lifecycle?: DocumentLifecycleOperations
  services?: FinanceNativeTransportServices
  commands?: Partial<FinanceNativeTransportCommands>
  settlements?: FinanceNativeTransportSettlementReaders
}
/** Ordinary current human only. Each actual service still owns its admission and commit fences. */
export const registerFinanceNativeRoutes = (app: FastifyInstance, deps: RouteDeps,
  options: FinanceNativeRouteOptions = {}) => {
  const services = options.services ?? createFinanceNativeTransportServices(deps.prisma)
  const boundary = createFinanceNativeRouteBoundary(deps)
  const contextBoundary = createFinanceNativeContextBoundary(deps, Empty)
  let reviewedServices: ReturnType<typeof createFinanceNativeReviewedServices> | undefined
  const defaults = () => reviewedServices ??= createFinanceNativeReviewedServices(deps)
  const reviewed = options.reviewed ?? defaults
  const commands: Partial<FinanceNativeTransportCommands> = options.commands ?? {
    recordFinanceNativeSettlement: (_db, actor, input) =>
      reviewed().settlements.recordFinanceNativeSettlement(actor, input),
    allocateFinanceNativeSource, reverseFinanceNativeAllocation, recordFinanceNativeRefund,
  }
  app.get(Base + '/settlements/capabilities', (request, reply) => contextBoundary(request, reply, context => {
    const pairs = [
      ['settlement.record', commands.recordFinanceNativeSettlement], ['refund.record', commands.recordFinanceNativeRefund],
      ['allocation.create', commands.allocateFinanceNativeSource], ['allocation.reverse', commands.reverseFinanceNativeAllocation],
    ] as const
    const actions = pairs.filter(([action, writer]) => {
      const required = financeNativeRequirement(action)
      return writer && context.ledger && context.admittedActions.some(pair =>
        pair.resourceType === required.resourceType && pair.action === required.action)
    }).map(([action]) => action)
    return output(FinanceSettlementCapabilitiesSchema, { organizationId: context.organizationId, teamId: context.teamId,
      ledgerId: context.ledger?.id ?? null, actions })
  }))
  app.get(Base + '/context', (request, reply) => contextBoundary(request, reply, context =>
    output(FinanceNativeTransportContextSchema, context)))
  app.post(Base + '/issuer/reconcile', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    const { entityRef, query: rest } = readEntityFromReq(request)
    if (!parse(Empty, rest, reply)) return undefined
    const command = parse(FinanceNativeIssuerSetupSchema, request.body, reply)
    if (!command) return undefined
    return protect([{ resourceType: 'finance_issuer', action: 'admin' }], async () =>
      output(FinanceNativeSetupReconciliationSchema,
        await services.reconcileFinanceNativeSetup(deps.prisma, actor, command, undefined, entityRef)))
  }))
  app.get(Base + '/issuer', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rest } = readEntityFromReq(request)
    const query = parse(IssuerQuery, rest, reply)
    if (!query) return undefined
    return protect([{ resourceType: 'finance_issuer', action: 'view' }], async () =>
      output(FinanceNativeIssuerStateSchema.nullable(), await services.readFinanceNativeIssuer(deps.prisma, actor,
        FinanceNativeIssuerQuerySchema.parse(query), undefined, entityRef)))
  }))
  app.get(Base + '/series', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const { entityRef, query: rest } = readEntityFromReq(request)
    const query = parse(z.object({ ledgerId: Id }).strict(), rest, reply)
    if (!query) return undefined
    return protect([{ resourceType: 'finance_issuer', action: 'view' }], async () =>
      output(z.array(FinanceNativeSeriesSchema).max(100),
        await services.listFinanceNativeSeries(deps.prisma, actor, query, undefined, entityRef)))
  }))
  app.get(Base + '/operation-ids/:operationId', (request, reply) => boundary(request, reply, false, async actor => {
    const params = parse(z.object({ operationId: Id }).strict(), request.params, reply)
    const snapshot = parse(FinanceNativeTransportSnapshotSchema, request.query, reply)
    if (!params || !snapshot) return undefined
    return output(FinanceNativeTransportOperationSchema,
      await services.readers.getOperation(actor, { snapshot, ...params }))
  }))
  app.get(Base + '/series/:seriesId', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const params = parse(z.object({ seriesId: Id }).strict(), request.params, reply)
    const { entityRef, query: rest } = readEntityFromReq(request)
    const query = parse(z.object({ ledgerId: Id }).strict(), rest, reply)
    if (!params || !query) return undefined
    return protect([{ resourceType: 'finance_issuer', action: 'view' }], async () =>
      output(FinanceNativeSeriesSchema.nullable(), await services.readFinanceNativeSeries(deps.prisma, actor,
        FinanceNativeSeriesQuerySchema.parse({ ...query, ...params }), undefined, entityRef)))
  }))
  app.get(Base + '/operations/:key', (request, reply) => boundary(request, reply, false, async (actor, protect) => {
    const params = parse(z.object({ key: Id }).strict(), request.params, reply)
    const query = parse(FinanceNativeRecoveryQuerySchema.omit({ key: true }), request.query, reply)
    if (!params || !query) return undefined
    const requirement = financeNativeRequirement(query.action)
    return protect([{ resourceType: requirement.resourceType, action: 'view' }], async () => {
      const result = output(FinanceNativeRecoveredOperationSchema,
        await services.recoverFinanceNativeOperation(deps.prisma, actor, { ...query, ...params }))
      if (result.receipt && (!sameFinanceNativeId(result.receipt.key, params.key)
        || result.receipt.action !== query.action
        || !sameFinanceNativeId(result.receipt.ledgerId, query.ledgerId))) throw new FinanceNativeTransportUnavailable()
      return result
    })
  }))
  app.post(Base + '/settlements/review', (request, reply) => boundary(request, reply, true, async (actor, protect) => {
    if (!parse(Empty, request.query, reply)) return undefined
    const command = parse(FinanceNativeSettlementRecordSchema, request.body, reply)
    if (!command) return undefined
    return protect([{ resourceType: 'finance_settlement', action: 'create' }], async () =>
      output(FinanceNativeSettlementReviewSchema,
        await reviewed().settlements.reviewFinanceNativeSettlement(actor, command)))
  }))
  registerFinanceNativeDisputeRoutes(app, deps)
  registerFinanceNativeBrandingRoutes(app, deps)
  registerFinanceIssuerProposalRoutes(app, deps)
  registerFinanceDocumentProposalRoutes(app, deps)
  registerFinanceNativeDeliveryRoutes(app, deps, options.delivery ?? (() => defaults().delivery))
  registerFinanceDocumentLifecycleRoutes(app, deps, () => options.lifecycle ?? reviewed().lifecycle)
  registerFinanceNativeCommandRoutes(app, deps, services, commands)
  registerFinanceNativeReadRoutes(app, deps, services.readers, options.settlements ?? services.settlements)
}
