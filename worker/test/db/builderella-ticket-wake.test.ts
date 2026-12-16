import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { builderellaSpecDigest } from '../../../packages/executor-manage/src/build-revisions.js'
import { memberCanUseTeamSection } from '@nessie/db'
import { loadTaskTicketWork } from '@nessie/team-admin'
import { ensureExecutorLogicalTools } from '@nessie/executor-manage'
import { BellaConnections, BellaFleet, BellaJob, TicketWorkKickoffMetadataSchema } from '@nessie/schemas'
import { wakeForBuild } from '../../src/control/build-revision-wake.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { drainTicketJobs, finishRuns, move, newTask, seedTicketWork } from './ticket-work-fixture.js'

const id = (prefix: string) => prefix + '_' + randomUUID().replaceAll('-', '')

test('a job milestone wakes its authorised ticket once across replicas and replays', {
  skip: !process.env.DATABASE_URL,
}, async t => {
  const db = new PrismaClient()
  const s = await seedTicketWork(db, { followKinds: ['comment'] })
  t.after(async () => {
    await db.executorAgentOperationGrant.deleteMany({ where: { agentId: s.agentId } })
    await s.cleanup()
    await db.$disconnect()
  })
  const task = await newTask(db, s)
  await move(db, s, task.id, s.columns.inProgress)
  await drainTicketJobs(db, s, new Set())
  const work = await db.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id, triggerId: s.triggerId } })
  const assigned = await db.task.findUniqueOrThrow({ where: { id: task.id } })
  const run = await db.run.findFirstOrThrow({ where: { threadId: work.threadId } })
  await finishRuns(db, work.threadId)

  const tools = await ensureExecutorLogicalTools(db, s.organizationId)
  const computer = await db.executor.create({ data: {
    organizationId: s.organizationId, pairingOwnerUserId: s.editorId, pairingTeamId: s.teamId,
    label: 'Work fixture', scopeKind: 'organization', status: 'online', lastSeenAt: new Date(),
  } })
  const agent = await db.agent.findUniqueOrThrow({ where: { id: s.agentId } })
  const tool = tools.get('mcp.call')!
  await db.agent.update({ where: { id: s.agentId }, data: {
    toolPolicy: { ...(agent.toolPolicy as Record<string, boolean>), [tool]: true },
  } })
  await db.executorAgentOperationGrant.create({ data: {
    agentId: s.agentId, authorizationRevision: 1, executorId: computer.id, operationKey: 'mcp.call',
    state: 'allowed', updatedByUserId: s.editorId,
  } })

  const head = 'a'.repeat(40), fleetId = id('flt'), workerId = id('mch'), now = Date.now()
  const repo = { id: '21', provider: 'github', host: 'github.com', name: 'demo/work', readerTokenFile: '/unused' }
  const writer = await db.devTicketWriter.create({ data: {
    id: randomUUID(), taskId: task.id, projectId: s.projectId, organizationId: s.organizationId, teamId: s.teamId,
    agentId: s.agentId, workId: work.id, requestKey: randomUUID(), source: 't3',
    generation: assigned.startGeneration, assignmentRevision: assigned.assignmentRevision,
    prNumber: 1, prHead: head, branch: 'work',
    intent: { repository: { repositoryId: repo.id, provider: repo.provider, host: repo.host,
      repository: repo.name, base: 'main' } },
  } })
  const spec = { cloud: 'existing_only', source_lan_only: true }
  const vector = { cpu_milli: 1000, memory_bytes: 1024 }
  const job = BellaJob.parse({ id: id('job'), project_id: id('prj'), principal_id: id('prn'),
    spec, snapshot_id: 'b'.repeat(64), phase: 'finished', cleanup: 'released', recipe: 'verify', cancel_requested: false,
    created_at: now - 3000, outcome: { type: 'succeeded' }, envelope: { initial: vector },
    attempts: [{ id: id('att'), generation: 1, machine_id: workerId, uncertain: false,
      reserved: vector, started_at: now - 2000, released_at: now - 1000 }],
  })
  const fleet = BellaFleet.parse({
    fleet_id: fleetId, controller_epoch: 1, server_time: now, reconciling: false, machines: [],
  })
  const [config] = BellaConnections.parse([{
    teamId: s.teamId, fleetId, certificate: '/unused', reader: '/unused', readerPrincipalId: id('prn'),
    computerId: computer.id, workers: [{ computerId: computer.id, workerId }],
    projects: [{ projectId: s.projectId, builderellaId: job.project_id }],
    agentGrants: [{ agentId: s.agentId, principalIds: [job.principal_id], projectIds: [s.projectId] }],
    trustedChecks: [{ id: 'verify', project: job.project_id, principalId: job.principal_id,
      workerIds: [workerId], specDigest: builderellaSpecDigest(spec), repository: repo }],
    revisions: [{ taskId: task.id, workId: work.id, writerId: writer.id, generation: writer.generation,
      assignmentRevision: writer.assignmentRevision, repositoryId: repo.id, head, role: 'verifier', checkId: 'verify',
      wakeAgentId: s.agentId, buildKey: 'c'.repeat(64), jobId: job.id, snapshotId: job.snapshot_id,
      principalId: job.principal_id, project: job.project_id }],
  }])
  const binding = config!.revisions![0]!
  let forgeHead = head
  const wake = (client = db) => wakeForBuild(client, config!, binding, job, fleet, {
    admission: localFixtureAdmission(client), readHead: async () => forgeHead,
  })
  const deliveries = () => db.agentTriggerDelivery.findMany({ where: {
    triggerId: s.triggerId, dedupeKey: { startsWith: 'build:' },
  } })
  const expectNoWake = async (reason: string) => {
    await wake()
    assert.equal((await deliveries()).length, 0, reason)
  }

  await db.project.update({ where: { id: s.projectId }, data: { visibility: 'protected' } })
  await expectNoWake('protected project')
  await db.project.update({ where: { id: s.projectId }, data: { visibility: 'public', archivedAt: new Date() } })
  await expectNoWake('archived project')
  await db.project.update({ where: { id: s.projectId }, data: { archivedAt: null } })
  await db.agentBinding.deleteMany({ where: { agentId: s.agentId, channelId: s.channelId } })
  await expectNoWake('no project binding')
  await db.agentBinding.create({ data: { agentId: s.agentId, channelId: s.channelId } })
  await db.task.update({ where: { id: task.id }, data: { runId: run.id } })
  await expectNoWake('run-derived ticket')
  await db.task.update({ where: { id: task.id }, data: { runId: null } })
  const trigger = await db.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  const configBefore = trigger.config as Record<string, string>
  await db.agentTrigger.update({ where: { id: s.triggerId },
    data: { config: { ...configBefore, createdByUserId: s.editorId } } })
  await expectNoWake('private trigger')
  await db.agentTrigger.update({ where: { id: s.triggerId }, data: { config: configBefore } })
  forgeHead = 'e'.repeat(40)
  await expectNoWake('new forge head')
  forgeHead = head

  await db.teamSectionRule.create({ data: { teamId: s.teamId, subject: s.editorId, section: 'dev', allowed: false } })
  assert.equal(await memberCanUseTeamSection(db, s.teamId, s.editorId, 'dev'), false)
  await Promise.all([wake(), wake()])
  const restarted = new PrismaClient()
  try { await wake(restarted) } finally { await restarted.$disconnect() }
  assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).lastWakeReason, 'build_observed')
  const receipts = await deliveries()
  assert.equal(receipts.length, 1)
  assert.equal(receipts[0]?.status, 'delivered')
  const messages = await db.message.findMany({ where: { threadId: work.threadId, role: 'system' } })
  const events = messages.flatMap(message => {
    const metadata = message.metadata as { ticketWorkKickoff?: unknown }
    return TicketWorkKickoffMetadataSchema.safeParse(metadata?.ticketWorkKickoff).data?.events ?? []
  }).filter(event => event.reason === 'build_observed')
  assert.equal(events.length, 1)
  assert.equal(events[0]?.text, 'Continue this ticket using the information you can access.')
  const publicWakeRows = await db.message.count({ where: {
    threadId: work.threadId, metadata: { path: ['ticketWorkEvent', 'reason'], equals: 'build_observed' },
  } })
  assert.equal(publicWakeRows, 0)
  const workView = await loadTaskTicketWork(db, {
    taskId: task.id, organizationId: s.organizationId, teamId: s.teamId, viewerUserId: s.editorId,
  })
  assert.equal(workView.records.find(item => item.id === work.id)?.lastWakeReason, null)
  const forbidden = [job.id, job.attempts[0]!.id, head, 'build_observed', 'linked build', 'check verdict']
  for (const message of messages) {
    for (const value of forbidden) assert.ok(!message.content.includes(value), `Public or model text included ${value}`)
  }
})
