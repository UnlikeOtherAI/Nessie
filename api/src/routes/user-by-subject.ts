import { z } from 'zod'
import type { FastifyInstance } from 'fastify'
import { isAdminActor, UserRecordSchema, parseUserId } from '@nessie/schemas'
import { resolveUoaPersonDisplays } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { sendMemberManagementError } from './member-management-errors.js'
import type { RouteDeps } from './types.js'

const SubjectParamsSchema = z.object({ subject: z.string().min(1).max(200) }).strict()

/** A single changed person, resolved with the current reader's exact selected-team authority. */
export const registerUserBySubjectRoute = (
  app: FastifyInstance,
  deps: Pick<RouteDeps, 'prisma' | 'requireActorContext'>,
): void => {
  app.get('/api/users/by-subject/:subject', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(SubjectParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const identity = actor.actionContext.uoaIdentity
    const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
    if (!identity || !teamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
    const team = await deps.prisma.team.findFirst({ where: { id: teamId,
      project: { organizationId: actor.tenant.organizationId } },
    select: { externalOrgId: true, externalTeamId: true } })
    if (!team?.externalOrgId || !team.externalTeamId) return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
    try {
      const person = (await resolveUoaPersonDisplays({ externalOrgId: team.externalOrgId,
        externalTeamId: team.externalTeamId, subjects: [params.subject], identity })).get(params.subject)
      if (!person || person.status !== 'ACTIVE') return sendApiError(reply, 404, 'NOT_FOUND', 'Person not found')
      // Only the stable reference is materialised. UOA profiles/memberships stay upstream.
      const user = await deps.prisma.user.upsert({ where: { uoaSub: params.subject },
        create: { uoaSub: params.subject }, update: {}, select: { id: true, createdAt: true, updatedAt: true } })
      const channelMembers = await deps.prisma.channelMember.findMany({ where: {
        userId: user.id, channel: { organizationId: actor.tenant.organizationId, teamId,
          ...(isAdminActor(actor) ? {} : { members: { some: { userId: actor.actor.actorId } } }) } },
      select: { channelId: true } })
      return createApiResponse(UserRecordSchema.parse({ id: parseUserId(user.id), uoaSub: params.subject,
        email: person.email, displayName: person.displayName, avatarUrl: person.avatarUrl,
        role: person.orgRole ?? person.role, channelIds: channelMembers.map((member) => member.channelId),
        createdAt: user.createdAt.toISOString(), updatedAt: user.updatedAt.toISOString() }))
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })
}
