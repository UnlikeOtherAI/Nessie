import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Client } from 'pg'
import { TeamScopeError } from '@nessie/db'
import { AT_REST_SECRET_PURPOSE, currentTeamAuthority, decryptWithKeyRing, deriveSecretKey, encryptWithKey,
  encryptWithKeyRing, createPgPool, createWorkerDispatchRuntime, createWorkerTeamAuthorityRuntime,
  PgQueueProvider, toEncryptionKeyRing } from '@nessie/runtime'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { createPgSecretResolver, createPgSecretStore } from '../src/mcp-oauth-secret-store.js'
import { claimMcpRefreshLease, recheckMcpRefreshLease, releaseMcpRefreshLease,
  type McpRefreshLease } from '../src/mcp-oauth-refresh-lease.js'
import { withSharedTeamFixture } from '../../team-admin/test/shared-team-postgres-fixture.js'
import { withQueueTeamFixture } from '../../runtime/test/helpers/queue-team-fixture.js'

const secret = 'original-mcp-refresh-proof-only'
const endpoint = 'https://93.184.216.35/token'
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const heldResponse = (accessToken = 'HELD-RENEWED-TOKEN-SENTINEL') => {
  const reached = deferred(), released = deferred()
  let effects = 0
  const fetchImpl: typeof fetch = async () => {
    effects += 1; reached.resolve(); await released.promise
    return Response.json({ access_token: accessToken, refresh_token: 'ROTATED-REFRESH-SENTINEL', expires_in: 3600 })
  }
  return { reached, released, fetchImpl, effects: () => effects }
}
const awaitBoundary = async (boundary: Promise<void>, effect: Promise<unknown>): Promise<void> => {
  await Promise.race([boundary, effect.then(() => { throw new Error('The actual held provider was not reached.') },
    (error: unknown) => { throw error })])
}

