import type { PrismaClient } from '@prisma/client'
import { authorizeRememberSources, rememberActorIdentity } from '@nessie/memory'
import { requestHash } from '@remember-ninja/learning'

type ProcessorRequest = Parameters<NonNullable<Parameters<typeof authorizeRememberSources>[0]['authorizeProcessor']>>[0]

/** Explicit cohort consent only, after ordinary source ACL and whole-graph filtering. */
export const authorizeRememberProcessor = async (
  prisma: PrismaClient, input: ProcessorRequest,
): Promise<boolean> => {
  if (input.processorId !== 'jina' || input.sources.length === 0) return false
  const { actor, userId, identity, teamId } = rememberActorIdentity(input.actorContext)
  const cohorts = new Map([...(input.cohort ? [input.cohort] : []), ...input.revisionSources.map(row => row.cohort)]
    .map(cohort => [requestHash(cohort), cohort]))
  if (cohorts.size === 0) return false
  if (!input.cohort) {
    const graphSources = new Set(input.revisionSources.flatMap(row => row.sources).map(source => requestHash(source)))
    if (input.sources.some(source => !graphSources.has(requestHash(source)))) return false
  }
  for (const cohort of cohorts.values()) {
    if (cohort.organizationId !== identity.organizationId || cohort.agentId !== input.binding.agentId
      || (cohort.scope === 'personal' ? cohort.subject !== identity.subject : cohort.teamId !== identity.teamId)) return false
    const configured = await prisma.learningCohort.findFirst({ where: {
      organizationId: actor.tenant.organizationId, agentId: cohort.agentId, scope: cohort.scope,
      userId: cohort.scope === 'personal' ? userId : null,
      teamId: cohort.scope === 'shared' ? teamId : null,
      mode: 'remember', processorId: 'jina',
    }, select: { id: true } })
    if (!configured) return false
  }
  return true
}
