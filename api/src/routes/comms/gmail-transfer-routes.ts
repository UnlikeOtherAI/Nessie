import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { captureSavedActorAuthority } from '@nessie/runtime'
import { TransferPrivateMailboxBodySchema, UserRecordSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { isPreparedPrivateMailboxRecipient, preparePrivateMailboxRecipients } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import { privateMailboxRecipients } from '../private-mailbox-transfer.js'
import { sendMemberManagementError } from '../member-management-errors.js'
import type { RouteDeps } from '../types.js'
import { GmailTransferError, parseStoredGmailTransfer, transferMailCapabilities, transferSourceWhere } from './gmail-transfer.js'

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
  app.get('/api/comms/google/:id/transfer-recipients', async (request, reply) => {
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
  app.post('/api/comms/google/:id/transfer', async (request, reply) => {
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
        await tx.commsConnection.update({
          where: { id: source.id },
          data: {
            pendingTransfer: {
              id: randomUUID(),
              recipientUserId: input.recipientUserId,
              authorizationRevision: source.authorizationRevision,
              consentOrigin: consent.origin,
            } as unknown as Prisma.InputJsonValue,
            pendingTransferExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        })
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
  app.get('/api/comms/google/transfers', async (request, reply) => {
    const actor = human(request, reply)
    if (!actor) return reply
    const scope = scopeOf(actor)
    const sources = await prisma.commsConnection.findMany({ where: {
      organizationId: scope.organizationId, teamId: scope.teamId, provider: 'google', status: 'active',
      pendingTransferExpiresAt: { gt: new Date() },
    }, select: {
      id: true, ownerUserId: true, externalUserId: true, authorizationRevision: true,
      pendingTransfer: true, pendingTransferExpiresAt: true,
    } })
    const transfers = sources.flatMap((source) => {
      const row = parseStoredGmailTransfer(source.pendingTransfer)
      if (!row || !source.pendingTransferExpiresAt) return []
      if (row.recipientUserId !== scope.userId && source.ownerUserId !== scope.userId) return []
      if (row.authorizationRevision !== source.authorizationRevision) return []
      return [{
        id: row.id, address: source.externalUserId, expiresAt: source.pendingTransferExpiresAt.toISOString(),
        incoming: row.recipientUserId === scope.userId,
        ...(row.recipientUserId === scope.userId ? {} : { sourceId: source.id }),
      }]
    })
    return createApiResponse({ transfers })
  })
  app.post('/api/comms/google/transfers/:id/cancel', async (request, reply) => {
    const actor = human(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    const params = parseInput(Id, request.params, reply)
    if (!params) return reply
    const scope = scopeOf(actor)
    const candidates = await prisma.commsConnection.findMany({
      where: { organizationId: scope.organizationId, teamId: scope.teamId, pendingTransferExpiresAt: { not: null } },
      select: { id: true, ownerUserId: true, pendingTransfer: true },
    })
    const target = candidates.find((source) => {
      const row = parseStoredGmailTransfer(source.pendingTransfer)
      return row && row.id === params.id && (row.recipientUserId === scope.userId || source.ownerUserId === scope.userId)
    })
    if (!target) return sendApiError(reply, 404, 'NOT_FOUND', 'This request has ended.')
    await prisma.commsConnection.update({
      where: { id: target.id },
      data: { pendingTransfer: Prisma.DbNull, pendingTransferExpiresAt: null },
    })
    return createApiResponse({ cancelled: true })
  })
}
