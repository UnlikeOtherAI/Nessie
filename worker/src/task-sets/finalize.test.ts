import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { TaskSetError } from '@nessie/team-admin'
import { assertTaskSetDeliveryDestination } from './delivery.js'
import { taskSetFinalizationFixture } from '../../test/helpers/task-set-finalization-fixture.js'
import { finalizeTaskSet } from './finalize.js'
import { claimTaskSetFinalization, updateTaskSetFinalization } from './finalization-state.js'
import { TaskSetBlocked, TaskSetWait } from './state.js'
import { authorizeTaskSetMailbox } from '../control/task-set-mailbox.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('journal completion requires sealed input and terminal items, then reads more than one bounded page', async (t) => {
  const f = await taskSetFinalizationFixture(t, 405)
  await f.run(async () => {
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: { inputClosedAt: null } })
    await finalizeTaskSet(f.deps, f.set.id)
    assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).status, 'running')
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: { inputClosedAt: new Date() } })
    await f.prisma.taskSetItem.update({ where: { taskSetId_sequence: { taskSetId: f.set.id, sequence: 405 } },
      data: { status: 'failed' } })
    await finalizeTaskSet(f.deps, f.set.id)
    assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).status, 'running')
    await f.prisma.taskSetItem.update({ where: { taskSetId_sequence: { taskSetId: f.set.id, sequence: 405 } },
      data: { status: 'skipped', result: null } })
    await finalizeTaskSet(f.deps, f.set.id)
    await finalizeTaskSet(f.deps, f.set.id)
    assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).status, 'completed')
    assert.equal(f.stored(), 0)
    assert.equal(await f.prisma.taskSetAttempt.count({ where: { item: { taskSetId: f.set.id } } }), 0)
  })
})

dbTest('a finalization lease excludes a second worker and fences the first after takeover', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  await f.run(async () => {
    const first = await claimTaskSetFinalization(f.prisma, f.set.id)
    assert.ok(first)
    await assert.rejects(claimTaskSetFinalization(f.prisma, f.set.id), TaskSetWait)
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
      outputState: { ...first.state, lease: { token: first.token, until: new Date(0).toISOString() } },
    } })
    const second = await claimTaskSetFinalization(f.prisma, f.set.id)
    assert.ok(second)
    await assert.rejects(updateTaskSetFinalization(f.prisma, first, { finished: true }), /output_claim_lost/)
    await updateTaskSetFinalization(f.prisma, second, { release: true })
    await finalizeTaskSet(f.deps, f.set.id)
    assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).status, 'completed')
  })
})

dbTest('a crash after the output receipt reuses one attachment and one document, preserving disclosure', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  await f.run(() => f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
    output: { kind: 'documents', spaceId: f.space.id, format: 'jsonl' },
  } }))
  f.crashAfterReceipt()
  await assert.rejects(f.run(() => finalizeTaskSet(f.deps, f.set.id)), /simulated crash/)
  assert.equal(f.stored(), 1)
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  const completed = await f.run(() => f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } }))
  assert.equal(completed.status, 'completed')
  assert.ok(completed.outputPageId)
  assert.equal(f.stored(), 1)
  const { version, scopes } = await f.run(async () => {
    const pageCount = await f.prisma.knowledgePage.count({ where: { spaceId: f.space.id } })
    assert.equal(pageCount, 1)
    const version = await f.prisma.knowledgePageVersion.findFirstOrThrow({ where: { pageId: completed.outputPageId! } })
    const scopes = await f.prisma.knowledgePageVersionBasisScope.findMany({
      where: { versionId: version.id }, select: { scopeType: true, scopeId: true },
    })
    return { version, scopes }
  })
  assert.ok(version)
  assert.deepEqual(scopes, f.disclosure.basisScopes)
})

