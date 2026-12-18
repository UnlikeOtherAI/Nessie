import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { BoardRouteParamsSchema, BoardShareAccessSchema, isFullUoaRole } from '@nessie/schemas'
import { projectInTeamWhere } from '@nessie/db'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import {
  canActorEditProjectBoards,
  createTeamEnvironmentInTransaction,
  saveMemberBoardShare,
} from '@nessie/team-admin'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { readCurrentUoaTeamDirectory } from '../services/uoa-directory-refresh.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import {
  lockExternalOrganization,
  materializeExternalOrganizationInTransaction,
} from '../services/external-organization.js'
import { lockExternalTeam } from '../services/team-target.js'
import type { RouteDeps } from './types.js'

const choice = z
  .object({
    organizationId: z.string().min(1).max(255),
    teamId: z.string().min(1).max(255),
    previousAccess: BoardShareAccessSchema.nullable(),
    access: BoardShareAccessSchema.nullable(),
  })
  .strict()

export const registerBoardSharingRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  readDirectory = readCurrentUoaTeamDirectory,
) => {
  const { prisma } = deps
  const path = '/api/v1/tasks/projects/:projectId/boards/:boardId/sharing'
  for (const method of ['GET', 'PUT'] as const) {
    app.route({
      method,
      url: path,
      handler: async (request, reply) => {
        const actor = deps.requireActorContext(request, reply)
        if (!actor || !deps.requireUserActor(actor, reply)) return reply
        const params = parseInput(BoardRouteParamsSchema, request.params, reply)
        if (!params) return reply
        const identity = actor.actionContext.uoaIdentity
        reply.header('Cache-Control', 'private, no-store')
        if (!identity && method === 'GET') return createApiResponse({ teams: [], canEdit: false })
        const decision = await consumeActorHumanAuthority(prisma, actor)
        if (
          !identity ||
          !actor.tenant.teamId ||
          decision.status !== 'allowed' ||
          decision.entitlements.kind !== 'uoa' ||
          !decision.entitlements.teamIds.includes(actor.tenant.teamId) ||
          !isFullUoaRole(decision.entitlements.teamRoles[identity.teamId])
        ) {
          return sendApiError(reply, 403, 'TEAM_REQUIRED', 'Team membership is required')
        }
        const board = await prisma.board.findFirst({
          where: {
            id: params.boardId,
            projectId: params.projectId,
            organizationId: actor.tenant.organizationId,
            archivedAt: null,
            project: { deletedAt: null, archivedAt: null, channelRoot: false,
              ...projectInTeamWhere(actor.tenant.teamId, actor.actor.actorId) },
          },
          select: { project: { select: { visibility: true } } },
        })
        const canEdit = board && (await canActorEditProjectBoards(prisma, actor, params.projectId))
        if (!board || (!canEdit && board.project.visibility !== 'public')) {
          return sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
        }
        const { entries } = await readDirectory(identity, {
          assuranceResolver: deps.uoaAssuranceResolver,
          uoaReadScope: requestUoaReadOf(actor),
        })
        const teams = entries.filter(
          (team) => team.standing !== 'guest'
            && (team.organizationId !== identity.organizationId || team.teamId !== identity.teamId),
        )
        const grants = await prisma.resourceShare.findMany({
          where: { boardId: params.boardId, scope: 'board', memberManaged: true, status: 'active' },
          select: {
            recipientExternalTeamId: true,
            recipientExternalOrgId: true,
            recipientTeamId: true,
            recipientOrganizationId: true,
            effectiveAccess: true,
          },
        })
        const eligibleTeams = new Set(teams.map((team) => team.teamId))
        if (method === 'GET') {
          return createApiResponse({
            canEdit,
            teams: [
              ...teams.map((team) => ({
                organizationId: team.organizationId,
                teamId: team.teamId,
                canGrant: true,
                label: team.label,
                orgName: team.orgName,
                access:
                  grants.find(
                    (g) =>
                      g.recipientExternalOrgId === team.organizationId &&
                      g.recipientExternalTeamId === team.teamId,
                  )?.effectiveAccess ?? null,
              })),
              ...grants
                .filter((g) => !eligibleTeams.has(g.recipientExternalTeamId))
                .map((g) => ({
                  organizationId: g.recipientExternalOrgId,
                  teamId: g.recipientExternalTeamId,
                  label: g.recipientExternalTeamId,
                  canGrant: false,
                  access: g.effectiveAccess,
                })),
            ],
          })
        }
        const body = parseInput(choice, request.body, reply)
        if (!body) return reply
        const target = teams.find(
          (team) => team.organizationId === body.organizationId && team.teamId === body.teamId,
        )
        const existing = grants.find(
          (g) =>
            g.recipientExternalOrgId === body.organizationId && g.recipientExternalTeamId === body.teamId,
        )
        if ((!target && (!existing || body.access !== null)) || (body.access !== null && body.access !== 'read' && !canEdit))
          return sendApiError(reply, 403, 'SHARE_DENIED', 'Cannot grant this access')
        // Materialise the same stable product bindings used at first sign-in, including a team
        // that has never opened Nessie. Names and membership stay with the identity provider.
        const binding = await prisma.$transaction(async (tx) => {
          if (existing)
            return {
              teamId: existing.recipientTeamId,
              organizationId: existing.recipientOrganizationId,
              externalTeamId: existing.recipientExternalTeamId,
              externalOrgId: existing.recipientExternalOrgId,
            }
          if (!target) return null
          await lockExternalOrganization(tx, target.organizationId)
          await lockExternalTeam(tx, target.organizationId, target.teamId)
          const org = await materializeExternalOrganizationInTransaction(tx, target.organizationId)
          const team = await tx.team.findUnique({
            where: { externalTeamId: target.teamId },
            select: {
              id: true,
              systemManaged: true,
              externalOrgId: true,
              project: { select: { organizationId: true } },
            },
          })
          if (
            team &&
            (team.systemManaged ||
              team.project.organizationId !== org.id ||
              team.externalOrgId !== target.organizationId)
          )
            return null
          const teamId =
            team?.id ??
            (
              await createTeamEnvironmentInTransaction(tx, {
                name: null,
                organizationId: org.id,
                externalTeamId: target.teamId,
                externalOrgId: target.organizationId,
              })
            ).teamId
          return {
            teamId,
            organizationId: org.id,
            externalTeamId: target.teamId,
            externalOrgId: target.organizationId,
          }
        })
        if (
          !binding ||
          !(await saveMemberBoardShare(
            prisma,
            actor,
            params.projectId,
            params.boardId,
            binding,
            body.access,
            body.previousAccess,
          ))
        ) {
          return sendApiError(reply, 409, 'BOARD_SHARE_CHANGED', 'Board sharing has changed')
        }
        return acknowledge()
      },
    })
  }
}
