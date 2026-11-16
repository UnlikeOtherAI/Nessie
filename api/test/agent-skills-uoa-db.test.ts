import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import {
  createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing,
} from '@nessie/runtime'
import { createAgentRecord, getAgentStorePublication, resolveAgentPublishAuthority } from '@nessie/team-admin'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import { registerAgentSkillRoutes } from '../src/routes/agent-skills.js'
import { registerAgentPageTabRoutes } from '../src/routes/agent-page-tabs.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-agent-skills-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem',
}).toString()
const settings = {
  authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
  kid: 'test', clientSecret: 'fixture', privateKeyPem,
}
// A UOA deployment configures these, and only the app's own admission holds
// the assurance resolver. A read that rebuilds its UOA call from the session's
// identity fields finds these settings and no resolver, which is the state the
// Skills routes answered "Agent not found" from on production.
const deployment = {
  UOA_BASE_URL: settings.authBaseUrl, UOA_DOMAIN: settings.sourceDomain, UOA_CONFIG_URL: settings.configUrl,
  UOA_CONFIG_JWT_KID: settings.kid, UOA_CLIENT_SECRET: settings.clientSecret,
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKeyPem).toString('base64'),
}

databaseTest('the Skills routes of a UOA team answer from the request’s original authority', async t => {
  const previous = Object.fromEntries(Object.keys(deployment).map(key => [key, process.env[key]]))
  Object.assign(process.env, deployment)
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const credentialId = randomUUID()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: credentialId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })
  const project = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Sales', visibility: 'protected',
  } })
  const team = await prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const otherTeam = await prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })
  const identity = {
    subject: user.uoaSub!, organizationId: organization.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 4, assuranceCredentialId: credentialId,
  }
  await prisma.uoaAssuranceCredential.create({ data: {
    id: credentialId, assuranceId: 'agent-skills-assurance', subject: identity.subject,
    organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference'),
  } })
  let uoaCalls = 0
  const uoaReadDeps = {
    settings, assuranceResolver: createUoaAssuranceResolver(prisma, encryption),
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => {
      uoaCalls++
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
      ok: true, active: true, assurance_id: 'agent-skills-assurance', method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString(),
    } : { org: {
      org_id: identity.organizationId, org_role: 'owner', teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'admin' },
    } }), { status: 200 })
    },
  }
  const admission = createUoaHumanAdmission(prisma, uoaReadDeps)
  const prepared = await prepareActorHumanAuthority(admission, AuthorizedActionContextSchema.parse({
    // Request admission stamps the live organisation role on the actor.
    actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'agent-skills', uoaIdentity: identity },
  }))
  assert.ok(prepared.actorContext)
  const originalActor = prepared.actorContext
  // An ordinary shared agent its reader owns: the agent of the production report.
  const agent = await createAgentRecord(prisma, {
    name: 'Joska', role: 'researcher', organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, sourceActor: originalActor,
  })
  const foreignAgent = await prisma.agent.create({ data: {
    name: 'Other team', role: 'researcher', organizationId: organization.id, teamId: otherTeam.id,
    projectId: project.id,
  } })
  const systemAgent = await prisma.agent.create({ data: {
    name: 'Agent Designer', role: 'assistant', systemManaged: true,
    organizationId: organization.id, teamId: team.id, projectId: project.id,
  } })
  let actor = originalActor
  const deps = { prisma, requireActorContext: () => actor }
  registerApiErrorHandler(app)
  registerAgentIndexRoutes(app, deps as unknown as Parameters<typeof registerAgentIndexRoutes>[1])
  registerAgentSkillRoutes(app, deps as unknown as Parameters<typeof registerAgentSkillRoutes>[1])
  registerAgentPageTabRoutes(app, deps as unknown as Parameters<typeof registerAgentPageTabRoutes>[1])
  // The separate reads and their initial tab composite share the original admission.
  const reads = ['/skills', '/skills/catalogue?direction=forward&limit=10', '/skills/categories?limit=50',
    '/page/skills?limit=10']
  const all = (status: number) => Object.fromEntries(reads.map(read => [read, status]))
  const answers = async (agentId: string) => {
    const statuses: Record<string, number> = {}
    for (const read of reads) statuses[read] = (await app.inject({ url: `/api/agents/${agentId}${read}` })).statusCode
    return statuses
  }

  // The agent record, separate Skills reads and composite agree on access.
  const detail = await app.inject({ url: `/api/agents/${agent.id}` })
  assert.equal(detail.statusCode, 200, detail.body)
  assert.deepEqual(await answers(agent.id), all(200), 'an agent whose record loads has readable skills')
  const policy = (await app.inject({ url: `/api/agents/${agent.id}/skills` })).json().data
  assert.equal(policy.canEdit, true, 'its owner, an organisation owner, may change its skills')
  assert.equal(policy.mode, 'all_published')
  const beforeTab = uoaCalls
  const tab = await app.inject({ url: `/api/agents/${agent.id}/page/skills?limit=10` })
  assert.equal(tab.statusCode, 200, tab.body)
  assert.deepEqual(tab.json().data.policy, policy)
  assert.equal(uoaCalls, beforeTab, 'the composite consumes admission without another UOA round trip')
  const saved = await app.inject({ method: 'PUT', url: `/api/agents/${agent.id}/skills`,
    payload: { mode: 'selected_only', revision: 0, selections: [] } })
  assert.equal(saved.statusCode, 200, saved.body)
  assert.equal(saved.json().data.mode, 'selected_only', 'the write consumes the same authority under its lock')

  const builtIn = await app.inject({ url: `/api/agents/${systemAgent.id}/skills` })
  assert.equal(builtIn.statusCode, 200, builtIn.body)
  assert.equal(builtIn.json().data.canEdit, false)

  // The agent page's Agent Store read and the publish gate rebuilt the same
  // resolver-less UOA read, so an owner was told the agent was not theirs to
  // publish and the gate answered "Agent not found".
  const store = { canReadAgentDocumentsHome: async () => true } as unknown as Parameters<
    typeof getAgentStorePublication>[1]
  const publication = await getAgentStorePublication(prisma, store, originalActor, agent.id)
  assert.equal(publication.notPublishableReason, null)
  assert.equal(publication.publishable, true, 'its owner may publish it')
  assert.equal((await resolveAgentPublishAuthority(prisma, store, originalActor, agent.id)).agent.id, agent.id)

  // The selected team is still the boundary: another team's agent is not found.
  assert.deepEqual(await answers(foreignAgent.id), all(404))
  assert.equal((await app.inject({ method: 'PUT', url: `/api/agents/${foreignAgent.id}/skills`,
    payload: { mode: 'selected_only', revision: 0, selections: [] } })).statusCode, 404)

  // A serialized actor carries no admission receipt, so its access cannot be
  // checked. That is neither a yes nor "no such agent": the client keeps the
  // agent's page and offers the Skills tab's Retry.
  actor = JSON.parse(JSON.stringify(originalActor))
  assert.deepEqual(await answers(agent.id), all(503))
  assert.deepEqual(await answers(systemAgent.id), all(503))
  const unavailable = await app.inject({ url: `/api/agents/${agent.id}/skills` })
  assert.equal(unavailable.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE', unavailable.body)
  const refusedWrite = await app.inject({ method: 'PUT', url: `/api/agents/${agent.id}/skills`,
    payload: { mode: 'all_published', revision: 1, selections: [] } })
  assert.equal(refusedWrite.statusCode, 503, refusedWrite.body)
  assert.equal((await prisma.agentSkillPolicy.findUniqueOrThrow({ where: { agentId: agent.id } })).mode,
    'selected_only', 'an unverifiable write changes nothing')
  assert.equal((await app.inject({ url: `/api/agents/${randomUUID()}/skills` })).statusCode, 404,
    'an agent that does not exist is still not found')

  // Revoked custody is an authoritative refusal, answered as the agent read answers it.
  actor = originalActor
  await prisma.uoaAssuranceCredential.update({ where: { id: credentialId }, data: { revokedAt: new Date() } })
  assert.deepEqual(await answers(agent.id), all(404))
  assert.equal((await app.inject({ url: `/api/agents/${agent.id}` })).statusCode, 404)
})
