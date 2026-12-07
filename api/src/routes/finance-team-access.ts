import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { FinanceRoleChangeSchema, FinanceTeamAccessSchema } from '@nessie/schemas/finance-cash'
import { financeTeamAccess } from '../services/finance-team-access.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

export function registerFinanceTeamAccessRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  const path = '/api/finance/access'
  const empty = z.object({}).strict()
  app.get(path, (request, reply) => run(request, reply, false, async actor => {
    if (parse(empty, request.query, reply)) return FinanceTeamAccessSchema.parse(
      await financeTeamAccess(deps.prisma, actor))
  }))
  app.put(path, (request, reply) => run(request, reply, true, async actor => {
    if (!parse(empty, request.query, reply)) return
    const input = parse(FinanceRoleChangeSchema, request.body, reply)
    if (input) return FinanceTeamAccessSchema.parse(await financeTeamAccess(deps.prisma, actor, input))
  }))
}
