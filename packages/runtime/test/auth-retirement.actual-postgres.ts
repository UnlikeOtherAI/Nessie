import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'

import { getAuthControl } from '@nessie/db'
import { Client } from 'pg'

import { retireExpiredRefreshFamilies } from '../src/worker-auth-retirement.js'
import { runOriginalControlTickAction } from '../src/worker-control-purpose.js'
import { dispatchQueue } from '../src/worker-dispatch-state.js'
import { withQueueTeamFixture } from './helpers/queue-team-fixture.js'

const digest = (value: string): string => createHash('sha256').update(value).digest('hex')

test('fixed auth retirement requires the original live BOOT and tick and exposes no family state',
  { timeout: 60_000 }, async (t) => withQueueTeamFixture(async (f) => {
    const offline = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
    const holder = new Client({ connectionString: process.env.MIGRATION_DATABASE_URL })
    await offline.connect()
    await holder.connect()
    const families: string[] = []
    const sessions = await f.offlineFixture.authSession.findMany({ where: {
      userId: f.human.id, selectedOrganizationId: f.organization.id,
    } })
    const seed = async (input: { expired: boolean; uoa: boolean; team: 0 | 1 }) => {
      const familyId = randomUUID()
      families.push(familyId)
      const session = sessions.find((row) => row.selectedTeamId === f.teams[input.team]!.id)!
      assert.ok(session)
      const expiresAt = new Date(Date.now() + (input.expired ? -60_000 : 3_600_000))
      const providerType = input.uoa ? 'uoa' : 'local-bootstrap'
      const tokens = []
      for (const index of [0, 1]) {
        const token = await f.offlineFixture.refreshToken.create({ data: {
          id: randomUUID(), userId: f.human.id, familyId, sessionId: session.id,
          providerId: input.uoa ? 'uoa-fixture' : 'local', providerType,
          tokenHash: digest(randomUUID()), expiresAt,
          revokedAt: index === 0 ? new Date() : null,
        } })
        tokens.push(token)
        await offline.query(`INSERT INTO security.refresh_cookie_bindings(token_id,token_hash,session_id,
          scope_generation,principal_id,subject_version,organization_id,team_id,provider_id,provider_type,expires_at,
          external_org_id,external_team_id,uoa_subject,uoa_token_version)
          VALUES($1,$2,$3,0,$4,0,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [token.id, token.tokenHash, session.id, f.human.id, f.organization.id, f.teams[input.team]!.id,
          token.providerId, providerType, expiresAt, input.uoa ? 'retirement-org' : null,
          input.uoa ? `retirement-team-${input.team}` : null, input.uoa ? 'retirement-subject' : null,
          input.uoa ? 0 : null])
      }
      await offline.query(`INSERT INTO security.refresh_cookie_use_receipts(fence,token_id,family_id,token_hash,
        expires_at,consumed_at,successor_token_id) VALUES($1,$2,$3,$4,clock_timestamp()+interval '1 minute',
        clock_timestamp(),$5)`, ['a'.repeat(64), tokens[0]!.id, familyId, tokens[0]!.tokenHash, tokens[1]!.id])
      if (input.uoa) await f.offlineFixture.uoaSessionCredential.create({ data: {
        familyId, userId: f.human.id, providerId: 'uoa-fixture', subject: 'retirement-subject',
        organizationId: 'retirement-org', teamId: `retirement-team-${input.team}`, tokenVersion: 0,
        configUrl: 'https://fixture.invalid/config', refreshTokenHash: digest(randomUUID()),
        refreshTokenCiphertext: 'sealed-fixture-only', refreshTokenIv: '0'.repeat(24), refreshTokenAuthTag: '0'.repeat(32),
        refreshTokenExpiresAt: expiresAt, lastLocalTokenId: tokens[1]!.id,
      } })
      return { familyId, tokens }
    }
    try {
      const expiredUoa = await seed({ expired: true, uoa: true, team: 0 })
      const expiredLocal = await seed({ expired: true, uoa: false, team: 0 })
      const liveSibling = await seed({ expired: false, uoa: true, team: 1 })
      const liveOriginal = await seed({ expired: false, uoa: false, team: 0 })
      const runtime = await f.createDispatch(), other = await f.createDispatch()
      const queue = dispatchQueue(runtime), otherQueue = dispatchQueue(other)
      const claim = await queue.claimTick('expired_refresh_retirement')
      assert.ok(claim)
      await t.test('no tick, copied runtime, another BOOT and caller-selected family all refuse', async () => {
        await assert.rejects(retireExpiredRefreshFamilies(runtime))
        await assert.rejects(retireExpiredRefreshFamilies({ ...runtime }))
        await assert.rejects(otherQueue.runTick(claim, () => retireExpiredRefreshFamilies(other)))
        await queue.runTick(claim, async () => {
          await assert.rejects(runOriginalControlTickAction(runtime, 'expired_refresh_retirement', async (cap, proof) =>
            getAuthControl().retireExpiredAuthState(cap, { ...proof, purpose: 'expired_refresh_retirement',
              familyId: liveSibling.familyId })))
          await assert.rejects(runOriginalControlTickAction(runtime, 'expired_refresh_retirement', async (cap, proof) =>
            getAuthControl().retireExpiredAuthState(cap, { ...proof, purpose: 'expired_refresh_retirement',
              fence: 'f'.repeat(64) })))
        })
        assert.equal(await f.offlineFixture.uoaSessionCredential.count({ where: { familyId: expiredUoa.familyId } }), 1)
      })
      await t.test('only expired captured families lose their handles and cookie receipts; siblings retain theirs', async () => {
        assert.equal(await queue.runTick(claim, () => retireExpiredRefreshFamilies(runtime)), undefined)
        assert.equal(await f.offlineFixture.uoaSessionCredential.count({ where: { familyId: expiredUoa.familyId } }), 0)
        assert.equal(await f.offlineFixture.uoaSessionCredential.count({
          where: { familyId: liveSibling.familyId },
        }), 1)
        for (const retired of [expiredUoa, expiredLocal]) {
          assert.equal(await f.offlineFixture.refreshToken.count({ where: {
            familyId: retired.familyId, revokedAt: null,
          } }), 0)
          const pointer = await offline.query('SELECT token_id FROM security.refresh_cookie_bindings WHERE token_id=ANY($1::uuid[])',
            [retired.tokens.map((token) => token.id)])
          assert.equal(pointer.rows.length, 0)
          assert.equal((await offline.query('SELECT id FROM security.refresh_cookie_use_receipts WHERE family_id=$1',
            [retired.familyId])).rows.length, 0)
        }
        for (const live of [liveSibling, liveOriginal]) {
          assert.equal(await f.offlineFixture.refreshToken.count({
            where: { familyId: live.familyId, revokedAt: null },
          }), 1)
          assert.equal((await offline.query('SELECT token_id FROM security.refresh_cookie_bindings WHERE token_id=ANY($1::uuid[])',
            [live.tokens.map((token) => token.id)])).rows.length, 2)
        }
      })
      await t.test('an expiry extended while waiting for the original family lock is not erased', async () => {
        const candidate = await seed({ expired: true, uoa: true, team: 0 })
        await holder.query('BEGIN')
        await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||$1,0))", [candidate.familyId])
        const pending = queue.runTick(claim, () => retireExpiredRefreshFamilies(runtime))
        try {
          await offline.query('SELECT pg_sleep(0.1)')
          await f.offlineFixture.uoaSessionCredential.update({ where: { familyId: candidate.familyId },
            data: { refreshTokenExpiresAt: new Date(Date.now() + 3_600_000) } })
          await f.offlineFixture.refreshToken.updateMany({ where: { familyId: candidate.familyId },
            data: { expiresAt: new Date(Date.now() + 3_600_000) } })
        } finally { await holder.query('ROLLBACK') }
        await pending
        assert.equal(await f.offlineFixture.uoaSessionCredential.count({ where: { familyId: candidate.familyId } }), 1)
      })
      await t.test('natural original tick expiry under a held lock rolls back erasure', async () => {
        const candidate = await seed({ expired: true, uoa: true, team: 0 })
        await holder.query('BEGIN')
        await holder.query("SELECT pg_advisory_xact_lock(hashtextextended('nessie:uoa-family:'||$1,0))", [candidate.familyId])
        await offline.query(`UPDATE security.control_tick_claims SET lease_expires_at=clock_timestamp()+interval '500 ms'
          WHERE id=$1 AND worker_boot_id=$2 AND fence=$3`, [claim.receiptId, claim.workerBootId, claim.fence])
        const refused = assert.rejects(queue.runTick(claim, () => retireExpiredRefreshFamilies(runtime)))
        try { await offline.query('SELECT pg_sleep(0.7)') } finally { await holder.query('ROLLBACK') }
        await refused
        assert.equal(await f.offlineFixture.uoaSessionCredential.count({ where: { familyId: candidate.familyId } }), 1)
        assert.equal(await f.offlineFixture.refreshToken.count({
          where: { familyId: candidate.familyId, revokedAt: null },
        }), 1)
        await assert.rejects(queue.runTick(claim, () => retireExpiredRefreshFamilies(runtime)))
      })
      await t.test('all five logins retain closed catalogues and cannot scan bytes, spoof proofs or assume the eraser', async () => {
        for (const [variable, role] of [['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
          ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
          ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control']]) {
          const client = new Client({ connectionString: process.env[variable!] })
          await client.connect()
          try {
            assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe', [role])).rows[0]?.safe, true)
            for (const sql of ['SELECT refresh_token_ciphertext FROM public.uoa_session_credentials',
              'SELECT token_hash FROM security.refresh_cookie_bindings',
              "SELECT security.auth_retire_expired_auth_state('{}')", 'SET ROLE nessie_auth_erasure_owner']) {
              await assert.rejects(client.query(sql), { code: '42501' })
            }
          } finally { await client.end() }
        }
      })
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined)
      await offline.query('DELETE FROM security.refresh_cookie_use_receipts WHERE family_id=ANY($1::uuid[])', [families])
      await offline.query(`DELETE FROM security.refresh_cookie_bindings WHERE token_id IN (
        SELECT id FROM public.refresh_tokens WHERE family_id=ANY($1::uuid[]))`, [families])
      await f.offlineFixture.uoaSessionCredential.deleteMany({ where: { familyId: { in: families } } })
      await f.offlineFixture.refreshToken.deleteMany({ where: { familyId: { in: families } } })
      await Promise.all([holder.end(), offline.end()])
    }
  }))
