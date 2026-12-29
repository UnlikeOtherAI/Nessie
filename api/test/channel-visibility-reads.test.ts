import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { changeChannelAccess } from '../src/services/channel-access-requests.js'
import { addMemberToChannel } from '../src/services/channel-members.js'
import { listThreadMessages } from '../src/services/message-read-model.js'
import { softDeleteMessage, updateMessage } from '../src/services/message-edit.js'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'

import {
  readChannelForViewer,
  readChannelRoster,
  searchChannelsForViewer,
} from '../src/services/channel-directory.js'
import { joinPublicChannel, listChannelsForUser } from '../src/services/channels.js'

/**
 * What a person may read of ONE channel, including one they are not in.
 *
 * `GET /api/v1/messaging/channels` lists rooms somebody participates in or may browse; these
 * are the two reads a direct URL makes — `GET /api/v1/messaging/channels/:channelId` and its
 * roster — which is how a protected room is reached at all, since it is
 * deliberately absent from the browse list.
 *
 * Against a real database, because every arm is a row: the `ChannelMember`
 * row, the organisation role, the channel's `visibility`, and the DM/system
 * columns that must exclude a conversation from all of it.
 *
 * The rule the whole file exists to hold: **a refusal is `null`, which the
 * route turns into `404 channel_not_found`, never a 403.** A 403 confirms the
 * room exists, and for a direct message the label alone discloses who is
 * talking to whom.
 */

const suite = 'c4e1'
const orgId = `00000000-0000-4000-8000-${suite}00000001`
const projectId = `00000000-0000-4000-8000-${suite}00000002`
const teamId = `00000000-0000-4000-8000-${suite}00000003`

const publicChannelId = `00000000-0000-4000-8000-${suite}00000010`
const protectedChannelId = `00000000-0000-4000-8000-${suite}00000011`
const dmChannelId = `00000000-0000-4000-8000-${suite}00000012`
const systemChannelId = `00000000-0000-4000-8000-${suite}00000013`

const memberUserId = `00000000-0000-4000-8000-${suite}00000020`
const outsiderUserId = `00000000-0000-4000-8000-${suite}00000021`
const adminUserId = `00000000-0000-4000-8000-${suite}00000022`
const dmPartnerUserId = `00000000-0000-4000-8000-${suite}00000023`
const deactivatedUserId = `00000000-0000-4000-8000-${suite}00000024`

const userIds = [
  memberUserId,
  outsiderUserId,
  adminUserId,
  dmPartnerUserId,
  deactivatedUserId,
]

const dbTest = process.env.DATABASE_URL ? test : test.skip

const viewer = (userId: string, isOrganizationAdmin = false) => ({
  isOrganizationAdmin,
  personDisplays: createLivePersonDisplayResolver(),
  organizationId: orgId,
  teamId,
  userId,
})

