import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import Fastify from 'fastify'
import { Client } from 'pg'

import { API_RATE_LIMIT_CONTRACT, API_RATE_LIMIT_DEFAULTS, assertCompiledApiRateLimits,
  parseApiRequestRateLimitHit } from '@nessie/config'
import { createAuthControlAdmitter, disconnectControlPools, disconnectPrismaClient, getAuthControl,
  getPrismaClient, rateLimitKeyHash, type AdmittedAuthControl } from '@nessie/db'

import { guardAuthRequest } from '../src/routes/auth-rate-limit.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'
import { createOriginalApiBootFixture } from './original-api-boot-fixture.js'

test('original API BOOT counts compiled inbound windows on restricted PostgreSQL', async (t) => {
  const offline = new Client(requireIsolatedAuthFixture().migrationUrl)
  await offline.connect()
  const prisma = getPrismaClient({ connectionLimit: 2 })
  const original = await createOriginalApiBootFixture()
  const second = await createOriginalApiBootFixture()
  const hashes: string[] = []
  const keyHash = () => { const value = randomBytes(32).toString('hex'); hashes.push(value); return value }
  const count = (key: string, boot = original) => boot.counter({ bucket: 'auth.login.ip', keyHash: key })
  try {
    await t.test('the SQL and configuration use every exact preserved compiled rule', async () => {
      const sql = await readFile(new URL('../prisma/migrations/20260930131600_original_boot_request_counters/migration.sql',
        import.meta.url), 'utf8')
      const actual = [...sql.matchAll(/\('([a-z._]+)',(\d+),(\d+)\)/g)]
        .map((row) => ({ bucket: row[1], max: Number(row[2]), windowMs: Number(row[3]) }))
      assert.deepEqual(actual, Object.values(API_RATE_LIMIT_CONTRACT))
      assertCompiledApiRateLimits(API_RATE_LIMIT_DEFAULTS)
      assert.throws(() => assertCompiledApiRateLimits({ ...API_RATE_LIMIT_DEFAULTS,
        loginIp: { max: 11, windowMs: 600_000 } }))
      assert.throws(() => parseApiRequestRateLimitHit('auth.login.ip',
        { count: 1, limit: 11, windowMs: 600_000, limited: false, retryAfterSeconds: 30 }))
    })
    await t.test('replicas share one DB-clock window and only the compiled allowance succeeds', async () => {
      const key = keyHash()
      const hits = await Promise.all(Array.from({ length: 16 }, (_, index) =>
        count(key, index % 2 ? original : second)))
      assert.deepEqual(hits.map((hit) => hit.count).sort((a, b) => a - b),
        Array.from({ length: 16 }, (_, i) => i + 1))
      assert.equal(hits.filter((hit) => !hit.limited).length, 10)
      assert.ok(hits.every((hit) => hit.limit === 10 && hit.retryAfterSeconds > 0 && hit.retryAfterSeconds <= 600))
      const row = await offline.query('SELECT key_hash,window_start,count FROM public.rate_limit_buckets WHERE key_hash=$1', [key])
      assert.equal(row.rowCount, 1)
      assert.equal(row.rows[0].count, 16)
      assert.equal(new Date(row.rows[0].window_start).getTime() % 600_000, 0)
    })
    await t.test('another live API boot reads actual numeric window aggregates without identities', async () => {
      const before = await second.counter.readWindows!()
      const own = before.find((row) => row.bucket === 'auth.login.ip')!
      assert.ok(own.hits >= 16)
      assert.ok(own.maxCount >= 16)
      assert.ok(own.limitedIdentities >= 1)
      const limiter = createRateLimiter(prisma, { error: () => {} }, second.counter)
      const summary = await limiter.windowSummary([{ bucket: 'auth.login.ip', rule: API_RATE_LIMIT_DEFAULTS.loginIp }])
      assert.deepEqual(summary, [own])
      assert.equal(limiter.snapshot().checks, 0)
      assert.equal(JSON.stringify(before).includes(hashes[0]!), false)
      assert.equal(before.length, Object.keys(API_RATE_LIMIT_CONTRACT).length)
      await assert.rejects(getAuthControl().readRequestRateLimitWindows(await original.acquire(), { windowMs: 1 }))
      assert.equal(await limiter.windowSummary([{ bucket: 'auth.login.ip', rule: { max: 11, windowMs: 600_000 } }]), null)
    })
    await t.test('fixed cleanup erases only old windows of its own compiled bucket', async () => {
      const own = keyHash(), other = keyHash()
      for (const [bucket, key] of [['auth.login.ip', own], ['auth.refresh.ip', other]]) {
        await offline.query(`INSERT INTO public.rate_limit_buckets(id,bucket,key_hash,window_start,count,updated_at)
          VALUES(gen_random_uuid(),$1,$2,clock_timestamp()-interval '2 hours',1,clock_timestamp())`, [bucket, key])
      }
      await count(keyHash())
      assert.equal((await offline.query('SELECT 1 FROM public.rate_limit_buckets WHERE key_hash=$1', [own])).rowCount, 0)
      assert.equal((await offline.query('SELECT 1 FROM public.rate_limit_buckets WHERE key_hash=$1', [other])).rowCount, 1)
    })
    await t.test('only hashes enter metadata and no row, rule or cutoff input can be selected', async () => {
      const key = keyHash()
      const cap = await original.acquire()
      for (const change of [{ max: 999 }, { windowMs: 1 }, { nowMs: 0 }, { organizationId: original.bootId },
        { purpose: 'summary' }]) {
        await assert.rejects(getAuthControl().countRequestRateLimit(cap, { bucket: 'auth.login.ip', keyHash: key, ...change }))
      }
      for (const change of [{ bucket: 'foreign.bucket' }, { keyHash: 'private-plaintext' }, { keyHash: key.toUpperCase() }]) {
        await assert.rejects(getAuthControl().countRequestRateLimit(cap, { bucket: 'auth.login.ip', keyHash: key, ...change }))
      }
      await count(key)
      const result = await offline.query('SELECT to_jsonb(b) AS row FROM public.rate_limit_buckets b WHERE key_hash=$1', [key])
      assert.deepEqual(Object.keys(result.rows[0].row).sort(),
        ['bucket', 'count', 'created_at', 'id', 'key_hash', 'updated_at', 'window_start'])
    })
    await t.test('copied, foreign generation and changed boot evidence cannot count', async () => {
      const cap = await original.acquire()
      const key = keyHash()
      await assert.rejects(getAuthControl().countRequestRateLimit({ ...cap } as AdmittedAuthControl,
        { bucket: 'auth.login.ip', keyHash: key }))
      for (const change of [{ authorityRef: second.bootId }, { authorityFence: String(original.generation + 1) },
        { evidenceDigest: createHash('sha256').update('foreign-token').digest('hex') }]) {
        const changed = await createAuthControlAdmitter({ verify: async () => ({ ...cap, ...change }) }).admit(null)
        await assert.rejects(getAuthControl().countRequestRateLimit(changed, { bucket: 'auth.login.ip', keyHash: key }))
      }
      assert.equal((await offline.query('SELECT 1 FROM public.rate_limit_buckets WHERE key_hash=$1', [key])).rowCount, 0)
    })
    await t.test('all serving/control logins deny raw counters and private boot helper execution', async () => {
      for (const name of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        const client = new Client(process.env[name]!)
        await client.connect()
        try {
          await assert.rejects(client.query('SELECT * FROM public.rate_limit_buckets'), { code: '42501' })
          await assert.rejects(client.query('SELECT security.request_rate_limit_boot_active()'), { code: '42501' })
          await assert.rejects(client.query('SELECT * FROM security.request_rate_limit_rules()'), { code: '42501' })
          await assert.rejects(client.query("SELECT security.auth_count_request_rate_limit('{}'::jsonb)"),
            { code: '42501' })
          await assert.rejects(client.query("SELECT security.auth_read_request_rate_limit_windows('{}'::jsonb)"),
            { code: '42501' })
          const catalogue = await client.query('SELECT security.check_closed_catalogue($1) AS safe',
            [name === 'DATABASE_URL' ? 'nessie_runtime' : `nessie_${name.split('_')[0]!.toLowerCase()}_control`])
          assert.equal(catalogue.rows[0]?.safe, true)
        } finally { await client.end() }
      }
    })
    await t.test('the HTTP guard returns real 429 and a missing original counter returns 503', async () => {
      const errors: unknown[] = []
      const limiter = createRateLimiter(prisma, { error: (...args) => errors.push(args) }, original.counter)
      const app = Fastify()
      app.post('/guard', async (request, reply) => {
        const allowed = await guardAuthRequest(limiter,
          { bucket: 'auth.login.ip', rule: API_RATE_LIMIT_DEFAULTS.loginIp }, request, reply)
        return allowed ? { admitted: true } : reply
      })
      try {
        const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`
        hashes.push(rateLimitKeyHash('auth.login.ip', `ip:${ip}`))
        for (let index = 0; index < 10; index++) assert.equal((await app.inject({ method: 'POST', url: '/guard',
          remoteAddress: ip })).statusCode, 200)
        const denied = await app.inject({ method: 'POST', url: '/guard', remoteAddress: ip })
        assert.equal(denied.statusCode, 429)
        assert.ok(Number(denied.headers['retry-after']) > 0)
        assert.equal(limiter.snapshot().storeErrors, 0)
        assert.equal(JSON.stringify(errors).includes(ip), false)
      } finally { await app.close() }
      const absent = createRateLimiter(prisma, { error: () => {} })
      const unavailable = Fastify()
      unavailable.post('/guard', async (request, reply) =>
        await guardAuthRequest(absent, { bucket: 'auth.login.ip', rule: API_RATE_LIMIT_DEFAULTS.loginIp }, request, reply)
          ? { admitted: true } : reply)
      try { assert.equal((await unavailable.inject({ method: 'POST', url: '/guard' })).statusCode, 503) }
      finally { await unavailable.close() }
      assert.equal(absent.snapshot().storeErrors, 1)
    })
    await t.test('a cap that expires while waiting on the counter row rolls back its increment', async () => {
      const key = keyHash()
      await count(key)
      const lock = new Client(requireIsolatedAuthFixture().migrationUrl)
      await lock.connect()
      try {
        await lock.query('BEGIN')
        await lock.query('SELECT id FROM public.rate_limit_buckets WHERE key_hash=$1 FOR UPDATE', [key])
        const cap = await original.acquire(150)
        const blocked = assert.rejects(getAuthControl().countRequestRateLimit(cap,
          { bucket: 'auth.login.ip', keyHash: key }))
        await lock.query('SELECT pg_sleep(0.3)')
        await lock.query('COMMIT')
        await blocked
        assert.equal((await offline.query('SELECT count FROM public.rate_limit_buckets WHERE key_hash=$1', [key])).rows[0].count, 1)
      } finally { await lock.query('ROLLBACK'); await lock.end() }
    })
    await t.test('revoked original boot refuses despite another live process boot', async () => {
      await offline.query('UPDATE security.worker_boot_receipts SET revoked_at=clock_timestamp() WHERE id=$1', [original.bootId])
      await assert.rejects(count(keyHash()))
      await assert.rejects(original.counter.readWindows!())
      assert.equal((await count(keyHash(), second)).count, 1)
    })
  } finally {
    await offline.query('DELETE FROM public.rate_limit_buckets WHERE key_hash=ANY($1::text[])', [hashes])
    await offline.query('DELETE FROM security.worker_boot_receipts WHERE id=ANY($1::uuid[])', [[original.bootId, second.bootId]])
    await Promise.all([offline.end(), disconnectControlPools(), disconnectPrismaClient()])
  }
})
