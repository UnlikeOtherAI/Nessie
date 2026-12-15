import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { TransferPrivateMailboxBodySchema, UserRecordSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { requirePrivateMailboxOwner, transferPrivateMailbox,preparePrivateMailboxRecipients,
  isPreparedPrivateMailboxRecipient } from '@nessie/team-admin'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import { type UoaIdentityDirectory } from '../services/uoa-identity-directory.js'
import { toMemberDirectoryView } from '../services/users.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { sendMailboxConnectionRefusal } from './mailbox-connection-errors.js'
import type { RouteDeps } from './types.js'

const IdSchema = z.object({ id: z.string().uuid() }).strict()

type RecipientDirectory = {
  identities: UoaIdentityDirectory
}

/** The transfer picker and mutation ask the same live selected-team directory. */
export const privateMailboxRecipients = async (
  deps: RouteDeps, actor: AuthorizedActionContext,
    directory: RecipientDirectory = { identities: deps.uoaIdentityDirectory },
) => {
  const people = await listSelectedTeamPeople(deps.prisma,{
    organizationId:actor.tenant.organizationId,teamId:selectedTeamIdOf(actor.tenant),
    identity:actor.actionContext.uoaIdentity},directory.identities)
  if (!people.some(person=>person.id===actor.actor.actorId)) return []
  return toMemberDirectoryView(people,actor.actor.actorId).filter(person=>person.id!==actor.actor.actorId)

}

export const registerPrivateMailboxTransferRoutes = (
  app: FastifyInstance, deps: RouteDeps,
    directory: RecipientDirectory = { identities: deps.uoaIdentityDirectory },
): void => {
  const ownerInput = (actor: AuthorizedActionContext, connectionId: string) => ({
    connectionId, organizationId: actor.tenant.organizationId, ownerUserId: actor.actor.actorId,
  })
  app.get('/api/v1/comms/mailbox-connections/:id/transfer-recipients', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) {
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
  app.post('/api/v1/comms/mailbox-connections/:id/transfer', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (actor.actor.actorType !== 'user' || actor.actionContext.agentCredentialId) {
      return sendApiError(reply, 403, 'FORBIDDEN', 'Only the owner can transfer a mailbox.')
    }
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(IdSchema, request.params, reply)
    const body = parseInput(TransferPrivateMailboxBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      await requirePrivateMailboxOwner(deps.prisma,ownerInput(actor,params.id))
      const recipients=await preparePrivateMailboxRecipients(actor,()=>privateMailboxRecipients(deps,actor,directory))
      await transferPrivateMailbox(deps.prisma, {
        ...ownerInput(actor, params.id), recipientUserId: body.recipientUserId,
        teamId: selectedTeamIdOf(actor.tenant), requestId: actor.actionContext.requestId,
      }, { actorContext:actor,recipients,
        authorizeRecipient:async ()=>isPreparedPrivateMailboxRecipient(recipients,actor,body.recipientUserId) })
      return createApiResponse({ transferred: true })
    } catch (error) {
      if (sendMailboxConnectionRefusal(reply, error)) return reply
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })
}
