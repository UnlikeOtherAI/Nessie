import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { loadConfig } from '@nessie/config'
import { currentAdmittedTeamScope, getAuthControl } from '@nessie/db'
import { withTeamAuthority } from '@nessie/runtime'
import Fastify from 'fastify'
import { z } from 'zod'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { sendApiError } from '../src/lib/api.js'
import { registerVoiceEnrolmentRoutes } from '../src/routes/voice-enrolment.js'
import { VoiceCredentialProjectionSchema } from '../src/services/credential-team-admission.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { requireOwnedInstallation, revokeOwnedVoiceInstallation } from '../src/services/voice/voice-installation.js'
import { createOriginalApiBootFixture } from './original-api-boot-fixture.js'
import { createOriginalVoiceFixture } from './original-voice-fixture.js'

const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const intentSchema = z.object({ intentId: z.string().uuid(), intentFence: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: z.number().int().positive(),
}).strict()

test('native device enrollment and renewal preserve the original human, Team and selection', async (t) => {
  const f = await createOriginalVoiceFixture()
  try {
    await t.test('personal device structure requires both stable references without manufacturing a Team', async () => {
      const references = { organization_id: f.org.id, user_id: f.owner.user.id }
      const cases = [references, { ...references, organization_id: null }, { ...references, user_id: null },
        { ...references, organization_id: randomUUID() }, { ...references, user_id: randomUUID() }]
      for (const [index, row] of cases.entries()) {
        const result = await f.offline.query('SELECT security.valid_voice_installations_references($1::jsonb) AS valid',
          [JSON.stringify(row)])
        assert.equal(result.rows[0].valid, index === 0)
      }
    })
    const installation = await f.register()
    const rowCount = async () => f.fixture.voiceDeviceCredential.count({ where: { installationId: installation.id } })
    await t.test('own device metadata is projected by fixed AUTH; protected serving reads and peer reads refuse',
      async () => {
        const own = await f.run(() => requireOwnedInstallation(f.prisma, { installationId: installation.id,
          organizationId: f.org.id, userId: f.owner.user.id }))
        assert.equal(own.id, installation.id)
        await assert.rejects(f.run(() => f.prisma.voiceInstallation.findUnique({ where: { id: installation.id } })))
        await assert.rejects(f.run(() => requireOwnedInstallation(f.prisma, { installationId: installation.id,
          organizationId: f.org.id, userId: f.peer.user.id }), f.peer))
        await assert.rejects(f.run(() => requireOwnedInstallation(f.prisma, { installationId: installation.id,
          organizationId: f.org.id, userId: f.sibling.user.id }), f.sibling))
        assert.equal(await f.run(() => revokeOwnedVoiceInstallation({ installationId: installation.id,
          organizationId: f.org.id, userId: f.peer.user.id }), f.peer), false)
        assert.equal(await f.fixture.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
        assert.equal(await f.fixture.teamMember.count({ where: { teamId: { in: f.teams.map((team) => team.id) } } }), 0)
      })
    await t.test('the six-device cap has one winner under two actually overlapping registrations', async () => {
      const extra = []
      for (let n = 0; n < 4; n++) extra.push(await f.register())
      await f.locker.query('BEGIN')
      await f.locker.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`,
        [`nessie:voice-installations:${f.org.id}:${f.owner.user.id}`])
      const pending = Promise.allSettled([f.register(), f.register()])
      await f.observeWait('auth_register_voice_installation', 2)
      await f.locker.query('COMMIT')
      const results = await pending
      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
      const winner = results.find((result) => result.status === 'fulfilled')!
      if (winner.status === 'fulfilled') extra.push(winner.value)
      assert.equal(results.filter((result) => result.status === 'rejected'
        && result.reason.code === 'VOICE_INSTALLATION_LIMIT').length, 1)
      assert.equal(await f.fixture.voiceInstallation.count({ where: {
        organizationId: f.org.id, userId: f.owner.user.id, revokedAt: null,
      } }), 6)
      for (const device of extra) assert.equal(await f.run(() => revokeOwnedVoiceInstallation({
        installationId: device.id, organizationId: f.org.id, userId: f.owner.user.id,
      })), true)
    })
    await t.test('minting is original-session bounded and replacement retires only the old device credential',
      async () => {
        const old = await f.mint(installation.id), next = await f.mint(installation.id)
        await assert.rejects(f.admitVoice(old.token))
        const admitted = await f.admitVoice(next.token)
        assert.equal(admitted.authority.scope.teamId, f.owner.team.id)
        assert.equal(admitted.authority.scope.principalId, f.owner.user.id)
        assert.equal(admitted.actorContext.actionContext.sessionId, f.owner.sid)
        const source = (await f.offline.query(`SELECT expires_at FROM security.session_authority_bindings
          WHERE session_id=$1`, [f.owner.sid])).rows[0]
        assert.ok(next.credential.expiresAt.getTime() <= new Date(source.expires_at).getTime())
        assert.equal(Object.hasOwn(next.credential, 'tokenHash'), false)
        const another = await f.register()
        await assert.rejects(withTeamAuthority(admitted.authority, () => requireOwnedInstallation(f.prisma, {
          installationId: another.id, organizationId: f.org.id, userId: f.owner.user.id,
        })))
        await f.run(() => revokeOwnedVoiceInstallation({ installationId: another.id,
          organizationId: f.org.id, userId: f.owner.user.id }))
      })
    await t.test('native renewal commits one successor carrying exact original SID, generation and device', async () => {
      const old = await f.mint(installation.id), next = await f.rotate(old.token, old.credential)
      await assert.rejects(f.admitVoice(old.token))
      const admitted = await f.admitVoice(next.token)
      assert.equal(admitted.credential.id, next.credential.id)
      for (const key of ['organizationId', 'teamId', 'userId', 'projectId', 'installationId',
        'sessionId', 'selectionGeneration', 'tokenVersion'] as const) {
        assert.equal(next.credential[key], old.credential[key])
      }
      const captured = (await f.offline.query(`SELECT original_session_id,original_scope_generation,
        original_voice_installation_id FROM security.credential_authority_bindings WHERE credential_id=$1`,
      [next.credential.id])).rows[0]
      assert.equal(captured.original_session_id, f.owner.sid)
      assert.equal(captured.original_scope_generation, '0')
      assert.equal(captured.original_voice_installation_id, installation.id)
    })
    await t.test('copied or altered projections refuse before an intent or replacement is created', async () => {
      const old = await f.mint(installation.id), count = await rowCount()
      const patches = [{ projectId: f.sibling.project.id }, { sessionId: randomUUID() },
        { selectionGeneration: '1' }, { installationId: randomUUID() }, { teamId: f.sibling.team.id }]
      for (const patch of patches) await assert.rejects(f.rotate(old.token, { ...old.credential, ...patch }))
      assert.equal(await rowCount(), count)
      assert.equal((await f.offline.query(`SELECT count(*)::integer AS n FROM security.voice_rotation_intents
        WHERE credential_id=$1`, [old.credential.id])).rows[0].n, 0)
      assert.ok(await f.admitVoice(old.token))
    })
    await t.test('two genuine opaque intents overlap at the old row and the native CAS has one winner', async () => {
      const old = await f.mint(installation.id)
      const control = (await f.admitVoice(old.token)).authority.control
      const intents = await Promise.all([0, 1].map(() => getAuthControl().beginVoiceRotation(control, {})))
      const parsed = intents.map((value) => intentSchema.parse(value))
      const tokens = [0, 1].map(() => `nvc1_${randomBytes(32).toString('base64url')}`)
      await f.locker.query('BEGIN')
      await f.locker.query('SELECT id FROM public.voice_device_credentials WHERE id=$1 FOR UPDATE', [old.credential.id])
      const pending = Promise.allSettled(parsed.map((intent, index) => f.run(() => f.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<Array<{ credential: unknown }>>`
          SELECT security.consume_original_voice_rotation(${intent.intentId}::uuid,${intent.intentFence}::text,
            ${hash(tokens[index]!)}::text) AS credential
        `
        return VoiceCredentialProjectionSchema.parse(rows[0]?.credential)
      }))))
      await f.observeWait('consume_original_voice_rotation', 2)
      await f.locker.query('COMMIT')
      const results = await pending
      assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1)
      assert.equal(results.filter((result) => result.status === 'rejected').length, 1)
      assert.equal((await f.offline.query(`SELECT count(*)::integer AS n FROM security.voice_rotation_intents
        WHERE credential_id=$1 AND consumed_at IS NOT NULL`, [old.credential.id])).rows[0].n, 1)
      assert.equal(await f.fixture.voiceDeviceCredential.count({ where: { installationId: installation.id,
        revokedAt: null } }), 1)
      await assert.rejects(f.admitVoice(old.token))
    })
    await t.test('another same-person sign-in cannot consume the original bearer intent', async () => {
      const old = await f.mint(installation.id), count = await rowCount()
      const intent = intentSchema.parse(await getAuthControl().beginVoiceRotation(
        (await f.admitVoice(old.token)).authority.control, {}))
      await assert.rejects(f.run(() => f.prisma.$transaction(async (tx) => tx.$queryRaw`
        SELECT security.consume_original_voice_rotation(${intent.intentId}::uuid,
          ${intent.intentFence}::text,${hash(randomUUID())}::text)
      `), f.replacement))
      assert.equal(await rowCount(), count)
      assert.ok(await f.admitVoice(old.token))
    })
    await t.test('device revocation winning a held native lock leaves the old bearer and no successor', async () => {
      const device = await f.register(), old = await f.mint(device.id)
      await f.locker.query('BEGIN')
      await f.locker.query('SELECT id FROM public.voice_installations WHERE id=$1 FOR UPDATE', [device.id])
      const pending = f.rotate(old.token, old.credential)
      const rejected = assert.rejects(pending)
      await f.observeWait('consume_original_voice_rotation')
      await f.locker.query('UPDATE public.voice_installations SET revoked_at=clock_timestamp() WHERE id=$1', [device.id])
      await f.locker.query('COMMIT')
      await rejected
      assert.equal(await f.fixture.voiceDeviceCredential.count({ where: { installationId: device.id } }), 1)
      const original = await f.fixture.voiceDeviceCredential.findUniqueOrThrow({ where: { id: old.credential.id } })
      assert.equal(original.revokedAt, null)
      await assert.rejects(f.admitVoice(old.token))
    })
    await t.test('original SID, generation and source epoch retirement cannot borrow another live source', async () => {
      const old = await f.mint(installation.id), count = await rowCount()
      for (const mutation of ['revoked_at=clock_timestamp()', 'scope_generation=1']) {
        await f.offline.query(`UPDATE public.auth_sessions SET ${mutation} WHERE id=$1`, [f.owner.sid])
        try {
          await assert.rejects(f.rotate(old.token, old.credential))
          assert.ok(await f.admitSession(f.replacement.token))
        }
        finally { await f.offline.query('UPDATE public.auth_sessions SET revoked_at=NULL,scope_generation=0 WHERE id=$1',
          [f.owner.sid]) }
      }
      await f.offline.query('UPDATE security.session_authority_bindings SET uoa_token_version=8 WHERE session_id=$1',
        [f.owner.sid])
      try { await assert.rejects(f.rotate(old.token, old.credential)) }
      finally { await f.offline.query('UPDATE security.session_authority_bindings SET uoa_token_version=7 WHERE session_id=$1',
        [f.owner.sid]) }
      assert.equal(await rowCount(), count)
    })
    await t.test('source retirement during issuer revalidation leaves no replacement effect', async () => {
      const old = await f.mint(installation.id), count = await rowCount()
      f.setMembershipHook(async () => {
        const rows = await f.offline.query('SELECT id FROM security.voice_rotation_intents WHERE credential_id=$1',
          [old.credential.id])
        if (rows.rowCount) await f.offline.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1',
          [f.owner.sid])
      })
      try { await assert.rejects(f.rotate(old.token, old.credential)) }
      finally {
        f.setMembershipHook()
        await f.offline.query('UPDATE public.auth_sessions SET revoked_at=NULL WHERE id=$1', [f.owner.sid])
      }
      assert.equal(await rowCount(), count)
      const original = await f.fixture.voiceDeviceCredential.findUniqueOrThrow({ where: { id: old.credential.id } })
      assert.equal(original.revokedAt, null)
    })
    await t.test('DB-clock expiry while the original transaction holds its issuer rolls renewal back at commit', async () => {
      const old = await f.mint(installation.id), count = await rowCount()
      const expiry = (await f.offline.query(`UPDATE security.session_authority_bindings
        SET expires_at=clock_timestamp()+interval '4 seconds' WHERE session_id=$1 RETURNING expires_at`,
      [f.owner.sid])).rows[0].expires_at
      assert.ok(expiry instanceof Date)
      let held = false
      f.setMembershipHook(async () => {
        if (currentAdmittedTeamScope()?.authorityKind !== 'human_session') return
        held = true
        await f.observeExpiry(expiry)
      })
      try { await assert.rejects(f.rotate(old.token, old.credential)); assert.equal(held, true) }
      finally {
        f.setMembershipHook()
        await f.offline.query(`UPDATE security.session_authority_bindings SET expires_at=clock_timestamp()+interval '1 hour'
          WHERE session_id=$1`, [f.owner.sid])
      }
      assert.equal(await rowCount(), count)
      const original = await f.fixture.voiceDeviceCredential.findUniqueOrThrow({ where: { id: old.credential.id } })
      assert.equal(original.revokedAt, null)
    })
    await t.test('actual HTTP enrollment and native refresh use real original auth and compiled BOOT rate counters',
      async () => {
        const boot = await createOriginalApiBootFixture()
        const config = loadConfig({ cwd: import.meta.dirname, env: { NESSIE_MODE: 'local' }, argv: [] })
        const rateLimiter = createRateLimiter(f.prisma, { error: () => {} }, boot.counter)
        const authenticateRequest = createRequestAdmission({ authSecret: f.authSecret, config, prisma: f.prisma,
          getAuthorizationToken, admissionDependencies: f.dependencies })
        const app = Fastify()
        registerGlobalAuthHook(app, { authenticateRequest, config, prisma: f.prisma, rateLimiter,
          credentialAdmissionDependencies: f.dependencies })
        registerVoiceEnrolmentRoutes(app, { prisma: f.prisma, authAdmissionDependencies: f.dependencies,
          requireActorContext: (request, reply) => {
            if (request.actorContext) return request.actorContext
            sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
            return null
          } })
        app.post('/api/threads/:id/messages', async () => ({ reached: true }))
        await app.ready()
        try {
          const provision = await app.inject({ method: 'POST', url: '/api/voice/device-token',
            headers: { authorization: `Bearer ${f.owner.token}` }, payload: { installationId: installation.id } })
          assert.equal(provision.statusCode, 201, provision.body)
          const old = provision.json().data
          assert.equal(old.teamId, f.owner.team.id); assert.equal(old.selectionGeneration, '0')
          const refreshed = await app.inject({ method: 'POST', url: '/api/voice/device-token/refresh',
            headers: { authorization: `Bearer ${old.token}` } })
          assert.equal(refreshed.statusCode, 201, refreshed.body)
          assert.equal(refreshed.json().data.teamId, old.teamId)
          assert.equal(refreshed.json().data.selectionGeneration, old.selectionGeneration)
          for (const url of ['/api/voice/device-token', `/api/threads/${randomUUID()}/messages`]) {
            const refused = await app.inject({ method: 'POST', url,
              headers: { authorization: `Bearer ${refreshed.json().data.token}` }, payload: {} })
            assert.equal(refused.statusCode, 403)
            assert.equal(refused.json().error.code, 'VOICE_CREDENTIAL_OUT_OF_SCOPE')
          }
          const oldRefused = await app.inject({ method: 'POST', url: '/api/voice/device-token/refresh',
            headers: { authorization: `Bearer ${old.token}` } })
          assert.equal(oldRefused.statusCode, 401)
          const revoke = await app.inject({ method: 'DELETE', url: `/api/voice/installations/${installation.id}`,
            headers: { authorization: `Bearer ${f.owner.token}` } })
          assert.equal(revoke.statusCode, 204)
          const revoked = await app.inject({ method: 'POST', url: '/api/voice/device-token/refresh',
            headers: { authorization: `Bearer ${refreshed.json().data.token}` } })
          assert.equal(revoked.statusCode, 401)
        } finally { await app.close() }
      })
  } finally { await f.close() }
})

test('explicit no-IdP native enrollment and renewal use the exact local original source', async () => {
  const f = await createOriginalVoiceFixture(true)
  try {
    const device = await f.register(), old = await f.mint(device.id)
    const next = await f.rotate(old.token, old.credential)
    const admitted = await f.admitVoice(next.token)
    assert.equal(admitted.authority.uoaIdentity, null)
    assert.equal(admitted.authority.organizationRole, 'owner')
    assert.equal(admitted.credential.teamId, f.owner.team.id)
    assert.equal(next.credential.sessionId, f.owner.sid)
    await assert.rejects(f.admitVoice(old.token))
  } finally { await f.close() }
})
