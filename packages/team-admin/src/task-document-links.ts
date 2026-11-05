import { Prisma, type PrismaClient } from '@prisma/client'
import {
  allKnowledgePageVersionsReadable, canReadSpace, canWriteSpace, collectTransferSubtree,
  ensureProjectDocumentsSpace, ensureTaskFolder, findTransferBasisRefusal, isSpaceInViewerTeam,
  loadTransferSpaceScope, viewerHoldsPageShare,
  type KnowledgePageRecord, type KnowledgeProvider, type SpaceViewer,
} from '@nessie/knowledge'
import { canModifyProject } from './resource-authority.js'
import { findAccessibleTask, type PersonTaskActor } from './task-access.js'
import type { AddTaskDocumentLinkResult, AuthorizedActionContext, TaskLinkedDocument } from '@nessie/schemas'
import { writeAuditEntryInTransaction } from '@nessie/db'

export class TaskDocumentLinkError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'PROJECT_REQUIRED' | 'READ_ONLY' | 'DOCUMENT_NOT_FOUND') {
    super(code)
  }
}

export type TaskDocumentLinkContext = {
  prisma: PrismaClient
  provider: KnowledgeProvider
  viewer: SpaceViewer
  actor: PersonTaskActor
  actorContext: AuthorizedActionContext
}

const requireTask = async (context: TaskDocumentLinkContext, taskId: string, write = false) => {
  const { prisma, actor, viewer } = context
  const task = await findAccessibleTask(prisma, actor, taskId)
  if (!task || !viewer.baseEntitled) throw new TaskDocumentLinkError('NOT_FOUND')
  if (!task.projectId) throw new TaskDocumentLinkError('PROJECT_REQUIRED')
  if (!viewer.team?.projectIds.has(task.projectId)) throw new TaskDocumentLinkError('NOT_FOUND')
  if (write && !(await canModifyProject(prisma, actor, task.projectId))) {
    throw new TaskDocumentLinkError('READ_ONLY')
  }
  return { ...task, projectId: task.projectId }
}

/** Use the existing space predicate with the projects every board reader can reach.
 * Personal grants, creator privileges and the caller's other projects are absent.
 */
export const boardDocumentViewer = (viewer: SpaceViewer, projectIds: Iterable<string>): SpaceViewer => ({
  team: viewer.team, baseEntitled: viewer.baseEntitled, bypass: false,
  organizationRole: null, uoaMembershipVerified: viewer.uoaMembershipVerified,
  userId: null, projectIds: new Set(projectIds), visibleAgentIds: new Set(),
})

const boardViewerFor = (context: TaskDocumentLinkContext, projectId: string) =>
  boardDocumentViewer(context.viewer, [projectId])

const readablePage = async (context: TaskDocumentLinkContext, pageId: string) => {
  const { provider, actor, viewer, prisma } = context
  const page = await provider.getPage(actor.organizationId, pageId)
  if (!page || page.deletedAt || page.status === 'archived') return null
  const space = await provider.getSpace(actor.organizationId, page.spaceId)
  if (!space || !isSpaceInViewerTeam(space, viewer)) return null
  if (!canReadSpace(space, viewer) && !(await viewerHoldsPageShare(prisma, {
    organizationId: actor.organizationId, actorType: 'user', page, viewer, minimum: 'view',
  }))) return null
  if (!(await allKnowledgePageVersionsReadable(provider, page, viewer.disclosureViewer ?? null))) return null
  return { page, space }
}

const boardCanRead = async (
  context: TaskDocumentLinkContext, projectId: string, page: KnowledgePageRecord, audience: SpaceViewer,
) => {
  const space = await context.provider.getSpace(context.actor.organizationId, page.spaceId)
  if (!space || !canReadSpace(space, audience)) return false
  const nodes = await collectTransferSubtree(context.prisma, {
    organizationId: context.actor.organizationId, pageIds: [page.id],
  })
  // A folder link is live; every read checks the current descendants and version sources.
  if (nodes.some((node) => node.spaceId !== space.id)) return false
  const scope = await loadTransferSpaceScope(context.prisma, context.actor.organizationId, space.id)
  if (!scope) return false
  return !(await findTransferBasisRefusal(context.prisma, {
    organizationId: context.actor.organizationId, pageIds: nodes.map((node) => node.id),
    targetSpace: { ...scope, projectId, visibility: 'project', ownerAgentId: null,
      userId: null, channelId: null, privateToAgentId: null },
  }))
}

