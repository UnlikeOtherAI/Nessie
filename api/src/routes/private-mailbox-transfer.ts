import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { TransferPrivateMailboxBodySchema, UserRecordSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { isLiveCommsTeamMember, requirePrivateMailboxOwner, transferPrivateMailbox } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listActiveUoaTeamMembers } from '../services/comms/access.js'
import { uoaIdentityDirectory, type UoaIdentityDirectory } from '../services/uoa-identity-directory.js'
import { UoaRosterIdentityError } from '../services/uoa-org-roster.js'
import { listUoaUsersForOrganization, listUsersForOrganization, toMemberDirectoryView } from '../services/users.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { sendMailboxConnectionRefusal } from './mailbox-connection-errors.js'
import type { RouteDeps } from './types.js'

const IdSchema = z.object({ id: z.string().uuid() }).strict()

type RecipientDirectory = {
  identities: UoaIdentityDirectory
  teamMembers: typeof listActiveUoaTeamMembers
}
const recipientDirectory: RecipientDirectory = {
  identities: uoaIdentityDirectory, teamMembers: listActiveUoaTeamMembers,
}

/** The transfer picker and mutation ask the same live selected-team directory. */
export const privateMailboxRecipients = async (
  deps: RouteDeps, actor: AuthorizedActionContext, directory: RecipientDirectory = recipientDirectory,
) => {
  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  if (!await isLiveCommsTeamMember(deps.prisma, {
    organizationId, teamId, userId: actor.actor.actorId,
    uoaTeamRoles: actor.actionContext.uoaTeamRoles,
  })) return []
  const team = await deps.prisma.team.findFirst({ where: {
    id: teamId, project: { organizationId },
  }, select: { externalOrgId: true, externalTeamId: true } })
  const organization = await deps.prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!team || !organization) return []
  if (organization.externalOrgId) {
    if (team.externalOrgId !== organization.externalOrgId || !team.externalTeamId) return []
    const identity = actor.actionContext.uoaIdentity
    if (!identity) throw new UoaRosterIdentityError('The current UOA session is required.')
    const members = await directory.teamMembers({
      externalOrgId: organization.externalOrgId, externalTeamId: team.externalTeamId,
    }, actor)
    // Team membership carries subjects and team roles, not complete identities.
    // Profiles come from UOA's existing organisation directory; the fresh team
    // roster alone decides which subjects may be offered or transferred to.
    const subjects = new Set(members.map((member) => member.uoaSub))
    const profiles = (await directory.identities.list({ externalOrgId: organization.externalOrgId, identity }))
      .filter((member) => subjects.has(member.uoaSub))
    return toMemberDirectoryView(await listUoaUsersForOrganization(deps.prisma, organizationId, profiles),
      actor.actor.actorId).filter((person) => person.id !== actor.actor.actorId)
  }
  const members = await deps.prisma.teamMember.findMany({ where: { teamId }, select: { userId: true } })
  const ids = new Set(members.map((member) => member.userId))
  return toMemberDirectoryView(await listUsersForOrganization(deps.prisma, organizationId), actor.actor.actorId)
    .filter((person) => person.id !== actor.actor.actorId && ids.has(person.id))
}

export const registerPrivateMailboxTransferRoutes = (
  app: FastifyInstance, deps: RouteDeps, directory: RecipientDirectory = recipientDirectory,
): void => {
  const ownerInput = (actor: AuthorizedActionContext, connectionId: string) => ({
    connectionId, organizationId: actor.tenant.organizationId, ownerUserId: actor.actor.actorId,
  })
  app.get('/api/mailbox-connections/:id/transfer-recipients', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (actor.actor.actorType !== 'user') {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only the owner can transfer a mailbox.')
    }
    const params = parseInput(IdSchema, request.params, reply)
    if (!params) return reply
    try {
      await requirePrivateMailboxOwner(deps.prisma, ownerInput(actor, params.id))
      const recipients = await privateMailboxRecipients(deps, actor, directory)
      return createApiResponse({ users: UserRecordSchema.array().parse(recipients) })
    } catch (error) {
      if (sendMailboxConnectionRefusal(reply, error)) return reply
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })
  app.post('/api/mailbox-connections/:id/transfer', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (actor.actor.actorType !== 'user') {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only the owner can transfer a mailbox.')
    }
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdSchema, request.params, reply)
    const body = parseInput(TransferPrivateMailboxBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      await transferPrivateMailbox(deps.prisma, {
        ...ownerInput(actor, params.id), recipientUserId: body.recipientUserId,
        teamId: selectedTeamIdOf(actor.tenant), requestId: actor.actionContext.requestId,
      }, { authorizeRecipient: async () =>
        (await privateMailboxRecipients(deps, actor, directory)).some((person) => person.id === body.recipientUserId) })
      return createApiResponse({ transferred: true })
    } catch (error) {
      if (sendMailboxConnectionRefusal(reply, error)) return reply
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })
}
