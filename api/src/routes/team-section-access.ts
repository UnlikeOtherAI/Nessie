import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { z } from 'zod'
import { ensureUoaPrincipalReference } from '@nessie/runtime'
import { ConfigurableTeamSectionSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listTeamMembers, withUoaRosterSubjectAssertion, type UoaRosterDeps } from '../services/uoa-org-roster.js'
import { readTeamSectionPolicy } from '@nessie/db'
import { readTeamInterface, resolveSelectedTeamManagement } from '@nessie/team-admin'
import { sendMemberManagementError } from './member-management-errors.js'
import { requireTeamAdministrator } from './automatic-membership-access.js'
import type { RouteDeps } from './types.js'

const targetSchema = z.object({ teamId: z.string().uuid(), subject: z.string().min(1).max(200).optional() }).strict()
const changeSchema = z.object({ section: ConfigurableTeamSectionSchema, allowed: z.boolean().nullable() }).strict()

export function registerTeamSectionAccess(app: FastifyInstance, deps: RouteDeps, transport: UoaRosterDeps = {}) {
  const rosterDeps = { ...transport, assuranceResolver: transport.assuranceResolver ?? deps.uoaAssuranceResolver }
  const readTarget = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) {
      sendApiError(reply, 403, 'TEAM_ADMIN_REQUIRED', 'Sign in to manage section access.')
      return
    }
    const target = parseInput(targetSchema, request.query, reply)
    if (!target) return
    if (target.teamId !== actor.tenant.teamId) {
      sendApiError(reply, 409, 'TEAM_CHANGED', 'Select this team before managing section access.')
      return
    }
    if (await readTeamInterface(deps.prisma, target.teamId) === 'family') {
      sendApiError(reply, 400, 'WORK_TEAM_REQUIRED', 'Choose a work team to manage section access.')
      return
    }
    const organizationId = actor.tenant.organizationId
    const organization = await deps.prisma.organization.findUniqueOrThrow({
      where: { id: organizationId }, select: { externalOrgId: true },
    })
    if (!organization.externalOrgId) {
      const access = await resolveSelectedTeamManagement(deps.prisma, actor, rosterDeps)
      if (!access.canManageTeam) {
        sendApiError(reply, 403, 'TEAM_ADMIN_REQUIRED', 'Team administrator access is required.')
        return
      }
      if (!target.subject) return target
      const localId = z.string().uuid().safeParse(target.subject)
      if (localId.success && await deps.prisma.teamMember.findFirst({
        where: { teamId: target.teamId, userId: localId.data,
          user: { uoaSub: null, organizationMembers: { some: { organizationId, deactivatedAt: null } } } },
        select: { userId: true },
      })) return { ...target, subject: localId.data }
      sendApiError(reply, 404, 'TEAM_MEMBER_NOT_FOUND', 'This person is no longer a member of the selected team.')
      return
    }
    const team = await requireTeamAdministrator(deps, actor, target.teamId, reply, rosterDeps)
    if (!team) return
    if (!target.subject) return target
    try {
      const read = await withUoaRosterSubjectAssertion(team, actor.actionContext.uoaIdentity, rosterDeps)
      let cursor: string | undefined
      const cursors = new Set<string>()
      do {
        const page = await listTeamMembers(team, { status: 'ACTIVE', limit: 100, cursor }, read)
        if (page.items.some(member => member.status === 'ACTIVE' && member.uoaSub === target.subject)) {
          const principal = request.method === 'GET'
            ? await deps.prisma.user.findUnique({ where: { uoaSub: target.subject }, select: { id: true } })
            : await ensureUoaPrincipalReference(deps.prisma, target.subject)
          return { ...target, subject: principal?.id }
        }
        if (!page.meta.hasMore) break
        cursor = page.meta.nextCursor ?? undefined
        if (!cursor || cursors.has(cursor)) throw new Error('Incomplete team roster')
        cursors.add(cursor)
      } while (cursor)
    } catch (error) {
      if (!sendMemberManagementError(request, reply, error, 'team')) throw error
      return
    }
    sendApiError(reply, 404, 'TEAM_MEMBER_NOT_FOUND', 'This person is no longer a member of the selected team.')
  }
  app.get('/api/v1/identity/team/section-access', async (request, reply) => {
    const target = await readTarget(request, reply)
    if (!target) return reply
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(await readTeamSectionPolicy(deps.prisma, target.teamId, target.subject))
  })
  app.patch('/api/v1/identity/team/section-access', async (request, reply) => {
    const change = parseInput(changeSchema, request.body, reply)
    if (!change) return reply
    const target = await readTarget(request, reply)
    if (!target) return reply
    const key = { teamId: target.teamId, subject: target.subject ?? '', section: change.section }
    if (change.allowed === null || (!target.subject && change.allowed)) {
      await deps.prisma.teamSectionRule.deleteMany({ where: key })
    } else {
      await deps.prisma.teamSectionRule.upsert({ where: { teamId_subject_section: key },
        create: { ...key, allowed: change.allowed }, update: { allowed: change.allowed } })
    }
    return createApiResponse(await readTeamSectionPolicy(deps.prisma, target.teamId, target.subject))
  })
}
