import { throwTicketTransitionError } from './ticket-transition-errors.js'
import { ticketLineFor } from './ticket-display.js'
import { assertPrivateTicketMoveColumn } from './private-ticket-authority.js'
import {
  archiveProjectDoneTasks,
  assignProjectTask,
  createProjectTask,
  prepareProjectTaskAssignmentAttention,
  createBoardSourceWriteBack,
  moveProjectTaskToColumn,
  setProjectTaskIteration,
  transitionProjectTask,
  updateProjectTask,
} from '@nessie/team-admin'
import { TaskLabelIdsSchema } from '@nessie/schemas'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { resolveTicketMember } from './ticket-member.js'
import { ticketEventAuthorFor } from './ticket-comments.js'
import { parentReadableFor } from './ticket-hierarchy-lines.js'
import {
  throwIfHierarchyRefused,
  throwIfLabelRefused,
  throwIfSourceRefused,
  throwIfTypeRefused,
  throwTaskCreateRefusal,
} from './ticket-refusals.js'
import {
  assertProjectWriteDestination,
  IdSchema,
  PrioritySchema,
  TicketStatusSchema,
  projectFor,
  projectTicketFor,
  result,
  ticketProjectIdFor,
} from './ticket-context.js'

const writeBackFor = (context: BuiltinToolRuntimeContext) =>
  context.boardSourceEncryptionSecret
    ? createBoardSourceWriteBack({
        prisma: context.prisma,
        encryptionSecret: context.boardSourceEncryptionSecret,
      })
    : undefined

const CreateInput = z.object({
  projectId: IdSchema.optional(),
  /** From `ticket_board_read`; absent lands the card on the default board. */
  boardId: IdSchema.optional(),
  title: z.string().trim().min(1),
  purpose: z.string().optional(),
  detail: z.string().optional(),
  priority: PrioritySchema.optional(),
  dueDate: z.coerce.date().optional(),
  assigneeUserId: IdSchema.optional(),
  assigneeAgentId: IdSchema.optional(),
  labelIds: TaskLabelIdsSchema.optional(),
  /** A type of the board the ticket lands on, from ticket_board_read. */
  typeId: IdSchema.optional(),
  /** An open epic of the board the ticket lands on. */
  parentTicketId: IdSchema.optional(),
})

export const runTicketCreateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { parentTicketId, ...parsed } = CreateInput.parse(input)
  const args = { ...parsed, projectId: ticketProjectIdFor(context, parsed.projectId) }
  const member = await resolveActingMember(context)
  await projectFor(context, member, args.projectId)
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId,
    projectId: args.projectId,
    taskUserIds: [args.assigneeUserId ?? null],
  })
  const created = await createProjectTask(context.prisma, {
    ...args,
    actorContext: member.actorContext,
    organizationId: member.organizationId,
    // A projectless ticket is in the run's team, like everything the run reads.
    teamId: member.teamId,
    createdByUserId: member.userId,
    parentTaskId: parentTicketId,
    parentReadable: parentReadableFor(context, member),
    prepareAssignmentAttention: (assigneeUserId) => prepareProjectTaskAssignmentAttention(
      context.prisma, member.actorContext, assigneeUserId,
    ),
    ...ticketEventAuthorFor(context),
    ...(context.modelClient
      ? {
          embedding: {
            model: context.modelClient.embeddingModel,
            ...(member.actorContext.actionContext.uoaIdentity
              ? {
                  origin: {
                    userId: member.userId,
                    uoaIdentity: member.actorContext.actionContext.uoaIdentity,
                  },
                }
              : {}),
          },
        }
      : {}),
  })
  if ('error' in created) return throwTaskCreateRefusal(created)
  return result(
    'ticket_create',
    `projectId=${args.projectId} title="${args.title}"`,
    `Created ticket\n${await ticketLineFor(context, member, created)}`,
  )
}