export const listTaskDocumentLinks = async (
  context: TaskDocumentLinkContext, taskId: string,
): Promise<TaskLinkedDocument[]> => {
  const task = await requireTask(context, taskId)
  const audience = await boardViewerFor(context, task.projectId)
  const links = await context.prisma.taskDocumentLink.findMany({
    where: { taskId }, orderBy: [{ createdAt: 'asc' }, { pageId: 'asc' }],
  })
  return Promise.all(links.map(async (link) => {
    const source = await readablePage(context, link.pageId)
    const page = source && await boardCanRead(context, task.projectId, source.page, audience) ? source.page : null
    return { pageId: link.pageId, page: page ? {
      id: page.id, spaceId: page.spaceId, projectId: page.projectId, title: page.title, kind: page.kind,
    } : null }
  }))
}

export const addTaskDocumentLink = async (
  context: TaskDocumentLinkContext, taskId: string, pageId: string,
): Promise<AddTaskDocumentLinkResult> => {
  const task = await requireTask(context, taskId, true)
  const source = await readablePage(context, pageId)
  if (!source) throw new TaskDocumentLinkError('DOCUMENT_NOT_FOUND')
  const audience = await boardViewerFor(context, task.projectId)
  if (!(await boardCanRead(context, task.projectId, source.page, audience))) {
    const { spaceId } = await ensureProjectDocumentsSpace(context.prisma, {
      organizationId: context.actor.organizationId, projectId: task.projectId, actorId: context.actor.userId,
    })
    const space = await context.provider.getSpace(context.actor.organizationId, spaceId)
    if (!space || !canWriteSpace(space, context.viewer)) throw new TaskDocumentLinkError('READ_ONLY')
    const ticket = await context.prisma.task.findUniqueOrThrow({ where: { id: task.id }, select: { title: true } })
    const parentPageId = await ensureTaskFolder(context.prisma, context.provider, {
      organizationId: context.actor.organizationId, projectId: task.projectId, spaceId,
      task: { id: task.id, title: ticket.title }, actorId: context.actor.userId, authorType: 'user',
    })
    return { status: 'copy_required', destination: { spaceId, parentPageId } }
  }
  await context.prisma.$transaction(async (tx) => {
    // Task moves and link changes serialize on the task; readers still recheck current scope.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ${task.id}::uuid FOR UPDATE`)
    const current = await tx.task.findUnique({ where: { id: task.id }, select: { projectId: true } })
    if (current?.projectId !== task.projectId) throw new TaskDocumentLinkError('NOT_FOUND')
    const added = await tx.taskDocumentLink.createMany({
      data: { taskId, pageId, createdBy: context.actor.userId }, skipDuplicates: true,
    })
    if (added.count) await writeAuditEntryInTransaction(tx, {
      organizationId: context.actor.organizationId, projectId: task.projectId, teamId: context.actor.teamId,
      actorType: 'user', actorId: context.actor.userId, requestId: context.actorContext.actionContext.requestId,
      action: 'kb.page.ticket_linked', resourceType: 'task', resourceId: taskId,
      outcome: 'success', metadata: { documentLinked: pageId },
    })
  })
  return { status: 'linked' }
}

export const removeTaskDocumentLink = async (
  context: TaskDocumentLinkContext, taskId: string, pageId: string,
): Promise<void> => {
  const task = await requireTask(context, taskId, true)
  await context.prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM tasks WHERE id = ${task.id}::uuid FOR UPDATE`)
    const current = await tx.task.findUnique({ where: { id: task.id }, select: { projectId: true } })
    if (current?.projectId !== task.projectId) throw new TaskDocumentLinkError('NOT_FOUND')
    const removed = await tx.taskDocumentLink.deleteMany({ where: { taskId, pageId } })
    if (removed.count) await writeAuditEntryInTransaction(tx, {
      organizationId: context.actor.organizationId, projectId: task.projectId, teamId: context.actor.teamId,
      actorType: 'user', actorId: context.actor.userId, requestId: context.actorContext.actionContext.requestId,
      action: 'kb.page.ticket_unlinked', resourceType: 'task', resourceId: taskId,
      outcome: 'success', metadata: { documentUnlinked: pageId },
    })
  })
}
