import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import test from 'node:test'
import { currentAdmittedTeamScope } from '@nessie/db'
import { AT_REST_SECRET_PURPOSE, createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime,
  currentTeamAuthority, encryptWithKeyRing, type EncryptionKeyRing, type safeFetch } from '@nessie/runtime'

import { createBrowserTeardownFixture } from '../../packages/db/test/helpers/browser-teardown-fixture.js'
import { createMaintenanceFixture } from '../../packages/db/test/helpers/maintenance-fixture.js'
import { createApiOriginalBrowserTeardown } from '../src/services/original-browser-teardown.js'
import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'

const gate = () => {
  let release!: () => void
  const promise = new Promise<void>((resolve) => { release = resolve })
  return { promise, release }
}
const observe = (entered: Promise<void>, running: Promise<void>) => Promise.race([
  entered, running.then(() => assert.fail('The original provider boundary must be observed.')),
])
const ring: EncryptionKeyRing = { activeVersion: 'provider-fixture', keys: {
  'provider-fixture': 'original-browser-provider-fixture-only-encryption-root',
} }

test('API browser provider retains the native original private source across every await', async (t) => {
  requireIsolatedAuthFixture()
  const environment = ['UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID',
    'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'UOA_BASE_URL'] as const
  const saved = new Map(environment.map((key) => [key, process.env[key]]))
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  Object.assign(process.env, { UOA_DOMAIN: 'browser-nessie.example',
    UOA_CONFIG_URL: 'https://browser-nessie.example/uoa.json', UOA_CONFIG_JWT_KID: 'provider-fixture',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(pair.privateKey.export({ type: 'pkcs8', format: 'pem' })
      .toString()).toString('base64'), UOA_CLIENT_SECRET: 'browser-provider-fixture-client',
    UOA_BASE_URL: 'https://browser-uoa.example' })
  const scenario = async (body: (context: Awaited<ReturnType<typeof prepare>>) => Promise<void>) => {
    const context = await prepare()
    let failure: unknown
    try { await body(context) } catch (error) { failure = error }
    for (const close of [() => context.runtime.close(), () => context.f.close()]) {
      try { await close() } catch (error) { failure ??= error }
    }
    if (failure) throw failure
  }
  const prepare = async () => {
    const f = await createMaintenanceFixture({ uoaIdentity: true })
    let runtime: Awaited<ReturnType<typeof createWorkerDispatchRuntime>> | undefined
    try {
      const providerKey = `provider-fixture-${randomUUID()}`
      const browser = await createBrowserTeardownFixture(f, undefined, {
        ref: `secret_browserbase_${randomUUID()}`,
        ...encryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.browserConnection,
          JSON.stringify({ accessToken: providerKey })),
      })
      const source = await browser.create()
      await browser.waitDue(source)
      const authority = createWorkerTeamAuthorityRuntime()
      runtime = await createWorkerDispatchRuntime({ workerInstanceId: randomUUID(),
        authorizeClaim: authority.authorizeClaim })
      let role = 'admin', membershipReads = 0
      let onMembership: (() => Promise<void>) | undefined
      const directoryDeps = { resolveHost: async () => ['93.184.216.34'], fetchImpl: async (
        _url: unknown, init?: RequestInit,
      ) => {
        assert.equal(currentTeamAuthority(), undefined)
        assert.equal(currentAdmittedTeamScope(), undefined)
        const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')
        assert.ok(assertion, 'The real signed original subject assertion is required.')
        const [header, payload, signature] = assertion.split('.')
        assert.ok(header && payload && signature)
        assert.ok(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), pair.publicKey,
          Buffer.from(signature, 'base64url')), 'The original relying-party signature must verify.')
        const identity = JSON.parse(Buffer.from(payload, 'base64url').toString())
        assert.equal(identity.sub, f.humans[0]!.uoaSub)
        assert.deepEqual(identity.active, { orgId: f.org.externalOrgId, teamId: f.teams[0]!.externalTeamId })
        membershipReads++
        await onMembership?.()
        return Response.json({ org: { org_id: f.org.externalOrgId, org_role: role,
          teams: [f.teams[0]!.externalTeamId, f.teams[1]!.externalTeamId] } })
      } }
      const start = (fetchImpl: typeof safeFetch) => {
        const service = createApiOriginalBrowserTeardown(runtime!, ring, { fetchImpl, directoryDeps })
        return { service, run: () => runtime!.runTeamSweep('api_agent_card_expiry', async (target) => {
          assert.equal(target.id, source.card.id)
          assert.equal(target.sourceVariant, 'temporary_login')
          await service.stopExpiredPersonalLogin()
        }) }
      }
      const fetchCheck = (url: Parameters<typeof safeFetch>[0], init?: RequestInit) => {
        assert.equal(currentTeamAuthority(), undefined)
        assert.equal(currentAdmittedTeamScope(), undefined)
        assert.equal(url instanceof Request ? url.url : String(url),
          `https://api.browserbase.com/v1/sessions/${source.session.browserbaseSessionId}`)
        assert.ok(new Headers(init?.headers).get('x-bb-api-key') === providerKey, 'Only the original private key is sent.')
        if (init?.method === 'POST') assert.deepEqual(JSON.parse(String(init.body)), { status: 'REQUEST_RELEASE' })
      }
      const read = () => f.fixture.cloudBrowserSession.findUniqueOrThrow({ where: { id: source.session.id } })
      return { f, source, runtime, start, fetchCheck, read,
        membershipReads: () => membershipReads, role: (value: string) => { role = value },
        holdMembership: (body: (() => Promise<void>) | undefined) => { onMembership = body } }
    } catch (error) {
      for (const close of [() => runtime?.close(), () => f.close()]) {
        try { await close() } catch { /* Preserve the first original source failure while closing every resource. */ }
      }
      throw error
    }
  }
  try {
    await t.test('only actual provider terminal confirmation completes the exact private session', () => scenario(async (c) => {
      const methods: string[] = []
      const { service, run } = c.start(async (url, init) => {
        c.fetchCheck(url, init)
        methods.push(init!.method!)
        c.role('owner') // Organisation owners and admins have the same management role class.
        return Response.json({ status: init?.method === 'POST' ? 'RELEASING' : 'COMPLETED' })
      })
      assert.throws(() => createApiOriginalBrowserTeardown({ ...c.runtime }, ring))
      await assert.rejects(() => service.stopExpiredPersonalLogin())
      for (const person of [1, 2]) await c.f.scoped(person, async () => {
        assert.equal(await c.f.db.mcpOAuthSecret.findUnique({ where: { ref: c.source.secret.ref } }), null)
        assert.equal(await c.f.db.cloudBrowserSession.findUnique({ where: { id: c.source.session.id } }), null)
      })
      await run()
      assert.deepEqual(methods, ['POST', 'GET'])
      assert.ok(c.membershipReads() > 0)
      const row = await c.read()
      assert.equal(row.status, 'released')
      assert.ok(row.endedAt)
      assert.equal(row.connectCapabilityCiphertext, null)
      assert.equal(row.originGate, null)
    }))
    await t.test('an unconfirmed provider release stays releasing', () => scenario(async (c) => {
      let calls = 0
      const { run } = c.start(async (url, init) => {
        c.fetchCheck(url, init); calls++
        return Response.json({ status: 'RELEASING' })
      })
      await assert.rejects(run)
      assert.equal(calls, 9)
      const row = await c.read()
      assert.equal(row.status, 'releasing')
      assert.equal(row.endedAt, null)
    }))
    for (const retirement of ['SID', 'scope generation'] as const) {
      await t.test(`held provider HTTP refuses original ${retirement} retirement before any next call`, () => scenario(async (c) => {
        const entered = gate(), held = gate()
        let calls = 0
        const { run } = c.start(async (url, init) => {
          c.fetchCheck(url, init); calls++; entered.release(); await held.promise
          return Response.json({ status: 'COMPLETED' })
        })
        const running = run()
        try {
          await observe(entered.promise, running)
          await c.f.fixture.authSession.update({ where: { id: c.f.sessions[0]!.id }, data: retirement === 'SID'
            ? { revokedAt: new Date() } : { scopeGeneration: { increment: 1 } } })
        } finally { held.release() }
        await assert.rejects(running)
        assert.equal(calls, 1)
        const row = await c.read()
        assert.equal(row.status, 'releasing')
        assert.equal(row.endedAt, null)
      }))
    }
    await t.test('held signed UOA role retirement prevents provider completion', () => scenario(async (c) => {
      const entered = gate(), held = gate()
      let calls = 0
      const { run } = c.start(async (url, init) => {
        c.fetchCheck(url, init); calls++
        c.holdMembership(async () => { entered.release(); await held.promise })
        return Response.json({ status: 'COMPLETED' })
      })
      const running = run()
      try { await observe(entered.promise, running); c.role('member') } finally { held.release() }
      await assert.rejects(running)
      assert.equal(calls, 1)
      assert.equal((await c.read()).status, 'releasing')
    }))
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
