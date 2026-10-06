import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient, type Prisma } from '@prisma/client'
import type { ClassifierModelClient, LedgerAttribution, LedgerIdentityService } from '@nessie/runtime'
import {
  WorkflowRunExecuteJobPayloadSchema,
  parseOrganizationId,
  parseTeamId,
  type AgentTriggerType,
  type AuthorizedActionContext,
  type ScheduledTriggerLaunchOrigin,
} from '@nessie/schemas'
import { createWorkflowTrigger, updateAgentTrigger } from '@nessie/team-admin'

import { queueWorkflowTriggerRun } from '../../src/control/workflow-trigger-run.js'
import { executeWorkflowRun } from '../../src/control/workflows.js'
import { runDatabaseTest } from './support.js'

// A workflow run that a trigger fired acts as its installation and names no
// person, yet a classifier or a web search in it is a call Ledger signs as
// one. These prove, through the real trigger write, the real fire and the real
// executor, that such a call is made for the person who armed the trigger —
// and only that: the run's actor, its job and what it may do are untouched.
// The decision model and Ledger are the only things scripted.

const MESSAGE = 'helo, i wnat my mony back pls!! objednavka dorazila rozbitá 😡'
const QUESTION = 'Je to stížnost? / Is this a complaint? (i s preklepy)'
const SAVE_AGAIN =
  'This step\'s call is signed as the person who created the trigger that started this run, which is not possible: '
  + 'the trigger has no person saved on it. '
  + 'Open the trigger and save it again while signed in: whoever saves it is who the call is made for.'

type Seed = {
  colleagueId: string
  creatorId: string
  installationId: string
  organizationId: string
  teamId: string
}

const CLASSIFY_GRAPH = {
  steps: [
    {
      id: 'gate',
      input: { instructions: QUESTION, kind: 'yes_no', source: '{{ workflow.input.text }}', stopOutcomes: ['no'] },
      title: 'Gate',
      type: 'classify',
    },
    {
      branch: { outcome: 'yes', step: 'gate' },
      id: 'note',
      input: { key: 'complaint', toolName: 'state_put', value: '{{ steps.gate.output.label }}' },
      title: 'Note',
      type: 'tool',
    },
  ],
}

const seedInstallation = async (prisma: PrismaClient, graph: Record<string, unknown>): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `wf-trigger-origin ${randomUUID()}` } })
  const [creator, colleague] = await Promise.all(['Creator', 'Colleague'].map((displayName) =>
    prisma.user.create({ data: { displayName, email: `wf-${randomUUID()}@example.com` } })))
  await prisma.organizationMember.createMany({
    data: [creator!, colleague!].map((user) => ({ organizationId: org.id, role: 'owner' as const, userId: user.id })),
  })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  await prisma.teamMember.createMany({
    data: [creator!, colleague!].map((user) => ({ teamId: team.id, userId: user.id })),
  })
  const template = await prisma.workflowTemplate.create({
    data: {
      createdByActorId: creator!.id,
      createdByActorType: 'user',
      graphJson: graph as Prisma.InputJsonValue,
      name: `wf ${randomUUID()}`,
      organizationId: org.id,
    },
  })
  const installation = await prisma.workflowInstallation.create({
    data: {
      createdByActorId: creator!.id,
      createdByActorType: 'user',
      // Several runs of one installation in a test; the overlap policy is not under test.
      concurrency: { limit: 10, onOverlap: 'parallel' },
      organizationId: org.id,
      pinnedGraphJson: graph as Prisma.InputJsonValue,
      status: 'active',
      teamId: team.id,
      workflowTemplateId: template.id,
      workflowTemplateVersion: 1,
    },
  })
  return {
    colleagueId: colleague!.id,
    creatorId: creator!.id,
    installationId: installation.id,
    organizationId: org.id,
    teamId: team.id,
  }
}

