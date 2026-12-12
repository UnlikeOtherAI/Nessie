import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AuthorizedActionContextSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { queueTriggerRun } from '@nessie/worker'
import { registerTriggerRoutes } from '../../src/routes/triggers.js'
import { createLocalHumanAuthorityFixture } from './local-human-authority.js'

/** Exercise the actual local creation, original capture and queued-dispatch path. */
export const assertScheduledTriggerOriginal = async (): Promise<void> => {
  const prisma = new PrismaClient()
  const app = Fastify({ logger: false })
  const user = await prisma.user.create({ data: { uoaSub: null, displayName: 'Schedule owner' } })
  const organization = await prisma.organization.create({ data: { name: `Schedule ${randomUUID()}` } })
  try {
    await prisma.organizationMember.create({ data: {
      organizationId: organization.id, userId: user.id, role: 'owner',
    } })
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.teamMember.create({ data: { userId: user.id, teamId: team.id, role: 'admin' } })
    await prisma.projectMember.create({ data: { userId: user.id, projectId: project.id, role: 'owner' } })
    const channel = await prisma.channel.create({ data: {
      organizationId: organization.id, projectId: project.id, teamId: team.id, label: 'Schedule', slug: 'schedule',
      type: 'standard', visibility: 'private', members: { create: { userId: user.id } },
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const agent = await prisma.agent.create({ data: {
      organizationId: organization.id, projectId: project.id, teamId: team.id,
      name: 'Schedule agent', agentKind: 'shared',
    } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const source = AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: user.id, roles: ['owner'] },
      tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
      actionContext: { requestId: randomUUID() },
    })
    const authority = createLocalHumanAuthorityFixture(prisma)
    registerTriggerRoutes(app, {
      prisma, ...authority,
      requireActorContext: authority.install(app, () => source),
      requireUserActor: () => true, requireOrgAdmin: () => true,
      isAgentAccessibleToActor: async () => true,
      isTriggerAccessibleToActor: async () => true,
      isTriggerTargetWritableByActor: async () => true,
      resolveAgentTriggerHolder: async () => ({ authorUserId: null }),
    } as unknown as Parameters<typeof registerTriggerRoutes>[1])
    const response = await app.inject({ method: 'POST', url: `/api/v1/workflows/agents/${agent.id}/triggers`, payload: {
      type: 'interval', targetThreadId: thread.id,
      config: { interval_minutes: 60, createdByUserId: randomUUID(), createdViaTool: true,
        launchOrigin: { organizationId: randomUUID(), teamId: randomUUID(), userId: randomUUID() } },
    } })
    assert.equal(response.statusCode, 201, response.body)
    const trigger = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: agent.id } })
    const { carriedAuthority, ...config } = trigger.config as Record<string, unknown>
    assert.deepEqual(config, { interval_minutes: 60, authorUserId: user.id, createdByUserId: user.id,
      launchOrigin: { organizationId: organization.id, projectId: project.id, teamId: team.id, userId: user.id } })
    // The creator, signed in, approved these instructions and this destination: the server stamps that itself.
    const carried = carriedAuthority as { userId?: string; digest?: string } | undefined
    assert.equal(carried?.userId, user.id)
    assert.match(String(carried?.digest), /^[0-9a-f]{64}$/)
    await queueTriggerRun(prisma, {
      dedupeKey: `schedule-original:${randomUUID()}`, source: 'scheduler', payload: { scheduledFor: new Date().toISOString() },
      humanAuthorityAdmission: authority.humanAuthority,
      trigger: { ...trigger, agentId: agent.id, targetChannelId: channel.id, targetThreadId: thread.id,
        type: 'interval', agent: { agentKind: 'shared', organizationId: organization.id,
          projectId: project.id, teamId: team.id } },
    })
    const queued = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organization.id } } })
    const payload = RunExecuteJobPayloadSchema.parse(queued.payload)
    assert.equal(payload.actorContext.actionContext.effectiveUserId, user.id)
    assert.deepEqual(payload.actorContext.tenant, source.tenant)
    const run = await prisma.run.findUniqueOrThrow({ where: { id: payload.runId } })
    assert.equal(run.authorityCapturePending, false)
    const original = AuthorizedActionContextSchema.parse(run.authorizationOrigin)
    assert.equal(original.actionContext.effectiveUserId, user.id)
    assert.deepEqual(original.tenant, { organizationId: organization.id, teamId: team.id })
  } finally {
    await app.close()
    await prisma.queueJob.deleteMany({ where: {
      payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organization.id },
    } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
}
