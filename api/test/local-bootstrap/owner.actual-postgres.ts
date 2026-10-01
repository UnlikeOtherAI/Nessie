import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { promisify } from 'node:util'

import cookie from '@fastify/cookie'
import { createAuthControlAdmitter, disconnectControlPools, getAuthControl } from '@nessie/db'
import { freshTeamAuthority } from '@nessie/runtime'
import Fastify, { type FastifyError, type FastifyReply, type FastifyRequest } from 'fastify'
import { Client } from 'pg'

import { createServerContext } from '../../src/lib/server-context.js'
import { registerGlobalAuthHook } from '../../src/lib/global-auth-hook.js'
import { registerAuthCoreRoutes } from '../../src/routes/auth-core.js'
import { registerAuthRefreshRoute } from '../../src/routes/auth-refresh.js'
import type { RouteDeps } from '../../src/routes/types.js'
import { createRateLimiter } from '../../src/services/rate-limit.js'
import { startApiProcessControl, type ApiProcessControl } from '../../src/services/api-process-control.js'
import { requireIsolatedAuthFixture } from '../isolation-auth-fixture.js'
import { hashPassword } from '../../src/auth/password.js'

const execute = promisify(execFile)

test('real no-IdP HTTP setup preserves original source and starts operational control after commit', async (t) => {
  const offline = new Client(requireIsolatedAuthFixture().migrationUrl)
  const sequenceUser = new Client(process.env.DATABASE_URL!)
  await Promise.all([offline.connect(), sequenceUser.connect()])
  const variables = ['NESSIE_MODE', 'NESSIE_CONFIG_PATH', 'NESSIE_AUTH_SECRET', 'DEEPSIGNAL_MCP_APP_KEY', 'UOA_DOMAIN',
    'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'NESSIE_AUTH_PROVIDERS',
    'NESSIE_SCOPE_SIGNING_KEY_ID']
  const saved = new Map(variables.map((key) => [key, process.env[key]]))
  for (const key of variables) if (key !== 'NESSIE_SCOPE_SIGNING_KEY_ID') delete process.env[key]
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_CONFIG_PATH = '/nonexistent/nessie-pristine-bootstrap-fixture.json'
  process.env.NESSIE_AUTH_SECRET = randomUUID()
  let processControl: ApiProcessControl | undefined
  let app: ReturnType<typeof Fastify> | undefined
  let context: ReturnType<typeof createServerContext> | undefined
  let originalBearer: string | undefined
  const sequenceMetadata = async () => (await offline.query(`SELECT c.relname,c.relowner,c.relacl::text,
    s.seqtypid,s.seqstart::text,s.seqincrement::text,s.seqmin::text,s.seqmax::text,s.seqcache::text,s.seqcycle,
    d.refobjid,d.refobjsubid,d.deptype FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    JOIN pg_sequence s ON s.seqrelid=c.oid LEFT JOIN pg_depend d ON d.classid='pg_class'::regclass AND d.objid=c.oid
     AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i') WHERE n.nspname='public' ORDER BY c.relname`)).rows
  try {
    const sequenceContract = await sequenceMetadata()
    await t.test('offline preparation installs the complete origin guards and exact untouched sequences', async () => {
      const result = await execute(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts'])
      assert.equal(result.stdout, 'Original empty local installation readiness prepared.\n')
      assert.equal(result.stderr, '')
      const coverage = await offline.query('SELECT security.local_bootstrap_origin_guards_complete() AS ok')
      assert.equal(coverage.rows[0].ok, true)
      const states = await offline.query('SELECT security.local_bootstrap_sequences_pristine() AS ok')
      assert.equal(states.rows[0].ok, true)
    })
    context = createServerContext()
    processControl = await startApiProcessControl(context)
    const control = processControl
    const bootstrap = control.localBootstrapControl
    assert.ok(bootstrap)
    const state = await bootstrap.resolveState()
    assert.ok(state)
    await t.test('setup retains only original BOOT and typed request counters; operational producers remain held', async () => {
      assert.equal(await bootstrap.readPhase(), 'setup')
      assert.equal(control.operationalReady, false)
      assert.throws(() => control.startMaintenance())
      await assert.rejects(control.activateOperationalServices())
      assert.equal((await offline.query('SELECT 1 FROM security.control_tick_claims')).rowCount, 0)
      assert.equal((await offline.query('SELECT 1 FROM public.queue_jobs')).rowCount, 0)
    })
    const rateLimiter = createRateLimiter(context.prisma, undefined, control.requestRateLimitCounter)
    let activations = 0
    const deps = { ...context, rateLimiter, localBootstrapControl: bootstrap,
      resolveBootstrapState: () => bootstrap.resolveState(), onLocalBootstrapCommitted: async () => {
        await control.activateOperationalServices()
        activations++
      },
    } as unknown as RouteDeps
    app = Fastify({ logger: false })
    app.setErrorHandler((error: FastifyError, _request: FastifyRequest, reply: FastifyReply) => {
      const frames = error.stack?.split('\n').filter((line) => line.trimStart().startsWith('at ')).slice(0, 6)
      t.diagnostic(JSON.stringify({ unexpectedError: error.name, code: error.code, frames }))
      return reply.code(500).send({ error: 'Unexpected setup continuation failure.' })
    })
    await app.register(cookie)
    registerGlobalAuthHook(app, deps)
    registerAuthCoreRoutes(app, deps, async () => { throw new Error('Legacy refresh issuance must remain unused.') })
    registerAuthRefreshRoute(app, deps)
    app.get('/original-source', async () => {
      const { scope } = await freshTeamAuthority()
      return { teamId: scope.teamId, sessionId: scope.authorityRef, generation: scope.authorityFence }
    })
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const me = await fetch(`${address}/api/auth/me`)
    assert.equal(me.status, 200)
    assert.equal((await me.json() as { data: { bootstrapMode: boolean } }).data.bootstrapMode, true)
    await t.test('the real setup doorway and bad-token refusal keep original setup counters confidential', async () => {
      const invalid = await fetch(`${address}/api/auth/bootstrap`, { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bootstrapToken: randomUUID(),
          email: 'invalid-first-owner@example.invalid', displayName: 'Invalid', password: 'fixture-only-password' }) })
      assert.equal(invalid.status, 401)
      assert.equal(await bootstrap.readPhase(), 'setup')
      assert.equal((await offline.query('SELECT 1 FROM public.users')).rowCount, 0)
      const origins = await offline.query('SELECT DISTINCT bucket FROM security.local_bootstrap_counter_origins')
      assert.ok(origins.rows.every((row) => ['api.public.ip', 'auth.me.ip', 'auth.bootstrap.ip'].includes(row.bucket)))
    })
    const shortConsume = async () => {
      const tokenHash = createHash('sha256').update(state.token).digest('hex'), expiresAt = Date.now() + 1700
      const cap = await createAuthControlAdmitter({ verify: async () => ({ kind: 'local_install',
        issuerId: 'nessie.local.bootstrap.v1', evidenceDigest: tokenHash, expiresAt }) }).admit(null)
      const passwordHash = await hashPassword('fixture-only-password')
      const result = getAuthControl().bootstrapLocalInstall(cap, { tokenHash, email: 'expiry@example.invalid',
        displayName: 'Expiry', passwordHash, userAgent: '' }).then(() => ({ ok: true, code: undefined }),
      (error: { code?: string }) => ({ ok: false, code: error.code }))
      return { expiresAt, result }
    }
    const waitForClock = async (expiry: number) => {
      for (let n = 0; n < 150; n++) {
        const clock = await offline.query('SELECT extract(epoch FROM clock_timestamp())*1000 AS now_ms')
        if (Number(clock.rows[0].now_ms) > expiry + 100) return
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      assert.fail('The original source must expire on the native database clock.')
    }
    await t.test('expiry behind an observed sequence lock publishes no identity and retains the original challenge', async () => {
      const locker = new Client(requireIsolatedAuthFixture().migrationUrl)
      await locker.connect()
      await locker.query('BEGIN')
      try {
        await locker.query('ALTER SEQUENCE public.realtime_events_id_seq CACHE 1')
        const consume = await shortConsume()
        let observed = false
        for (let n = 0; n < 75; n++) {
          const waiting = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
            WHERE NOT l.granted AND l.relation='public.realtime_events_id_seq'::regclass
            AND a.datname=current_database() AND a.query LIKE '%security.auth_bootstrap_local_install(%') AS blocked`)
          if (waiting.rows[0].blocked) { observed = true; break }
          await new Promise((resolve) => setTimeout(resolve, 20))
        }
        assert.equal(observed, true)
        await waitForClock(consume.expiresAt)
        await locker.query('COMMIT')
        assert.deepEqual(await consume.result, { ok: false, code: '42501' })
        assert.equal((await offline.query('SELECT 1 FROM public.users')).rowCount, 0)
        assert.equal(await bootstrap.readPhase(), 'setup')
      } finally { await locker.query('ROLLBACK').catch(() => {}); await locker.end() }
    })
    await t.test('expiry after actual birth and before COMMIT rolls back every first-owner effect', async () => {
      const query = Client.prototype.query
      let deadline = 0, pending = false, observed = false
      const held = t.mock.method(Client.prototype, 'query', function (this: Client, ...args: unknown[]) {
        const user = (this as Client & { connectionParameters?: { user?: string } }).connectionParameters?.user
        if (typeof args[0] === 'string' && args[0].includes('security.auth_bootstrap_local_install(')) pending = true
        if (args[0] === 'COMMIT' && user === `${process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_auth` && pending) {
          pending = false; observed = true
          return waitForClock(deadline).then(() => query.apply(this, args as Parameters<typeof query>))
        }
        return query.apply(this, args as Parameters<typeof query>)
      })
      try {
        const consume = await shortConsume()
        deadline = consume.expiresAt
        assert.deepEqual(await consume.result, { ok: false, code: '42501' })
      } finally { held.mock.restore() }
      assert.equal(observed, true)
      assert.equal((await offline.query('SELECT 1 FROM public.users')).rowCount, 0)
      assert.equal((await offline.query('SELECT 1 FROM security.local_bootstrap_birth_receipts')).rowCount, 0)
      assert.equal(await bootstrap.readPhase(), 'setup')
    })
    let holdCommit!: () => void, releaseCommit!: () => void
    const entered = new Promise<void>((resolve) => { holdCommit = resolve })
    const released = new Promise<void>((resolve) => { releaseCommit = resolve })
    const originalQuery = Client.prototype.query
    let held = false
    const mock = t.mock.method(Client.prototype, 'query', function (this: Client, ...args: unknown[]) {
      const user = (this as Client & { connectionParameters?: { user?: string } }).connectionParameters?.user
      const sql = args[0]
      if (typeof sql === 'string' && sql.includes('security.auth_bootstrap_local_install(')) held = true
      if (sql === 'COMMIT' && user === `${process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_auth` && held) {
        held = false
        holdCommit()
        return released.then(() => originalQuery.apply(this, args as Parameters<typeof originalQuery>))
      }
      return originalQuery.apply(this, args as Parameters<typeof originalQuery>)
    })
    const response = fetch(`${address}/api/auth/bootstrap`, { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bootstrapToken: state.token,
        email: 'first-owner@example.invalid', displayName: 'Original owner', password: 'fixture-only-password' }) })
    let sequence: Promise<unknown> | undefined
    try {
      await Promise.race([entered, response.then(() => { throw new Error('Setup did not reach its original commit.') })])
      sequence = sequenceUser.query("SELECT nextval('public.realtime_events_id_seq')")
      let observed = false
      for (let n = 0; n < 100; n++) {
        const waiting = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
          WHERE NOT l.granted AND l.relation='public.realtime_events_id_seq'::regclass
          AND a.datname=current_database() AND a.query LIKE 'SELECT nextval(%') AS blocked`)
        if (waiting.rows[0].blocked) { observed = true; break }
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      await t.test('the actual consume holds sequence allocation through its original COMMIT', () => {
        assert.equal(observed, true)
        assert.equal(control.operationalReady, false)
        assert.equal(activations, 0)
      })
    } finally { releaseCommit(); mock.mock.restore() }
    const created = await response
    await sequence
    await t.test('real HTTP creates one owner and canonical Team, genuine cookie and private PA home', async () => {
      assert.equal(created.status, 201)
      const result = await created.json() as { data: { token: string; me: { user: { roleIds: string[] };
        context: { organizationId: string; teamId: string }; session: { sessionId: string } } } }
      assert.deepEqual(result.data.me.user.roleIds, ['owner'])
      originalBearer = result.data.token
      assert.ok(created.headers.get('set-cookie')?.startsWith('nessie_refresh='))
      const counts = await offline.query(`SELECT (SELECT count(*) FROM public.users)::int AS users,
        (SELECT count(*) FROM public.organizations)::int AS orgs,(SELECT count(*) FROM public.teams)::int AS teams,
        (SELECT count(*) FROM security.local_bootstrap_birth_receipts)::int AS births,
        (SELECT count(*) FROM security.audit_v2_anchors)::int AS anchors`)
      assert.deepEqual(counts.rows[0], { users: 1, orgs: 1, teams: 1, births: 3, anchors: 1 })
      assert.deepEqual(await sequenceMetadata(), sequenceContract)
      assert.equal(await bootstrap.readPhase(), 'installed')
      assert.equal(await bootstrap.resolveState(), null)
      assert.equal(control.operationalReady, true)
      assert.equal(activations, 1)
      const authenticatedMe = await fetch(`${address}/api/auth/me`, {
        headers: { authorization: `Bearer ${result.data.token}` },
      })
      assert.equal(authenticatedMe.status, 200)
      const selected = await authenticatedMe.json() as { data: { context: { teamId: string } } }
      assert.equal(selected.data.context.teamId, result.data.me.context.teamId)
      const source = await fetch(`${address}/original-source`, {
        headers: { authorization: `Bearer ${result.data.token}` },
      })
      assert.equal(source.status, 200)
      assert.deepEqual(await source.json(), { teamId: result.data.me.context.teamId,
        sessionId: result.data.me.session.sessionId, generation: '0' })
      const rooms = await offline.query("SELECT organization_id,team_id FROM public.channels WHERE system_channel_type='personal_assistant'")
      assert.equal(rooms.rowCount, 1)
      assert.equal(rooms.rows[0].organization_id, result.data.me.context.organizationId)
      assert.equal(rooms.rows[0].team_id, result.data.me.context.teamId)
      const refreshed = await fetch(`${address}/api/auth/refresh`, { method: 'POST',
        headers: { cookie: created.headers.get('set-cookie')!.split(';')[0]!, 'content-type': 'application/json' }, body: '{}' })
      assert.equal(refreshed.status, 200)
    })
    await t.test('every restricted login still refuses private setup selectors and the literal sequence lock', async () => {
      for (const [variable, role] of [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
        ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const) {
        const client = new Client(process.env[variable]!)
        await client.connect()
        try {
          for (const sql of ['SELECT * FROM security.local_bootstrap_birth_receipts',
            'SELECT * FROM security.local_bootstrap_counter_origins', 'SELECT * FROM security.local_bootstrap_boot_origins',
            'SELECT security.lock_original_local_bootstrap_sequences()', 'SELECT security.local_bootstrap_sequences_pristine()',
            'SELECT security.local_bootstrap_operational_ready()', 'SELECT security.local_bootstrap_sequence_definitions_current()',
            'SELECT security.install_local_bootstrap_origin_guards()']) await assert.rejects(client.query(sql), { code: '42501' })
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS ok', [role])).rows[0].ok, true)
        } finally { await client.end() }
      }
    })
    await t.test('completed birth lineage survives the old session and issuing BOOT retiring', async () => {
      await offline.query(`UPDATE public.auth_sessions SET revoked_at=clock_timestamp()
        WHERE id=(SELECT created_session_id FROM security.local_installation_readiness)`)
      for (const path of ['/api/auth/me', '/original-source']) {
        const refused = await fetch(`${address}${path}`, { headers: { authorization: `Bearer ${originalBearer}` } })
        assert.equal(refused.status, 401)
      }
      assert.equal(await bootstrap.isOperationalReady(), true)
      await control.close()
      await assert.rejects(bootstrap.isOperationalReady())
      processControl = await startApiProcessControl(context!)
      assert.equal(processControl.operationalReady, true)
      assert.equal(await processControl.localBootstrapControl!.readPhase(), 'installed')
      assert.equal(await processControl.localBootstrapControl!.resolveState(), null)
      assert.equal((await offline.query('SELECT 1 FROM security.local_bootstrap_birth_receipts')).rowCount, 3)
      assert.equal((await offline.query('SELECT 1 FROM security.audit_v2_anchors')).rowCount, 1)
    })
    await t.test('retiring the old signing key preserves installation evidence for a new genuine process', async () => {
      await processControl!.close()
      const oldKey = process.env.NESSIE_SCOPE_SIGNING_KEY_ID!
      const bytes = (await readFile(process.env.NESSIE_SCOPE_SIGNING_KEY_FILE!, 'utf8')).trim()
      assert.match(bytes, /^[0-9a-f]{64}$/)
      const replacement = `${oldKey}-after-setup`
      await offline.query('SELECT security.install_scope_deployment($1,$2,$3,$4,$5)',
        [process.env.NESSIE_SCOPE_AUDIENCE, replacement, Buffer.from(bytes, 'hex'),
          new Date(Date.now() - 60_000), new Date(Date.now() + 86400_000)])
      await offline.query('UPDATE security.scope_signing_keys SET revoked_at=clock_timestamp() WHERE key_id=$1', [oldKey])
      process.env.NESSIE_SCOPE_SIGNING_KEY_ID = replacement
      const restarted = await execute(process.execPath, ['--import', 'tsx', 'test/local-bootstrap/restart-process.ts'])
      assert.deepEqual(JSON.parse(restarted.stdout), { ready: true, phase: 'installed', setupAvailable: false })
      assert.equal(restarted.stderr, '')
      assert.equal((await offline.query('SELECT 1 FROM security.local_bootstrap_birth_receipts')).rowCount, 3)
    })
  } finally {
    await app?.close()
    await processControl?.close()
    await Promise.all([offline.end(), sequenceUser.end(), disconnectControlPools()])
    await context?.disconnectPrismaClient()
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
