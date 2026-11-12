import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

import type { RateLimitDecision, RateLimitRule } from '../src/services/rate-limit.js'
import { canonicalizeIpIdentity } from '../src/services/rate-limit-identity.js'

/**
 * Unit coverage for the Postgres-backed auth brute-force limiter (issue #211)
 * using an in-memory fake of the `$queryRaw` upsert-increment store and the
 * `$executeRaw` cleanup sweep. Route-level
 * behaviour (429 + Retry-After, proxy trust, /health exemption) is covered in
 * auth-rate-limit-routes.test.ts.
 */

// --- @nessie/db stub: count lockout audit writes instead of touching a DB ---
const auditWrites: Array<Record<string, unknown>> = []
;(globalThis as Record<string, unknown>).__rateLimitAuditWrites = auditWrites
// Use the real package export surface by file URL so transitive consumers do
// not require another hand-maintained list of named exports. Prisma connects
// lazily; the explicit overrides below isolate database and queue effects.
// Rate-limit SQL and scope predicates remain the canonical implementations.
const dbStub = [
  `export * from ${JSON.stringify(new URL('../../packages/db/src/index.ts', import.meta.url).href)}`,
  'export const writeAuditEntry = async (_prisma, entry) => {',
  '  globalThis.__rateLimitAuditWrites.push(entry)',
  '}',
  'export const enqueueQueueJob = async () => {}',
  'export const enqueueRunExecution = async () => { throw new Error("Unexpected run dispatch in route gate test") }',
  'export const writeAuditEntryInTransaction = async () => {}',
  'export const claimTaskEmbeddingInTransaction = async () => {}',
  // Reached only because services/audit.ts pulls in @nessie/mcp-manage, whose
  // tool-registry projection imports @nessie/team-admin, whose access checks
  // import these. None of them run here; the stub only has to satisfy the
  // named exports so the module graph links.
  'export const disconnectPrismaClient = async () => {}',
  'export const getPrismaClient = () => {',
  '  throw new Error("@nessie/db is stubbed in auth-rate-limit.test.ts")',
  '}',
  'export const buildVisibleAgentWhere = () => {',
  '  throw new Error("agent visibility is not used by auth-rate-limit.test.ts")',
  '}',
  'export const agentInSelectedTeamWhere = () => ({})',
  'export const agentWorkingInTeamWhere = () => ({})',
  'export const buildAgentVisibilityWhere = () => {',
  '  throw new Error("agent visibility is not used by auth-rate-limit.test.ts")',
  '}',
  'export const buildOwnedAgentWhere = () => {',
  '  throw new Error("agent visibility is not used by auth-rate-limit.test.ts")',
  '}',
  'export const listVisibleAgentIdsForUser = async () => {',
  '  throw new Error("agent visibility is not used by auth-rate-limit.test.ts")',
  '}',
  'export const visibleKnowledgeSpaceWhere = () => {',
  '  throw new Error("knowledge-space visibility is not used by auth-rate-limit.test.ts")',
  '}',
  'export const withSweepLock = async (_db, _name, fn) => ({ ran: true, result: await fn() })',
].join('\n')
const dbStubUrl = `data:text/javascript,${encodeURIComponent(dbStub)}`
const dbLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@nessie/db') {
    return { shortCircuit: true, url: ${JSON.stringify(dbStubUrl)} }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(dbLoader)}`, import.meta.url)

type BucketRow = { bucket: string; windowStartMs: number; count: number }

/**
 * Stands in for Postgres, which means it also stands in for Postgres's CLOCK.
 * The statements in `packages/db/src/rate-limit-window.ts` floor the window
 * from `NOW()` rather than from the calling process, precisely so replicas with
 * disagreeing clocks share one row; the fake honours that by reading its own
 * `Date.now()` — which is what `t.mock.timers` drives — and by using the
 * caller's override only when one was bound. Every test that counts hits into
 * a window therefore enables the Date mock: read from the wall clock, the hits
 * of one test can straddle a window boundary and the last of them opens a
 * fresh counter (`global-rate-limit-hook.test.ts` flaked that way in CI on
 * 2026-09-29). `STORE_NOW_MS` is where a test that never moves the clock
 * pins it.
 */
class FakeRateLimitStore {
  readonly rows = new Map<string, BucketRow>()
  failNext = false

  readonly prisma = {
    $queryRaw: async (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ): Promise<Array<{ count: number; window_start_ms: number; now_ms: number }>> => {
      if (this.failNext) {
        this.failNext = false
        throw new Error('simulated store outage')
      }
      const query = strings.join('?')
      assert.ok(
        query.includes('INSERT INTO "rate_limit_buckets"'),
        `unexpected $queryRaw query: ${query}`,
      )
      // Positional args: clock override (null → this store's clock), windowMs,
      // id, bucket, keyHash.
      const nowMs = (values[0] as number | null) ?? Date.now()
      const windowMs = Number(values[1])
      const bucket = String(values[3])
      const keyHash = String(values[4])
      const windowStartMs = Math.floor(nowMs / windowMs) * windowMs
      const key = `${bucket}|${keyHash}|${windowStartMs}`
      const row = this.rows.get(key) ?? { bucket, windowStartMs, count: 0 }
      row.count += 1
      this.rows.set(key, row)
      return [{ count: row.count, now_ms: nowMs, window_start_ms: windowStartMs }]
    },
    $executeRaw: async (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ): Promise<number> => {
      const query = strings.join('?')
      assert.ok(
        query.includes('DELETE FROM "rate_limit_buckets"'),
        `unexpected $executeRaw query: ${query}`,
      )
      // Both deletes scope by bucket; only the prune adds a clock override and
      // an age, so `clearRateLimitWindows` (bucket alone) drops every row.
      const bucketFilter = String(values[0])
      const thresholdMs = values.length > 1
        ? ((values[1] as number | null) ?? Date.now()) - Number(values[2])
        : Number.POSITIVE_INFINITY
      let deleted = 0
      for (const [key, row] of this.rows) {
        if (row.bucket !== bucketFilter) continue
        if (row.windowStartMs < thresholdMs) {
          this.rows.delete(key)
          deleted += 1
        }
      }
      return deleted
    },
  }
}

const noopLogger = { error: () => {} }

const createLimiter = async (store: FakeRateLimitStore) => {
  const { RateLimiter } = await import('../src/services/rate-limit.js')
  return new RateLimiter(store.prisma as never, noopLogger)
}

/** 1 ms before a 60 s window rolls — the worst instant a fixed window has. */
const STORE_NOW_MS = Date.UTC(2026, 8, 29, 8, 35) - 1
const RULE: RateLimitRule = { max: 3, windowMs: 60_000 }

test('fixed-window counter trips at max + 1 with a bounded retry-after', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: STORE_NOW_MS })
  const store = new FakeRateLimitStore()
  const limiter = await createLimiter(store)

  const decisions: RateLimitDecision[] = []
  for (let i = 0; i < 4; i += 1) {
    decisions.push(await limiter.check('test.bucket', RULE, 'ip:203.0.113.7'))
  }

  assert.deepEqual(
    decisions.map((decision) => decision.limited),
    [false, false, false, true],
  )
  const tripped = decisions[3]!
  assert.equal(tripped.bucket, 'test.bucket')
  assert.equal(tripped.count, 4)
  assert.equal(tripped.limit, 3)
  // 1 ms before the window rolls: the one second left in it, rounded up.
  assert.equal(tripped.retryAfterSeconds, 1)

  const snapshot = limiter.snapshot()
  assert.equal(snapshot.checks, 4)
  assert.equal(snapshot.limited, 1)
  assert.equal(snapshot.storeErrors, 0)
  assert.equal(snapshot.limitedByBucket['test.bucket'], 1)
})

test('buckets and identities are independent counters', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: STORE_NOW_MS })
  const store = new FakeRateLimitStore()
  const limiter = await createLimiter(store)

  for (let i = 0; i < 3; i += 1) {
    await limiter.check('test.bucket', RULE, 'ip:203.0.113.7')
  }
  // Same identity, different bucket: fresh counter.
  assert.equal(
    (await limiter.check('other.bucket', RULE, 'ip:203.0.113.7')).limited,
    false,
  )
  // Same bucket, different identity: fresh counter.
  assert.equal(
    (await limiter.check('test.bucket', RULE, 'ip:203.0.113.8')).limited,
    false,
  )
  // The original counter still trips on its next hit.
  assert.equal(
    (await limiter.check('test.bucket', RULE, 'ip:203.0.113.7')).limited,
    true,
  )
})

test('guard counts IP and account independently and rejects when either trips', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: STORE_NOW_MS })
  const store = new FakeRateLimitStore()
  const limiter = await createLimiter(store)
  const rules = {
    ip: { bucket: 'test.guard.ip', rule: { max: 2, windowMs: 60_000 } },
    account: { bucket: 'test.guard.account', rule: { max: 5, windowMs: 60_000 } },
  }

  // Trip the per-IP counter (max 2) while the account counter stays under.
  assert.equal(
    (await limiter.guard({ rules, ip: '198.51.100.1', accountIdentity: 'user-1' })).allowed,
    true,
  )
  assert.equal(
    (await limiter.guard({ rules, ip: '198.51.100.1', accountIdentity: 'user-1' })).allowed,
    true,
  )
  const limited = await limiter.guard({
    rules,
    ip: '198.51.100.1',
    accountIdentity: 'user-1',
  })
  assert.equal(limited.allowed, false)
  if (limited.allowed) return
  assert.equal(limited.retryAfterSeconds, 1)

  // A different IP with the SAME account is unaffected (account max is 5,
  // and only three hits have landed on it so far).
  assert.equal(
    (await limiter.guard({ rules, ip: '198.51.100.2', accountIdentity: 'user-1' })).allowed,
    true,
  )
})

test('cleanup is scoped to its own bucket: short-window sweeps keep longer-window rows', async (t) => {
  // Start 14 minutes into a 15-minute window so the long bucket's live row
  // has a window_start older than the short bucket's 60s sweep threshold.
  t.mock.timers.enable({ apis: ['Date'], now: 900_000 + 840_000 })
  const store = new FakeRateLimitStore()
  const { RateLimiter } = await import('../src/services/rate-limit.js')
  // cleanupProbability 1.0: every hit sweeps, so the regression is deterministic.
  const limiter = new RateLimiter(store.prisma as never, noopLogger, 1.0)

  const SHORT: RateLimitRule = { max: 10, windowMs: 60_000 }
  const LONG: RateLimitRule = { max: 10, windowMs: 15 * 60_000 }
  const identity = 'ip:203.0.113.9'

  // One live hit on the long (15-min) bucket.
  assert.equal((await limiter.check('test.long', LONG, identity)).count, 1)

  // Thirty seconds later the long window is still live, but the short bucket's
  // sweep threshold (now - 60s) is past the long row's window_start. The
  // unscoped DELETE used to wipe the long row here, resetting its counter.
  t.mock.timers.tick(30_000)
  await limiter.check('test.short', SHORT, identity)

  // The long bucket's live row survives and its count continues on the same row.
  const continued = await limiter.check('test.long', LONG, identity)
  assert.equal(continued.count, 2)
  assert.equal(continued.limited, false)
})

test('the store fails open: a store error allows the request and logs loudly', async () => {
  const store = new FakeRateLimitStore()
  const { RateLimiter } = await import('../src/services/rate-limit.js')
  const errors: unknown[] = []
  const limiter = new RateLimiter(store.prisma as never, {
    error: (msg) => errors.push(msg),
  })

  store.failNext = true
  const decision = await limiter.check('test.bucket', RULE, 'ip:203.0.113.7')
  assert.equal(decision.limited, false)
  assert.equal(limiter.snapshot().storeErrors, 1)
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /FAIL-OPEN/)

  store.failNext = true
  const result = await limiter.guard({
    rules: { ip: { bucket: 'test.bucket', rule: RULE } },
    ip: '203.0.113.7',
  })
  assert.equal(result.allowed, true)
})

test('lockout audit event fires once per bucket per window — on the transition only', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_700_000_000_000 })
  const store = new FakeRateLimitStore()
  const limiter = await createLimiter(store)
  auditWrites.length = 0
  const rules = { ip: { bucket: 'test.audit.ip', rule: { max: 2, windowMs: 60_000 } } }

  // max = 2: hits 1-2 allowed, hit 3 trips (count === max + 1 → transition,
  // one audit write). Three MORE hits past the cap must emit nothing.
  const outcomes: boolean[] = []
  for (let i = 0; i < 6; i += 1) {
    outcomes.push(
      (await limiter.guard({ rules, ip: '203.0.113.50' })).allowed,
    )
  }
  assert.deepEqual(outcomes, [true, true, false, false, false, false])
  assert.equal(auditWrites.length, 1)

  // A new window starts a fresh counter; tripping it emits exactly one more.
  t.mock.timers.tick(60_000)
  for (let i = 0; i < 3; i += 1) {
    await limiter.guard({ rules, ip: '203.0.113.50' })
  }
  assert.equal(auditWrites.length, 2)
})

test('IPv6 identities share a /64 bucket; IPv4 stays per-address', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: STORE_NOW_MS })
  const store = new FakeRateLimitStore()
  const limiter = await createLimiter(store)
  auditWrites.length = 0

  // Three distinct addresses inside one /64 share a single counter: the
  // third hit trips even though each address is unique.
  const v6Rules = { ip: { bucket: 'test.v6.ip', rule: { max: 2, windowMs: 60_000 } } }
  assert.equal((await limiter.guard({ rules: v6Rules, ip: '2001:db8:abcd:1::1' })).allowed, true)
  assert.equal((await limiter.guard({ rules: v6Rules, ip: '2001:db8:abcd:1::2' })).allowed, true)
  assert.equal(
    (await limiter.guard({ rules: v6Rules, ip: '2001:db8:abcd:1:ffff:eeee:dddd:cccc' })).allowed,
    false,
  )

  // A different /64 gets its own bucket.
  assert.equal((await limiter.guard({ rules: v6Rules, ip: '2001:db8:abcd:2::1' })).allowed, true)

  // IPv4 is unchanged: neighbouring addresses in the same /24 do NOT share
  // a bucket — only the exact repeating address trips.
  const v4Rules = { ip: { bucket: 'test.v4.ip', rule: { max: 1, windowMs: 60_000 } } }
  assert.equal((await limiter.guard({ rules: v4Rules, ip: '203.0.113.1' })).allowed, true)
  assert.equal((await limiter.guard({ rules: v4Rules, ip: '203.0.113.2' })).allowed, true)
  assert.equal((await limiter.guard({ rules: v4Rules, ip: '203.0.113.1' })).allowed, false)
})

test('mapped IPv4 spellings retain native per-address identities', () => {
  for (const address of ['::ffff:192.0.2.10', '::ffff:c000:20a', '0:0:0:0:0:FFFF:C000:020A']) {
    assert.equal(canonicalizeIpIdentity(address), canonicalizeIpIdentity('192.0.2.10'))
  }
  assert.equal(canonicalizeIpIdentity('::ffff:c633:6414'), '198.51.100.20')
  assert.notEqual(canonicalizeIpIdentity('::ffff:192.0.2.10'), canonicalizeIpIdentity('::ffff:198.51.100.20'))
  assert.equal(canonicalizeIpIdentity('2001:db8:1234:5678::192.0.2.10'), '2001:0db8:1234:5678::/64')
  assert.equal(canonicalizeIpIdentity('::192.0.2.10'), '0000:0000:0000:0000::/64')
})

test('mapped clients cannot exhaust each other but share their own native IPv4 bucket', async () => {
  const limiter = await createLimiter(new FakeRateLimitStore())
  const rules = { ip: { bucket: 'test.mapped.ip', rule: { max: 1, windowMs: 60_000 } } }
  for (const ip of ['::ffff:192.0.2.10', '::ffff:c633:6414']) {
    assert.equal((await limiter.guard({ rules, ip })).allowed, true)
  }
  for (const ip of ['192.0.2.10', '::ffff:c000:20a', '198.51.100.20', '::ffff:198.51.100.20']) {
    assert.equal((await limiter.guard({ rules, ip })).allowed, false)
  }
})
