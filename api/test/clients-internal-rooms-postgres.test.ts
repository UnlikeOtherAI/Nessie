import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { buildAccessibleThreadWhere } from '@nessie/team-admin'
import { ensureCommsEndpointRoom } from '../../packages/team-admin/src/comms-endpoint-room.js'
import { loadCommsAccountActivity } from '../src/services/comms/account-activity.js'
import { countCommsAccountAttention } from '../src/services/comms/account-attention.js'
import { assertCommsActivityPost } from '../src/services/channel-posting-policy.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { listChannelsForUser } from '../src/services/channels.js'
import { readChannelForViewer, searchChannelsForViewer } from '../src/services/channel-directory.js'
import { listFavorites, setFavorite } from '../src/services/favorites.js'
import { addMemberToChannel, removeMemberFromChannel } from '../src/services/channel-members.js'
import { resolveChannelMentionAudience } from '../src/services/channel-mention-audience.js'
import { resolveUserChannelRealtimeScopes } from '../src/services/realtime-events.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { createOverviewFixture, overviewActor, type OverviewFixture } from './comms-overview-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const withFixture = async (run: (fixture: OverviewFixture) => Promise<void>) => {
  const prisma = new PrismaClient()
  const fixture = await createOverviewFixture(prisma)
  try { await run(fixture) } finally { await fixture.cleanup(); await prisma.$disconnect() }
}

databaseTest('Clients retains its room and work without a project, with an entitlement-owned doorway', async () => {
  await withFixture(async (f) => {
    const actor = overviewActor(f.org.id, f.me.id)
    const room = await f.prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, f.emailA))
    assert.equal(room.projectId, null)
    const again = await f.prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, {
      ...f.emailA, roomChannelId: room.id,
    }))
    assert.equal(again.id, room.id, 'the same durable room is reused')
    const thread = await f.prisma.thread.findFirstOrThrow({ where: { channelId: room.id } })
    const historical = await f.prisma.message.create({ data: { threadId: thread.id, role: 'assistant', content: 'Retained work' } })
    const activity = await loadCommsAccountActivity(f.prisma, actor, f.emailA.id, thread.id)
    assert.equal(activity?.channel.projectId, null)
    assert.equal(activity?.channel.scope, 'clients')
    assert.equal(activity?.threadId, thread.id)
    assert.equal(activity?.channel.viewerCanPost, false)
    const newest = await f.prisma.thread.create({ data: { channelId: room.id, title: 'Recent customer work',
      createdAt: new Date(thread.createdAt.getTime() + 1000) } })
    assert.equal((await loadCommsAccountActivity(f.prisma, actor, f.emailA.id))?.threadId, thread.id,
      'an empty newer thread never masks retained reviewable work')
    await f.prisma.message.create({ data: { threadId: newest.id, role: 'assistant', content: 'Recent work' } })
    assert.equal((await loadCommsAccountActivity(f.prisma, actor, f.emailA.id))?.threadId, newest.id,
      'the newest reviewable work is the default')
    assert.equal((await loadCommsAccountActivity(f.prisma, actor, f.emailA.id, thread.id))?.threadId, thread.id,
      'an exact conversation doorway retains its original thread')
    assert.equal(await f.prisma.message.count({ where: { id: historical.id, threadId: thread.id } }), 1)
    assert.ok(await findThreadForUser(f.prisma, thread.id, f.me.id, f.org.id, f.teamA.id))
    assert.equal(await loadCommsAccountActivity(f.prisma, overviewActor(f.org.id, f.gone.id), f.emailA.id), null,
      'a retained team membership cannot admit a deactivated local organisation member')
    assert.equal(await findThreadForUser(f.prisma, thread.id, f.gone.id, f.org.id, f.teamA.id), null)
    const postingRoom = await f.prisma.channel.findUniqueOrThrow({
      where: { id: room.id },
      include: {
        organization: { select: { externalOrgId: true } },
        team: { select: { externalTeamId: true } },
      },
    })
    await assert.rejects(assertCommsActivityPost(f.prisma, postingRoom, f.me.id, actor),
    /Only a Clients responder or manager/, 'read authority does not grant permission to steer the agent')
    assert.equal(await loadCommsAccountActivity(f.prisma, overviewActor(f.org.id, f.outsider.id), f.emailA.id), null)
    assert.equal(await findThreadForUser(f.prisma, thread.id, f.me.id, f.org.id, f.teamB.id), null)
    const other = await f.prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, f.chatA))
    const foreignThread = await f.prisma.thread.findFirstOrThrow({ where: { channelId: other.id } })
    assert.equal(await loadCommsAccountActivity(f.prisma, actor, f.emailA.id, foreignThread.id), null)
    // Stale ordinary membership and favorites cannot turn Clients work into normal discovery.
    await f.prisma.channelMember.create({ data: { channelId: room.id, userId: f.me.id } })
    await f.prisma.operationReceipt.create({ data: {
      scopeKind: 'favorite',
      scopeId: `${f.org.id}:${f.me.id}`,
      operationKey: `channel:${room.id}`,
      organizationId: f.org.id,
      status: 'channel',
      inputHash: room.id,
      payload: { organizationId: f.org.id, userId: f.me.id, targetType: 'channel', targetId: room.id },
    } })
    const viewer = { organizationId: f.org.id, teamId: f.teamA.id, userId: f.me.id, isOrganizationAdmin: true }
    assert.equal((await listChannelsForUser(f.prisma, f.me.id, f.org.id, { selectedTeamId: f.teamA.id }, false, viewer))
      .some((item) => item.id === room.id), false)
    const roomRead = await readChannelForViewer(f.prisma, viewer, room.id)
    assert.equal(roomRead?.access, 'full', 'the owning Clients audience reads without an ordinary Join')
    assert.equal(roomRead?.access === 'full' && roomRead.channel.viewerCanPost, false,
      'stale membership grants no permission to steer the responder')
    assert.deepEqual(await searchChannelsForViewer(f.prisma, viewer, { query: 'agent activity' }), [])
    assert.equal(await f.prisma.thread.count({ where: { id: thread.id, ...buildAccessibleThreadWhere({ ...viewer,
      includeAllOrgChannels: true }) } }), 0)
    assert.deepEqual(await listFavorites(f.prisma, viewer), [])
    await assert.rejects(setFavorite(f.prisma, { ...viewer, targetType: 'channel', targetId: room.id }),
      { code: 'FAVORITE_TARGET_NOT_FOUND' })
    assert.deepEqual(await addMemberToChannel(f.prisma, actor, { channelId: room.id, userId: f.mate.id }),
      { kind: 'channel_not_found' })
    assert.deepEqual(await removeMemberFromChannel(f.prisma, actor, { channelId: room.id, userId: f.me.id }),
      { kind: 'channel_not_found' })
    assert.equal(await f.prisma.channelMember.count({ where: { channelId: room.id, userId: f.me.id } }), 1,
      'ordinary membership writes do not mutate retained Clients membership')
    assert.deepEqual(await resolveChannelMentionAudience(f.prisma, actor, { channelId: room.id, userIds: [f.mate.id] }),
      { kind: 'channel_not_found' })
    const realtime = await resolveUserChannelRealtimeScopes(f.prisma, { ...viewer,
      buildChannelRealtimeScopes: ({ channelId }) => [{ kind: 'channel', channelId }] })
    assert.equal(realtime.some((scope) => scope.kind === 'channel' && scope.channelId === room.id), false,
      'stale channel membership cannot subscribe Clients work through normal channel discovery')
    assert.deepEqual(createRequestHelpers(f.prisma).buildChannelRealtimeScopes({ channelId: room.id,
      organizationId: f.org.id, systemChannelType: 'client_channel', visibility: 'public' }),
    [{ kind: 'channel', channelId: room.id }], 'Clients activity is not broadcast organization-wide')
    assert.equal(await f.prisma.operationReceipt.count({
      where: { scopeKind: 'favorite', inputHash: room.id },
    }), 1, 'stored history is preserved')
  })
})

