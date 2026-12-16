import { createHash } from 'node:crypto'
import { isSelectedTeam } from '@nessie/db'
import { buildEntityPath, CreateBoardBodySchema, parseProjectId } from '@nessie/schemas'
import {
  canModifyProject, createBoard, findBoard, isBoardMutationError, listBoardTaskTypes, repaintProjectBoards,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../services/audit.js'
import { taskActorFromContext } from '../../services/task-labels.js'
import { requireScope } from '../scopes.js'
import type { McpToolDefinition } from '../tool-context.js'
import { PROJECT_NOT_REACHABLE, projectAccess } from './boards.js'

const inputSchema = z.object({
  projectId: z.string().uuid(),
  name: CreateBoardBodySchema.shape.name,
  copyFromBoardId: CreateBoardBodySchema.shape.copyColumnsFromBoardId
    .describe('Copy columns and ticket types from an active board in this project.'),
  idempotencyKey: z.string().uuid().describe('Use a new UUID per board. Retry with the same inputs, connection and team.'),
}).strict()

const boardUnavailable = 'Board not found, or not one this account can reach in this project.'

export const boardCreateTool: McpToolDefinition = {
  name: 'nessie_board_create',
  title: 'Create a project board',
  description: 'Create an empty board in a project you can change. Copying leaves tickets and external sources in place. '
    + 'Returns the board, columns and ticket types. Includes boardUrl when the team address resolves. '
    + 'An archived board returns archived: true and no link on retry. A deleted board cannot be recreated with the same key.',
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
    const { projectId, name, idempotencyKey } = parsed.data
    const copyFromBoardId = parsed.data.copyFromBoardId?.toLowerCase()
    const actor = taskActorFromContext(context.actorContext, context.taskEventOrigin)
    const credentialId = context.actorContext.actionContext.agentCredentialId
    if (!credentialId || context.actorContext.actor.actorType !== 'user' || !actor.userId || !isSelectedTeam(actor.teamId)) {
      return { error: PROJECT_NOT_REACHABLE }
    }
    const project = await projectAccess(context, projectId)
    if (!project) return { error: PROJECT_NOT_REACHABLE }

    const scope = {
      organizationId: actor.organizationId, teamId: actor.teamId, userId: actor.userId,
      credentialId, key: idempotencyKey.toLowerCase(),
    }
    const lock = 'board-create:' + Object.values(scope).join(':').toLowerCase()
    const inputHash = createHash('sha256').update(JSON.stringify([project.id, name, copyFromBoardId ?? null])).digest('hex')
    const result = await context.prisma.$transaction(async tx => {
      // A key may race across projects. Serialize its first use before reading the receipt,
      // then take the same project lock as board removal and column editing.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lock}, 0))`
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM projects WHERE id = ${project.id}::uuid AND NOT channel_root FOR UPDATE`
      if (!rows.length || !await canModifyProject(tx, actor, project.id)) return { error: PROJECT_NOT_REACHABLE }
      const receipt = await tx.boardCreationReceipt.findUnique({ where: { scope } })
      if (receipt && receipt.inputHash !== inputHash) {
        return { error: 'This idempotency key is already in use. Choose a new UUID for a new board.' }
      }

      // Project access covers all its boards. createBoard looks up the source by both ids.
      const board = receipt
        ? await findBoard(tx, project.id, receipt.boardId)
        : await createBoard(tx, project, {
          name, createdByUserId: scope.userId, copyColumnsFromBoardId: copyFromBoardId,
        })
      if (!board) return { error: 'The board created with this key was deleted. Use a new UUID to create another board.' }
      if (isBoardMutationError(board)) return { error: boardUnavailable }
      if (!receipt) {
        await tx.boardCreationReceipt.create({ data: { ...scope, inputHash, boardId: board.id } })
        await emitAuditEvent(tx, {
          actorContext: {
            ...context.actorContext,
            tenant: { ...context.actorContext.tenant, projectId: parseProjectId(project.id) },
          },
          action: 'board.created', resourceType: 'board', resourceId: board.id, outcome: 'success',
        })
      }
      const types = await listBoardTaskTypes(tx, board.id)
      return { board, types }
    })
    if ('error' in result) return result
    if (context.realtime) await repaintProjectBoards(context.prisma, context.realtime, project)
    const { board, types } = result
    const path = buildEntityPath('board', { projectId: project.id, id: board.id })!
    const boardUrl = board.archivedAt ? undefined : await context.teamUrl?.(path)
    return {
      board: {
        id: board.id, name: board.name,
        columns: board.columns.map(({ id, name, category }) => ({ id, name, category })),
      },
      types: types.map(({ id, name, role }) => ({ id, name, role })),
      ...(board.archivedAt ? { archived: true } : {}),
      ...(boardUrl ? { boardUrl } : {}),
    }
  },
}
