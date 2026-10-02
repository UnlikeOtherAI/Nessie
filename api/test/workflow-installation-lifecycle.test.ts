import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
} from '@nessie/schemas'

import { dispatchAgentTrigger } from '../src/services/trigger-dispatch.js'
import { createWorkflowRun, retryWorkflowRun } from '../src/services/workflow-runs.js'
import {
  installWorkflowTemplate,
  updateWorkflowInstallation,
  WorkflowInstallationLifecycleError,
} from '../src/services/workflow-templates.js'

import { bindHarnessPrismaToSession, createOriginalContentSessionFixture }
  from './original-session-content-fixture.js'
import { originalContentSuiteFixture } from './original-content-suite-fixture.js'

// W8: `paused` must actually pause, and become reachable. Dispatch gates on
// the exact active status; the update endpoint derives one lifecycle and
// rejects contradictory active/status pairs.
// W27: retry preserves the original starter and records the retrying actor.
const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const originalForSuite = originalContentSuiteFixture()

const SIMPLE_GRAPH = {
  steps: [
    {
      id: 'first',
      input: { key: 'k', toolName: 'state_get' },
      title: 'First',
      type: 'tool',
    },
  ],
}

type Seed = Awaited<ReturnType<typeof seedTeam>>

const seedTeam = async (prisma: PrismaClient,
  source: Awaited<ReturnType<typeof createOriginalContentSessionFixture>>['session']['claims']) => {
  const project = await prisma.project.create({
    data: { name: 'p', organizationId: source.org, teamId: source.team },
  })
  const channel = await prisma.channel.create({
    data: {
      label: 'c',
      slug: `c-${randomUUID()}`,
      organizationId: source.org,
      projectId: project.id,
      teamId: source.team,
    },
  })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: source.sub, role: 'owner' } })
  const template = await prisma.workflowTemplate.create({
    data: {
      createdByActorId: source.sub,
      createdByActorType: 'user',
      graphJson: SIMPLE_GRAPH,
      name: 'wf',
      organizationId: source.org,
    },
  })
  return {
    channelId: channel.id,
    organizationId: source.org,
    ownerId: source.sub,
    projectId: project.id,
    teamId: source.team,
    templateId: template.id,
    uoaIdentity: source.uoaIdentity,
  }
}

const ownerContext = (seed: Seed): AuthorizedActionContext => ({
  actor: { actorId: seed.ownerId, actorType: 'user', roles: ['owner'] },
  actionContext: { purpose: 'test', requestId: randomUUID(), teamId: parseTeamId(seed.teamId),
    uoaIdentity: seed.uoaIdentity },
  tenant: {
    channelId: parseChannelId(seed.channelId),
    organizationId: parseOrganizationId(seed.organizationId),
    projectId: parseProjectId(seed.projectId),
    teamId: parseTeamId(seed.teamId),
  },
})

