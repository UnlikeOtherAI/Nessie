import { randomUUID } from 'node:crypto'

import { createRealtimeHub } from '../src/realtime/hub.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { bindHarnessPrismaToSession, createOriginalContentSessionFixture } from './original-session-content-fixture.js'

/** A real original owner, private channel, conversation and completed run for Postgres realtime tests. */
export const createOriginalRealtimeFixture = async () => {
  const original = await createOriginalContentSessionFixture()
  let hub: Awaited<ReturnType<typeof createRealtimeHub>> | undefined
  let hubClosed = false
  const closeHub = async () => {
    if (hubClosed || !hub) return
    hubClosed = true
    await hub.close()
  }
  const close = async () => {
    await closeHub()
    await original.close()
  }

  try {
    const prisma = bindHarnessPrismaToSession(original.prisma, original.run)
    const claims = original.session.claims
    const project = await prisma.project.create({
      data: { name: `realtime-${randomUUID()}`, organizationId: claims.org, teamId: claims.team },
    })
    const channel = await prisma.channel.create({
      data: {
        label: 'Original realtime owner',
        organizationId: claims.org,
        projectId: project.id,
        slug: `realtime-${randomUUID()}`,
        teamId: claims.team,
        visibility: 'private',
      },
    })
    await prisma.channelMember.create({
      data: { channelId: channel.id, role: 'owner', userId: claims.sub },
    })
    const agent = await prisma.agent.create({
      data: {
        name: `realtime-agent-${randomUUID()}`,
        organizationId: claims.org,
        projectId: project.id,
        teamId: claims.team,
      },
    })
    const thread = await prisma.thread.create({
      data: {
        agentId: agent.id,
        channelId: channel.id,
        startedByUserId: claims.sub,
        title: 'Original realtime conversation',
      },
    })
    const run = await prisma.run.create({
      data: { agentId: agent.id, status: 'completed', threadId: thread.id },
    })
    const messages = await Promise.all(['First completed response', 'Next completed response'].map((content) =>
      prisma.message.create({ data: { agentId: agent.id, content, role: 'assistant', threadId: thread.id } })))

    const helpers = createRequestHelpers(original.prisma)
    hub = await createRealtimeHub({
      canAccessChannelEvent: helpers.canAccessChannelRealtimeEvent,
      databaseUrl: process.env.DATABASE_URL!,
      poolMax: 3,
      poolMin: 0,
      prisma: original.prisma,
    })

    return {
      agentId: agent.id,
      channelId: channel.id,
      close,
      closeHub,
      hub,
      messageIds: messages.map((message) => message.id) as [string, string],
      organizationId: claims.org,
      projectId: project.id,
      runId: run.id,
      runWithOriginal: original.run,
      teamId: claims.team,
      threadId: thread.id,
      userId: claims.sub,
    }
  } catch (error) {
    await close().catch(() => undefined)
    throw error
  }
}
