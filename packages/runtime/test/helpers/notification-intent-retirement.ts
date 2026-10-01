import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import type { TestContext } from 'node:test'
import { Client } from 'pg'

import { requireAdmittedTeamScope } from '@nessie/db'
import { materializeOriginalNotificationIntent, readCurrentTeamNotificationRecipient,
  recheckCurrentTeamNotificationRecipient, retireOriginalNotificationEndpoint,
  runWithCurrentTeamNotificationRecipient } from '@nessie/runtime'
import type { NotificationIntentFixture } from './notification-intent-fixture.js'

export const notificationEffects = async (f: NotificationIntentFixture, intentId: string) => {
  const parent = (await f.offline.query<{ kind: string; parent_id: string; state: string }>(
    'SELECT kind,parent_id,state FROM security.notification_intents WHERE id=$1', [intentId])).rows[0]!
  return {
  alerts: await f.fixture.userAlert.count({ where: { organizationId: f.org.id,
    eventKey: { startsWith: `notification:${parent.kind}:${parent.parent_id}:` } } }),
  effects: Number((await f.offline.query('SELECT count(*) AS n FROM security.notification_intent_effects WHERE intent_id=$1',
    [intentId])).rows[0].n),
  state: parent.state,
  }
}
export const waitForNotificationLock = async (query: string) => {
  const witness = new Client(process.env.MIGRATION_DATABASE_URL)
  await witness.connect()
  try {
    const deadline = Date.now() + 4_000
    while (Date.now() < deadline) {
      if ((await witness.query(`SELECT EXISTS(SELECT 1 FROM pg_stat_activity
        WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE $1) AS held`, [query])).rows[0].held) return
      await delay(20)
    }
    assert.fail('The actual original source lock was not observed.')
  } finally { await witness.end() }
}

