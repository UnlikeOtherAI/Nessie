import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { setImmediate as nextTurn } from 'node:timers/promises'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { loadUoaTeamDirectory } from '../src/services/auth.js'
import {
  clearUoaTeamDirectoryCache, forgetUoaTeamDirectory, readUoaTeamDirectory, rememberUoaTeamDirectory,
} from '../src/services/uoa-directory-cache.js'
import {
  clearUoaDirectoryRefreshState, UoaDirectoryReadError, type UoaDirectoryRefreshDeps,
} from '../src/services/uoa-directory-refresh.js'

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  .export({ type: 'pkcs8', format: 'pem' })
Object.assign(process.env, {
  UOA_BASE_URL: 'https://uoa.test', UOA_CLIENT_SECRET: 'synthetic-directory-secret',
  UOA_CONFIG_JWT_KID: 'synthetic-key', UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_DOMAIN: 'nessie.test', UOA_CONFIG_URL: 'https://nessie.test/config.jwt',
})
const userId = '10000000-0000-4000-8000-000000000001'
const identity = { subject: 'original-person', organizationId: 'original-org', teamId: 'original-team', tokenVersion: 4 }
const directory = { entries: [{ organizationId: identity.organizationId, teamId: identity.teamId,
  label: 'Canonical team', orgName: 'Canonical organization' }], pendingInvites: undefined }
const replyDirectory = () => new Response(JSON.stringify({ org: {
  org_id: identity.organizationId, team_directory: [{ orgId: identity.organizationId, teamId: identity.teamId,
    name: 'Canonical team', orgName: 'Canonical organization' }],
} }), { headers: { 'content-type': 'application/json' } })
const deferred = <T>() => {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const prisma = {
  team: { findMany: async (query: { select: Record<string, boolean> }) => {
    assert.deepEqual(Object.keys(query.select).sort(), ['externalOrgId', 'externalTeamId', 'id'])
    return []
  } },
  $transaction: async () => { assert.fail('directory metadata must not write a local hierarchy') },
} as unknown as PrismaClient
const reset = () => { clearUoaTeamDirectoryCache(); clearUoaDirectoryRefreshState() }
const read = (proof: UoaSessionIdentity, deps: UoaDirectoryRefreshDeps) =>
  loadUoaTeamDirectory(prisma, userId, { providerType: 'uoa', organizationId: 'local-org', identity: proof }, deps)
const refusal = (error: unknown) => error instanceof UoaDirectoryReadError && error.statusCode === 403

test('two cold compatible requests await one deferred verified read without a local directory', async () => {
  reset()
  const entered = deferred<void>()
  const upstream = deferred<Response>()
  let calls = 0
  const deps: UoaDirectoryRefreshDeps = {
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => { calls += 1; entered.resolve(); return upstream.promise },
  }
  const first = read(identity, deps)
  await entered.promise
  let secondSettled = false
  const second = read(identity, deps).then(
    (value) => { secondSettled = true; return { value } },
    (error: unknown) => { secondSettled = true; return { error } },
  )
  await nextTurn()
  const settledBeforeUpstream = secondSettled
  upstream.resolve(replyDirectory())
  const [original, follower] = await Promise.all([first, second])
  assert.equal(settledBeforeUpstream, false, 'a compatible follower must join before the leader cooldown')
  assert.ok('value' in follower)
  assert.equal(calls, 1)
  assert.equal(original.uoaTeams?.[0]?.label, 'Canonical team')
  assert.deepEqual(follower.value, original)
  assert.equal(original.uoaTeams?.[0]?.avatarTeamId, undefined)
})

test('incompatible subject, organization, team and epoch proofs cannot join or consume another read', async () => {
  reset()
  const entered = deferred<void>()
  const upstream = deferred<Response>()
  let calls = 0
  const deps: UoaDirectoryRefreshDeps = {
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (_url, init) => {
      calls += 1
      const assertion = new Headers(init?.headers as HeadersInit).get('X-UOA-Subject-Assertion')
      assert.ok(assertion)
      const signed = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
      if (signed.sub === identity.subject && signed.active.orgId === identity.organizationId
        && signed.active.teamId === identity.teamId && signed.tv === identity.tokenVersion) {
        entered.resolve()
        return upstream.promise
      }
      return new Response('{}', { status: 403 })
    },
  }
  const first = read(identity, deps)
  await entered.promise
  const incompatible = [{ ...identity, subject: 'different-person' },
    { ...identity, organizationId: 'different-org' }, { ...identity, teamId: 'different-team' },
    { ...identity, tokenVersion: identity.tokenVersion + 1 }]
  const followers = incompatible.map((proof) => read(proof, deps).then(
    (value) => ({ value }), (error: unknown) => ({ error }),
  ))
  await nextTurn()
  upstream.resolve(replyDirectory())
  assert.equal((await first).uoaTeams?.[0]?.label, 'Canonical team')
  for (const result of await Promise.all(followers)) {
    assert.ok('error' in result)
    assert.ok(refusal(result.error))
  }
  assert.equal(calls, 5, 'each incompatible proof must receive its own upstream admission')
  for (const proof of incompatible) await assert.rejects(read(proof, deps), refusal)
  assert.equal((await read(identity, deps)).uoaTeams?.[0]?.label, 'Canonical team')
  assert.equal(calls, 5, 'refused proofs cannot consume the sibling cache or cause a retry storm')
})

test('repeated refusal stays 403 until exact verified recovery and never clears sibling admission', async () => {
  reset()
  rememberUoaTeamDirectory(userId, directory, Date.now() - 61_000, identity)
  let calls = 0
  const deps: UoaDirectoryRefreshDeps = {
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async () => { calls += 1; return new Response('{}', { status: 401 }) },
  }
  await assert.rejects(read(identity, deps), refusal)
  assert.equal(readUoaTeamDirectory(userId, Date.now(), identity), undefined)
  forgetUoaTeamDirectory(userId)
  await Promise.all(Array.from({ length: 20 }, () => assert.rejects(read(identity, deps), refusal)))
  assert.equal(calls, 1)
  const renewed = { ...identity, tokenVersion: identity.tokenVersion + 1 }
  const fresh = await read(renewed, { resolveHost: deps.resolveHost,
    fetchImpl: async () => { calls += 1; return replyDirectory() } })
  assert.equal(fresh.uoaTeams?.[0]?.label, 'Canonical team')
  await assert.rejects(read(identity, deps), refusal)
  assert.equal(calls, 2, 'a renewed sibling proof must not clear the old proof refusal')
  // A successful external login/rotation publishing this exact proof restores it.
  rememberUoaTeamDirectory(userId, directory, Date.now(), identity)
  assert.equal((await read(identity, deps)).uoaTeams?.[0]?.label, 'Canonical team')
  assert.equal(calls, 2)
})
