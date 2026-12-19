import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { ensureSharedAgentDm } from '@nessie/team-admin'
import Fastify from 'fastify'

import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerTriggerLifecycleRoutes } from '../src/routes/trigger-lifecycle.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Pausing a trigger that reports into an agent DM changes what that DM's list
 * shows, so the conversation it reports into is announced once the pause has
 * committed (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors,
 * "Realtime"). Resume and reauthorise announce the same way
 * (`trigger-lifecycle.ts`).
 */
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('pausing a trigger announces the agent-DM conversation it reports into', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `trigger-announce-${suffix}` } })
  const organizationId = organization.id
  const owner = await prisma.user.create({ data: { email: `trigger-announce-${suffix}@example.test` } })
  t.after(async () => {
    await prisma.project.updateMany({ where: { organizationId }, data: { teamId: null } })
    await prisma.organization.delete({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: owner.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId, userId: owner.id, role: 'owner' } })
  const project = await prisma.project.create({ data: { organizationId, name: `Announce ${suffix}` } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Announce' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: owner.id } })
  const agent = await prisma.agent.create({ data: { organizationId, teamId: team.id, projectId: project.id,
    name: 'Scout', role: 'assistant', agentKind: 'shared', visibility: 'team' } })
  const dmId = await ensureSharedAgentDm(prisma, { agentId: agent.id, agentName: agent.name, organizationId,
    projectId: project.id, teamId: team.id, userId: owner.id })
  const chat = await prisma.thread.create({ data: { channelId: dmId, agentId: agent.id, startedByUserId: owner.id,
    title: 'Planning' } })
  const trigger = await prisma.agentTrigger.create({ data: { agentId: agent.id, type: 'scheduled',
    name: 'Weekly review', config: { cron: '0 9 * * 1', createdByUserId: owner.id },
    targetChannelId: dmId, targetThreadId: chat.id } })

  const published: Array<{ event: string; scopes: unknown; data: unknown }> = []
  const deps = {
    ...createRequestHelpers(prisma), prisma, config: { api: { rateLimit: {} } },
    rateLimiter: { guard: async () => ({ allowed: true }) },
    realtimeHub: { publishWs: async (scopes: unknown, input: { event: string; data: unknown }) => {
      published.push({ scopes, ...input })
      return input
    } },
    requireActorContext: () => AuthorizedActionContextSchema.parse({
      actionContext: { requestId: randomUUID() },
      actor: { actorId: owner.id, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, projectId: project.id, teamId: team.id },
    }),
    requireOrgAdmin: () => true, requireUserActor: () => true,
  } as unknown as RouteDeps
  const app = Fastify()
  registerTriggerLifecycleRoutes(app, deps)
  t.after(() => app.close())

  const paused = await app.inject({ method: 'POST', url: `/api/v1/workflows/triggers/${trigger.id}/pause` })
  assert.equal(paused.statusCode, 200, paused.body)
  assert.deepEqual(published.filter((entry) => entry.event === 'conversation.updated'), [{
    event: 'conversation.updated', scopes: [{ kind: 'channel', channelId: dmId }],
    data: { agentId: agent.id, channelId: dmId, threadId: chat.id },
  }])
})