dbTest('receiver retry keeps one mailbox handoff and never reruns completed items', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  await f.run(() => f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
      output: { kind: 'documents', spaceId: f.space.id, format: 'jsonl' },
      receiver: { agentId: f.receiver.id, channelId: f.channel.id, instructions: 'Write a final report.' },
      deliveryStatus: 'pending',
    } }))
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  const completed = await f.run(async () => {
    const completed = await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })
    assert.equal(completed.status, 'completed')
    assert.equal(completed.deliveryStatus, 'pending')
    assert.ok(completed.outputPageId)
    const mail = await f.prisma.agentMailboxMessage.findFirstOrThrow({ where: { taskSetId: f.set.id } })
    assert.equal(mail.peerDelegationDepth, null)
    assert.equal(mail.correlationId, `task-set:${f.set.id}`)
    assert.deepEqual(mail.basis, f.disclosure.basisScopes)
    assert.equal(await authorizeTaskSetMailbox(f.prisma, { ...mail, taskSetId: f.set.id, toAgentId: f.receiver.id }), 'ready')
    return completed
  })
  const mail = await f.run(() => f.prisma.agentMailboxMessage.findFirstOrThrow({ where: { taskSetId: f.set.id } }))
  await f.run(() => f.prisma.agentMailboxMessage.update({ where: { id: mail.id }, data: { status: 'dead_letter' } }))
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  await f.run(async () => {
    const blocked = await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })
    assert.equal(blocked.status, 'completed')
    assert.equal(blocked.deliveryStatus, 'blocked')
    assert.equal(blocked.reason, 'receiver_delivery_failed')
    assert.equal(await f.prisma.userAlert.count({ where: { taskSetId: f.set.id } }), 1)
    assert.equal((await f.prisma.agentMailboxMessage.findUniqueOrThrow({ where: { id: mail.id } })).status, 'dead_letter')
  })
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  await f.run(async () => {
    // A processor that can no longer write the output does not block a delivery-only retry.
    await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { sensitivityTier: 'restricted' } })
    await f.prisma.knowledgeSpaceMember.deleteMany({ where: { spaceId: f.space.id, agentId: f.agent.id } })
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: { deliveryStatus: 'pending', reason: null } })
  })
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  await f.run(async () => {
    assert.equal(await f.prisma.agentMailboxMessage.count({ where: { taskSetId: f.set.id } }), 1)
    assert.equal(f.stored(), 1)
    const retried = await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })
    assert.equal(retried.outputPageId, completed.outputPageId)
    await f.prisma.agentMailboxMessage.update({ where: { id: mail.id }, data: { status: 'delivered' } })
  })
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  await f.run(async () => {
    assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).deliveryStatus, 'delivered')
    assert.equal(await f.prisma.taskSetAttempt.count({ where: { item: { taskSetId: f.set.id } } }), 0)
  })
})

dbTest('revocation, unclassified results, shared export and machine-restricted destinations fail closed', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  await f.run(async () => {
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
      output: { kind: 'documents', spaceId: f.space.id, format: 'text' },
    } })
    await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { sensitivityTier: 'restricted' } })
    await assert.rejects(finalizeTaskSet(f.deps, f.set.id), TaskSetBlocked)
    assert.equal(f.stored(), 0)
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
      output: { kind: 'journal' }, receiver: { agentId: f.receiver.id, channelId: f.channel.id, instructions: 'Report.' },
    } })
    await f.prisma.taskSetItem.update({ where: { taskSetId_sequence: { taskSetId: f.set.id, sequence: 1 } },
      data: { resultDisclosure: Prisma.DbNull } })
    await assert.rejects(finalizeTaskSet(f.deps, f.set.id), /result_not_classified/)
    await f.prisma.taskSetItem.update({ where: { taskSetId_sequence: { taskSetId: f.set.id, sequence: 1 } },
      data: { resultDisclosure: f.disclosure } })
    await f.prisma.channel.update({ where: { id: f.channel.id }, data: { visibility: 'public' } })
    await finalizeTaskSet(f.deps, f.set.id)
    assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).reason,
      'receiver_source_access_required')
    assert.equal(await f.prisma.agentMailboxMessage.count({ where: { taskSetId: f.set.id } }), 0)
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: { deliveryStatus: 'pending', reason: null } })
    f.original.excludePersonFromTeam(f.original.subject, f.original.teams[0]!)
    await finalizeTaskSet(f.deps, f.set.id)
    assert.equal((await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })).reason,
      'TASK_SET_AUTHORIZATION')
  })
})

