import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'

import { disconnectControlPools, getAuthControl } from '@nessie/db'
import { createLocalBootstrapControl, createWorkerDispatchRuntime, type WorkerDispatchRuntime } from '@nessie/runtime'

import { requireIsolatedAuthFixture } from './isolation-auth-fixture.js'
import { createOriginalApiBootFixture } from './original-api-boot-fixture.js'

const execute = promisify(execFile)
const hash = (value: string) => createHash('sha256').update(value).digest('hex')

test('fresh no-IdP bootstrap retains its actual original deployment boot', async (t) => {
  const offline = new Client(requireIsolatedAuthFixture().migrationUrl)
  const locker = new Client(requireIsolatedAuthFixture().migrationUrl)
  await Promise.all([offline.connect(), locker.connect()])
  const keys = ['NESSIE_MODE', 'UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID',
    'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'NESSIE_AUTH_PROVIDERS', 'NESSIE_CONFIG_PATH'] as const
  const saved = new Map(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  process.env.NESSIE_MODE = 'local'
  // No global/person configuration is loaded into this isolated proof.
  process.env.NESSIE_CONFIG_PATH = '/nonexistent/nessie-local-bootstrap-isolation.json'
  const runtimes: WorkerDispatchRuntime[] = []
  const runtime = async () => {
    const created = await createWorkerDispatchRuntime({ workerInstanceId: randomUUID(),
      authorizeClaim: async () => { throw new Error('Bootstrap cannot adopt a Team job.') } })
    runtimes.push(created)
    return created
  }
  const waitUntil = async (expiry: number) => {
    for (let n = 0; n < 200; n++) {
      const clock = await offline.query('SELECT extract(epoch FROM clock_timestamp())*1000 AS now_ms')
      if (Number(clock.rows[0].now_ms) > expiry + 100) return
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    assert.fail('The original admission must expire on the actual database clock.')
  }
  try {
    const first = await runtime(), second = await runtime()
    const controls = createLocalBootstrapControl(first), peer = createLocalBootstrapControl(second)
    await t.test('neither no-IdP mode nor a worker boot substitutes for offline empty-install evidence', async () => {
      await offline.query('SELECT security.install_authentication_mode(false)')
      await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
        [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
      assert.equal(await controls.resolveState(), null)
      await assert.rejects(offline.query('SELECT security.install_fixed_local_seed_descriptors()'), { code: '42501' })
      await offline.query('SELECT security.install_authentication_mode(true)')
      assert.equal(await controls.resolveState(), null)
      assert.equal((await offline.query('SELECT count(*)::int AS n FROM security.local_bootstrap_challenges')).rows[0].n, 0)
    })
    await t.test('the offline preparation CLI rejects hosted configuration and every serving URL', async () => {
      await assert.rejects(execute(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts'], {
        env: { ...process.env, NESSIE_MODE: 'hosted' },
      }), (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 1))
      for (const variable of ['DATABASE_URL', 'AUTH_CONTROL_DATABASE_URL', 'POLICY_CONTROL_DATABASE_URL',
        'DISPATCH_CONTROL_DATABASE_URL', 'DESCRIPTOR_CONTROL_DATABASE_URL']) {
        await assert.rejects(execute(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts'], {
          env: { ...process.env, MIGRATION_DATABASE_URL: process.env[variable] },
        }), (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 1))
      }
    })
    await t.test('only complete source-proved bundled descriptors can precede empty installation', async () => {
      await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
        [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
      // Deliberate offline fixture tampering never enters a serving read.
      for (const sql of [
        "UPDATE public.mcp_catalog_entries SET default_transport_config='{}' WHERE name='deep-water'",
        "UPDATE public.mcp_catalog_entries SET control_provenance_digest=repeat('a',64),isolation_state='active'"
          + " WHERE name='deep-water'",
        "UPDATE public._prisma_migrations SET checksum=repeat('a',64)"
          + " WHERE migration_name='20260708161000_first_party_mcp_catalog_entries'",
      ]) {
        await offline.query('BEGIN')
        try {
          await offline.query(sql)
          await assert.rejects(offline.query('SELECT security.install_fixed_local_seed_descriptors()'), { code: '42501' })
        } finally { await offline.query('ROLLBACK') }
      }
      await offline.query('SELECT security.install_fixed_local_seed_descriptors()')
      await offline.query('SELECT security.install_fixed_local_seed_descriptors()')
      const rows = (await offline.query('SELECT data_kind,control_provenance_digest FROM public.mcp_catalog_entries')).rows
      assert.equal(rows.length, 3)
      assert.ok(rows.every((row) => row.data_kind === 'PLATFORM_DESCRIPTOR'
        && /^[0-9a-f]{64}$/.test(row.control_provenance_digest)))
      for (const provenance of [null, 'a'.repeat(64)]) {
        await offline.query('BEGIN')
        try {
          await offline.query(`INSERT INTO public.mcp_catalog_entries(id,name,label,description,protocol,auth_method,
            created_by,updated_at,status,visibility,data_kind,isolation_state,control_provenance_digest)
            VALUES($1,$2,'Unproved flag','Fixture','http','none','00000000-0000-0000-0000-000000000000',
            clock_timestamp(),'published','public','PLATFORM_DESCRIPTOR','active',$3)`,
          [randomUUID(), `unproved-${randomUUID()}`, provenance])
          await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
            [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
        } finally { await offline.query('ROLLBACK') }
      }
      for (const statement of [
        `INSERT INTO public.bootstrap_tokens(id,token,expires_at) VALUES('historical','fixture',clock_timestamp())`,
        `INSERT INTO public.mcp_oauth_states(token,payload,expires_at) VALUES('historical','{}',clock_timestamp())`,
      ]) {
        await offline.query('BEGIN')
        try {
          await offline.query(statement)
          await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
            [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
        } finally { await offline.query('ROLLBACK') }
      }
    })
    await t.test('fixed deployment seeds do not exempt changed metadata or prior registration history', async () => {
      for (const sql of [
        "UPDATE public.integrated_products SET health_detail='changed fixture metadata' WHERE slug='nessie'",
        "UPDATE public.integrated_products SET mcp_catalog_entry_id=NULL WHERE slug='deepsignal'",
        'UPDATE public.push_registration_generations SET value=1 WHERE id=1',
        "INSERT INTO public.push_registration_generations(id,value) VALUES(2,0)",
        "UPDATE public._prisma_migrations SET checksum=repeat('a',64)"
          + " WHERE migration_name='20260708133000_integrated_products'",
      ]) {
        await offline.query('BEGIN')
        try {
          await offline.query(sql)
          await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
            [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
        } finally { await offline.query('ROLLBACK') }
      }
    })
    await t.test('private history and an unproved control digest cannot become first-install evidence', async () => {
      for (const sql of [
        `INSERT INTO security.control_use_receipts(nonce,operation,frame_digest,backend_pid,full_xid,expires_at)
          VALUES(gen_random_uuid(),'auth_begin_purpose_capability',repeat('a',64),pg_backend_pid(),
          pg_current_xact_id()::text,clock_timestamp()+interval '30 seconds')`,
        `INSERT INTO security.migration_receipts(object_kind,object_id,evidence) VALUES('historical','fixture','{}')`,
        `UPDATE security.local_bootstrap_producer_receipts SET original_control=
          jsonb_set(original_control,'{kind}','"interactive_session"')`,
      ]) {
        await offline.query('BEGIN')
        try {
          await offline.query(sql)
          await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
            [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
        } finally { await offline.query('ROLLBACK') }
      }
    })
    await t.test('the offline initializer seals the exact empty registered catalogue without returning identity data', async () => {
      const prepared = await execute(process.execPath, ['--import', 'tsx', 'src/db/prepare-local-bootstrap-cli.ts'])
      assert.equal(prepared.stdout, 'Original empty local installation readiness prepared.\n')
      assert.equal(prepared.stderr, '')
      const row = (await offline.query('SELECT * FROM security.local_installation_readiness')).rows[0]
      assert.match(row.source_manifest_digest, /^[0-9a-f]{64}$/)
      assert.match(row.empty_catalogue_digest, /^[0-9a-f]{64}$/)
      assert.equal(row.deployment_audience, process.env.NESSIE_SCOPE_AUDIENCE)
      assert.equal(row.invalidated_at, null)
      await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
        [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
    })
    await t.test('each original runtime retains its own opaque challenge and only its hash is stored', async () => {
      const [own, other] = await Promise.all([controls.resolveState(), peer.resolveState()])
      assert.ok(own && other)
      assert.notEqual(own.token, other.token)
      assert.equal((await controls.resolveState())?.token, own.token)
      const rows = await offline.query('SELECT * FROM security.local_bootstrap_challenges ORDER BY id')
      assert.equal(rows.rows.length, 2)
      assert.notEqual(rows.rows[0].issuing_boot_id, rows.rows[1].issuing_boot_id)
      assert.ok(rows.rows.some((row) => row.token_digest === hash(own.token)))
      assert.ok(rows.rows.every((row) => JSON.stringify(row).includes(own.token) === false))
      assert.ok(own.expiresAt.getTime() > Date.now() && own.expiresAt.getTime() <= Date.now() + 900_000)
      own.expiresAt.setTime(0)
      assert.equal((await controls.resolveState())?.token, own.token, 'A copied Date cannot mutate private source lifetime.')
    })
    await t.test('copied runtime interfaces and changed deployment configuration cannot mint', async () => {
      assert.throws(() => createLocalBootstrapControl({ ...first }))
      assert.throws(() => createLocalBootstrapControl(Object.create(first)))
      process.env.NESSIE_MODE = 'hosted'
      assert.equal(await controls.resolveState(), null)
      process.env.NESSIE_MODE = 'local'
      process.env.UOA_DOMAIN = 'configured-uoa.invalid'
      assert.equal(await controls.resolveState(), null)
      delete process.env.UOA_DOMAIN
      assert.equal((await offline.query('SELECT count(*)::int AS n FROM security.local_bootstrap_challenges')).rows[0].n, 2)
    })
    await t.test('missing signature or a changed source manifest cannot reuse a prior readiness receipt', async () => {
      const receipt = (await offline.query('SELECT receipt_signature FROM security.local_installation_readiness')).rows[0]
      await offline.query("UPDATE security.local_installation_readiness SET receipt_signature=repeat('a',64)")
      try { assert.equal(await controls.resolveState(), null) } finally {
        await offline.query('UPDATE security.local_installation_readiness SET receipt_signature=$1', [receipt.receipt_signature])
      }
      const source = (await offline.query("SELECT definition_digest FROM security.protected_catalogue WHERE schema_name='security'"
        + " AND object_kind='function' AND object_name='local_installation_manifest_digest'")).rows[0]
      await offline.query("UPDATE security.protected_catalogue SET definition_digest=repeat('a',64) WHERE schema_name='security'"
        + " AND object_kind='function' AND object_name='local_installation_manifest_digest'")
      try { assert.equal(await controls.resolveState(), null) } finally {
        await offline.query("UPDATE security.protected_catalogue SET definition_digest=$1 WHERE schema_name='security'"
          + " AND object_kind='function' AND object_name='local_installation_manifest_digest'", [source.definition_digest])
      }
      assert.ok(await controls.resolveState())
    })
    await t.test('expiry across a real readiness lock wait rolls back the challenge', async () => {
      const boot = await createOriginalApiBootFixture(), tokenHash = hash(randomUUID())
      const expiry = Date.now() + 1700
      await locker.query('BEGIN')
      try {
        await locker.query('SELECT singleton FROM security.local_installation_readiness FOR UPDATE')
        const result = getAuthControl().beginPurposeCapability(await boot.acquire(1600), {
          purpose: 'prepare_local_bootstrap', tokenHash,
        }).then(() => ({ ok: true, code: '' }), (error: { code?: string }) => ({ ok: false, code: error.code }))
        let blocked = false
        for (let n = 0; n < 100; n++) {
          const row = await offline.query(`SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
            WHERE NOT l.granted AND a.datname=current_database()
            AND a.query LIKE '%security.auth_begin_purpose_capability(%') AS waiting`)
          if (row.rows[0].waiting) { blocked = true; break }
          await new Promise((resolve) => setTimeout(resolve, 15))
        }
        assert.equal(blocked, true)
        await waitUntil(expiry)
        await locker.query('COMMIT')
        assert.deepEqual(await result, { ok: false, code: '42501' })
        assert.equal((await offline.query('SELECT 1 FROM security.local_bootstrap_challenges WHERE token_digest=$1',
          [tokenHash])).rowCount, 0)
      } finally { await locker.query('ROLLBACK').catch(() => {}) }
    })
    await t.test('expiry after SQL return and before actual COMMIT cannot persist a challenge', async () => {
      const boot = await createOriginalApiBootFixture(), tokenHash = hash(randomUUID())
      const expiry = Date.now() + 1800, query = Client.prototype.query
      let held = false
      const mock = t.mock.method(Client.prototype, 'query', function (this: Client, ...args: unknown[]) {
        const user = (this as Client & { connectionParameters?: { user?: string } }).connectionParameters?.user
        if (args[0] === 'COMMIT' && user === `${process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX}_auth` && !held) {
          held = true
          return waitUntil(expiry).then(() => query.apply(this, args as Parameters<typeof query>))
        }
        return query.apply(this, args as Parameters<typeof query>)
      })
      try { await assert.rejects(getAuthControl().beginPurposeCapability(await boot.acquire(1700), {
        purpose: 'prepare_local_bootstrap', tokenHash,
      }), { code: '42501' }) } finally { mock.mock.restore() }
      assert.equal(held, true)
      assert.equal((await offline.query('SELECT 1 FROM security.local_bootstrap_challenges WHERE token_digest=$1',
        [tokenHash])).rowCount, 0)
    })
    await t.test('a sibling BOOT cannot adopt the captured original token hash or retired source', async () => {
      const own = await createOriginalApiBootFixture(), other = await createOriginalApiBootFixture()
      const tokenHash = hash(randomUUID())
      const prepared = await getAuthControl().beginPurposeCapability(await own.acquire(), {
        purpose: 'prepare_local_bootstrap', tokenHash,
      })
      assert.equal((prepared as { available: boolean }).available, true)
      await assert.rejects(getAuthControl().beginPurposeCapability(await other.acquire(), {
        purpose: 'prepare_local_bootstrap', tokenHash,
      }), { code: '42501' })
      await offline.query('UPDATE security.worker_boot_receipts SET revoked_at=clock_timestamp() WHERE id=$1', [own.bootId])
      await assert.rejects(getAuthControl().beginPurposeCapability(await own.acquire(), {
        purpose: 'prepare_local_bootstrap', tokenHash,
      }), { code: '42501' })
      const row = (await offline.query('SELECT issuing_boot_id,issuing_boot_generation FROM security.local_bootstrap_challenges'
        + ' WHERE token_digest=$1', [tokenHash])).rows[0]
      assert.equal(row.issuing_boot_id, own.bootId)
      assert.equal(String(row.issuing_boot_generation), String(own.generation))
      await second.close()
      await assert.rejects(peer.resolveState())
    })
    await t.test('an unsupported directory insert irreversibly invalidates readiness even after deletion', async () => {
      const id = randomUUID()
      await offline.query('INSERT INTO public.organizations(id,updated_at) VALUES($1,clock_timestamp())', [id])
      const receipt = (await offline.query('SELECT invalidated_at FROM security.local_installation_readiness')).rows[0]
      assert.ok(receipt.invalidated_at)
      assert.equal(await controls.resolveState(), null)
      await offline.query('DELETE FROM public.organizations WHERE id=$1', [id])
      assert.equal(await controls.resolveState(), null)
      await assert.rejects(offline.query('SELECT security.install_empty_local_readiness($1)',
        [process.env.NESSIE_SCOPE_SIGNING_KEY_ID]), { code: '42501' })
    })
    await t.test('every serving/control login remains closed and cannot inspect readiness or original BOOT source', async () => {
      for (const [variable, role] of [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
        ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
        ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']] as const) {
        const client = new Client(process.env[variable]!)
        await client.connect()
        try {
          for (const sql of ['SELECT * FROM security.local_installation_readiness',
            'SELECT * FROM security.local_bootstrap_challenges', 'SELECT * FROM security.local_login_routes',
            'SELECT * FROM security.local_bootstrap_producer_receipts',
            'SELECT security.local_bootstrap_original_boot_active(null)',
            'SELECT security.install_empty_local_readiness(null)', 'SELECT security.install_fixed_local_seed_descriptors()',
            'SELECT security.verify_fixed_local_deployment_seeds()']) await assert.rejects(client.query(sql), { code: '42501' })
          assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS ok', [role])).rows[0].ok, true)
        } finally { await client.end() }
      }
    })
  } finally {
    await Promise.all(runtimes.map((r) => r.close()))
    await Promise.all([offline.end(), locker.end(), disconnectControlPools()])
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
