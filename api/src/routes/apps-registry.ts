import { captureApiFault } from '../lib/api-faults.js'
import { syncOwnedCatalog } from '@nessie/mcp-manage'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

/** Global machine-only catalog controls. Curation and review live in the public source repository. */
export const registerAppsRegistryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireSuperAdmin } = deps
  let localSweep: Promise<unknown> | null = null
  app.post('/api/v1/integrations/admin/mcp-registry/sync', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !(await requireSuperAdmin(actor, reply))) return reply
    if (!parseInput(z.object({}).strict(), request.body ?? {}, reply)) return reply
    if (localSweep) {
      sendApiError(reply, 409, 'REGISTRY_SYNC_IN_PROGRESS', 'A catalog refresh is already running')
      return reply
    }
    let runId: string | null = null
    const sweep = syncOwnedCatalog(prisma, { force: true, onStarted: (id) => { runId = id } })
    localSweep = sweep.finally(() => { localSweep = null })
    void localSweep.catch((error: unknown) => {
      captureApiFault(error, 'integration_sync', 'mcp_registry_sync_failed', request)
      request.log.error('Public catalog refresh could not persist its outcome')
    })
    await Promise.race([sweep, new Promise<void>((resolve) => setTimeout(resolve, 100))])
    return reply.code(202).send(createApiResponse({ started: true, runId }))
  })
  app.get('/api/v1/integrations/admin/mcp-registry/sync-status', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !(await requireSuperAdmin(actor, reply))) return reply
    const query = parseInput(z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) }),
      request.query ?? {}, reply, 'query')
    if (!query) return reply
    const runs = await prisma.mcpRegistrySyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: query.limit })
    return createApiResponse({ runs: runs.map((run) => ({
      ...run, feedSequence: run.feedSequence?.toString() ?? null,
    })) })
  })
}
