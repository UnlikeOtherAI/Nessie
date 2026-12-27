import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { signLocalInferenceResourceAttachment } from '@nessie/local-inference-host'
import { reserveLocalInferenceResource, releaseLocalInferenceResource,
  settleLocalInferenceAttemptAdmission } from '@nessie/runtime'
import { prepareLocalInferenceEnrollment } from '../src/services/local-inference-enrollment.js'
import { attachLocalInferenceResource } from '../src/services/local-inference-resource.js'
import { authorizeLocalInferenceDaemon } from '../src/services/local-inference-daemon-auth.js'
import { listLocalInferenceModelOptions } from '../src/services/local-inference-model-options.js'
import { connectHost, socketApp } from './local-inference-socket-harness.js'
import { recordLocalInferenceHeartbeat } from '../src/services/local-inference-daemon-messages.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const config = loadConfig({ argv: [], env: {} })

const fixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const ownerId = randomUUID(), foreignId = randomUUID()
  const orgs = [randomUUID(), randomUUID()]
  const keys = generateKeyPairSync('ed25519')
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url')
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url')
  await prisma.user.createMany({ data: [ownerId, foreignId].map(id => ({
    id, email: `${id}@enrollment.test`, displayName: 'Local fixture',
  })) })
  await prisma.organization.createMany({ data: orgs.map(id => ({ id, name: id })) })
  await prisma.organizationMember.createMany({ data: orgs.flatMap(organizationId =>
    [ownerId, foreignId].map(userId => ({ organizationId, userId }))) })
  const teams = await Promise.all(orgs.map(async organizationId => {
    const project = await prisma.project.create({ data: { organizationId, name: 'Enrolment fixture' } })
    return prisma.team.create({ data: { projectId: project.id, name: 'Independent team',
      members: { createMany: { data: [ownerId, foreignId].map(userId => ({ userId })) } } } })
  }))
  const hosts = await Promise.all([0, 1, 2].map(async index => {
    const i = index === 0 ? 0 : 1
    const executor = await prisma.executor.create({ data: { organizationId: orgs[i]!, scopeKind: 'private',
      pairingOwnerUserId: index === 2 ? foreignId : ownerId, pairingTeamId: teams[i]!.id,
      label: `Computer ${index}`, status: 'online', activeConnectionEpoch: 1n,
      machinePublicKey: publicKey, lastSeenAt: new Date() } })
    return prisma.localInferenceHost.create({ data: { organizationId: orgs[i]!,
      custodianUserId: index === 2 ? foreignId : ownerId, executorId: executor.id,
      displayLabel: `Host ${index}`, transport: 'executor' } })
  }))
  await prisma.scopedSetting.createMany({ data: orgs.map(organizationId => ({ organizationId,
    scope: 'organization' as const, key: 'inference.localAgents.enabled', value: true, updatedByUserId: ownerId })) })
  t.after(async () => {
    const resources = await prisma.localInferenceResource.findMany({ where: { publicKey }, select: { id: true } })
    await prisma.inferenceResourceAdmission.deleteMany({ where: { resourceId: { in: resources.map(row => row.id) } } })
    await prisma.localInferenceChallenge.deleteMany({ where: { hostId: { in: hosts.map(host => host.id) } } })
    await prisma.localInferenceHostSequence.deleteMany({ where: { hostId: { in: hosts.map(host => host.id) } } })
    await prisma.localInferenceHost.deleteMany({ where: { id: { in: hosts.map(host => host.id) } } })
    await prisma.localInferenceResource.deleteMany({ where: { publicKey } })
    await prisma.executor.deleteMany({ where: { organizationId: { in: orgs } } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId: { in: orgs } } })
    await prisma.organization.deleteMany({ where: { id: { in: orgs } } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, foreignId] } } })
    await prisma.$disconnect()
  })
  const authorization = async (index: number) => {
    const host = hosts[index]!
    const value = await authorizeLocalInferenceDaemon(prisma, { hostId: host.id,
      organizationId: host.organizationId, executorConnectionEpoch: '1', connectionEpoch: String(host.connectionEpoch) })
    assert.ok(value)
    return value
  }
  const attach = async (index: number, independentlyAuthorized = false) => {
    const host = hosts[index]!
    const enrollment = independentlyAuthorized
      ? await prepareLocalInferenceEnrollment(prisma, await authorization(index), config) : undefined
    const attachment = { hostId: host.id, organizationId: host.organizationId,
      connectionEpoch: String(host.connectionEpoch), publicKey }
    return prisma.$transaction(tx => attachLocalInferenceResource(tx, { host, enrollment,
      attachment: { ...attachment, signature: signLocalInferenceResourceAttachment(attachment, privateKey) },
      controlRevision: 0, paused: false, healthReason: null }))
  }
  return { prisma, hosts, teams, orgs, ownerId, foreignId, publicKey, privateKey, attach, authorization }
}