test('MCP refresh is a short original-owner encrypted-pointer lease in restricted PostgreSQL', { timeout: 120_000 }, async (t) => {
  await withSharedTeamFixture(async (f) => {
    const mint = (input: { accessToken?: string; expiresIn?: number } = {}) => f.run(0, 0, () =>
      createPgSecretStore(f.db, secret).put({ accessToken: input.accessToken ?? 'STALE-TOKEN-SENTINEL',
        refreshToken: 'ORIGINAL-REFRESH-SENTINEL', expiresIn: input.expiresIn ?? -10,
        tokenEndpoint: endpoint, clientId: 'original-client', resource: 'https://93.184.216.34/mcp' }))
    const opened = async (ref: string) => decryptWithKeyRing(toEncryptionKeyRing(secret),
      AT_REST_SECRET_PURPOSE.mcpOauth, await f.fixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })).plaintext
    const expire = async (ref: string) => {
      const rows = await f.offline.query(`UPDATE mcp_oauth_secret SET refresh_expires_at=clock_timestamp()-interval '1 second'
        WHERE ref=$1 AND organization_id=$2 AND team_id=$3 AND refresh_fence IS NOT NULL`,
      [ref, f.organization.id, f.teams[0]!.id])
      assert.equal(rows.rowCount, 1)
    }
    await t.test('all five real least-privilege login catalogues remain closed', async () => {
      for (const kind of ['runtime', 'auth', 'policy', 'dispatch', 'descriptor']) {
        const url = kind === 'runtime' ? process.env.DATABASE_URL : process.env[`${kind.toUpperCase()}_CONTROL_DATABASE_URL`]
        assert.ok(url)
        const client = new Client(url)
        await client.connect()
        try {
          assert.deepEqual((await client.query(`SELECT rolsuper,rolbypassrls,rolcreaterole FROM pg_roles
            WHERE rolname=current_user`)).rows[0], { rolsuper: false, rolbypassrls: false, rolcreaterole: false })
          const rows = kind === 'runtime' ? await client.query('SELECT security.check_runtime_catalogue() AS safe')
            : await client.query('SELECT security.check_closed_catalogue($1) AS safe', [`nessie_${kind}_control`])
          assert.equal(rows.rows[0].safe, true)
          await assert.rejects(client.query('SELECT key_bytes FROM security.scope_signing_keys'))
          if (kind !== 'runtime') await assert.rejects(client.query('SELECT ciphertext FROM mcp_oauth_secret'))
        } finally { await client.end() }
      }
    })
    await t.test('one owner refresh rotates and durably resolves the exact encrypted token', async () => {
      const ref = await mint()
      let effects = 0
      const resolver = createPgSecretResolver(f.db, secret, { fetchImpl: async (_url, request) => {
        effects += 1
        const body = new URLSearchParams(String(request?.body))
        assert.equal(body.get('refresh_token'), 'ORIGINAL-REFRESH-SENTINEL')
        assert.equal(body.get('client_id'), 'original-client')
        assert.equal(body.get('resource'), 'https://93.184.216.34/mcp')
        // A second scoped operation works while provider I/O is held outside any transaction.
        assert.equal(await f.db.mcpOAuthSecret.count({ where: { ref } }), 1)
        return Response.json({ access_token: 'FRESH-TOKEN-SENTINEL', refresh_token: 'ROTATED-REFRESH-SENTINEL', expires_in: 3600 })
      } })
      assert.equal(await f.run(0, 0, () => resolver.resolve(ref)), 'FRESH-TOKEN-SENTINEL')
      assert.equal(await f.run(0, 0, () => resolver.resolve(ref)), 'FRESH-TOKEN-SENTINEL')
      assert.equal(effects, 1)
      const row = await f.fixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
      assert.equal(row.refreshFence, null); assert.equal(row.refreshExpiresAt, null)
      assert.ok(!row.ciphertext.includes('FRESH-TOKEN-SENTINEL'))
      const bundle = JSON.parse(await opened(ref)) as Record<string, unknown>
      assert.equal(bundle.refreshToken, 'ROTATED-REFRESH-SENTINEL')
    })
    await t.test('overlapping resolver loses before a second provider call', async () => {
      const ref = await mint(), held = heldResponse()
      const resolver = createPgSecretResolver(f.db, secret, { fetchImpl: held.fetchImpl })
      const first = f.run(0, 0, () => resolver.resolve(ref))
      await awaitBoundary(held.reached.promise, first)
      await assert.rejects(f.run(0, 0, () => resolver.resolve(ref)), TeamScopeError)
      assert.equal(held.effects(), 1)
      held.released.resolve(); assert.equal(await first, 'HELD-RENEWED-TOKEN-SENTINEL')
    })
    await t.test('siblings and other people cannot read, lease or refresh the original private secret', async () => {
      const ref = await mint()
      let effects = 0
      const resolver = createPgSecretResolver(f.db, secret, { fetchImpl: async () => {
        effects += 1; throw new Error('No foreign effect may occur.')
      } })
      const pointer = await f.fixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
      for (const [team, person] of [[1, 0], [0, 1]] as const) {
        await f.run(team, person, async () => {
          assert.equal(await resolver.resolve(ref), null)
          assert.deepEqual(await f.db.$queryRaw`SELECT ciphertext,refresh_fence FROM mcp_oauth_secret WHERE ref=${ref}`, [])
          await assert.rejects(claimMcpRefreshLease(f.db, pointer), TeamScopeError)
        })
      }
      assert.equal(effects, 0)
    })
    await t.test('replacing the encrypted pointer during provider I/O refuses its old result', async () => {
      const ref = await mint(), held = heldResponse()
      const before = await opened(ref)
      const effect = f.run(0, 0, () => createPgSecretResolver(f.db, secret, { fetchImpl: held.fetchImpl }).resolve(ref))
      const rejected = assert.rejects(effect, TeamScopeError)
      await awaitBoundary(held.reached.promise, effect)
      const replacement = encryptWithKeyRing(toEncryptionKeyRing(secret), AT_REST_SECRET_PURPOSE.mcpOauth,
        JSON.stringify({ accessToken: 'DELIBERATE-REPLACEMENT-SENTINEL' }))
      await f.run(0, 0, () => f.db.mcpOAuthSecret.update({ where: { ref }, data: replacement }))
      held.released.resolve(); await rejected
      assert.notEqual(await opened(ref), before)
      assert.equal((JSON.parse(await opened(ref)) as Record<string, unknown>).accessToken, 'DELIBERATE-REPLACEMENT-SENTINEL')
      assert.equal((await f.fixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })).refreshFence, null)
    })
    await t.test('DB-clock expiry during provider I/O prevents ciphertext or token adoption', async () => {
      const ref = await mint(), held = heldResponse(), before = await opened(ref)
      const effect = f.run(0, 0, () => createPgSecretResolver(f.db, secret, { fetchImpl: held.fetchImpl }).resolve(ref))
      const rejected = assert.rejects(effect, TeamScopeError)
      await awaitBoundary(held.reached.promise, effect)
      await expire(ref); held.released.resolve(); await rejected
      assert.equal(await opened(ref), before)
    })
    await t.test('DB-clock expiry after retained response JSON is held also rejects the bytes', async () => {
      const ref = await mint(), reached = deferred(), released = deferred(), before = await opened(ref)
      const response = Response.json({ access_token: 'LATE-JSON-SENTINEL' })
      Object.defineProperty(response, 'json', { configurable: true, value: async () => {
        reached.resolve(); await released.promise
        return { access_token: 'LATE-JSON-SENTINEL', expires_in: 3600 }
      } })
      const effect = f.run(0, 0, () => createPgSecretResolver(f.db, secret, {
        fetchImpl: async () => response,
      }).resolve(ref))
      const rejected = assert.rejects(effect, TeamScopeError)
      await awaitBoundary(reached.promise, effect); await expire(ref); released.resolve(); await rejected
      assert.equal(await opened(ref), before)
    })
    await t.test('opaque captured leases reject copies and stale release preserves a successor fence', async () => {
      const ref = await mint()
      await f.run(0, 0, async () => {
        const pointer = await f.db.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
        const original = await claimMcpRefreshLease(f.db, pointer)
        assert.ok(Object.isFrozen(original)); assert.deepEqual(Object.keys(original), [])
        await assert.rejects(recheckMcpRefreshLease({ ...original } as McpRefreshLease), TeamScopeError)
        await expire(ref)
        const successor = await claimMcpRefreshLease(f.db, pointer)
        const expected = (await f.fixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })).refreshFence
        await releaseMcpRefreshLease(original)
        assert.equal((await f.fixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })).refreshFence, expected)
        await recheckMcpRefreshLease(successor); await releaseMcpRefreshLease(successor)
      })
    })
    await t.test('serving callers cannot choose expiry or replace an unexpired fence', async () => {
      const ref = await mint()
      await f.run(0, 0, async () => {
        const pointer = await f.db.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
        const lease = await claimMcpRefreshLease(f.db, pointer)
        const current = await f.db.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
        assert.ok(current.refreshExpiresAt)
        assert.ok(current.refreshExpiresAt.getTime() - Date.now() <= 30_500)
        await assert.rejects(f.db.mcpOAuthSecret.update({ where: { ref },
          data: { refreshExpiresAt: new Date(Date.now() + 86_400_000) } }))
        await assert.rejects(f.db.mcpOAuthSecret.update({ where: { ref },
          data: { refreshFence: randomUUID(), refreshExpiresAt: null } }))
        await releaseMcpRefreshLease(lease)
      })
    })
    await t.test('provider refusal keeps the exact stale token; nonrefresh references make no provider call', async () => {
      const ref = await mint()
      assert.equal(await f.run(0, 0, () => createPgSecretResolver(f.db, secret, {
        fetchImpl: async () => new Response('Refused', { status: 400 }),
      }).resolve(ref)), 'STALE-TOKEN-SENTINEL')
      for (const refPrefix of ['secret_mcp_', 'secret_hubspot_sync_', 'secret_hubspot_sync_personal_']) {
        const staticRef = await f.run(0, 0, () => createPgSecretStore(f.db, secret, { refPrefix }).put({ accessToken: 'STATIC-TOKEN' }))
        const resolver = createPgSecretResolver(f.db, secret, { fetchImpl: async () => { throw new Error('No refresh.') } })
        assert.equal(await f.run(0, 0, () => resolver.resolve(staticRef)), 'STATIC-TOKEN')
      }
      assert.equal(await f.run(0, 0, () => createPgSecretResolver(f.db, secret).resolve('secret_unknown_opaque')), null)
    })
    await t.test('legacy and prior-version envelopes retain the provider’s rotated refresh token', async () => {
      const ring = { activeVersion: 'new', keys: { old: 'old-test-root', new: 'new-test-root' }, legacyKey: secret }
      const prior = { ...ring, activeVersion: 'old' }
      for (const encrypt of [(input: string) => encryptWithKey(deriveSecretKey(secret), input),
        (input: string) => encryptWithKeyRing(prior, AT_REST_SECRET_PURPOSE.mcpOauth, input)]) {
        const ref = await mint()
        const encrypted = encrypt(await opened(ref))
        await f.run(0, 0, () => f.db.mcpOAuthSecret.update({ where: { ref }, data: encrypted }))
        const resolver = createPgSecretResolver(f.db, ring, { fetchImpl: async () => Response.json({
          access_token: 'MIGRATED-TOKEN', refresh_token: 'MIGRATED-REFRESH', expires_in: 3600,
        }) })
        assert.equal(await f.run(0, 0, () => resolver.resolve(ref)), 'MIGRATED-TOKEN')
        const row = await f.fixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
        const result = decryptWithKeyRing(ring, AT_REST_SECRET_PURPOSE.mcpOauth, row)
        assert.equal(result.keyVersion, 'new')
        assert.equal((JSON.parse(result.plaintext) as Record<string, unknown>).refreshToken, 'MIGRATED-REFRESH')
      }
    })
    await t.test('a successor session cannot authorize a response after the captured human SID is retired', async () => {
      const ref = await mint(), held = heldResponse(), before = await opened(ref)
      const effect = f.run(0, 0, () => createPgSecretResolver(f.db, secret, { fetchImpl: held.fetchImpl }).resolve(ref))
      const rejected = assert.rejects(effect, TeamScopeError)
      await awaitBoundary(held.reached.promise, effect)
      const originalSid = f.sessionFor(0, 0)
      await f.fixture.authSession.update({ where: { id: originalSid }, data: { revokedAt: new Date() } })
      const successorSid = await f.makeSession(0, 0)
      assert.notEqual(successorSid, originalSid)
      await f.runSession(successorSid, async () => {
        assert.equal(currentTeamAuthority()?.scope.authorityRef, successorSid)
        assert.equal(await f.db.mcpOAuthSecret.count({ where: { ref } }), 1)
      })
      held.released.resolve(); await rejected
      assert.equal(await opened(ref), before)
    })
  })
})

