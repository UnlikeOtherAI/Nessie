import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { ShellReadRefusal, type ShellRead } from './shell-operation.js'
import type { FastifyInstance } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveSelectedTeamManagement, SelectedTeamManagementError,
  UoaRosterIdentityError, UoaRosterRejectedError, UoaRosterUnavailableError } from '@nessie/team-admin'
import { selectedTeamIdOf } from '@nessie/db'
import { z } from 'zod'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolveUoaRosterTeam, withUoaRosterSubjectAssertion, type UoaRosterDeps } from '../services/uoa-org-roster.js'
import { archiveUoaTeam, readUoaTeamArchive, retireArchivedTeamAccess,
  signTeamArchiveTicket, verifyTeamArchiveTicket } from '../services/team-archive.js'
import type { RouteDeps } from './types.js'

const BodySchema = z.object({ ticket: z.string().min(1).max(4096) }).strict()
const PrepareSchema = z.object({ requestId: z.string().uuid() }).strict()

export const registerTeamArchiveRoutes = (app: FastifyInstance, deps: RouteDeps, roster: UoaRosterDeps) => {
  const { prisma, requireActorContext, authSecret } = deps
  const rosterDeps = { ...roster, assuranceResolver: roster.assuranceResolver ?? deps.uoaAssuranceResolver }
  const access = async (actor: AuthorizedActionContext, uoaReadScope?: ReturnType<typeof requestUoaReadOf>) => {
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId
      || !actor.actionContext.uoaIdentity || !actor.tenant.teamId) return { visible: false, canArchive: false }
    const team = await resolveUoaRosterTeam(prisma, { organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId })
    if (!team || team.externalOrgId !== actor.actionContext.uoaIdentity.organizationId
      || team.externalTeamId !== actor.actionContext.uoaIdentity.teamId) return { visible: false, canArchive: false }
    try {
      const current = await resolveSelectedTeamManagement(prisma, actor, { ...rosterDeps, uoaReadScope })
      return { visible: current.isTeamMember && current.canManageTeam,
        canArchive: current.isTeamMember && current.canManageOrganization }
    } catch (error) {
      if (error instanceof SelectedTeamManagementError || error instanceof UoaRosterIdentityError
        || error instanceof UoaRosterRejectedError) return { visible: false, canArchive: false }
      throw error
    }
  }
  const requireArchiveAccess = async (actor: AuthorizedActionContext,
    reply: Parameters<RouteDeps['requireActorContext']>[1]): Promise<boolean> => {
    try {
      if ((await access(actor)).canArchive) return true
      sendApiError(reply, 403, 'TEAM_ARCHIVE_REFUSED', 'Organisation admin access required')
    } catch (error) {
      if (!(error instanceof UoaRosterUnavailableError)) throw error
      sendApiError(reply, 503, 'TEAM_ARCHIVE_ACCESS_UNAVAILABLE', 'Could not verify team administration access')
    }
    return false
  }
  app.get('/api/teams/:teamId/archive/access', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { teamId } = request.params as { teamId: string }
    if (teamId !== selectedTeamIdOf(actor.tenant)) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    try { return reply.header('Cache-Control', 'no-store').send(createApiResponse(await access(actor, requestUoaReadOf(actor)))) }
    catch (error) {
      if (!(error instanceof UoaRosterUnavailableError)) throw error
      return sendApiError(reply, 503, 'TEAM_ARCHIVE_ACCESS_UNAVAILABLE', 'Could not verify team administration access')
    }
  })
  app.post('/api/teams/:teamId/archive/prepare', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !await requireArchiveAccess(actor, reply)) return reply
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) {
      return sendApiError(reply, 403, 'TEAM_ARCHIVE_HUMAN_REQUIRED', 'A signed-in person must confirm the archive')
    }
    const body = parseInput(PrepareSchema, request.body, reply)
    if (!body) return reply
    const { teamId } = request.params as { teamId: string }
    if (teamId !== selectedTeamIdOf(actor.tenant)) return sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
    const team = await resolveUoaRosterTeam(prisma, { organizationId: actor.tenant.organizationId, teamId })
    const identity = actor.actionContext.uoaIdentity
    if (!team || !identity || identity.teamId !== team.externalTeamId
      || identity.organizationId !== team.externalOrgId) {
      return sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', 'A current UnlikeOtherAI team session is required')
    }
    return reply.header('Cache-Control', 'no-store').send(createApiResponse({ ticket: signTeamArchiveTicket({
      requestId: body.requestId, organizationId: actor.tenant.organizationId, teamId,
      actorSubject: identity.subject, ...team,
    }, authSecret) }))
  })

  app.post('/api/teams/:teamId/archive', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !await requireArchiveAccess(actor, reply)) return reply
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) {
      return sendApiError(reply, 403, 'TEAM_ARCHIVE_HUMAN_REQUIRED', 'A signed-in person must confirm the archive')
    }
    const body = parseInput(BodySchema, request.body, reply)
    if (!body) return reply
    const ticket = verifyTeamArchiveTicket(body.ticket, authSecret)
    const { teamId } = request.params as { teamId: string }
    if (!ticket || ticket.teamId !== teamId || teamId !== selectedTeamIdOf(actor.tenant)
      || ticket.organizationId !== actor.tenant.organizationId
      || ticket.actorSubject !== actor.actionContext.uoaIdentity?.subject) {
      return sendApiError(reply, 403, 'TEAM_ARCHIVE_REFUSED', 'Archive authority does not match the selected team')
    }
    const team = await resolveUoaRosterTeam(prisma, { organizationId: ticket.organizationId, teamId })
    if (!team || team.externalTeamId !== ticket.externalTeamId || team.externalOrgId !== ticket.externalOrgId) {
      return sendApiError(reply, 403, 'TEAM_ARCHIVE_REFUSED', 'Archive authority does not match the selected team')
    }
    try {
      const assertion = await withUoaRosterSubjectAssertion(team, actor.actionContext.uoaIdentity, rosterDeps)
      const receipt = await archiveUoaTeam(ticket, assertion)
      await retireArchivedTeamAccess(prisma, team)
      return reply.header('Cache-Control', 'no-store').code(202).send(createApiResponse(receipt))
    } catch (error) {
      if (error instanceof UoaOrgRequestRejectedError) return sendApiError(reply, error.statusCode === 403 ? 403 : 409,
        'TEAM_ARCHIVE_REFUSED', 'UnlikeOtherAI did not confirm the archive')
      if (error instanceof UoaOrgRequestUnavailableError) return sendApiError(reply, 503,
        'TEAM_ARCHIVE_UNCONFIRMED', 'The archive could not be confirmed')
      throw error
    }
  })

  app.post('/api/team-archive/receipt', { config: { public: true }, bodyLimit: 8192 }, async (request, reply) => {
    const body = parseInput(BodySchema, request.body, reply)
    if (!body) return reply
    const ticket = verifyTeamArchiveTicket(body.ticket, authSecret)
    if (!ticket) return sendApiError(reply, 403, 'ARCHIVE_RECEIPT_INVALID', 'Invalid archive receipt')
    try {
      const receipt = await readUoaTeamArchive(ticket, rosterDeps)
      await retireArchivedTeamAccess(prisma, ticket)
      return reply.header('Cache-Control', 'no-store').send(createApiResponse(receipt))
    } catch (error) {
      if (error instanceof UoaOrgRequestRejectedError && error.statusCode === 404) return sendApiError(reply, 404,
        'ARCHIVE_NOT_CONFIRMED', 'The archive has not been confirmed')
      if (error instanceof UoaOrgRequestRejectedError || error instanceof UoaOrgRequestUnavailableError) {
        return sendApiError(reply, 503, 'ARCHIVE_RECEIPT_UNAVAILABLE', 'The archive receipt is temporarily unavailable')
      }
      throw error
    }
  })
  const readArchiveAccess: ShellRead = async ({ actor, uoaReadScope }) => {
    try { return await access(actor, uoaReadScope) }
    catch (error) {
      if (!(error instanceof UoaRosterUnavailableError)) throw error
      throw new ShellReadRefusal({ status: 503, code: 'TEAM_ARCHIVE_ACCESS_UNAVAILABLE',
        message: 'Could not verify team administration access' })
    }
  }
  return { readArchiveAccess }
}
