import { projectTicketComments, projectTicketAttachments } from '@nessie/team-admin'
import { ticketDisplayViewer } from '../../services/ticket-display-viewer.js'
import { MCP_ATTACHMENT_MAX_BYTES } from '../upload-limit.js'
import { Readable } from 'node:stream'

import { z } from 'zod'
import {
  attributionFromActorContext,
  collectStream,
  FileTooLargeError,
  QuotaExceededError,
} from '@nessie/runtime'
import {
  detectSecrets,
  inlineAttachmentPath,
  TASK_ATTACHMENT_REMOVE_REASON_MAX_CHARS,
  TASK_COMMENT_MAX_CHARS,
  type TaskActivityChanges,
  type TaskAttachmentRecord,
} from '@nessie/schemas'
import { projectOwningTeamId, publishTaskActivity } from '@nessie/team-admin'

import {
  linkTaskAttachments,
  listTaskAttachments,
  removeTaskAttachment,
} from '../../services/task-attachments.js'
import {
  createTaskComment,
  createTaskCommentWriteBack,
  deleteTaskComment,
  listTaskComments,
  updateTaskComment,
} from '../../services/task-comments.js'
import { taskActorFromContext } from '../../services/task-labels.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition, TaskWithOrigin } from '../tool-context.js'
import {
  describeOrigin,
  describeWriteFailure,
  MARKDOWN_NOTE,
  TASK_NOT_REACHABLE,
} from './boards.js'
import { providerName } from './labels.js'

/**
 * A task's comments and files.
 *
 * Every tool re-reads the task through `context.getTask` — the task routes'
 * visibility narrowing, run-derived disclosure included — and then calls the
 * very function the comment and attachment routes call, with the same actor
 * a route builds. So an agent's comment is the granting person's comment,
 * refused, audited and propagated exactly as theirs would be, and it announces
 * itself on the same `task.activity` event so an open dialog refreshes.
 */

export { MCP_ATTACHMENT_MAX_BYTES }
/** The run-context image cap: bytes inlined on read only up to this size. */
export const MCP_ATTACHMENT_INLINE_MAX_BYTES = 4 * 1024 * 1024

const FILE_STORAGE_UNAVAILABLE = 'File storage is not available on this Nessie instance.'

/**
 * The sentence a removed file carries on `nessie_task_attachment_get`: when,
 * by whom (an id — people are never named from storage), and why.
 */
export const removalNote = (removed: NonNullable<TaskAttachmentRecord['removed']>): string => {
  const who = removed.byUserId
    ? `user ${removed.byUserId}${removed.byAgentId ? ` (through agent ${removed.byAgentId})` : ''}`
    : removed.byAgentId
      ? `agent ${removed.byAgentId}`
      : 'someone'
  const reason = removed.reason ? `: ${removed.reason}` : '.'
  return `This file was removed from the task on ${removed.at.slice(0, 10)} by ${who}${reason}`
}

const reachableTask = async (
  context: McpToolContext,
  taskId: string,
): Promise<TaskWithOrigin | null> => context.getTask(taskId)

/**
 * The content-free `task.activity` event the ticket routes publish after a
 * comment, file or document link change, so an open ticket dialog refreshes.
 * `changes` names the parts, as the routes name them.
 */
export const announceTaskActivity = async (
  context: McpToolContext,
  taskId: string,
  projectId: string | null,
  changes: TaskActivityChanges,
): Promise<void> => {
  if (!context.realtime || !projectId) return
  // The ticket's project's team, never the caller's.
  const teamId = await projectOwningTeamId(context.prisma, projectId)
  if (!teamId) return
  await publishTaskActivity(context.realtime, {
    organizationId: context.actorContext.tenant.organizationId,
    taskId,
    projectId,
    teamId,
    changes,
  })
}

/**
 * Why a new comment did not reach the ticket's external system, in words, or
 * null when it did (or the ticket is Nessie's own).
 */