export const proveNotificationRetirement = async (t: TestContext, f: NotificationIntentFixture) => {
  for (const endpointKind of ['native', 'web'] as const) {
    await t.test(`${endpointKind} own retire uses a newer tombstone; old issuance cannot remint and a new original SID can register`, async () => {
      const initial = await f.register(f.recipient, endpointKind)
      assert.equal(await f.issuance(f.recipient), initial.pv)
      const retired = await f.runAs(f.recipient, () => f.db.$transaction((tx) =>
        retireOriginalNotificationEndpoint(tx, { endpointKind, endpointId: initial.endpointId })))
      assert.ok(BigInt(retired.pushRegistrationVersion) > initial.pv)
      assert.equal(await f.issuance(f.recipient), initial.pv)
      await assert.rejects(f.register(f.recipient, endpointKind,
        endpointKind === 'native' ? initial.endpointId : undefined, initial.route))
      const successor = await f.establish('successor', f.teams[0]!, f.recipient.user)
      const replacement = await f.register(successor, endpointKind,
        endpointKind === 'native' ? initial.endpointId : undefined, initial.route, initial.ownershipProof)
      assert.ok(replacement.pv > BigInt(retired.pushRegistrationVersion))
      await assert.rejects(f.register(f.recipient, endpointKind, replacement.endpointId, initial.route))
    })
  }
  await t.test('two genuine original SIDs serialize a public endpoint write and retirement without a private-route deadlock', async () => {
    const first = await f.register(f.recipient, 'native')
    const successor = await f.establish('concurrent-successor', f.teams[0]!, f.recipient.user)
    const pv = await f.issuance(successor)
    let release!: () => void, entered!: () => void
    const held = new Promise<void>((done) => { release = done }), staged = new Promise<void>((done) => { entered = done })
    const binding = f.runAs(successor, () => f.db.$transaction(async (tx) => {
      await tx.deviceToken.update({ where: { id: first.endpointId }, data: { registrationVersion: pv, lastSeenAt: new Date() } })
      entered(); await held
      const { bindOriginalNotificationEndpoint } = await import('@nessie/runtime')
      return bindOriginalNotificationEndpoint(tx, { endpointKind: 'native', endpointId: first.endpointId })
    }))
    await staged
    const retiring = f.runAs(f.recipient, () => f.db.$transaction((tx) =>
      retireOriginalNotificationEndpoint(tx, { endpointKind: 'native', endpointId: first.endpointId })))
    try {
      await waitForNotificationLock('%retire_original_notification_endpoint%')
      release()
      assert.equal((await binding).registered, true)
      assert.equal((await retiring).retired, true)
    } finally { release(); await Promise.allSettled([binding, retiring]) }
  })
  await t.test('an older live web SID cannot replace a newer route after waiting on its actual endpoint write', async () => {
    const first = await f.register(f.recipient)
    const successor = await f.establish('web-successor', f.teams[0]!, f.recipient.user)
    await f.issuance(successor)
    let entered!: () => void, release!: () => void
    const staged = new Promise<void>((done) => { entered = done }), held = new Promise<void>((done) => { release = done })
    const newer = f.runAs(successor, () => f.db.$transaction(async (tx) => {
      await tx.webPushSubscription.update({ where: { id: first.endpointId }, data: { lastSeenAt: new Date() } })
      const { bindOriginalNotificationEndpoint } = await import('@nessie/runtime')
      const bound = await bindOriginalNotificationEndpoint(tx, { endpointKind: 'web', endpointId: first.endpointId })
      entered(); await held
      return bound
    }))
    await staged
    const older = f.register(f.recipient, 'web', first.endpointId)
    const refused = assert.rejects(older)
    try {
      await waitForNotificationLock('%web_push_subscriptions%')
      release(); await newer; await refused
      assert.equal((await f.offline.query('SELECT session_id FROM security.notification_endpoint_routes WHERE endpoint_id=$1',
        [first.endpointId])).rows[0].session_id, successor.sid)
    } finally { release(); await Promise.allSettled([newer, older]) }
  })
  await t.test('same-person A to B enrollment uses the same real web endpoint and native installation proof', async () => {
    for (const kind of ['native', 'web'] as const) {
      const a = await f.register(f.recipient, kind)
      const b = await f.establish(`team-b-${kind}`, f.teams[1]!, f.recipient.user)
      const changed = await f.register(b, kind, undefined, a.route, a.ownershipProof)
      assert.equal(changed.endpointId, a.endpointId, 'The actual unique installation must be updated, not duplicated.')
      assert.ok(changed.pv > a.pv)
      assert.equal((await f.offline.query('SELECT team_id,session_id FROM security.push_registration_bindings WHERE endpoint_id=$1',
        [a.endpointId])).rows[0].team_id, f.teams[1]!.id)
      await assert.rejects(f.register(f.recipient, kind, a.endpointId, a.route, a.ownershipProof))
      await f.runAs(b, () => f.db.$transaction((tx) => retireOriginalNotificationEndpoint(tx,
        { endpointKind: kind, endpointId: a.endpointId })))
    }
    // This recipient is now registered only in the sibling. No effect in A
    // can adopt that genuine B SID, family or installation selection.
    await f.clearRegistrations()
    const siblingOnly = await f.establish('sibling-only', f.teams[1]!, f.recipient.user)
    const siblingEndpoint = await f.register(siblingOnly)
    const prepared = await f.prepare('mention')
    assert.deepEqual(prepared.result, { preparedRecipientUserIds: [], unavailableRecipientUserIds: [f.recipient.userId] })
    assert.equal(await f.run(() => readCurrentTeamNotificationRecipient(f.recipient.userId)), null)
    await f.runAs(siblingOnly, () => f.db.$transaction((tx) => retireOriginalNotificationEndpoint(tx,
      { endpointKind: 'web', endpointId: siblingEndpoint.endpointId })))
  })
  await t.test('an original queued intent refuses a replacement registration instead of adopting its successor', async () => {
    const registration = await f.registerOnly()
    const prepared = await f.prepare('mention'), job = await f.jobFor(prepared.input)
    await f.register(f.recipient, 'web', registration.endpointId)
    await assert.rejects(f.runNotificationIntent(job.id, async () => {
      const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
      assert.ok(recipient)
      await runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async () => {
        await materializeOriginalNotificationIntent()
      }))
    }))
    assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 0, effects: 0, state: 'prepared' })
  })
  await t.test(f.local ? 'a local role transition winning its native lock denies the captured recipient'
    : 'recipient UOA role retirement after staging effects rolls back the private alert', async () => {
    await f.registerOnly()
    const prepared = await f.prepare('approval_requested'), job = await f.jobFor(prepared.input)
    let staged = false
    const body = async () => {
      const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
      assert.ok(recipient)
      if (f.local) {
        await f.offline.query('BEGIN')
        await f.offline.query("UPDATE public.organization_members SET role='member' WHERE organization_id=$1 AND user_id=$2",
          [f.org.id, f.recipient.userId])
        const writing = runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async () => {
          await materializeOriginalNotificationIntent()
        }))
        const refusal = assert.rejects(writing)
        try {
          await waitForNotificationLock('%auth_begin_purpose_capability%')
          await f.offline.query('COMMIT'); await refusal
        } finally { await f.offline.query('ROLLBACK'); await Promise.allSettled([writing]) }
        staged = true
        return
      }
      await runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async () => {
        await materializeOriginalNotificationIntent()
        staged = true
        f.setRecipientRole('member')
        await recheckCurrentTeamNotificationRecipient()
      }))
    }
    if (f.local) await f.runNotificationIntent(job.id, body)
    else await assert.rejects(f.runNotificationIntent(job.id, body))
    assert.equal(staged, true, 'The genuine role retirement gate must be reached, not a setup refusal.')
    f.setRecipientRole('admin')
    if (f.local) await f.fixture.organizationMember.update({ where: { organizationId_userId: {
      organizationId: f.org.id, userId: f.recipient.userId } }, data: { role: 'admin' } })
    assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 0, effects: 0, state: 'prepared' })
  })
  await t.test('native receipt expiry after the final application check rolls every effect back at COMMIT', async () => {
    await f.registerOnly()
    const prepared = await f.prepare('mention'), job = await f.jobFor(prepared.input)
    let staged = false
    await assert.rejects(f.runNotificationIntent(job.id, async () => {
      const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
      assert.ok(recipient)
      const source = requireAdmittedTeamScope().authorityRef
      await f.offline.query(`UPDATE security.${f.local ? 'local_notification_receipts' : 'uoa_family_use_receipts'}
        SET expires_at=clock_timestamp()+interval '2 seconds' WHERE organization_id=$1 AND user_id=$2
        AND request_control->>'authorityRef'=$3`, [f.org.id, f.recipient.userId, source])
      await runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async () => {
        await materializeOriginalNotificationIntent()
        await recheckCurrentTeamNotificationRecipient()
        staged = true
        await delay(2_200)
      }, { timeout: 8_000 }))
    }))
    assert.equal(staged, true, 'The alert must be staged and application rechecks pass before native COMMIT expiry.')
    assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 0, effects: 0, state: 'prepared' })
  })
  await t.test('an ancestor privacy transition that wins the canonical row lock leaves no recipient effect', async () => {
    await f.registerOnly()
    const prepared = await f.prepare('task_assigned'), job = await f.jobFor(prepared.input)
    const writer = f.runNotificationIntent(job.id, async () => {
      const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
      assert.ok(recipient)
      await f.offline.query('BEGIN')
      await f.offline.query("UPDATE public.agents SET visibility='private' WHERE id=$1", [f.agent.id])
      const producing = runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async () => {
        await materializeOriginalNotificationIntent()
      }))
      const refusal = assert.rejects(producing)
      try {
        await waitForNotificationLock('%materialize_original_notification_intent%')
        await f.offline.query('COMMIT')
        await refusal
      } finally { await f.offline.query('ROLLBACK'); await Promise.allSettled([producing]) }
    })
    await writer
    assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 0, effects: 0, state: 'prepared' })
    await f.fixture.agent.update({ where: { id: f.agent.id }, data: { visibility: 'team' } })
  })
  await t.test('retiring the captured original author before recipient effects cannot adopt another session', async () => {
    await f.registerOnly()
    const prepared = await f.prepare('mention'), job = await f.jobFor(prepared.input)
    let captured = false, entered = false
    try {
      await assert.rejects(f.runNotificationIntent(job.id, async () => {
        const recipient = await readCurrentTeamNotificationRecipient(f.recipient.userId)
        assert.ok(recipient)
        captured = true
        await f.fixture.authSession.update({ where: { id: f.author.sid }, data: { revokedAt: new Date() } })
        await runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async () => {
          entered = true
          await materializeOriginalNotificationIntent()
        }))
      }))
      assert.equal(captured, true, 'The genuine original recipient must be captured before author retirement.')
      assert.equal(entered, false, 'The original author recheck must deny entry, before any effect.')
      assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 0, effects: 0, state: 'prepared' })
    } finally {
      await f.fixture.authSession.update({ where: { id: f.author.sid }, data: { revokedAt: null } })
    }
  })
  for (const retirement of ['session', 'scope_generation', 'family'] as const) {
    await t.test(`the original queued recipient ${retirement} retirement never adopts another source`, async () => {
      await f.registerOnly()
      const prepared = await f.prepare('mention'), job = await f.jobFor(prepared.input)
      if (retirement === 'session') await f.fixture.authSession.update({ where: { id: f.recipient.sid }, data: { revokedAt: new Date() } })
      if (retirement === 'scope_generation') await f.fixture.authSession.update({ where: { id: f.recipient.sid }, data: { scopeGeneration: 1n } })
      if (retirement === 'family') await f.fixture.refreshToken.updateMany({ where: { familyId: f.recipient.familyId }, data: { revokedAt: new Date() } })
      try {
        await f.runNotificationIntent(job.id, async () => {
          assert.equal(await readCurrentTeamNotificationRecipient(f.recipient.userId), null)
        })
        assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 0, effects: 0, state: 'prepared' })
      } finally {
        await f.fixture.authSession.update({ where: { id: f.recipient.sid }, data: { revokedAt: null, scopeGeneration: 0n } })
        await f.fixture.refreshToken.updateMany({ where: { familyId: f.recipient.familyId }, data: { revokedAt: null } })
      }
    })
  }
}