const seed = async (prisma: PrismaClient) => {
  await prisma.organization.create({ data: { id: orgId, name: `chan-vis-${suite}` } })
  await prisma.user.createMany({
    data: userIds.map((id, index) => ({
      displayName: `Channel visibility ${index}`,
      email: `chan-vis-${suite}-${index}@test.local`,
      id,
    })),
  })
  await prisma.organizationMember.createMany({
    data: userIds.map((userId) => ({
      organizationId: orgId,
      role: userId === adminUserId ? 'admin' : 'member',
      userId,
      // A membership row outlives somebody's access, so a roster must drop
      // them. This person is in the protected channel and must not be listed.
      ...(userId === deactivatedUserId ? { deactivatedAt: new Date() } : {}),
    })),
  })
  await prisma.project.create({ data: { id: projectId, name: `p-${suite}`, organizationId: orgId } })
  await prisma.team.create({ data: { id: teamId, name: `t-${suite}`, projectId } })
  await prisma.teamMember.createMany({ data: userIds.map(userId => ({ teamId, userId, role: 'member' })) })

  await prisma.channel.createMany({
    data: [
      {
        id: publicChannelId,
        label: `pub-${suite}`,
        organizationId: orgId,
        projectId,
        slug: `pub-${suite}`,
        teamId,
        visibility: 'public',
      },
      {
        id: protectedChannelId,
        label: `prot-${suite}`,
        description: 'Where the launch gets planned',
        organizationId: orgId,
        projectId,
        slug: `prot-${suite}`,
        teamId,
        visibility: 'protected',
      },
      // A two-person direct message, and an `agent_email` system surface —
      // which is stored `type: 'standard'`, so `type` alone would let it
      // through and the system column is what actually excludes it.
      {
        dmKey: [orgId, teamId, ...[memberUserId, dmPartnerUserId].sort()].join(':'),
        id: dmChannelId,
        label: `dm-${suite}`,
        organizationId: orgId,
        projectId,
        teamId,
        type: 'dm',
        visibility: 'private',
      },
      {
        id: systemChannelId,
        label: `mail-${suite}`,
        organizationId: orgId,
        projectId,
        slug: `mail-${suite}`,
        systemChannelType: 'agent_email',
        teamId,
        visibility: 'private',
      },
    ],
  })
  await prisma.channelMember.createMany({
    data: [
      { channelId: publicChannelId, role: 'owner', userId: memberUserId },
      { channelId: protectedChannelId, role: 'owner', userId: memberUserId },
      { channelId: protectedChannelId, role: 'member', userId: deactivatedUserId },
      { channelId: dmChannelId, role: 'member', userId: memberUserId },
      { channelId: dmChannelId, role: 'member', userId: dmPartnerUserId },
      { channelId: systemChannelId, role: 'member', userId: memberUserId },
    ],
  })
}

const cleanup = async (prisma: PrismaClient) => {
  await prisma.channelMember.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.thread.deleteMany({ where: { channel: { organizationId: orgId } } })
  await prisma.channel.deleteMany({ where: { organizationId: orgId } })
  await prisma.teamMember.deleteMany({ where: { teamId } })
  await prisma.team.deleteMany({ where: { id: teamId } })
  await prisma.project.deleteMany({ where: { organizationId: orgId } })
  await prisma.organizationMember.deleteMany({ where: { organizationId: orgId } })
  await prisma.user.deleteMany({ where: { id: { in: userIds } } })
  await prisma.organization.deleteMany({ where: { id: orgId } })
}

const withDb = async (run: (prisma: PrismaClient) => Promise<void>) => {
  const prisma = new PrismaClient()
  try {
    await cleanup(prisma)
    await seed(prisma)
    await run(prisma)
  } finally {
    await cleanup(prisma)
    await prisma.$disconnect()
  }
}

// ─── The single-channel read ────────────────────────────────────────────────

dbTest('a member reads their own protected room in full', async () => {
  await withDb(async (prisma) => {
    const entry = await readChannelForViewer(prisma, viewer(memberUserId), protectedChannelId)
    assert.equal(entry?.access, 'full')
    assert.equal(entry?.access === 'full' && entry.viewerIsMember, true)
    assert.equal(entry?.access === 'full' && entry.channel.viewerIsMember, true)
  })
})

/**
 * The shape this whole change exists to produce. A non-member gets the room's
 * name, description, visibility and members — and nothing derived from what has
 * been said in it.
 */
dbTest('a non-member of a protected room gets the limited overview and nothing else', async () => {
  await withDb(async (prisma) => {
    const entry = await readChannelForViewer(prisma, viewer(outsiderUserId), protectedChannelId)
    assert.equal(entry?.access, 'limited')
    if (entry?.access !== 'limited') return
    assert.deepEqual(
      Object.keys(entry).sort(),
      ['access', 'accessRequestState', 'description', 'id', 'label', 'members', 'projectName', 'teamName', 'visibility'],
    )
    assert.equal(entry.visibility, 'protected')
    assert.equal(entry.description, null)
    assert.equal(entry.accessRequestState, 'available')
    assert.deepEqual(entry.members, [])
  })
})