databaseTest('a UOA-bound Clients room requires admitted roles and direct reads require original proof', async () => {
  await withFixture(async (f) => {
    const room = await f.prisma.$transaction((tx) => ensureCommsEndpointRoom(tx, f.emailA))
    const thread = await f.prisma.thread.findFirstOrThrow({ where: { channelId: room.id } })
    await f.prisma.organization.update({ where: { id: f.org.id }, data: { externalOrgId: 'clients-authority-org' } })
    await f.prisma.team.update({ where: { id: f.teamA.id }, data: {
      externalOrgId: 'clients-authority-org', externalTeamId: 'clients-authority-team',
    } })
    const actor = overviewActor(f.org.id, f.me.id)
    assert.equal(await loadCommsAccountActivity(f.prisma, actor, f.emailA.id), null)
    assert.equal(await findThreadForUser(f.prisma, thread.id, f.me.id, f.org.id, f.teamA.id), null)
    const roles = { 'clients-authority-team': 'member' }
    actor.actionContext.uoaTeamRoles = roles
    assert.ok(await loadCommsAccountActivity(f.prisma, actor, f.emailA.id))
    assert.equal(await findThreadForUser(f.prisma, thread.id, f.me.id, f.org.id, f.teamA.id,
      undefined, roles), null)
    assert.equal(await findThreadForUser(f.prisma, thread.id, f.me.id, f.org.id, f.teamB.id, undefined, roles), null)
    actor.actionContext.uoaTeamRoles = {}
    assert.equal(await loadCommsAccountActivity(f.prisma, actor, f.emailA.id), null)
  })
})

