import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Client } from 'pg'

import { TeamScopeError } from '@nessie/db'
import { consumeOriginalNotificationProducer, recheckCurrentTeamNotificationRecipient,
  runWithCurrentTeamNotificationRecipient, type CurrentTeamNotificationRecipient } from '@nessie/runtime'
import { notificationRecipientFixture } from './helpers/notification-recipient-fixture.js'

type Fixture = Awaited<ReturnType<typeof notificationRecipientFixture>>
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const delay = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms) })
const usingFixture = async (body: (f: Fixture) => Promise<void>) => {
  const f = await notificationRecipientFixture()
  try { await body(f) } finally {
    await f.fixture.realtimeEvent.deleteMany({ where: { organizationId: f.org.id } })
    await f.fixture.userAlert.deleteMany({ where: { organizationId: f.org.id } })
    await f.fixture.budgetAlert.deleteMany({ where: { organizationId: f.org.id } })
    await f.close()
  }
}
const capture = async (f: Fixture) => {
  const projection = await f.run(() => f.relay.readCurrentTeamNotificationRecipient(f.recipient.userId))
  assert.ok(projection, 'The positive producer requires a real consumed AUTH212 family receipt.')
  return projection
}
const produce = async (f: Fixture, projection: CurrentTeamNotificationRecipient, after?: () => Promise<void>) =>
  f.run(() => runWithCurrentTeamNotificationRecipient(projection, () => f.db.$transaction(async (tx) => {
    await consumeOriginalNotificationProducer().catch((error: unknown) => {
      throw new Error('The genuine original producer permit failed.', { cause: error })
    })
    const marker = await tx.budgetAlert.create({ data: { organizationId: f.org.id, scopeType: 'team',
      scopeId: f.teams[0]!.id, period: 'monthly', periodStart: new Date('2026-09-01'),
      kind: 'threshold', percentUsed: 85 } }).catch((error: unknown) => {
      throw new Error('The native budget source failed.', { cause: error })
    })
    const alert = await tx.userAlert.create({ data: { organizationId: f.org.id, userId: f.recipient.userId,
      kind: 'budget_alert', budgetAlertId: marker.id, eventKey: randomUUID() } }).catch((error: unknown) => {
      throw new Error('The native private alert failed.', { cause: error })
    })
    const event = await tx.realtimeEvent.create({ data: { organizationId: f.org.id,
      recipientUserId: f.recipient.userId, eventType: 'alert.read', payload: {
        message: { event: 'alert.read', data: { userId: f.recipient.userId, alertIds: [alert.id],
          readAt: new Date().toISOString() } }, scopes: [{ kind: 'user', userId: f.recipient.userId }],
      }, idempotencyKey: randomUUID() } }).catch((error: unknown) => {
      throw new Error('The native private outbox failed.', { cause: error })
    })
    await recheckCurrentTeamNotificationRecipient()
    await after?.()
    return { alert, event }
  })))
