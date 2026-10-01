import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Client } from 'pg'
import type { Prisma } from '@prisma/client'

import { getAuthControl, type NotificationIntentInput } from '@nessie/db'
import { bindOriginalNotificationEndpoint, freshTeamAuthority, prepareOriginalNotificationIntents,
  retireOriginalNotificationEndpoint } from '@nessie/runtime'
import { notificationWorkerFixture } from '../../../../worker/test/helpers/notification-worker-fixture.js'
import { registerDeviceToken } from '../../../../api/src/services/device-token-registration.js'

const servingClasses = [
  ['DATABASE_URL', 'nessie_runtime'], ['AUTH_CONTROL_DATABASE_URL', 'nessie_auth_control'],
  ['POLICY_CONTROL_DATABASE_URL', 'nessie_policy_control'], ['DISPATCH_CONTROL_DATABASE_URL', 'nessie_dispatch_control'],
  ['DESCRIPTOR_CONTROL_DATABASE_URL', 'nessie_descriptor_control'],
] as const
export const checkNotificationCatalogues = async () => {
  const migration = new URL(process.env.MIGRATION_DATABASE_URL!)
  assert.match(migration.pathname, /^\/nessie_team_isolation_db_[a-z0-9_]+$/)
  const users = new Set([migration.username])
  for (const [variable, class_] of servingClasses) {
    assert.ok(process.env[variable], `${variable} is mandatory; this native cohort cannot skip.`)
    const url = new URL(process.env[variable]!)
    assert.equal(url.pathname, migration.pathname)
    assert.ok(url.username.startsWith(process.env.NESSIE_TEST_DATABASE_ROLE_PREFIX!))
    assert.equal(users.has(url.username), false, 'All five serving logins and the migrator are distinct.')
    users.add(url.username)
    const client = new Client(url.toString())
    await client.connect()
    try { assert.equal((await client.query('SELECT security.check_closed_catalogue($1) AS safe', [class_])).rows[0].safe, true) }
    finally { await client.end() }
  }
}

