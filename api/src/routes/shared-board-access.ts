import type { FastifyReply, FastifyRequest } from 'fastify'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import { sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'
import { Prisma } from '@prisma/client'
import { BoardFilterSchema, DEFAULT_BOARD_FILTER, isFullUoaRole } from '@nessie/schemas'
import { boardFilterWhere, boardTaskPoolWhere, readLinearBoardProjection } from '@nessie/team-admin'

const boardSelect = {
  id: true,
  name: true,
  systemNameKey: true,
  projectId: true,
  project: { select: { teamId: true, abbreviation: true } },
  organizationId: true,
  managedSourceId: true,
  isDefault: true,
  filter: true,
  columns: {
    orderBy: { position: 'asc' },
    select: {
      id: true,
      boardId: true,
      name: true,
      systemNameKey: true,
      category: true,
      position: true,
      iconEmoji: true,
    },
  },
} as const

export const lockSharedBoard = async (
  tx: Prisma.TransactionClient, shareId: string, teamId: string, where: Prisma.ResourceShareWhereInput,
  mode: 'read' | 'write',
) => {
  // Hold the grant through the read or edit so a concurrent downgrade/revocation
  // orders before or after this operation. The board lock also pins its default pool.
  // Ticket and discussion writes can take an exclusive project lock in a trigger. Acquire it
  // up front so two concurrent submissions never both try to upgrade a shared lock.
  const locks = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
  SELECT s.id FROM projects p JOIN boards b ON b.project_id = p.id
  JOIN resource_shares s ON s.board_id = b.id AND s.source_team_id = p.team_id
  WHERE s.id = ${shareId}::uuid AND s.recipient_team_id = ${teamId}::uuid
    AND s.scope = 'board' AND s.board_id = s.target_board_id
  ${mode === 'write' ? Prisma.sql`FOR UPDATE OF p FOR SHARE OF b,s` : Prisma.sql`FOR SHARE OF p,b,s`}
`)
  if (!locks.length) return null
  const share = await tx.resourceShare.findFirst({
    where: { id: shareId, AND: [where, { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }] },
    select: { effectiveAccess: true, board: { select: boardSelect } },
  })
  const board = share?.board
  if (!board || !share?.effectiveAccess) return null
  const filter = BoardFilterSchema.safeParse(board.filter)
  const managed = board.managedSourceId
    ? await readLinearBoardProjection(tx, board.id, [board.projectId])
    : null
  const pool: Prisma.TaskWhereInput = {
    organizationId: board.organizationId,
    projectId: board.projectId,
    runId: null,
    agentId: null,
    AND: [
      managed?.where ?? boardTaskPoolWhere(board),
      boardFilterWhere(filter.success ? filter.data : DEFAULT_BOARD_FILTER),
    ],
  }
  return { access: share.effectiveAccess, board, pool }
}

export const sharedBoardRecipient = async (deps: RouteDeps, request: FastifyRequest, reply: FastifyReply) => {
  const actor = deps.requireActorContext(request, reply)
  if (!actor || !deps.requireUserActor(actor, reply)) return
  const identity = actor.actionContext.uoaIdentity
  if (!identity || !actor.tenant.teamId) return
  const live = await consumeActorHumanAuthority(deps.prisma, actor)
  if (
    live.status !== 'allowed' ||
    live.entitlements.kind !== 'uoa' ||
    !live.entitlements.teamIds.includes(actor.tenant.teamId) ||
    !isFullUoaRole(live.entitlements.teamRoles[identity.teamId])
  ) {
    sendApiError(reply, 403, 'TEAM_REQUIRED', 'Current team membership is required')
    return
  }
  return {
    actor,
    where: {
      memberManaged: true,
      scope: 'board',
      recipientOrganizationId: actor.tenant.organizationId,
      recipientTeamId: actor.tenant.teamId,
      recipientExternalOrgId: identity.organizationId,
      recipientExternalTeamId: identity.teamId,
      status: 'active',
      health: 'healthy',
      effectiveAccess: { not: null },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      board: { archivedAt: null, project: { archivedAt: null, deletedAt: null } },
    } satisfies Prisma.ResourceShareWhereInput,
  }
}
