import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { canUserReadDisclosureBasis, DEV_SECTION_SCOPE, resolveRoomSharedMessages } from '@nessie/runtime'
import { sharedAgentDmKey } from '@nessie/schemas'

import {
  listThreadMessages,
  mapMessageRecordWithAttachments,
  messageInclude,
} from '../src/services/message-read-model.js'
import { ThreadMessageRecordSchema } from '../src/contracts/messaging.js'
import { seed } from './disclosure-read-fixtures.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('Dev revocation withholds a published build reply even with a room grant', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const { agentId, organizationId, teamId, channelId, threadId, insiderId, outsiderId, projectId } =
    await seed(prisma, suffix)
  await prisma.project.update({ where: { id: projectId }, data: { visibility: 'public' } })
  const content = 'The release worker has two jobs.'
  const basis = [{ scopeType: DEV_SECTION_SCOPE, scopeId: teamId }, { scopeType: 'project', scopeId: projectId }]
  const post = await prisma.message.create({
    data: { threadId, agentId, role: 'assistant', content, metadata: { detail: content },
      basisScopes: { create: basis.map(scope => ({ ...scope, organizationId })) } },
    include: messageInclude,
  })
  const feed = async (viewerUserId: string) => (await listThreadMessages(prisma, threadId, {
    organizationId, teamId, viewerUserId, personDisplays: { resolve: async () => [], invalidateOrganization() {} },
  })).data.find(row => row.id === post.id)
  const subject = { agentId, basis, messageId: post.id }
  const deliver = () => canUserReadDisclosureBasis(prisma,
    { ...subject, channelId, organizationId, userId: outsiderId })
  const before = await feed(outsiderId)
  assert.equal(before?.content, content)
  assert.equal(before?.restrictedSources, undefined)
  assert.equal(await deliver(), true)
  await prisma.disclosureGrant.create({ data: { audienceId: channelId, audienceKind: 'channel',
    grantedByUserId: insiderId, messageId: post.id, organizationId } })
  const deny = await prisma.teamSectionRule.create({
    data: { teamId, subject: outsiderId, section: 'dev', allowed: false },
  })
  assert.equal((await feed(insiderId))?.content, content)
  const denied = await feed(outsiderId)
  assert.equal(denied?.restricted, true)
  assert.equal(JSON.stringify(denied).includes(content), false)
  assert.equal((await mapMessageRecordWithAttachments(prisma, post, {
    channelId, organizationId, teamId, userId: outsiderId,
  })).restricted, true)
  assert.equal(await deliver(), false)
  assert.equal((await resolveRoomSharedMessages(prisma, { organizationId, channelId, messages: [subject] })).size, 0)
  await prisma.teamSectionRule.deleteMany({ where: { teamId, subject: deny.subject, section: 'dev' } })
  assert.equal((await feed(outsiderId))?.content, content)
})

runDatabaseTest('the thread feed echoes retry keys only on readable posts by the viewer', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })

  const s = await seed(prisma, suffix)
  const oldSend = randomUUID()
  const newSend = randomUUID()
  const deleted = randomUUID()
  const withheld = randomUUID()
  const post = { content: 'Same words', role: 'user' as const, threadId: s.threadId, userId: s.insiderId }
  await prisma.message.createMany({
    data: [
      { ...post, id: oldSend, clientMessageId: 'old-key' },
      { ...post, id: newSend, clientMessageId: 'new-key' },
      { ...post, id: deleted, clientMessageId: 'deleted-key', deletedAt: new Date() },
      { ...post, id: withheld, clientMessageId: 'withheld-key' },
    ],
  })
  await prisma.messageBasisScope.create({
    data: {
      messageId: withheld,
      organizationId: s.organizationId,
      scopeId: s.outsiderId,
      scopeType: 'user',
    },
  })

  const read = async (viewerUserId: string, includeAuthorSendKeys = true) => {
    const page = await listThreadMessages(prisma, s.threadId, {
      organizationId: s.organizationId, teamId: s.teamId, viewerUserId, includeAuthorSendKeys,
      personDisplays: { resolve: async () => [], invalidateOrganization() {} },
    })
    return new Map(ThreadMessageRecordSchema.array().parse(page.data).map(row => [row.id, row]))
  }
  const author = await read(s.insiderId)
  assert.equal(author.size, 4)
  assert.equal(author.get(oldSend)?.clientMessageId, 'old-key')
  assert.equal(author.get(newSend)?.clientMessageId, 'new-key')
  assert.equal(author.get(deleted)?.clientMessageId, undefined)
  assert.equal(author.get(withheld)?.restricted, true)
  assert.equal(author.get(withheld)?.clientMessageId, undefined)

  const otherViewer = await read(s.outsiderId)
  assert.equal(otherViewer.size, 4)
  assert.equal(otherViewer.get(newSend)?.content, post.content)
  assert.equal(otherViewer.get(withheld)?.content, post.content)
  assert.ok([...otherViewer.values()].every(row => !('clientMessageId' in row)))

  const internalRead = await read(s.insiderId, false)
  assert.equal(internalRead.size, 4)
  assert.ok([...internalRead.values()].every(row => !('clientMessageId' in row)))
})