runDatabaseTest('W8: paused installations do not fire; the update endpoint drives the lifecycle', async () => {
  const original = originalForSuite()
  const prisma = bindHarnessPrismaToSession(original.prisma, original.run)
  const seed = await seedTeam(prisma, original.session.claims)
  const actorContext = ownerContext(seed)
  await original.run(async () => {
    const installation = await installWorkflowTemplate(prisma, actorContext, seed.templateId, {
      channelId: seed.channelId,
    })
    assert.ok(installation)
    assert.equal(installation.status, 'active')

    const trigger = await prisma.agentTrigger.create({
      data: { type: 'interval', workflowInstallationId: installation.id },
    })

    const fire = () =>
      dispatchAgentTrigger(prisma, {
        actorContext,
        dedupeKey: `d-${randomUUID()}`,
        payload: { n: 1 },
        source: 'test',
        triggerId: trigger.id,
      })

    // Active fires.
    const first = await fire()
    assert.equal(first.kind, 'queued')

    // Pausing via the new update endpoint stops dispatch.
    const paused = await updateWorkflowInstallation(prisma, actorContext, installation.id, {
      status: 'paused',
    })
    assert.equal(paused?.status, 'paused')
    assert.equal(paused?.active, false)
    const second = await fire()
    assert.equal(second.kind, 'rejected')

    // Resume restores dispatch.
    const resumed = await updateWorkflowInstallation(prisma, actorContext, installation.id, {
      status: 'active',
    })
    assert.equal(resumed?.status, 'active')
    assert.equal(resumed?.active, true)
    const third = await fire()
    assert.equal(third.kind, 'queued')

    // Disabled never fires, even though callers only used to check `disabled`.
    const disabled = await updateWorkflowInstallation(prisma, actorContext, installation.id, {
      status: 'disabled',
    })
    assert.equal(disabled?.status, 'disabled')
    const fourth = await fire()
    assert.equal(fourth.kind, 'rejected')

    // Contradictory active/status combinations are rejected, on install too.
    await assert.rejects(
      updateWorkflowInstallation(prisma, actorContext, installation.id, {
        active: true,
        status: 'paused',
      }),
      WorkflowInstallationLifecycleError,
    )
    await assert.rejects(
      updateWorkflowInstallation(prisma, actorContext, installation.id, {
        active: false,
        status: 'active',
      }),
      WorkflowInstallationLifecycleError,
    )
    await assert.rejects(
      installWorkflowTemplate(prisma, actorContext, seed.templateId, {
        active: false,
        status: 'active',
      }),
      WorkflowInstallationLifecycleError,
    )
  })
})

runDatabaseTest('W27: retry preserves the original starter and records the retrying actor', async () => {
  const original = originalForSuite()
  const prisma = bindHarnessPrismaToSession(original.prisma, original.run)
  const seed = await seedTeam(prisma, original.session.claims)
  const actorContext = ownerContext(seed)
  const starterSubject = `workflow-starter-${randomUUID()}`
  original.state.roles.set(starterSubject, 'member')
  const starter = await original.login(original.teams[0]!, starterSubject)
  const starterContext: AuthorizedActionContext = {
    ...actorContext,
    actor: { actorId: starter.claims.sub, actorType: 'user', roles: ['member'] },
    actionContext: { ...actorContext.actionContext, uoaIdentity: starter.claims.uoaIdentity },
  }
  await original.run(async () => {
    const installation = await installWorkflowTemplate(prisma, actorContext, seed.templateId, {
      channelId: seed.channelId,
    })
    assert.ok(installation)

    const started = await original.runSession(starter, () => createWorkflowRun(
      original.prisma, starterContext, installation.id, { originChannelId: seed.channelId },
    ))
    assert.ok(started)
    await original.runSession(starter, () => original.prisma.workflowRun.update({
      where: { id: started.id }, data: { status: 'failed', finishedAt: new Date() },
    }))

    // Even the retrying owner cannot forge the starter or the recorded retry actor.
    for (const forged of [
      { startedByActorId: seed.ownerId, retriedByActorId: seed.ownerId },
      { startedByActorId: starter.claims.sub, retriedByActorId: starter.claims.sub },
    ]) await assert.rejects(() => prisma.workflowRun.create({ data: {
      installationId: installation.id, organizationId: seed.organizationId,
      originChannelId: seed.channelId, startedByActorType: 'user',
      retriedFromWorkflowRunId: started.id, retriedByActorType: 'user', retriedAt: new Date(),
      ...forged,
    } }))

    const retried = await retryWorkflowRun(prisma, actorContext, started.id, {})
    assert.ok(retried)
    // The original actor is NOT overwritten by the retrying owner.
    assert.equal(retried.startedByActorId, starter.claims.sub)
    assert.equal(retried.startedByActorType, 'user')

    const row = await prisma.workflowRun.findUniqueOrThrow({ where: { id: retried.id } })
    assert.equal(row.retriedFromWorkflowRunId, started.id)
    assert.equal(row.retriedByActorId, seed.ownerId)
    assert.equal(row.retriedByActorType, 'user')
    assert.ok(row.retriedAt)
  })
})
