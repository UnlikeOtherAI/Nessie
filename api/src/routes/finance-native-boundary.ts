import type { FastifyReply, FastifyRequest } from 'fastify'
import type { z } from 'zod'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { protectFinanceNativeAction, type FinanceNativeRequirement } from '../services/finance-native-access.js'
import { financeNativeFailure } from '../services/finance-native-transport/failure.js'
import { requireFinanceNativeTransportHuman } from '../services/finance-native-transport/context.js'
import { requireMailMutationRequest } from './connected-mail.js'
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
  const { status, code } = financeNativeFailure(error)
  return sendApiError(reply, status, code, code)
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
      const protect = <T>(requirements: readonly FinanceNativeRequirement[], action: () => Promise<T>) =>
        protectFinanceNativeAction(deps.prisma, actor, requirements, action)
      const result = await work(actor, protect)
      return reply.sent ? reply : createApiResponse(result)
    } catch (error) { return sendFinanceNativeTransportError(reply, error) }
  }
}
