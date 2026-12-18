import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { canonicalExecutorPayload } from '@nessie/schemas'
import { registerLocalInferenceExecutorHostRoute } from '../src/routes/local-inference-executor-host.js'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createUoaHumanAdmission } from '@nessie/runtime'
import { signLocalInferenceResourceAttachment } from '@nessie/local-inference-host'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import { authorizeLocalInferenceDaemon } from '../src/services/local-inference-daemon-auth.js'
import { prepareLocalInferenceEnrollment } from '../src/services/local-inference-enrollment.js'
import { attachLocalInferenceResource } from '../src/services/local-inference-resource.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/** Reuse encrypted original custody and its signed HTTP fixture, never local membership authority. */
const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const person = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const organizations = await Promise.all([0, 1].map(() => prisma.organization.create({
    data: { externalOrgId: randomUUID(), name: null },
  })))
  const teams = await Promise.all(organizations.map(async org => {
    const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Local product data' } })
    return prisma.team.create({ data: { projectId: project.id, externalOrgId: org.externalOrgId,
      externalTeamId: randomUUID(), name: null } })
  }))
  const machine = generateKeyPairSync('ed25519')
  const publicKey = machine.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  const privateKey = machine.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url')
  const signing = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const settings = { authBaseUrl: 'https://uoa.enrollment.example.test', sourceDomain: 'nessie.enrollment.example.test',
    configUrl: 'https://nessie.enrollment.example.test/config', kid: 'enrollment-fixture', clientSecret: 'fixture',
    privateKeyPem: signing.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }
  const originals = []
  const authorities = []
  const hosts = []
  let now = Date.now(), unavailable = false, liveMembership = true
  for (const index of [0, 1]) {
    const org = organizations[index]!, team = teams[index]!
    const original = await createUoaAssuranceFixture({ subject: person.uoaSub!, organizationId: org.externalOrgId!,
      teamId: team.externalTeamId!, tokenVersion: 3 }, settings)
    originals.push(original)
    const proof = await prisma.uoaAssuranceCredential.findUniqueOrThrow({ where: {
      id: original.identity.assuranceCredentialId,
    } })
    const deps = original.depsFor(url => {
      if (unavailable) return Response.json({}, { status: 503 })
      if (url.pathname === '/org/assurance/validate') return { ok: true, active: true,
        assurance_id: proof.assuranceId, method: 'sso', policy_generation: 1,
        expires_at: proof.expiresAt.toISOString(), recheck_by: new Date(now + 60_000).toISOString() }
      if (url.pathname === '/org/me') return { org: { org_id: org.externalOrgId, org_role: 'member',
        teams: liveMembership ? [team.externalTeamId] : [],
        team_roles: liveMembership ? { [team.externalTeamId!]: 'member' } : {} } }
      throw new Error(`Unexpected fixture UOA path: ${url.pathname}`)
    })
    authorities.push(createUoaHumanAdmission(prisma, deps, () => now))
    const executor = await prisma.executor.create({ data: { organizationId: org.id, scopeKind: 'private',
      pairingOwnerUserId: person.id, pairingTeamId: team.externalTeamId, pairingUoaIdentity: original.identity,
      machinePublicKey: publicKey, activeConnectionEpoch: 1n, status: 'online', label: 'Independent pairing' } })
    hosts.push(await prisma.localInferenceHost.create({ data: { organizationId: org.id, executorId: executor.id,
      custodianUserId: person.id, transport: 'executor', displayLabel: 'Local processor' } }))
  }
  const config = { ...loadConfig({ argv: [], env: {} }), mode: 'hosted' as const }
  t.after(async () => {
    await prisma.localInferenceHost.deleteMany({ where: { id: { in: hosts.map(host => host.id) } } })
    await prisma.localInferenceResource.deleteMany({ where: { publicKey } })
    await prisma.executor.deleteMany({ where: { id: { in: hosts.map(host => host.executorId!) } } })
    for (const original of [...originals].reverse()) await original.close()
    await prisma.organization.deleteMany({ where: { id: { in: organizations.map(org => org.id) } } })
    await prisma.user.delete({ where: { id: person.id } })
    await prisma.$disconnect()
  })
  const prepare = async (index: number) => {
    const host = hosts[index]!
    const authorization = await authorizeLocalInferenceDaemon(prisma, { hostId: host.id,
      organizationId: host.organizationId, executorConnectionEpoch: '1', connectionEpoch: '1' })
    assert.ok(authorization)
    return prepareLocalInferenceEnrollment(prisma, authorization, config, authorities[index]!)
  }
  const attach = async (index: number, prepared = prepare(index)) => {
    const host = hosts[index]!
    const attachment = { hostId: host.id, organizationId: host.organizationId, connectionEpoch: '1', publicKey }
    const enrollment = await prepared
    return prisma.$transaction(tx => attachLocalInferenceResource(tx, { host, enrollment,
      attachment: { ...attachment, signature: signLocalInferenceResourceAttachment(attachment, privateKey) },
      controlRevision: 0, paused: false, healthReason: null }))
  }
  return { prisma, hosts, organizations, teams, person, originals, prepare, attach, machine,
    unavailable: () => { unavailable = true }, removeMembership: () => { liveMembership = false },
    expireReceipt: () => { now += 60_001 } }
}