const cleanup = async (prisma: PrismaClient, seed: Seed) => {
  const runs = await prisma.workflowRun.findMany({
    select: { id: true },
    where: { installationId: seed.installationId },
  })
  for (const run of runs) {
    await prisma.$executeRaw`
      DELETE FROM queue_jobs
      WHERE (topic = 'trigger.event.dispatch' AND payload->'payload'->>'workflowRunId' = ${run.id})
         OR (topic = 'workflow.run.execute' AND payload->>'workflowRunId' = ${run.id})
    `.catch(() => undefined)
  }
  await prisma.organization.deleteMany({ where: { id: seed.organizationId } })
  await prisma.user.deleteMany({ where: { id: { in: [seed.creatorId, seed.colleagueId] } } })
}

/** What the trigger routes capture from a live session (`captureScheduledLaunchOrigin`). */
const launchOriginOf = (seed: Seed, userId: string): ScheduledTriggerLaunchOrigin => ({
  organizationId: parseOrganizationId(seed.organizationId),
  teamId: parseTeamId(seed.teamId),
  uoaIdentity: { organizationId: 'uoa-org', subject: `uoa-${userId}`, teamId: 'uoa-team', tokenVersion: 3 },
  userId: userId as ScheduledTriggerLaunchOrigin['userId'],
})

/** Fires a trigger the way the scheduler, a webhook and an event do; returns the run and its job's context. */
const fire = async (
  prisma: PrismaClient,
  seed: Seed,
  trigger: { id: string; type: AgentTriggerType },
): Promise<{ actorContext: AuthorizedActionContext; workflowRunId: string }> => {
  await queueWorkflowTriggerRun(prisma, {
    dedupeKey: randomUUID(),
    payload: { text: MESSAGE },
    source: 'test',
    trigger: {
      ...trigger,
      workflowInstallation: {
        active: true,
        channelId: null,
        id: seed.installationId,
        organizationId: seed.organizationId,
        projectId: null,
        status: 'active',
        teamId: seed.teamId,
      },
    },
  })
  // Every earlier run of this trigger has finished, so the pending one is this fire's.
  const run = await prisma.workflowRun.findFirstOrThrow({
    where: { installationId: seed.installationId, status: 'pending', triggerId: trigger.id },
  })
  const jobs = await prisma.$queryRaw<Array<{ payload: unknown }>>`
    SELECT payload FROM queue_jobs
    WHERE topic = 'workflow.run.execute' AND payload->>'workflowRunId' = ${run.id}
  `
  assert.equal(jobs.length, 1)
  const job = WorkflowRunExecuteJobPayloadSchema.parse(jobs[0]!.payload)
  return { actorContext: job.actorContext, workflowRunId: run.id }
}

type ClassifyInput = Parameters<ClassifierModelClient['classify']>[0]

const answeringYes = () => {
  const calls: ClassifyInput[] = []
  const classifier: ClassifierModelClient = {
    classify: async (input) => {
      calls.push(input)
      return { type: 'boolean', probability: 0.94 }
    },
  }
  return { calls, classifier }
}

const statusesOf = async (prisma: PrismaClient, workflowRunId: string) => {
  const rows = await prisma.workflowStepRun.findMany({
    orderBy: { sequence: 'asc' },
    select: { errorMessage: true, status: true, stepKey: true },
    where: { workflowRunId },
  })
  return rows.map((row) => `${row.stepKey}:${row.status}`)
}

const failureOf = async (prisma: PrismaClient, workflowRunId: string) => {
  const run = await prisma.workflowRun.findUniqueOrThrow({ where: { id: workflowRunId } })
  return { status: run.status, summary: run.summary }
}

const identityOf = async (prisma: PrismaClient, triggerId: string) => {
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: triggerId } })
  const config = trigger.config as Record<string, unknown>
  return {
    authorUserId: config['authorUserId'],
    createdByUserId: config['createdByUserId'],
    launchOrigin: config['launchOrigin'],
  }
}

