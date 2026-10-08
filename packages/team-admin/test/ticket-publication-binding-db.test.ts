import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { bindTicketPublicationApproval } from '../src/ticket-publication-approval.js'
import { ticketPublicationHash } from '../src/ticket-publication-content.js'
import { prepareTicketCommentPublication } from '../src/ticket-publication-stage.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('negative approval binding rolls back, while competing valid bindings consume one exact slot', async t => {
  const s = await seedTicketPublication()
  t.after(s.cleanup)
  const draft = await prepareTicketCommentPublication(s.prisma, s.input, { fileService: s.files,
    encryptionSecret: 'fixture', canOwnerReadOriginal: async () => false })
  const data = { organizationId: s.org.id, teamId: s.team.id, channelId: s.channel.id,
    runId: s.run.id, agentId: s.agent.id, requesterId: s.agent.id, action: 'tool.invoke', reason: 'Publish exact draft',
    continuationToken: randomUUID(), toolName: 'ticket_comment_add', argsHash: ticketPublicationHash(draft),
    resumeState: { args: draft }, requiredApproverUserId: randomUUID(), expiresAt: new Date(Date.now() + 60_000) }
  const wrong = await s.prisma.approvalRequest.create({ data })
  const binding = { publicationId: draft.publicationId, organizationId: s.org.id, teamId: s.team.id }
  await assert.rejects(bindTicketPublicationApproval(s.prisma, { ...binding, approvalId: wrong.id }))
  assert.equal((await s.prisma.ticketCommentPublication.findUniqueOrThrow({
    where: { id: draft.publicationId },
  })).approvalId, null)
  const right = await s.prisma.approvalRequest.create({ data: { ...data,
    requiredApproverUserId: s.user.id, continuationToken: randomUUID() } })
  const outcomes = await Promise.allSettled([
    bindTicketPublicationApproval(s.prisma, { ...binding, approvalId: right.id }),
    bindTicketPublicationApproval(s.prisma, { ...binding, approvalId: right.id }),
  ])
  assert.equal(outcomes.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal((await s.prisma.ticketCommentPublication.findUniqueOrThrow({
    where: { id: draft.publicationId },
  })).approvalId, right.id)
})

dbTest('discard or expiry between copy and final staging cannot resurrect the draft or strand accounted bytes', async t => {
  for (const interruption of ['discard', 'expire']) {
    const s = await seedTicketPublication()
    t.after(s.cleanup)
    const original = await s.files.store({ organizationId: s.org.id, uploaderId: s.user.id,
      filename: 'screen.gif', mime: 'image/gif', body: Readable.from(Buffer.from('GIF89a-fixture')),
      attribution: { organizationId: s.org.id, actorId: s.user.id, userId: s.user.id } })
    const files = { ...s.files, openStream: async (id: string, org: string) => {
      const stream = await s.files.openStream(id, org)
      if (id !== original.attachment.id) await s.prisma.ticketCommentPublication.updateMany({
        where: { organizationId: s.org.id, state: 'staging' }, data: interruption === 'discard'
          ? { state: 'discarded' } : { expiresAt: new Date(0) },
      })
      return stream
    } }
    await assert.rejects(prepareTicketCommentPublication(s.prisma,
      { ...s.input, attachmentIds: [original.attachment.id] },
      { fileService: files, encryptionSecret: 'fixture', canOwnerReadOriginal: async () => true }))
    const row = await s.prisma.ticketCommentPublication.findFirstOrThrow({ where: { organizationId: s.org.id } })
    assert.equal(row.state, 'discarded')
    assert.equal(row.approvalId, null)
    assert.deepEqual(row.files, [])
    assert.equal(await s.prisma.attachment.count({ where: { organizationId: s.org.id } }), 1)
    const copyUsage = await s.prisma.storageUsageEvent.aggregate({
      where: { organizationId: s.org.id, uploaderId: null }, _sum: { deltaBytes: true },
    })
    assert.equal(copyUsage._sum.deltaBytes, 0n)
  }
})
