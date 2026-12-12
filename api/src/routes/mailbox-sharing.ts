import { selectedTeamIdOf } from '@nessie/db'
import { CommsSourceAuthorityError } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { approveMailboxShare, MailboxShareError, canShareMailboxInTeam, reviewImapMailboxShare, stageMailboxShare,
  verifyMailboxShare } from '../services/comms/mailbox-sharing.js'
import { reviewGoogleMailboxShare, shareGoogleMailbox } from '../services/comms/gmail-sharing.js'
import { readRequestTeamName } from '../services/request-team-name.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

const Id = z.object({ id: z.string().uuid() })
const Stage = z.object({ id: z.string().uuid(), kind: z.literal('mailbox'),
  password: z.string().min(1).max(1024), shareExistingAndFutureMail: z.literal(true) }).strict()

export const registerMailboxSharing = (app: FastifyInstance, deps: RouteDeps) => {
  const actorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    if (actor.actionContext.agentCredentialId) {
      sendApiError(reply, 403, 'USER_REQUIRED', 'Open mailbox settings in your own session.')
      return null
    }
    reply.header('Cache-Control', 'private, no-store')
    return actor
  }
  const run = async <T>(reply: FastifyReply, work: () => Promise<T>) => {
    try { return createApiResponse(await work()) } catch (error) {
      if (error instanceof CommsSourceAuthorityError) {
        return sendApiError(reply, error.status === 'unavailable' ? 503 : 403, 'SOURCE_UNAVAILABLE',
          'The mailbox owner’s team access could not be confirmed.')
      }
      if (error instanceof MailboxShareError) {
        const status = error.code === 'TEAM_MEMBERSHIP_REQUIRED' ? 403
          : error.code === 'SOURCE_UNAVAILABLE' || error.code === 'SHARE_EXPIRED' ? 404 : 409
        return sendApiError(reply, status, error.code, 'The mailbox sharing request could not be completed.')
      }
      throw error
    }
  }
  app.get('/api/v1/comms/mailbox-shares/:kind/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const params = parseInput(Id.extend({ kind: z.enum(['google', 'mailbox']) }), request.params, reply, 'params')
    if (!params) return reply
    return run(reply, () => params.kind === 'google'
      ? reviewGoogleMailboxShare(deps.prisma, actor, params.id) : reviewImapMailboxShare(deps.prisma, actor, params.id))
  })
  app.post('/api/v1/comms/mailbox-shares/google/:id', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Id, request.params, reply, 'params')
    const reviewed = parseInput(z.object({ teamId: z.string().uuid(), address: z.string().email(),
      revision: z.number().int().nonnegative(), shareExistingAndFutureMail: z.literal(true) }).strict(),
        request.body, reply)
    if (!params || !reviewed) return reply
    return run(reply, () => shareGoogleMailbox(deps.prisma, actor, params.id, reviewed))
  })

  app.get('/api/v1/comms/mailbox-shares', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    const teamId = selectedTeamIdOf(actor.tenant)
    const organizationId = actor.tenant.organizationId
    const canApprove = await canShareMailboxInTeam(deps.prisma, actor)
    const teamName = await readRequestTeamName(deps.prisma, actor, teamId, {
      assuranceResolver: deps.uoaAssuranceResolver,
    })
    const rows = canApprove ? await deps.prisma.mailboxShareRequest.findMany({ where: {
      organizationId, teamId, expiresAt: { gt: new Date() },
      ownerUserId: actor.actor.actorId,
    }, select: { id: true, ownerUserId: true, sourceKind: true, sourceId: true, address: true,
      verifiedAt: true } }) : []
    return createApiResponse({ canApprove, teamName, requests: rows.map((row) => ({
      id: row.id, address: row.address, verified: Boolean(row.verifiedAt), own: row.ownerUserId === actor.actor.actorId,
      ...(row.ownerUserId === actor.actor.actorId ? { sourceId: row.sourceId, sourceKind: row.sourceKind } : {}),
    })) })
  })
  app.post('/api/v1/comms/mailbox-shares', async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const body = parseInput(Stage, request.body, reply)
    if (!body) return reply
    return run(reply, () => stageMailboxShare(deps, actor, { id: body.id, kind: body.kind }, body.password))
  })
  for (const action of ['verify', 'approve', 'cancel'] as const) {
    app.post(`/api/v1/comms/mailbox-shares/:id/${action}`, async (request, reply) => {
      const actor = actorFor(request, reply)
      if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
      const params = parseInput(Id, request.params, reply)
      if (!params) return reply
      return run(reply, async () => {
        if (action === 'approve') return approveMailboxShare(deps, actor, params.id)
        if (action === 'verify') await verifyMailboxShare(deps, actor, params.id)
        else {
          const removed = await deps.prisma.mailboxShareRequest.deleteMany({ where: {
            id: params.id, ownerUserId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
            teamId: selectedTeamIdOf(actor.tenant),
          } })
          if (!removed.count) throw new MailboxShareError('SHARE_EXPIRED')
        }
        return { changed: true }
      })
    })
  }
}
