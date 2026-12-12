import { selectedTeamIdOf } from '@nessie/db'
import { captureSavedActorAuthority } from '@nessie/runtime'
import { TransferPrivateMailboxBodySchema, UserRecordSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { isPreparedPrivateMailboxRecipient, preparePrivateMailboxRecipients } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import { privateMailboxRecipients } from '../private-mailbox-transfer.js'
import { sendMemberManagementError } from '../member-management-errors.js'
import type { RouteDeps } from '../types.js'
import { GmailTransferError, transferMailCapabilities, transferSourceWhere } from '../../services/comms/gmail-transfer.js'

const Id = z.object({ id: z.string().uuid() })
const scopeOf = (actor: AuthorizedActionContext) => ({
  organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant), userId: actor.actor.actorId,
})

export const registerGmailTransferRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  const { prisma } = deps
  const human = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    if (actor.actionContext.agentCredentialId) {
      sendApiError(reply, 403, 'USER_REQUIRED', 'Open mailbox settings in your own session.')
      return null
    }
    reply.header('Cache-Control', 'private, no-store')
    return actor
  }
  app.get('/api/v1/comms/google/:id/transfer-recipients', async (request, reply) => {
    const actor = human(request, reply)
    const params = parseInput(Id, request.params, reply)
    if (!actor || !params) return reply
    const source = await prisma.commsConnection.findFirst({ where: {
      id: params.id, ...transferSourceWhere(scopeOf(actor)),
    } })
    if (!source || !transferMailCapabilities(source).includes('gmail.read')) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'This mailbox is unavailable for transfer.')
    }
    try {
      return createApiResponse({ users: UserRecordSchema.array().parse(await privateMailboxRecipients(deps, actor)) })
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })
  app.post('/api/v1/comms/google/:id/transfer', async (request, reply) => {
    const actor = human(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Id, request.params, reply)
    const input = parseInput(TransferPrivateMailboxBodySchema, request.body, reply)
    if (!params || !input) return reply
    const scope = scopeOf(actor)
    try {
      const people = await preparePrivateMailboxRecipients(actor, () => privateMailboxRecipients(deps, actor))
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${params.id}::uuid FOR UPDATE`
        const source = await tx.commsConnection.findFirst({ where: {
          ...transferSourceWhere(scope), id: params.id,
        } })
        const consent = await captureSavedActorAuthority(tx, scope, actor)
        if (!source || !transferMailCapabilities(source).includes('gmail.read') || consent.decision.status !== 'allowed'
          || !consent.origin || input.recipientUserId === scope.userId
          || !isPreparedPrivateMailboxRecipient(people, actor, input.recipientUserId)) {
          throw new GmailTransferError('transfer_unavailable')
        }
        // A new consent replaces the old invitation and invalidates any OAuth start bound to its id.
        await tx.gmailMailboxTransfer.deleteMany({ where: { sourceId: source.id } })
        await tx.gmailMailboxTransfer.create({ data: {
          sourceId: source.id, recipientUserId: input.recipientUserId,
          authorizationRevision: source.authorizationRevision,
          consentOrigin: consent.origin, expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        } })
      })
      return createApiResponse({ pending: true })
    } catch (error) {
      if (error instanceof GmailTransferError) {
        return sendApiError(reply, 409, 'TRANSFER_UNAVAILABLE', 'Refresh the mailbox and choose a current team member.')
      }
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })
  app.get('/api/v1/comms/google/transfers', async (request, reply) => {
    const actor = human(request, reply)
    if (!actor) return reply
    const scope = scopeOf(actor)
    const transfers = await prisma.gmailMailboxTransfer.findMany({ where: {
      expiresAt: { gt: new Date() }, source: {
        organizationId: scope.organizationId, teamId: scope.teamId, provider: 'google', status: 'active',
      }, OR: [{ recipientUserId: scope.userId }, { source: { ownerUserId: scope.userId } }],
    }, select: { id: true, recipientUserId: true, expiresAt: true, authorizationRevision: true, source: {
      select: { id: true, externalUserId: true, authorizationRevision: true },
    } } })
    return createApiResponse({ transfers: transfers.filter((row) =>
      row.authorizationRevision === row.source.authorizationRevision).map((row) => ({
      id: row.id, address: row.source.externalUserId, expiresAt: row.expiresAt.toISOString(),
      incoming: row.recipientUserId === scope.userId,
      ...(row.recipientUserId === scope.userId ? {} : { sourceId: row.source.id }),
    })) })
  })
  app.post('/api/v1/comms/google/transfers/:id/cancel', async (request, reply) => {
    const actor = human(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(Id, request.params, reply)
    if (!params) return reply
    const scope = scopeOf(actor)
    const removed = await prisma.gmailMailboxTransfer.deleteMany({ where: {
      id: params.id, source: { organizationId: scope.organizationId, teamId: scope.teamId },
      OR: [{ recipientUserId: scope.userId }, { source: { ownerUserId: scope.userId } }],
    } })
    if (!removed.count) return sendApiError(reply, 404, 'NOT_FOUND', 'This request has ended.')
    return createApiResponse({ cancelled: true })
  })
}
