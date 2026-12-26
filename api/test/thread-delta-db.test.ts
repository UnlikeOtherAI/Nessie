import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { applyReplyBookkeeping } from '@nessie/runtime'

import { softDeleteMessage, updateMessage } from '../src/services/message-edit.js'
import { toggleUserReaction } from '../src/services/message-reactions.js'
import { listThreadMessages } from '../src/services/message-read-model.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('scrolled thread message delta returns edits, user/agent reactions, replies, soft-deletes, disclosure changes, and attachments in view', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const org = await prisma.organization.create({ data: { name: `DeltaThread ${suffix}` } })
  const [viewer, author] = await Promise.all([
    prisma.user.create({ data: { displayName: 'Viewer', email: `dv-${suffix}@example.test` } }),
    prisma.user.create({ data: { displayName: 'Author', email: `da-${suffix}@example.test` } }),
  ])
  const project = await prisma.project.create({ data: { name: `Proj ${suffix}`, organizationId: org.id, visibility: 'public' } })
  const team = await prisma.team.create({ data: { name: `Team ${suffix}`, projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: org.id, userId: viewer.id, role: 'member' },
    { organizationId: org.id, userId: author.id, role: 'member' },
  ] })
  await prisma.teamMember.createMany({ data: [
    { teamId: team.id, userId: viewer.id, role: 'member' },
    { teamId: team.id, userId: author.id, role: 'member' },
  ] })
  const channel = await prisma.channel.create({
    data: {
      label: 'delta-room',
      slug: `delta-${suffix.slice(0, 8)}`,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
      type: 'standard',
      visibility: 'public',
      members: { create: [{ userId: viewer.id }, { userId: author.id }] },
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'General' } })
  const agent = await prisma.agent.create({
    data: { name: `Bot ${suffix}`, organizationId: org.id, teamId: team.id, visibility: 'team' },
  })

  t.after(async () => {
    await prisma.project.updateMany({ where: { organizationId: org.id }, data: { archivedAt: null } })
    await prisma.organization.deleteMany({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [viewer.id, author.id] } } })
    await prisma.$disconnect()
  })

  const baseMs = Date.now() - 10 * 60_000
  const mkMsg = (offsetSec: number, content: string) =>
    prisma.message.create({
      data: {
        threadId: thread.id,
        role: 'user',
        userId: author.id,
        content,
        createdAt: new Date(baseMs + offsetSec * 1000),
        updatedAt: new Date(baseMs + offsetSec * 1000),
      },
    })

  const unloadedOld = await mkMsg(10, 'Too old for current viewport')
  const scrolledEdit = await mkMsg(60, 'Original scrolled message')
  const scrolledReact = await mkMsg(70, 'Scrolled message for reactions')
  const scrolledReplyRoot = await mkMsg(80, 'Scrolled message for replies')
  const scrolledDelete = await mkMsg(90, 'Scrolled message to delete')
  const scrolledAttach = await mkMsg(100, 'Scrolled message for attachment')
  const latestMsg = await mkMsg(120, 'Latest visible message')

  const personDisplays = {
    resolve: async (_db: PrismaClient, req: { userIds: readonly string[] }) =>
      req.userIds.map((userId) => ({ userId, displayName: userId === viewer.id ? 'Viewer' : 'Author' })),
  }

  const initialPage = await listThreadMessages(prisma, thread.id, {
    limit: 20, organizationId: org.id, teamId: team.id, viewerUserId: viewer.id, personDisplays,
  })
  assert.ok(initialPage.syncAt)

  const backdateThread = () =>
    prisma.$executeRaw`UPDATE "messages" SET "updated_at" = NOW() - INTERVAL '30 seconds' WHERE "thread_id" = ${thread.id}::uuid`

  await backdateThread()
  const deltaAnchor = new Date(Date.now() - 1000).toISOString()

  // 1. Edit message older than viewport (excluded by fromCreatedAt)
  await updateMessage(prisma, {
    messageId: unloadedOld.id, threadId: thread.id, userId: author.id, content: 'Edited unloaded old',
  })
  // 2. Edit message on scrolled page 2
  const editRes = await updateMessage(prisma, {
    messageId: scrolledEdit.id, threadId: thread.id, userId: author.id, content: 'Edited scrolled message!',
  })
  assert.equal(editRes.kind, 'updated')
  // 3. User reaction add via service
  const reactRes = await toggleUserReaction(prisma, {
    messageId: scrolledReact.id, threadId: thread.id, userId: viewer.id, emoji: '👍', organizationId: org.id,
  })
  assert.equal(reactRes.kind, 'created')
  // 4. Worker/agent direct DB reaction insert (verifies Postgres trigger on message_reactions)
  await prisma.messageReaction.create({
    data: { messageId: latestMsg.id, agentId: agent.id, emoji: '🚀' },
  })
  // 5. Reply added via applyReplyBookkeeping
  const reply = await prisma.message.create({
    data: {
      threadId: thread.id, role: 'user', userId: author.id,
      rootMessageId: scrolledReplyRoot.id, content: 'A reply on scrolled root',
    },
  })
  await applyReplyBookkeeping(prisma, {
    rootMessageId: scrolledReplyRoot.id,
    replyCreatedAt: reply.createdAt,
    authorId: author.id,
  })
  // 6. Soft-delete message on scrolled page 2
  const delRes = await softDeleteMessage(prisma, {
    messageId: scrolledDelete.id, threadId: thread.id, userId: author.id,
  })
  assert.equal(delRes.kind, 'deleted')
  // 7. Attachment added directly in DB (verifies Postgres trigger on attachments)
  await prisma.attachment.create({
    data: {
      organizationId: org.id,
      messageId: scrolledAttach.id,
      kind: 'file',
      filename: 'spec.txt',
      mime: 'text/plain',
      sizeBytes: 12,
      storageKey: `test/${randomUUID()}`,
    },
  })
  // 8. Brand-new message posted after initial load
  const brandNew = await prisma.message.create({
    data: { threadId: thread.id, role: 'user', userId: author.id, content: 'Brand new message' },
  })

  const delta = await listThreadMessages(prisma, thread.id, {
    updatedSince: deltaAnchor,
    fromCreatedAt: scrolledEdit.createdAt.toISOString(),
    organizationId: org.id,
    teamId: team.id,
    viewerUserId: viewer.id,
    personDisplays,
  })
  const byId = new Map(delta.data.map((m) => [m.id, m]))

  assert.equal(byId.has(unloadedOld.id), false, 'messages older than viewport must not be returned')
  assert.equal(byId.get(scrolledEdit.id)?.content, 'Edited scrolled message!')
  assert.ok(byId.get(scrolledEdit.id)?.editedAt, 'editedAt must be present')
  assert.ok(byId.get(scrolledReact.id)?.reactions.some((r) => r.emoji === '👍'), 'user reaction must arrive in delta')
  assert.ok(byId.get(latestMsg.id)?.reactions.some((r) => r.emoji === '🚀'), 'agent reaction trigger must bump updated_at')
  assert.equal(byId.get(scrolledReplyRoot.id)?.replyCount, 1, 'reply count update must arrive in delta')
  assert.ok(byId.get(scrolledDelete.id)?.deletedAt, 'soft-delete tombstone must arrive in delta')
  assert.equal(byId.get(scrolledAttach.id)?.attachmentCount, 1, 'attachment trigger must bump updated_at')
  assert.equal(byId.get(brandNew.id)?.content, 'Brand new message', 'new message must arrive in delta')

  // 9. Soft-deleting the reply bumps parent root's updated_at
  await backdateThread()
  const afterReplyAnchor = new Date(Date.now() - 1000).toISOString()
  const delReplyRes = await softDeleteMessage(prisma, {
    messageId: reply.id, threadId: thread.id, userId: author.id,
  })
  assert.equal(delReplyRes.kind, 'deleted')
  const replyDelDelta = await listThreadMessages(prisma, thread.id, {
    updatedSince: afterReplyAnchor,
    fromCreatedAt: scrolledEdit.createdAt.toISOString(),
    organizationId: org.id,
    teamId: team.id,
    viewerUserId: viewer.id,
    personDisplays,
  })
  assert.ok(
    replyDelDelta.data.some((m) => m.id === scrolledReplyRoot.id),
    'soft-deleting a reply must surface parent root update in thread delta',
  )

  // 10. Disclosure grant creation & revocation trigger bumps messages.updated_at
  await backdateThread()
  const grantAnchor = new Date(Date.now() - 1000).toISOString()
  const grant = await prisma.disclosureGrant.create({
    data: {
      organizationId: org.id,
      messageId: scrolledEdit.id,
      grantedByUserId: author.id,
      audienceKind: 'user',
      audienceId: viewer.id,
      teamId: team.id,
    },
  })
  const grantDelta = await listThreadMessages(prisma, thread.id, {
    updatedSince: grantAnchor,
    fromCreatedAt: scrolledEdit.createdAt.toISOString(),
    organizationId: org.id,
    teamId: team.id,
    viewerUserId: viewer.id,
    personDisplays,
  })
  assert.ok(grantDelta.data.some((m) => m.id === scrolledEdit.id), 'disclosure grant insert must bump updated_at')

  await backdateThread()
  const revokeAnchor = new Date(Date.now() - 1000).toISOString()
  await prisma.disclosureGrant.update({
    where: { id: grant.id },
    data: { revokedAt: new Date() },
  })
  const revokeDelta = await listThreadMessages(prisma, thread.id, {
    updatedSince: revokeAnchor,
    fromCreatedAt: scrolledEdit.createdAt.toISOString(),
    organizationId: org.id,
    teamId: team.id,
    viewerUserId: viewer.id,
    personDisplays,
  })
  assert.ok(revokeDelta.data.some((m) => m.id === scrolledEdit.id), 'disclosure grant revoke must bump updated_at')

  // 11. Regression C2: editing a message with an ACTIVE disclosure grant must NOT fail with SQLSTATE 27000
  const activeGrant = await prisma.disclosureGrant.create({
    data: {
      organizationId: org.id,
      messageId: scrolledEdit.id,
      grantedByUserId: author.id,
      audienceKind: 'channel',
      audienceId: channel.id,
      teamId: team.id,
    },
  })
  const editSharedRes = await updateMessage(prisma, {
    messageId: scrolledEdit.id, threadId: thread.id, userId: author.id, content: 'Edited while shared!',
  })
  assert.equal(editSharedRes.kind, 'updated', 'editing a shared message must succeed without nested trigger collision')

  // 12. Regression F11: UPDATE attachments SET message_id = ... bumps messages.updated_at
  const orphanAttachment = await prisma.attachment.create({
    data: {
      organizationId: org.id,
      kind: 'file',
      filename: 'linked-later.txt',
      mime: 'text/plain',
      sizeBytes: 8,
      storageKey: `test/${randomUUID()}`,
    },
  })
  await backdateThread()
  const linkAnchor = new Date(Date.now() + 50_000).toISOString()
  await prisma.$executeRaw`UPDATE "messages" SET "updated_at" = NOW() - INTERVAL '5 minutes' WHERE "thread_id" = ${thread.id}::uuid`
  await prisma.attachment.update({
    where: { id: orphanAttachment.id },
    data: { messageId: scrolledAttach.id },
  })
  const linkDelta = await listThreadMessages(prisma, thread.id, {
    updatedSince: new Date(Date.now() - 5_000).toISOString(),
    fromCreatedAt: scrolledEdit.createdAt.toISOString(),
    organizationId: org.id,
    teamId: team.id,
    viewerUserId: viewer.id,
    personDisplays,
  })
  assert.ok(linkDelta.data.some((m) => m.id === scrolledAttach.id), 'linking attachment by UPDATE must bump updated_at')
  assert.ok(linkAnchor)
  // In-place changes count too: an attachment renamed, a reaction edited.
  await prisma.$executeRaw`UPDATE "messages" SET "updated_at" = NOW() - INTERVAL '5 minutes' WHERE "thread_id" = ${thread.id}::uuid`
  await prisma.attachment.update({ where: { id: orphanAttachment.id }, data: { filename: 'renamed.txt' } })
  await prisma.messageReaction.updateMany({ where: { messageId: latestMsg.id, agentId: agent.id }, data: { emoji: '👀' } })
  const touched = await prisma.message.findMany({
    where: { threadId: thread.id, updatedAt: { gt: new Date(Date.now() - 60_000) } }, select: { id: true },
  })
  assert.deepEqual(touched.map((m) => m.id).sort(), [scrolledAttach.id, latestMsg.id].sort())

  // 13. Regression H4: restricted message with basisScopes is always re-evaluated on delta even without updated_at bump
  const secretChannel = await prisma.channel.create({
    data: {
      label: 'secret-src',
      slug: `secret-${suffix.slice(0, 8)}`,
      organizationId: org.id,
      projectId: project.id,
      teamId: team.id,
      type: 'standard',
      visibility: 'private',
      members: { create: [{ userId: author.id }] },
    },
  })
  const restrictedMsg = await prisma.message.create({
    data: {
      threadId: thread.id,
      role: 'assistant',
      agentId: agent.id,
      content: 'Secret source summary',
      createdAt: new Date(baseMs + 110 * 1000),
      updatedAt: new Date(baseMs + 110 * 1000),
      basisScopes: { create: [{ organizationId: org.id, scopeType: 'channel', scopeId: secretChannel.id }] },
    },
  })
  await prisma.$executeRaw`UPDATE "messages" SET "updated_at" = NOW() - INTERVAL '10 minutes' WHERE "id" = ${restrictedMsg.id}::uuid`
  const restrictedDelta = await listThreadMessages(prisma, thread.id, {
    updatedSince: new Date().toISOString(),
    fromCreatedAt: scrolledEdit.createdAt.toISOString(),
    organizationId: org.id,
    teamId: team.id,
    viewerUserId: viewer.id,
    personDisplays,
  })
  const projectedRestricted = restrictedDelta.data.find((m) => m.id === restrictedMsg.id)
  assert.ok(projectedRestricted, 'basis-scoped row must be re-evaluated in delta')
  assert.equal(projectedRestricted?.restricted, true, 'unentitled viewer must see restricted=true')
  assert.equal(projectedRestricted?.content, '', 'unentitled viewer must see empty content')

  // 14. Regression H2: revoking a disclosure grant in an ARCHIVED project must NOT fail with PROJECT_ARCHIVED
  const archiveGrant = await prisma.disclosureGrant.create({
    data: {
      organizationId: org.id,
      messageId: latestMsg.id,
      grantedByUserId: author.id,
      audienceKind: 'user',
      audienceId: viewer.id,
      teamId: team.id,
    },
  })
  await prisma.project.update({ where: { id: project.id }, data: { archivedAt: new Date() } })
  await prisma.disclosureGrant.update({ where: { id: archiveGrant.id }, data: { revokedAt: new Date() } })
  assert.ok(activeGrant.id)
})