databaseTest('Clients unread badges count new actionable inbound conversations once per account and viewer', async () => {
  await withFixture(async (f) => {
    const now = new Date()
    const streamFor = (conversationId: string, endpointId = f.emailA.id) => f.prisma.commsStream.findFirstOrThrow({
      where: { endpointId, conversations: { some: { conversationId } } }, select: { id: true },
    })
    const inbound = async (conversationId: string, extra = {}, endpointId = f.emailA.id) =>
      f.prisma.commsMessage.create({
      data: { conversationId, streamId: (await streamFor(conversationId, endpointId)).id,
        kind: 'inbound', body: 'A new question', occurredAt: now, createdAt: now, ...extra },
    })
    await inbound(f.ids.mineOldest)
    await inbound(f.ids.mineOldest)
    await inbound(f.ids.resolved)
    await inbound(f.ids.inactive)
    await inbound(f.ids.mixed)
    await inbound(f.ids.hidden, {}, f.emailB.id)
    await inbound(f.ids.mineRecent, { noReplyNeededAt: now }, f.chatA.id)
    await inbound(f.ids.mineRecent, { repliedAt: now }, f.chatA.id)
    await inbound(f.ids.mineRecent, { importedAt: now }, f.chatA.id)
    await inbound(f.ids.mineRecent, { providerDeletedAt: now }, f.chatA.id)
    await f.prisma.commsMessage.create({ data: { conversationId: f.ids.mineRecent, kind: 'note', body: 'Internal', occurredAt: now } })
    await inbound(f.ids.routing, {}, f.chatA.id)
    const actor = overviewActor(f.org.id, f.me.id)
    assert.deepEqual(await countCommsAccountAttention(f.prisma, actor), [f.emailA.id, f.chatA.id].sort()
      .map((endpointId) => ({ endpointId, count: 1 })))
    await f.prisma.userReadState.create({
      data: {
        scopeKind: 'comms_conversation',
        scopeId: f.ids.mineOldest,
        actorId: f.me.id,
        lastReadAt: new Date(now.getTime() + 1),
      },
    })
    assert.deepEqual(await countCommsAccountAttention(f.prisma, actor), [{ endpointId: f.chatA.id, count: 1 }])
    assert.equal((await countCommsAccountAttention(f.prisma, overviewActor(f.org.id, f.mate.id))).length, 2,
      'one viewer reading does not clear another viewer’s news')
    assert.deepEqual(await countCommsAccountAttention(f.prisma, overviewActor(f.org.id, f.gone.id)), [],
      'deactivated organisation membership cannot read account news')
    await f.prisma.teamMember.delete({ where: { teamId_userId: { teamId: f.teamA.id, userId: f.me.id } } })
    assert.deepEqual(await countCommsAccountAttention(f.prisma, actor), [], 'revoked entitlement closes the aggregate')
  })
})

databaseTest('the ownership migration preserves references and enforces both room variants', async () => {
  const prisma = new PrismaClient()
  try {
    const sql = (await Promise.all(['20261013230000_clients_project_free_rooms',
      '20261013231000_clients_project_ownership_fence'].map((name) => readFile(
      new URL(`../prisma/historical-test-fixtures/${name}/migration.sql`, import.meta.url), 'utf8')))).join('\n')
    await prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe('CREATE TEMP TABLE clients_room_upgrade (id text PRIMARY KEY, project_id text NOT NULL, system_channel_type text) ON COMMIT DROP')
      await tx.$executeRawUnsafe("INSERT INTO clients_room_upgrade VALUES ('client','real-project','client_channel'), ('ordinary','real-project',NULL), ('hosted','real-project','agent_email')")
      await tx.$executeRawUnsafe('CREATE TEMP TABLE clients_work_upgrade (room_id text REFERENCES clients_room_upgrade(id), thread_id text, run_id text, approval_id text) ON COMMIT DROP')
      await tx.$executeRawUnsafe("INSERT INTO clients_work_upgrade VALUES ('client','same-thread','same-run','same-approval')")
      for (const statement of sql.replaceAll(/\bchannels\b/g, 'clients_room_upgrade').split(';').filter((part) => part.trim())) {
        await tx.$executeRawUnsafe(statement)
      }
      assert.deepEqual(await tx.$queryRawUnsafe('SELECT * FROM clients_work_upgrade'),
        [{ room_id: 'client', thread_id: 'same-thread', run_id: 'same-run', approval_id: 'same-approval' }])
      assert.deepEqual(await tx.$queryRawUnsafe('SELECT id, project_id FROM clients_room_upgrade ORDER BY id'),
        [{ id: 'client', project_id: null }, { id: 'hosted', project_id: 'real-project' }, { id: 'ordinary', project_id: 'real-project' }])
      for (const values of ["('invalid-ordinary',NULL,NULL)", "('invalid-client','project','client_channel')"]) {
        await tx.$executeRawUnsafe(`DO $$ BEGIN
          BEGIN INSERT INTO clients_room_upgrade VALUES ${values};
          EXCEPTION WHEN check_violation THEN RETURN; END;
          RAISE EXCEPTION 'ownership CHECK did not reject invalid room'; END $$`)
      }
    })
  } finally { await prisma.$disconnect() }
})
