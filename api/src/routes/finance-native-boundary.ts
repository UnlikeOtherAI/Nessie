import type { FastifyReply, FastifyRequest } from 'fastify'
import type { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeTransportContext } from '@nessie/schemas/finance-native-transport'
import { createApiResponse, isReplyAnswered, sendApiError } from '../lib/api.js'
import { protectFinanceNativeAction, type FinanceNativeRequirement } from '../services/finance-native-access.js'
import { financeNativeFailure } from '../services/finance-native-transport/failure.js'
import { readFinanceNativeTransportContext,
  requireFinanceNativeTransportHuman } from '../services/finance-native-transport/context.js'
import { extractFinanceEntityQuery, readFinanceEntityRef } from '../services/finance-entities/scope.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

export class FinanceNativeTransportUnavailable extends Error {}
const invalidNativeRequest = (reply: FastifyReply) =>
  sendApiError(reply, 400, 'FINANCE_NATIVE_INVALID_REQUEST', 'FINANCE_NATIVE_INVALID_REQUEST')

export const parseFinanceNativeTransport = <S extends z.ZodTypeAny>(schema: S, value: unknown,
  reply: FastifyReply): z.output<S> | null => {
  const parsed = schema.safeParse(value)
  if (parsed.success) return parsed.data
  invalidNativeRequest(reply)
  return null
}
export const financeNativeTransportOutput = <S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> => {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new FinanceNativeTransportUnavailable()
  return parsed.data
}
export const sendFinanceNativeTransportError = (reply: FastifyReply, error: unknown) => {
  const { status, code, details } = financeNativeFailure(error)
  return sendApiError(reply, status, code, code, undefined, details)
}
type MutationBody = boolean | 'empty'
const requestActor = (deps: RouteDeps, request: FastifyRequest, reply: FastifyReply, json: MutationBody) => {
  reply.header('Cache-Control', 'private, no-store')
  reply.header('X-Content-Type-Options', 'nosniff')
  const source = deps.requireActorContext(request, reply)
  if (!source || !deps.requireUserActor(source, reply)) return null
  if (json && !requireMailMutationRequest(request, reply, deps, { emptyBody: json === 'empty' })) return null
  return source
}

const withFinanceResponse = async (reply: FastifyReply, work: () => Promise<unknown>) => {
  try {
    const result = await work()
    return result === reply || isReplyAnswered(reply) ? reply : createApiResponse(result)
  } catch (error) { return sendFinanceNativeTransportError(reply, error) }
}

export const createFinanceNativeRouteBoundary = (deps: RouteDeps) =>
  (request: FastifyRequest, reply: FastifyReply, json: MutationBody,
    work: (actor: AuthorizedActionContext, protect: <T>(requirements: readonly FinanceNativeRequirement[],
      action: () => Promise<T>) => Promise<T>) => Promise<unknown>) => withFinanceResponse(reply, async () => {
    const source = requestActor(deps, request, reply, json)
    if (!source) return reply
    const actor = await requireFinanceNativeTransportHuman(deps.prisma, source)
    const protect = <T>(requirements: readonly FinanceNativeRequirement[], action: () => Promise<T>) =>
      protectFinanceNativeAction(deps.prisma, actor, requirements, action)
    return work(actor, protect)
  })

/** Discovery owns its original admission and delivery rechecks. Pass it the authenticated request actor. */
export const createFinanceNativeContextBoundary = (deps: RouteDeps, query: z.ZodTypeAny) =>
  (request: FastifyRequest, reply: FastifyReply, work: (context: FinanceNativeTransportContext) => unknown) =>
    withFinanceResponse(reply, async () => {
      const source = requestActor(deps, request, reply, false)
      if (!source) return reply
      const { entityRef, rest } = extractFinanceEntityQuery(request.query)
      const resolvedRef = entityRef ?? readFinanceEntityRef(request)
      if (!query.safeParse(rest).success) {
        await requireFinanceNativeTransportHuman(deps.prisma, source)
        return invalidNativeRequest(reply)
      }
      return work(await readFinanceNativeTransportContext(
        deps.prisma,
        source,
        resolvedRef ? { entityKey: resolvedRef } : undefined,
      ))
    })