dbTest('existing failed host recovers only with independent organisation authority and keeps both inventories', async t => {
  const f = await fixture(t)
  const first = await f.attach(0)
  assert.ok(first)
  assert.equal(await f.attach(1), null, 'same owner/key alone never grants another organisation access')
  assert.equal(await f.attach(2, true), null, 'a foreign owner cannot borrow the physical pool')
  const second = await f.attach(1, true)
  assert.ok(second)
  assert.equal(second.resourceId, first.resourceId, 'normal retry retains the one physical resource ID')
  assert.equal(await f.attach(1), null, 'stored enrolment never replaces fresh independent org authority')
  assert.equal((await f.attach(0))?.resourceId, first.resourceId, 'old valid enrolment remains usable')
  assert.equal(await f.prisma.localInferenceResource.count({ where: { publicKey: f.publicKey } }), 1)
  assert.equal(await f.prisma.localInferenceResourceEnrollment.count({ where: { resourceId: first.resourceId } }), 2)
  for (const index of [0, 1]) {
    const providerModelId = index === 1 ? 'qwen3.8-flash-next-gsq-rco-iq3_s' : 'original-provider-model'
    const label = index === 1 ? `Strata · ${providerModelId}` : `Original endpoint · ${providerModelId}`
    const name = `endpoint:${randomUUID()}:${createHash('sha256').update(providerModelId).digest('hex')}`
    assert.equal(await recordLocalInferenceHeartbeat(f.prisma, {
      authorization: await f.authorization(index), sequence: 1,
      heartbeat: { paused: false, inventory: [{ name, displayName: label, providerModelId,
        capabilities: ['text'], identitySource: 'owner_configuration', manifestDigest: 'a'.repeat(64),
        numCtxCap: 8192, remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: 1 }] } }), 'recorded')
    const options = await listLocalInferenceModelOptions(f.prisma, { organizationId: f.orgs[index]!,
      teamId: f.teams[index]!.id, userId: f.ownerId, config })
    assert.deepEqual(options.map(option => option.model), [name])
    assert.deepEqual(options.map(option => [option.localRuntime, option.description]),
      [['nessie_computer', 'Runs on your Nessie Computer.']], 'each client can say where it runs in its own language')
    assert.deepEqual(options.map(option => option.localManifestDigest), ['a'.repeat(64)],
      'selection retains the observed manifest binding alongside its endpoint-scoped routing ID')
    assert.deepEqual(options.map(option => option.displayName), [label],
      'picker keeps the endpoint label and exact provider ID searchable instead of exposing only its scoped hash')
  }
  assert.deepEqual(await listLocalInferenceModelOptions(f.prisma, { organizationId: f.orgs[0]!,
    teamId: f.teams[1]!.id, userId: f.ownerId, config }), [], 'another organisation team cannot widen the catalogue')
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.teams[1]!.id, userId: f.ownerId } } })
  await assert.rejects(f.attach(1, true), /TEAM_ACCESS_REVOKED/u, 'live membership revocation prevents re-enrolment')
  assert.equal((await f.attach(0, true))?.resourceId, first.resourceId)
  await f.prisma.executor.update({ where: { id: f.hosts[0]!.executorId! }, data: { removedAt: new Date() } })
  assert.equal(await authorizeLocalInferenceDaemon(f.prisma, { hostId: f.hosts[0]!.id,
    organizationId: f.orgs[0]!, executorConnectionEpoch: '1' }), null, 'removed Computer authority is refused live')
})

