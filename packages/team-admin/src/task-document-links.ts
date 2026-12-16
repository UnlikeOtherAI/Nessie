import { Prisma, type PrismaClient } from '@prisma/client'
import {
  allKnowledgePageVersionsReadable, canReadSpace, canWriteSpace, collectTransferSubtree,
  ensureProjectDocumentsSpace, findTransferBasisRefusal, isSpaceInViewerTeam,
  loadTransferSpaceScope, viewerHoldsPageShare,
  type KnowledgePageRecord, type KnowledgeProvider, type SpaceViewer,
} from '@nessie/knowledge'
import { canModifyProject } from './resource-authority.js'
import { findAccessibleTask, isUuid, personReadableTaskWhere, type PersonTaskActor } from './task-access.js'
import {
  DocumentLinkedTicketsCursorSchema,
  type AddTaskDocumentLinkResult, type AuthorizedActionContext, type TaskLinkedDocument,
} from '@nessie/schemas'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { TicketReadable } from './task-hierarchy-reads.js'

export const TASK_DOCUMENT_COPY_STEP = 'People in this ticket’s project cannot read this document, so nothing was linked. To add a copy, '
  + 'open the ticket in Nessie, choose Link document or folder under Documents, pick this document and choose Make a '
  + 'copy. Everyone with access to the project will be able to read the copy, and later changes to the original will '
  + 'not carry over.'

export class TaskDocumentLinkError extends Error {
  constructor(readonly code: 'NOT_FOUND' | 'PROJECT_REQUIRED' | 'READ_ONLY' | 'DOCUMENT_NOT_FOUND') {
    super(code)
  }
}

export type TaskDocumentLinkContext = {
  prisma: PrismaClient
  provider: KnowledgeProvider
  viewer: SpaceViewer
  /** Pin a previously authorised destination across a concurrent ticket move. */
  expectedProjectId?: string
  /** Shared callers must not prepare a copy destination for a private source. */
  requireBoardReadableSource?: boolean
  actor: PersonTaskActor
  actorContext: AuthorizedActionContext
  /** Additional viewer rule (e.g. run-derived disclosure) applied to every ticket before projection or paging. */
  isTicketReadable?: TicketReadable
}

