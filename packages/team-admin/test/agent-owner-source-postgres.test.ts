import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createUoaHumanAdmission, createUoaAssuranceResolver, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing } from '@nessie/runtime'
import { listAgentsForUser, findEntitledAgent, listAgentsPage } from '../src/agent-list.js'
import { createAgentRecord } from '../src/agent-create.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-agent-owner-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

databaseTest('bound private creation consumes original custody without membership copies or profile fallback', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const proofId = randomUUID()
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: proofId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Product workspace' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  const identity = { subject: user.uoaSub!, organizationId: organization.externalOrgId!,
    teamId: team.externalTeamId!, tokenVersion: 4, assuranceCredentialId: proofId }
  await prisma.uoaAssuranceCredential.create({ data: { id: proofId, assuranceId: 'upstream-assurance',
    subject: identity.subject, organizationId: identity.organizationId, teamId: identity.teamId,
    tokenVersion: identity.tokenVersion, clientDomain: settings.sourceDomain,
    expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference') } })
  let requests = 0
  let inTransaction = false
  const admission = createUoaHumanAdmission(prisma, { settings,
    assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => {
      assert.equal(inTransaction, false, 'owner admission performs no HTTP under product locks')
      requests++
      return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
        ok: true, active: true, assurance_id: 'upstream-assurance', method: 'sso', policy_generation: 1,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        recheck_by: new Date(Date.now() + 60_000).toISOString(),
      } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
    } })
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'private-agent-create', uoaIdentity: identity } })
  const prepared = await prepareActorHumanAuthority(admission, source)
  assert.ok(prepared.actorContext)
  const input = { name: 'Canonical owner agent', role: 'assistant', visibility: 'private' as const,
    organizationId: organization.id, teamId: team.id, ownerUserId: user.id, sourceActor: prepared.actorContext }
  const before = requests
  const agent = await prisma.$transaction(async tx => {
    inTransaction = true
    try { return await createAgentRecord(tx, input) } finally { inTransaction = false }
  })
  assert.equal(requests, before)
  assert.equal(agent.ownerUserId, user.id)
  assert.equal(agent.owner?.displayName, undefined)
  assert.ok(agent.homeChannelId)
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
  const scope = { userId: user.id, organizationId: organization.id, teamId: team.id,
    includeUnbound: false, sourceActor: prepared.actorContext }
  assert.equal((await listAgentsForUser(prisma, user.id, organization.id, team.id,
    false, false, prepared.actorContext)).some(row => row.id === agent.id), true)
  assert.equal((await findEntitledAgent(prisma, agent.id, scope))?.id, agent.id)
  assert.equal((await listAgentsPage(prisma, scope, 'mine')).data.some(row => row.id === agent.id), true)
  assert.deepEqual(await listAgentsForUser(prisma, user.id, organization.id, team.id, true), [])
  assert.equal(await findEntitledAgent(prisma, agent.id, { ...scope,
    sourceActor: JSON.parse(JSON.stringify(prepared.actorContext)) }), null)
  await assert.rejects(prisma.$transaction(tx => createAgentRecord(tx, { ...input,
    name: 'Serialized grant', sourceActor: JSON.parse(JSON.stringify(input.sourceActor)) })), /active member/)
  await prisma.uoaAssuranceCredential.update({ where: { id: proofId }, data: { revokedAt: new Date() } })
  await assert.rejects(prisma.$transaction(tx => createAgentRecord(tx, { ...input, name: 'Revoked grant' })), /active member/)
  assert.deepEqual(await listAgentsForUser(prisma, user.id, organization.id, team.id,
    true, true, prepared.actorContext), [])
  assert.equal(await prisma.agent.count({ where: { organizationId: organization.id } }), 1)
  assert.equal(requests, before)
})
