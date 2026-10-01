import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { createAuthControlAdmitter, getAuthControl, TeamScopeError, type AdmittedAuthControl } from '@nessie/db'
import { assertOriginalLearningCallback } from '@nessie/runtime'
import { requestHash } from '@remember-ninja/learning'
import { Client } from 'pg'
import { createRememberLearningClient, RememberAuthorityError } from '@nessie/memory'

import { createRememberSourceProofVerifier, withVerifiedRememberSourceProof,
  type VerifiedRememberSourceProof } from '../src/services/remember-source-proof.js'
import { rememberCallbackFixture } from './helpers/remember-callback-fixture.js'
import { rememberJobFixture } from './helpers/remember-job-fixture.js'
import { rememberCredentialFixture } from './helpers/remember-credential-fixture.js'

test('captured original SID and selection survive replica changes but reject copied or altered proofs', async () => {
  const f = await rememberCallbackFixture()
  f.start(); f.start({}, 1)
  try {
    // A valid service signature and an arbitrary opaque handle still grant nothing.
    assert.equal((await f.send(await f.token())).statusCode, 403)
    await f.grant()
    assert.equal((await f.send(await f.token(), f.input, 1)).statusCode, 200)
    assert.equal(await f.budget(), 99)
    const verifier = createRememberSourceProofVerifier({ key: f.key })
    const proof = await verifier(await f.token(), f.input)
    await assert.rejects(withVerifiedRememberSourceProof({ ...proof } as VerifiedRememberSourceProof,
      f.input, async () => true, f.liveDeps), { status: 403 })
    const changed = { ...f.input, binding: { ...f.binding, destinationId: randomUUID() } }
    const { requestHash: previousHash, ...body } = changed
    assert.equal(previousHash, f.input.requestHash)
    const altered = { ...body, requestHash: requestHash(body) }
    assert.equal((await f.send(await f.token({ requestHash: altered.requestHash }), altered)).statusCode, 403)
    assert.equal(await f.budget(), 99)
    let entered = false
    await withVerifiedRememberSourceProof(proof, f.input, async () => {
      entered = true
      assertOriginalLearningCallback(f.binding.grantId, requestHash(f.binding), f.input.requestHash)
    }, f.liveDeps)
    assert.equal(entered, true)
    assert.throws(() => assertOriginalLearningCallback(f.binding.grantId, requestHash(f.binding), f.input.requestHash),
      TeamScopeError)
  } finally { await f.cleanup() }
})

test('second-connection switch, subject epoch and sign-out revoke the same callback source', async () => {
  const f = await rememberCallbackFixture()
  f.start()
  try {
    await f.grant()
    assert.equal((await f.send(await f.token())).statusCode, 200)
    for (const sql of [
      'UPDATE public.auth_sessions SET selected_team_id=$2,scope_generation=1 WHERE id=$1',
      'UPDATE public.users SET token_version=1 WHERE id=$1',
      'UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1',
    ]) {
      if (sql.includes('public.users')) await f.offline.query(sql, [f.ids.user])
      else await f.offline.query(sql, sql.includes('$2') ? [f.sid, f.sibling.id] : [f.sid])
      assert.equal((await f.send(await f.token())).statusCode, 403)
      await f.offline.query('UPDATE public.auth_sessions SET selected_team_id=$2,scope_generation=0,revoked_at=NULL WHERE id=$1',
        [f.sid, f.ids.team])
      await f.offline.query('UPDATE public.users SET token_version=0 WHERE id=$1', [f.ids.user])
    }
    // The live read is outside every content transaction; a second connection can commit here.
    f.setDuringRead(async () => { await f.offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [f.sid]) })
    assert.equal((await f.send(await f.token())).statusCode, 403)
  } finally { await f.cleanup() }
})

test('revocation after content calculation prevents signed delivery', async () => {
  const f = await rememberCallbackFixture()
  f.start({ authority: async (_deps, input) => {
    await f.offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [f.sid])
    return { binding: input.binding, cohort: input.cohort, requestHash: input.requestHash,
      processorId: null, mayProcess: false, mayForget: false, allowedRevisionIds: [], allowedSources: [],
      checkedAt: f.now, expiresAt: f.now + 30, admission: null, verificationHash: null }
  } })
  try {
    await f.grant()
    const response = await f.send(await f.token())
    assert.equal(response.statusCode, 403)
    assert.equal(response.json().decisionToken, undefined)
  } finally { await f.cleanup() }
})

