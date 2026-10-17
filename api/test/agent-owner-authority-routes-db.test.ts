import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { createFileService, getStorage } from '@nessie/runtime'
import { registerAgentConfigurationRoutes } from '../src/routes/agent-configuration-routes.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const restoreUoaEnvironment = (): (() => void) => {
  const previous = Object.fromEntries([
    'UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
    'UOA_CONFIG_URL', 'UOA_DOMAIN', 'UOA_JWKS_URL', 'UOA_REDIRECT_URL',
  ].map(key => [key, process.env[key]]))
  const keyPair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  Object.assign(process.env, {
    UOA_BASE_URL: 'https://uoa.example.test',
    UOA_CLIENT_SECRET: 'owner-route-test-secret',
    UOA_CONFIG_JWT_KID: `owner-route-${randomUUID()}`,
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(keyPair.privateKey.export({
      format: 'pem', type: 'pkcs8',
    })).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.example.test/config',
    UOA_DOMAIN: 'nessie.example.test',
    UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
    UOA_REDIRECT_URL: 'https://app.example.test/auth/uoa/callback',
  })
  return () => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

dbTest('PUT agent owner uses the actor live identity and exact-team roster at the HTTP boundary', async () => {
  const restoreEnvironment = restoreUoaEnvironment()
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  const suffix = randomUUID()
  const organizationId = randomUUID()
  const actorUserId = randomUUID()
  const previousOwnerUserId = randomUUID()
  const nextOwnerUserId = randomUUID()
  const agentId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const externalOrgId = `uoa-owner-route-org-${suffix}`
  const externalTeamId = `uoa-owner-route-team-${suffix}`
  const actorSubject = `uoa-owner-route-actor-${suffix}`
  const previousOwnerSubject = `uoa-owner-route-previous-${suffix}`
  const nextOwnerSubject = `uoa-owner-route-next-${suffix}`
  const identity: UoaSessionIdentity = {
    organizationId: externalOrgId,
    subject: actorSubject,
    teamId: externalTeamId,
    tokenVersion: 4,
  }
  let available = true
  let activeSubjects = new Set([actorSubject, previousOwnerSubject, nextOwnerSubject])
  const rosterDeps = {
    uoaConfigured: true,
    resolveHost: async () => ['8.8.8.8'],
    fetchImpl: async (input: RequestInfo | URL): Promise<Response> => {
      if (!available) throw new Error('fixture UOA authority unavailable')
      const url = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url)
      if (url.pathname === '/org/me') {
        return Response.json({ org: {
          org_id: externalOrgId,
          org_role: 'owner',
          teams: [externalTeamId],
          team_roles: { [externalTeamId]: 'admin' },
        } })
      }
      assert.equal(url.pathname, `/org/organisations/${externalOrgId}/teams/${externalTeamId}/members`)
      return Response.json({ data: [...activeSubjects].map(subject => ({
        subject,
        status: 'ACTIVE',
        teamRole: 'member',
        identity: { displayName: `Live ${subject}` },
      })), meta: { hasMore: false } })
    },
  }
  const actorContext: AuthorizedActionContext = {
    actor: { actorId: actorUserId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId, teamId, projectId },
    actionContext: { requestId: randomUUID(), uoaIdentity: identity },
  }
  const config = loadConfig()
  const routeDeps = {
    prisma,
    config,
    fileService: createFileService({
      maxUploadBytes: config.storage.maxUploadBytes,
      prisma,
      storage: getStorage({ localPath: config.storage.localPath ?? join(tmpdir(), `owner-route-${suffix}`),
        provider: 'filesystem' }),
    }),
    ledgerIdentity: null,
    realtimeHub: { publishWs: async () => undefined },
    requireActorContext: () => actorContext,
    isAgentAccessibleToActor: async () => true,
    subscriptionSecrets: null,
  } satisfies Parameters<typeof registerAgentConfigurationRoutes>[1]
  const coreKnowledge = {
    buildViewer: async () => { throw new Error('knowledge viewer is not expected for owner updates') },
    provider: createNativeKnowledgeProvider(prisma),
  } satisfies Parameters<typeof registerAgentConfigurationRoutes>[2]

  try {
    await prisma.organization.create({ data: { id: organizationId, name: null, externalOrgId } })
    await prisma.user.createMany({ data: [
      { id: actorUserId, uoaSub: actorSubject },
      { id: previousOwnerUserId, uoaSub: previousOwnerSubject },
      { id: nextOwnerUserId, uoaSub: nextOwnerSubject },
    ] })
    await prisma.organizationPrincipal.createMany({ data: [
      { organizationId, userId: actorUserId, uoaSub: actorSubject },
      { organizationId, userId: previousOwnerUserId, uoaSub: previousOwnerSubject },
      { organizationId, userId: nextOwnerUserId, uoaSub: nextOwnerSubject },
    ] })
    await prisma.productAccountLink.create({ data: {
      organizationId,
      userId: actorUserId,
      productSlug: 'nessie',
      status: 'linked',
      activeOrgId: externalOrgId,
      activeTeamId: externalTeamId,
      uoaSub: actorSubject,
      uoaTokenVersion: identity.tokenVersion,
    } })
    const project = await prisma.project.create({ data: { id: projectId, name: null, organizationId } })
    await prisma.team.create({ data: { id: teamId, name: null, projectId,
      externalOrgId, externalTeamId } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId } })
    await prisma.agent.create({ data: {
      id: agentId,
      name: `Owner route ${suffix}`,
      organizationId,
      teamId,
      ownerUserId: previousOwnerUserId,
      visibility: 'team',
    } })
    assert.equal(await prisma.agent.count({ where: { id: agentId, organizationId } }), 1)

    registerAgentConfigurationRoutes(app, routeDeps, coreKnowledge, rosterDeps)

    const response = await app.inject({
      method: 'PUT',
      url: `/api/agents/${agentId}`,
      payload: { ownerUserId: nextOwnerUserId },
    })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().data.ownerUserId, nextOwnerUserId)
    assert.equal(response.json().data.owner.displayName, `Live ${nextOwnerSubject}`)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId } }), 0)
    const copiedProfiles = await prisma.user.findMany({
      where: { id: { in: [actorUserId, previousOwnerUserId, nextOwnerUserId] } },
      select: { displayName: true, email: true, avatarUrl: true, passwordHash: true },
    })
    assert.ok(copiedProfiles.every(user => user.displayName === null && user.email === null
      && user.avatarUrl === null && user.passwordHash === null))

    const absentTargetUserId = randomUUID()
    const denied = await app.inject({ method: 'PUT', url: `/api/agents/${agentId}`,
      payload: { ownerUserId: absentTargetUserId } })
    assert.equal(denied.statusCode, 403, denied.body)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).ownerUserId,
      nextOwnerUserId)

    available = false
    const outage = await app.inject({ method: 'PUT', url: `/api/agents/${agentId}`,
      payload: { ownerUserId: previousOwnerUserId } })
    assert.equal(outage.statusCode, 503, outage.body)
    assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })).ownerUserId,
      nextOwnerUserId)
  } finally {
    try {
      await app.close()
      await prisma.agent.deleteMany({ where: { id: agentId } })
      await prisma.organization.deleteMany({ where: { id: organizationId } })
      await prisma.user.deleteMany({ where: { id: { in: [actorUserId, previousOwnerUserId, nextOwnerUserId] } } })
    } finally {
      await prisma.$disconnect()
      restoreEnvironment()
    }
  }
})
