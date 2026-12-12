import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { signLocalInferenceEnvelope } from '@nessie/local-inference-host'
import { registerLocalInferenceDaemonClaimRoutes } from '../src/routes/local-inference-daemon-claim.js'
import { authorizeLocalInferenceDaemon } from '../src/services/local-inference-daemon-auth.js'

const hostId = '00000000-0000-4000-8000-000000000101'
const organizationId = '00000000-0000-4000-8000-000000000102'
const executorId = '00000000-0000-4000-8000-000000000103'
const ownerId = '00000000-0000-4000-8000-000000000104'
type Challenge = { kind: string; lookupKey: string; subjectId: string; organizationId: string;
  consumedAt: Date | null; expiresAt: Date; payload: Record<string, unknown> }

const fixture = (t: TestContext, transport: 'executor' | 'desktop' = 'executor') => {
  const keys = generateKeyPairSync('ed25519')
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url')
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const host = { id: hostId, organizationId, connectionEpoch: 7, custodianUserId: ownerId,
    executorId: transport === 'executor' ? executorId : null, publicKey: transport === 'desktop' ? publicKey : null,
    publicKeyFingerprint: null, role: 'local_weights', transport, revokedAt: null as Date | null,
    personalDelegationId: null, personalProfileId: null, personalTeamId: null,
    lastSeenAt: new Date() as Date | null, cliWithdrawnAt: null as Date | null }
  const parent = { id: executorId, organizationId, pairingOwnerUserId: ownerId, machinePublicKey: publicKey,
    activeConnectionEpoch: 3n, status: 'online', removedAt: null as Date | null }
  const challenges: Challenge[] = []
  let sequenceResets = 0
  const matches = (row: object, where: Record<string, unknown>): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key === 'AND' && Array.isArray(value)) {
        return value.every((sub) => matches(row, sub as Record<string, unknown>))
      }
      const actual = (row as Record<string, unknown>)[key]
      if (value && typeof value === 'object' && 'path' in value && 'equals' in value) {
        const path = (value as { path: string[]; equals: unknown }).path
        let cur: unknown = actual
        for (const seg of path) cur = (cur as Record<string, unknown> | null | undefined)?.[seg]
        return cur === (value as { equals: unknown }).equals
      }
      if (value && typeof value === 'object' && 'gt' in value) return actual instanceof Date
        && actual > (value as { gt: Date }).gt
      if (value && typeof value === 'object' && 'not' in value) return actual !== (value as { not: unknown }).not
      return actual === value
    })
  const data = {
    localInferenceHost: {
      count: async ({ where }: { where: Record<string, unknown> }) => matches(host, where) ? 1 : 0,
      findFirst: async ({ where }: { where: Record<string, unknown> }) => matches(host, where) ? { ...host } : null,
      updateMany: async ({ where }: { where: Record<string, unknown> }) => {
        if (!matches(host, where)) return { count: 0 }
        host.connectionEpoch += 1
        host.lastSeenAt = null
        return { count: 1 }
      },
    },
    executor: { findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      matches(parent, where) ? { ...parent } : null },
    ephemeralAuthToken: {
      create: async ({ data: value }: { data: Omit<Challenge, 'consumedAt'> }) => {
        const row = { ...value, consumedAt: null }
        challenges.push(row)
        return row
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        challenges.find(row => matches(row, where)) ?? null,
      updateMany: async ({ where, data: value }: { where: Record<string, unknown>; data: { consumedAt: Date } }) => {
        const row = challenges.find(item => matches(item, where))
        if (!row) return { count: 0 }
        row.consumedAt = value.consumedAt
        return { count: 1 }
      },
    },
    systemCursor: { deleteMany: async () => { sequenceResets += 1; return { count: 1 } } },
    $executeRaw: async () => 1,
  }
  const prisma = { ...data,
    $transaction: async <T>(work: (tx: typeof data) => Promise<T>): Promise<T> => work(data) }
  const app = Fastify()
  registerLocalInferenceDaemonClaimRoutes(app, { prisma } as never)
  t.after(() => app.close())
  const challenge = async () => {
    const response = await app.inject({ method: 'POST', url: '/api/local-inference/daemon/challenge',
      payload: { hostId } })
    assert.equal(response.statusCode, 200)
    return response.json().data.challenge as string
  }
  const payload = (value: string, epoch = '7', options: { parentEpoch?: string; key?: string; sentAt?: string } = {}) => ({
    challenge: value, envelope: signLocalInferenceEnvelope({ body: { challenge: value },
      machinePrivateKey: options.key ?? privateKey, header: { hostId, organizationId,
        connectionEpoch: epoch, ...(transport === 'executor' ? { executorConnectionEpoch: options.parentEpoch ?? '3' } : {}),
        protocolVersion: 1, purpose: 'claim', sequence: 1, sentAt: options.sentAt ?? new Date().toISOString() } }),
  })
  const claim = (body: ReturnType<typeof payload>) => app.inject({ method: 'POST',
    url: '/api/local-inference/daemon/claim', payload: body })
  return { prisma, host, parent, challenges, challenge, payload, claim, sequenceResets: () => sequenceResets }
}

