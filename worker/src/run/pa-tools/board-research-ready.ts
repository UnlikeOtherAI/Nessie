import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import { endTicketWork } from '@nessie/executor-manage'
import { BoardResearchAuthorizationSchema, BoardResearchReadyInputSchema, BOARD_RESEARCH_DISPATCH_TOPIC,
  TICKET_WORK_PURPOSE } from '@nessie/schemas'
import { BoardResearchAuthorityError, lockBoardResearchAgent, lockTicketColumn,
  prepareBoardResearchSponsor, recordTaskEvent } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { invocationExecutorToken } from '../execute/lifecycle.js'
import { fileServiceFor } from '../file-service.js'
import { readMarkdownDocument } from './knowledge-document-io.js'
import { resolveKnowledgeAccessViewers } from './knowledge.js'
import { openReadablePage } from './knowledge-page-gate.js'
import { canReadKnowledgePageVersion, canReadSpace, canWriteSpace, loadSpaceViewer, mapSpace, spaceInclude } from '@nessie/knowledge'
import { resolveDisclosureViewer } from '@nessie/runtime'
import { result } from './ticket-context.js'

/** Completion admits saved, directly read evidence; a reply and a column move do not complete research. */
export const runBoardResearchReadyTool = async (
  context: BuiltinToolRuntimeContext, raw: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const input = BoardResearchReadyInputSchema.parse(raw)
  const actor = context.actorContext
  const workId = actor.actionContext.ticketWorkId
  if (actor.actionContext.purpose !== TICKET_WORK_PURPOSE || !workId
    || actor.actor.actorType !== 'agent' || actor.actor.actorId !== context.agentId || actor.actionContext.effectiveUserId || actor.actionContext.uoaIdentity) {
    throw new BoardResearchAuthorityError('missing')
  }
  const work = await context.prisma.agentTicketWork.findFirst({ where: { id: workId,
    agentId: context.agentId, taskId: input.ticketId, threadId: context.run.threadId }, select: {
    id: true, taskId: true, projectId: true, triggerId: true, agentId: true,
    boardResearchAuthorization: true, researchReadyEventId: true,
  } })
  if (!work?.triggerId) throw new BoardResearchAuthorityError('missing')
  if (work.researchReadyEventId) return result('ticket_research_ready', `ticketId=${input.ticketId}`,
    `Research handoff already saved: eventId=${work.researchReadyEventId}.`)
  const source = BoardResearchAuthorizationSchema.parse(work.boardResearchAuthorization)
  const sponsor = await prepareBoardResearchSponsor(context.prisma,
    { authorization: source, triggerId: work.triggerId }, context.humanAuthorityAdmission)
  const readable = await openReadablePage(context, input.dossierPageId)
  if ('refused' in readable) throw new BoardResearchAuthorityError('revoked')
  const { disclosureViewer } = await resolveKnowledgeAccessViewers(context)
  const document = await readMarkdownDocument(context.prisma, fileServiceFor(context.prisma),
    source.organizationId, input.dossierPageId, { ...context, disclosureViewer })
  if (!document?.content.trim()) throw new Error('Read back the saved full dossier before handing this company over.')
  const version = await context.prisma.knowledgePageVersion.findFirst({ where: { pageId: input.dossierPageId,
    page: { organizationId: source.organizationId, projectId: source.projectId, taskId: input.ticketId,
      deletedAt: null, ticketLinks: { some: { taskId: input.ticketId } } } },
  orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }], select: { id: true, draftRevision: true, attachmentId: true, sourceContentHash: true } })
  if (version?.id !== input.dossierVersionId || version.id !== document.versionId
    || version.draftRevision !== input.dossierDraftRevision || version.draftRevision !== document.draftRevision
    || version.attachmentId !== document.attachmentId) {
    throw new Error('The dossier changed. Read its current full version before handing this company over.')
  }
  const contentHash = createHash('sha256').update(document.content).digest('hex')
  const token = invocationExecutorToken(context.run.id)
  if (!token) throw new BoardResearchAuthorityError('changed')
  const eventId = await context.prisma.$transaction(async tx => {
    await lockBoardResearchAgent(tx, context.agentId)
    const columnId = await lockTicketColumn(tx, input.ticketId)
    await tx.$queryRaw`SELECT id FROM runs WHERE id = ${context.run.id}::uuid FOR SHARE`
    if (!await tx.run.count({ where: { id: context.run.id, executorToken: token,
      status: 'running', cancelRequestedAt: null } })) throw new BoardResearchAuthorityError('changed')
    const liveEntitlements = await sponsor.consume(tx, { workId, runId: context.run.id })
    const current = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: workId },
      select: { researchReadyEventId: true } })
    if (current.researchReadyEventId) return current.researchReadyEventId
    if (columnId !== source.policy.readyColumnId) {
      throw new Error('Move this ticket to the configured Review column, then explicitly hand the research over.')
    }
    if (await tx.agentTicketWorkEffect.count({ where: { organizationId: source.organizationId,
      agentId: context.agentId, state: { in: ['dispatched', 'unknown'] } } })) {
      throw new Error('A CRM action still has an uncertain result. Keep this company and reconcile that action first.')
    }
    const checklist = await tx.taskChecklist.findUnique({ where: { taskId: input.ticketId },
      include: { steps: { orderBy: { sequence: 'asc' } } } })
    if (!checklist?.steps.length || checklist.steps.some(step => !step.completedAt || !step.result?.trim())) {
      throw new Error('Complete every research Checklist step with its saved evidence before handing this company over.')
    }
    const evidenceIds = [...new Set(input.crmReadbackEffectIds)]
    const reads = await tx.agentTicketWorkEffect.findMany({ where: { id: { in: evidenceIds }, workId,
      authorizationId: source.id, kind: 'read', state: 'observed', resultHash: { not: null } },
    select: { id: true, registryEntryId: true } })
    if (input.crmReferences.some(reference => !evidenceIds.includes(reference.readbackEffectId))) {
      throw new Error('Every CRM record and dossier-link reference must name an observed readback receipt from this company.')
    }
    if (reads.length !== evidenceIds.length) throw new Error('Use observed CRM readback receipts from this company work.')
    for (const read of reads) await sponsor.consume(tx, { workId, runId: context.run.id,
      registryEntryId: read.registryEntryId })
    await tx.$queryRaw`SELECT id FROM knowledge_pages WHERE id = ${input.dossierPageId}::uuid FOR SHARE`
    const saved = await tx.knowledgePageVersion.findFirst({ where: {
      pageId: input.dossierPageId, page: { organizationId: source.organizationId, projectId: source.projectId,
        deletedAt: null, taskId: input.ticketId, ticketLinks: { some: { taskId: input.ticketId } } },
    }, orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }],
    include: { basisScopes: true, disclosureSources: true } })
    if (saved?.id !== version.id || saved.draftRevision !== version.draftRevision
      || saved.attachmentId !== document.attachmentId || saved.sourceContentHash !== version.sourceContentHash) {
      throw new Error('The dossier changed during handoff. Read it again.')
    }
    const folder = await tx.knowledgeSpace.findUniqueOrThrow({ where: { id: readable.space.id },
      include: spaceInclude })
    const humanViewer = await loadSpaceViewer(tx, source.organizationId,
      { actorType: 'user', actorId: sponsor.actorContext.actor.actorId }, { liveEntitlements, teamId: source.teamId })
    const humanDisclosure = await resolveDisclosureViewer(tx, source.organizationId, sponsor.actorContext.actor.actorId,
      { liveEntitlements, teamId: source.teamId, requiredScopes: [
        ...saved.basisScopes,
        ...saved.disclosureSources.map(source => ({ scopeType: 'channel', scopeId: source.sourceChannelId })),
      ] })
    if (!canReadSpace(mapSpace(folder), humanViewer) || !canWriteSpace(mapSpace(folder), humanViewer)
      || !canReadKnowledgePageVersion(saved, humanDisclosure)) throw new BoardResearchAuthorityError('revoked')
    await tx.knowledgePageVersion.update({ where: { id: saved.id }, data: { draftPinned: true } })
    const event = await recordTaskEvent(tx, { taskId: input.ticketId, eventType: 'research_ready',
      scope: { organizationId: source.organizationId, projectId: source.projectId }, payload: {
        by: `agent:${context.agentId}`, origin: { kind: 'agent', agentId: context.agentId, runId: context.run.id },
        workId, authorizationId: source.id, coordinatorAgentId: source.policy.coordinatorAgentId,
        coordinatorTriggerId: source.policy.readyTriggerId, checklistId: checklist.id,
        checklistStepKeys: checklist.steps.map(step => step.key), dossierPageId: input.dossierPageId,
        dossierVersionId: version.id, dossierDraftRevision: version.draftRevision,
        dossierAttachmentId: document.attachmentId,
        dossierTicketLink: { taskId: input.ticketId, pageId: input.dossierPageId }, dossierContentHash: contentHash,
        crmReadbackEffectIds: evidenceIds, crmReferences: input.crmReferences, sourceLinks: input.sourceLinks,
        disposition: input.disposition, reason: input.reason,
      } })
    if (!await endTicketWork(tx, { work, status: 'done', reason: 'research_complete', news: 'post',
      by: `agent:${context.agentId}`, causeEventId: event.id })) throw new Error('Required work criteria are still incomplete.')
    await tx.agentTicketWork.update({ where: { id: workId }, data: { researchReadyEventId: event.id } })
    await enqueueQueueJob(tx, { topic: BOARD_RESEARCH_DISPATCH_TOPIC,
      idempotencyKey: `board-research-ready:${event.id}`, payload: { organizationId: source.organizationId,
        triggerId: work.triggerId, readyEventId: event.id } as Prisma.InputJsonValue })
    return event.id
  })
  return { ...result('ticket_research_ready', `ticketId=${input.ticketId}`,
    `Research handoff saved: eventId=${eventId}, dossierPageId=${input.dossierPageId}, versionId=${version.id}. `
    + 'The coordinator will review this evidence. Nothing has been sent.') }
}