const requireTask = async (context: TaskDocumentLinkContext, taskId: string, write = false) => {
  const { prisma, actor, viewer } = context
  const task = await findAccessibleTask(prisma, actor, taskId)
  if (!task || !viewer.baseEntitled) throw new TaskDocumentLinkError('NOT_FOUND')
  if (context.isTicketReadable && !(await context.isTicketReadable(task))) {
    throw new TaskDocumentLinkError('NOT_FOUND')
  }
  if (!task.projectId) throw new TaskDocumentLinkError('PROJECT_REQUIRED')
  if (context.expectedProjectId && task.projectId !== context.expectedProjectId) {
    throw new TaskDocumentLinkError('NOT_FOUND')
  }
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

const ticketsCursor = (row: { createdAt: Date; taskId: string }) => `${row.createdAt.toISOString()}_${row.taskId}`

const afterCursor = (after: string | null | undefined): Prisma.TaskDocumentLinkWhereInput => {
  if (!after) return {}
  const at = new Date(after.slice(0, 24))
  const taskId = after.slice(25)
  return { OR: [{ createdAt: { lt: at } }, { createdAt: at, taskId: { lt: taskId } }] }
}

/** One admitted linking ticket and the position the page after it starts from. */
export type DocumentLinkedTicketRow = { taskId: string; position: string }

/**
 * The tickets that link a page, newest link first, for a person reading the
 * page: at most `take` of them, after a position this read handed out. The
 * ticket side's rules hold in this direction: the person reads the page as
 * `listTaskDocumentLinks` requires, reads the ticket through
 * `findAccessibleTask`'s predicate inside the selected team, and the ticket's
 * board audience reads the page and its current folder descendants. Every rule
 * is decided before ordering and the limit, so a ticket the person may not open
 * is neither shown nor counted, and a caller that asks for one more than it
 * shows learns of more only from another readable one.
 */
export const readDocumentLinkedTicketRows = async (
  context: TaskDocumentLinkContext, pageId: string, query: { take: number; after: string | null },
): Promise<DocumentLinkedTicketRow[]> => {
  const { prisma, actor, viewer } = context
  // Missing, unreadable and another team's pages answer alike.
  if (!viewer.baseEntitled || !viewer.team || !isUuid(pageId)) throw new TaskDocumentLinkError('DOCUMENT_NOT_FOUND')
  const source = await readablePage(context, pageId)
  if (!source) throw new TaskDocumentLinkError('DOCUMENT_NOT_FOUND')
  if (query.after !== null && !DocumentLinkedTicketsCursorSchema.safeParse(query.after).success) return []
  const readable: Prisma.TaskWhereInput = { AND: [
    await personReadableTaskWhere(prisma, actor),
    { projectId: { in: [...viewer.team.projectIds] } },
  ] }
  // The board rule depends only on the ticket's project, so it is asked once
  // per project the person's readable linking tickets are in.
  const projects = await prisma.task.findMany({
    where: { AND: [readable, { documentLinks: { some: { pageId } } }] },
    distinct: ['projectId'], select: { projectId: true },
  })
  const admitted: string[] = []
  for (const { projectId } of projects) {
    if (projectId && await boardCanRead(context, projectId, source.page, boardViewerFor(context, projectId))) {
      admitted.push(projectId)
    }
  }
  if (admitted.length === 0 || query.take <= 0) return []
  const batchSize = Math.min(Math.max(query.take * 2, 20), 200)
  const result: DocumentLinkedTicketRow[] = []
  let cursor = query.after
  for (;;) {
    const batch = await prisma.taskDocumentLink.findMany({
      where: { AND: [{ pageId, task: { AND: [readable, { projectId: { in: admitted } }] } }, afterCursor(cursor)] },
      orderBy: [{ createdAt: 'desc' }, { taskId: 'desc' }],
      take: batchSize,
      select: { createdAt: true, taskId: true, task: { select: { id: true, runId: true } } },
    })
    if (batch.length === 0) break
    for (const row of batch) {
      if (!context.isTicketReadable || await context.isTicketReadable(row.task)) {
        result.push({ taskId: row.taskId, position: ticketsCursor(row) })
        if (result.length >= query.take) return result
      }
    }
    if (batch.length < batchSize) break
    cursor = ticketsCursor(batch[batch.length - 1]!)
  }
  return result
}

/** The page itself, for the related read's seed: the same read that gates the rows above. */
export const documentIsReadable = async (context: TaskDocumentLinkContext, pageId: string): Promise<boolean> =>
  Boolean(context.viewer.baseEntitled && context.viewer.team && isUuid(pageId) && await readablePage(context, pageId))

export const addTaskDocumentLink = async (
  context: TaskDocumentLinkContext, taskId: string, pageId: string,
): Promise<AddTaskDocumentLinkResult> => {
  const task = await requireTask(context, taskId, true)
  const source = await readablePage(context, pageId)
  if (!source) throw new TaskDocumentLinkError('DOCUMENT_NOT_FOUND')
  const audience = await boardViewerFor(context, task.projectId)
  if (!(await boardCanRead(context, task.projectId, source.page, audience))) {
    if (context.requireBoardReadableSource) throw new TaskDocumentLinkError('DOCUMENT_NOT_FOUND')
    const { spaceId } = await ensureProjectDocumentsSpace(context.prisma, {
      organizationId: context.actor.organizationId, projectId: task.projectId, actorId: context.actor.userId,
    })
    const space = await context.provider.getSpace(context.actor.organizationId, spaceId)
    if (!space || !canWriteSpace(space, context.viewer)) throw new TaskDocumentLinkError('READ_ONLY')
    return { status: 'copy_required', destination: { spaceId, parentPageId: null, taskId: task.id } }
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
      outcome: 'success', metadata: { documentLinked: pageId,
        ...(context.actor.origin?.kind === 'agent' ? { origin: context.actor.origin } : {}) },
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
