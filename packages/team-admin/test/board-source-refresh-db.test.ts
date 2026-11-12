import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { type BoardSourceAdapter, type CredentialBundle, clearBoardSourceAdapters, registerBoardSourceAdapter,
  SourceAuthError, SourceHttpError, SourceRateLimitedError } from '@nessie/board-sources'
import { AT_REST_SECRET_PURPOSE, openSecret, sealSecret } from '@nessie/runtime'
import { loadBoardSourceConnectionContext } from '../src/board-source-credential.js'
import { seedBoardSourceAuthority } from './board-source-authority-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const barrier = () => {
  let release!: () => void
  const promise = new Promise<void>(resolve => { release = resolve })
  return { promise, release }
}
const adapter = (refresh: (bundle: CredentialBundle) => Promise<CredentialBundle>) => {
  registerBoardSourceAdapter('linear', () => ({ provider: 'linear', auth: { oauth: {
    refresh, buildAuthorizeUrl: () => '', exchange: async () => { throw new Error('unused') },
  } } }) as unknown as BoardSourceAdapter)
}
const fixture = async (t: import('node:test').TestContext) => {
  const s = await seedBoardSourceAuthority()
  t.after(async () => { clearBoardSourceAdapters(); await s.cleanup() })
  await s.prisma.boardSourceAuthorityEpoch.update({ where: { id: s.epoch.id }, data: {
    expiresAt: new Date(Date.now() - 1000), refreshTokenCiphertext: sealSecret(s.encryption,
      'original-refresh', AT_REST_SECRET_PURPOSE.boardSourceCredential),
  } })
  const load = (prisma = s.prisma) => loadBoardSourceConnectionContext(prisma, s.connection.id,
    s.encryption, { humanAuthority: s.humanAuthority })
  const status = async () => (await s.prisma.boardSourceConnection.findUniqueOrThrow({
    where: { id: s.connection.id } })).status
  return { ...s, load, status }
}
const replacement = (accessToken = 'replacement'): CredentialBundle => ({ accessToken,
  refreshToken: 'replacement-refresh', expiresAt: new Date(Date.now() + 3600_000).toISOString(), scopes: [] })

databaseTest('a stale pre-claim snapshot reuses the refresh another caller committed', async t => {
  const s = await fixture(t)
  const captured = barrier(), proceed = barrier()
  let calls = 0, firstRead = true
  adapter(async credential => {
    calls += 1
    assert.equal(credential.refreshToken, 'original-refresh')
    return replacement()
  })
  const delayed = new Proxy(s.prisma, { get(target, key) {
    if (key === 'boardSourceAuthorityEpoch') return new Proxy(target.boardSourceAuthorityEpoch, {
      get(delegate, name) {
        if (name === 'findUnique') return async (...args: Parameters<typeof delegate.findUnique>) => {
          const row = await delegate.findUnique(...args)
          if (firstRead) { firstRead = false; captured.release(); await proceed.promise }
          return row
        }
        return Reflect.get(delegate, name)
      },
    })
    const value = Reflect.get(target, key)
    return typeof value === 'function' ? value.bind(target) : value
  } }) as PrismaClient
  const waiting = s.load(delayed)
  await captured.promise
  try {
    const winner = await s.load()
    assert.ok(!('error' in winner))
  } finally { proceed.release() }
  const resumed = await waiting
  assert.ok(!('error' in resumed))
  assert.equal(resumed.credential.accessToken, 'replacement')
  assert.equal(calls, 1)
  assert.equal(await s.status(), 'active')
})

databaseTest('temporary refresh errors keep the connection active and recover on the next use', async t => {
  const s = await fixture(t)
  for (const error of [new Error('timeout'), new SourceRateLimitedError(1000), new SourceHttpError(503, '{}')]) {
    adapter(async () => { throw error })
    await assert.rejects(s.load(), candidate => candidate === error)
    assert.equal(await s.status(), 'active')
    const row = await s.prisma.boardSourceAuthorityEpoch.findUniqueOrThrow({ where: { id: s.epoch.id } })
    assert.equal(row.refreshClaimId, null)
  }
  adapter(async () => ({ ...replacement(), refreshToken: undefined }))
  const recovered = await s.load()
  assert.ok(!('error' in recovered))
  assert.equal(recovered.credential.refreshToken, 'original-refresh')
  const saved = await s.prisma.boardSourceAuthorityEpoch.findUniqueOrThrow({ where: { id: s.epoch.id } })
  assert.equal(openSecret(s.encryption, saved.refreshTokenCiphertext!, AT_REST_SECRET_PURPOSE.boardSourceCredential), 'original-refresh')
})

for (const rejected of [false, true]) databaseTest(`an expired claim cannot replace or retire current credentials (${rejected})`, async t => {
  const s = await fixture(t)
  const entered = barrier(), proceed = barrier()
  let calls = 0
  adapter(async () => {
    if (++calls === 1) {
      entered.release()
      await proceed.promise
      if (rejected) throw new SourceAuthError()
      return replacement('late')
    }
    return replacement('current')
  })
  const late = s.load()
  await entered.promise
  await s.prisma.boardSourceAuthorityEpoch.update({ where: { id: s.epoch.id },
    data: { refreshClaimExpiresAt: new Date(Date.now() - 1000) } })
  const current = await s.load()
  assert.ok(!('error' in current))
  proceed.release()
  assert.deepEqual(await late, { error: 'AUTHORITY_UNAVAILABLE' })
  assert.equal(await s.status(), 'active')
  const saved = await s.load()
  assert.ok(!('error' in saved))
  assert.equal(saved.credential.accessToken, 'current')
})

for (const action of ['reconnect', 'revoke'] as const) databaseTest(`${action} fences an in-flight refresh response`, async t => {
  const s = await fixture(t)
  const entered = barrier(), proceed = barrier()
  adapter(async () => { entered.release(); await proceed.promise; return replacement('late') })
  const pending = s.load()
  await entered.promise
  if (action === 'reconnect') {
    const next = await s.addEpoch()
    await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data: { currentAuthorityEpochId: next.id } })
  } else await s.prisma.boardSourceAuthorityEpoch.update({ where: { id: s.epoch.id }, data: { revokedAt: new Date() } })
  proceed.release()
  assert.deepEqual(await pending, { error: 'CONNECTION_NEEDS_REAUTHORIZATION' })
  assert.equal(await s.status(), 'active')
  const old = await s.prisma.boardSourceAuthorityEpoch.findUniqueOrThrow({ where: { id: s.epoch.id } })
  assert.equal(openSecret(s.encryption, old.accessTokenCiphertext, AT_REST_SECRET_PURPOSE.boardSourceCredential), 'provider-secret')
})

for (const error of [new SourceAuthError(), new SourceHttpError(400, '{"error":"invalid_grant"}')]) {
  databaseTest(`an explicit rejected refresh grant requires reconnect: ${error.name}`, async t => {
    const s = await fixture(t)
    adapter(async () => { throw error })
    assert.deepEqual(await s.load(), { error: 'CONNECTION_NEEDS_REAUTHORIZATION' })
    assert.equal(await s.status(), 'needs_reauthorization')
  })
}
