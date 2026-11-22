import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import {
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  type AuthorizedActionContext,
} from '@nessie/schemas'

import { listUserAlerts } from '../src/services/alerts.js'
import { resolveChannelMentionAudience } from '../src/services/channel-mention-audience.js'
import { canSendDirectText } from '../src/services/direct-text-recipient.js'
import { findOrCreateDmChannel } from '../src/services/channel-dms.js'
import { CreateThreadMessageBodySchema } from '../src/contracts/messaging.js'
import { addMemberToChannel } from '../src/services/channel-members.js'
import { findPendingAgentInvites, resolveAgentMentionsForSend } from '../src/services/message-agent-mentions.js'
import { createThreadMessage } from '../src/services/message-create.js'
import { resolveHumanMessageMentions } from '../src/services/message-human-mentions.js'
import type { UoaIdentityDirectory } from '../src/services/uoa-identity-directory.js'

/**
 * Who an @mention can address (`docs/standards/user-alerts.md` → "Who a
 * mention can address").
 *
 * Against a real database because the guarantees are rows: which `UserAlert`
 * rows the message-create transaction writes, which of them
 * `visibleUserAlertWhere` lets surface, and which people the pre-send audience
 * read names as outsiders. A private channel's non-member must receive nothing
 * that carries the message; an open channel's non-member is addressable.
 */

const suite = 'c3e9'
const id = (n: string) => `00000000-0000-4000-8000-${suite}${n}`
const orgId = id('00000001')
const projectId = id('00000002')
const teamId = id('00000003')
const privateChannelId = id('00000004')
const publicChannelId = id('00000005')
const dmChannelId = id('00000006')
const privateThreadId = id('00000007')
const publicThreadId = id('00000008')
const otherOrganizationId = id('00000009')
const otherProjectId = id('0000000a')
const otherTeamId = id('0000000b')
const globalManagerId = id('0000000c')
const otherOrgAgentId = id('0000000d')
const otherTeamAgentId = id('0000000e')
const privateAgentId = id('0000000f')
const deletedAgentId = id('00000020')
const paAgentId = id('00000021')
const externalAgentId = id('00000022')

const authorId = id('00000010')
const memberId = id('00000011')
const outsiderId = id('00000012')
const deactivatedId = id('00000013')
const strangerId = id('00000014') // a principal with no membership of this organisation
const userIds = [authorId, memberId, outsiderId, deactivatedId, strangerId]

const dbTest = process.env.DATABASE_URL ? test : test.skip

const actorFor = (userId: string): AuthorizedActionContext => ({
  actor: { actorType: 'user', actorId: userId, roles: ['member'] },
  tenant: {
    organizationId: parseOrganizationId(orgId),
    projectId: parseProjectId(projectId),
    teamId: parseTeamId(teamId),
  },
  actionContext: { requestId: `req-mentions-${userId}`, teamId: parseTeamId(teamId) },
})

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `org-mentions-${suite}` } })
  await prisma.user.createMany({
    data: [
      { id: authorId, displayName: 'Ada Author' },
      { id: memberId, displayName: 'Mia Member' },
      { id: outsiderId, displayName: 'Otto Outsider' },
      { id: deactivatedId, displayName: 'Dora Gone' },
      { id: strangerId, displayName: 'Sam Stranger' },
    ].map((user, index) => ({ ...user, email: `org-mentions-${suite}-${index}@test.local` })),
  })
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: orgId, userId: authorId },
      { organizationId: orgId, userId: memberId },
      { organizationId: orgId, userId: outsiderId },
      { deactivatedAt: new Date(), organizationId: orgId, userId: deactivatedId },
    ],
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `t-${suite}`, projectId } })
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.teamMember.createMany({ data: [authorId,memberId,outsiderId,deactivatedId]
    .map(userId => ({ teamId,userId })) })
  const channelBase = { organizationId: orgId, projectId, teamId }
  await prisma.channel.create({
    data: { ...channelBase, id: privateChannelId, label: `priv-${suite}`, slug: `priv-${suite}`, visibility: 'private' },
  })
  await prisma.channel.create({
    data: { ...channelBase, id: publicChannelId, label: `pub-${suite}`, slug: `pub-${suite}`, visibility: 'public' },
  })
  await prisma.channel.create({
    data: {
      ...channelBase,
      dmKey: [orgId, teamId, ...[authorId, memberId].sort()].join(':'),
      id: dmChannelId,
      label: `dm-${suite}`,
      type: 'dm',
      visibility: 'private',
    },
  })
  await prisma.channelMember.createMany({
    data: [
      { channelId: privateChannelId, userId: authorId },
      { channelId: privateChannelId, userId: memberId },
      // Retained after deactivation: membership alone is never current access.
      { channelId: privateChannelId, userId: deactivatedId },
      { channelId: publicChannelId, userId: authorId },
      { channelId: dmChannelId, userId: authorId },
      { channelId: dmChannelId, userId: memberId },
    ],
  })
  await prisma.thread.createMany({
    data: [
      { channelId: privateChannelId, id: privateThreadId },
      { channelId: publicChannelId, id: publicThreadId },
    ],
  })
}

