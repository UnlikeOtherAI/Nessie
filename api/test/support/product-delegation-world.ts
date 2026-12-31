import type { PrismaClient } from '@prisma/client'
import { UoaOrgRequestRejectedError, type UoaDeepTestComplianceClient } from '@nessie/runtime'
import Fastify from 'fastify'

import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { createRequestHelpers } from '../../src/lib/request-helpers.js'
import { registerMcpEndpointRoutes } from '../../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { createProductDelegationService } from '../../src/services/product-delegation/service.js'
import type { UoaRequestAuthorization } from '../../src/services/uoa-request-authorization.js'
import { inWorld, type World } from './deeptest-review-world.js'
import { AUDIENCE, keyServer, proofsFor, registry, rpc, UOA_ISSUER, type Person, type Tampering } from './product-delegation.js'

// Team names are asked of UnlikeOtherAI, which does not answer here.
process.env.UOA_BASE_URL = UOA_ISSUER

type Answer = Record<string, unknown> & { code?: string; error?: unknown }

/** The real gate and the real endpoint over a real database; only UnlikeOtherAI and DeepTest are stand-ins. */
const deepTestCalls = async (w: World, prisma: PrismaClient) => {
  const organization = await prisma.organization.findUniqueOrThrow({ where: { id: w.actor.tenant.organizationId } })
  const team = await prisma.team.update({ where: { id: w.actor.tenant.teamId as string },
    data: { externalOrgId: organization.externalOrgId } })
  const person: Person = { subject: w.user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 1 }
  const state = {
    authority: { status: 'allowed', role: 'member', teamRoles: { [person.teamId]: 'member' },
      externalTeamIds: [person.teamId] } as UoaRequestAuthorization,
    identity: 'verified' as 'none' | 'refused' | 'verified',
  }
  const identityAnswer = () => {
    if (state.identity === 'refused') throw new UoaOrgRequestRejectedError('[uoa] refused (401)', 401)
    return { state: state.identity }
  }
  const compliance = {
    getKycStatus: async () => ({ self: identityAnswer(), members: {} }),
    getOrgContract: async () => ({ viewer_kyc: identityAnswer(), agreement: { state: 'signed' } }),
  } as unknown as UoaDeepTestComplianceClient
  const authorizeUoa = async () => state.authority
  const config = { mode: 'selfHosted', api: { publicUrl: AUDIENCE, mcpAliasOrigins: [], rateLimit: {} } }
  const app = Fastify()
  registerGlobalAuthHook(app, {
    authenticateRequest: (async () => null) as never, config: config as never, prisma, rateLimiter: {} as never,
    productDelegation: createProductDelegationService(prisma, {
      authorize: authorizeUoa, fetchKeys: keyServer().fetchKeys, registry, uoaIssuer: UOA_ISSUER }),
  })
  registerMcpEndpointRoutes(app, {
    ...createRequestHelpers(prisma, undefined, compliance), authorizeUoa, authSecret: 'synthetic-auth-secret', config,
    deepTestClient: w.deps.deepTestClient, encryptionKeyRing: w.deps.encryptionKeyRing,
    personDisplays: w.deps.personDisplays, prisma, uoaDeepTestCompliance: compliance,
  } as unknown as RouteDeps)
  // The transport owns the raw response, so it needs a real socket.
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  const post = async (headers: Record<string, string>, body: unknown) => {
    const response = await fetch(`${origin}/mcp`, { method: 'POST', body: JSON.stringify(body),
      headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json', connection: 'close',
        ...headers } })
    return { status: response.status, text: await response.text() }
  }
  const call = async (name: string, args: Record<string, unknown> = {}, change: Tampering = {}): Promise<Answer> => {
    const request = { name, arguments: args }
    const { status, text } = await post(await proofsFor(person, request, change), rpc(request))
    if (status !== 200) return { status, ...JSON.parse(text).error }
    const data = text.split('\n').find((line) => line.startsWith('data: '))!.slice(6)
    return JSON.parse(JSON.parse(data).result.content[0].text)
  }
  return { app, call, organization, origin, person, state, team }
}

/** An ordinary member of a team with one project, whom DeepTest can call for. */
export const linked = (name: string, run: (w: World, d: Awaited<ReturnType<typeof deepTestCalls>>, prisma: PrismaClient) => Promise<void>) =>
  inWorld(name, async (w, prisma) => {
    const d = await deepTestCalls(w, prisma)
    // An ordinary member of the team, so that nothing is open to them as an administrator.
    await prisma.organizationMember.updateMany({ where: { userId: w.user.id }, data: { role: 'member' } })
    await prisma.teamMember.create({ data: { teamId: d.team.id, userId: w.user.id } })
    await prisma.projectMember.create({ data: { projectId: w.project.id, userId: w.user.id } })
    try {
      await run(w, d, prisma)
    } finally {
      await d.app.close()
    }
  })
