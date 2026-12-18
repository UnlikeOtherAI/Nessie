import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { loadChannelUnreadCount, type LivePersonDisplayResolver } from '@nessie/team-admin'
import { loadUnreadReplyCounts } from '@nessie/team-admin/feed-visibility'

import { markThreadRead } from '../src/services/message-read-state.js'
import { listThreadActivity } from '../src/services/thread-activity.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/**
 * A reply an agent wrote from a team's sources carries that team as its basis.
 * Where sign-in is UOA's, the person reading it is judged by the proof their
 * request was admitted with. The acknowledgement has to be judged the same
 * way: it was rebuilt from the session's identity fields instead, which reads
 * as an outage, so the inbox listed the reply and "Mark read" answered 404.
 */
databaseTest('a sourced reply the inbox lists can be marked read with the request\'s own proof', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const externalOrgId = `ext-org-${suffix}`
  const externalTeamId = `ext-team-${suffix}`
  const subject = `sub-${suffix}`
  const organization = await prisma.organization.create({ data: { name: `mark-read-${suffix}`, externalOrgId } })
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: { name: `p-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: {
    name: `t-${suffix}`, projectId: project.id, externalOrgId, externalTeamId,
  } })
  const reader = await prisma.user.create({ data: {
    email: `reader-${suffix}@example.com`, displayName: 'Reader', uoaSub: subject,
  } })
  const author = await prisma.user.create({ data: { email: `author-${suffix}@example.com`, displayName: 'Author' } })
  await prisma.organizationMember.createMany({ data: [reader, author].map((user) => ({
    organizationId: organization.id, userId: user.id, role: 'member',
  })) })
  const joinedAt = new Date('2026-11-09T00:00:00Z')
  const channel = await prisma.channel.create({ data: {
    label: `c-${suffix}`, slug: `c-${suffix.slice(0, 8)}`, organizationId: organization.id,
    projectId: project.id, teamId: team.id, type: 'standard', visibility: 'public',
    members: { create: [{ userId: reader.id, createdAt: joinedAt }, { userId: author.id }] },
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const agent = await prisma.agent.create({ data: {
    name: `a-${suffix}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  const at = new Date('2026-11-10T15:19:00Z')
  const root = await prisma.message.create({ data: {
    threadId: thread.id, role: 'user', userId: reader.id, content: 'Update the bug', createdAt: at, replyCount: 1,
  } })
  const reply = await prisma.message.create({ data: {
    threadId: thread.id, rootMessageId: root.id, role: 'assistant', agentId: agent.id,
    content: 'The note still is not saved.', createdAt: new Date(at.getTime() + 180_000),
    basisScopes: { create: [{ organizationId: organization.id, scopeType: 'team', scopeId: team.id }] },
  } })
  await prisma.messageThreadFollow.create({ data: { rootMessageId: root.id, userId: reader.id } })

  const uoaIdentity = { organizationId: externalOrgId, subject, teamId: externalTeamId, tokenVersion: 1 }
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: reader.id, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: `mark-read-${suffix}`, uoaIdentity },
  }
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, organizationId: organization.id, userId: reader.id,
      organizationRole: 'member', teamIds: [team.id], teamRoles: { [externalTeamId]: 'member' } } }
  const admission = Object.assign(async () => allowed, {
    prepare: async () => ({ decision: allowed, receipt: {} as HumanAuthorityReceipt }),
    consume: async () => allowed,
  }) as HumanAuthorityAdmission
  const sourceActor = (await prepareActorHumanAuthority(admission, actor)).actorContext
  assert.ok(sourceActor)

  // Names are display data read from the live roster; this test is not about them.
  const personDisplays = { resolve: async () => [] } as unknown as LivePersonDisplayResolver
  const inbox = () => listThreadActivity(prisma, {
    organizationId: organization.id, personDisplays, sourceActor, teamId: team.id, uoaIdentity, userId: reader.id,
  })
  const listed = await inbox()
  assert.equal(listed.data.unreadTotal, 1)
  assert.equal(listed.data.items[0]?.latestReply.id, reply.id, 'the inbox shows the sourced reply as unread')
  assert.equal(await loadChannelUnreadCount(prisma, channel.id, reader.id), 1)

  assert.equal(await markThreadRead(prisma, {
    organizationId: organization.id, teamId: team.id, uoaIdentity, sourceActor,
    rootMessageId: root.id, lastReadMessageId: reply.id, threadId: thread.id, userId: reader.id,
  }), true, 'what the inbox lists, the acknowledgement accepts')

  assert.equal((await loadUnreadReplyCounts(prisma, [root.id], reader.id)).get(root.id) ?? 0, 0)
  assert.equal(await loadChannelUnreadCount(prisma, channel.id, reader.id), 0)
  const after = await inbox()
  assert.equal(after.data.unreadTotal, 0)
  assert.equal(after.data.items[0]?.unread, false)

  // Somebody the request's proof does not place in that team still cannot
  // advance a cursor over a reply they may not read.
  const outsider = await prisma.user.create({ data: {
    email: `outsider-${suffix}@example.com`, displayName: 'Outsider', uoaSub: `other-${suffix}`,
  } })
  await prisma.organizationMember.create({ data: {
    organizationId: organization.id, userId: outsider.id, role: 'member',
  } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: outsider.id, createdAt: joinedAt } })
  assert.equal(await markThreadRead(prisma, {
    organizationId: organization.id, teamId: team.id,
    rootMessageId: root.id, lastReadMessageId: reply.id, threadId: thread.id, userId: outsider.id,
  }), false)
  assert.equal((await loadUnreadReplyCounts(prisma, [root.id], outsider.id)).get(root.id), 1)
})
