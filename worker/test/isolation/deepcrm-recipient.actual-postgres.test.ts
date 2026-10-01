import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { Client } from 'pg'

import { TeamScopeError } from '@nessie/db'
import { assertCurrentTeamNotificationRecipient, currentTeamAuthority,
  readCurrentTeamNotificationRecipient, runWithCurrentTeamNotificationRecipient,
  recheckCurrentTeamNotificationRecipient } from '@nessie/runtime'
import { announceDeepCrmToolsSynced, deepCrmToolsChangedAlertKey,
  publishDeepCrmProductUpdated } from '../../../packages/mcp-manage/src/deepcrm-announce.js'
import { notificationWorkerFixture } from '../helpers/notification-worker-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const environmentKeys = ['UOA_DOMAIN', 'UOA_CONFIG_URL', 'UOA_CONFIG_JWT_KID',
  'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CLIENT_SECRET', 'UOA_BASE_URL'] as const

test('DeepCRM writes only registered original Team administrators and serializes native retirement',
  { timeout: 180_000 }, async (t) => {
    let recipientReads = 0
    type HeldCheck = { userId: string; subject: string; armed: boolean;
      reached: ReturnType<typeof deferred>; release: ReturnType<typeof deferred> }
    let hold: HeldCheck | null = null
    const releaseHeld = () => { hold?.release.resolve() }
    const f = await notificationWorkerFixture({ beforeUoaRequest: async (request, init) => {
      if (!hold || new URL(String(request)).pathname !== '/org/me') return
      if (!hold.armed) {
        try { assertCurrentTeamNotificationRecipient() } catch { return }
        if (currentTeamAuthority()?.scope.principalId !== hold.userId) return
        hold.armed = true
      }
      // Harness correlation only: this is the actual outgoing assertion, not
      // an admission. Occupied native source locks require detached UOA reads.
      const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')
      assert.ok(assertion)
      const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString()) as { sub: string }
      if (claims.sub !== hold.subject) return
      // Fixed writer: own role read, pre-INSERT guard, post-INSERT guard. Hold
      // the real network recheck while the restricted transaction is still open.
      if (++recipientReads === 3) { hold.reached.resolve(); await hold.release.promise }
    } })
    const savedEnvironment = new Map(environmentKeys.map((key) => [key, process.env[key]]))
    Object.assign(process.env, { UOA_DOMAIN: f.settings.sourceDomain, UOA_CONFIG_URL: f.settings.configUrl,
      UOA_CONFIG_JWT_KID: f.settings.kid, UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(f.settings.privateKeyPem).toString('base64'),
      UOA_CLIENT_SECRET: f.settings.clientSecret, UOA_BASE_URL: f.settings.authBaseUrl })
    let roster = [f.recipient]
    const directoryDeps = { ...f.deps, fetchImpl: async (request: unknown, init?: RequestInit) => {
      const url = new URL(String(request))
      if (url.pathname === `/org/organisations/${f.org.externalOrgId}/teams/${f.teams[0]!.externalTeamId}/members`) {
        assert.equal(url.searchParams.get('status'), 'ACTIVE')
        assert.ok(new Headers(init?.headers).get('x-uoa-subject-assertion'))
        return Response.json({ data: roster.map((person) => ({ subject: person.subject,
          teamId: f.teams[0]!.externalTeamId, teamRole: 'member', status: 'ACTIVE',
          identity: { displayName: 'Live administrator' } })), meta: { hasMore: false } })
      }
      return f.deps.fetchImpl(request, init)
    } }
    const scope = { organizationId: f.org.id, teamId: f.teams[0]!.id }
    const announce = (etag: string) => announceDeepCrmToolsSynced({ prisma: f.prisma, directoryDeps }, {
      ...scope, toolListEtag: etag, toolsNeedingGrant: ['explicit-fixture-tool'], now: new Date(),
    })
    const count = (etag: string) => f.fixture.userAlert.count({ where: { ...scope,
      eventKey: deepCrmToolsChangedAlertKey(scope.teamId, etag) } })
    try {
      await f.run(() => f.db.productTeamEnablement.create({ data: { ...scope, productSlug: 'deep-crm',
        enabled: true, configuredByUserId: f.author.userId } }))
      await t.test('fixed recheck is unavailable outside an authentic registered recipient callback', async () => {
        await assert.rejects(recheckCurrentTeamNotificationRecipient(), TeamScopeError)
        await f.runJob(() => assert.rejects(recheckCurrentTeamNotificationRecipient(), TeamScopeError))
      })
      await t.test('registered admin and owner are independently admitted and duplicate builds create one row', async () => {
        for (const role of ['admin', 'owner']) {
          f.setRecipientRole(role)
          const etag = randomUUID()
          await f.runJob(async () => {
            assert.equal((await announce(etag)).alerted, 1)
            assert.equal((await announce(etag)).alerted, 0)
          })
          const alerts = await f.fixture.userAlert.findMany({ where: { ...scope,
            eventKey: deepCrmToolsChangedAlertKey(scope.teamId, etag) } })
          assert.equal(alerts.length, 1)
          assert.equal(alerts[0]!.userId, f.recipient.userId)
          assert.equal(alerts[0]!.teamId, scope.teamId)
        }
        f.setRecipientRole('admin')
      })
      await t.test('unregistered member and registered same-org sibling cannot inherit author management', async () => {
        const missing = await f.establish('deepcrm-unregistered')
        const sibling = await f.establish('deepcrm-sibling', f.teams[1]!)
        await f.register(sibling)
        for (const people of [[missing], [sibling], [f.recipient]]) {
          roster = people
          if (people[0] === f.recipient) f.setRecipientRole('member')
          const etag = randomUUID()
          await f.runJob(async () => assert.equal((await announce(etag)).alerted, 0))
          assert.equal(await count(etag), 0)
        }
        roster = [f.recipient]; f.setRecipientRole('admin')
      })
      await t.test('a changed original recipient role cannot promote an already captured projection', async () => {
        await f.runJob(async () => {
          f.setRecipientRole('member')
          const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
          assert.ok(recipient)
          f.setRecipientRole('admin')
          await assert.rejects(runWithCurrentTeamNotificationRecipient(recipient, async () => {
            assert.fail('A later role cannot adopt this captured projection.')
          }), TeamScopeError)
        })
      })
      await t.test('the unchanged product payload publishes only for its original admitted Team', async () => {
        const frames: unknown[] = []
        const realtime = { publishWs: async (scopes: unknown, input: unknown) => { frames.push({ scopes, input }) } }
        await f.runJob(async () => {
          await publishDeepCrmProductUpdated(realtime, scope)
          await assert.rejects(publishDeepCrmProductUpdated(realtime, {
            ...scope, teamId: f.teams[1]!.id,
          }), TeamScopeError)
        })
        assert.deepEqual(frames, [{ scopes: [{ kind: 'organization', organizationId: f.org.id }],
          input: { event: 'integration.product.updated', data: { productSlug: 'deep-crm', teamId: scope.teamId } } }])
      })
      for (const retirement of ['role', 'recipient_session', 'recipient_generation', 'author_receipt'] as const) {
        await t.test(retirement === 'role' ? 'held post-INSERT original UOA role retirement rolls back the alert'
          : `native ${retirement} retirement waits for the original producer commit`, async () => {
          const person = await f.establish(`deepcrm-held-${retirement}`)
          await f.register(person); roster = [person]; f.setRecipientRole('admin')
          const reached = deferred(), release = deferred(), etag = randomUUID()
          hold = { userId: person.userId, subject: person.subject, armed: false, reached, release }; recipientReads = 0
          let originalJobId = ''
          let writer: Client | undefined, mutation: Promise<unknown> | undefined
          const work = f.runJob(async (jobId) => { originalJobId = jobId; return announce(etag) })
          const settled = work.then((result) => result.alerted, () => 0)
          try {
            await Promise.race([reached.promise, work.then(() => {
              throw new Error('The actual post-INSERT original recheck was not held.')
            })])
            assert.equal(await count(etag), 0, 'The held row must still be uncommitted.')
            if (retirement === 'role') f.setRecipientRole('member')
            if (retirement !== 'role') {
              writer = new Client(process.env.MIGRATION_DATABASE_URL)
              await writer.connect()
              const { rows } = await writer.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')
              assert.equal(rows.length, 1)
              const pid = rows[0]!.pid
              const sql = retirement === 'recipient_session'
                ? 'UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1'
                : retirement === 'recipient_generation'
                  ? 'UPDATE public.auth_sessions SET scope_generation=scope_generation+1 WHERE id=$1'
                  : `UPDATE security.job_claim_receipts SET settled_at=clock_timestamp()
                    WHERE queue_job_id=$1 AND organization_id=$2 AND settled_at IS NULL`
              const values = retirement === 'author_receipt' ? [originalJobId, f.org.id] : [person.sid]
              mutation = writer.query(sql, values).then((result) => assert.equal(result.rowCount, 1))
              void mutation.catch(() => {})
              let blocked = false
              for (let attempt = 0; attempt < 80; attempt += 1) {
                blocked = (await f.offline.query<{ blocked: boolean }>(
                  `SELECT wait_event_type='Lock' AS blocked FROM pg_stat_activity WHERE pid=$1`, [pid],
                )).rows[0]?.blocked === true
                if (blocked) break
                await delay(25)
              }
              assert.ok(blocked, 'The actual original source mutation must wait on the producer lock.')
            }
          } finally {
            release.resolve(); hold = null
            try { await settled; await mutation } finally { await writer?.end() }
          }
          const result = await settled
          await mutation
          if (retirement === 'role') assert.equal(result, 0)
          assert.equal(await count(etag), retirement === 'role' ? 0 : 1,
            'Only a producer owning the original locks may commit before the waiting revocation.')
          roster = [f.recipient]; f.setRecipientRole('admin')
        })
      }
    } finally {
      releaseHeld()
      for (const [key, value] of savedEnvironment) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await f.fixture.productTeamEnablement.deleteMany({ where: scope })
      await f.close()
    }
  })
