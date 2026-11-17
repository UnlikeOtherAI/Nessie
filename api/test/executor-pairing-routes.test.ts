import assert from 'node:assert/strict'
import { generateKeyPairSync, randomInt, randomUUID, sign, type KeyObject } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, canonicalExecutorPayload, type AuthorizedActionContext } from '@nessie/schemas'
import { rateLimitKeyHash } from '@nessie/db'
import { EXECUTOR_PAIRING_MINT_LIMIT, registerExecutorPairingCodeRoutes } from '../src/routes/executor-pairing-codes.js'
import type { RouteDeps } from '../src/routes/types.js'
import { canonicalizeIpIdentity } from '../src/services/rate-limit-identity.js'

const actor = AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: randomUUID() }, tenant: { organizationId: randomUUID() },
  actionContext: { requestId: randomUUID() },
})
const appFor = (prisma: PrismaClient, as: AuthorizedActionContext = actor) => {
  const app = Fastify()
  registerExecutorPairingCodeRoutes(app, {
    prisma, authSecret: 'route test secret',
    requireActorContext: () => as, requireUserActor: () => true,
    realtimeHub: { publishWs: async () => undefined },
  } as unknown as RouteDeps)
  return app
}

test('eight-digit pairing fails closed when the distributed rate store is unavailable', async () => {
  const app = appFor({ $queryRaw: async () => { throw new Error('database down') } } as unknown as PrismaClient)
  try {
    const response = await app.inject({ method: 'POST', url: '/api/executor-pairing/start', payload: {} })
    assert.equal(response.statusCode, 503)
    assert.equal(response.json().error.code, 'EXECUTOR_PAIRING_UNAVAILABLE')
  } finally { await app.close() }
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('pairing guesses share source and account budgets across replicas, before input parsing', async () => {
  const first = new PrismaClient()
  const second = new PrismaClient()
  const apps = [appFor(first), appFor(second)]
  const source = `2001:db8:${randomInt(1, 65535).toString(16)}:${randomInt(1, 65535).toString(16)}::1`
  const hashes: string[] = []
  const hit = async (path: string, ip: string, replica: number) => apps[replica]!.inject({
    method: 'POST', url: path, payload: {}, remoteAddress: ip,
  })
  try {
    hashes.push(rateLimitKeyHash('executor.pairing.mint', `ip:${canonicalizeIpIdentity(source)}`))
    for (let index = 0; index < EXECUTOR_PAIRING_MINT_LIMIT; index += 1) {
      assert.equal((await hit('/api/executor-pairing/start', source, index % 2)).statusCode, 400)
    }
    const blocked = await hit('/api/executor-pairing/start', source.replace('::1', '::ffff'), 1)
    assert.equal(blocked.statusCode, 429)
    assert.ok(Number(blocked.headers['retry-after']) > 0)
    hashes.push(rateLimitKeyHash('executor.pairing.lookup', `account:${actor.actor.actorId}`))
    for (let index = 0; index < 11; index += 1) {
      const uniqueSource = `2001:db8:${randomInt(1, 65535).toString(16)}:${randomInt(1, 65535).toString(16)}::1`
      hashes.push(rateLimitKeyHash('executor.pairing.lookup', `ip:${canonicalizeIpIdentity(uniqueSource)}`))
      const response = await hit(index % 2 ? '/api/executor-pairing/claim' : '/api/executor-pairing/preview',
        uniqueSource, index % 2)
      assert.equal(response.statusCode, index < 10 ? 400 : 429)
    }
  } finally {
    await Promise.all(apps.map((app) => app.close()))
    await first.rateLimitBucket.deleteMany({ where: { keyHash: { in: hashes } } })
    await Promise.all([first.$disconnect(), second.$disconnect()])
  }
})

const signature = (key: KeyObject, domain: string, payload: unknown) =>
  sign(null, Buffer.from(canonicalExecutorPayload(domain, payload)), key).toString('base64url')
const sourceAddress = () => `2001:db8:${randomInt(1, 65535).toString(16)}:${randomInt(1, 65535).toString(16)}::7`
const startRequest = () => {
  const keys = generateKeyPairSync('ed25519')
  const descriptor = {
    protocolVersion: 1, revision: 1, profiles: ['workspace_sandbox'],
    platform: { architecture: 'arm64', os: 'linux', osMajorVersion: 24 },
    supervisor: 'service', sandboxBackend: 'none', operationKeys: ['file.list'],
    localPolicyDigest: `sha256:${'3'.repeat(64)}`,
    limits: { maxCommandRuntimeSeconds: 30, maxResultBytes: 1024, maxSessions: 1 },
  }
  const payload = {
    requestId: randomUUID(), timestamp: new Date().toISOString(), machineName: 'Route pairing machine',
    machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
    descriptor: { descriptor, signature: signature(keys.privateKey, 'nessie.executor.descriptor.v1', descriptor) },
  }
  return { key: keys.privateKey, payload: {
    ...payload, signature: signature(keys.privateKey, 'nessie.executor.pairing.start.v1', payload),
  } }
}

dbTest('lost-mint cancellation shares the mint budget while an acknowledged retry remains available', async () => {
  const prisma = new PrismaClient()
  const apps = [appFor(prisma), appFor(prisma)]
  const source = sourceAddress()
  const requests = Array.from({ length: EXECUTOR_PAIRING_MINT_LIMIT + 1 }, () => {
    const machine = startRequest()
    const payload = { pairingId: machine.payload.requestId, timestamp: new Date().toISOString(),
      machinePublicKey: machine.payload.machinePublicKey }
    return { ...payload, signature: signature(machine.key, 'nessie.executor.pairing.cancel.v1', payload) }
  })
  const cancel = (index: number, replica: number) => apps[replica]!.inject({
    method: 'POST', url: '/api/executor-pairing/cancel', remoteAddress: source, payload: requests[index],
  })
  try {
    for (let index = 0; index < EXECUTOR_PAIRING_MINT_LIMIT; index += 1) {
      const response = await cancel(index, index % 2)
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.status, 'rejected')
    }
    const refused = await cancel(EXECUTOR_PAIRING_MINT_LIMIT, 1)
    assert.equal(refused.statusCode, 429, refused.body)
    assert.ok(Number(refused.headers['retry-after']) > 0)
    assert.equal(await prisma.executorPairingCode.findUnique({
      where: { id: requests[EXECUTOR_PAIRING_MINT_LIMIT]!.pairingId },
    }), null)
    const retried = await cancel(0, 1)
    assert.equal(retried.statusCode, 200, retried.body)
    assert.equal(retried.json().data.status, 'rejected')
  } finally {
    await Promise.all(apps.map(app => app.close()))
    await prisma.executorPairingCode.deleteMany({ where: { id: { in: requests.map(input => input.pairingId) } } })
    await prisma.rateLimitBucket.deleteMany({ where: { keyHash: { in: ['mint', 'machine'].map(kind =>
      rateLimitKeyHash(`executor.pairing.${kind}`, `ip:${canonicalizeIpIdentity(source)}`)) } } })
    await prisma.$disconnect()
  }
})

dbTest('a claim through the route activates the computer, and a revoked membership cannot claim', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const projectId = randomUUID()
  const teamId = randomUUID()
  const userId = randomUUID()
  const claimant = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: userId }, tenant: { organizationId, teamId },
    actionContext: { requestId: randomUUID() },
  })
  const app = appFor(prisma, claimant)
  const pairingIds: string[] = []
  const pair = async (claimedTeamId: string | null = teamId) => {
    const machine = startRequest()
    pairingIds.push(machine.payload.requestId)
    const started = await app.inject({
      method: 'POST', url: '/api/executor-pairing/start', payload: machine.payload, remoteAddress: sourceAddress(),
    })
    assert.equal(started.statusCode, 200, started.body)
    const { code, pairingId, fingerprint } = started.json().data as {
      code: string; pairingId: string; fingerprint: string
    }
    const preview = await app.inject({
      method: 'POST', url: '/api/executor-pairing/preview', payload: { code }, remoteAddress: sourceAddress(),
    })
    const claim = await app.inject({
      method: 'POST', url: '/api/executor-pairing/claim', remoteAddress: sourceAddress(), payload: {
        code, fingerprint, label: 'Route laptop', scope: { kind: 'private', organizationId }, teamId: claimedTeamId,
      },
    })
    const pollPayload = { pairingId, timestamp: new Date().toISOString() }
    const poll = await app.inject({
      method: 'POST', url: '/api/executor-pairing/poll', remoteAddress: sourceAddress(), payload: {
        ...pollPayload, signature: signature(machine.key, 'nessie.executor.pairing.poll.v1', pollPayload),
      },
    })
    return { preview, claim, poll, machine, pairingId }
  }
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Route pairing organisation' } })
    await prisma.user.create({ data: { id: userId, displayName: 'Route claimant', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
    await prisma.project.create({ data: { id: projectId, organizationId, name: 'Route pairing project' } })
    await prisma.team.create({ data: { id: teamId, projectId, name: 'Route pairing team' } })
    await prisma.teamMember.create({ data: { teamId, userId } })

    const unplaced = await pair(null)
    assert.equal(unplaced.claim.statusCode, 403, unplaced.claim.body)
    assert.equal(unplaced.poll.json().data.status, 'waiting')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 0)

    const accepted = await pair()
    assert.equal(accepted.preview.statusCode, 200, accepted.preview.body)
    assert.equal(accepted.claim.statusCode, 200, accepted.claim.body)
    const { executorId, status } = accepted.claim.json().data as { executorId: string; status: string }
    assert.equal(status, 'confirmed')
    const executor = await prisma.executor.findUniqueOrThrow({ where: { id: executorId } })
    assert.equal(executor.status, 'offline')
    assert.equal(executor.pairingTeamId, teamId)
    assert.ok(executor.machinePublicKey)
    assert.equal(accepted.poll.statusCode, 200, accepted.poll.body)
    assert.equal(accepted.poll.json().data.status, 'confirmed')
    assert.equal(accepted.poll.json().data.claim.organization.name, 'Route pairing organisation')

    const duplicate = await pair()
    assert.equal(duplicate.claim.statusCode, 200, duplicate.claim.body)
    const duplicateId = duplicate.claim.json().data.executorId as string
    const reusePayload = { pairingId: duplicate.pairingId, executorId: duplicateId, retainedExecutorId: executorId,
      claimDigest: duplicate.poll.json().data.claim.claimDigest as string,
      timestamp: new Date().toISOString(), machinePublicKey: duplicate.machine.payload.machinePublicKey }
    const reused = await app.inject({ method: 'POST', url: '/api/executor-pairing/reuse',
      remoteAddress: sourceAddress(), payload: { ...reusePayload,
        signature: signature(duplicate.machine.key, 'nessie.executor.pairing.reuse.v1', reusePayload),
        retainedSignature: signature(accepted.machine.key, 'nessie.executor.pairing.reuse.v1', reusePayload) } })
    assert.equal(reused.statusCode, 200, reused.body)
    assert.equal(reused.json().data.reusedConnection.executorId, executorId)
    assert.equal(reused.json().data.claim, undefined)
    const outcome = await app.inject({ method: 'GET', url: `/api/executor-pairing/${duplicate.pairingId}/outcome` })
    assert.equal(outcome.statusCode, 200, outcome.body)
    assert.deepEqual(outcome.json().data, { status: 'reused', retainedExecutorId: executorId })
    const connectionPayload = { executorId: duplicateId, timestamp: new Date().toISOString() }
    const connection = async (key: KeyObject) => app.inject({ method: 'POST', url: '/api/executor-pairing/connection',
      remoteAddress: sourceAddress(), payload: { ...connectionPayload,
        signature: signature(key, 'nessie.executor.pairing.connection.v1', connectionPayload) } })
    const inactive = await connection(duplicate.machine.key)
    assert.equal(inactive.statusCode, 410, inactive.body)
    assert.equal(inactive.json().error.code, 'EXECUTOR_PAIRING_CONNECTION_INACTIVE')
    assert.equal(inactive.json().data, undefined)
    const unproven = await connection(accepted.machine.key)
    assert.equal(unproven.statusCode, 400, unproven.body)
    assert.notEqual(unproven.json().error.code, 'EXECUTOR_PAIRING_CONNECTION_INACTIVE')

    // Membership is resolved live at the claim, so a removed member cannot attach a computer.
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId, userId } }, data: { deactivatedAt: new Date() },
    })
    const refused = await pair()
    assert.equal(refused.claim.statusCode, 403, refused.claim.body)
    assert.equal(refused.poll.json().data.status, 'waiting')
    assert.equal(await prisma.executor.count({ where: { organizationId } }), 2)
  } finally {
    await app.close()
    await prisma.executorPairingCode.deleteMany({ where: { id: { in: pairingIds } } })
    await prisma.executor.deleteMany({ where: { organizationId } })
    await prisma.team.deleteMany({ where: { id: teamId } })
    await prisma.project.deleteMany({ where: { id: projectId } })
    await prisma.organizationMember.deleteMany({ where: { organizationId } })
    await prisma.auditLog.deleteMany({ where: { organizationId } })
    await prisma.rateLimitBucket.deleteMany({ where: {
      keyHash: rateLimitKeyHash('executor.pairing.lookup', `account:${userId}`),
    } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
