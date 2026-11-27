import { QuotaExceededError } from '@nessie/runtime'
import { FinanceNativeArtifactError } from '../services/finance-native-artifacts/contract.js'
import { FinanceDraftError } from '../services/finance-drafts/errors.js'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { FinanceNativeAccessError, prepareFinanceNativeAccess,
  type FinanceNativeRequirement, type PreparedFinanceNativeAccess } from '../services/finance-native-access.js'
import { FinanceNativeIssueError } from '../services/finance-native-issue/errors.js'
import { FinanceNativeSettlementError } from '../services/finance-native-settlement/errors.js'
import { FinanceNativeAllocationError } from '../services/finance-native-allocation/errors.js'
import { FinanceNativeAssociationError } from '../services/finance-native-association/errors.js'
import { FinanceNativeDisputeError } from '../services/finance-native-disputes/errors.js'
import { FinanceNativeLegalError } from '../services/finance-native-legal/errors.js'
import { FinanceNativeCreditLegalAdmissionError } from '../services/finance-native-credit/index.js'
import { FinanceNativeCoreError } from '../services/finance-native-core/index.js'
import { FinanceNativeReadError } from '../services/finance-native-read/index.js'
import { requireFinanceNativeTransportHuman } from '../services/finance-native-transport/context.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { FinanceMoneyError } from '../services/finance-money/index.js'
import type { RouteDeps } from './types.js'

export class FinanceNativeTransportUnavailable extends Error {}
export const parseFinanceNativeTransport = <S extends z.ZodTypeAny>(schema: S, value: unknown,
  reply: FastifyReply): z.output<S> | null => {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  sendApiError(reply, 400, 'FINANCE_NATIVE_INVALID_REQUEST', 'FINANCE_NATIVE_INVALID_REQUEST')
  return null
}
export const financeNativeTransportOutput = <S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> => {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new FinanceNativeTransportUnavailable()
  return parsed.data
}
export const sendFinanceNativeTransportError = (reply: FastifyReply, error: unknown) => {
  if (error instanceof QuotaExceededError) return sendApiError(reply, 507, 'STORAGE_QUOTA_EXCEEDED', error.message)
  if (error instanceof FinanceDraftError) return sendApiError(reply, error.status, error.code, error.code)
  if (error instanceof FinanceNativeArtifactError) {
    const status = error.code === 'not_found' ? 404 : error.code === 'invalid_request' ? 400
      : error.code === 'input_collision' ? 409 : error.code === 'range_not_satisfiable' ? 416 : 503
    const code = 'FINANCE_NATIVE_ARTIFACT_' + error.code.toUpperCase()
    return sendApiError(reply, status, code, code)
  }
  if (error instanceof FinanceCashError || error instanceof FinanceMoneyError) {
    const reason = error instanceof FinanceCashError ? error.code : 'invalid'
    const code = 'FINANCE_CASH_' + reason.toUpperCase()
    return sendApiError(reply, reason === 'invalid' || reason === 'receipt_currency' ? 400 : reason === 'not_found' ? 404 : 409, code, code)
  }
  const owned = error instanceof FinanceNativeIssueError ? 'ISSUE_' + error.issueReason.toUpperCase()
    : error instanceof FinanceNativeSettlementError ? 'SETTLEMENT_' + error.code.toUpperCase()
    : error instanceof FinanceNativeAllocationError ? 'ALLOCATION_' + error.code.toUpperCase()
    : error instanceof FinanceNativeAssociationError ? 'ASSOCIATION_' + error.associationReason.toUpperCase()
    : error instanceof FinanceNativeDisputeError ? 'DISPUTE_' + error.code.toUpperCase()
    : error instanceof FinanceNativeLegalError ? 'LEGAL_' + error.code.toUpperCase() : null
  if (owned && error instanceof FinanceNativeCoreError) {
    const code = 'FINANCE_NATIVE_' + owned
    return sendApiError(reply, error.statusCode, code, code)
  }
  if (error instanceof FinanceNativeCreditLegalAdmissionError) {
    const code = 'FINANCE_NATIVE_CREDIT_LEGAL_LIFECYCLE_UNAVAILABLE'
    return sendApiError(reply, 503, code, code)
  }
  if (error instanceof FinanceNativeAccessError || error instanceof FinanceNativeCoreError) {
    const code = 'FINANCE_NATIVE_' + error.reason.toUpperCase()
    return sendApiError(reply, error.statusCode, code, code)
  }
  if (error instanceof FinanceNativeReadError) {
    const status = error.code === 'not_found' ? 404
      : ['invalid_request', 'invalid_cursor', 'invalid_boundary', 'limit_exceeded'].includes(error.code) ? 400 : 503
    const code = 'FINANCE_NATIVE_READ_' + error.code.toUpperCase()
    return sendApiError(reply, status, code, code)
  }
  return sendApiError(reply, 503, 'FINANCE_NATIVE_UNAVAILABLE', 'FINANCE_NATIVE_UNAVAILABLE')
}
export const createFinanceNativeRouteBoundary = (deps: RouteDeps) => {
  const actorFor = async (request: FastifyRequest, reply: FastifyReply, json = false) => {
    reply.header('Cache-Control', 'private, no-store')
    reply.header('X-Content-Type-Options', 'nosniff')
    const source = deps.requireActorContext(request, reply)
    if (!source || !deps.requireUserActor(source, reply)) return null
    if (json && !requireMailMutationRequest(request, reply, deps)) return null
    return requireFinanceNativeTransportHuman(deps.prisma, source)
  }
  return async (request: FastifyRequest, reply: FastifyReply, json: boolean,
    work: (actor: AuthorizedActionContext, protect: <T>(requirements: readonly FinanceNativeRequirement[],
      action: () => Promise<T>) => Promise<T>) => Promise<unknown>) => {
    try {
      const actor = await actorFor(request, reply, json)
      if (!actor) return reply
      const protect = async <T>(requirements: readonly FinanceNativeRequirement[], action: () => Promise<T>) => {
        const accesses: PreparedFinanceNativeAccess[] = []
        for (const requirement of requirements)
          accesses.push(await prepareFinanceNativeAccess(deps.prisma, actor, requirement))
        const recheck = async () => { for (const access of accesses) await access.recheckDelivery(deps.prisma) }
        await recheck()
        let result: T
        try { result = await action() }
        catch (error) { await recheck(); throw error }
        await recheck()
        return result
      }
      const result = await work(actor, protect)
      return reply.sent ? reply : createApiResponse(result)
    } catch (error) { return sendFinanceNativeTransportError(reply, error) }
  }
}