dbTest('a non-member of a PUBLIC room gets the full record, not the limited shape', async () => {
  await withDb(async (prisma) => {
    const entry = await readChannelForViewer(prisma, viewer(outsiderUserId), publicChannelId)
    assert.equal(entry?.access, 'full')
    // …and `viewerIsMember: false`, which is what suppresses the composer and
    // offers Join instead.
    assert.equal(entry?.access === 'full' && entry.viewerIsMember, false)
    assert.equal(entry?.access === 'full' && entry.channel.viewerIsMember, false)
  })
})

/**
 * Management is not participation, on the wire.
 */
dbTest('an admin outside a protected room sees the same private doorway', async () => {
  await withDb(async (prisma) => {
    const entry = await readChannelForViewer(prisma, viewer(adminUserId, true), protectedChannelId)
    assert.equal(entry?.access, 'limited')
    // Reading the room must not have made them a member of it.
    assert.equal(
      await prisma.channelMember.count({
        where: { channelId: protectedChannelId, userId: adminUserId },
      }),
      0,
    )
  })
})

dbTest('a direct message and a system surface are not found for anybody outside them', async () => {
  await withDb(async (prisma) => {
    for (const channelId of [dmChannelId, systemChannelId]) {
      // An organisation ADMIN too: a DM is not an organisational resource, and
      // a system surface is nobody's to browse.
      for (const who of [viewer(outsiderUserId), viewer(adminUserId, true)]) {
        assert.equal(
          await readChannelForViewer(prisma, who, channelId),
          null,
          `${channelId} must be invisible to ${who.userId}`,
        )
        assert.equal(await readChannelRoster(prisma, who, channelId), null)
      }
      // Its participant still reads it.
      assert.notEqual(await readChannelForViewer(prisma, viewer(memberUserId), channelId), null)
    }
  })
})

dbTest('another organisation cannot read a channel at all', async () => {
  await withDb(async (prisma) => {
    const stranger = { isOrganizationAdmin: true, organizationId: projectId, teamId, userId: adminUserId }
    assert.equal(await readChannelForViewer(prisma, stranger, publicChannelId), null)
    assert.equal(await readChannelRoster(prisma, stranger, publicChannelId), null)
  })
})

// ─── The roster ─────────────────────────────────────────────────────────────

dbTest('the roster answers everybody who may see the room, and refuses everybody else', async () => {
  await withDb(async (prisma) => {
    for (const outsider of [viewer(adminUserId, true), viewer(outsiderUserId)]) {
      assert.equal(await readChannelRoster(prisma, outsider, protectedChannelId), null)
    }
    const roster = await readChannelRoster(prisma, viewer(memberUserId), protectedChannelId)
    assert.deepEqual(roster?.map(member => member.userId), [memberUserId])
  })
})

// ─── The browse listing ─────────────────────────────────────────────────────

dbTest('GET /api/v1/messaging/channels excludes a protected room from non-members, admins included', async () => {
  await withDb(async (prisma) => {
    const listed = async (userId: string, isOrganizationAdmin = false) =>
      (await listChannelsForUser(prisma, userId, orgId, { selectedTeamId: teamId }, false, { isOrganizationAdmin }))
        .map((channel) => channel.id as string)

    const asMember = await listed(memberUserId)
    assert.ok(asMember.includes(protectedChannelId), 'their own room')
    assert.ok(asMember.includes(publicChannelId))

    const asOutsider = await listed(outsiderUserId)
    assert.ok(asOutsider.includes(publicChannelId), 'public is browsable')
    assert.ok(!asOutsider.includes(protectedChannelId), 'protected is not listed')

    // An admin gets no exception in the LIST. They reach a protected room by
    // direct URL or admin tooling, which is what keeps the sidebar a list of
    // rooms a person works in rather than an index of everything.
    const asAdmin = await listed(adminUserId, true)
    assert.ok(!asAdmin.includes(protectedChannelId), 'not even for an admin')
    assert.ok(!asAdmin.includes(dmChannelId), 'and never somebody else\'s DM')
  })
})