test('a settled original execution receipt cannot persist its held provider token', { timeout: 30_000 }, async () => {
  await withQueueTeamFixture(async (f) => {
    const own = f.products[0]!, held = heldResponse()
    const task = await f.run(() => f.db.task.create({ data: { organizationId: f.organization.id, teamId: own.teamId,
      isolationState: 'active', runId: own.execution.id, agentId: own.agent.id, projectId: own.project.id } }))
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: f.human.id, roles: ['owner'] },
      tenant: { organizationId: f.organization.id, teamId: own.teamId, projectId: own.project.id },
      actionContext: { requestId: randomUUID() } })
    const jobId = await f.seedPendingJob('run.execute', RunExecuteJobPayloadSchema.parse({ actorContext: actor,
      agentId: own.agent.id, runId: own.execution.id, taskId: task.id,
      threadId: own.thread.id, messageId: own.message.id }))
    const original = createWorkerTeamAuthorityRuntime({ uoaConfigured: false })
    const dispatch = await createWorkerDispatchRuntime({ workerInstanceId: randomUUID(),
      authorizeClaim: original.authorizeClaim })
    const pool = createPgPool(process.env.DATABASE_URL!, { max: 1 })
    const provider = new PgQueueProvider(pool, { dispatchRuntime: dispatch, lockTtlSeconds: 60 })
    let ref: string | undefined
    const completed = deferred()
    let failure: unknown
    const subscription = provider.subscribe('run.execute', async (job) => {
      assert.equal(job.id, jobId)
      try {
        ref = await createPgSecretStore(f.db, secret).put({ accessToken: 'ORIGINAL-JOB-STALE-TOKEN', expiresIn: -10,
          refreshToken: 'ORIGINAL-JOB-REFRESH', tokenEndpoint: endpoint, clientId: 'job-client' })
        await createPgSecretResolver(f.db, secret, { fetchImpl: held.fetchImpl }).resolve(ref)
      } catch (error) { failure = error } finally { completed.resolve() }
    }, { pollIntervalMs: 10 })
    try {
      await awaitBoundary(held.reached.promise, subscription.done)
      assert.ok(ref)
      const offline = new Client(process.env.MIGRATION_DATABASE_URL!)
      await offline.connect()
      try {
        const rows = await offline.query(`UPDATE security.job_claim_receipts SET settled_at=clock_timestamp()
          WHERE queue_job_id=$1 AND organization_id=$2 AND team_id=$3 AND settled_at IS NULL`,
        [jobId, f.organization.id, own.teamId])
        assert.equal(rows.rowCount, 1)
      } finally { await offline.end() }
      held.released.resolve(); await completed.promise
      assert.ok(failure instanceof TeamScopeError, failure instanceof Error ? failure.name : 'No rejection observed.')
      const row = await f.offlineFixture.mcpOAuthSecret.findUniqueOrThrow({ where: { ref } })
      const result = decryptWithKeyRing(toEncryptionKeyRing(secret), AT_REST_SECRET_PURPOSE.mcpOauth, row)
      const bundle = JSON.parse(result.plaintext) as Record<string, unknown>
      assert.equal(bundle.accessToken, 'ORIGINAL-JOB-STALE-TOKEN')
    } finally {
      subscription.stop(); await subscription.done
      await Promise.all([dispatch.close(), pool.end()])
      await f.offlineFixture.mcpOAuthSecret.deleteMany({ where: { organizationId: f.organization.id } })
      await f.offlineFixture.task.deleteMany({ where: { organizationId: f.organization.id } })
    }
  })
})
