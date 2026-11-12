import type { FastifyInstance } from 'fastify'
import { channelInTeamWhere } from '@nessie/db'
import { z } from 'zod'
import { UserRecordSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getOrganizationUserRecord } from '../services/users.js'
import type { RouteDeps } from './types.js'

/** Local installations retain their own identity authority; UOA never enters this path. */
export const registerLocalUserDirectoryRoute = (
  app: FastifyInstance, deps: Pick<RouteDeps, 'prisma' | 'requireActorContext'>,
): void => {
  app.get('/api/users/:userId/directory', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(z.object({ userId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    const organizationId = actor.tenant.organizationId
    const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
    const org = await deps.prisma.organization.findUnique({ where: { id: organizationId },
      select: { externalOrgId: true } })
    if (!org || org.externalOrgId || !teamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
    const member = await deps.prisma.teamMember.findFirst({ where: { teamId, userId: params.userId,
      user: { uoaSub: null, organizationMembers: { some: { organizationId, deactivatedAt: null } } } },
    select: { userId: true } })
    if (!member) return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
    const person = await getOrganizationUserRecord(deps.prisma, organizationId, member.userId, teamId)
    if (!person) return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
    const channels = await deps.prisma.channelMember.findMany({ where: { userId: member.userId,
      channel: { organizationId, ...channelInTeamWhere(teamId), members: { some: { userId: actor.actor.actorId } } } },
    select: { channelId: true } })
    const visible = new Set(channels.map((channel) => channel.channelId))
    return createApiResponse(UserRecordSchema.parse({ ...person,
      channelIds: person.channelIds.filter((id) => visible.has(id)) }))
  })
}
