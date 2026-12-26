import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { listFinanceScheduleProposals } from '../services/finance-schedule-proposals.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import { listFinanceBookProposals, readFinanceEntityQuery } from '../services/finance-entities/scope.js'
import type { RouteDeps } from './types.js'

const target = z.object({ scheduleId: z.string().uuid().transform(value => value.toLowerCase()) }).strict()
const empty = z.object({}).strict()

/** Pending requests on one schedule; each is read and decided through the shared Finance proposal routes. */
export function registerFinanceScheduleProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get('/api/v1/finance/cash/schedules/:scheduleId/proposals', (request, reply) =>
    run(request, reply, false, async actor => {
      const params = parse(target, request.params, reply)
      const { entityRef, query: raw } = readFinanceEntityQuery(request)
      if (!params || !parse(empty, raw, reply)) return undefined
      return listFinanceBookProposals(deps.prisma, actor.tenant, entityRef,
        () => listFinanceScheduleProposals(deps.prisma, actor, params.scheduleId))
    }))
}
