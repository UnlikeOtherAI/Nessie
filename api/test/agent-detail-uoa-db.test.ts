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
import { createAgentRecord, listAgentsPage } from '@nessie/team-admin'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-agent-detail-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem',
}).toString()

databaseTest('the UOA agent offered by the list opens with original custody and respects team and revocation', async t => {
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
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Sales' } })
  const team = await prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })
  const otherTeam = await prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })
  const identity = {
    subject: user.uoaSub!, organizationId: organization.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 4, assuranceCredentialId: credentialId,
  }
  const settings = {
    authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
    kid: 'test', clientSecret: 'fixture', privateKeyPem,
  }
  await prisma.uoaAssuranceCredential.create({ data: {
    id: credentialId, assuranceId: 'agent-detail-assurance', subject: identity.subject,
    organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference'),
  } })
  const admission = createUoaHumanAdmission(prisma, {
    settings, assuranceResolver: createUoaAssuranceResolver(prisma, encryption),
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
      ok: true, active: true, assurance_id: 'agent-detail-assurance', method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString(),
    } : { org: {
      org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'member' },
    } }), { status: 200 }),
  })
  const source = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'agent-detail', uoaIdentity: identity },
  })
  const prepared = await prepareActorHumanAuthority(admission, source)
  assert.ok(prepared.actorContext)
  const originalActor = prepared.actorContext
  const agent = await createAgentRecord(prisma, {
    name: 'The Sales Guy', role: 'researcher', organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, sourceActor: originalActor,
  })
  const foreignAgent = await prisma.agent.create({ data: {
    name: 'Other team', role: 'researcher', organizationId: organization.id, teamId: otherTeam.id,
    projectId: project.id,
  } })
  const listed = await listAgentsPage(prisma, {
    userId: user.id, organizationId: organization.id, teamId: team.id, includeUnbound: true,
    sourceActor: originalActor,
  }, 'shared')
  assert.equal(listed.data.some(row => row.id === agent.id), true)
  let actor = originalActor
  registerAgentIndexRoutes(app, {
    prisma, requireActorContext: () => actor,
  } as unknown as Parameters<typeof registerAgentIndexRoutes>[1])
  const detail = await app.inject({ url: `/api/agents/${agent.id}` })
  assert.equal(detail.statusCode, 200, detail.body)
  assert.equal(detail.json().data.id, agent.id)
  assert.equal(detail.json().data.name, 'The Sales Guy')
  assert.equal((await app.inject({ url: `/api/agents/${foreignAgent.id}` })).statusCode, 404)
  actor = JSON.parse(JSON.stringify(originalActor))
  assert.equal((await app.inject({ url: `/api/agents/${agent.id}` })).statusCode, 404)
  actor = originalActor
  await prisma.uoaAssuranceCredential.update({ where: { id: credentialId }, data: { revokedAt: new Date() } })
  assert.equal((await app.inject({ url: `/api/agents/${agent.id}` })).statusCode, 404)
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
})
