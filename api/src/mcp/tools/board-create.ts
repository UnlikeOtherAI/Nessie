import { createHash } from 'node:crypto'
import { isSelectedTeam } from '@nessie/db'
import { buildEntityPath, CreateBoardBodySchema } from '@nessie/schemas'
import {
  canModifyProject, createBoard, findBoard, isBoardMutationError, listBoardTaskTypes, repaintProjectBoards,
} from '@nessie/team-admin'
import { z } from 'zod'

import { taskActorFromContext } from '../../services/task-labels.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { PROJECT_NOT_REACHABLE, projectAccess } from './boards.js'

const inputSchema = z.object({
  projectId: z.string().uuid(),
  name: CreateBoardBodySchema.shape.name,
  copyFromBoardId: CreateBoardBodySchema.shape.copyColumnsFromBoardId
    .describe('Copy columns and ticket types from a board in this project.'),
  idempotencyKey: z.string().uuid().describe('Use a new UUID per board. Reuse it only for an identical retry.'),
}).strict()

const boardUnavailable = 'Board not found, or not one this account can reach in this project.'

export const boardCreateTool: McpToolDefinition = {
  name: 'nessie_board_create',
  title: 'Create a project board',
  description: 'Create an empty board in a project you can change. Returns the board, its columns, ticket types '
    + 'and a link. Copying a board leaves tickets and external sources in place.',
  effect: 'write',
  requiredScope: 'boards_write',
  strictInput: true,
  inputSchema: inputSchema.shape,
  run: async (context, input) => {
    requireScope(context.scopes, 'boards_write')
    const parsed = inputSchema.safeParse(input)
    if (!parsed.success) {
      return { code: 'MCP_TOOL_INPUT_INVALID', error: parsed.error.issues[0]?.message ?? 'Invalid board fields.' }
    }
    const { projectId, name, copyFromBoardId, idempotencyKey } = parsed.data
    const actor = taskActorFromContext(context.actorContext, context.taskEventOrigin)
    if (context.actorContext.actor.actorType !== 'user' || actor.userId === null || !isSelectedTeam(actor.teamId)) {
      return { error: PROJECT_NOT_REACHABLE }
    }
    const project = await projectAccess(context, projectId)
    if (!project) return { error: PROJECT_NOT_REACHABLE }

    const key = idempotencyKey.toLowerCase()
    const inputHash = createHash('sha256').update(JSON.stringify([
      actor.organizationId, actor.teamId, actor.userId, project.id, name, copyFromBoardId,
    ])).digest('hex')
    const result = await context.prisma.$transaction(async tx => {
      // A key may race across projects. Serialize its first use before reading the receipt,
      // then take the same project lock as board removal and column editing.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'board-create:' + key}, 0))`
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${project.id}::uuid FOR UPDATE`
      if (!await canModifyProject(tx, actor, project.id)) return { error: PROJECT_NOT_REACHABLE }
      const receipt = await tx.boardCreationReceipt.findUnique({ where: { key } })
      if (receipt && receipt.inputHash !== inputHash) {
        return { error: 'This idempotency key is already in use. Choose a new UUID for a new board.' }
      }

      // Project access covers all its boards. createBoard looks up the source by both ids.
      const board = receipt
        ? await findBoard(tx, project.id, receipt.boardId)
        : await createBoard(tx, project, {
          name, createdByUserId: actor.userId, copyColumnsFromBoardId: copyFromBoardId,
        })
      if (!board || isBoardMutationError(board)) return { error: boardUnavailable }
      if (!receipt) await tx.boardCreationReceipt.create({ data: { key, inputHash, boardId: board.id } })
      const types = await listBoardTaskTypes(tx, board.id)
      return { board, types, created: !receipt }
    })
    if ('error' in result) return result
    if (result.created && context.realtime) await repaintProjectBoards(context.prisma, context.realtime, project)
    const { board, types } = result
    const path = buildEntityPath('board', { projectId: project.id, id: board.id })!
    return {
      board: {
        id: board.id, name: board.name,
        columns: board.columns.map(({ id, name, category }) => ({ id, name, category })),
      },
      types: types.map(({ id, name, role }) => ({ id, name, role })),
      boardUrl: await context.teamUrl?.(path) ?? path,
    }
  },
}