const cleanup = async (prisma: PrismaClient) => {
  await prisma.agent.deleteMany({ where: { organizationId: { in: [orgId, otherOrganizationId] } } })
  await prisma.userAlert.deleteMany({ where: { organizationId: orgId } })
  await prisma.auditLog.deleteMany({ where: { organizationId: orgId } })
  await prisma.messageThreadFollow.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.message.deleteMany({ where: { thread: { channel: { organizationId: orgId } } } })
  await prisma.thread.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.channelMember.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.channel.deleteMany({ where: { organizationId: orgId } })
  await prisma.project.updateMany({ where: { id: projectId }, data: { teamId: null } })
  await prisma.team.deleteMany({ where: { id: teamId } })
  await prisma.project.updateMany({ where: { id: otherProjectId }, data: { teamId: null } })
  await prisma.team.deleteMany({ where: { id: otherTeamId } })
  await prisma.project.deleteMany({ where: { id: otherProjectId } })
  await prisma.project.deleteMany({ where: { id: projectId } })
  await prisma.organizationMember.deleteMany({ where: { userId: { in: userIds } } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
  await prisma.organization.deleteMany({ where: { id: otherOrganizationId } })
}

const withDb = async (run: (prisma: PrismaClient, actor: AuthorizedActionContext) => Promise<void>) => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await seed(prisma)
    const prepared = await prepareActorHumanAuthority(
      createUoaHumanAdmission(prisma, { uoaConfigured: false }), actorFor(authorId),
    )
    assert.equal(prepared.decision.status, 'allowed')
    assert.ok(prepared.actorContext)
    await run(prisma, prepared.actorContext)
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

const mentionedUserIdsOf = (metadata: unknown): string[] =>
  ((metadata as { mentions?: { userIds?: string[] } } | null)?.mentions?.userIds ?? [])

const visibleAlerts = async (prisma: PrismaClient, userId: string) =>
  (await listUserAlerts(prisma, { organizationId: orgId, userId })).data

dbTest('a private channel non-member mentioned without an invite receives nothing', async () => {
  await withDb(async (prisma, actor) => {
    const result = await createThreadMessage(prisma, {
      actorContext: actor,
      content: '@Otto Outsider and @Mia Member, the salary numbers are in',
      threadId: privateThreadId,
      userId: authorId,
    })
    assert.equal(result.kind, 'created')
    if (result.kind !== 'created') return

    // Not a mention: the push job is built from these ids, so nothing framed
    // as a mention — and no content snippet — can be queued for the outsider.
    assert.deepEqual(mentionedUserIdsOf(result.message.metadata), [memberId])
    assert.deepEqual(result.alertedUserIds, [memberId])
    assert.equal(await prisma.userAlert.count({ where: { userId: outsiderId } }), 0)
    assert.equal(
      await prisma.messageThreadFollow.count({ where: { userId: outsiderId } }),
      0,
      'a non-member does not follow a private thread',
    )
    assert.deepEqual(await visibleAlerts(prisma, outsiderId), [])
    assert.equal((await visibleAlerts(prisma, memberId)).length, 1)
  })
})

dbTest('a stray mention alert in a private channel never surfaces to a non-member', async () => {
  await withDb(async (prisma) => {
    const message = await prisma.message.create({
      data: { content: 'secret', role: 'user', threadId: privateThreadId, userId: authorId },
    })
    await prisma.userAlert.create({
      data: {
        channelId: privateChannelId,
        kind: 'mention',
        messageId: message.id,
        organizationId: orgId,
        threadId: privateThreadId,
        userId: outsiderId,
      },
    })
    assert.deepEqual(await visibleAlerts(prisma, outsiderId), [])
  })
})

dbTest('inviting the outsider first makes the same send a real mention', async () => {
  await withDb(async (prisma, actor) => {
    const audience = await resolveChannelMentionAudience(prisma, actor, {
      channelId: privateChannelId,
      userIds: [outsiderId, memberId, deactivatedId, strangerId, authorId],
    })
    assert.deepEqual(audience, {
      kind: 'resolved',
      // The member already reads the room; a deactivated member and a person
      // outside the organisation are never addressable, so never named.
      audience: { outsiderUserIds: [outsiderId], viewerCanAddMembers: true, unavailable: true },
    })

    assert.deepEqual(
      await addMemberToChannel(prisma, actor, {
        channelId: privateChannelId,
        userId: outsiderId,
      }),
      { kind: 'changed' },
    )
    const result = await createThreadMessage(prisma, {
      actorContext: actor,
      content: '@Otto Outsider welcome in',
      threadId: privateThreadId,
      userId: authorId,
    })
    assert.equal(result.kind, 'created')
    if (result.kind !== 'created') return
    assert.deepEqual(result.alertedUserIds, [outsiderId])
    assert.equal((await visibleAlerts(prisma, outsiderId)).length, 1)
  })
})

dbTest('active selected-team people are addressable in a public channel', async () => {
  await withDb(async (prisma, actor) => {
    const audience = await resolveChannelMentionAudience(prisma, actor, {
      channelId: publicChannelId,
      userIds: [outsiderId],
    })
    assert.deepEqual(audience, {
      kind: 'resolved',
      audience: { outsiderUserIds: [outsiderId], viewerCanAddMembers: true },
    })

    const result = await createThreadMessage(prisma, {
      actorContext: actor,
      content: '@Otto Outsider @Dora Gone @Sam Stranger have a look',
      threadId: publicThreadId,
      userId: authorId,
    })
    assert.equal(result.kind, 'created')
    if (result.kind !== 'created') return
    assert.deepEqual(mentionedUserIdsOf(result.message.metadata), [outsiderId])
    assert.deepEqual(result.alertedUserIds, [outsiderId])
    const alerts = await visibleAlerts(prisma, outsiderId)
    assert.equal(alerts.length, 1, 'the bell shows a public-channel mention to a non-member')
    assert.equal(alerts[0]?.channelId, publicChannelId)
  })
})

test('direct delivery accepts text and rejects source context or file references', () => {
  const body = { directTextRecipientId: outsiderId, content: 'Hello', clientMessageId: 'direct-retry' }
  assert.ok(CreateThreadMessageBodySchema.safeParse(body).success)
  for (const extra of [{ attachmentIds: [privateChannelId] }, { rootMessageId: privateThreadId },
    { alsoSendToChannel: true }, { agentMentions: [] }, { channelMentionUserIds: [memberId] }]) {
    assert.equal(CreateThreadMessageBodySchema.safeParse({ ...body, ...extra }).success, false)
  }
})

dbTest('a protected reply sends only its text to a teammate in a separate replayable DM', async () => {
  await withDb(async (prisma, actor) => {
    await prisma.channel.update({ where: { id: privateChannelId }, data: { visibility: 'protected' } })
    const root = await prisma.message.create({ data: { threadId: privateThreadId, role: 'user',
      userId: authorId, content: 'Private history' } })
    const content = '@Otto Outsider see you Tuesday'
    const post = await createThreadMessage(prisma, { actorContext: actor, content, threadId: privateThreadId,
      userId: authorId, rootMessageId: root.id, channelMentionUserIds: [], clientMessageId: 'reply' })
    assert.equal(post.kind, 'created')
    assert.deepEqual(await visibleAlerts(prisma, outsiderId), [])
    assert.equal(await canSendDirectText(prisma, actor, privateThreadId, outsiderId), false)
    const dm = await findOrCreateDmChannel(prisma, { actorContext: actor, organizationId: orgId,
      teamId, currentUserId: authorId, targetUserId: outsiderId })
    assert.ok(dm)
    assert.equal(await canSendDirectText(prisma, actor, dm.defaultThreadId, outsiderId), true)
    assert.equal(await canSendDirectText(prisma, actor, dm.defaultThreadId, memberId), false)
    const copy = { threadId: dm.defaultThreadId, userId: authorId, actorContext: actor,
      directTextRecipientId: outsiderId, clientMessageId: 'independent-key', content }
    const sent = await createThreadMessage(prisma, copy)
    assert.equal(sent.kind, 'created')
    if (sent.kind !== 'created') return
    assert.deepEqual(sent.channelAgents, [])
    assert.deepEqual(sent.alertedUserIds, [outsiderId])
    assert.equal(sent.linkedAttachmentCount, 0)
    assert.equal(sent.message.rootMessageId, null)
    assert.equal((await createThreadMessage(prisma, copy)).kind, 'replayed')
    assert.deepEqual(await prisma.message.findMany({ where: { threadId: dm.defaultThreadId },
      select: { content: true } }), [{ content }])
    assert.equal(await prisma.channelMember.count({ where: { userId: outsiderId, channelId: privateChannelId } }), 0)
    await prisma.teamMember.deleteMany({ where: { teamId, userId: outsiderId } })
    assert.equal(await canSendDirectText(prisma, actor, dm.defaultThreadId, outsiderId), false)
    assert.deepEqual(await addMemberToChannel(prisma, actor, { channelId: privateChannelId, userId: outsiderId }),
      { kind: 'target_not_in_organization' })
  })
})

dbTest('public channel-only sends suppress outsider alerts for a post and a reply', async () => {
  await withDb(async (prisma, actor) => {
    const content = '@Otto Outsider hello'
    const post = await createThreadMessage(prisma, { actorContext: actor, content, threadId: publicThreadId,
      userId: authorId, channelMentionUserIds: [] })
    assert.equal(post.kind, 'created')
    if (post.kind !== 'created') return
    const reply = await createThreadMessage(prisma, { actorContext: actor, content, threadId: publicThreadId,
      userId: authorId, rootMessageId: post.message.id, channelMentionUserIds: [outsiderId] })
    assert.equal(reply.kind, 'created')
    assert.deepEqual(await visibleAlerts(prisma, outsiderId), [])
    assert.equal(await prisma.messageThreadFollow.count({ where: { userId: outsiderId } }), 0)
    const audience = await resolveChannelMentionAudience(prisma, actorFor(outsiderId), {
      channelId: publicChannelId, userIds: [memberId] })
    assert.deepEqual(audience, { kind: 'resolved', audience: { outsiderUserIds: [memberId], viewerCanAddMembers: false } })
  })
})

dbTest('selected human IDs distinguish channel members with identical names', async () => {
  await withDb(async (prisma, actor) => {
    const channelId = privateChannelId
    await prisma.user.update({ where: { id: memberId }, data: { displayName: 'Otto Outsider' } })
    await addMemberToChannel(prisma, actor, { channelId, userId: outsiderId })
    const post = await createThreadMessage(prisma, { actorContext: actor, content: '@Otto Outsider hello',
      threadId: privateThreadId, userId: authorId, channelMentionUserIds: [outsiderId] })
    assert.equal(post.kind, 'created')
    if (post.kind !== 'created') return
    assert.deepEqual(post.alertedUserIds, [outsiderId])
    assert.deepEqual(mentionedUserIdsOf(post.message.metadata), [outsiderId])
    assert.deepEqual(await visibleAlerts(prisma, memberId), [])

    const send = (content: string) => createThreadMessage(prisma, {
      actorContext: actor, threadId: privateThreadId, userId: authorId, content,
      channelMentionUserIds: [memberId, outsiderId],
    })
    const ambiguous = await send('@Otto Outsider hello')
    assert.equal(ambiguous.kind, 'created')
    assert.deepEqual(ambiguous.alertedUserIds, [])
    assert.deepEqual(await prisma.messageThreadFollow.findMany({
      where: { rootMessageId: ambiguous.message.id }, select: { userId: true },
    }), [{ userId: authorId }])
    const both = await send('@Otto Outsider, please work with @Otto Outsider')
    assert.equal(both.kind, 'created')
    assert.deepEqual(new Set(both.alertedUserIds), new Set([memberId, outsiderId]))
    assert.deepEqual(new Set(mentionedUserIdsOf(both.message.metadata)), new Set([memberId, outsiderId]))
  })
})

dbTest('a channel post, reply and replay bind alerts and follows to the names in the submitted text', async () => {
  await withDb(async (prisma, actor) => {
    assert.deepEqual(await addMemberToChannel(prisma, actor, { channelId: privateChannelId, userId: outsiderId }),
      { kind: 'changed' })
    const source = { actorContext: actor, threadId: privateThreadId, userId: authorId,
      channelMentionUserIds: [memberId, outsiderId] }
    const post = await createThreadMessage(prisma, { ...source, content: 'Checking the @ key' })
    assert.equal(post.kind, 'created')
    assert.deepEqual(post.alertedUserIds, [])
    assert.deepEqual(mentionedUserIdsOf(post.message.metadata), [])
    const rootMessageId = post.message.id
    const followers = () => prisma.messageThreadFollow.findMany({ where: { rootMessageId },
      orderBy: { userId: 'asc' }, select: { userId: true } })
    assert.deepEqual(await followers(), [{ userId: authorId }])

    const reply = { ...source, rootMessageId, content: 'Please review, @Mia Member.', clientMessageId: 'bound-reply' }
    const result = await createThreadMessage(prisma, reply)
    assert.equal(result.kind, 'created')
    assert.deepEqual(mentionedUserIdsOf(result.message.metadata), [memberId])
    assert.deepEqual(result.alertedUserIds, [memberId])
    const replay = await createThreadMessage(prisma, { ...reply, content: '@Otto Outsider too' })
    assert.equal(replay.kind, 'replayed')
    assert.equal(replay.message.id, result.message.id)
    assert.deepEqual(await followers(), [{ userId: authorId }, { userId: memberId }])
    assert.deepEqual(await visibleAlerts(prisma, outsiderId), [])
    assert.equal((await visibleAlerts(prisma, memberId)).length, 1)
    assert.equal(await prisma.userAlert.count({ where: { organizationId: orgId, userId: outsiderId } }), 0)

    const both = await createThreadMessage(prisma, { ...source, rootMessageId,
      content: '@Mia Member, please review this with @Otto Outsider.',
      channelMentionUserIds: [memberId, outsiderId, deactivatedId] })
    assert.equal(both.kind, 'created')
    assert.deepEqual(both.alertedUserIds, [memberId, outsiderId])
    assert.deepEqual(await followers(), [{ userId: authorId }, { userId: memberId }, { userId: outsiderId }])
  })
})

dbTest('a UOA selection binds only to the name returned to the current viewer in the selected team', async () => {
  await withDb(async prisma => {
    const identity = { organizationId: 'mention-binding-org', teamId: 'mention-binding-team',
      subject: 'mention-binding-viewer', tokenVersion: 2 }
    const memberSubject = 'mention-binding-recipient'
    await prisma.organization.update({ where: { id: orgId }, data: { externalOrgId: identity.organizationId } })
    await prisma.team.update({ where: { id: teamId }, data: { externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId } })
    await prisma.user.update({ where: { id: memberId },
      data: { uoaSub: memberSubject, displayName: null, email: null } })
    let displayName = 'Current Name'
    const directory: UoaIdentityDirectory = {
      listCurrent: async input => {
        assert.deepEqual(input, { externalOrgId: identity.organizationId, externalTeamId: identity.teamId, identity })
        return [{ uoaSub: memberSubject, displayName, orgRole: 'member', status: 'ACTIVE' }]
      },
      list: async () => { throw new Error('The display cache cannot authorize a mention') },
      invalidateOrganization: () => {},
    }
    const input = { channel: { organizationId: orgId, organization: { externalOrgId: identity.organizationId },
      members: [{ user: { id: memberId, displayName: null } }] }, teamId, identity, directory,
      channelMentionUserIds: [memberId] }
    const resolve = async (content: string) =>
      (await resolveHumanMessageMentions(prisma, { ...input, content })).userIds
    assert.deepEqual(await resolve('@Mia Member'), [])
    assert.deepEqual(await resolve('@Current Name'), [memberId])
    displayName = 'Renamed Recipient'
    assert.deepEqual(await resolve('@Current Name'), [])
    assert.deepEqual(await resolve('@Renamed Recipient'), [memberId])
  })
})

dbTest('structured mentions resolve global agents in the selected organization for invitation only', async () => {
  await withDb(async (prisma) => {
    await prisma.organization.create({ data: { id: otherOrganizationId, name: `other-mentions-${suite}` } })
    await prisma.project.create({ data: { id: otherProjectId, name: `other-${suite}`, organizationId: orgId } })
    await prisma.team.create({ data: { id: otherTeamId, name: `other-team-${suite}`, projectId: otherProjectId } })
    await prisma.project.update({ where: { id: otherProjectId }, data: { teamId: otherTeamId } })

    await prisma.agent.createMany({
      data: [
        { id: globalManagerId, name: 'Project Manager', organizationId: orgId,
          systemManaged: true, systemSlug: `pm-${suite}`, agentKind: 'shared',
          visibility: 'team', surfacePolicy: 'shared', executionMode: 'inference' },
        { id: otherOrgAgentId, name: 'Other Org', organizationId: otherOrganizationId,
          systemManaged: true, systemSlug: `other-org-${suite}`, agentKind: 'shared',
          visibility: 'team', surfacePolicy: 'shared', executionMode: 'inference' },
        { id: otherTeamAgentId, name: 'Other Team', organizationId: orgId, teamId: otherTeamId,
          agentKind: 'shared', visibility: 'team', executionMode: 'inference' },
        { id: privateAgentId, name: 'Private', organizationId: orgId, teamId,
          agentKind: 'shared', visibility: 'private', ownerUserId: authorId, executionMode: 'inference' },
        { id: deletedAgentId, name: 'Deleted', organizationId: orgId, teamId,
          agentKind: 'shared', visibility: 'team', executionMode: 'inference', deletedAt: new Date() },
        { id: paAgentId, name: 'Personal Assistant', organizationId: orgId,
          systemManaged: true, systemSlug: `pa-${suite}`, agentKind: 'personal_assistant', delegationMode: 'act_as_requesting_user',
          visibility: 'team', surfacePolicy: 'dm_only', executionMode: 'inference' },
        { id: externalAgentId, name: 'External', organizationId: orgId,
          systemManaged: true, systemSlug: `external-${suite}`, agentKind: 'shared',
          visibility: 'team', surfacePolicy: 'shared', executionMode: 'external_mcp' },
      ],
    })

    const channel = {
      adminOnlyPosting: false,
      agentBindings: [],
      organizationId: orgId,
      systemChannelType: null,
    }
    const resolve = (agentId: string) => resolveAgentMentionsForSend(prisma, {
      channel,
      content: '@Project Manager, help',
      teamId,
      userId: authorId,
      agentMentions: [{ agentId, type: 'agent' }],
    })

    const resolved = await resolve(globalManagerId)
    assert.equal(resolved.kind, 'valid')
    if (resolved.kind !== 'valid') return
    assert.deepEqual(resolved.channelAgents, [])
    assert.deepEqual(await findPendingAgentInvites(prisma, {
      channel,
      content: '@Project Manager, help',
      teamId,
      userId: authorId,
      resolved,
    }), [{ id: globalManagerId, name: 'Project Manager' }])

    for (const agentId of [otherOrgAgentId, otherTeamAgentId, privateAgentId,
      deletedAgentId, paAgentId, externalAgentId]) {
      assert.deepEqual(await resolve(agentId), { kind: 'invalid' }, agentId)
    }
    assert.equal(await prisma.agentBinding.count({ where: { channelId: privateChannelId } }), 0)
    assert.equal(await prisma.run.count({ where: { agentId: globalManagerId } }), 0)
  })
})

dbTest('a DM prompts nobody and a reader outside a private channel learns nothing', async () => {
  await withDb(async (prisma, actor) => {
    assert.deepEqual(
      await resolveChannelMentionAudience(prisma, actor, {
        channelId: dmChannelId,
        userIds: [outsiderId],
      }),
      { kind: 'resolved', audience: { outsiderUserIds: [], viewerCanAddMembers: false } },
    )
    assert.deepEqual(
      await resolveChannelMentionAudience(prisma, actorFor(outsiderId), {
        channelId: privateChannelId,
        userIds: [memberId],
      }),
      { kind: 'channel_not_found' },
    )
  })
})
