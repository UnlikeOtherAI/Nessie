import { recordT3ExecutorReceipt, recordT3SourceUnavailable, T3BrokerError } from '@nessie/executor-manage'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { sendExecutorError } from '../routes/executor-route-errors.js'
import type { RouteDeps } from '../routes/types.js'

/** Machine publication intake, not an environment login or an original T3 RPC
 * gateway. A person's read grant never admits either of these signed writes.
 */
export function registerT3SessionBrokerIntake(app: FastifyInstance, deps: RouteDeps): void {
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
