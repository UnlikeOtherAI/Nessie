import { recordT3ExecutorReceipt, recordT3SourceUnavailable, T3BrokerError,
  exchangeExecutorT3Operations, createT3BrokerAuthorization, checkT3EffectAuthority, exchangeT3NativeExecution,
  recordT3CatalogPublication } from '@nessie/executor-manage'
import { loadUoaSettings } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { sendExecutorError } from '../routes/executor-route-errors.js'
import type { RouteDeps } from '../routes/types.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { sendT3EnvironmentError } from '../routes/t3-environment-directory.js'
import { z } from 'zod'
import { registerT3ExecutionIssuerRoutes } from '../routes/executor-t3-execution-issuers.js'

/** Machine publication intake, not an environment login or an original T3 RPC
 * gateway. A person's read grant never admits either of these signed writes.
 */
export function registerT3SessionBrokerIntake(app: FastifyInstance, deps: RouteDeps): void {
  registerT3ExecutionIssuerRoutes(app, deps)
  const broker = (publicOrigin: string) => ({ prisma: deps.prisma, encryptionKeyRing: deps.encryptionKeyRing,
    executionSigner: loadUoaSettings(),
    authorization: createT3BrokerAuthorization({
      prisma: deps.prisma, humanAuthority: deps.humanAuthority, publicOrigin,
    }) })
  // Same daemon registrar and admission producer for browser/tool-driven work.
  const lane = [
    { path: '/api/executor-daemon/t3/catalog', limit: 2 * 1024 * 1024,
      run: (body: unknown) => recordT3CatalogPublication(deps, body) },
    { path: '/api/executor-daemon/t3/operations', limit: 8 * 1024 * 1024 + 512 * 1024,
      run: (body: unknown, publicOrigin: string) => exchangeExecutorT3Operations(broker(publicOrigin), body) },
    { path: '/api/executor-daemon/t3/effect-authority', limit: 16_384,
      run: (body: unknown, publicOrigin: string) =>
        checkT3EffectAuthority(broker(publicOrigin), loadUoaSettings(), body) },
    { path: '/api/executor-daemon/t3/native-execution', limit: 64 * 1024,
      run: (body: unknown, publicOrigin: string) => exchangeT3NativeExecution(
        { ...broker(publicOrigin), publicOrigin }, loadUoaSettings(), body) },
  ]
  for (const operation of lane) app.post(operation.path,
    { config: { public: true }, bodyLimit: operation.limit }, async (request, reply) => {
      try {
        reply.header('Cache-Control', 'no-store')
        return createApiResponse(await operation.run(request.body, resolvePublicOrigin(request, deps.config)))
      } catch (error) {
        if (error instanceof z.ZodError) {
          sendApiError(reply, 400, 'T3_INVALID_ENVELOPE', 'Invalid T3 machine envelope.')
          return reply
        }
        if (sendT3EnvironmentError(reply, error)) return reply
        if (error instanceof T3BrokerError) {
          sendApiError(reply, error.status, error.code, error.message)
          return reply
        }
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    })
  const operations = [
    { path: '/api/executor-daemon/t3/receipt', run: recordT3ExecutorReceipt },
    { path: '/api/executor-daemon/t3/source-unavailable', run: recordT3SourceUnavailable },
  ] as const
  for (const operation of operations) app.post(operation.path,
    { config: { public: true }, bodyLimit: 16 * 1024 }, async (request, reply) => {
      try {
        return createApiResponse(await operation.run(deps.prisma, request.body))
      } catch (error) {
        if (error instanceof T3BrokerError) {
          sendApiError(reply, error.status, error.code, error.message)
          return reply
        }
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    })
}