test('lost claim answers recover on normal retry with the unchanged saved epoch', async t => {
  const f = fixture(t)
  const first = await f.claim(f.payload(await f.challenge()))
  assert.equal(first.statusCode, 200)
  assert.equal(first.json().data.connectionEpoch, '8')
  const retry = await f.claim(f.payload(await f.challenge()))
  assert.equal(retry.statusCode, 200)
  assert.equal(retry.json().data.connectionEpoch, '9')
  assert.equal(f.host.lastSeenAt, null, 'only a new authenticated heartbeat restores presence')
  assert.equal(f.sequenceResets(), 2)
  assert.equal(await authorizeLocalInferenceDaemon(f.prisma as never, { hostId, organizationId,
    connectionEpoch: '7', executorConnectionEpoch: '3' }), null, 'old sockets remain fenced')
  assert.ok(await authorizeLocalInferenceDaemon(f.prisma as never, { hostId, organizationId,
    connectionEpoch: '9', executorConnectionEpoch: '3' }))
})

for (const role of ['local_weights', 'local_cli']) {
  test('a fresh challenge recovers a stale ' + role + ' host', async t => {
    const f = fixture(t)
    f.host.role = role
    assert.equal((await f.claim(f.payload(await f.challenge(), '2'))).statusCode, 200)
    assert.equal(f.host.connectionEpoch, 8)
    assert.equal(f.host.id, hostId)
  })
}

for (const failure of ['replay', 'old-challenge', 'expired-challenge', 'future-epoch', 'old-parent',
  'removed-parent', 'revoked-host', 'wrong-key', 'stale-signature', 'withdrawn-cli'] as const) {
  test('automatic recovery still refuses ' + failure, async t => {
    const f = fixture(t)
    const value = await f.challenge()
    let body = f.payload(value, '6')
    if (failure === 'replay') assert.equal((await f.claim(body)).statusCode, 200)
    if (failure === 'old-challenge') f.host.connectionEpoch += 1
    if (failure === 'expired-challenge') f.challenges[0]!.expiresAt = new Date(0)
    if (failure === 'future-epoch') body = f.payload(value, '8')
    if (failure === 'old-parent') body = f.payload(value, '6', { parentEpoch: '2' })
    if (failure === 'removed-parent') f.parent.removedAt = new Date()
    if (failure === 'revoked-host') f.host.revokedAt = new Date()
    if (failure === 'wrong-key') body = f.payload(value, '6', { key:
      generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url') })
    if (failure === 'stale-signature') body = f.payload(value, '6', { sentAt: new Date(0).toISOString() })
    if (failure === 'withdrawn-cli') { f.host.role = 'local_cli'; f.host.cliWithdrawnAt = new Date() }
    const before = f.host.connectionEpoch
    const response = await f.claim(body)
    assert.equal(response.statusCode, 404)
    assert.equal(response.json().error.code, 'LOCAL_HOST_UNAVAILABLE')
    assert.equal(f.host.connectionEpoch, before)
  })
}

test('desktop and personal ChatGPT hosts cannot use executor epoch recovery', async t => {
  const desktop = fixture(t, 'desktop')
  assert.equal((await desktop.claim(desktop.payload(await desktop.challenge(), '6'))).statusCode, 404)
  const personal = fixture(t)
  personal.host.role = 'chatgpt'
  assert.equal((await personal.claim(personal.payload(await personal.challenge(), '6'))).statusCode, 404)
})

test('changing the challenge after signing cannot advance a host', async t => {
  const f = fixture(t)
  const body = f.payload(await f.challenge(), '6')
  body.challenge = await f.challenge()
  assert.equal((await f.claim(body)).statusCode, 404)
  assert.equal(f.host.connectionEpoch, 7)
})

test('concurrent reclaims consume one challenge and advance only once', async t => {
  const f = fixture(t)
  const body = f.payload(await f.challenge(), '6')
  const answers = await Promise.all([f.claim(body), f.claim(body)])
  assert.deepEqual(answers.map(answer => answer.statusCode).sort(), [200, 404])
  assert.equal(f.host.connectionEpoch, 8)
  assert.equal(f.sequenceResets(), 1)
})