runDatabaseTest('a trigger-fired run classifies as the person who armed the trigger', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma, CLASSIFY_GRAPH)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })
  const origin = launchOriginOf(seed, seed.creatorId)

  // Every type a workflow can be started by stores the same pair a schedule does.
  for (const input of [
    { type: 'webhook' as const },
    { config: { interval_minutes: 15 }, type: 'interval' as const },
    { config: { events: ['document.published'] }, type: 'event' as const },
  ]) {
    const trigger = await createWorkflowTrigger(prisma, seed.installationId, {
      ...input,
      // A client cannot name the person: server-owned keys are stripped.
      config: { ...input.config, createdByUserId: seed.colleagueId, launchOrigin: { userId: seed.colleagueId } },
    }, { authorUserId: seed.creatorId, launchOrigin: origin })
    assert.ok(trigger, input.type)
    // Nothing about a trigger's provenance leaves the server.
    assert.equal('launchOrigin' in trigger.config, false)
    assert.equal('createdByUserId' in trigger.config, false)
    assert.deepEqual(await identityOf(prisma, trigger.id), {
      authorUserId: seed.creatorId,
      createdByUserId: seed.creatorId,
      launchOrigin: origin,
    })

    const fired = await fire(prisma, seed, { id: trigger.id, type: input.type })
    // The fire is unchanged: the installation is the actor, and no person rides on the job.
    assert.deepEqual(fired.actorContext.actor, {
      actorId: seed.installationId, actorType: 'service', roles: ['system'],
    })
    assert.equal(fired.actorContext.actionContext.effectiveUserId, undefined)
    assert.equal(fired.actorContext.actionContext.uoaIdentity, undefined)

    const model = answeringYes()
    await executeWorkflowRun({
      actorContext: fired.actorContext,
      classifier: model.classifier,
      ledgerIdentity: null,
      prisma,
      workflowRunId: fired.workflowRunId,
    })

    assert.deepEqual(await statusesOf(prisma, fired.workflowRunId), ['gate:completed', 'note:completed'], input.type)
    assert.equal((await failureOf(prisma, fired.workflowRunId)).status, 'completed')
    // The call is made for the creator, in the workflow's team, with their captured identity…
    assert.equal(model.calls.length, 1)
    const usage = model.calls[0]!.usage
    assert.equal(usage.userId, seed.creatorId)
    assert.equal(usage.teamId, seed.teamId)
    assert.equal(usage.organizationId, seed.organizationId)
    assert.deepEqual(usage.uoaIdentity, origin.uoaIdentity)
    assert.equal(usage.runId, fired.workflowRunId)
    // …while the run is still the installation's, in the record and in the attribution.
    assert.equal(usage.actorId, seed.installationId)
    assert.equal(usage.actorType, 'service')
    const run = await prisma.workflowRun.findUniqueOrThrow({ where: { id: fired.workflowRunId } })
    assert.equal(run.startedByActorType, 'service')
    assert.equal(run.startedByActorId, seed.installationId)
    assert.equal(model.calls[0]!.state, MESSAGE)
  }
})

runDatabaseTest('a trigger with no saved person fails the step until it is saved again', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma, CLASSIFY_GRAPH)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })
  // What every workflow trigger written before capture holds: an author, and nobody to act as.
  const legacy = await createWorkflowTrigger(prisma, seed.installationId, {
    config: { interval_minutes: 30 },
    type: 'interval',
  }, { authorUserId: seed.creatorId })
  assert.ok(legacy)
  const trigger = { id: legacy.id, type: 'interval' as const }

  const before = await fire(prisma, seed, trigger)
  const unasked = answeringYes()
  await executeWorkflowRun({
    actorContext: before.actorContext, classifier: unasked.classifier, ledgerIdentity: null, prisma,
    workflowRunId: before.workflowRunId,
  })
  // Authorship is not an identity: nobody is invented from it.
  assert.deepEqual(await statusesOf(prisma, before.workflowRunId), ['gate:failed', 'note:skipped'])
  assert.deepEqual(await failureOf(prisma, before.workflowRunId), { status: 'failed', summary: SAVE_AGAIN })
  assert.equal(unasked.calls.length, 0)

  // Saving it — here a colleague renames it — gives it the saver's identity.
  const scope = { organizationId: seed.organizationId, triggerId: legacy.id }
  const saved = await updateAgentTrigger(prisma, scope, { name: 'Complaints, every half hour' }, {
    launchOrigin: launchOriginOf(seed, seed.colleagueId),
  })
  assert.equal(saved?.name, 'Complaints, every half hour')
  assert.deepEqual(await identityOf(prisma, legacy.id), {
    authorUserId: seed.creatorId,
    createdByUserId: seed.colleagueId,
    launchOrigin: launchOriginOf(seed, seed.colleagueId),
  })
  // A later save by somebody else never moves a trigger onto them.
  await updateAgentTrigger(prisma, scope, { config: { interval_minutes: 45 } }, {
    launchOrigin: launchOriginOf(seed, seed.creatorId),
  })
  assert.equal((await identityOf(prisma, legacy.id)).createdByUserId, seed.colleagueId)

  const after = await fire(prisma, seed, trigger)
  const model = answeringYes()
  await executeWorkflowRun({
    actorContext: after.actorContext, classifier: model.classifier, ledgerIdentity: null, prisma,
    workflowRunId: after.workflowRunId,
  })
  assert.deepEqual(await statusesOf(prisma, after.workflowRunId), ['gate:completed', 'note:completed'])
  assert.equal(model.calls[0]?.usage.userId, seed.colleagueId)
})

