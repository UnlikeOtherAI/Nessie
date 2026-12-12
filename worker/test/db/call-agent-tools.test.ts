import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Prisma, PrismaClient } from '@prisma/client'

import { runMeetingLinkCreateTool } from '../../src/run/pa-tools/calls.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

type Seed = {
  agentId: string
  callerId: string
  inviteeId: string
  homeChannelId: string
  homeOrganizationId: string
  homeProjectId: string
  homeTeamId: string
  targetChannelId: string
  targetOrganizationId: string
  targetTeamId: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const caller = await prisma.user.create({
    data: { displayName: 'Caller', email: `call-agent-caller-${suffix}@example.test` },
  })
  const invitee = await prisma.user.create({
    data: { displayName: 'Invitee', email: `call-agent-invitee-${suffix}@example.test` },
  })
  const [homeOrganization, targetOrganization] = await Promise.all([
    prisma.organization.create({ data: { name: `call-agent-home-${suffix}` } }),
    prisma.organization.create({ data: { name: `call-agent-target-${suffix}` } }),
  ])
  const [homeProject, targetProject] = await Promise.all([
    prisma.project.create({ data: { name: 'home project', organizationId: homeOrganization.id } }),
    prisma.project.create({ data: { name: 'target project', organizationId: targetOrganization.id } }),
  ])
  const [homeTeam, targetTeam] = await Promise.all([
    prisma.team.create({
      data: { callProvider: 'jitsi', name: 'home team', projectId: homeProject.id },
    }),
    prisma.team.create({
      data: { callProvider: 'google_meet', name: 'target team', projectId: targetProject.id },
    }),
  ])
  await prisma.organizationMember.createMany({
    data: [
      { organizationId: homeOrganization.id, userId: caller.id },
      { organizationId: targetOrganization.id, userId: caller.id },
      { organizationId: targetOrganization.id, userId: invitee.id },
    ],
  })
  // Minting a link for a named team requires standing in that team, not just
  // in its organisation; the caller belongs to the home team they mint for.
  await prisma.teamMember.create({
    data: { teamId: homeTeam.id, userId: caller.id },
  })
  const [homeChannel, targetChannel] = await Promise.all([
    prisma.channel.create({
      data: {
        label: 'home calls',
        slug: `home-calls-${suffix}`,
        organizationId: homeOrganization.id,
        projectId: homeProject.id,
        teamId: homeTeam.id,
        members: { create: { userId: caller.id } },
      },
    }),
    prisma.channel.create({
      data: {
        label: 'target calls',
        slug: `target-calls-${suffix}`,
        organizationId: targetOrganization.id,
        projectId: targetProject.id,
        teamId: targetTeam.id,
        members: { create: [{ userId: caller.id }, { userId: invitee.id }] },
      },
    }),
  ])
  const agent = await prisma.agent.create({
    data: {
      agentKind: 'personal_assistant',
      delegationMode: 'act_as_requesting_user',
      name: `Call PA ${suffix}`,
      surfacePolicy: 'dm_only',
      systemManaged: true,
    },
  })

  return {
    agentId: agent.id,
    callerId: caller.id,
    homeChannelId: homeChannel.id,
    homeOrganizationId: homeOrganization.id,
    homeProjectId: homeProject.id,
    homeTeamId: homeTeam.id,
    inviteeId: invitee.id,
    targetChannelId: targetChannel.id,
    targetOrganizationId: targetOrganization.id,
    targetTeamId: targetTeam.id,
  }
}

const cleanup = async (prisma: PrismaClient, team: Seed): Promise<void> => {
  await prisma.$executeRaw(Prisma.sql`
    DELETE FROM queue_jobs
    WHERE payload->>'callId' IN (
      SELECT id::text FROM calls WHERE channel_id = ${team.targetChannelId}::uuid
    )
  `)
  await prisma.organization.deleteMany({
    where: { id: { in: [team.homeOrganizationId, team.targetOrganizationId] } },
  })
  await prisma.agent.delete({ where: { id: team.agentId } })
  await prisma.user.deleteMany({ where: { id: { in: [team.callerId, team.inviteeId] } } })
}

