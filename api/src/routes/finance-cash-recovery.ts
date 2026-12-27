import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceCashRecoveryKeySchema } from '@nessie/schemas/finance-cash-recovery'
import { readFinanceCashRecoveryCapability, readFinanceCashSuccessorOperation } from '../services/finance-cash/successor-read.js'
import { FinanceCashError } from '../services/finance-cash/values.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const path = '/api/v1/finance/cash/operations'
const empty = z.object({}).strict()
const paramsSchema = z.object({ key: FinanceCashRecoveryKeySchema }).strict()

export function registerFinanceCashRecoveryRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get(path + '/capability', (request, reply) => run(request, reply, false, async actor => {
    if (actor.actionContext.agentCredentialId) throw new FinanceCashError('not_found')
    if (parse(empty, readFinanceEntityQuery(request).query, reply))
      return readFinanceCashRecoveryCapability(deps.prisma, actor)
  }))
  app.get(path + '/:key', (request, reply) => run(request, reply, false, async actor => {
    if (actor.actionContext.agentCredentialId) throw new FinanceCashError('not_found')
    const { entityRef, query: raw } = readFinanceEntityQuery(request)
    if (!parse(empty, raw, reply)) return
    const params = parse(paramsSchema, request.params, reply)
    if (params) return readFinanceCashSuccessorOperation(deps.prisma, actor, params.key, undefined,
      { entityId: entityRef })
  }))
}
