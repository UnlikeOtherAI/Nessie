import { createHash, timingSafeEqual } from 'node:crypto'
import { isAdminActor } from '@nessie/schemas'
import { appleBusinessAccount, AppleInbound, AppleReports, receiveAppleMessage, receiveAppleReceipt } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { visibleCommsTeamIds } from '../../services/comms/access.js'
import { requireMailMutationRequest } from '../connected-mail-route-context.js'
import type { RouteDeps } from '../types.js'

export function registerAppleBusiness(app: FastifyInstance, deps: RouteDeps) {
  const brand = appleBusinessAccount()
  app.get('/api/v1/comms/apple-business/status', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const allowed = brand && !actor.actionContext.agentCredentialId && isAdminActor(actor)
      && actor.tenant.organizationId === brand.organizationId
      && (await visibleCommsTeamIds(deps.prisma, actor)).includes(brand.teamId)
    return createApiResponse({ label: allowed ? brand.label : null })
  })
  app.post('/api/v1/comms/apple-business/connect', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)
      || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    if (!brand || actor.actionContext.agentCredentialId || !isAdminActor(actor)
      || actor.tenant.organizationId !== brand.organizationId
      || !(await visibleCommsTeamIds(deps.prisma, actor)).includes(brand.teamId))
      return sendApiError(reply, 403, 'FORBIDDEN', 'Brand unavailable')
    const key = { provider: 'apple_business' as const, externalAccountId: brand.businessId,
      organizationId: brand.organizationId }
    const endpoint = await deps.prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${brand.businessId}))`
      const existing = await tx.commsEndpoint.findFirst({ where: { provider: key.provider,
        externalAccountId: key.externalAccountId } })
      if (existing && (existing.teamId !== brand.teamId || existing.organizationId !== key.organizationId)) return null
      if (existing) return tx.commsEndpoint.update({ where: { id: existing.id },
        data: { status: 'active', label: brand.label } })
      return tx.commsEndpoint.create({ data: { ...key, teamId: brand.teamId, label: brand.label,
        address: brand.businessId,
        audience: 'team', sharedAt: new Date(), status: 'active', grants: { create: { userId: actor.actor.actorId,
          role: 'manager', grantedByUserId: actor.actor.actorId } } } })
    })
    return endpoint ? createApiResponse({ id: endpoint.id })
      : sendApiError(reply, 409, 'ACCOUNT_CONNECTED_ELSEWHERE', 'Brand already connected')
  })
  for (const kind of ['inbound', 'delivery'] as const) {
    const options = { config: { public: true }, bodyLimit: 2 * 1024 * 1024 }
    app.post('/api/comms/apple-business/events/' + kind, options, async (request, reply) => {
      if (!brand) return reply.code(404).send()
      const expected = 'Basic ' + Buffer.from(brand.businessId + ':' + brand.webhookPassword).toString('base64')
      const digest = (s: string) => createHash('sha256').update(s).digest()
      if (!timingSafeEqual(digest(expected), digest(request.headers.authorization ?? ''))) return reply.code(401).send()
      if (kind === 'inbound') {
        const body = parseInput(AppleInbound, request.body, reply)
        if (!body) return reply
        for (const event of body.results) await receiveAppleMessage(deps.prisma, brand, event)
      } else {
        const body = parseInput(AppleReports, request.body, reply)
        if (!body) return reply
        for (const event of body.results) await receiveAppleReceipt(deps.prisma, brand, event)
      }
      return reply.code(204).send()
    })
  }
}
