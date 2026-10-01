import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Client } from 'pg'

import { prepareNotificationIntentsInTransaction } from '@nessie/db'
import { bindOriginalNotificationEndpoint, createApprovalUserAlerts, createMentionUserAlerts,
  currentTeamAuthority, materializeOriginalNotificationIntent,
  prepareOriginalNotificationIntents, readCurrentTeamNotificationRecipient, readOriginalNotificationIntent,
  runWithCurrentTeamNotificationRecipient } from '@nessie/runtime'
import { notificationIntentFixture, checkNotificationCatalogues } from './notification-intent-fixture.js'
import { notificationEffects, proveNotificationRetirement, waitForNotificationLock } from './notification-intent-retirement.js'

export const proveNotificationIntents = async (t: TestContext, mode: 'uoa' | 'local') => {
  const f = await notificationIntentFixture(mode)
  try {
    await t.test('all five native logins retain their closed catalogue and no serving metadata ledger grant', async () => {
      await checkNotificationCatalogues()
      const client = new Client(process.env.DATABASE_URL)
      await client.connect()
      try {
        for (const table of ['notification_intents', 'notification_parent_revisions', 'notification_endpoint_writes',
          'notification_endpoint_routes', 'notification_session_generations']) {
          await assert.rejects(client.query(`SELECT * FROM security.${table} LIMIT 1`), { code: '42501' })
        }
      } finally { await client.end() }
    })
    await t.test('an entitled recipient without an endpoint is explicit unavailable metadata; the author mutation succeeds', async () => {
      const created = await f.prepare('mention')
      assert.deepEqual(created.result, { preparedRecipientUserIds: [], unavailableRecipientUserIds: [f.recipient.userId] })
      assert.ok('messageId' in created.input)
      assert.ok(await f.fixture.message.findUnique({ where: { id: created.input.messageId } }))
      assert.equal(await f.fixture.queueJob.count({ where: { organizationId: f.org.id, topic: 'notification.materialize' } }), 0)
      assert.equal(await f.fixture.userAlert.count({ where: { organizationId: f.org.id, kind: 'mention' } }), 0)
    })
    await t.test('own native and web writes bind only in their actual original unit and stable server issuance', async () => {
      for (const kind of ['native', 'web'] as const) {
        const bound = await f.register(f.recipient, kind)
        assert.equal(bound.registered, true)
        assert.equal(await f.issuance(f.recipient), bound.pv)
        await assert.rejects(f.runAs(f.recipient, () => f.db.$transaction((tx) =>
          bindOriginalNotificationEndpoint(tx, { endpointKind: kind, endpointId: bound.endpointId }))))
      }
    })
    await t.test('parent mutation, native revision, intent and queue all roll back together', async () => {
      await f.registerOnly()
      let parentId = ''
      await assert.rejects(f.run(() => f.db.$transaction(async (tx) => {
        const input = await f.parent(tx, 'mention')
        assert.ok('messageId' in input); parentId = input.messageId
        assert.deepEqual(await prepareOriginalNotificationIntents(tx, input), {
          preparedRecipientUserIds: [f.recipient.userId], unavailableRecipientUserIds: [],
        })
        throw new Error('Actual parent transaction rollback sentinel')
      })), /Actual parent transaction rollback sentinel/)
      assert.equal(await f.fixture.message.findUnique({ where: { id: parentId } }), null)
      assert.equal((await f.offline.query('SELECT count(*) AS n FROM security.notification_parent_revisions WHERE root_id=$1',
        [parentId])).rows[0].n, '0')
      assert.equal((await f.offline.query('SELECT count(*) AS n FROM security.notification_intents WHERE parent_id=$1',
        [parentId])).rows[0].n, '0')
      assert.equal(await f.fixture.queueJob.count({ where: { organizationId: f.org.id, topic: 'notification.materialize' } }), 0)
    })
    await t.test('endpoint write and native binding roll back together', async () => {
      const id = randomUUID()
      await f.issuance(f.recipient)
      await assert.rejects(f.runAs(f.recipient, () => f.db.$transaction(async (tx) => {
        await tx.webPushSubscription.create({ data: { id, organizationId: f.org.id, userId: f.recipient.userId,
          endpoint: `https://rollback-notification.fixture/${id}`, p256dh: 'fixture-public', auth: 'fixture-auth' } })
        assert.equal((await bindOriginalNotificationEndpoint(tx, { endpointKind: 'web', endpointId: id })).registered, true)
        throw new Error('Actual endpoint rollback sentinel')
      })), /Actual endpoint rollback sentinel/)
      assert.equal(await f.fixture.webPushSubscription.findUnique({ where: { id } }), null)
      assert.equal((await f.offline.query('SELECT count(*) AS n FROM security.push_registration_bindings WHERE endpoint_id=$1',
        [id])).rows[0].n, '0')
      assert.equal((await f.offline.query('SELECT count(*) AS n FROM security.notification_endpoint_writes WHERE endpoint_id=$1',
        [id])).rows[0].n, '0')
    })
    await t.test('read-only old parent, another author, copied control and an unoccupied transaction cannot prepare', async () => {
      const old = await f.run(() => f.db.$transaction((tx) => f.parent(tx, 'mention')))
      await assert.rejects(f.run(() => f.db.$transaction((tx) => prepareOriginalNotificationIntents(tx, old))))
      await assert.rejects(f.run(() => prepareOriginalNotificationIntents(f.db, old)))
      await assert.rejects(f.run(() => f.db.$transaction(async (tx) => {
        const input = await f.parent(tx, 'mention')
        const copied = { ...currentTeamAuthority()!.control }
        await prepareNotificationIntentsInTransaction(copied, input)
      })))
      await assert.rejects(f.run(() => f.db.$transaction(async (tx) => {
        const message = await tx.message.create({ data: { ...f.own, threadId: f.thread.id, role: 'user',
          userId: f.recipient.userId, content: 'WRONG-AUTHOR-SENTINEL' } })
        await prepareOriginalNotificationIntents(tx, { kind: 'mention', messageId: message.id,
          recipientUserIds: [f.recipient.userId] })
      })))
      assert.equal(await f.fixture.queueJob.count({ where: { organizationId: f.org.id, topic: 'notification.materialize' } }), 0)
    })
    for (const kind of ['mention', 'announcement', 'approval_requested', 'knowledge_published', 'task_assigned'] as const) {
      await t.test(`${kind} commits one metadata intent and only its exact registered recipient creates the private alert`, async () => {
        await f.registerOnly()
        const prepared = await f.run(() => f.db.$transaction(async (tx) => {
          const input = await f.parent(tx, kind)
          const first = input.kind === 'mention'
            ? await createMentionUserAlerts(tx, { organizationId: f.org.id, messageId: input.messageId,
              channelId: f.channel.id, threadId: f.thread.id, actorUserId: f.author.userId,
              mentionedUserIds: [...input.recipientUserIds] })
            : input.kind === 'approval_requested'
              ? await createApprovalUserAlerts(tx, { organizationId: f.org.id, approvalId: input.approvalId,
                recipientUserIds: input.recipientUserIds })
              : await prepareOriginalNotificationIntents(tx, input)
          assert.deepEqual(await prepareOriginalNotificationIntents(tx, input), first)
          return { input, first }
        }))
        assert.deepEqual(prepared.first, { preparedRecipientUserIds: [f.recipient.userId], unavailableRecipientUserIds: [] })
        const job = await f.jobFor(prepared.input)
        const native = (await f.offline.query('SELECT parent_metadata,author_control FROM security.notification_intents WHERE id=$1',
          [job.intent_id])).rows[0]
        assert.equal(JSON.stringify(native).includes('PRIVATE-NOTIFICATION-'), false)
        const alertId = await f.runNotificationIntent(job.id, async () => {
          const target = await readOriginalNotificationIntent()
          assert.equal(target.intentId, job.intent_id); assert.equal(target.userId, f.recipient.userId)
          const recipient = await readCurrentTeamNotificationRecipient(target.userId)
          assert.ok(recipient, 'The actual original registered recipient must be admitted for a positive.')
          await assert.rejects(runWithCurrentTeamNotificationRecipient({ ...recipient }, async () => {
            assert.fail('A copied recipient must never enter the fixed consumer.')
          }))
          return runWithCurrentTeamNotificationRecipient(recipient, () => f.db.$transaction(async () => {
            const materialized = await materializeOriginalNotificationIntent()
            assert.equal(materialized.materialized, true)
            return materialized.alertId
          }))
        })
        assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 1, effects: 1, state: 'materialized' })
        const actual = await f.fixture.userAlert.findUniqueOrThrow({ where: { id: alertId } })
        assert.equal(actual.userId, f.recipient.userId); assert.equal(actual.teamId, f.own.teamId)
        assert.equal(await f.run(() => f.db.userAlert.findUnique({ where: { id: alertId } })), null)
        assert.ok(await f.runAs(f.recipient, () => f.db.userAlert.findUnique({ where: { id: alertId } })))
        const children = await f.fixture.queueJob.findMany({ where: { topic: 'attention.dispatch',
          payload: { path: ['alertId'], equals: alertId } } })
        assert.equal(children.length, 1)
        assert.equal(children[0]!.authorizerUserId, f.author.userId)
        assert.notEqual(children[0]!.sourceAuthorityRef, null)
      })
    }
    await t.test('another Team parent and a private non-member parent refuse without a recipient effect', async () => {
      const siblingProject = await f.fixture.project.create({ data: { organizationId: f.org.id,
        teamId: f.teams[1]!.id, isolationState: 'active', name: 'Sibling notification source' } })
      const siblingChannel = await f.fixture.channel.create({ data: { organizationId: f.org.id, teamId: f.teams[1]!.id,
        isolationState: 'active', projectId: siblingProject.id, label: 'Sibling', slug: randomUUID() } })
      const siblingThread = await f.fixture.thread.create({ data: { organizationId: f.org.id, teamId: f.teams[1]!.id,
        isolationState: 'active', channelId: siblingChannel.id } })
      const siblingMessage = await f.fixture.message.create({ data: { organizationId: f.org.id, teamId: f.teams[1]!.id,
        isolationState: 'active', threadId: siblingThread.id, role: 'user', content: 'SIBLING-PRIVATE-SENTINEL',
        userId: f.author.userId } })
      await assert.rejects(f.run(() => f.db.$transaction((tx) => prepareOriginalNotificationIntents(tx, {
        kind: 'mention', messageId: siblingMessage.id, recipientUserIds: [f.recipient.userId],
      }))))
      const privateChannel = await f.fixture.channel.create({ data: { ...f.own, projectId: f.project.id,
        label: 'Private', slug: randomUUID(), visibility: 'private' } })
      const privateThread = await f.fixture.thread.create({ data: { ...f.own, channelId: privateChannel.id } })
      await f.fixture.channelMember.create({ data: { ...f.own, channelId: privateChannel.id, userId: f.author.userId } })
      await f.run(() => f.db.$transaction(async (tx) => {
        const parent = await tx.message.create({ data: { ...f.own, threadId: privateThread.id,
          role: 'user', userId: f.author.userId, content: 'PRIVATE-PARENT-SENTINEL' } })
        assert.deepEqual(await prepareOriginalNotificationIntents(tx, { kind: 'mention', messageId: parent.id,
          recipientUserIds: [f.recipient.userId] }), { preparedRecipientUserIds: [], unavailableRecipientUserIds: [] })
      }))
    })
    await t.test('prepare and own retirement serialize at the public endpoint without a binding inversion', async () => {
      const registration = await f.registerOnly()
      let entered!: () => void, release!: () => void
      const staged = new Promise<void>((done) => { entered = done }), held = new Promise<void>((done) => { release = done })
      const preparing = f.run(() => f.db.$transaction(async (tx) => {
        const input = await f.parent(tx, 'mention')
        const result = await prepareOriginalNotificationIntents(tx, input)
        assert.deepEqual(result.preparedRecipientUserIds, [f.recipient.userId])
        entered(); await held
        return input
      }))
      await staged
      const retiring = f.runAs(f.recipient, async () => {
        const { retireOriginalNotificationEndpoint } = await import('@nessie/runtime')
        return f.db.$transaction((tx) => retireOriginalNotificationEndpoint(tx,
          { endpointKind: 'web', endpointId: registration.endpointId }))
      })
      try {
        await waitForNotificationLock('%retire_original_notification_endpoint%')
        release(); const input = await preparing; assert.equal((await retiring).retired, true)
        const job = await f.jobFor(input)
        await assert.rejects(f.runNotificationIntent(job.id, readOriginalNotificationIntent))
        assert.deepEqual(await notificationEffects(f, job.intent_id), { alerts: 0, effects: 0, state: 'prepared' })
      } finally { release(); await Promise.allSettled([preparing, retiring]) }
    })
    await proveNotificationRetirement(t, f)
    await t.test('local and UOA modes cannot borrow each other’s original source', async () => {
      await f.offline.query('SELECT security.install_authentication_mode($1)', [mode !== 'local'])
      try { await assert.rejects(f.issuance(f.recipient)) }
      finally { await f.offline.query('SELECT security.install_authentication_mode($1)', [mode === 'local']) }
      await checkNotificationCatalogues()
    })
  } finally { await f.close() }
}