runDatabaseTest('a withheld row carries no metadata, reactions, or reply participants', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })

  const s = await seed(prisma, suffix)
  const message = await prisma.message.create({
    data: {
      agentId: s.agentId,
      content: 'The acquisition closes on the 14th.',
      // Metadata is derived from the content: the admin renders cards from it,
      // including an actionable Continue button, outside the placeholder branch.
      metadata: { runStop: { continuable: true, runId: 'run-x', stopReason: 'token_limit' } },
      replyParticipantIds: [s.insiderId],
      role: 'assistant',
      threadId: s.threadId,
    },
  })
  await prisma.messageBasisScope.create({
    data: {
      messageId: message.id,
      organizationId: s.organizationId,
      scopeId: s.insiderId,
      scopeType: 'user',
    },
  })
  await prisma.messageReaction.create({
    data: { emoji: '👀', messageId: message.id, userId: s.insiderId },
  })

  const row = await prisma.message.findFirstOrThrow({
    where: { id: message.id },
    include: messageInclude,
  })
  const forOutsider = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: s.channelId,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.outsiderId,
  })

  assert.equal(forOutsider.restricted, true)
  assert.equal(forOutsider.metadata, undefined, 'metadata leaked through the placeholder')
  assert.deepEqual(forOutsider.reactions, [], 'reactions name who read the restricted content')
  assert.deepEqual(
    forOutsider.replyParticipantIds,
    [],
    'reply participants name who is in the private sub-conversation',
  )
  assert.ok(!JSON.stringify(forOutsider).includes('token_limit'))

  // The entitled reader still gets all of it.
  const forInsider = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: s.channelId,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.insiderId,
  })
  assert.ok(forInsider.metadata)
  assert.equal(forInsider.reactions.length, 1)
  assert.deepEqual(forInsider.replyParticipantIds, [s.insiderId])
})

runDatabaseTest('the share affordance is offered to a direct reader, not a grant recipient', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })

  const s = await seed(prisma, suffix)
  const message = await prisma.message.create({
    data: {
      agentId: s.agentId,
      content: 'Derived from the private channel.',
      role: 'assistant',
      threadId: s.threadId,
    },
  })
  // The outsider is a member of the same selected team. A team basis would
  // make them a direct reader, so use the insider's personal basis to prove
  // the grant recipient cannot share onward.
  await prisma.messageBasisScope.create({
    data: {
      messageId: message.id,
      organizationId: s.organizationId,
      scopeId: s.insiderId,
      scopeType: 'user',
    },
  })

  const row = await prisma.message.findFirstOrThrow({
    where: { id: message.id },
    include: messageInclude,
  })

  const forInsider = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: s.channelId,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.insiderId,
  })
  assert.equal(forInsider.restrictedSources, true, 'a direct reader is the one who can share')
  assert.equal(forInsider.canShareStanding, false)

  // Now let the outsider in by grant rather than by entitlement.
  await prisma.disclosureGrant.create({
    data: {
      audienceId: s.outsiderId,
      audienceKind: 'user',
      grantedByUserId: s.insiderId,
      messageId: message.id,
      organizationId: s.organizationId,
    },
  })
  const forGrantee = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: s.channelId,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.outsiderId,
  })

  assert.notEqual(forGrantee.restricted, true, 'the grant should make it readable')
  assert.equal(forGrantee.content, 'Derived from the private channel.')
  assert.equal(
    forGrantee.restrictedSources,
    undefined,
    'a grant recipient must not be offered a share the server then refuses',
  )
})

runDatabaseTest('a reply in the reader\'s own assistant DM offers no share card', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })

  const s = await seed(prisma, suffix)
  // The Personal Assistant DM sits on its own system team, so a team
  // connector's answer (DeepCRM) stamped before the sole reader's teams were
  // implied still carries that team.
  const paTeam = await prisma.team.create({
    data: { name: `pa-${suffix}`, projectId: s.projectId, systemManaged: true },
  })
  const paDm = await prisma.channel.create({
    data: {
      dmKey: `pa:${s.organizationId}:${s.insiderId}:${paTeam.id}`,
      label: 'Personal Assistant',
      members: { create: { userId: s.insiderId } },
      organizationId: s.organizationId,
      projectId: s.projectId,
      systemChannelType: 'personal_assistant',
      teamId: paTeam.id,
      type: 'dm',
      visibility: 'private',
    },
  })
  const paThread = await prisma.thread.create({ data: { channelId: paDm.id, title: 'main' } })
  const message = await prisma.message.create({
    data: {
      agentId: s.agentId,
      content: 'Our workspace has 6 object types.',
      role: 'assistant',
      threadId: paThread.id,
    },
  })
  await prisma.messageBasisScope.create({
    data: { messageId: message.id, organizationId: s.organizationId, scopeId: s.teamId, scopeType: 'team' },
  })
  await prisma.messageDisclosureSource.create({
    data: {
      messageId: message.id,
      organizationId: s.organizationId,
      sourceAuthorUserId: s.insiderId,
      sourceChannelId: paDm.id,
    },
  })

  const row = await prisma.message.findFirstOrThrow({ where: { id: message.id }, include: messageInclude })
  const single = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: paDm.id,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.insiderId,
  })
  assert.equal(single.content, 'Our workspace has 6 object types.')
  assert.equal(single.restrictedSources, undefined, 'there is nobody else in the room to share it with')

  const page = await listThreadMessages(prisma, paThread.id, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    viewerUserId: s.insiderId,
  })
  assert.equal(page.data[0]?.content, 'Our workspace has 6 object types.')
  assert.equal(page.data[0]?.restrictedSources, undefined)
  assert.equal(page.data[0]?.restricted, undefined)
})

