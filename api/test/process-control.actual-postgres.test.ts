import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { promisify } from 'node:util'
import { loadConfig, resolveEncryptionKeyRing } from '@nessie/config'
import { createApiRequestRateLimitCounter } from '@nessie/runtime'

import { createQueueTeamFixture } from '../../packages/runtime/test/helpers/queue-team-fixture.js'
import { hashPassword } from '../src/auth/password.js'
import { createServerContext } from '../src/lib/server-context.js'
import { startApiProcessControl, type ApiProcessControl } from '../src/services/api-process-control.js'

const originalEnvironment = async <T>(body: () => Promise<T>): Promise<T> => {
  const keys = ['NESSIE_MODE', 'NESSIE_CONFIG_PATH', 'NESSIE_AUTH_SECRET', 'DEEPSIGNAL_MCP_APP_KEY',
    'UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
    'UOA_CLIENT_SECRET', 'NESSIE_AUTH_PROVIDERS'] as const
  const saved = new Map(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_CONFIG_PATH = '/nonexistent/nessie-pristine-process-control.json'
  process.env.NESSIE_AUTH_SECRET = randomUUID()
  try { return await body() }
  finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

/** Genuine original process construction and restricted SQL; no replacement BOOT or serving superuser. */
test('API process owns startup validation, original inbound counters and draining', async (t) =>
  originalEnvironment(async () => {
    // This dedicated profile starts pristine. Queue fixture attribution cannot
    // stand in for an actual first-owner installation or historical readiness.
    await promisify(execFile)(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts'])
    const setupContext = createServerContext()
    let setup: ApiProcessControl | undefined
    try {
      setup = await startApiProcessControl(setupContext)
      const state = await setup.localBootstrapControl!.resolveState()
      assert.ok(state)
      await setup.localBootstrapControl!.consume({ token: state.token, email: 'process-owner@example.invalid',
        displayName: 'Process owner', passwordHash: await hashPassword('fixture-only-password'), userAgent: '' })
      await setup.activateOperationalServices()
      assert.equal(setup.operationalReady, true)
    } finally {
      await setup?.close()
      await setupContext.disconnectPrismaClient()
    }
    const f = await createQueueTeamFixture()
    const controls: ApiProcessControl[] = []
    const config = loadConfig({ cwd: import.meta.dirname, env: { NESSIE_MODE: 'local' }, argv: [] })
    const context = { config, prisma: f.db,
      encryptionKeyRing: resolveEncryptionKeyRing(config, 'original-process-fixture-only') }
    const start = async () => {
      const control = await startApiProcessControl(context)
      controls.push(control)
      return control
    }
    try {
      await t.test('configured UOA and changed compiled counter rules refuse before process construction', async () => {
        await assert.rejects(startApiProcessControl({ ...context, config: { ...config, auth: { ...config.auth,
          providers: [{ providerId: 'uoa-fixture', type: 'uoa', label: 'Fixture', enabled: true,
            autoRedirect: false, scopes: [], mappingRules: {} }],
        } } }), /UOA settings relay/)
        await assert.rejects(startApiProcessControl({ ...context, config: { ...config, api: { ...config.api,
          rateLimit: { ...config.api.rateLimit, loginIp: { max: 11, windowMs: 600_000 } },
        } } }))
      })
      const first = await start()
      const second = await start()
      await t.test('each real BOOT completes mandatory local-disabled key validation', async () => {
        assert.equal(first.deepSignalMcpIdentity, null)
        assert.equal(second.deepSignalMcpIdentity, null)
        assert.notEqual(first.runtime, second.runtime)
        assert.equal(process.env.NESSIE_MODE, 'local')
      })
      await t.test('two process counters share actual compiled DB-clock windows', async () => {
        const keyHash = randomBytes(32).toString('hex')
        const hits = await Promise.all(Array.from({ length: 12 }, (_, index) => f.run(() =>
          (index % 2 ? first : second).requestRateLimitCounter({ bucket: 'auth.login.ip', keyHash }))))
        assert.deepEqual(hits.map((hit) => hit.count).sort((a, b) => a - b),
          Array.from({ length: 12 }, (_, index) => index + 1))
        assert.equal(hits.filter((hit) => !hit.limited).length, 10)
        const windows = await second.requestRateLimitCounter.readWindows!()
        assert.equal(windows.length, 29)
        for (const row of windows) assert.deepEqual(Object.keys(row).sort(),
          ['bucket', 'hits', 'identities', 'limit', 'limitedIdentities', 'maxCount', 'windowMs', 'windowStartMs'])
        assert.equal(JSON.stringify(windows).includes(keyHash), false)
      })
      await t.test('copied runtimes and caller-selected metadata cannot acquire fixed counters', async () => {
        assert.throws(() => createApiRequestRateLimitCounter({ ...first.runtime }))
        assert.throws(() => createApiRequestRateLimitCounter(Object.create(first.runtime)))
        const keyHash = randomBytes(32).toString('hex')
        await assert.rejects(first.requestRateLimitCounter({ bucket: 'auth.login.ip', keyHash,
          teamId: f.teams[1]!.id } as never))
        await assert.rejects(first.requestRateLimitCounter({ bucket: 'foreign.bucket', keyHash } as never))
      })
      await t.test('shutdown drains the embedded worker before retiring original process authority', async () => {
        let enter!: () => void, release!: () => void
        const entered = new Promise<void>((resolve) => { enter = resolve })
        const held = new Promise<void>((resolve) => { release = resolve })
        let stops = 0
        first.attachEmbeddedWorker({ stop: async () => { stops++; enter(); await held } })
        const closing = first.close()
        assert.equal(first.close(), closing)
        try {
          await entered
          assert.equal(stops, 1)
          assert.throws(() => first.startMaintenance())
        } finally { release() }
        await closing
        await assert.rejects(first.requestRateLimitCounter({ bucket: 'auth.login.ip',
          keyHash: randomBytes(32).toString('hex') }))
        await assert.rejects(first.requestRateLimitCounter.readWindows!())
        const live = await second.requestRateLimitCounter({ bucket: 'auth.login.ip',
          keyHash: randomBytes(32).toString('hex') })
        assert.equal(live.count, 1)
        second.startMaintenance()
        assert.throws(() => second.startMaintenance())
        await second.close()
      })
      await t.test('a failed startup validation closes its BOOT and leaves a later real startup usable', async () => {
        process.env.DEEPSIGNAL_MCP_APP_KEY = ' invalid-fixture-only '
        try { await assert.rejects(start(), { code: 'DEEPSIGNAL_MCP_APP_KEY_INVALID' }) }
        finally { delete process.env.DEEPSIGNAL_MCP_APP_KEY }
        const later = await start()
        assert.equal((await later.requestRateLimitCounter({ bucket: 'auth.login.ip',
          keyHash: randomBytes(32).toString('hex') })).count, 1)
      })
    } finally {
      try { for (const control of controls) await control.close() }
      finally { await f.close() }
    }
  }))
