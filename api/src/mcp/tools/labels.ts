import { z } from 'zod'
import { TASK_LABEL_NAME_MAX_CHARS, type TaskLabelRecord } from '@nessie/schemas'
import { findProjectLabelBoard, projectOwningTeamId, publishProjectBoardUpdated, type BoardRef } from '@nessie/team-admin'

import {
  createBoardLabel,
  deleteBoardLabel,
  isTaskLabelError,
  listBoardLabels,
  listProjectLabels,
  updateBoardLabel,
} from '../../services/task-labels.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { describeWriteFailure, PROJECT_NOT_REACHABLE, projectAccess } from './boards.js'

const LabelNameSchema = z.string().trim().min(1).max(TASK_LABEL_NAME_MAX_CHARS)
const LabelColorInputSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected #rrggbb')

const PROVIDER_NAMES: Record<string, string> = {
  github: 'GitHub',
  jira: 'Jira',
  linear: 'Linear',
  trello: 'Trello',
}

/** The provider's display name, for a sentence an agent reads. */
export const providerName = (provider: string): string => PROVIDER_NAMES[provider] ?? provider

/** Cards show label names and colours, so every change repaints the boards. */
const repaint = async (
  context: McpToolContext,
  project: { id: string; organizationId: string },
): Promise<void> => {
  if (!context.realtime) return
  const teamId = await projectOwningTeamId(context.prisma, project.id)
  if (!teamId) return
  await publishProjectBoardUpdated(context.realtime, {
    organizationId: project.organizationId,
    projectId: project.id,
    teamId,
  })
}

const BOARD_NOT_FOUND = 'Board not found in this project.'

const projectBoard = async (
  context: McpToolContext,
  projectId: string,
  boardId: string | undefined,
): Promise<BoardRef | null> =>
  context.prisma.board.findFirst({
    where: { projectId, ...(boardId ? { id: boardId } : { isDefault: true }) },
    select: { id: true, projectId: true, organizationId: true },
  })

const nameTaken = (existing: TaskLabelRecord) => ({
  ...describeWriteFailure({ error: 'LABEL_NAME_TAKEN' }),
  label: existing,
})

const LabelActionSchema = z.enum(['create', 'update', 'delete'])

export const labelTools = (): McpToolDefinition[] => [
  {
    description:
      "List a board's labels — with boardId, that board's; without, every "
      + "board's in the project, each naming its boardId — with its colour, how "
      + 'many tasks carry it, and whether an external source (Linear, Jira, '
      + "GitHub, Trello) owns it. A task's labels are the labels of the board it "
      + 'is on: use that board\'s ids as labelIds on nessie_task_create and nessie_task_update.',
    inputSchema: { boardId: z.string().uuid().optional(), projectId: z.string().uuid() },
    effect: 'read',
    title: 'List labels',
    name: 'nessie_label_list',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_read')
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { error: PROJECT_NOT_REACHABLE }
      if (input.boardId === undefined) {
        return { labels: await listProjectLabels(context.prisma, project.id) }
      }
      const board = await projectBoard(context, project.id, input.boardId as string)
      if (!board) return { error: BOARD_NOT_FOUND }
      return { labels: await listBoardLabels(context.prisma, board.id) }
    },
  },
  {
    description:
      'Create, update or delete a board label (`action`: create, update or delete). '
      + 'create needs name (color optional #rrggbb) on boardId or the default board; '
      + 'update needs labelId plus name and/or color; delete needs labelId and removes it from every task '
      + '(delete uses the delete runner; create and update use the write runner).',
    inputSchema: {
      action: LabelActionSchema,
      boardId: z.string().uuid().optional(),
      color: LabelColorInputSchema.optional(),
      labelId: z.string().uuid().optional(),
      name: LabelNameSchema.optional(),
      projectId: z.string().uuid(),
    },
    effect: 'write',
    effectForInput: ({ action }) => action === 'delete' ? 'delete' : 'write',
    title: 'Create, update or delete a label',
    name: 'nessie_label_write',
    run: async (context, input) => {
      requireScope(context.scopes, 'boards_write')
      const action = LabelActionSchema.parse(input.action)
      const project = await projectAccess(context, input.projectId as string)
      if (!project) return { error: PROJECT_NOT_REACHABLE }

      if (action === 'create') {
        if (input.name === undefined) return { error: 'Provide a label name.' }
        const board = await projectBoard(context, project.id, input.boardId as string | undefined)
        if (!board) return { error: BOARD_NOT_FOUND }
        const result = await createBoardLabel(context.prisma, board, {
          name: LabelNameSchema.parse(input.name),
          ...(input.color ? { color: LabelColorInputSchema.parse(input.color) } : {}),
          createdByUserId: context.actorContext.actor.actorId,
        })
        if (isTaskLabelError(result)) {
          return result.error === 'LABEL_NAME_TAKEN' ? nameTaken(result.existing) : describeWriteFailure(result)
        }
        await repaint(context, project)
        return { label: result }
      }

      const labelId = z.string().uuid().safeParse(input.labelId)
      if (!labelId.success) return { error: 'Provide labelId.' }

      if (action === 'update') {
        if (input.name === undefined && input.color === undefined) {
          return { error: 'Provide a new name, a new color, or both.' }
        }
        const board = await findProjectLabelBoard(
          context.prisma, project.id, labelId.data, input.boardId as string | undefined,
        )
        if (!board) return describeWriteFailure({ error: 'LABEL_NOT_FOUND' })
        const result = await updateBoardLabel(context.prisma, board, labelId.data, {
          ...(input.name !== undefined ? { name: LabelNameSchema.parse(input.name) } : {}),
          ...(input.color !== undefined ? { color: LabelColorInputSchema.parse(input.color) } : {}),
        })
        if (isTaskLabelError(result)) {
          return result.error === 'LABEL_NAME_TAKEN' ? nameTaken(result.existing) : describeWriteFailure(result)
        }
        await repaint(context, project)
        if (input.name !== undefined && result.source) {
          const provider = providerName(result.source.provider)
          return {
            label: result,
            warning: `${provider} owns this label's name; the next sync restores it.`,
          }
        }
        return { label: result }
      }

      const board = await findProjectLabelBoard(
        context.prisma, project.id, labelId.data, input.boardId as string | undefined,
      )
      if (!board) return describeWriteFailure({ error: 'LABEL_NOT_FOUND' })
      const removedFromTasks = await context.prisma.taskLabelLink.count({
        where: { labelId: labelId.data, label: { boardId: board.id } },
      })
      const result = await deleteBoardLabel(context.prisma, board, labelId.data)
      if ('error' in result) return describeWriteFailure(result)
      await repaint(context, project)
      return { deleted: true, removedFromTasks }
    },
  },
]