const UpdateInput = z.object({
  ticketId: IdSchema,
  title: z.string().trim().min(1).optional(),
  purpose: z.string().nullable().optional(),
  detail: z.string().nullable().optional(),
  priority: PrioritySchema.optional(),
  dueDate: z.coerce.date().nullable().optional(),
  storyPoints: z.number().int().min(0).nullable().optional(),
  fieldValues: z.record(z.string(), z.unknown()).optional(),
  labelIds: TaskLabelIdsSchema.optional(),
  /** A type of the ticket's board; null clears it. */
  typeId: IdSchema.nullable().optional(),
  /** An epic of the ticket's board; null takes it out of its epic. */
  parentTicketId: IdSchema.nullable().optional(),
})

export const runTicketUpdateTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const { ticketId, parentTicketId, ...rest } = UpdateInput.parse(input)
  const fields = { ...rest, ...(parentTicketId === undefined ? {} : { parentTaskId: parentTicketId }) }
  if (Object.keys(fields).length === 0) {
    throw new Error('Provide at least one ticket field to update.')
  }
  const member = await resolveTicketMember(context)
  const ticket = await projectTicketFor(context, member, ticketId)
  await assertProjectWriteDestination(context, {
    organizationId: member.organizationId,
    projectId: ticket.projectId!,
    taskUserIds: [ticket.assigneeUserId, ticket.ownerUserId],
  })
  const updated = await updateProjectTask(
    context.prisma,
    {
      taskId: ticketId,
      organizationId: member.organizationId,
      fields,
      actorId: member.userId,
      actorContext: member.actorContext,
      parentReadable: parentReadableFor(context, member),
      ...ticketEventAuthorFor(context),
      ...(context.modelClient
        ? {
            embedding: {
              model: context.modelClient.embeddingModel,
              ...(member.userId && member.actorContext.actionContext.uoaIdentity
                ? {
                    origin: {
                      userId: member.userId,
                      uoaIdentity: member.actorContext.actionContext.uoaIdentity,
                    },
                  }
                : {}),
            },
          }
        : {}),
    },
    writeBackFor(context),
  )
  if ('error' in updated) {
    throwIfSourceRefused(updated)
    throwIfLabelRefused(updated)
    throwIfTypeRefused(updated)
    throwIfHierarchyRefused(updated)
    // A refused custom field says which one and why, so the model can correct
    // it rather than retry the same value.
    if (updated.error === 'FIELD_UNKNOWN') {
      throw new Error(
        'That field is not defined on this project. Read ticket_fields_read first.',
      )
    }
    if (updated.error === 'FIELD_VALUE_INVALID') {
      throw new Error(`Field value refused: ${updated.reason}`)
    }
    throw new Error('Ticket not found.')
  }
  return result('ticket_update', `ticketId=${ticketId}`, `Updated ticket\n${await ticketLineFor(context, member, updated)}`)
}

const AssignInput = z.object({
  ticketId: IdSchema,
  assigneeUserId: IdSchema.optional(),
  assigneeAgentId: IdSchema.optional(),
})

export const runTicketAssignTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AssignInput.parse(input)
  const member = await resolveActingMember(context)
  await projectTicketFor(context, member, args.ticketId)
  const assigned = await assignProjectTask(
    context.prisma,
    {
      taskId: args.ticketId,
      assigneeUserId: args.assigneeUserId,
      assigneeAgentId: args.assigneeAgentId,
      organizationId: member.organizationId,
      actorContext: member.actorContext,
      prepareAssignmentAttention: (assigneeUserId) => prepareProjectTaskAssignmentAttention(
        context.prisma, member.actorContext, assigneeUserId,
      ),
      ...ticketEventAuthorFor(context),
    },
    writeBackFor(context),
  )
  if ('error' in assigned) {
    throwIfSourceRefused(assigned)
    throw new Error(assigned.error === 'NOT_FOUND' ? 'Ticket not found.' : 'Assignee is not available to you.')
  }
  return result(
    'ticket_assign',
    `ticketId=${args.ticketId}`,
    `Assigned ticket\n${await ticketLineFor(context, member, assigned)}`,
  )
}

