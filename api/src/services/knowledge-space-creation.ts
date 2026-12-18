import { projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import type { KnowledgeProvider, SpaceViewer } from '@nessie/knowledge'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { z } from 'zod'
import type { CreateKnowledgeSpaceBodySchema } from '../contracts/knowledge-base.js'
import { canViewerReachProject } from './knowledge-document-policy.js'
import { emitAuditEvent } from './audit.js'

export class KnowledgeSpaceProjectError extends Error {
  readonly code = 'POLICY_DENIED'
  constructor() {
    super('Cannot create a knowledge space in a project you do not belong to')
  }
}

export const createKnowledgeSpace = async (
  prisma: PrismaClient, provider: KnowledgeProvider, actor: AuthorizedActionContext, viewer: SpaceViewer,
  projectId: string, body: z.infer<typeof CreateKnowledgeSpaceBodySchema>,
  audit?: { ipAddress?: string; userAgent?: string },
) => {
  const teamId = selectedTeamIdOf(actor.tenant)
  const organizationId = actor.tenant.organizationId
  // The session's project is attribution. Check the destination against the live team and viewer.
  const project = await prisma.project.findFirst({
    where: { id: projectId, organizationId, deletedAt: null, ...projectInTeamWhere(teamId, teamViewerOf(actor)) },
    select: { id: true },
  })
  if (!project || !canViewerReachProject(viewer, projectId)) throw new KnowledgeSpaceProjectError()
  const space = await provider.createSpace({
    ...body, organizationId, projectId, teamId, createdBy: actor.actor.actorId,
  })
  await emitAuditEvent(prisma, {
    actorContext: actor, action: 'kb.space.created', resourceType: 'knowledge_space', resourceId: space.id,
    outcome: 'success', ipAddress: audit?.ipAddress, userAgent: audit?.userAgent,
    metadata: { name: space.name },
  })
  return space
}