runDatabaseTest('a reply in the reader\'s own DM with a shared agent offers no share card', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })

  const s = await seed(prisma, suffix)
  const dm = await prisma.channel.create({
    data: {
      dmKey: sharedAgentDmKey({
        agentId: s.agentId,
        organizationId: s.organizationId,
        teamId: s.teamId,
        userId: s.insiderId,
      }),
      label: 'Maxis',
      members: { create: { userId: s.insiderId } },
      organizationId: s.organizationId,
      projectId: s.projectId,
      teamId: s.teamId,
      type: 'dm',
      visibility: 'private',
    },
  })
  const thread = await prisma.thread.create({ data: { channelId: dm.id, title: 'main' } })
  const message = await prisma.message.create({
    data: {
      agentId: s.agentId,
      content: 'Both schedules are stopped.',
      role: 'assistant',
      threadId: thread.id,
    },
  })
  // Stamped before the shared-agent DM counted as a one-person room.
  await prisma.messageBasisScope.create({
    data: { messageId: message.id, organizationId: s.organizationId, scopeId: s.insiderId, scopeType: 'user' },
  })

  const row = await prisma.message.findFirstOrThrow({ where: { id: message.id }, include: messageInclude })
  const single = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: dm.id,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.insiderId,
  })
  assert.equal(single.content, 'Both schedules are stopped.')
  assert.equal(single.restrictedSources, undefined, 'there is nobody else in the room to share it with')

  const page = await listThreadMessages(prisma, thread.id, {
    organizationId: s.organizationId,
    teamId: s.teamId,
    viewerUserId: s.insiderId,
  })
  assert.equal(page.data[0]?.content, 'Both schedules are stopped.')
  assert.equal(page.data[0]?.restrictedSources, undefined)

  // The room stays one person's: the database refuses anyone else.
  await assert.rejects(
    prisma.channelMember.create({ data: { channelId: dm.id, userId: s.outsiderId } }),
    /channel_members_private_agent_home_owner|exactly its owner/,
  )
  await assert.rejects(
    prisma.channelMember.deleteMany({ where: { channelId: dm.id } }),
    /channel_members_private_agent_home_owner|exactly its owner/,
  )
})

runDatabaseTest('a reader of a private channel can share one reply built on it but no standing rule', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })

  const s = await seed(prisma, suffix)
  const privateChannel = await prisma.channel.create({
    data: {
      label: `private-${suffix}`,
      slug: `private-${suffix.slice(0, 8)}`,
      organizationId: s.organizationId,
      projectId: s.projectId,
      teamId: s.teamId,
      type: 'standard',
      visibility: 'private',
    },
  })
  await prisma.channelMember.create({ data: { channelId: privateChannel.id, userId: s.insiderId } })
  const message = await prisma.message.create({
    data: {
      agentId: s.agentId,
      content: 'Derived from the author’s private channel.',
      role: 'assistant',
      threadId: s.threadId,
    },
  })
  await prisma.messageBasisScope.create({
    data: {
      messageId: message.id,
      organizationId: s.organizationId,
      scopeId: privateChannel.id,
      scopeType: 'channel',
    },
  })
  await prisma.messageDisclosureSource.create({
    data: {
      messageId: message.id,
      organizationId: s.organizationId,
      sourceAuthorUserId: s.insiderId,
      sourceChannelId: privateChannel.id,
    },
  })

  const row = await prisma.message.findFirstOrThrow({
    where: { id: message.id },
    include: messageInclude,
  })
  const forAuthor = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: s.channelId,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.insiderId,
  })

  assert.equal(forAuthor.restrictedSources, true, 'the author may share one reply')
  assert.equal(
    forAuthor.canShareStanding,
    false,
    'private conversation lineage never offers a standing disclosure rule',
  )

  // Requester authority: another member of the channel, who wrote nothing
  // there, reads it and may share it too.
  await prisma.channelMember.create({ data: { channelId: privateChannel.id, userId: s.outsiderId } })
  const forMember = await mapMessageRecordWithAttachments(prisma, row, {
    channelId: s.channelId,
    organizationId: s.organizationId,
    teamId: s.teamId,
    userId: s.outsiderId,
  })
  assert.equal(forMember.restrictedSources, true, 'a reader of the conversation may share one reply')
  assert.equal(forMember.canShareStanding, false)
})