const effects = async (f: Fixture) => ({
  alerts: await f.fixture.userAlert.count({ where: { organizationId: f.org.id } }),
  events: await f.fixture.realtimeEvent.count({ where: { organizationId: f.org.id } }),
  permits: Number((await f.offline.query('SELECT count(*) AS n FROM security.notification_producer_commits WHERE organization_id=$1',
    [f.org.id])).rows[0].n),
})
const waitForLock = async (witness: Client, pattern: string) => {
  const deadline = Date.now() + 4_000
  while (Date.now() < deadline) {
    const result = await witness.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
      WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1) AS waiting`, [pattern])
    if (result.rows[0].waiting === true) return
    await delay(25)
  }
  assert.fail('The actual original-source row lock was not observed.')
}

test('one original notification transaction serializes recipient content against both original sources', async (t) => {
  await t.test('no admission, author-only transaction and a callback without an explicit unit cannot consume', () =>
    usingFixture(async (f) => {
      await assert.rejects(consumeOriginalNotificationProducer(), TeamScopeError)
      await f.run(() => f.db.$transaction(async () => {
        await assert.rejects(consumeOriginalNotificationProducer(), TeamScopeError)
      }))
      const projection = await capture(f)
      await f.run(() => runWithCurrentTeamNotificationRecipient(projection, async () => {
        await assert.rejects(consumeOriginalNotificationProducer(), TeamScopeError)
      }))
      assert.deepEqual(await effects(f), { alerts: 0, events: 0, permits: 0 })
    }))
  await t.test('the actual original recipient commits its own alert and private outbox once; another xid cannot reuse it', () =>
    usingFixture(async (f) => {
      const projection = await capture(f)
      assert.deepEqual(Reflect.ownKeys(projection).sort(), ['authority', 'preferences', 'scope'])
      const written = await produce(f, projection)
      assert.equal(written.alert.teamId, f.teams[0]!.id)
      assert.equal(written.alert.userId, f.recipient.userId)
      assert.equal(written.event.teamId, f.teams[0]!.id)
      assert.equal(written.event.recipientUserId, f.recipient.userId)
      assert.deepEqual(await effects(f), { alerts: 1, events: 1, permits: 1 })
      assert.equal(await f.run(() => f.db.userAlert.findUnique({ where: { id: written.alert.id } })), null)
      assert.equal(await f.run(() => f.db.realtimeEvent.findUnique({ where: { id: written.event.id } })), null)
      assert.equal((await f.run(() => f.db.userAlert.updateMany({ where: { id: written.alert.id },
        data: { readAt: new Date() } }))).count, 0)
      assert.equal((await f.run(() => f.db.userAlert.deleteMany({ where: { id: written.alert.id } }))).count, 0)
      await f.run(() => runWithCurrentTeamNotificationRecipient(projection, async () => {
        assert.ok(await f.db.userAlert.findUnique({ where: { id: written.alert.id } }))
        assert.ok(await f.db.realtimeEvent.findUnique({ where: { id: written.event.id } }))
      }))
      const sibling = await f.establish('same-person-sibling', f.teams[1]!,
        { id: f.recipient.userId, uoaSub: f.recipient.subject })
      assert.equal(await f.runAs(sibling, () => f.db.userAlert.findUnique({ where: { id: written.alert.id } })), null)
      assert.equal(await f.runAs(sibling,
        () => f.db.realtimeEvent.findUnique({ where: { id: written.event.id } })), null)
      await assert.rejects(produce(f, projection))
      assert.deepEqual(await effects(f), { alerts: 1, events: 1, permits: 1 })
    }))
  for (const [label, mutation] of [
    ['sender logout', (f: Fixture) => f.offline.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.author.sid])],
    ['recipient Team selection', (f: Fixture) => f.offline.query('UPDATE public.auth_sessions SET scope_generation=scope_generation+1,selected_team_id=$2 WHERE id=$1',
      [f.recipient.sid, f.teams[1]!.id])],
    ['original registration handoff', (f: Fixture) => f.offline.query('UPDATE security.push_registration_bindings SET handoff_generation=handoff_generation+1 WHERE user_id=$1',
      [f.recipient.userId])],
    ['original refresh-family head', (f: Fixture) => f.offline.query('UPDATE public.uoa_session_credentials SET generation=generation+1 WHERE family_id=$1', [f.recipient.familyId])],
  ] as const) {
    await t.test(`${label} that wins its real row lock leaves no alert, outbox or permit`, () => usingFixture(async (f) => {
      const projection = await capture(f)
      const witness = new Client(process.env.MIGRATION_DATABASE_URL)
      await witness.connect()
      await f.offline.query('BEGIN')
      try {
        await mutation(f)
        const writing = produce(f, projection)
        const refusal = assert.rejects(writing)
        await waitForLock(witness, '%capture_original_notification_commit%')
        await f.offline.query('COMMIT')
        await refusal
        assert.deepEqual(await effects(f), { alerts: 0, events: 0, permits: 0 })
      } finally { await f.offline.query('ROLLBACK'); await witness.end() }
    }))
  }
  await t.test('a producer that owns its source locks commits before the waiting original sender retirement', () =>
    usingFixture(async (f) => {
      const projection = await capture(f), staged = deferred(), release = deferred()
      const retiring = new Client(process.env.MIGRATION_DATABASE_URL)
      await retiring.connect()
      let retirement: Promise<unknown> | undefined, stageError: unknown
      const writing = produce(f, projection, async () => { staged.resolve(); await release.promise })
        .then(() => 'committed', (error: unknown) => {
          stageError = error; staged.resolve(); return 'retired-after-commit'
        })
      try {
        await staged.promise
        assert.ifError(stageError)
        retirement = retiring.query('UPDATE public.auth_sessions SET revoked_at=clock_timestamp() WHERE id=$1', [f.author.sid])
        await waitForLock(f.offline, 'UPDATE public.auth_sessions%')
        assert.deepEqual(await effects(f), { alerts: 0, events: 0, permits: 0 })
        release.resolve()
        await writing
        await retirement
        assert.deepEqual(await effects(f), { alerts: 1, events: 1, permits: 1 })
        await assert.rejects(produce(f, projection))
      } finally { release.resolve(); await writing; await retirement; await retiring.end() }
    }))
  await t.test('natural original-receipt expiry after the final application check rolls back every staged effect at COMMIT', () =>
    usingFixture(async (f) => {
      const projection = await capture(f)
      await f.offline.query(`UPDATE security.uoa_family_use_receipts SET expires_at=clock_timestamp()+interval '900 milliseconds'
        WHERE organization_id=$1 AND user_id=$2 AND purpose='push_recipient_personal_settings' AND consumed_at IS NOT NULL`,
      [f.org.id, f.recipient.userId])
      await assert.rejects(produce(f, projection, async () => { await delay(1_100) }))
      assert.deepEqual(await effects(f), { alerts: 0, events: 0, permits: 0 })
    }))
})