dbTest('an owner-only room implies its selected Team, never another Team or a private room', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  const peerSession = await f.original.login(f.original.teams[1]!, f.original.subject, f.original.org)
  const peerBoard = await f.original.runSession(peerSession, async () => {
    const project = await f.prisma.project.create({ data: {
      organizationId: peerSession.claims.org, teamId: peerSession.claims.team, name: 'Other Team project',
    } })
    return f.prisma.channel.create({ data: {
      organizationId: peerSession.claims.org, teamId: peerSession.claims.team, projectId: project.id,
      label: 'Other Team private room', slug: randomUUID(), visibility: 'private',
      members: { create: { userId: f.user.id } },
    } })
  })
  await f.run(async () => {
    const set = await f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
      receiver: { agentId: f.receiver.id, channelId: f.channel.id, instructions: 'Report.' },
    } })
    // Another private room in the selected Team has its own audience.
    const board = await f.prisma.channel.create({ data: {
      organizationId: f.org.id, projectId: f.project.id, teamId: f.team.id, label: 'Board',
      slug: `board-${randomUUID().slice(0, 8)}`, visibility: 'private', members: { create: { userId: f.user.id } },
    } })
    const actor = AuthorizedActionContextSchema.parse(set.launchOrigin)
    const from = (scopeType: 'channel' | 'team', scopeId: string) => ({
      basisScopes: [{ scopeId, scopeType }],
      classified: true as const,
      disclosureSources: [],
    })
    await assertTaskSetDeliveryDestination(f.prisma, set, actor, from('team', f.team.id))
    for (const source of [from('team', peerSession.claims.team), from('channel', peerBoard.id)]) {
      await assert.rejects(assertTaskSetDeliveryDestination(f.prisma, set, actor, source),
        (error: unknown) => error instanceof TaskSetError && error.code === 'TASK_SET_SOURCE_ACCESS')
    }
    await assert.rejects(assertTaskSetDeliveryDestination(f.prisma, set, actor, from('channel', board.id)),
      (error: unknown) => error instanceof TaskSetBlocked && /receiver_source_access_required/.test(String(error)))
  })
})

dbTest('receiver source grants are checked at enqueue and again at mailbox dispatch', async (t) => {
  const f = await taskSetFinalizationFixture(t)
  const { attachment, page } = await f.run(async () => {
    await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { userId: f.user.id } })
    const attachment = await f.prisma.attachment.create({ data: {
      organizationId: f.org.id, filename: 'input.json', mime: 'application/json', kind: 'file',
      sizeBytes: 2n, storageKey: randomUUID(),
    } })
    const page = await f.prisma.$transaction(async (tx) => {
      const created = await tx.knowledgePage.create({ data: {
        organizationId: f.org.id, teamId: f.team.id, projectId: f.space.projectId, spaceId: f.space.id,
        kind: 'file', title: 'Input', createdBy: f.user.id,
      } })
      await tx.attachment.update({ where: { id: attachment.id }, data: { knowledgePageId: created.id } })
      const version = await tx.knowledgePageVersion.create({ data: {
        organizationId: f.org.id, teamId: f.team.id, pageId: created.id,
        versionNumber: 1, attachmentId: attachment.id, authorType: 'user', authorId: f.user.id,
      } })
      return { ...created, versions: [version] }
    })
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: {
      source: { kind: 'document', pageId: page.id, versionId: page.versions[0]!.id, format: 'json', selection: {} },
      sourceAttachmentId: attachment.id,
      receiver: { agentId: f.receiver.id, channelId: f.channel.id, instructions: 'Report.' }, deliveryStatus: 'pending',
    } })
    return { attachment, page }
  })
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  await f.run(async () => {
    const denied = await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })
    assert.equal(denied.status, 'completed')
    assert.equal(denied.deliveryStatus, 'blocked')
    assert.equal(denied.reason, 'authorization_lost')
    assert.equal(await f.prisma.agentMailboxMessage.count({ where: { taskSetId: f.set.id } }), 0)
  })
  await f.run(async () => {
    await f.prisma.knowledgeSpaceMember.create({ data: {
      organizationId: f.org.id, spaceId: f.space.id, agentId: f.receiver.id,
    } })
    await f.prisma.knowledgeSpaceMember.deleteMany({ where: { spaceId: f.space.id, agentId: f.agent.id } })
    await f.prisma.taskSet.update({ where: { id: f.set.id }, data: { deliveryStatus: 'pending', reason: null } })
  })
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  const mail = await f.run(async () => {
    const mail = await f.prisma.agentMailboxMessage.findFirstOrThrow({ where: { taskSetId: f.set.id } })
    const input = { ...mail, taskSetId: f.set.id, toAgentId: f.receiver.id }
    assert.equal(await authorizeTaskSetMailbox(f.prisma, input), 'ready')
    return input
  })
  await f.run(() => f.prisma.knowledgePage.update({ where: { id: page.id }, data: { sensitivityTier: 'restricted' } }))
  await assert.rejects(f.run(() => authorizeTaskSetMailbox(f.prisma, mail)), /source document is not accessible/)
  await f.run(() => finalizeTaskSet(f.deps, f.set.id))
  await f.run(async () => {
    const revoked = await f.prisma.taskSet.findUniqueOrThrow({ where: { id: f.set.id } })
    assert.equal(revoked.status, 'completed')
    assert.equal(revoked.deliveryStatus, 'blocked')
    assert.ok(attachment.id)
  })
})