const contextFor = (
  prisma: PrismaClient,
  team: Seed,
  unattended = false,
): { context: BuiltinToolRuntimeContext; publications: string[] } => {
  const actor = unattended
    ? { actorId: team.agentId, actorType: 'agent' as const, roles: ['system'] }
    : { actorId: team.callerId, actorType: 'user' as const, roles: ['member'] }
  const publications: string[] = []
  return {
    context: {
      agentId: team.agentId,
      agentKind: 'personal_assistant',
      actorContext: {
        actionContext: { requestId: `call-agent-tools-${randomUUID()}`, teamId: team.homeTeamId },
        actor,
        tenant: {
          organizationId: team.homeOrganizationId,
          projectId: team.homeProjectId,
          teamId: team.homeTeamId,
        },
      },
      channel: { id: team.homeChannelId, organizationId: team.homeOrganizationId },
      ledgerIdentity: null,
      prisma,
      realtimeTransport: {
        publishWs: async (_scopes: unknown, event: { event: string }) => {
          publications.push(event.event)
        },
      } as BuiltinToolRuntimeContext['realtimeTransport'],
      run: { id: randomUUID(), messageId: randomUUID(), threadId: randomUUID() },
      toolCallId: randomUUID(),
      },
    publications,
  } as { context: BuiltinToolRuntimeContext; publications: string[] }
}

runDatabaseTest('PA call tools stay in their original selected team and attribute the call to the PA', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(async () => {
    await cleanup(prisma, team)
    await prisma.$disconnect()
  })

  const { context, publications } = contextFor(prisma, team)
  assert.notEqual(team.homeOrganizationId, team.targetOrganizationId)
  const link = await runMeetingLinkCreateTool(context, { teamId: team.homeTeamId })
  const linkOutput = JSON.parse(link.outputPreview) as { meetingUri: string; provider: string }
  assert.equal(linkOutput.provider, 'jitsi')
  assert.match(linkOutput.meetingUri, /^https:\/\/meet\.jit\.si\/nessie-/)

  const refused = await executeBuiltinTool('call_start', {
    channelId: team.targetChannelId, provider: 'jitsi',
  }, context)
  assert.equal(refused.success, false, 'a second organization is never ambient call authority')
  await prisma.organizationMember.create({ data: { organizationId: team.homeOrganizationId, userId: team.inviteeId } })
  await prisma.teamMember.create({ data: { teamId: team.homeTeamId, userId: team.inviteeId } })
  await prisma.channelMember.create({ data: { channelId: team.homeChannelId, userId: team.inviteeId } })
  const started = await executeBuiltinTool('call_start', {
    channelId: team.homeChannelId,
    provider: 'jitsi',
  }, context)

  assert.equal(started.success, true)
  const output = JSON.parse(started.output) as {
    callId: string
    meetingUri: string
    provider: string
    status: string
  }
  assert.equal(output.provider, 'jitsi')
  assert.equal(output.status, 'ringing')
  assert.match(output.meetingUri, /^https:\/\/meet\.jit\.si\/nessie-/)

  const call = await prisma.call.findUniqueOrThrow({ where: { id: output.callId } })
  assert.equal(call.channelId, team.homeChannelId)
  assert.equal(call.createdViaAgentId, team.agentId)
  assert.equal(call.provider, 'jitsi')
  assert.equal(await prisma.callInvite.count({ where: { callId: call.id, state: 'ringing' } }), 1)
  assert.deepEqual(publications.sort(), ['call.incoming', 'call.updated'])
})

runDatabaseTest('meeting_link_create mirrors the route: a team outside the run tenant is Team not found', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(async () => {
    await cleanup(prisma, team)
    await prisma.$disconnect()
  })

  // The caller is a member of both organisations, but the run's tenant is the
  // home organisation, and the target team lives in the other one — the same
  // indistinguishable refusal POST /api/v1/messaging/meetings/links gives for that session.
  await assert.rejects(
    runMeetingLinkCreateTool(contextFor(prisma, team).context, { teamId: team.targetTeamId }),
    /Team not found/,
  )
})

runDatabaseTest('call tools refuse an unattended PA run before minting a link', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(async () => {
    await cleanup(prisma, team)
    await prisma.$disconnect()
  })

  await assert.rejects(
    runMeetingLinkCreateTool(contextFor(prisma, team, true).context, { teamId: team.homeTeamId }),
    /only create or start a call when a person asks me directly/,
  )
})
