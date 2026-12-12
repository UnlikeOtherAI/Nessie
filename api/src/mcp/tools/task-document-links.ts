import { AddTaskDocumentLinkSchema, TaskDocumentLinkParamsSchema } from '@nessie/schemas'
import { addTaskDocumentLink, TaskDocumentLinkError, type TaskDocumentLinkContext } from '@nessie/team-admin'

import { taskActorFromContext } from '../../services/task-labels.js'
import { taskReadableBy, taskViewerOf } from '../../services/tasks.js'
import { requireScopes } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { TASK_NOT_REACHABLE } from './boards.js'
import { documentViewer } from './document-access.js'
import { announceTaskActivity } from './task-activity.js'

/**
 * Linking an existing document or folder to a ticket.
 *
 * The same contract as `POST /api/knowledge-base/tasks/:taskId/links`
 * (`api/src/routes/task-document-links.ts`), in the same order: the ticket
 * read gate, the `knowledge_page`/`view` policy, the selected team's document
 * viewer, the shared `addTaskDocumentLink` command, then the content-free
 * `task.activity` event. The section runner has already admitted the selected
 * team and the Projects section. The link and its audit record name the person
 * who approved the credential, and the command writes neither twice.
 *
 * When the board cannot read the document, the command answers
 * `copy_required` and links nothing. Making a copy widens who can read the
 * document, so that choice stays with the person in the ticket dialog; this
 * tool returns their step and announces nothing.
 */

const REFUSALS: Record<TaskDocumentLinkError['code'], string> = {
  NOT_FOUND: TASK_NOT_REACHABLE,
  DOCUMENT_NOT_FOUND: 'Document not found, or not one this account can use.',
  PROJECT_REQUIRED: 'Only a ticket in a project can have linked documents.',
  READ_ONLY: 'This account cannot link documents to this ticket.',
}

const PERSON_STEP = 'People in this ticket’s project cannot read this document, so nothing was linked. To add a copy, '
  + 'open the ticket in Nessie, choose Link document or folder under Documents, pick this document and choose Make a '
  + 'copy. Everyone with access to the project will be able to read the copy, and later changes to the original will '
  + 'not carry over.'

export const taskDocumentLinkTools = (): McpToolDefinition[] => [
  {
    description:
      'Link an existing document or folder to a ticket, as the person who approved this credential. '
      + 'Needs boards_write and documents_read: the person must be able to change the ticket and read the '
      + 'document. Linking changes neither the document nor who can read it. `linked` means the ticket shows '
      + 'the document; linking it again changes nothing. `copy_required` means the ticket’s project cannot read '
      + 'the document: nothing was linked, and `personStep` is what the person does in Nessie to add a copy.',
    inputSchema: { ...TaskDocumentLinkParamsSchema.shape, ...AddTaskDocumentLinkSchema.shape },
    effect: 'write',
    title: 'Link a document to a ticket',
    name: 'nessie_task_document_link_add',
    run: async (context, input) => {
      requireScopes(context.scopes, 'boards_write', 'documents_read')
      const taskId = input.taskId as string
      const pageId = input.pageId as string
      const task = await context.getTask(taskId)
      if (!task) return { code: 'TASK_DOCUMENT_NOT_FOUND', error: TASK_NOT_REACHABLE }
      const actor = taskActorFromContext(context.actorContext, context.taskEventOrigin)
      if (actor.userId === null) return { code: 'TASK_DOCUMENT_NOT_FOUND', error: TASK_NOT_REACHABLE }
      const decision = await context.checkPolicy(context.prisma, context.actorContext, 'knowledge_page', 'view')
      if (!decision.allowed) {
        return { code: 'POLICY_DENIED', error: `Knowledge base access denied: ${decision.reasonCode}` }
      }
      const access = context.knowledge
      if (!access) return { error: 'The knowledge base is not available on this deployment.' }
      const { actor: reader, viewer, error } = await documentViewer(context, access)
      if (!viewer || !reader) return { error }
      const link: TaskDocumentLinkContext = { prisma: context.prisma, provider: access.provider,
        viewer, actor, actorContext: reader,
        isTicketReadable: taskReadableBy(context.prisma, taskViewerOf(reader)) }
      let result
      try {
        result = await addTaskDocumentLink(link, task.id, pageId)
      } catch (error) {
        if (!(error instanceof TaskDocumentLinkError)) throw error
        return { code: `TASK_DOCUMENT_${error.code}`, error: REFUSALS[error.code] }
      }
      if (result.status === 'copy_required') {
        return { status: 'copy_required', linked: false, taskId: task.id, pageId, personStep: PERSON_STEP }
      }
      // The route announces on the ticket's project as it stands after the write.
      const current = await context.prisma.task.findUnique({ where: { id: task.id }, select: { projectId: true } })
      await announceTaskActivity(context, task.id, current?.projectId ?? null, ['documents'])
      return { status: 'linked', linked: true, taskId: task.id, pageId }
    },
  },
]
