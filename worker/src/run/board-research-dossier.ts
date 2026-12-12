import type { Prisma } from '@prisma/client'
import { canReadKnowledgePageVersion, canReadSpace, canWriteSpace, findTransferBasisRefusal,
  loadSpaceViewer, loadTransferSpaceScope, mapSpace, spaceInclude } from '@nessie/knowledge'
import { BoardResearchAuthorizationSchema, TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { BoardResearchAuthorityError, prepareBoardResearchSponsor } from '@nessie/team-admin'
import { resolveDisclosureViewer } from '@nessie/runtime'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { invocationExecutorToken } from './execute/lifecycle.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

const dossierCapability = Symbol('board-research-dossier')
export type BoardResearchDossierOperation = {
  readonly [dossierCapability]: true
  consume(tx: Prisma.TransactionClient, event: { pageId: string; versionId: string }): Promise<void>
}

/** One explicit dossier operation, not a global indexing preference or a borrowed human actor. */
export const prepareBoardResearchDossier = async (
  context: BuiltinToolRuntimeContext, input: { taskId?: string | null; spaceId: string; pageId?: string },
): Promise<BoardResearchDossierOperation | null> => {
  const actor = context.actorContext
  if (actor.actionContext.purpose !== TICKET_WORK_PURPOSE || !actor.actionContext.ticketWorkId
    || actor.actor.actorType !== 'agent' || actor.actionContext.effectiveUserId || actor.actionContext.uoaIdentity) return null
  if (actor.actor.actorId !== context.agentId) throw new BoardResearchAuthorityError('changed')
  const workId = actor.actionContext.ticketWorkId
  const work = await context.prisma.agentTicketWork.findFirst({ where: { id: workId,
    agentId: context.agentId, organizationId: actor.tenant.organizationId },
  select: { taskId: true, triggerId: true, boardResearchAuthorization: true } })
  if (!work?.boardResearchAuthorization) return null
  if (!work.triggerId || input.taskId !== work.taskId) throw new BoardResearchAuthorityError('changed')
  const source = BoardResearchAuthorizationSchema.parse(work.boardResearchAuthorization)
  const sponsor = await prepareBoardResearchSponsor(context.prisma,
    { authorization: source, triggerId: work.triggerId }, context.humanAuthorityAdmission)
  const token = invocationExecutorToken(context.run.id)
  if (!token) throw new BoardResearchAuthorityError('changed')
  return Object.freeze({ [dossierCapability]: true as const,
    consume: async (tx: Prisma.TransactionClient, event: { pageId: string; versionId: string }) => {
      await tx.$queryRaw`SELECT id FROM runs WHERE id = ${context.run.id}::uuid FOR SHARE`
      const liveEntitlements = await sponsor.consume(tx, { workId, runId: context.run.id })
      if (!await tx.run.count({ where: { id: context.run.id, executorToken: token,
        status: 'running', cancelRequestedAt: null } })) throw new BoardResearchAuthorityError('changed')
      const page = await tx.knowledgePage.findFirst({ where: { id: event.pageId,
        ...(input.pageId ? { id: input.pageId } : {}), spaceId: input.spaceId,
        organizationId: source.organizationId, projectId: source.projectId, taskId: work.taskId,
        deletedAt: null, privateToAgentId: null, userId: null,
        versions: { some: { id: event.versionId, authorType: 'agent', authorId: context.agentId } } },
      select: { spaceId: true } })
      const scope = page ? await loadTransferSpaceScope(tx, source.organizationId, page.spaceId) : null
      if (!page || !scope || scope.projectId !== source.projectId || scope.visibility !== 'project'
        || scope.privateToAgentId || scope.userId || scope.ownerAgentId
        || await findTransferBasisRefusal(tx, { organizationId: source.organizationId, pageIds: [event.pageId],
          targetSpace: { ...scope, projectId: source.projectId, visibility: 'project',
            ownerAgentId: null, userId: null, channelId: null, privateToAgentId: null } })) {
        throw new BoardResearchAuthorityError('changed')
      }
      const folder = await tx.knowledgeSpace.findUniqueOrThrow({ where: { id: page.spaceId }, include: spaceInclude })
      const version = await tx.knowledgePageVersion.findUniqueOrThrow({ where: { id: event.versionId },
        include: { basisScopes: true, disclosureSources: true } })
      const sponsorId = sponsor.actorContext.actor.actorId
      const humanViewer = await loadSpaceViewer(tx, source.organizationId, { actorType: 'user', actorId: sponsorId },
        { liveEntitlements, teamId: source.teamId })
      const machineViewer = await loadSpaceViewer(tx, source.organizationId,
        { actorType: 'agent', actorId: context.agentId }, { teamId: source.teamId })
      const disclosure = await resolveDisclosureViewer(tx, source.organizationId, sponsorId,
        { liveEntitlements, teamId: source.teamId, requiredScopes: [
          ...version.basisScopes,
          ...version.disclosureSources.map(source => ({ scopeType: 'channel', scopeId: source.sourceChannelId })),
        ] })
      if (!canReadSpace(mapSpace(folder), humanViewer) || !canWriteSpace(mapSpace(folder), humanViewer)
        || !canReadSpace(mapSpace(folder), machineViewer) || !canWriteSpace(mapSpace(folder), machineViewer)
        || !canReadKnowledgePageVersion(version, disclosure)) throw new BoardResearchAuthorityError('revoked')
      const added = await tx.taskDocumentLink.createMany({ data: { taskId: work.taskId,
        pageId: event.pageId, createdBy: context.agentId }, skipDuplicates: true })
      if (added.count) await writeAuditEntryInTransaction(tx, { organizationId: source.organizationId,
        projectId: source.projectId, teamId: source.teamId, actorType: 'agent', actorId: context.agentId,
        requestId: actor.actionContext.requestId, action: 'kb.page.ticket_linked', resourceType: 'task',
        resourceId: work.taskId, outcome: 'success', metadata: { documentLinked: event.pageId,
          versionId: event.versionId, authorizationId: source.id, indexing: 'none' } })
    },
  })
}
