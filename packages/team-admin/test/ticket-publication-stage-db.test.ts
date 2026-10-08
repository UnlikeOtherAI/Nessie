import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { assertLiveTicketPublication } from '../src/ticket-publication-authority.js'
import { discardTicketCommentPublication } from '../src/ticket-publication-cleanup.js'
import { readFrozenPublicationFile } from '../src/ticket-publication-files.js'
import { prepareTicketCommentPublication } from '../src/ticket-publication-stage.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwTT3wHwAEhwJaH2s03gAAAABJRU5ErkJggg==', 'base64')
const secret = 'ticket-publication-fixture-secret'

dbTest('staging creates immutable accounted private copies; cleanup removes only unused copies', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  const original = await s.files.store({ organizationId: s.org.id, uploaderId: s.user.id,
    filename: 'login.png', mime: 'image/png', body: Readable.from(PNG),
    attribution: { organizationId: s.org.id, actorId: s.user.id, userId: s.user.id } })
  const draft = await prepareTicketCommentPublication(s.prisma,
    { ...s.input, body: `The login error is fixed. ![Result](/api/attachments/${original.attachment.id})`,
      attachmentIds: [original.attachment.id] },
    { fileService: s.files, encryptionSecret: secret, canOwnerReadOriginal: async (id, owner, team) => (
      id === original.attachment.id && owner === s.user.id && team === s.team.id
    ) })
  const file = draft.files[0]!
  assert.notEqual(file.attachmentId, original.attachment.id)
  const copy = await s.prisma.attachment.findUniqueOrThrow({ where: { id: file.attachmentId } })
  assert.equal(copy.uploaderId, null)
  assert.equal(copy.taskId, null)
  assert.equal(copy.executorCommandId, null)
  assert.notEqual(copy.storageKey, original.attachment.storageKey)
  assert.ok((await readFrozenPublicationFile(s.files, s.org.id, file)).length > 0)
  const stored = await s.prisma.storageUsageEvent.aggregate({
    where: { attachmentId: copy.id }, _sum: { deltaBytes: true } })
  assert.ok((stored._sum.deltaBytes ?? 0n) >= copy.sizeBytes)
  assert.equal(await discardTicketCommentPublication(s.prisma, s.files, {
    publicationId: draft.publicationId, organizationId: s.org.id, teamId: randomUUID(),
  }), false)
  assert.equal(await discardTicketCommentPublication(s.prisma, s.files, {
    publicationId: draft.publicationId, organizationId: s.org.id, teamId: s.team.id,
  }), true)
  assert.equal(await s.prisma.attachment.count({ where: { id: copy.id } }), 0)
  assert.equal(await s.prisma.attachment.count({ where: { id: original.attachment.id } }), 1)
  const net = await s.prisma.storageUsageEvent.aggregate({
    where: { attachmentId: copy.id }, _sum: { deltaBytes: true } })
  assert.equal(net._sum.deltaBytes, 0n)
})

dbTest('frozen destination and live assignment reject source rebound, revoked owner and stale work', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  const draft = await prepareTicketCommentPublication(s.prisma, s.input,
    { fileService: s.files, encryptionSecret: secret, canOwnerReadOriginal: async () => false })
  await assertLiveTicketPublication(s.prisma, draft)
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { externalId: randomUUID() } })
  await assert.rejects(assertLiveTicketPublication(s.prisma, draft))
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { externalId: draft.externalIssueId } })
  await s.prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: s.org.id, userId: s.user.id } },
    data: { deactivatedAt: new Date() },
  })
  await assert.rejects(assertLiveTicketPublication(s.prisma, draft))
  await s.prisma.organizationMember.update({
    where: { organizationId_userId: { organizationId: s.org.id, userId: s.user.id } }, data: { deactivatedAt: null },
  })
  await s.prisma.agentTicketWork.update({ where: { id: s.work.id }, data: { status: 'cancelled', endedAt: new Date(), endedReason: 'left_flow' } })
  await assert.rejects(assertLiveTicketPublication(s.prisma, draft))
})

dbTest('failed staging cleans copied bytes, refuses another private author and does not discard ambiguous publication', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  await assert.rejects(prepareTicketCommentPublication(s.prisma, { ...s.input,
    privateSources: [{ sourceChannelId: s.channel.id, sourceAuthorUserId: randomUUID() }] },
    { fileService: s.files, encryptionSecret: secret, canOwnerReadOriginal: async () => true }))
  assert.equal(await s.prisma.ticketCommentPublication.count({ where: { organizationId: s.org.id } }), 0)
  const original = await s.files.store({ organizationId: s.org.id, uploaderId: s.user.id,
    filename: 'login.png', mime: 'image/png', body: Readable.from(PNG),
    attribution: { organizationId: s.org.id, actorId: s.user.id, userId: s.user.id } })
  await assert.rejects(prepareTicketCommentPublication(s.prisma,
    { ...s.input, body: '![Unapproved](https://private.test/screenshot.png)', attachmentIds: [original.attachment.id] },
    { fileService: s.files, encryptionSecret: secret, canOwnerReadOriginal: async () => true }))
  assert.equal(await s.prisma.attachment.count({ where: { organizationId: s.org.id } }), 1)
  const row = await s.prisma.ticketCommentPublication.findFirstOrThrow({ where: { organizationId: s.org.id } })
  await s.prisma.ticketCommentPublication.update({ where: { id: row.id }, data: { state: 'unknown' } })
  assert.equal(await discardTicketCommentPublication(s.prisma, s.files, {
    organizationId: s.org.id, teamId: s.team.id, publicationId: row.id,
  }), false)
})