/** Only this exclusively owned fixture's offline installer chooses its explicit identity mode. */
export const notificationIntentFixture = async (mode: 'uoa' | 'local') => {
  const installer = new Client(process.env.MIGRATION_DATABASE_URL)
  await installer.connect()
  try { await installer.query('SELECT security.install_authentication_mode($1)', [mode === 'local']) }
  finally { await installer.end() }
  await checkNotificationCatalogues()
  const f = await notificationWorkerFixture({ mode, registerRecipient: false, contentConnections: 2 })
  try {
  const own = { organizationId: f.org.id, teamId: f.teams[0]!.id, isolationState: 'active' }
  const channel = await f.fixture.channel.create({ data: { ...own, projectId: f.project.id,
    label: 'Original notification parent', slug: randomUUID(), visibility: 'public' } })
  const thread = await f.fixture.thread.create({ data: { ...own, channelId: channel.id } })
  const agent = await f.fixture.agent.create({ data: { ...own, name: 'Original approval author',
    visibility: 'team', ownerUserId: f.author.userId } })
  const space = await f.fixture.knowledgeSpace.create({ data: { ...own, projectId: f.project.id,
    name: 'Original publication source', visibility: 'organization', createdBy: f.author.userId } })
  type Person = typeof f.recipient
  const issuance = async (person: Person) => f.runAs(person, async () => {
    const protocol = await getAuthControl().getDirectoryBinding((await freshTeamAuthority()).control,
      { purpose: 'own_session_protocol' }) as { providerId: string; providerType: string; pushRegistrationVersion: string }
    assert.deepEqual(Object.keys(protocol).sort(), ['providerId', 'providerType', 'pushRegistrationVersion'])
    assert.match(protocol.pushRegistrationVersion, /^[1-9]\d*$/)
    return BigInt(protocol.pushRegistrationVersion)
  })
  const register = async (person: Person, endpointKind: 'native' | 'web' = 'web', endpointId?: string,
    route = `https://original-notification.fixture/${randomUUID()}`, ownershipProof?: string) => {
    const pv = await issuance(person)
    return f.runAs(person, () => f.db.$transaction(async (tx) => {
      let proof: string | undefined
      const endpoint = endpointKind === 'web'
        ? endpointId ? await tx.webPushSubscription.update({ where: { id: endpointId }, data: { lastSeenAt: new Date() } })
          : await tx.webPushSubscription.upsert({ where: { organizationId_userId_endpoint: {
            organizationId: f.org.id, userId: person.userId, endpoint: route } },
          create: { organizationId: f.org.id, userId: person.userId,
            endpoint: route, p256dh: 'fixture-public-key', auth: 'fixture-web-auth' }, update: { lastSeenAt: new Date() } })
        : await (async () => {
          const result = await registerDeviceToken(tx, { organizationId: f.org.id, userId: person.userId,
            platform: 'android', token: route, registrationVersion: pv, ownershipProof,
            deviceRecoveryKey: 'fixture-original-installation-recovery-key' })
          assert.equal(result.kind, 'registered', 'The actual native enrollment must succeed before binding.')
          proof = result.kind === 'registered' ? result.ownershipProof : undefined
          if (endpointId) assert.equal(result.device.id, endpointId)
          return result.device
        })()
      const binding = await bindOriginalNotificationEndpoint(tx, { endpointKind, endpointId: endpoint.id })
      return { ...binding, pv, route, ownershipProof: proof ?? ownershipProof }
    }))
  }
  const parent = async (tx: Prisma.TransactionClient, kind: NotificationIntentInput['kind']): Promise<NotificationIntentInput> => {
    const recipientUserIds = [f.recipient.userId]
    if (kind === 'mention' || kind === 'announcement') {
      const message = await tx.message.create({ data: { ...own, threadId: thread.id, userId: f.author.userId,
        role: 'user', content: 'PRIVATE-NOTIFICATION-BODY-SENTINEL', isAnnouncement: kind === 'announcement' } })
      return { kind, messageId: message.id, recipientUserIds }
    }
    if (kind === 'task_assigned') {
      const task = await tx.task.create({ data: { ...own, projectId: f.project.id, agentId: agent.id, status: 'assigned',
        assigneeUserId: f.recipient.userId, title: 'PRIVATE-NOTIFICATION-TASK-SENTINEL' } })
      const event = await tx.taskEvent.create({ data: { ...own, taskId: task.id, eventType: 'assigned',
        payload: { assigneeUserId: f.recipient.userId } } })
      return { kind, taskId: task.id, eventKey: `task-assigned:${event.id}`, recipientUserIds }
    }
    if (kind === 'approval_requested') {
      const approval = await tx.approvalRequest.create({ data: { ...own, projectId: f.project.id,
        channelId: channel.id, agentId: agent.id, requesterId: agent.id, action: 'fixture.notification',
        reason: 'PRIVATE-NOTIFICATION-APPROVAL-SENTINEL', requiredApproverRole: 'admin',
        continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) } })
      return { kind, approvalId: approval.id, recipientUserIds }
    }
    const page = await tx.knowledgePage.create({ data: { ...own, projectId: f.project.id, spaceId: space.id,
      title: 'PRIVATE-NOTIFICATION-PAGE-SENTINEL', createdBy: f.author.userId } })
    const version = await tx.knowledgePageVersion.create({ data: { ...own, pageId: page.id, versionNumber: 1,
      authorType: 'user', authorId: f.author.userId, body: 'PRIVATE-NOTIFICATION-VERSION-SENTINEL' } })
    await tx.knowledgePage.update({ where: { id: page.id }, data: { status: 'published', publishedVersionId: version.id } })
    return { kind, pageId: page.id, versionId: version.id, recipientUserIds }
  }
  const prepare = async (kind: NotificationIntentInput['kind'], recipients?: string[]) => f.run(() =>
    f.db.$transaction(async (tx) => {
      const input = await parent(tx, kind)
      const actual = recipients ? { ...input, recipientUserIds: recipients } : input
      const result = await prepareOriginalNotificationIntents(tx, actual)
      return { input: actual, result }
    }))
  const jobFor = async (input: NotificationIntentInput, recipientUserId = f.recipient.userId) => {
    const id = 'messageId' in input ? input.messageId : 'taskId' in input ? input.taskId
      : 'pageId' in input ? input.pageId : input.approvalId
    const result = await f.offline.query<{ id: string; intent_id: string }>(`SELECT q.id,n.id AS intent_id
      FROM public.queue_jobs q JOIN security.notification_intents n ON n.id=(q.payload->>'intentId')::uuid
      WHERE n.organization_id=$1 AND n.parent_id=$2 AND n.recipient_user_id=$3 AND q.topic='notification.materialize'`,
    [f.org.id, id, recipientUserId])
    assert.equal(result.rows.length, 1)
    return result.rows[0]!
  }
  const clearRegistrations = async () => f.runAs(f.recipient, async () => {
    const endpoints = [
      ...(await f.db.deviceToken.findMany({ where: { organizationId: f.org.id, userId: f.recipient.userId,
        inactiveAt: null }, select: { id: true } })).map(({ id }) => ({ endpointKind: 'native' as const, endpointId: id })),
      ...(await f.db.webPushSubscription.findMany({ where: { organizationId: f.org.id, userId: f.recipient.userId },
        select: { id: true } })).map(({ id }) => ({ endpointKind: 'web' as const, endpointId: id })),
    ]
    for (const endpoint of endpoints) await f.db.$transaction((tx) => retireOriginalNotificationEndpoint(tx, endpoint))
  })
  const registerOnly = async () => { await clearRegistrations(); return register(f.recipient) }
  const close = async () => {
    let failure: unknown
    try {
      for (const statement of [
        'DELETE FROM security.notification_intent_effects WHERE intent_id IN (SELECT id FROM security.notification_intents WHERE organization_id=$1)',
        'DELETE FROM security.notification_intent_prepares WHERE intent_id IN (SELECT id FROM security.notification_intents WHERE organization_id=$1)',
        'DELETE FROM security.notification_intents WHERE organization_id=$1',
        'DELETE FROM security.local_notification_commits WHERE receipt_id IN (SELECT id FROM security.local_notification_receipts WHERE organization_id=$1)',
        'DELETE FROM security.local_notification_receipts WHERE organization_id=$1',
        'DELETE FROM security.notification_producer_commits WHERE organization_id=$1',
        'DELETE FROM security.uoa_family_use_receipts WHERE organization_id=$1',
        'DELETE FROM security.notification_execution_origins WHERE organization_id=$1',
        "DELETE FROM security.notification_endpoint_commits WHERE author_control->>'organizationId'=$1::text",
        'DELETE FROM security.notification_endpoint_routes WHERE organization_id=$1',
      ]) await f.offline.query(statement, [f.org.id])
      await f.fixture.realtimeEvent.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.message.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.thread.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.channel.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.approvalRequest.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.knowledgePage.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.knowledgeSpace.deleteMany({ where: { organizationId: f.org.id } })
      await f.fixture.deviceToken.deleteMany({ where: { organizationId: f.org.id } })
    } catch (error) { failure = error }
    try { await f.close() } catch (error) { failure ??= error }
    if (failure) throw failure
  }
  return { ...f, own, channel, thread, agent, space, issuance, register, registerOnly, clearRegistrations,
    parent, prepare, jobFor, close }
  } catch (error) {
    await f.close().catch(() => {})
    throw error
  }
}
export type NotificationIntentFixture = Awaited<ReturnType<typeof notificationIntentFixture>>