dbTest('cross-organisation hosts share one concurrent capacity budget and exact fences', async t => {
  const f = await fixture(t)
  const a = await f.attach(0), b = await f.attach(1, true)
  assert.ok(a && b)
  const results = await Promise.all([0, 1].map(index => f.prisma.$transaction(tx => reserveLocalInferenceResource(tx, {
    resourceId: index === 0 ? a.resourceId : b.resourceId, reservationKey: `org-${index}-${randomUUID()}`,
  }))))
  assert.equal(results.filter(result => result.kind === 'admitted').length, 1)
  assert.equal(results.filter(result => result.kind === 'waiting' && result.reason === 'capacity').length, 1)
  const admitted = results.find(result => result.kind === 'admitted')!
  assert.equal(admitted.kind, 'admitted')
  if (admitted.kind !== 'admitted') throw new Error('No admission')
  const attemptId = randomUUID()
  await f.prisma.inferenceResourceAdmission.update({ where: { id: admitted.admission.admissionId },
    data: { state: 'running', attemptId } })
  assert.equal(await f.prisma.$transaction(tx => settleLocalInferenceAttemptAdmission(tx, {
    ...admitted.admission, attemptId, confirmed: true, fence: randomUUID(),
  })), false, 'a different organisation cannot release an occupied slot under a fabricated fence')
  assert.equal(await f.prisma.$transaction(tx => releaseLocalInferenceResource(tx, {
    admissionId: admitted.admission.admissionId,
  })), false, 'ordinary release cannot free a live call')
  assert.equal(await f.prisma.$transaction(tx => settleLocalInferenceAttemptAdmission(tx, {
    ...admitted.admission, attemptId, confirmed: false,
  })), true)
  assert.deepEqual(await f.prisma.$transaction(tx => reserveLocalInferenceResource(tx, {
    resourceId: b.resourceId, reservationKey: randomUUID(),
  })), { kind: 'waiting', reason: 'termination_uncertain' })
  assert.equal(await f.prisma.$transaction(tx => settleLocalInferenceAttemptAdmission(tx, {
    ...admitted.admission, attemptId, confirmed: true,
  })), true)
  assert.equal((await f.prisma.$transaction(tx => reserveLocalInferenceResource(tx, {
    resourceId: b.resourceId, reservationKey: randomUUID(),
  }))).kind, 'admitted')
})


dbTest('signed wire fixture publishes on existing host retry and live revocation refuses new inventory', async t => {
  const f = await fixture(t)
  const original = await f.attach(0)
  assert.ok(original)
  assert.equal(await f.attach(1), null)
  const host = f.hosts[1]!
  const { app } = await socketApp(t, { prisma: f.prisma, config })
  const challenge = randomUUID()
  await f.prisma.localInferenceChallenge.create({ data: { hostId: host.id,
    organizationId: host.organizationId, connectionEpoch: host.connectionEpoch, purpose: 'daemon',
    digest: createHash('sha256').update(challenge).digest('hex'), subjectDigest: 'fixture',
    expiresAt: new Date(Date.now() + 60_000) } })
  const connection = await connectHost(app, { hostId: host.id, organizationId: host.organizationId,
    challenge, privateKey: f.privateKey, executorConnectionEpoch: '1' })
  const attachment = { hostId: host.id, organizationId: host.organizationId,
    connectionEpoch: String(host.connectionEpoch), publicKey: f.publicKey }
  const sync = () => connection.request('resource', { attachment: { ...attachment,
    signature: signLocalInferenceResourceAttachment(attachment, f.privateKey) },
    controlRevision: 0, paused: false, healthReason: null })
  const attached = await sync()
  assert.equal(attached.type, 'response')
  assert.equal((attached.data as { resourceId: string }).resourceId, original.resourceId)
  const inventory = [{ name: 'qwen-fixture', capabilities: ['text'], manifestDigest: 'b'.repeat(64),
    numCtxCap: 262144, remoteHost: null, remoteModel: null, reportedAt: new Date().toISOString(), sizeBytes: null }]
  assert.equal((await connection.request('heartbeat', { inventory, paused: false })).type, 'response')
  const published = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.id } })
  assert.ok(published.inventoryObservedAt)
  assert.deepEqual(published.inventory, inventory)
  await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.teams[1]!.id, userId: f.ownerId } } })
  assert.equal((await sync()).code, 'LOCAL_RESOURCE_UNAVAILABLE')
  assert.equal((await connection.request('heartbeat', { inventory: [], paused: false })).type, 'error')
  const retained = await f.prisma.localInferenceHost.findUniqueOrThrow({ where: { id: host.id } })
  assert.deepEqual(retained.inventory, inventory)
  assert.equal(retained.inventoryObservedAt?.getTime(), published.inventoryObservedAt.getTime())
  connection.socket.close()
})
