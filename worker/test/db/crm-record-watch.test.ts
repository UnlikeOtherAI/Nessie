import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type Prisma } from '@prisma/client'
import { Pool } from 'pg'
import { ProviderHttpError } from '@nessie/runtime'
import { captureActorAuthorityReference, type AuthorizedActionContext, type CrmWatchEvent } from '@nessie/schemas'
import { checkCrmRecordWatch, runCrmRecordWatchSweep,
  type CrmRecordWatchDeps } from '../../src/control/crm-record-watch.js'
import { CrmWatchCriteriaError, judgeCrmRecordWatch } from '../../src/control/crm-record-watch-judge.js'
import { deleteThreadQueueJobs, runDatabaseTest } from './support.js'

runDatabaseTest('record watches deliver once, retry intact, fence edits and report revoked access', async t => {
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: 'Watch delivery' } })
  const user = await prisma.user.create({ data: {} })
  t.after(async () => {
    const messages = await prisma.message.findMany({ where: { thread: { channel: { organizationId: org.id } } },
      select: { id: true, threadId: true } })
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: messages.flatMap(message => [
      `scheduled-message:${message.id}`, `push:${message.id}`,
    ]) } } })
    for (const threadId of new Set(messages.map(message => message.threadId)))
      await deleteThreadQueueJobs(prisma, threadId)
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Watch delivery' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Watch delivery' } })
  await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })
  await prisma.agent.create({ data: { organizationId: org.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, visibility: 'team',
    surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' } })
  const authority = await prisma.commsCrmAuthority.create({ data: { organizationId: org.id, teamId: team.id,
    provider: 'deepcrm', connectionRef: 'watch-fixture', externalOrgId: 'fixture-org', externalTeamId: 'fixture-team',
    objectType: 'company', displayNameAttribute: 'name' } })
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() } }
  const origin = captureActorAuthorityReference(actor)
  const watch = await prisma.commsCrmRecordWatch.create({ data: { organizationId: org.id, teamId: team.id,
    userId: user.id, authorityId: authority.id, objectId: randomUUID(), recordId: randomUUID(),
    enabled: true, level: 'any', target: 'me', criteria: '', cursor: '10',
    authorizerOrigin: origin as unknown as Prisma.InputJsonValue } })
  const load = () => prisma.commsCrmRecordWatch.findUniqueOrThrow({ where: { id: watch.id },
    include: { authority: true } })
  const group = randomUUID()
  const event = (seq: string, kind: CrmWatchEvent['kind'] = 'set'): CrmWatchEvent => ({ id: randomUUID(), seq,
    group_id: group, kind, attribute: 'name', relation_type: null, occurred_at: new Date().toISOString(),
    record: { id: watch.recordId, object_type: 'company', display_name: 'Test business' },
    old_value: 'Old name', new_value: 'PRIVATE HUMAN VALUE' })
  let events = [event('11'), event('12')], fail = false
  await assert.rejects(judgeCrmRecordWatch({ prisma }, {
    actor, requestId: randomUUID(), config: { enabled: true, level: 'custom', criteria: 'Any name change',
      target: 'me', agentId: null }, events: [{ ...event('11'), new_value: 'x'.repeat(9000) }],
  }), CrmWatchCriteriaError, 'oversized evidence stops before any provider request')
  let beforeRead: (() => Promise<void>) | null = null
  const deps: CrmRecordWatchDeps = { prisma, pool: {} as CrmRecordWatchDeps['pool'],
    connection: { mcpUrl: 'https://fixture.invalid/mcp', identity: null },
    readFeed: async (_connection, _watch, _actor, cursor) => {
      if (beforeRead) await beforeRead()
      if (fail) throw new Error('temporary upstream failure')
      return { changes: events.filter(item => BigInt(item.seq) > BigInt(cursor)), next_cursor: '20', has_more: false }
    } }
  const count = () => prisma.operationReceipt.count({ where: { scopeKind: 'crm_watch_delivery', scopeId: watch.id } })
  const stale = await load()
  await checkCrmRecordWatch(deps, stale)
  assert.equal(await count(), 1, 'one message for a native mutation group')
  const receipt = await prisma.operationReceipt.findFirstOrThrow({ where: { scopeKind: 'crm_watch_delivery', scopeId: watch.id } })
  const notice = await prisma.message.findUniqueOrThrow({ where: { id: receipt.id! } })
  assert.match(notice.content, /Test business/)
  assert.match(notice.content, new RegExp(watch.recordId))
  assert.equal(notice.content.includes('PRIVATE HUMAN VALUE'), false)
  assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:${notice.id}` } }), 1)
  assert.equal((await load()).cursor, '20')
  await checkCrmRecordWatch(deps, stale)
  await checkCrmRecordWatch(deps, await load())
  assert.equal(await count(), 1, 'replay and quiet tail emit nothing')
  fail = true
  await checkCrmRecordWatch(deps, await load())
  assert.equal((await load()).cursor, '20')
  assert.equal((await load()).health, 'unavailable')
  fail = false
  beforeRead = async () => { await prisma.commsCrmRecordWatch.update({ where: { id: watch.id },
    data: { revision: { increment: 1 }, enabled: false } }); beforeRead = null }
  await checkCrmRecordWatch(deps, await load())
  assert.equal(await count(), 1, 'a setting change fences an in-flight result')
  await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { enabled: true,
    level: 'structure', health: 'ok', cursor: '10' } })
  events = [{ ...event('11', 'link'), relation_type: 'note_about' }]
  await checkCrmRecordWatch(deps, await load())
  assert.equal(await count(), 1, 'adding a note is not a structural change')
  await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: '10' } })
  events = [{ ...event('11', 'link'), group_id: randomUUID(), relation_type: 'company_parent' }]
  await checkCrmRecordWatch(deps, await load())
  assert.equal(await count(), 2)
  const judged = await judgeCrmRecordWatch({ prisma }, { config: { enabled: true, level: 'structure', criteria: '',
    target: 'me', agentId: null }, events: [{ ...event('13', 'unlink'), relation_type: 'task_about' }],
    actor, requestId: randomUUID() })
  assert.equal(judged.match, false)
  await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: '10' } })
  events = [{ ...event('11', 'schema'), group_id: randomUUID(), record: null,
    attribute: null, old_value: null, new_value: { object_type: 'company', schema_version: 2 } }]
  let labelReads = 0, labelUnavailable = true
  deps.readRecordLabel = async (_connection, current, admittedActor) => {
    labelReads += 1
    assert.equal(current.recordId, watch.recordId)
    assert.equal(admittedActor.actor.actorId, user.id)
    if (labelUnavailable) throw new Error('temporary current-record read failure')
    return 'Test [business](https://untrusted.invalid)'
  }
  await checkCrmRecordWatch(deps, await load())
  assert.equal((await load()).cursor, '10', 'a failed current label read preserves the schema event')
  assert.equal((await load()).health, 'unavailable')
  assert.equal(await count(), 2, 'no anonymous schema notice on a failed read')
  labelUnavailable = false
  await checkCrmRecordWatch(deps, await load())
  assert.equal(await count(), 3)
  assert.equal(labelReads, 2)
  const schemaReceipt = await prisma.operationReceipt.findFirstOrThrow({
    where: { scopeKind: 'crm_watch_delivery', scopeId: watch.id }, orderBy: { createdAt: 'desc' } })
  const schemaNotice = await prisma.message.findUniqueOrThrow({ where: { id: schemaReceipt.id! } })
  assert.ok(schemaNotice.content.includes('Test \\[business\\]\\(https://untrusted.invalid\\)'))
  assert.equal(schemaNotice.content.includes('PRIVATE HUMAN VALUE'), false)
  await checkCrmRecordWatch(deps, await load())
  assert.equal(labelReads, 2, 'quiet sweeps do not read the current record')
  for (const kind of ['delete', 'merge'] as const) {
    await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: '10',
      health: 'ok', revision: { increment: 1 } } })
    events = [{ ...event('11', 'schema'), group_id: randomUUID(), record: null },
      { ...event('12', kind), group_id: randomUUID(), record: kind === 'delete'
        ? { id: watch.recordId, object_type: 'company', display_name: 'Deleted test business' } : null }]
    deps.readRecordLabel = async () => { labelReads += 1; return null }
    const beforeLifecycle = await count()
    await checkCrmRecordWatch(deps, await load())
    assert.equal((await load()).cursor, '20', `schema then ${kind} does not block the feed`)
    assert.equal(await count(), beforeLifecycle + 2, 'both pending mutation groups deliver')
    await checkCrmRecordWatch(deps, await load())
    assert.equal(await count(), beforeLifecycle + 2, 'lifecycle replay remains quiet')
  }
  assert.equal(labelReads, 3, 'admitted tombstone snapshots avoid an unnecessary live read')
  await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: '10',
    health: 'ok', revision: { increment: 1 } } })
  const schemaBeforeErase = { ...event('11', 'schema'), group_id: randomUUID(), record: null }
  const erased = { ...event('12', 'erase'), group_id: randomUUID(),
    record: { id: watch.recordId, object_type: 'company', display_name: '(erased)' } }
  const pagedDeps: CrmRecordWatchDeps = { ...deps, readFeed: async (_connection, _watch, _actor, cursor) =>
    cursor === '10' ? { changes: [schemaBeforeErase], next_cursor: '11', has_more: true }
      : { changes: BigInt(cursor) < 12n ? [erased] : [], next_cursor: '20', has_more: false } }
  const beforeErase = await count()
  await checkCrmRecordWatch(pagedDeps, await load())
  assert.equal((await load()).cursor, '11', 'schema page progresses when the live record is erased')
  assert.equal(await count(), beforeErase + 1)
  const erasedWatch = await load()
  const eraseReceipt = await prisma.operationReceipt.findUniqueOrThrow({ where: { scopeKind_scopeId_operationKey: {
    scopeKind: 'crm_watch_delivery', scopeId: watch.id, operationKey: `${erasedWatch.revision}:${schemaBeforeErase.group_id}`,
  } } })
  const pointerNotice = await prisma.message.findUniqueOrThrow({ where: { id: eraseReceipt.id! } })
  assert.match(pointerNotice.content, new RegExp(watch.recordId))
  assert.equal(pointerNotice.content.includes('Test business'), false, 'erasure never recovers an old name')
  await checkCrmRecordWatch(pagedDeps, await load())
  assert.equal((await load()).cursor, '20')
  assert.equal(await count(), beforeErase + 2, 'the later erase page is delivered too')
  await checkCrmRecordWatch(pagedDeps, await load())
  assert.equal(await count(), beforeErase + 2)
  await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: '10',
    revision: { increment: 1 } } })
  events = [{ ...event('11', 'schema'), group_id: randomUUID(), record: null }]
  deps.readRecordLabel = async () => { events = []; return null }
  const beforeVisibilityChange = await count()
  await checkCrmRecordWatch(deps, await load())
  assert.equal((await load()).cursor, '10')
  assert.equal(await count(), beforeVisibilityChange, 'a missing record never bypasses current feed admission')
  await checkCrmRecordWatch(deps, await load())
  assert.equal((await load()).cursor, '20', 'a newly invisible event is skipped by the native feed')
  assert.equal(await count(), beforeVisibilityChange)
  const beforeAgentLabelReads = labelReads
  deps.readRecordLabel = async () => { labelReads += 1; throw new Error('agent target must not read a human label') }
  const target = await prisma.agent.create({ data: { organizationId: org.id, teamId: team.id,
    projectId: project.id, ownerUserId: user.id, name: 'Account watcher',
    agentKind: 'shared', visibility: 'team' } })
  await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: '10',
    revision: { increment: 1 }, level: 'any', target: 'agent', agentId: target.id } })
  events = [{ ...event('11', 'schema'), group_id: randomUUID(), record: null }]
  await checkCrmRecordWatch(deps, await load())
  const agentReceipt = await prisma.operationReceipt.findFirstOrThrow({
    where: { scopeKind: 'crm_watch_delivery', scopeId: watch.id }, orderBy: { createdAt: 'desc' } })
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: agentReceipt.id! } })
  assert.equal(kickoff.role, 'system')
  assert.equal(kickoff.content.includes('PRIVATE HUMAN VALUE'), false)
  assert.equal(kickoff.content.includes('untrusted.invalid'), false)
  assert.equal(labelReads, beforeAgentLabelReads, 'agent notifications receive references without a human label read')
  assert.match(kickoff.content, new RegExp(watch.recordId))
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { crmWatchId: watch.id } })
  assert.equal(trigger.agentId, target.id)
  assert.equal(trigger.status, 'active')
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: agentReceipt.id! },
    include: { run: true } })
  assert.equal(delivery.triggerId, trigger.id)
  assert.equal(delivery.status, 'delivered')
  assert.deepEqual(delivery.payload, {})
  assert.equal(delivery.run?.agentId, target.id)
  assert.equal(delivery.run?.threadId, kickoff.threadId)
  assert.equal(delivery.run?.triggerId, trigger.id)
  assert.equal(await prisma.run.count({ where: { agentId: target.id, threadId: kickoff.threadId } }), 1)
  const queuedRuns = () => prisma.queueJob.findMany({ where: { topic: 'run.execute',
    payload: { path: ['agentId'], equals: target.id },
  }, select: { id: true, payload: true } })
  const queued = await queuedRuns()
  assert.equal(queued.length, 1)
  assert.equal((queued[0]?.payload as { runId?: string } | undefined)?.runId, delivery.run?.id)
  assert.equal(await count(), beforeVisibilityChange + 1)

  // The same watch, record, and callable agent survive loss of the saved
  // human's selected-team membership. A distinct matching event is waiting.
  await prisma.commsCrmRecordWatch.update({ where: { id: watch.id }, data: { cursor: '10' } })
  const withheld = { ...event('11'), group_id: randomUUID() }
  events = [withheld]
  await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: user.id } })
  let revokedFeedReads = 0
  await checkCrmRecordWatch({ ...deps, readFeed: async (...args) => {
    revokedFeedReads += 1
    return deps.readFeed!(...args)
  } }, await load())
  const refused = await load()
  assert.equal(refused.health, 'needs_sign_in')
  assert.equal(refused.cursor, '10')
  assert.equal(revokedFeedReads, 0)
  const receipts = await prisma.operationReceipt.findMany({ where: {
    scopeKind: 'crm_watch_delivery', scopeId: watch.id, operationKey: {
      startsWith: `${refused.revision}:`,
    },
  }, select: { operationKey: true } })
  assert.deepEqual(receipts.map(receipt => receipt.operationKey).sort(),
    [agentReceipt.operationKey, `${refused.revision}:health:needs_sign_in`].sort())
  assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: trigger.id } }), 1)
  assert.equal(await prisma.run.count({ where: { agentId: target.id } }), 1)
  assert.deepEqual(await queuedRuns(), queued)
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })

  // An owned historical clock makes this real sweep independent of other
  // fixtures' normally dated watches, without editing their rows or cursors.
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  t.after(() => pool.end())
  let now = new Date('2000-01-01T00:00:00Z')
  const resetCriterion = () => prisma.commsCrmRecordWatch.update({ where: { id: watch.id },
    data: { enabled: true, level: 'custom', criteria: 'Dej vedet, az se zmeni nazev.', target: 'me',
      agentId: null, health: 'ok', cursor: '10', revision: { increment: 1 },
      nextCheckAt: new Date(now.getTime() - 1) } })
  for (const failure of [new ProviderHttpError('Temporary rate limit', { statusCode: 429 }),
    new ProviderHttpError('Temporary outage', { statusCode: 503 }), new Error('Temporary transport failure')]) {
    const configuration = await resetCriterion()
    events = [{ ...event('11'), group_id: randomUUID() }]
    let attempts = 0
    const retryDeps: CrmRecordWatchDeps = { ...deps, pool, now: () => now, judge: async () => {
      attempts += 1
      if (attempts === 1) throw failure
      return { match: true, sufficientEvidence: true, summary: 'Firma změnila název.' }
    } }
    const beforeRetry = await count()
    await runCrmRecordWatchSweep(retryDeps)
    let pending = await load()
    assert.equal(pending.health, 'unavailable')
    assert.equal(pending.cursor, '10', 'a temporary judge failure retains the pending change')
    assert.equal(pending.revision, configuration.revision)
    assert.equal(await count(), beforeRetry, 'temporary failures do not send a stopped-watch notice')
    now = new Date(now.getTime() + 60_000)
    await runCrmRecordWatchSweep(retryDeps)
    pending = await load()
    assert.equal(pending.health, 'ok')
    assert.equal(pending.cursor, '20')
    assert.equal(pending.revision, configuration.revision, 'recovery needs no Save or new baseline')
    assert.equal(attempts, 2)
    assert.equal(await count(), beforeRetry + 1)
    now = new Date(now.getTime() + 30_000)
    await runCrmRecordWatchSweep(retryDeps)
    assert.equal(await count(), beforeRetry + 1, 'the recovered change is delivered exactly once')
  }
  for (const failure of [new CrmWatchCriteriaError('CRM_WATCH_EVIDENCE_TOO_LARGE'),
    new CrmWatchCriteriaError('CRM_WATCH_EVIDENCE_INSUFFICIENT'),
    Object.assign(new Error('Unknown paid outcome'), { rootInferenceUsageUnknown: true, statusCode: 503 }),
    new ProviderHttpError('Model access refused', { statusCode: 403 }),
    new ProviderHttpError('Credits unavailable', { statusCode: 429, creditRefusal: 'ledger' })]) {
    await resetCriterion()
    let attempts = 0
    const stoppedDeps: CrmRecordWatchDeps = { ...deps, pool, now: () => now, judge: async () => {
      attempts += 1; throw failure
    } }
    const beforeStop = await count()
    await runCrmRecordWatchSweep(stoppedDeps)
    assert.equal((await load()).health, 'criteria_unavailable')
    assert.equal((await load()).cursor, '10')
    now = new Date(now.getTime() + 60_000)
    await runCrmRecordWatchSweep(stoppedDeps)
    assert.equal(attempts, 1, 'evidence, access and unknown-spend stops never trigger another paid attempt')
    assert.equal(await count(), beforeStop + 1, 'one actionable stop notice')
  }

  await resetCriterion()
  const refusedDeps: CrmRecordWatchDeps = { ...deps, pool, now: () => now, judge: async () => {
    throw Object.assign(new Error('Requester access changed'), { requesterIdentityRefused: true })
  } }
  await runCrmRecordWatchSweep(refusedDeps)
  assert.equal((await load()).health, 'needs_sign_in')
  assert.equal((await load()).cursor, '10')

  const beforeRevocation = await count()
  await prisma.teamMember.deleteMany({ where: { teamId: team.id, userId: user.id } })
  const revoked = await load()
  await checkCrmRecordWatch(deps, revoked)
  await checkCrmRecordWatch(deps, revoked)
  assert.equal((await load()).health, 'needs_sign_in')
  assert.equal(await count(), beforeRevocation, 'an existing identity-stop notice is not repeated on replay')
})
