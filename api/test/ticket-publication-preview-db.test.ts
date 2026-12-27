import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { bindTicketPublicationApproval, prepareTicketCommentPublication, ticketPublicationHash } from '@nessie/team-admin'
import { seedTicketPublication } from '../../packages/team-admin/test/ticket-publication-db-fixture.js'
import { getApprovalRequest } from '../src/services/approvals.js'
import { registerTicketPublicationPreviewRoutes } from '../src/routes/ticket-publication-preview.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwTT3wHwAEhwJaH2s03gAAAABJRU5ErkJggg==', 'base64')

const setup = async () => {
  const s = await seedTicketPublication()
  const original = await s.files.store({ organizationId: s.org.id, uploaderId: s.user.id,
    filename: 'login.png', mime: 'image/png', body: Readable.from(png),
    attribution: { organizationId: s.org.id, actorId: s.user.id, userId: s.user.id } })
  const draft = await prepareTicketCommentPublication(s.prisma, { ...s.input,
    body: `The login error is fixed.\n\n![Login](/api/attachments/${original.attachment.id})`,
    attachmentIds: [original.attachment.id], awaitsAnswer: true,
  }, { fileService: s.files, encryptionSecret: 'fixture', canOwnerReadOriginal: async () => true })
  const approval = await s.prisma.approvalRequest.create({ data: { organizationId: s.org.id,
    teamId: s.team.id, channelId: s.channel.id, runId: s.run.id, agentId: s.agent.id,
    requesterId: s.agent.id, action: 'tool.invoke', reason: 'Publish exact comment',
    continuationToken: randomUUID(), toolName: 'ticket_comment_add', argsHash: ticketPublicationHash(draft),
    resumeState: { args: draft }, requiredApproverUserId: s.user.id, expiresAt: new Date(Date.now() + 60_000) } })
  await bindTicketPublicationApproval(s.prisma, { publicationId: draft.publicationId,
    approvalId: approval.id, organizationId: s.org.id, teamId: s.team.id })
  const appFor = (userId = s.user.id, role = 'member') => {
    const actor = { actor: { actorId: userId, actorType: 'user', roles: [role] },
      tenant: { organizationId: s.org.id, teamId: s.team.id },
      actionContext: { requestId: 'ticket-publication-preview-test' },
    } as AuthorizedActionContext
    const app = Fastify()
    registerTicketPublicationPreviewRoutes(app, { prisma: s.prisma, fileService: s.files,
      requireActorContext: () => actor } as never)
    return app
  }
  return { ...s, original, draft, approval, appFor }
}

dbTest('owner preview freezes body, destination and copied image without exposing private artifact URLs', async t => {
  const s = await setup()
  t.after(s.cleanup)
  const app = s.appFor()
  t.after(() => app.close())
  const url = `/api/v1/workflows/approvals/${s.approval.id}/ticket-comment`
  const response = await app.inject({ method: 'GET', url })
  assert.equal(response.statusCode, 200, response.body)
  assert.equal(response.headers['cache-control'], 'private, no-store')
  const data = response.json().data
  assert.equal(data.expiresAt, s.approval.expiresAt.toISOString(), 'approval expires before the frozen draft')
  assert.equal(data.destination.externalKey, 'KM-1')
  assert.equal(data.awaitsAnswer, true)
  assert.equal(data.files.length, 1)
  assert.equal(data.files[0].inline, true)
  assert.ok(data.body.includes(`${url}/files/${s.draft.files[0]!.attachmentId}`))
  for (const privateId of [s.original.attachment.id, s.thread.id, s.work.id, s.run.id]) {
    assert.equal(response.body.includes(privateId), false)
  }
  const image = await app.inject({ method: 'GET', url: data.files[0].previewPath })
  assert.equal(image.statusCode, 200, image.body)
  assert.equal(image.headers['cache-control'], 'private, no-store')
  assert.equal(image.headers['content-type'], 'image/png')
  assert.equal(image.rawPayload.length, s.draft.files[0]!.sizeBytes)
  assert.equal(createHash('sha256').update(image.rawPayload).digest('hex'), s.draft.files[0]!.sha256)
})

dbTest('another person including an organization admin cannot preview the private draft or copied bytes', async t => {
  const s = await setup()
  t.after(s.cleanup)
  for (const role of ['member', 'admin']) {
    const app = s.appFor(randomUUID(), role)
    t.after(() => app.close())
    for (const suffix of ['', `/files/${s.draft.files[0]!.attachmentId}`]) {
      const response = await app.inject({ method: 'GET', url: `/api/v1/workflows/approvals/${s.approval.id}/ticket-comment${suffix}` })
      assert.equal(response.statusCode, 404, response.body)
      assert.equal(response.body.includes('login error'), false)
      assert.equal(response.body.includes(s.original.attachment.id), false)
      assert.equal(response.headers['cache-control'], 'private, no-store')
    }
  }
})

