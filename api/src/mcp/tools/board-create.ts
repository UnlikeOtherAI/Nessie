import { createHash } from 'node:crypto'
import { isSelectedTeam } from '@nessie/db'
import { buildEntityPath, CreateBoardBodySchema, parseProjectId } from '@nessie/schemas'
import {
  canModifyProject, createBoard, findBoard, isBoardMutationError, listBoardTaskTypes, repaintProjectBoards,
} from '@nessie/team-admin'
import { z } from 'zod'

import { emitAuditEvent } from '../../services/audit.js'
import { recheckAgentTeamAccess } from '../../services/mcp-agent/agent-write-access.js'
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
    + 'Returns the board, columns and ticket types. Only work teams with an app address get boardUrl. '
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
    const { agentCredentialId: credentialId, agentId, machinePurpose } = context.actorContext.actionContext
    if (!credentialId || agentId || machinePurpose || context.actorContext.actor.actorType !== 'user'
      || !actor.userId || !isSelectedTeam(actor.teamId)) {
      return { error: PROJECT_NOT_REACHABLE }
    }
    // An inaccessible target must never wait on a key used in another project.
    const project = await projectAccess(context, projectId, 'board-create')
    if (!project || !await canModifyProject(context.prisma, actor, project.id)) return { error: PROJECT_NOT_REACHABLE }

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
        SELECT id FROM projects WHERE id = ${project.id}::uuid AND NOT channel_root
          AND archived_at IS NULL AND deleted_at IS NULL FOR UPDATE`
      if (!rows.length) return { error: PROJECT_NOT_REACHABLE }
      const current = await recheckAgentTeamAccess(tx, context.actorContext, 'boards_write')
      if (!current) return { error: PROJECT_NOT_REACHABLE }
      const currentActor = taskActorFromContext(current)
      if (!currentActor.userId || !await canModifyProject(tx, currentActor, project.id)) {
        return { error: PROJECT_NOT_REACHABLE }
      }
      const receipt = await tx.boardCreationReceipt.findUnique({ where: { scope } })
      if (receipt && receipt.inputHash !== inputHash) {
        return { error: 'This idempotency key is already in use. Choose a new UUID for a new board.' }
      }

      // Only a new MCP copy needs a live source. A replay reads the board it already created.
      if (!receipt && copyFromBoardId && !await tx.board.findFirst({
        where: { id: copyFromBoardId, projectId: project.id, archivedAt: null }, select: { id: true },
      })) return { error: boardUnavailable }
      const board = receipt
        ? await findBoard(tx, project.id, receipt.boardId)
        : await createBoard(tx, project, {
          name, createdByUserId: scope.userId, copyColumnsFromBoardId: copyFromBoardId,
        })
      if (!board) return { error: 'The board created with this key was deleted. Use a new UUID to create another board.' }
      if (isBoardMutationError(board)) return { error: boardUnavailable }
      const types = await listBoardTaskTypes(tx, board.id)
      if (!receipt) await tx.boardCreationReceipt.create({ data: { ...scope, inputHash, boardId: board.id } })
      return { board, types, created: receipt ? null : current }
    })
    if ('error' in result) return result
    // Audit after commit, like other audited writes: the audit chain lock must
    // never be taken while this transaction holds the project row.
    if (result.created) {
      await emitAuditEvent(context.prisma, {
        ...context.auditRequest,
        actorContext: {
          ...result.created, tenant: { ...result.created.tenant, projectId: parseProjectId(project.id) },
        },
        action: 'board.created', resourceType: 'board', resourceId: result.board.id, outcome: 'success',
      })
    }
    if (context.realtime) await repaintProjectBoards(context.prisma, context.realtime, project)
    const { board, types } = result
    const path = buildEntityPath('board', { projectId: project.id, id: board.id })!
    const boardUrl = board.archivedAt ? undefined : await context.teamUrl?.(path, null)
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
