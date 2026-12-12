import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { issuerConfigurationProposals, seriesCreationProposals } from '../services/finance-native-proposals/issuer.js'
import { createFinanceNativeRouteBoundary, parseFinanceNativeTransport as parse } from './finance-native-boundary.js'
import type { RouteDeps } from './types.js'

const empty = z.object({}).strict()

export function registerFinanceIssuerProposalRoutes(app: FastifyInstance, deps: RouteDeps) {
  const run = createFinanceNativeRouteBoundary(deps)
  app.get('/api/v1/finance/native/issuer/proposals', (request, reply) => run(request, reply, false, async actor => {
    if (!parse(empty, request.query, reply)) return undefined
    const results = await Promise.all([issuerConfigurationProposals.list(deps.prisma, actor, undefined),
      seriesCreationProposals.list(deps.prisma, actor, undefined)])
    return results.flat()
  }))
}