dbTest('preview closes when work or destination changes and cannot expose an unapproved file', async t => {
  const s = await setup()
  t.after(s.cleanup)
  const app = s.appFor()
  t.after(() => app.close())
  const url = `/api/v1/workflows/approvals/${s.approval.id}/ticket-comment`
  assert.equal((await app.inject({ method: 'GET', url: `${url}/files/${s.original.attachment.id}` })).statusCode, 404)
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: { externalId: randomUUID() } })
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id },
    data: { externalId: s.draft.externalIssueId } })
  await s.prisma.agentTicketWork.update({ where: { id: s.work.id }, data: { status: 'cancelled', endedAt: new Date(), endedReason: 'left_flow' } })
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
})


for (const state of ['unknown', 'completed'] as const) {
  dbTest(`the owner retains only fixed ${state} publication status after work closes the private draft`, async t => {
    const s = await setup()
    t.after(s.cleanup)
    const app = s.appFor()
    t.after(() => app.close())
    await s.prisma.approvalRequest.update({ where: { id: s.approval.id }, data: { status: 'approved',
      resolverId: s.user.id, proofConsumedAt: new Date(), context: { publicationPreview: true } } })
    await s.prisma.ticketCommentPublication.update({ where: { id: s.draft.publicationId },
      data: { state, commentId: null, expiresAt: new Date(0) } })
    await s.prisma.agentTicketWork.update({ where: { id: s.work.id }, data: { status: 'cancelled', endedAt: new Date(), endedReason: 'left_flow' } })
    const actor = { actor: { actorId: s.user.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: s.org.id, teamId: s.team.id }, actionContext: { requestId: 'closed-publication-status' } } as AuthorizedActionContext
    const status = await getApprovalRequest(s.prisma, s.approval.id, actor)
    if (state === 'unknown') assert.equal(status?.context?.['publicationUnconfirmed'], true)
    else {
      assert.equal(status?.context?.['publicationPosted'], true)
      assert.equal(status?.context?.['publicationNotCopied'], true)
    }
    assert.equal(status?.status, 'approved')
    for (const privateId of [s.original.attachment.id, s.draft.files[0]!.attachmentId, s.thread.id, s.work.id]) {
      assert.equal(JSON.stringify(status?.context).includes(privateId), false)
    }
    for (const suffix of ['', `/files/${s.draft.files[0]!.attachmentId}`]) {
      const response = await app.inject({ method: 'GET', url: `/api/v1/workflows/approvals/${s.approval.id}/ticket-comment${suffix}` })
      assert.equal(response.statusCode, 404)
      assert.equal(response.body.includes('login error'), false)
    }
    assert.equal(await getApprovalRequest(s.prisma, s.approval.id, { ...actor,
      actor: { ...actor.actor, actorId: randomUUID(), roles: ['owner'] } }), null)
  })
}

dbTest('publication expiration closes its draft and copied bytes even while approval metadata remains pending', async t => {
  const s = await setup()
  t.after(s.cleanup)
  const app = s.appFor()
  t.after(() => app.close())
  const earlier = new Date(s.approval.expiresAt.getTime() - 10_000)
  await s.prisma.ticketCommentPublication.update({ where: { id: s.draft.publicationId }, data: { expiresAt: earlier } })
  const preview = await app.inject({ method: 'GET', url: `/api/v1/workflows/approvals/${s.approval.id}/ticket-comment` })
  assert.equal(preview.statusCode, 200, preview.body)
  assert.equal(preview.json().data.expiresAt, earlier.toISOString(), 'the client sees the actual access deadline')
  await s.prisma.ticketCommentPublication.update({ where: { id: s.draft.publicationId },
    data: { expiresAt: new Date(Date.now() - 1_000) } })
  for (const suffix of ['', `/files/${s.draft.files[0]!.attachmentId}`]) {
    const response = await app.inject({ method: 'GET', url: `/api/v1/workflows/approvals/${s.approval.id}/ticket-comment${suffix}` })
    assert.equal(response.statusCode, 404)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.equal(response.body.includes('login error'), false)
  }
  assert.equal((await s.prisma.approvalRequest.findUniqueOrThrow({ where: { id: s.approval.id } })).status, 'pending')
})
