import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing, prepareActorHumanAuthority,
  toEncryptionKeyRing } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { memoryAdmissionFixture } from '../../packages/memory/test/live-admission-fixture.js'
import { checkThoughtAudienceAccess } from '../src/services/thought-audience-access.js'
import { createThoughtService } from '../src/services/thoughts.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('original UOA authority admits team capture and SQL recall without mirrored memberships', async () => {
  const f = await memoryAdmissionFixture()
  const prisma = new PrismaClient()
  const credentialId = randomUUID()
  try {
    const externalOrg = randomUUID(), externalTeam = randomUUID()
    const identity = { subject: f.ids.user, organizationId: externalOrg, teamId: externalTeam,
      tokenVersion: 1, assuranceCredentialId: credentialId }
    const expires = new Date(Date.now() + 600_000)
    const encryption = 'memory-authority-fixture-only'
    await prisma.organization.update({ where: { id: f.ids.organization }, data: { externalOrgId: externalOrg, name: null } })
    await prisma.team.update({ where: { id: f.ids.team }, data: {
      externalOrgId: externalOrg, externalTeamId: externalTeam, name: null } })
    await prisma.uoaAssuranceCredential.create({ data: {
      id: credentialId, assuranceId: credentialId, clientDomain: 'nessie.test', subject: f.ids.user,
      organizationId: externalOrg, teamId: externalTeam, tokenVersion: 1, expiresAt: expires,
      ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'fixture-only'),
    } })
    const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      type: 'pkcs8', format: 'pem' }).toString()
    const admission = createUoaHumanAdmission(prisma, {
      settings: { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
        kid: 'fixture', clientSecret: 'fixture', privateKeyPem },
      assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (url: URL) => new Response(JSON.stringify(url.pathname === '/org/assurance/validate'
        ? { ok: true, active: true, assurance_id: credentialId, policy_generation: 1, method: 'sso',
          expires_at: expires.toISOString(), recheck_by: new Date(Date.now() + 60_000).toISOString() }
        : { org: { org_id: externalOrg, org_role: 'member', teams: [externalTeam],
          team_roles: { [externalTeam]: 'member' } } }), { status: 200 }),
    })
    const prepared = await prepareActorHumanAuthority(admission, AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: f.ids.user, roles: ['member'] },
      tenant: { organizationId: f.ids.organization, teamId: f.ids.team },
      actionContext: { requestId: randomUUID(), uoaIdentity: identity },
    }))
    assert.ok(prepared.actorContext)
    const actor = prepared.actorContext
    assert.equal(await prisma.teamMember.count({ where: { teamId: f.ids.team } }), 0)
    assert.equal(await checkThoughtAudienceAccess(prisma, actor, { audienceType: 'team', audienceId: f.ids.team }), null)
    const thought = await f.capture({ content: 'quartz live membership' })
    const config = { pool: f.pool, modelClient: f.model }
    const service = createThoughtService({ prisma, pool: f.pool, captureConfig: config, searchConfig: config })
    const input = { actorContext: actor, query: 'quartz', mode: 'lexical' as const, threshold: 0,
      organizationId: f.ids.organization, teamId: f.ids.team, userId: f.ids.user,
      outputAudienceType: 'user' as const, outputAudienceId: f.ids.user }
    assert.deepEqual((await service.search(input)).map(row => row.id), [thought.id])
    await assert.rejects(service.search({ ...input, actorContext: JSON.parse(JSON.stringify(actor)) }))
    await prisma.uoaAssuranceCredential.update({ where: { id: credentialId }, data: { revokedAt: new Date() } })
    assert.deepEqual(await service.search(input), [])
    assert.equal(await prisma.thoughtRecall.count({ where: { thoughtId: thought.id } }), 1)
  } finally {
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: credentialId } })
    await prisma.$disconnect()
    await f.cleanup()
  }
})
