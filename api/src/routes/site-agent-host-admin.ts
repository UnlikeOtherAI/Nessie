import type { FastifyInstance } from 'fastify'
import { isAdminActor } from '@nessie/schemas'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { configureSiteAgentHostIdentity } from '../services/site-agent-host-authority.js'
import { SiteAgentHostPublicKey } from '../services/site-agent-host-handoff.js'
import { requireMailMutationRequest } from './connected-mail.js'
import { sendSiteAgentFailure } from './site-agent-conversation.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ installationId: z.string().uuid() }).strict()
const Input = z.object({ publicKey: SiteAgentHostPublicKey,
  externalTenantRef: z.string().regex(/^[A-Za-z0-9_-]{16,128}$/u), enabled: z.boolean() }).strict()
export const registerSiteAgentHostAdminRoutes = (app: FastifyInstance, deps: RouteDeps) => {
  app.get('/api/site-agents/:installationId/host-identity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!isAdminActor(actor)) return sendApiError(reply, 403, 'FORBIDDEN', 'An administrator is required.')
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    const row = await deps.prisma.siteAgentHostAuthorization.findFirst({ where: {
      installationId: params.installationId, installation: { organizationId: actor.tenant.organizationId,
        teamId: actor.tenant.teamId, deletedAt: null } },
      select: { enabled: true, revision: true, publicKey: true, externalTenantRef: true } })
    reply.header('Cache-Control', 'no-store')
    return createApiResponse(row)
  })
  app.post('/api/site-agents/:installationId/host-identity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!isAdminActor(actor)) return sendApiError(reply, 403, 'FORBIDDEN', 'An administrator is required.')
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(Input, request.body, reply)
    if (!params || !body) return reply
    try { return createApiResponse(await configureSiteAgentHostIdentity(deps.prisma,
      deps.humanAuthority, actor, params.installationId, body)) }
    catch (error) { return sendSiteAgentFailure(reply, error) }
  })
}