test('fixed SQL service purpose refuses tuple augmentation, copied capabilities and general runtime replay reads', async () => {
  const f = await rememberCallbackFixture()
  const runtime = new Client(process.env.DATABASE_URL!)
  await runtime.connect()
  try {
    await f.grant()
    const input = { grantId: f.binding.grantId, bindingHash: requestHash(f.binding), subject: f.prefix,
      requestHash: f.input.requestHash, jti: randomUUID(), expiresAt: Math.floor(Date.now() / 1000) * 1000 + 30_000 }
    const cap = await createAuthControlAdmitter({ verify: async () => ({ kind: 'remember_source_request',
      authorityRef: input.grantId, authorityFence: input.jti, issuerId: 'nessie.remember.source-request.v1',
      evidenceDigest: input.requestHash, expiresAt: input.expiresAt }) }).admit('trusted fixture verifier only')
    await assert.rejects(getAuthControl().beginLearningCallback({ ...cap } as AdmittedAuthControl, input),
      TeamScopeError)
    await assert.rejects(getAuthControl().beginLearningCallback(cap, { ...input, organizationId: f.ids.org }), { code: '42501' })
    await assert.rejects(runtime.query('SELECT * FROM security.learning_callback_sources'), { code: '42501' })
    await assert.rejects(runtime.query('SELECT * FROM public.learning_authority_requests'), { code: '42501' })
    await assert.rejects(runtime.query('SELECT security.auth_begin_learning_callback($1::jsonb)', [JSON.stringify(input)]),
      { code: '42501' })
    assert.equal(await f.budget(), 100)
  } finally { await runtime.end(); await f.cleanup() }
})

test('configured callbacks keep their original canonical source and claim through interactive team switches', async () => {
  const f = await rememberCallbackFixture()
  f.start()
  try {
    const job = await rememberJobFixture(f, 6)
    await f.grantUnder(job.authority)
    assert.equal((await f.send(await f.token())).statusCode, 200)
    await f.offline.query('UPDATE public.auth_sessions SET selected_team_id=$2,scope_generation=1 WHERE id=$1',
      [f.sid, f.sibling.id])
    assert.equal((await f.send(await f.token())).statusCode, 200)
    const remaining = (await f.offline.query(`SELECT greatest(0,extract(epoch FROM
      lease_expires_at-clock_timestamp())*1000)::int AS ms FROM security.job_claim_receipts WHERE id=$1`,
    [job.proof.receiptId])).rows[0].ms
    await delay(Number(remaining) + 20)
    const successor = await job.claim(120)
    assert.notEqual(successor.proof.receiptId, job.proof.receiptId)
    assert.equal((await f.send(await f.token())).statusCode, 403)
  } finally { await f.cleanup() }
})

test('withdrawn configured source is never repaired by a newer live session or claim', async () => {
  const f = await rememberCallbackFixture()
  f.start()
  try {
    const job = await rememberJobFixture(f)
    await f.grantUnder(job.authority)
    assert.equal((await f.send(await f.token())).statusCode, 200)
    await f.fixture.agentTrigger.update({ where: { id: job.source.trigger.id }, data: { enabled: false } })
    assert.equal((await f.send(await f.token())).statusCode, 403)
  } finally { await f.cleanup() }
})

