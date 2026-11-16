import type { FastifyRequest } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { createApiResponse, sendApiError, ApiReadRefusal } from '../lib/api.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import type { RouteDeps } from './types.js'

export type ShellReadContext = { actor: AuthorizedActionContext; uoaReadScope: ReturnType<typeof requestUoaReadOf>;
  input: unknown; log: FastifyRequest['log']; requestId: string }
export type ShellRead = (read: ShellReadContext) => Promise<unknown>
export { ApiReadRefusal as ShellReadRefusal } from '../lib/api.js'
export const shellReadContext = (actor: AuthorizedActionContext, request: FastifyRequest,
  input: unknown): ShellReadContext =>
  ({ actor, uoaReadScope: requestUoaReadOf(actor), input, log: request.log, requestId: request.id })

/** Only the HTTP route owns request/reply; domain operations never receive them. */
export const shellSingleRead = (deps: RouteDeps, read: ShellRead, requireHuman = false) =>
  async (request: FastifyRequest, reply: Parameters<RouteDeps['requireActorContext']>[1]) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || (requireHuman && !deps.requireUserActor(actor, reply))) return reply
    try { return createApiResponse(await read(shellReadContext(actor, request, request.query))) }
    catch (error) {
      if (!(error instanceof ApiReadRefusal)) throw error
      const { status, code, message, field, details } = error.failure
      return sendApiError(reply, status, code, message, field, details)
    }
  }