runDatabaseTest('a creator who has left, or never stood in the team, lends no name', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma, CLASSIFY_GRAPH)
  const outsider = await prisma.user.create({
    data: { displayName: 'Outsider', email: `wf-${randomUUID()}@example.com` },
  })
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.user.deleteMany({ where: { id: outsider.id } })
    await prisma.$disconnect()
  })
  const run = async (trigger: { id: string; type: AgentTriggerType }) => {
    const fired = await fire(prisma, seed, trigger)
    const model = answeringYes()
    await executeWorkflowRun({
      actorContext: fired.actorContext, classifier: model.classifier, ledgerIdentity: null, prisma,
      workflowRunId: fired.workflowRunId,
    })
    return { asked: model.calls.length, ...(await failureOf(prisma, fired.workflowRunId)) }
  }

  // An origin naming a team its person is not in is never stored…
  const unverified = await createWorkflowTrigger(prisma, seed.installationId, { type: 'webhook' }, {
    authorUserId: outsider.id, launchOrigin: launchOriginOf(seed, outsider.id),
  })
  assert.ok(unverified, 'the trigger is still created: it can run steps that sign as nobody')
  assert.equal((await identityOf(prisma, unverified.id)).launchOrigin, undefined)
  assert.deepEqual(await run({ id: unverified.id, type: 'webhook' }), { asked: 0, status: 'failed', summary: SAVE_AGAIN })

  // …and one that was true when saved is rechecked every time a step needs it.
  const created = await createWorkflowTrigger(prisma, seed.installationId, { type: 'webhook' }, {
    authorUserId: seed.creatorId, launchOrigin: launchOriginOf(seed, seed.creatorId),
  })
  assert.ok(created)
  const trigger = { id: created.id, type: 'webhook' as const }
  const whileMember = await run(trigger)
  assert.deepEqual([whileMember.asked, whileMember.status], [1, 'completed'])

  const restore = ' Restore that person\'s access, or create the trigger again as someone in this team and pause the old one.'
  const refusal = 'This step\'s call is signed as the person who created the trigger that started this run, which is not possible: '
  await prisma.teamMember.deleteMany({ where: { teamId: seed.teamId, userId: seed.creatorId } })
  assert.deepEqual(await run(trigger), {
    asked: 0,
    status: 'failed',
    summary: `${refusal}its saved team does not belong to its saved organization and project, `
      + `or its saved user is no longer a member.${restore}`,
  })

  await prisma.teamMember.create({ data: { teamId: seed.teamId, userId: seed.creatorId } })
  await prisma.organizationMember.updateMany({
    data: { deactivatedAt: new Date() },
    where: { organizationId: seed.organizationId, userId: seed.creatorId },
  })
  assert.deepEqual(await run(trigger), {
    asked: 0,
    status: 'failed',
    summary: `${refusal}its saved user is no longer an active member of its saved organization.${restore}`,
  })
})

