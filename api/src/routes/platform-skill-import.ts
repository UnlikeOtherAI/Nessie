import type { FastifyInstance } from 'fastify'
import { ZodError } from 'zod'
import { DocumentStructureError } from '@nessie/knowledge'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  importPublicSkills, previewPublicSkillImport, PublicSkillImportError, PublicSkillImportInputSchema,
} from '../services/public-skill-import.js'
import type { RouteDeps } from './types.js'

export const registerPlatformSkillImportRoutes = (
  app: FastifyInstance, deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireSuperAdmin'>,
): void => {
  for (const preview of [true, false]) app.post(`/api/v1/agents/platform-skills/import${preview ? '/preview' : ''}`,
    async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !await deps.requireSuperAdmin(actor, reply)) return reply
      if (actor.actor.actorType !== 'user') return sendApiError(reply, 403, 'FORBIDDEN', 'Platform superuser access required')
      const input = parseInput(PublicSkillImportInputSchema, request.body, reply)
      if (!input) return reply
      try { return createApiResponse(preview ? await previewPublicSkillImport(input)
        : await importPublicSkills(deps.prisma, actor.actor.actorId, input)) } catch (error) {
        if (error instanceof PublicSkillImportError) return sendApiError(reply, error.status, 'SKILL_IMPORT_ERROR', error.message)
        if (error instanceof ZodError || error instanceof SyntaxError || error instanceof DocumentStructureError) {
          return sendApiError(reply, 400, 'SKILL_IMPORT_ERROR', 'This commit does not contain a valid skill catalogue')
        }
        throw error
      }
    })
}
