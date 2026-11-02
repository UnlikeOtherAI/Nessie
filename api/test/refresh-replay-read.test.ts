import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { deriveRefreshTokenSuccessor, hashRefreshToken } from '../src/services/refresh-token-crypto.js'
import { readReplayDescendant, resolveReplayDescendant, REFRESH_TOKEN_REPLAY_GRACE_MS,
  type RefreshTokenRecord } from '../src/services/refresh-token-family.js'

const SECRET = 'shared-refresh-replay-guard-test'
const NOW = new Date('2026-10-24T12:00:00Z')
const ROOT_RAW = 'held-predecessor-cookie'
const NEXT_RAW = deriveRefreshTokenSuccessor(ROOT_RAW, SECRET)
const fixture = () => {
  const root: RefreshTokenRecord = { id: 'root', userId: 'user', familyId: 'family', sessionId: 'session',
    providerId: 'uoa', providerType: 'uoa', tokenHash: hashRefreshToken(ROOT_RAW),
    revokedAt: new Date(NOW.getTime() - REFRESH_TOKEN_REPLAY_GRACE_MS), replacedById: 'next',
    replayProtectedUntil: null, expiresAt: new Date(NOW.getTime() + 600_000) }
  const next = { ...root, id: 'next', revokedAt: null, replacedById: null, tokenHash: hashRefreshToken(NEXT_RAW) }
  const rows: RefreshTokenRecord[] = [root, next]
  let writes = 0
  const prisma = { refreshToken: {
    findUnique: async ({ where }: { where: { id: string } }) => rows.find(row => row.id === where.id) ?? null,
    updateMany: async () => { writes += 1; return { count: 1 } },
  }, uoaSessionCredential: { deleteMany: async () => { writes += 1; return { count: 1 } } } } as unknown as PrismaClient
  const input = { authSecret: SECRET, now: NOW, root, rootRawToken: ROOT_RAW }
  return { root, next, rows, prisma, input, writes: () => writes }
}

test('read-only and consuming replay share the exact grace boundary and cryptographic descendant', async () => {
  const f = fixture()
  const read = await readReplayDescendant(f.prisma, f.input)
  assert.deepEqual(read, { ok: true, rawToken: NEXT_RAW, record: f.next })
  assert.equal(f.writes(), 0)
  const consumed = await resolveReplayDescendant(f.prisma as never, f.input)
  assert.deepEqual(consumed, { ok: true, rawToken: NEXT_RAW, record: { ...f.next,
    replayProtectedUntil: new Date(NOW.getTime() + REFRESH_TOKEN_REPLAY_GRACE_MS) } })
  assert.equal(f.writes(), 1, 'ordinary replay still protects the returned descendant')
})

test('invalid replay reads preserve the source while ordinary consumption still revokes reuse', async () => {
  const cases: Array<(f: ReturnType<typeof fixture>) => void> = [
    f => { f.root.revokedAt = new Date(NOW.getTime() - REFRESH_TOKEN_REPLAY_GRACE_MS - 1) },
    f => { f.root.revokedAt = null },
    f => { f.root.replacedById = null },
    f => { f.root.replacedById = 'missing' },
    f => { f.next.tokenHash = hashRefreshToken('unrelated') },
    f => { f.next.familyId = 'other' },
    f => { f.next.sessionId = 'other' },
    f => { f.next.userId = 'other' },
    f => { f.next.providerId = 'other' },
    f => { f.next.providerType = 'other' },
    f => { f.next.replacedById = 'dangling' },
    f => { f.next.revokedAt = NOW; f.next.replacedById = 'root' },
    f => { f.next.expiresAt = NOW },
  ]
  for (const mutate of cases) {
    const f = fixture()
    mutate(f)
    const read = await readReplayDescendant(f.prisma, f.input)
    assert.equal(read.ok, false)
    assert.equal(f.writes(), 0)
    assert.deepEqual(await resolveReplayDescendant(f.prisma as never, f.input), read)
    assert.equal(f.writes(), 2, 'ordinary rejection still revokes rows and upstream custody')
  }
})

test('read-only replay preserves the existing chain depth limit', async () => {
  const f = fixture()
  let previous = f.root
  let raw = ROOT_RAW
  for (let index = 0; index < 33; index += 1) {
    raw = deriveRefreshTokenSuccessor(raw, SECRET)
    const row: RefreshTokenRecord = { ...f.next, id: `chain-${index}`, tokenHash: hashRefreshToken(raw) }
    previous.revokedAt = NOW
    previous.replacedById = row.id
    f.rows.push(row)
    previous = row
  }
  assert.deepEqual(await readReplayDescendant(f.prisma, f.input), { ok: false, reason: 'reuse' })
  assert.equal(f.writes(), 0)
})
