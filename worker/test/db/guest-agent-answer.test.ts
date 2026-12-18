import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { loadMcpRunScopeContext } from '@nessie/mcp-manage'
import { OrchestrateDecideJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { seedConsumedChatIngress } from '../../../packages/db/test/chat-launch-fixture.js'
import { executeOrchestrateDecideJob } from '../../src/run/orchestrate.js'
import type { OrchestrateDecideDeps } from '../../src/run/orchestrate.js'
import { runChannelFindTool } from '../../src/run/pa-tools/channels.js'
import { runProjectListTool } from '../../src/run/pa-tools/team-structure.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

// A guest of the team (docs/standards/project-guests.md) is a regular user: the
// agents in their project answer them, and look things up with the guest's reach.
runDatabaseTest('an agent answers a guest, and finds only the guest\'s projects for them', async (t) => {
  const prisma = new PrismaClient()
  const world = await seedProjectOperatorWorld(prisma)
  let authority: Awaited<ReturnType<typeof createUoaWorkerAuthorityFixture>> | undefined
  t.after(async () => {
    await authority?.cleanup()
    await prisma.$executeRaw(Prisma.sql`DELETE FROM queue_jobs
      WHERE payload->'actorContext'->'tenant'->>'organizationId' = ${world.organizationId}`)
    await world.cleanup()
    await prisma.$disconnect()
  })
  const { organizationId, teamId, projectId, outsiderId: guestId, ownerId, ctoId, engId } = world
  const contexts = {
    guest: await operatorContext(prisma, world, guestId),
    owner: await operatorContext(prisma, world, ownerId),
  }

  // Both projects are the one team's; the guest was invited to the first.
  const externalOrganizationId = `guest-org-${randomUUID()}`
  const externalTeamId = `guest-team-${randomUUID()}`
  const guestInviteId = `invite-${randomUUID()}`
  await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId: externalOrganizationId } })
  await prisma.team.update({ where: { id: teamId }, data: { externalOrgId: externalOrganizationId, externalTeamId } })
  await prisma.project.updateMany({ where: { id: { in: [projectId, world.otherProjectId] } }, data: { teamId } })
  await prisma.organizationMember.updateMany({ where: { organizationId }, data: { deactivatedAt: new Date() } })
  await prisma.projectMember.create({ data: { projectId, userId: guestId, role: 'member' } })
  await prisma.guestSetup.create({ data: { teamId, userId: guestId, standingId: guestInviteId } })
  const users: Array<{ id: string; uoaSub: string | null; guestInviteId?: string }> = []
  // The fixture's third subject is the team's owner.
  for (const id of [guestId, world.memberId, ownerId]) {
    const user = await prisma.user.update({ where: { id },
      data: { uoaSub: `guest-answer-${id}`, email: null, displayName: null }, select: { id: true, uoaSub: true } })
    users.push(id === guestId ? { ...user, guestInviteId } : user)
  }
  authority = await createUoaWorkerAuthorityFixture(prisma, {
    organizationId, teamId, externalOrganizationId, externalTeamId, teamName: 'Studio', users,
  })
  for (const [context, userId] of [[contexts.guest, guestId], [contexts.owner, ownerId]] as const) {
    context.uoaAssuranceResolver = authority.resolver
    context.humanAuthorityAdmission = authority.admission
    context.actorContext = await authority.prepare({ ...context.actorContext,
      actionContext: { ...context.actorContext.actionContext, uoaIdentity: authority.identity(userId) } })
  }
  const actorContext = contexts.guest.actorContext
  assert.equal(actorContext.actor.actorId, guestId)

  // However they write, the same judgement decides, and the agent it picks gets a run as the guest.
  const read: string[] = []
  const deps = {
    humanAuthorityAdmission: authority.admission,
    modelClient: {
      chat: async (messages: unknown) => {
        read.push(JSON.stringify(messages))
        return JSON.stringify({ action: 'reply', agentId: ctoId, replyPlacement: 'thread' })
      },
    },
    prisma,
    realtimeTransport: { publishSse: async () => undefined, publishWs: async () => undefined },
  } as unknown as OrchestrateDecideDeps
  const thread = await prisma.thread.create({ data: { channelId: engId } })
  for (const content of [
    'Could you check the release plan?',
    'Mrkneš prosím na ten plán vydání?',
    'yo can sum1 chek teh relase plan plz',
    '릴리스 계획 좀 봐 줄래?',
  ]) {
    const message = await prisma.message.create({ data: {
      content, role: 'user', threadId: thread.id, userId: guestId,
    } })
    await seedConsumedChatIngress(prisma, {
      actorContext, agentId: ctoId, channelId: engId, messageId: message.id, threadId: thread.id,
    })
    await executeOrchestrateDecideJob(deps, OrchestrateDecideJobPayloadSchema.parse({
      actorContext, channelId: engId, content, messageId: message.id, role: 'user', threadId: thread.id,
      channelAgents: [{ id: ctoId, name: 'CTO', role: 'assistant', systemPrompt: null }],
    }))
    assert.ok(read.at(-1)?.includes(content), `${content}: the judgement never read it`)
    const run = await prisma.run.findFirst({ where: { triggerMessageId: message.id, agentId: ctoId } })
    assert.ok(run, `${content}: no run was started for the guest`)
    const queued = await prisma.queueJob.findFirstOrThrow({
      where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
    })
    assert.equal(RunExecuteJobPayloadSchema.parse(queued.payload).actorContext.actor.actorId, guestId)
    // The next message is its own question, not one added to a run still open.
    await prisma.run.update({ where: { id: run.id }, data: { status: 'completed' } })
  }

  // An app connected for the whole team is the colleague's to ask for, not the guest's.
  const apps = (context: typeof contexts.guest) => loadMcpRunScopeContext(prisma, context.actorContext, {
    agentKind: 'shared', channelId: engId, selectedTeamId: teamId })
  const reach = { guest: await apps(contexts.guest), owner: await apps(contexts.owner) }
  assert.deepEqual([reach.guest.guest, reach.guest.accessibleTeamIds, reach.guest.accessibleProjectIds],
    [true, [], [projectId]])
  assert.deepEqual([reach.owner.guest, reach.owner.accessibleTeamIds], [undefined, [teamId]])

  // The same agent looks up the same things for each of them.
  const projects = {
    guest: (await runProjectListTool(contexts.guest, {})).outputPreview,
    owner: (await runProjectListTool(contexts.owner, {})).outputPreview,
  }
  assert.match(projects.owner, /\[Other\]/)
  assert.match(projects.guest, /\[Nessie\]/)
  assert.doesNotMatch(projects.guest, /\[Other\]/)
  const rooms = {
    guest: (await runChannelFindTool(contexts.guest, { query: 'elsewhere' })).outputPreview,
    owner: (await runChannelFindTool(contexts.owner, { query: 'elsewhere' })).outputPreview,
  }
  assert.ok(rooms.owner.includes(world.elsewhereId) || /#elsewhere/.test(rooms.owner))
  assert.ok(!rooms.guest.includes(world.elsewhereId) && !/#elsewhere-/.test(rooms.guest))
  assert.match((await runChannelFindTool(contexts.guest, { query: 'eng' })).outputPreview, /eng/)
})