dbTest('a live channel refresh and search retain only the caller’s saved conversation settings', async () => {
  await withDb(async (prisma) => {
    await prisma.channelMember.update({
      where: { channelId_userId: { channelId: dmChannelId, userId: memberUserId } },
      data: { muted: true, startWithLatestConversation: true },
    })
    for (const userId of [memberUserId, dmPartnerUserId]) {
      const list = await listChannelsForUser(prisma, userId, orgId, { selectedTeamId: teamId }, false, {
        isOrganizationAdmin: false,
      })
      const listed = list.find((channel) => channel.id === dmChannelId)
      assert.ok(listed)
      const direct = await readChannelForViewer(prisma, viewer(userId), dmChannelId)
      const [match] = await searchChannelsForViewer(prisma, viewer(userId), { query: 'dm' })
      assert.ok(direct?.access === 'full' && match?.access === 'full')
      for (const row of [listed, direct.channel, match.channel]) {
        assert.equal(row.id, dmChannelId)
        assert.equal(row.muted, userId === memberUserId)
        assert.equal(row.startWithLatestConversation, userId === memberUserId)
      }
    }
  })
})

// ─── Explicit autocomplete ─────────────────────────────────────────────────

dbTest('channel autocomplete discovers protected rooms but never private conversations', async () => {
  await withDb(async (prisma) => {
    const protectedHits = await searchChannelsForViewer(
      prisma,
      viewer(outsiderUserId),
      { query: 'prot' },
    )
    assert.equal(protectedHits.length, 1)
    assert.equal(protectedHits[0]?.access, 'limited')
    assert.equal(protectedHits[0]?.access === 'limited' && protectedHits[0].id, protectedChannelId)

    assert.deepEqual(
      await searchChannelsForViewer(prisma, viewer(outsiderUserId), { query: 'dm' }),
      [],
      'another person\'s direct message must not be discoverable',
    )
    const participantHits = await searchChannelsForViewer(
      prisma,
      viewer(memberUserId),
      { query: 'dm' },
    )
    assert.equal(participantHits[0]?.access, 'full')
    assert.equal(
      participantHits[0]?.access === 'full' && participantHits[0].channel.id,
      dmChannelId,
    )

    assert.deepEqual(
      await searchChannelsForViewer(
        prisma,
        { isOrganizationAdmin: true, organizationId: projectId, teamId, userId: adminUserId },
        { query: 'prot' },
      ),
      [],
      'search never crosses the organisation boundary',
    )
  })
})