dbTest('bound UOA independently admits two org pairings with real assurance and no membership mirrors', async t => {
  const f = await fixture(t)
  const first = await f.attach(0), second = await f.attach(1)
  assert.ok(first && second)
  assert.equal(first.resourceId, second.resourceId)
  assert.equal(await f.prisma.localInferenceResourceEnrollment.count({ where: { resourceId: first.resourceId } }), 2)
  assert.equal(await f.prisma.organizationMember.count({ where: { userId: f.person.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { userId: f.person.id } }), 0)
  assert.deepEqual(await f.prisma.user.findUnique({ where: { id: f.person.id },
    select: { email: true, displayName: true } }),
    { email: null, displayName: null })
})

for (const scenario of ['unavailable', 'revoked', 'missing-membership', 'missing-proof',
  'expired-before-consume', 'authority-changed-before-consume', 'custody-revoked-before-consume'] as const) {
  dbTest(`second UOA organisation refuses ${scenario} without enrollment or resource mutation`, async t => {
    const f = await fixture(t)
    const first = await f.attach(0)
    assert.ok(first)
    const before = await f.prisma.localInferenceResource.findUniqueOrThrow({ where: { id: first.resourceId } })
    let prepared: ReturnType<typeof f.prepare> | undefined
    if (scenario.endsWith('before-consume')) prepared = Promise.resolve(await f.prepare(1))
    if (scenario === 'unavailable') f.unavailable()
    if (scenario === 'missing-membership') f.removeMembership()
    if (scenario === 'revoked' || scenario === 'custody-revoked-before-consume') {
      await f.prisma.uoaAssuranceCredential.update({ where: { id: f.originals[1]!.identity.assuranceCredentialId },
        data: { revokedAt: new Date() } })
    }
    if (scenario === 'missing-proof') await f.prisma.executor.update({ where: { id: f.hosts[1]!.executorId! },
      data: { pairingUoaIdentity: {} } })
    if (scenario === 'expired-before-consume') f.expireReceipt()
    if (scenario === 'authority-changed-before-consume') await f.prisma.executor.update({
      where: { id: f.hosts[1]!.executorId! }, data: { activeConnectionEpoch: 2n } })
    await assert.rejects(f.attach(1, prepared))
    assert.equal(await f.prisma.localInferenceResourceEnrollment.count({ where: { resourceId: first.resourceId } }), 1)
    assert.deepEqual(await f.prisma.localInferenceResource.findUniqueOrThrow({
      where: { id: first.resourceId },
    }), before)
    const host = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: f.hosts[1]!.id } })
    assert.equal(host.inferenceResourceId, null)
  })
}

dbTest('signed host registration stops before a challenge when the owner proof is spent', async t => {
  const f = await fixture(t)
  const app = Fastify()
  t.after(() => app.close())
  registerLocalInferenceExecutorHostRoute(app, { prisma: f.prisma } as never)
  const host = f.hosts[0]!
  const executorId = host.executorId!
  await f.prisma.executor.update({ where: { id: executorId }, data: { lastSeenAt: new Date() } })
  const register = (key = f.machine.privateKey) => {
    const body = { connectionEpoch: '1', executorId, observedAt: new Date().toISOString() }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.local_inference.host.v1',
      body)), key).toString('base64url')
    return app.inject({ method: 'POST', url: '/api/local-inference/daemon/executor-host', payload: { ...body, signature } })
  }
  const where = { id: f.originals[0]!.identity.assuranceCredentialId }
  const original = await f.prisma.uoaAssuranceCredential.findUniqueOrThrow({ where })
  assert.equal((await register()).json().data.hostId, host.id)
  await f.prisma.executor.update({ where: { id: executorId }, data: { pairingUoaIdentity: {
    ...f.originals[0]!.identity, assuranceCredentialId: randomUUID(),
  } } })
  assert.equal((await register()).json().error.code, 'LOCAL_OWNER_CONFIRMATION_REQUIRED')
  await f.prisma.executor.update({ where: { id: executorId },
    data: { pairingUoaIdentity: f.originals[0]!.identity } })
  assert.equal((await register()).json().data.hostId, host.id)
  for (const data of [{ expiresAt: new Date(0) }, { expiresAt: original.expiresAt, revokedAt: new Date() }]) {
    await f.prisma.uoaAssuranceCredential.update({ where, data })
    const denied = await register()
    assert.equal(denied.statusCode, 409)
    assert.equal(denied.json().error.code, 'LOCAL_OWNER_CONFIRMATION_REQUIRED')
    assert.equal(denied.json().data, undefined)
    const unsigned = await register(generateKeyPairSync('ed25519').privateKey)
    assert.notEqual(unsigned.json().error.code, 'LOCAL_OWNER_CONFIRMATION_REQUIRED')
  }
  assert.equal(await f.prisma.localInferenceChallenge.count({ where: { hostId: host.id } }), 0)
  assert.equal((await register()).statusCode, 409)
  assert.equal((await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.id } })).connectionEpoch,
    host.connectionEpoch)
})
