import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import {
  canReadDashboardConversation,
  createDashboard,
  createDashboardMembership,
  deleteDashboard,
  ensureDashboardConversation,
  listDashboardsForActor,
  listDashboardTriggers,
  type DashboardContext,
} from '@nessie/dashboard'
import {
  addPersonalAssistantPresence, canModifyChannel, loadChannelForAgentManagement, renameThreadForUser,
  startAgentConversation,
} from '@nessie/team-admin'
import { readChannelForViewer, searchChannelsForViewer } from '../src/services/channel-directory.js'
import { deleteChannel, listChannelsForUser, setChannelArchived } from '../src/services/channels.js'
import { findThreadForUser } from '../src/services/message-read-state.js'
import { canAccessMessageAttachment } from '../src/services/attachments.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('dashboard conversation is one shared, inherited, permanent channel with an atomic lifecycle', async () => {
  // Eight visits queue behind one dashboard lock with only two connections.
  // Its owner must finish membership checks on that transaction, never wait
  // for a third connection while the second visitor holds the pool's last one.
  const databaseUrl = new URL(process.env.DATABASE_URL!)
  databaseUrl.searchParams.set('connection_limit', '2')
  const prisma = new PrismaClient({ datasourceUrl: databaseUrl.toString(),
    transactionOptions: { maxWait: 20_000, timeout: 20_000 },
  })
  const organizationId = randomUUID()
  const userId = randomUUID()
  const colleagueId = randomUUID()
  const strangerId = randomUUID()
  const users = [userId, colleagueId, strangerId]
  try {
    await prisma.organization.create({ data: { id: organizationId, name: `dashboard-${organizationId}` } })
    await prisma.user.createMany({ data: users.map((id) => ({
      id, email: `${id}@test.local`, displayName: id,
    })) })
    await prisma.organizationMember.createMany({ data: users.map((id) => ({
      organizationId, userId: id, role: 'member',
    })) })
    const project = await prisma.project.create({ data: { organizationId, name: 'Shared reporting' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Reporting team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.projectMember.createMany({ data: [userId, colleagueId].map((id) => ({
      userId: id, projectId: project.id, role: 'member',
    })) })
    const contextFor = (id: string, selectedTeam = team.id): DashboardContext & { prisma: PrismaClient } => ({
      actor: { userId: id, organizationId, role: 'member' }, prisma,
      membership: createDashboardMembership(prisma, { authority: { teamId: selectedTeam } }),
    })
    const dashboard = await createDashboard(contextFor(userId), { projectId: project.id, title: 'Deliveries' })
    const createdChannel = await prisma.channel.findUniqueOrThrow({ where: { dashboardId: dashboard.id } })
    assert.equal(createdChannel.slug, null, 'dashboard-owned standard channels require no directory slug')
    assert.equal(await prisma.thread.count({ where: { channelId: createdChannel.id } }), 1)

    let lockEntries = 0
    let releaseLockBoundary!: () => void
    const lockBoundary = new Promise<void>((resolve) => { releaseLockBoundary = resolve })
    const concurrentPrisma = prisma.$extends({ query: {
      async $queryRaw({ args, query }) {
        lockEntries += 1
        if (lockEntries === 2) releaseLockBoundary()
        await lockBoundary
        return query(args)
      },
    } }) as unknown as PrismaClient
    const conversations = await Promise.all(Array.from({ length: 8 }, (_, index) => {
      const context = contextFor(index % 2 === 0 ? userId : colleagueId)
      context.prisma = concurrentPrisma
      context.membership = createDashboardMembership(concurrentPrisma, { authority: { teamId: team.id } })
      return ensureDashboardConversation(context, dashboard.id)
    }))
    assert.equal(lockEntries, 8, 'visitors overlap at the transaction lock boundary')
    const conversation = conversations[0]!
    for (const result of conversations) assert.deepEqual(result, conversation)
    assert.equal(conversation.channelId, createdChannel.id)
    assert.equal(await prisma.thread.count({ where: { channelId: conversation.channelId } }), 1)
    assert.equal(await prisma.agentBinding.count({ where: { channelId: conversation.channelId } }), 1)
    const thread = await prisma.thread.findUniqueOrThrow({ where: { id: conversation.threadId } })
    assert.equal(thread.agentId, conversation.agentId)
    assert.equal(thread.startedByUserId, null)
    const messages = await Promise.all([userId, colleagueId].map((id) => prisma.message.create({ data: {
      threadId: thread.id, userId: id, role: 'user', content: `Report requested by ${id}`,
    } })))
    assert.deepEqual(messages.map((message) => message.userId), [userId, colleagueId])

    const viewer = { userId: colleagueId, organizationId, teamId: team.id, isOrganizationAdmin: false }
    const entry = await readChannelForViewer(prisma, viewer, conversation.channelId)
    assert.equal(entry?.access, 'full')
    if (entry?.access === 'full') {
      assert.equal(entry.channel.defaultThreadId, thread.id)
      assert.equal(entry.channel.viewerCanPost, true)
      assert.equal(entry.channel.viewerCanManage, false)
      assert.equal(entry.channel.viewerCanManageAgents, false)
    }
    assert.ok(await findThreadForUser(prisma, thread.id, colleagueId, organizationId, team.id))
    assert.equal(await canAccessMessageAttachment(prisma, { ...viewer, messageId: messages[0]!.id }), true)
    assert.equal((await listChannelsForUser(prisma, colleagueId, organizationId, {
      selectedTeamId: team.id,
    })).some((channel) => channel.id === conversation.channelId), false)
    assert.equal((await searchChannelsForViewer(prisma, viewer, { query: 'Deliveries' })).length, 0)

    const modifier = { channelId: conversation.channelId, organizationId, teamId: team.id, userId,
      isOrganizationAdmin: true }
    assert.equal(await canModifyChannel(prisma, modifier), null)
    assert.equal(await deleteChannel(prisma, modifier), null)
    assert.equal(await setChannelArchived(prisma, { ...modifier, archived: true }), null)
    assert.notEqual((await loadChannelForAgentManagement(prisma, modifier)).kind, 'ok')
    const assistant = await ensurePersonalAssistantBootstrap(prisma, { organizationId, teamId: team.id, userId })
    assert.equal((await addPersonalAssistantPresence(prisma, modifier)).kind, 'not_found')
    assert.equal(await prisma.agentBinding.count({ where: {
      channelId: conversation.channelId, agentId: assistant.agentId,
    } }), 0, 'personal assistant presence cannot reshape the dashboard-owned designer channel')
    assert.notEqual((await renameThreadForUser(prisma, {
      ...modifier, threadId: thread.id, title: 'Must not rename',
    })).kind, 'renamed')
    assert.equal((await prisma.thread.findUniqueOrThrow({ where: { id: thread.id } })).title, thread.title)
    assert.notEqual((await startAgentConversation(prisma, {
      agentId: conversation.agentId, channelId: conversation.channelId, organizationId,
      startedByUserId: userId, teamId: team.id, title: 'Must not fork',
    })).kind, 'created')

    await assert.rejects(() => ensureDashboardConversation(contextFor(strangerId), dashboard.id))
    await prisma.projectMember.deleteMany({ where: { projectId: project.id, userId: colleagueId } })
    assert.equal(await prisma.channelMember.count({ where: { channelId: conversation.channelId,
      userId: colleagueId } }), 1)
    assert.equal(await findThreadForUser(prisma, thread.id, colleagueId, organizationId, team.id), null)
    assert.equal(await readChannelForViewer(prisma, viewer, conversation.channelId), null)
    assert.equal(await canAccessMessageAttachment(prisma, { ...viewer, messageId: messages[0]!.id }), false)
    assert.equal(await canReadDashboardConversation(prisma, { ...viewer, dashboardId: dashboard.id }), false)
    const grant = await prisma.dashboardGrant.create({ data: {
      organizationId, resourceType: 'dashboard', resourceId: dashboard.id,
      subjectType: 'user', subjectId: colleagueId, level: 'view', createdBy: userId,
    } })
    assert.deepEqual(await ensureDashboardConversation(contextFor(colleagueId), dashboard.id), conversation)
    await prisma.dashboardGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
    assert.equal(await findThreadForUser(prisma, thread.id, colleagueId, organizationId, team.id), null)

    const otherTeamContext = contextFor(userId, randomUUID())
    otherTeamContext.actor.role = 'admin'
    assert.deepEqual(await listDashboardsForActor(otherTeamContext), [])
    await assert.rejects(() => ensureDashboardConversation(otherTeamContext, dashboard.id))
    const trigger = await prisma.agentTrigger.create({ data: {
      agentId: conversation.agentId, targetChannelId: conversation.channelId, targetThreadId: thread.id,
      type: 'scheduled', name: 'Weekly deliveries', config: {
        schedule: { cron: '0 9 * * 1', timezone: 'UTC' },
        prompt: 'Refresh delivery results',
        launchOrigin: { userId, uoaIdentity: { subject: 'fixture-secret-subject' } },
      },
    } })
    const policies = await Promise.all(['preparing', 'live'].map((status) => prisma.executorStandingPolicy.create({
      data: { organizationId, authorUserId: userId, agentId: conversation.agentId, triggerId: trigger.id,
        status, hostProfile: { allowedRootNames: ['fixture'], maxBudgetUsd: 5, permissionMode: 'default' },
        triggerDigest: `sha256:${'a'.repeat(64)}`,
        ...(status === 'live' ? { confirmedAt: new Date(),
          authorOrigin: { organizationId, teamId: team.id, userId } } : {}),
      },
    })))
    const triggers = await listDashboardTriggers(contextFor(userId), dashboard.id)
    assert.equal(triggers.length, 1)
    assert.equal(triggers[0]?.id, trigger.id)
    assert.equal(JSON.stringify(triggers).includes('fixture-secret-subject'), false)
    await prisma.dashboard.update({ where: { id: dashboard.id }, data: { archivedAt: new Date() } })
    assert.deepEqual(await ensureDashboardConversation(contextFor(userId), dashboard.id), conversation)
    assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 2)
    await deleteDashboard(contextFor(userId), dashboard.id)
    assert.equal(await prisma.channel.findUnique({ where: { id: conversation.channelId } }), null)
    assert.equal(await prisma.thread.findUnique({ where: { id: thread.id } }), null)
    assert.equal(await prisma.message.count({ where: { threadId: thread.id } }), 0)
    assert.equal(await prisma.agentTrigger.findUnique({ where: { id: trigger.id } }), null)
    for (const policy of policies) {
      const ended = await prisma.executorStandingPolicy.findUniqueOrThrow({ where: { id: policy.id } })
      assert.equal(ended.status, 'ended')
      assert.equal(ended.endedReason, 'target_channel_unavailable')
      assert.equal(ended.endedByUserId, userId)
      assert.equal(ended.triggerId, null)
    }

    // A pre-existing dashboard gets the same lazy repair, with concurrency proof.
    const legacy = await prisma.dashboard.create({ data: { organizationId, projectId: project.id,
      title: 'Existing reporting', createdBy: userId, createdByType: 'user' } })
    let arrivals = 0
    let release = () => {}
    const gate = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Both dashboard provisioners must reach the row lock')), 10_000)
      release = () => { clearTimeout(timer); resolve() }
    })
    const racingPrisma = new Proxy(prisma, { get: (client, key) => key !== '$transaction'
      ? Reflect.get(client, key)
      : (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => client.$transaction((tx) => run(new Proxy(tx, {
        get: (transaction, property) => property !== '$queryRaw' ? Reflect.get(transaction, property)
          : async (strings: TemplateStringsArray, ...values: unknown[]) => {
            if (strings.join('').includes('FROM dashboards') && values.includes(legacy.id)) {
              arrivals += 1
              if (arrivals === 2) release()
              await gate
            }
            return transaction.$queryRaw(strings, ...values)
          },
      }))),
    })
    const repaired = await Promise.all([userId, userId].map((id) =>
      ensureDashboardConversation({ ...contextFor(id), prisma: racingPrisma }, legacy.id)))
    assert.equal(arrivals, 2, 'both transactions overlap before racing the dashboard lock')
    assert.deepEqual(repaired[0], repaired[1])
    assert.equal(await prisma.channel.count({ where: { dashboardId: legacy.id } }), 1)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.$disconnect()
  }
})
