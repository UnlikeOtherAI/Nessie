import type { FastifyInstance } from 'fastify'
import { isAdminActor } from '@nessie/schemas'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { configureSiteAgentHostIdentity, parseSiteAgentHostAuthorization, prepareSiteAgentHostAuthorization } from '../services/site-agent-host-authority.js'
import { SiteAgentError } from '../services/site-agent-authority.js'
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
    if (!isAdminActor(actor) || !actor.tenant.teamId) return sendApiError(reply, 403, 'FORBIDDEN', 'An administrator is required.')
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    const inst = await deps.prisma.siteAgentInstallation.findFirst({ where: {
      id: params.installationId, organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId, deletedAt: null },
      select: { hostAuthorization: true },
    })
    const row = parseSiteAgentHostAuthorization(inst?.hostAuthorization)
    reply.header('Cache-Control', 'no-store')
    if (!row) return createApiResponse(null)
    let health: 'ready' | 'disabled' | 'reauthorization_required' | 'unavailable' = row.enabled ? 'ready' : 'disabled'
    if (row.enabled) {
      try { await prepareSiteAgentHostAuthorization(deps.prisma, deps.humanAuthority, row) }
      catch (error) {
        if (!(error instanceof SiteAgentError)) throw error
        health = error.code === 'SITE_AGENT_UNAVAILABLE' ? 'unavailable' : 'reauthorization_required'
      }
    }
    return createApiResponse({ enabled: row.enabled, revision: row.revision, publicKey: row.publicKey,
      externalTenantRef: row.externalTenantRef, health })
  })
  app.post('/api/site-agents/:installationId/host-identity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    if (!isAdminActor(actor) || !actor.tenant.teamId) return sendApiError(reply, 403, 'FORBIDDEN', 'An administrator is required.')
    if (!requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(Input, request.body, reply)
    if (!params || !body) return reply
    try { return createApiResponse(await configureSiteAgentHostIdentity(deps.prisma,
      deps.humanAuthority, actor, params.installationId, body)) }
    catch (error) { return sendSiteAgentFailure(reply, error) }
  })
}
