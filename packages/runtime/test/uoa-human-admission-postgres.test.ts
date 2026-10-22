import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission } from '../src/uoa-human-admission.js'
import { createUoaAssuranceResolver } from '../src/uoa-assurance-custody.js'
import { encryptWithKeyRing, toEncryptionKeyRing } from '../src/secret-crypto.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-human-admission-test-encryption-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem' }).toString()
const settings = { authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test',
  configUrl: 'https://nessie.test/config', kid: 'test', clientSecret: 'fixture', privateKeyPem }

databaseTest('transaction admission observes immutable PostgreSQL custody revocation and scope without HTTP', async () => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const proofId = randomUUID()
  try {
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
    const admit = createUoaHumanAdmission(prisma, { settings,
      assuranceResolver: createUoaAssuranceResolver(prisma, encryption), resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (url: URL) => {
        requests += 1
        return new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
          ok: true, active: true, assurance_id: 'upstream-assurance', method: 'sso', policy_generation: 1,
          expires_at: new Date(Date.now() + 600_000).toISOString(),
          recheck_by: new Date(Date.now() + 60_000).toISOString(),
        } : { org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
          team_roles: { [identity.teamId]: 'member' } } }), { status: 200 })
      } })
    const scope = { organizationId: organization.id, teamId: team.id, userId: user.id, uoaIdentity: identity }
    const prepared = await admit.prepare(scope)
    assert.ok(prepared.receipt)
    const allowed = await prisma.$transaction(tx => admit.consume(tx, scope, prepared.receipt!))
    assert.equal(allowed.status, 'allowed')
    if (allowed.status === 'allowed' && allowed.entitlements.kind === 'uoa') {
      assert.equal(allowed.entitlements.organizationRole, 'admin')
      assert.deepEqual(allowed.entitlements.teamIds, [team.id])
    }
    const before = requests
    let consumedSignal!: () => void
    let release!: () => void
    const consumed = new Promise<void>(resolve => { consumedSignal = resolve })
    const released = new Promise<void>(resolve => { release = resolve })
    let consumerPid = 0
    let revokerPid = 0
    const protectedTransaction = prisma.$transaction(async tx => {
      consumerPid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
      assert.equal((await admit.consume(tx, scope, prepared.receipt!)).status, 'allowed')
      consumedSignal()
      await released
    }, { timeout: 10_000 })
    await consumed
    const revocation = prisma.$transaction(async tx => {
      revokerPid = (await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`)[0]!.pid
      await tx.uoaAssuranceCredential.update({ where: { id: proofId }, data: { revokedAt: new Date() } })
    }, { timeout: 10_000 })
    try {
      let blocked = false
      for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
        if (revokerPid) {
          const rows = await prisma.$queryRaw<Array<{ blockers: number[] }>>`
            SELECT pg_blocking_pids(${revokerPid}::int) AS blockers`
          blocked = rows[0]!.blockers.includes(consumerPid)
        }
        if (!blocked) await setTimeout(20)
      }
      assert.equal(blocked, true, 'revocation waits for the protected transaction custody lock')
    } finally {
      release()
      await protectedTransaction
      await revocation
    }
    assert.equal((await prisma.$transaction(tx => admit.consume(tx, scope, prepared.receipt!))).status, 'denied')
    assert.equal((await admit(scope)).status, 'denied')
    assert.equal(requests, before)
    assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
    assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
  } finally {
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: proofId } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