runDatabaseTest('a run a person starts is theirs, whoever armed the installation’s triggers', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma, CLASSIFY_GRAPH)
  t.after(async () => {
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })
  await createWorkflowTrigger(prisma, seed.installationId, { type: 'webhook' }, {
    authorUserId: seed.creatorId, launchOrigin: launchOriginOf(seed, seed.creatorId),
  })
  const run = await prisma.workflowRun.create({
    data: {
      graphSnapshot: CLASSIFY_GRAPH as Prisma.InputJsonValue,
      input: { text: MESSAGE },
      installationId: seed.installationId,
      organizationId: seed.organizationId,
      startedByActorId: seed.colleagueId,
      startedByActorType: 'user',
    },
  })
  const model = answeringYes()
  await executeWorkflowRun({
    actorContext: {
      actionContext: { purpose: 'test', requestId: randomUUID() },
      actor: { actorId: seed.colleagueId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId: parseOrganizationId(seed.organizationId), teamId: parseTeamId(seed.teamId) },
    },
    classifier: model.classifier,
    ledgerIdentity: null,
    prisma,
    workflowRunId: run.id,
  })
  assert.deepEqual(await statusesOf(prisma, run.id), ['gate:completed', 'note:completed'])
  assert.equal(model.calls[0]?.usage.userId, seed.colleagueId)
  assert.equal(model.calls[0]?.usage.actorType, 'user')
})

runDatabaseTest('a web search in a trigger-fired run is signed as the trigger’s creator', async (t) => {
  const prisma = new PrismaClient()
  const seed = await seedInstallation(prisma, {
    steps: [{
      id: 'search',
      input: { query: 'nejlepší kavárny v Brně', toolName: 'web_search' },
      title: 'Search',
      type: 'tool',
    }],
  })
  // The search goes to Ledger over the network: point it at nothing real, and answer for it.
  const previous = { token: process.env.LEDGER_PROXY_TOKEN, url: process.env.LEDGER_PUBLIC_URL }
  process.env.LEDGER_PROXY_TOKEN = 'synthetic-test-token'
  process.env.LEDGER_PUBLIC_URL = 'https://ledger.invalid'
  const searches: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: unknown) => {
    searches.push(String(url))
    return Response.json({ organic: [{ link: 'https://example.com/kavarny', snippet: 'Deset kaváren.', title: 'Kavárny' }] })
  })
  t.after(async () => {
    for (const [name, value] of [['LEDGER_PROXY_TOKEN', previous.token], ['LEDGER_PUBLIC_URL', previous.url]] as const) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })
  const signed: LedgerAttribution[] = []
  const ledgerIdentity: LedgerIdentityService = {
    requestHeaders: async (attribution) => {
      signed.push(attribution)
      return {}
    },
  }
  const run = async (trigger: { id: string; type: AgentTriggerType }) => {
    const fired = await fire(prisma, seed, trigger)
    await executeWorkflowRun({
      actorContext: fired.actorContext, ledgerIdentity, prisma, workflowRunId: fired.workflowRunId,
    })
    return fired.workflowRunId
  }

  // A trigger that names nobody: the search is refused before anything is signed or sent.
  const legacy = await createWorkflowTrigger(prisma, seed.installationId, { type: 'webhook' }, {
    authorUserId: seed.creatorId,
  })
  assert.ok(legacy)
  const refused = await run({ id: legacy.id, type: 'webhook' })
  assert.deepEqual(await statusesOf(prisma, refused), ['search:failed'])
  assert.deepEqual(await failureOf(prisma, refused), { status: 'failed', summary: SAVE_AGAIN })
  assert.deepEqual([signed.length, searches.length], [0, 0])

  // A trigger with a creator: the same search is signed as them, in the workflow's team.
  const origin = launchOriginOf(seed, seed.creatorId)
  const created = await createWorkflowTrigger(prisma, seed.installationId, { type: 'webhook' }, {
    authorUserId: seed.creatorId, launchOrigin: origin,
  })
  assert.ok(created)
  const searched = await run({ id: created.id, type: 'webhook' })
  assert.deepEqual(await statusesOf(prisma, searched), ['search:completed'])
  assert.equal(searches.length, 1)
  assert.equal(signed.length, 1)
  assert.equal(signed[0]?.userId, seed.creatorId)
  assert.equal(signed[0]?.teamId, seed.teamId)
  assert.deepEqual(signed[0]?.uoaIdentity, origin.uoaIdentity)
  assert.equal(signed[0]?.actorId, seed.installationId)
  assert.equal(signed[0]?.actorType, 'service')
  assert.equal(signed[0]?.runId, searched)
})
