import { AddTaskDocumentLinkSchema } from '@nessie/schemas'
import {
  addTaskDocumentLink, checkPolicy, listTaskDocumentLinks, TASK_DOCUMENT_COPY_STEP,
  TaskDocumentLinkError, type TaskDocumentLinkContext,
} from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember, type ActingMember } from './access.js'
import { resolveKnowledgeAccessViewers } from './knowledge-access-viewers.js'
import { createWorkerKnowledgeProvider } from './knowledge-provider.js'
import { announceTicketActivity, ticketActorFor } from './ticket-comments.js'
import {
  assertProjectWriteDestination, canTicketMemberReadRunDerived, IdSchema, projectTicketFor,
  recordProjectRead, result, ticketAudienceUserIds,
} from './ticket-context.js'

const Input = AddTaskDocumentLinkSchema.extend({ ticketId: IdSchema })
const UNAVAILABLE = 'Nothing was linked. A person can open Documents on the ticket to link or copy a document they can access.'

const documentLinkContext = async (
  context: BuiltinToolRuntimeContext, member: ActingMember, projectId: string,
): Promise<TaskDocumentLinkContext | null> => {
  const actor = ticketActorFor(context, member)
  if (actor.userId === null) return null
  const policy = await checkPolicy(context.prisma, member.actorContext, 'knowledge_page', 'view')
  if (!policy.allowed) return null
  const { viewer, disclosureViewer } = await resolveKnowledgeAccessViewers(context)
  return {
    prisma: context.prisma, provider: createWorkerKnowledgeProvider(context),
    actor, actorContext: member.actorContext, viewer: { ...viewer, disclosureViewer },
    expectedProjectId: projectId,
    requireBoardReadableSource: context.agentKind === 'shared',
    isTicketReadable: task => canTicketMemberReadRunDerived(context, member, task.runId),
  }
}

// A new conversation can follow a project-visible link. Return only board
// references, never unavailable ids, titles, version history or private text.
export const linkedDocumentLines = async (
  context: BuiltinToolRuntimeContext, member: ActingMember, ticketId: string, projectId: string,
): Promise<string[]> => {
  const existing = await context.prisma.taskDocumentLink.findFirst({
    where: { taskId: ticketId }, select: { taskId: true },
  })
  if (!existing) return []
  const access = await documentLinkContext(context, member, projectId)
  if (!access) return []
  try {
    const links = await listTaskDocumentLinks(access, ticketId)
    return links.flatMap(({ page }) => page ? [`Linked document: pageId=${page.id} kind=${page.kind}`] : [])
  } catch (error) {
    if (error instanceof TaskDocumentLinkError) return []
    throw error
  }
}

/** The command checks both the requesting reader and the whole board audience.
 * Never return document metadata or automatically widen access by copying. */
export const runTicketDocumentLinkAddTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId, pageId } = Input.parse(input)
  const member = await resolveActingMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  const projectId = ticket.projectId!
  const access = await documentLinkContext(context, member, projectId)
  if (!access) throw new Error('Document access denied. Nothing was linked.')
  recordProjectRead(context, member, projectId)
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId, projectId, taskUserIds: ticketAudienceUserIds(ticket),
  })
  const summary = `ticketId=${ticketId} pageId=${pageId}`
  let link
  try {
    link = await addTaskDocumentLink(access, ticketId, pageId)
  } catch (error) {
    if (!(error instanceof TaskDocumentLinkError)) throw error
    if (context.agentKind === 'shared') throw new Error(UNAVAILABLE)
    if (error.code === 'DOCUMENT_NOT_FOUND') throw new Error('Document unavailable. Nothing was linked.')
    if (error.code === 'READ_ONLY') throw new Error('You cannot link documents here. Nothing was linked.')
    throw new Error('Project ticket unavailable. Nothing was linked.')
  }
  if (link.status === 'copy_required') {
    if (context.agentKind === 'shared') throw new Error(UNAVAILABLE)
    return result('ticket_document_link_add', summary, JSON.stringify({
      status: link.status, linked: false, personStep: TASK_DOCUMENT_COPY_STEP,
    }))
  }
  await announceTicketActivity(context, {
    organizationId: member.organizationId, taskId: ticketId, projectId, changes: ['documents'],
  })
  return result('ticket_document_link_add', summary, JSON.stringify({ status: link.status, linked: true, ticketId, pageId }))
}