const propagationNote = (task: TaskWithOrigin, propagated: boolean): string | null => {
  const link = task.externalLink
  if (!link || propagated) return null
  const provider = providerName(link.provider)
  return link.writeMode === 'read_write'
    ? `${provider} cannot take comments from Nessie; the comment stays in Nessie.`
    : `This ticket mirrors ${provider} read-only; the comment stays in Nessie.`
}

/** The decoded size of a base64 string, without decoding it. */
const decodedSize = (base64: string): number => {
  const trimmed = base64.replace(/\s/g, '')
  const padding = trimmed.endsWith('==') ? 2 : trimmed.endsWith('=') ? 1 : 0
  return Math.floor((trimmed.length * 3) / 4) - padding
}

const inlinable = (attachment: TaskAttachmentRecord): boolean =>
  (attachment.mime.startsWith('image/') || attachment.mime.startsWith('text/'))
  && Number(attachment.sizeBytes) <= MCP_ATTACHMENT_INLINE_MAX_BYTES

const TaskIdSchema = z.string().uuid()
const CommentBodySchema = z.string().min(1).max(TASK_COMMENT_MAX_CHARS)

export const taskActivityTools = (): McpToolDefinition[] => [
  {
    description:
      "Read a task's comments, oldest first, 50 per page by default (up to "
      + '100). Pass `nextCursor` back as `cursor` for the next page. An author '
      + 'is a person (`userId`), an agent (`agentId`) or a person in an '
      + 'external system (`displayName`); a person is named by id only. '
      + `Comment bodies are Markdown. ${MARKDOWN_NOTE}`,
    inputSchema: {
      cursor: z.string().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      taskId: TaskIdSchema,
    },
    effect: 'read',
    title: 'List ticket comments',
    name: 'nessie_task_comment_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const reader = taskActorFromContext(context.actorContext, undefined, task)
      const result = await listTaskComments(context.prisma, reader, {
        taskId: task.id,
        ...(input.cursor ? { cursor: input.cursor as string } : {}),
        ...(input.limit ? { limit: input.limit as number } : {}),
      })
      if ('error' in result) return describeWriteFailure(result)
      return { ...result, comments: await projectTicketComments(context.prisma, result.comments,
        ticketDisplayViewer(context.prisma, context.actorContext, context.personDisplays)) }
    },
  },
  {
    description:
      'Add a comment to a task, as the person who approved this credential. '
      + 'This comment does not answer an open ticket question or wake the assigned agent. '
      + 'On a task mirrored from an external system with read & write access '
      + 'the comment is posted there too; otherwise it stays in Nessie and the '
      + `result says so (\`propagated: false\`). ${MARKDOWN_NOTE}`,
    inputSchema: {
      body: CommentBodySchema,
      taskId: TaskIdSchema,
    },
    effect: 'write',
    title: 'Comment on a ticket',
    name: 'nessie_task_comment_add',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const result = await createTaskComment(
        context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        { taskId: task.id, body: input.body as string },
        { writeBack: createTaskCommentWriteBack(context.prisma, context.encryptionKeyRing, context.humanAuthority) },
      )
      if ('error' in result) return describeWriteFailure(result)
      await announceTaskActivity(context, task.id, result.projectId, ['comments'])
      const note = propagationNote(task, result.propagated)
      return {
        comment: result.comment,
        origin: describeOrigin(task.externalLink),
        propagated: result.propagated,
        ...(note ? { note } : {}),
      }
    },
  },
  {
    description:
      "Change a comment's text. Only its author can change a comment; on a "
      + 'mirrored task the change is made in the external system first. '
      + `${MARKDOWN_NOTE}`,
    inputSchema: {
      body: CommentBodySchema,
      commentId: z.string().uuid(),
      taskId: TaskIdSchema,
    },
    effect: 'write',
    title: 'Edit a ticket comment',
    name: 'nessie_task_comment_update',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const result = await updateTaskComment(
        context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        { taskId: task.id, commentId: input.commentId as string, body: input.body as string },
        { writeBack: createTaskCommentWriteBack(context.prisma, context.encryptionKeyRing, context.humanAuthority) },
      )
      if ('error' in result) return describeWriteFailure(result)
      await announceTaskActivity(context, task.id, result.projectId, ['comments'])
      return { comment: result.comment }
    },
  },
  {
    description:
      'Delete a comment. Only its author can delete a comment; its files are '
      + 'marked removed and stay downloadable.',
    inputSchema: {
      commentId: z.string().uuid(),
      taskId: TaskIdSchema,
    },
    effect: 'delete',
    title: 'Delete a ticket comment',
    name: 'nessie_task_comment_delete',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const result = await deleteTaskComment(
        context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        { taskId: task.id, commentId: input.commentId as string },
        { writeBack: createTaskCommentWriteBack(context.prisma, context.encryptionKeyRing, context.humanAuthority) },
      )
      if ('error' in result) return describeWriteFailure(result)
      await announceTaskActivity(context, task.id, result.projectId, ['comments', 'files'])
      return { deleted: true }
    },
  },
  {
    description:
      "List a task's files, newest first: files stored in Nessie (with "
      + '`inline: true` when the description or a comment shows it, and '
      + '`removed` — when, by whom, why — once someone removed it; a removed '
      + 'file stays readable) and links to files an external system keeps. '
      + 'Read one with nessie_task_attachment_get.',
    inputSchema: { taskId: TaskIdSchema },
    effect: 'read',
    title: 'List ticket files',
    name: 'nessie_task_attachment_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const result = await listTaskAttachments(
        context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        { taskId: task.id },
      )
      if ('error' in result) return describeWriteFailure(result)
      return { ...result, attachments: await projectTicketAttachments(context.prisma, result.attachments,
        ticketDisplayViewer(context.prisma, context.actorContext, context.personDisplays)) }
    },
  },
  {
    description:
      'Attach a file to a task, sent as base64 (at most 10 MiB decoded). '
      + 'The result carries `markdown`, the reference to paste into the '
      + 'description (nessie_task_update `detail`) or a comment to show an '
      + 'image inline: `![alt](/api/attachments/<attachmentId>)`.',
    inputSchema: {
      contentBase64: z.string().min(1),
      filename: z.string().trim().min(1).max(255),
      mime: z.string().trim().min(1).max(255),
      taskId: TaskIdSchema,
    },
    effect: 'write',
    title: 'Attach a file to a ticket',
    name: 'nessie_task_attachment_add',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      if (!context.fileService) return { error: FILE_STORAGE_UNAVAILABLE }
      const content = input.contentBase64 as string
      if (decodedSize(content) > MCP_ATTACHMENT_MAX_BYTES) {
        return describeWriteFailure({
          error: 'ATTACHMENT_TOO_LARGE',
          detail: 'Files attached through MCP are limited to 10 MiB.',
        })
      }
      const bytes = Buffer.from(content, 'base64')
      if (bytes.byteLength === 0) return { error: 'contentBase64 decoded to zero bytes.' }
      if (bytes.byteLength > MCP_ATTACHMENT_MAX_BYTES) {
        return describeWriteFailure({
          error: 'ATTACHMENT_TOO_LARGE',
          detail: 'Files attached through MCP are limited to 10 MiB.',
        })
      }
      // The upload route's own gate: a credential pasted into a file is
      // stopped before it is stored anywhere a project can read it.
      if (detectSecrets(bytes.toString('utf8')).length > 0) {
        return {
          error: 'A possible credential was found in this file, so it was not stored.',
          retryable: false,
        }
      }

      const actor = taskActorFromContext(context.actorContext, context.taskEventOrigin, task)
      const attribution = attributionFromActorContext(context.actorContext)
      let attachmentId: string
      try {
        const { attachment } = await context.fileService.store({
          attribution,
          organizationId: actor.organizationId,
          uploaderId: actor.userId,
          filename: input.filename as string,
          mime: input.mime as string,
          body: Readable.from(bytes),
        })
        attachmentId = attachment.id
      } catch (error) {
        if (error instanceof QuotaExceededError || error instanceof FileTooLargeError) {
          return { error: error.message, retryable: false }
        }
        throw error
      }
      // Linked through the task's own door, so it is audited and counted as
      // a person's upload would be — an agent has no composer to stage into,
      // so its file joins the task the moment it exists.
      const linked = await linkTaskAttachments(context.prisma, actor, {
        taskId: task.id,
        attachmentIds: [attachmentId],
      })
      const attachment = 'error' in linked ? undefined : linked.attachments[0]
      if (!attachment) {
        await context.fileService.delete(attachmentId, actor.organizationId, attribution,
          undefined, { onlyUnreferenced: true })
        return { error: TASK_NOT_REACHABLE }
      }
      await announceTaskActivity(context, task.id, 'error' in linked ? null : linked.projectId, ['files'])
      const alt = attachment.filename.replace(/[[\]]/g, '')
      return { attachment, markdown: `![${alt}](${inlineAttachmentPath(attachment.id)})` }
    },
  },
  {
    description:
      "Read one of a task's files. Images and text files up to 4 MiB come back "
      + 'as `contentBase64`; anything else returns its details only, and a '
      + 'person can download it from the task in Nessie. A removed file is '
      + 'still readable, with a `note` saying who removed it and why.',
    inputSchema: {
      attachmentId: z.string().uuid(),
      taskId: TaskIdSchema,
    },
    effect: 'read',
    title: 'Read a ticket file',
    name: 'nessie_task_attachment_get',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const listed = await listTaskAttachments(
        context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        { taskId: task.id },
      )
      if ('error' in listed) return describeWriteFailure(listed)
      const visibleFiles = await projectTicketAttachments(context.prisma, listed.attachments,
        ticketDisplayViewer(context.prisma, context.actorContext, context.personDisplays))
      const attachment = visibleFiles.find((candidate) => candidate.id === input.attachmentId)
      if (!attachment) return describeWriteFailure({ error: 'ATTACHMENT_NOT_ON_TASK' })
      if (attachment.kind === 'link') {
        return { attachment, note: 'This file is kept by an external system; `downloadPath` is its link.' }
      }
      if (!inlinable(attachment)) {
        return {
          attachment,
          note: [
            ...(attachment.removed ? [removalNote(attachment.removed)] : []),
            'Only images and text files up to 4 MiB are returned through MCP. '
              + 'A person can download this one from the task in Nessie.',
          ].join(' '),
        }
      }
      if (!context.fileService) return { attachment, error: FILE_STORAGE_UNAVAILABLE }
      const opened = await context.fileService.openStream(
        attachment.id,
        context.actorContext.tenant.organizationId,
      )
      if (!opened) return { attachment, error: 'The stored bytes of this file are missing.' }
      const bytes = await collectStream(opened.stream)
      return {
        attachment,
        contentBase64: bytes.toString('base64'),
        ...(attachment.removed ? { note: removalNote(attachment.removed) } : {}),
      }
    },
  },
  {
    description:
      'Mark a file on a task as removed. It stays downloadable and the list '
      + 'shows who removed it and why; give a reason when you have one.',
    inputSchema: {
      attachmentId: z.string().uuid(),
      reason: z.string().trim().max(TASK_ATTACHMENT_REMOVE_REASON_MAX_CHARS).optional(),
      taskId: TaskIdSchema,
    },
    effect: 'delete',
    title: 'Remove a ticket file',
    name: 'nessie_task_attachment_remove',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const task = await reachableTask(context, input.taskId as string)
      if (!task) return { error: TASK_NOT_REACHABLE }
      const result = await removeTaskAttachment(
        context.prisma,
        taskActorFromContext(context.actorContext, context.taskEventOrigin, task),
        {
          taskId: task.id,
          attachmentId: input.attachmentId as string,
          reason: (input.reason as string | undefined) ?? null,
        },
      )
      if ('error' in result) return describeWriteFailure(result)
      await announceTaskActivity(context, task.id, result.projectId, ['files'])
      return { removed: true, attachment: result.attachment }
    },
  },
]