const MoveInput = z.object({
  ticketId: IdSchema,
  columnId: IdSchema,
  position: z.number().int().min(0).optional(),
})

export const runTicketMoveTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = MoveInput.parse(input)
  await assertPrivateTicketMoveColumn(context, args.columnId)
  const member = await resolveTicketMember(context)
  await projectTicketFor(context, member, args.ticketId)
  const moved = await moveProjectTaskToColumn(
    context.prisma,
    {
      taskId: args.ticketId,
      columnId: args.columnId,
      position: args.position,
      organizationId: member.organizationId,
      actorId: member.userId,
      actorContext: member.actorContext,
      ...ticketEventAuthorFor(context),
    },
    writeBackFor(context),
  )
  if ('error' in moved) {
    throwIfSourceRefused(moved)
    throwIfHierarchyRefused(moved, { moving: true })
    if (moved.error === 'COLUMN_NOT_FOUND') {
      throw new Error('Column not found in this ticket’s project. Read the board first.')
    }
    if (moved.error === 'INVALID_TRANSITION') {
      throw new Error(`Cannot move this ticket from ${moved.from ?? 'its current status'} into that column.`)
    }
    throw new Error('Ticket not found.')
  }
  return result('ticket_move',
    `ticketId=${args.ticketId} columnId=${args.columnId}`,
    `Moved ticket\n${await ticketLineFor(context, member, moved)}${moved.leftEpicId ? `\nIt left its epic (ticketId=${moved.leftEpicId}), which stays on its own board.` : ''}`,
  )
}

const TransitionInput = z.object({ ticketId: IdSchema, status: TicketStatusSchema })

export const runTicketTransitionTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = TransitionInput.parse(input)
  const member = await resolveTicketMember(context)
  await projectTicketFor(context, member, args.ticketId)
  const changed = await transitionProjectTask(context.prisma, {
    taskId: args.ticketId,
    status: args.status,
    organizationId: member.organizationId,
    actorId: member.userId,
    ...ticketEventAuthorFor(context),
  })
  if ('error' in changed) return throwTicketTransitionError(changed, args.status)
  return result(
    'ticket_transition',
    `ticketId=${args.ticketId} status=${args.status}`,
    `Changed ticket status\n${await ticketLineFor(context, member, changed)}`,
  )
}

const IterationInput = z.object({ ticketId: IdSchema, iterationId: IdSchema.nullable() })

export const runTicketIterationSetTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = IterationInput.parse(input)
  const member = await resolveActingMember(context)
  await projectTicketFor(context, member, args.ticketId)
  const updated = await setProjectTaskIteration(context.prisma, {
    taskId: args.ticketId,
    organizationId: member.organizationId,
    iterationId: args.iterationId,
  })
  if ('error' in updated) {
    throwIfHierarchyRefused(updated)
    throw new Error(updated.error === 'ITERATION_NOT_FOUND'
      ? 'Iteration not found in this ticket’s project.'
      : 'Ticket not found.')
  }
  return result(
    'ticket_iteration_set',
    `ticketId=${args.ticketId}`,
    `Updated ticket iteration\n${await ticketLineFor(context, member, updated)}`,
  )
}

const ArchiveInput = z.object({
  projectId: IdSchema,
  olderThanDays: z.number().int().positive().optional(),
})

export const runTicketArchiveDoneTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = ArchiveInput.parse(input)
  const member = await resolveActingMember(context)
  await projectFor(context, member, args.projectId)
  const archived = await archiveProjectDoneTasks(context.prisma, {
    ...args,
    organizationId: member.organizationId,
  })
  // The only refusal is an unknown board, and this tool names none — it
  // archives the whole project the caller asked for.
  if ('error' in archived) throw new Error('Board not found.')
  return result(
    'ticket_archive_done',
    `projectId=${args.projectId}`,
    `Archived ${archived.count} completed ticket${archived.count === 1 ? '' : 's'}.`,
  )
}