dbTest('members grant a private request once and leave both attributed events in the room', async () => {
  await withDb(async prisma => {
    const actor = (actorId: string) => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId },
      tenant: { organizationId: orgId, teamId }, actionContext: { requestId: 'channel-access-test' },
    })
    await prisma.channel.update({ where: { id: protectedChannelId }, data: { adminOnlyPosting: true } })
    await prisma.channelMember.update({ where: { channelId_userId: { channelId: protectedChannelId, userId: memberUserId } },
      data: { role: 'member' } })
    const change = (id: string, requestId?: string) => changeChannelAccess(prisma, actor(id), protectedChannelId, requestId)
    const requests = await Promise.all([change(outsiderUserId), change(outsiderUserId)])
    const request = requests.find(result => result?.message)?.message
    assert.ok(request)
    assert.equal(requests.filter(result => result?.message).length, 1)
    assert.equal(await change(outsiderUserId, request.id), null)
    assert.equal(await change(adminUserId, request.id), null)
    const door = await readChannelForViewer(prisma, viewer(outsiderUserId), protectedChannelId)
    assert.equal(door?.access === 'limited' && door.accessRequestState, 'pending')
    const grants = await Promise.all([change(memberUserId, request.id), change(memberUserId, request.id)])
    assert.equal(grants.filter(result => result?.message).length, 1)
    const history = await listThreadMessages(prisma, request.threadId, { organizationId: orgId, teamId,
      viewerUserId: outsiderUserId, personDisplays: createLivePersonDisplayResolver() })
    assert.deepEqual(history.data.map(row => [row.role, row.metadata?.channelAccess, row.author?.displayName]),
      [['system', 'requestClosed', 'Channel visibility 1'], ['system', 'granted', 'Channel visibility 0']])
    assert.equal(history.data[1]?.metadata?.requesterName, 'Channel visibility 1')
    const joined = await readChannelForViewer(prisma, viewer(outsiderUserId), protectedChannelId)
    assert.equal(joined?.access === 'full' && joined.viewerIsMember, true)
    await prisma.channelMember.delete({ where: { channelId_userId: { channelId: protectedChannelId, userId: outsiderUserId } } })
    await change(memberUserId, request.id)
    assert.equal(await prisma.channelMember.count({ where: { channelId: protectedChannelId, userId: outsiderUserId } }), 0)
    assert.ok((await change(outsiderUserId))?.message)
    const invited = await addMemberToChannel(prisma, actor(memberUserId), {
      channelId: protectedChannelId, userId: outsiderUserId,
    })
    assert.equal(invited.kind, 'changed')
    const latest = await listThreadMessages(prisma, request.threadId, { organizationId: orgId, teamId,
      viewerUserId: outsiderUserId, personDisplays: createLivePersonDisplayResolver() })
    assert.deepEqual(latest.data.slice(-2).map(row => [row.metadata?.channelAccess, row.author?.id]),
      [['requestClosed', outsiderUserId], ['granted', memberUserId]])
    await prisma.channel.update({ where: { id: protectedChannelId }, data: { adminOnlyPosting: false } })
    for (const notice of latest.data) {
      const input = { messageId: notice.id, threadId: request.threadId, userId: notice.author!.id }
      assert.equal((await updateMessage(prisma, { ...input, content: 'Changed' })).kind, 'forbidden')
      assert.equal((await softDeleteMessage(prisma, input)).kind, 'forbidden')
    }
  })
})

// ─── Joining ────────────────────────────────────────────────────────────────

/**
 * Self-service joining is the whole difference between the two visibilities a
 * person can choose. `public` means anyone in the organisation may let
 * themselves in; `protected` means getting in is somebody else's decision, and
 * the route answers `403 CHANNEL_JOIN_FORBIDDEN` rather than quietly adding
 * them.
 *
 * An organisation admin gets NO exception here, and that is deliberate: they
 * may add themselves through the member routes, which is an explicit
 * management act that writes an audit row. Joining is participation, and
 * participation is never implied by standing.
 */
dbTest('a public room is self-service and a protected one is not, for anybody', async () => {
  await withDb(async (prisma) => {
    const joined = await joinPublicChannel(prisma, {
      channelId: publicChannelId,
      organizationId: orgId,
      teamId: teamId,
      userId: outsiderUserId,
    })
    assert.notEqual(joined, null, 'a public room lets them in')
    assert.equal(joined?.viewerIsMember, true)

    for (const [userId, isOrganizationAdmin] of [
      [outsiderUserId, false],
      [adminUserId, true],
    ] as const) {
      assert.equal(
        await joinPublicChannel(prisma, {
          channelId: protectedChannelId,
          isOrganizationAdmin,
          organizationId: orgId,
          teamId: teamId,
          userId,
        }),
        null,
        `${userId} must not join a protected room`,
      )
      assert.equal(
        await prisma.channelMember.count({ where: { channelId: protectedChannelId, userId } }),
        0,
        'and no membership row is written',
      )
    }
  })
})
