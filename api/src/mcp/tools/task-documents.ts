import { listTaskDocumentLinks, TaskDocumentLinkError } from '@nessie/team-admin'

import { taskActorFromContext } from '../../services/task-labels.js'
import { taskReadableBy, taskViewerOf } from '../../services/tasks.js'
import type { McpToolContext } from '../tool-context.js'
import { documentViewer } from './document-access.js'

/** A linked page as `nessie_task_get` names it: enough to open it with `nessie_doc_get`. */
export type TaskDocumentCard = { id: string; title: string; kind: string }

/**
 * The documents linked to a ticket that this person may read, for `nessie_task_get`.
 *
 * The same list read as `GET /api/knowledge-base/tasks/:taskId/links`, behind
 * the same knowledge policy. That route keeps a withheld link as an
 * unavailable row; here a link the person cannot read is left out entirely and
 * not counted, including one that was readable until access to its page or
 * folder changed. When nothing could be read at all the answer says so, rather
 * than reading as a ticket with no documents.
 */
export const readTaskDocuments = async (
  context: McpToolContext, taskId: string,
): Promise<{ documents: TaskDocumentCard[] } | { documentsNotRead: string }> => {
  if (!context.scopes.includes('documents_read')) {
    return { documentsNotRead: 'Linked documents need the documents_read scope.' }
  }
  const access = context.knowledge
  if (!access) return { documentsNotRead: 'The knowledge base is not available on this deployment.' }
  const decision = await context.checkPolicy(context.prisma, context.actorContext, 'knowledge_page', 'view')
  if (!decision.allowed) return { documentsNotRead: `Knowledge base access denied: ${decision.reasonCode}` }
  const admitted = await documentViewer(context, access)
  if (!admitted.viewer) return { documentsNotRead: admitted.error ?? 'Team access could not be verified.' }
  const actor = taskActorFromContext(admitted.actor, context.taskEventOrigin)
  if (actor.userId === null) return { documentsNotRead: 'Linked documents are read for a person.' }
  try {
    const links = await listTaskDocumentLinks({ prisma: context.prisma, provider: access.provider,
      viewer: admitted.viewer, actor, actorContext: admitted.actor,
      isTicketReadable: taskReadableBy(context.prisma, taskViewerOf(admitted.actor)) }, taskId)
    return { documents: links.flatMap(({ page }) => page ? [{ id: page.id, title: page.title, kind: page.kind }] : []) }
  } catch (error) {
    if (!(error instanceof TaskDocumentLinkError)) throw error
    // A ticket outside any project holds no document links.
    return error.code === 'PROJECT_REQUIRED'
      ? { documents: [] }
      : { documentsNotRead: 'Linked documents could not be read for this ticket.' }
  }
}
