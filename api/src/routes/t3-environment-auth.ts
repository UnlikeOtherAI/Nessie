import type { FastifyInstance } from 'fastify'
import {
  connectT3Environment, exchangeT3EnvironmentBootstrap, issueT3EnvironmentSocketTicket,
  readT3EnvironmentAuthSession, renewT3EnvironmentCredential, revokeT3EnvironmentCredential,
  t3AuthFailure, unauthenticatedT3Session, T3EnvironmentError,
  resolveExecutorSessionDetail, connectExecutorT3SessionDetail,
} from '@nessie/executor-manage'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { sendT3EnvironmentError, T3EnvironmentRouteParams } from './t3-environment-directory.js'
import { t3CredentialRequest } from './t3-environment-auth-ingress.js'
import type { RouteDeps } from './types.js'

const expectedEnvironment = z.object({ expectedEnvironmentId: z.string().min(1) }).strict()
const connect = expectedEnvironment.extend({ access: z.enum(['read', 'execute']).optional(),
  scope: z.discriminatedUnion('kind', [z.object({ kind: z.literal('environment') }).strict(),
    z.object({ kind: z.literal('thread'), threadId: z.string().min(1) }).strict()]).optional(),
}).strict()
const familyParams = T3EnvironmentRouteParams.extend({ familyId: z.string().uuid() }).strict()
const authFailure = (error: unknown) => t3AuthFailure(error instanceof z.ZodError
  ? new T3EnvironmentError('T3_ENVIRONMENT_REQUEST_INVALID') : error)
const detailRoute = z.object({ executorId: z.string().uuid(), sessionId: z.string().uuid() }).strict()
const detailHint = z.object({ sourceHint: z.enum(['t3', 'codex', 'claude', 'terminal']).optional() }).strict()

/** Human connection grants and original credential wire share the canonical production authority services. */
export const registerT3EnvironmentAuthRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  for (const action of ['resolve', 'connect'] as const) {
    app.route({ method: action === 'resolve' ? 'GET' : 'POST',
      url: `/api/v1/executors/:executorId/coding-sessions/:sessionId/detail${action === 'connect' ? '/connect' : ''}`,
      bodyLimit: 1024, handler: async (request, reply) => {
        reply.header('Cache-Control', 'no-store')
        const actor = deps.requireActorContext(request, reply)
        if (!actor) return reply
        const params = parseInput(detailRoute, request.params, reply)
        const hint = parseInput(detailHint, action === 'resolve' ? request.query : request.body ?? {}, reply)
        if (!params || !hint) return reply
        const controller = new AbortController()
        const cancel = () => controller.abort()
        request.raw.once('aborted', cancel)
        reply.raw.once('close', cancel)
        try {
          const producer = action === 'resolve' ? resolveExecutorSessionDetail : connectExecutorT3SessionDetail
          return createApiResponse(await producer(deps.prisma, actor, resolvePublicOrigin(request, deps.config),
            { ...params, ...hint }, controller.signal))
        } catch (error) {
          if (sendT3EnvironmentError(reply, error)) return reply
          throw error
        } finally {
          request.raw.removeListener('aborted', cancel)
          reply.raw.removeListener('close', cancel)
        }
      } })
  }
  app.post('/api/v1/executors/t3/environments/:routeKey/connect', { bodyLimit: 8192 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(T3EnvironmentRouteParams, request.params, reply)
    const body = parseInput(connect, request.body, reply)
    const proof = parseInput(z.object({ dpop: z.string().max(16384).optional() }).passthrough(), request.headers, reply)
    if (!params || !body || !proof) return reply
    try {
      return await connectT3Environment(deps.prisma, actor, resolvePublicOrigin(request, deps.config), {
        ...body, ...params, proof: proof.dpop,
      })
    } catch (error) {
      if (sendT3EnvironmentError(reply, error)) return reply
      throw error
    }
  })
  for (const action of ['renew', 'revoke'] as const) {
    app.post(`/api/v1/executors/t3/environments/:routeKey/credentials/:familyId/${action}`, { bodyLimit: 8192 },
      async (request, reply) => {
        reply.header('Cache-Control', 'no-store')
        const actor = deps.requireActorContext(request, reply)
        if (!actor) return reply
        const params = parseInput(familyParams, request.params, reply)
        if (!params) return reply
        const publicOrigin = resolvePublicOrigin(request, deps.config)
        try {
          if (action === 'revoke') return await revokeT3EnvironmentCredential(deps.prisma, actor,
            { ...params, publicOrigin })
          const body = parseInput(expectedEnvironment, request.body, reply)
          const headers = parseInput(z.object({ dpop: z.string().max(16384).optional() }).passthrough(),
            request.headers, reply)
          if (!body || !headers) return reply
          return await renewT3EnvironmentCredential(deps.prisma, actor,
            { ...params, ...body, publicOrigin, proof: headers.dpop })
        } catch (error) {
          if (sendT3EnvironmentError(reply, error)) return reply
          throw error
        }
      })
  }
  app.register(async scope => {
    scope.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string', bodyLimit: 8192 },
      (_request, body, done) => {
        const params = new URLSearchParams(String(body))
        if (new Set(params.keys()).size !== [...params.keys()].length) return done(Error('Duplicate form field'))
        done(null, Object.fromEntries(params))
      })
    const services = { prisma: deps.prisma, humanAuthority: deps.humanAuthority }
    const mount = '/t3/environments/:routeKey'
    scope.post(`${mount}/oauth/token`, { config: { public: true }, bodyLimit: 8192 }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store').header('Pragma', 'no-cache')
      try {
        const params = T3EnvironmentRouteParams.parse(request.params)
        const headers = z.object({ dpop: z.string().max(16384).optional() }).passthrough().parse(request.headers)
        return await exchangeT3EnvironmentBootstrap(services,
          { ...params, publicOrigin: resolvePublicOrigin(request, deps.config) }, request.body, headers.dpop)
      } catch (error) {
        const failure = authFailure(error)
        return reply.code(failure.status).send(failure.body)
      }
    })
    scope.get(`${mount}/api/auth/session`, { config: { public: true } }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      if (!request.headers.authorization) return unauthenticatedT3Session()
      try { return await readT3EnvironmentAuthSession(services, t3CredentialRequest(request, deps)) } catch (error) {
        const failure = authFailure(error)
        return reply.code(failure.status).send(failure.body)
      }
    })
    for (const suffix of ['', '/:use']) scope.post(`${mount}/api/auth/websocket-ticket${suffix}`,
      { config: { public: true }, bodyLimit: 1024 }, async (request, reply) => {
        reply.header('Cache-Control', 'no-store')
        try {
          const params = T3EnvironmentRouteParams.extend({ use: z.enum(['rpc', 'media']).optional() }).parse(request.params)
          return await issueT3EnvironmentSocketTicket(services, t3CredentialRequest(request, deps), params.use ?? 'rpc')
        } catch (error) {
          const failure = authFailure(error)
          return reply.code(failure.status).send(failure.body)
        }
      })
  })
}
