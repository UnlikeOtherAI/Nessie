import type { FastifyInstance } from 'fastify'
import { approveT3PairedLaunchGrant, listT3PairedLaunchGrantChoices, revokeT3PairedLaunchGrant } from '@nessie/executor-manage'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { sendT3EnvironmentError } from './t3-environment-directory.js'
import type { RouteDeps } from './types.js'

const path = '/api/v1/integrations/mcp/agent-access/credentials/:credentialId/t3-launch-grants'
const credential = z.object({ credentialId: z.string().uuid() }).strict()
const revocation = credential.extend({ grantId: z.string().uuid() })
const approval = z.object({ routeKey: z.string().uuid(), environmentId: z.string().min(1).max(1024),
  agentId: z.string().uuid(), teamId: z.string().uuid() }).strict()

/** A personal browser session owns this setting. These routes accept no paired token. */
export function registerMcpT3LaunchGrantRoutes(app: FastifyInstance, deps: RouteDeps) {
  app.get(path, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(credential, request.params, reply, 'params')
    if (!actor || !params) return reply
    reply.header('Cache-Control', 'private, no-store')
    try {
      return createApiResponse(await listT3PairedLaunchGrantChoices({
        prisma: deps.prisma, humanAuthority: deps.humanAuthority,
        publicOrigin: resolvePublicOrigin(request, deps.config),
      }, actor, params.credentialId))
    } catch (error) {
      if (sendT3EnvironmentError(reply, error)) return reply
      throw error
    }
  })
  app.post(path, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(credential, request.params, reply, 'params')
    if (!actor || !params) return reply
    const input = parseInput(approval, request.body, reply)
    if (!input) return reply
    try {
      return createApiResponse(await approveT3PairedLaunchGrant({
        prisma: deps.prisma, humanAuthority: deps.humanAuthority,
        publicOrigin: resolvePublicOrigin(request, deps.config),
      }, actor, params.credentialId, input))
    } catch (error) {
      if (sendT3EnvironmentError(reply, error)) return reply
      throw error
    }
  })
  app.delete(path + '/:grantId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(revocation, request.params, reply, 'params')
    if (!actor || !params) return reply
    try {
      return createApiResponse(await revokeT3PairedLaunchGrant({
        prisma: deps.prisma, humanAuthority: deps.humanAuthority,
        publicOrigin: resolvePublicOrigin(request, deps.config),
      }, actor, params.credentialId, params.grantId))
    } catch (error) {
      if (sendT3EnvironmentError(reply, error)) return reply
      throw error
    }
  })
}
