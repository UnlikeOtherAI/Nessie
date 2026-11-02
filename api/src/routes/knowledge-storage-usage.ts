import type { FastifyInstance } from 'fastify'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { requireKnowledgePolicy, type KnowledgeRouteDeps } from './knowledge-base-access.js'

const StorageUsageQuerySchema = z.object({
  scopeType: z.enum(['organization', 'project', 'team', 'space', 'uploader']).default('organization'),
  scopeId: z.string().uuid().optional(),
})

const usageScopeId = (
  actorContext: AuthorizedActionContext,
  scopeType: string,
  scopeId: string | undefined,
): string | null => {
  if (scopeType === 'organization') return actorContext.tenant.organizationId
  return scopeId ?? null
}

const readUsage = async (
  fileService: FileService,
  organizationId: string,
  scopeType: string,
  scopeId: string,
): Promise<{ usedBytes: string; limitBytes: string | null }> => {
  if (scopeType === 'project') {
    const u = await fileService.currentUsage({ organizationId, projectId: scopeId })
    return { usedBytes: u.usedBytes.toString(), limitBytes: u.limitBytes?.toString() ?? null }
  }
  if (scopeType === 'team') {
    const u = await fileService.currentUsage({ organizationId, teamId: scopeId })
    return { usedBytes: u.usedBytes.toString(), limitBytes: u.limitBytes?.toString() ?? null }
  }
  if (scopeType === 'space') {
    const used = await fileService.usageForScope({ organizationId, spaceId: scopeId })
    return { usedBytes: used.toString(), limitBytes: null }
  }
  if (scopeType === 'uploader') {
    const used = await fileService.usageForScope({ organizationId, uploaderId: scopeId })
    return { usedBytes: used.toString(), limitBytes: null }
  }
  const u = await fileService.currentUsage({ organizationId })
  return { usedBytes: u.usedBytes.toString(), limitBytes: u.limitBytes?.toString() ?? null }
}

export const registerKnowledgeStorageUsageRoutes = (app: FastifyInstance, deps: KnowledgeRouteDeps): void => {
  const { requireActorContext, fileService } = deps
  // ─── Storage usage (reporting) ────────────────────────────────────────────
  app.get('/api/knowledge-base/storage-usage', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(StorageUsageQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'view')
    if (!decision) return reply
    const scopeType = query.scopeType ?? 'organization'
    const scopeId = usageScopeId(actorContext, scopeType, query.scopeId)
    if (!scopeId) {
      return sendApiError(reply, 400, 'SCOPE_ID_REQUIRED', 'scopeId is required for this scope')
    }
    const usage = await readUsage(fileService, actorContext.tenant.organizationId, scopeType, scopeId)
    return createApiResponse(usage)
  })
}