test('database-clock expiry after a real lock wait rolls replay and budget consumption back', async () => {
  const f = await rememberCallbackFixture()
  f.start()
  let locked = false
  try {
    await f.grant()
    await f.offline.query(`UPDATE security.learning_callback_sources SET expires_at=clock_timestamp()+interval '500 milliseconds'
      WHERE grant_id=$1`, [f.binding.grantId])
    const pid = Number((await f.offline.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
    await f.offline.query('BEGIN')
    locked = true
    await f.offline.query('SELECT pg_advisory_xact_lock(hashtextextended($1,2300))',
      [`nessie.parent.metadata.v1:${f.ids.org}:${f.ids.team}`])
    const pending = f.send(await f.token())
    // inject is thenable; start it before inspecting the other backend's actual lock.
    const response = Promise.resolve(pending)
    let blocked = false
    for (let attempt = 0; attempt < 50 && !blocked; attempt += 1) {
      const rows = await f.fixture.$queryRaw<Array<{ blocked: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND ${pid}::int=ANY(pg_blocking_pids(pid))) AS blocked`
      blocked = rows[0]?.blocked === true
      if (!blocked) await delay(20)
    }
    assert.equal(blocked, true, 'The callback must actually wait on the original Team lock.')
    await delay(550)
    await f.offline.query('COMMIT')
    locked = false
    assert.equal((await response).statusCode, 403)
    assert.equal(await f.budget(), 100)
    const replay = await f.offline.query('SELECT jti FROM public.learning_authority_requests WHERE grant_id=$1',
      [f.binding.grantId])
    assert.equal(replay.rows.length, 0)
  } finally { if (locked) await f.offline.query('ROLLBACK'); await f.cleanup() }
})

test('the normal outbound client captures its source before HTTP and keeps grants immutable', async () => {
  const f = await rememberCallbackFixture()
  let binding: typeof f.binding | undefined
  let calls = 0
  try {
    const client = createRememberLearningClient({ prisma: f.prisma, settings: f.liveDeps.settings,
      delegation: { requestHeaders: async () => ({ 'X-UOA-Delegation': 'fixture-only-delegation' }) },
      fetch: async (_url, init) => {
        calls += 1
        const token = new Headers(init?.headers).get('X-Nessie-Memory-Context')!
        binding = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()).binding
        assert.ok(binding)
        const original = (await f.offline.query(`SELECT authority_ref,authority_fence,checks_remaining
          FROM security.learning_callback_sources WHERE grant_id=$1`, [binding.grantId])).rows[0]
        assert.equal(original.authority_ref, f.sid)
        assert.equal(original.authority_fence, '0')
        assert.equal(original.checks_remaining, 100)
        return new Response(JSON.stringify({ status: 'success', data: { acknowledged: true } }), {
          headers: { 'content-type': 'application/json' },
        })
      },
    }, { actorContext: f.actor, agentId: f.ids.agent, runId: null, destinationId: `knowledge:${f.ids.agent}` })
    await f.scope(async () => { await client.call('health', {}) })
    assert.equal(calls, 1)
    assert.ok(binding)
    await assert.rejects(f.scope(() => f.prisma.learningSourceGrant.update({ where: { id: binding!.grantId },
      data: { checksRemaining: 1000 } })))
  } finally { await f.cleanup() }
})

const waitForActualBlock = async (f: Awaited<ReturnType<typeof rememberCallbackFixture>>, pid: number) => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const rows = await f.fixture.$queryRaw<Array<{ blocked: boolean }>>`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
      WHERE datname=current_database() AND ${pid}::int=ANY(pg_blocking_pids(pid))) AS blocked`
    if (rows[0]?.blocked) return
    await delay(20)
  }
  assert.fail('The original callback must actually wait on the held source row.')
}

test('configured native retirement commits on a second connection before callback acceptance', async () => {
  const f = await rememberCallbackFixture()
  f.start()
  let locked = false
  try {
    const job = await rememberJobFixture(f)
    await f.grantUnder(job.authority)
    const pid = Number((await f.offline.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
    await f.offline.query('BEGIN')
    locked = true
    // Match the ordinary source writer's Team-before-row order, then retire that exact generation.
    await f.offline.query('SELECT pg_advisory_xact_lock(hashtextextended($1,2300))',
      [`nessie.parent.metadata.v1:${f.ids.org}:${f.ids.team}`])
    await f.offline.query('UPDATE public.agent_triggers SET enabled=false WHERE id=$1', [job.source.trigger.id])
    const response = Promise.resolve(f.send(await f.token()))
    await waitForActualBlock(f, pid)
    await f.offline.query('COMMIT')
    locked = false
    assert.equal((await response).statusCode, 403)
    assert.equal(await f.budget(), 100)
  } finally { if (locked) await f.offline.query('ROLLBACK'); await f.cleanup() }
})

for (const kind of ['agent_credential', 'voice_credential'] as const) {
  test(`a genuinely issued ${kind} callback works and retains its native revocation dependency`, async () => {
    const f = await rememberCallbackFixture()
    f.start()
    try {
      const original = await rememberCredentialFixture(f, kind)
      const job = await rememberJobFixture(f, 120, original.authority)
      await f.grantUnder(job.authority)
      assert.equal((await f.send(await f.token())).statusCode, 200)
      assert.equal(await f.budget(), 99)
      if (original.installation) await f.offline.query(
        'UPDATE public.voice_installations SET revoked_at=clock_timestamp() WHERE id=$1', [original.installation.id])
      else await f.offline.query(
        'UPDATE public.agent_access_credentials SET revoked_at=clock_timestamp() WHERE id=$1', [original.credential.id])
      const denied = await f.send(await f.token())
      assert.equal(denied.statusCode, 403)
      assert.equal(denied.json().decisionToken, undefined)
      assert.equal(await f.budget(), 99)
    } finally { await f.cleanup() }
  })
}

for (const clock of ['original_boot', 'agent_credential', 'voice_credential'] as const) {
  test(`${clock} natural expiry while waiting on the configured native row refuses replay and content`, async () => {
    const f = await rememberCallbackFixture()
    f.start()
    let locked = false
    try {
      const credential = clock === 'original_boot' ? null : await rememberCredentialFixture(f, clock)
      const job = await rememberJobFixture(f, 120, credential?.authority)
      await f.grantUnder(job.authority)
      const source = (await f.offline.query('SELECT issuing_authority_kind FROM security.source_authority_grants WHERE id=$1',
        [job.source.captured.id])).rows[0]
      assert.equal(source.issuing_authority_kind, credential ? clock : 'human_session')
      if (credential) await f.offline.query(`UPDATE public.${credential.table}
        SET expires_at=clock_timestamp()+interval '500 milliseconds' WHERE id=$1`, [credential.credential.id])
      else await f.offline.query(`UPDATE security.worker_boot_receipts
        SET expires_at=clock_timestamp()+interval '500 milliseconds' WHERE id=$1`, [job.proof.workerBootId])
      const pid = Number((await f.offline.query('SELECT pg_backend_pid() AS pid')).rows[0].pid)
      await f.offline.query('BEGIN')
      locked = true
      await f.offline.query('SELECT id FROM public.agent_triggers WHERE id=$1 FOR UPDATE', [job.source.trigger.id])
      const response = Promise.resolve(f.send(await f.token()))
      await waitForActualBlock(f, pid)
      await delay(550)
      await f.offline.query('COMMIT')
      locked = false
      const denied = await response
      assert.equal(denied.statusCode, 403)
      assert.equal(denied.json().decisionToken, undefined)
      assert.equal(await f.budget(), 100)
      const replays = await f.offline.query('SELECT jti FROM public.learning_authority_requests WHERE grant_id=$1',
        [f.binding.grantId])
      assert.equal(replays.rows.length, 0)
    } finally { if (locked) await f.offline.query('ROLLBACK'); await f.cleanup() }
  })
}

for (const arrival of ['headers', 'body'] as const) {
  test(`a remote response revoked at ${arrival} arrival is never returned under the original admitted source`, async () => {
    const f = await rememberCallbackFixture()
    let delivered = false, bodyRead = false
    try {
      const client = createRememberLearningClient({ prisma: f.prisma, settings: f.liveDeps.settings,
        delegation: { requestHeaders: async () => ({ 'X-UOA-Delegation': 'fixture-only' }) },
        fetch: async () => {
          delivered = true
          if (arrival === 'headers') {
            await f.offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [f.sid])
            return new Response(JSON.stringify({ status: 'success', data: { acknowledged: true } }))
          }
          return new Response(new ReadableStream<Uint8Array>({ async pull(controller) {
            bodyRead = true
            await f.offline.query('UPDATE public.auth_sessions SET revoked_at=now() WHERE id=$1', [f.sid])
            controller.enqueue(new TextEncoder().encode(JSON.stringify({ status: 'success', data: { acknowledged: true } })))
            controller.close()
          } }, { highWaterMark: 0 }))
        },
      }, { actorContext: f.actor, agentId: f.ids.agent, runId: null, destinationId: `knowledge:${f.ids.agent}` })
      await assert.rejects(f.scope(async () => { await client.call('health', {}) }), RememberAuthorityError)
      assert.equal(delivered, true)
      assert.equal(bodyRead, arrival === 'body')
    } finally { await f.cleanup() }
  })
}
