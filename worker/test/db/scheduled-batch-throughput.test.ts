import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { createAgentTrigger } from '@nessie/team-admin'
import { PrismaClient } from '@prisma/client'
import { sweepDueScheduledTriggers } from '../../src/control/trigger-scheduler.js'
import { claimDueScheduledTriggers } from '../../src/control/trigger-scheduler-claims.js'
import { queueTriggerRun } from '../../src/control/trigger-run.js'
import { runDatabaseTest } from './support.js'
import { setupTriggerResources } from './trigger-resource-fixture.js'

const now = new Date('2020-01-02T00:00:00Z')
const hourMs = 3_600_000
const hoursFromNow = (hours: number) => new Date(now.getTime() + hours * hourMs)
const cadences = [1, 2, 3, 4, 6, 8, 12, 24] // Each divides a UTC day and fires at midnight.
const kinds = ['admitted', 'due', 'elapsed', 'interval', 'future'] as const
type Kind = typeof kinds[number]
type Case = { id: string; threadId: string; kind: Kind; at: Date; next: Date }
type Fixture = Awaited<ReturnType<typeof setupTriggerResources>>

async function createCases(s: Fixture, kind: Kind) {
  const { organizationId, projectId, teamId, userId } = s.scope
  const launchOrigin = { organizationId, projectId, teamId, userId }
  const cases: Case[] = []
  for (const hours of cadences) {
    const cron = hours === 24 ? '0 0 * * *' : `0 */${hours} * * *`
    const at = { due: now, admitted: hoursFromNow(-24), future: hoursFromNow(hours),
      interval: hoursFromNow(-24), elapsed: hoursFromNow(-hours) }[kind]
    const next = { due: hoursFromNow(hours), admitted: hoursFromNow(-24 + hours), future: at,
      interval: hoursFromNow(hours), elapsed: now }[kind]
    for (const visibility of ['private', 'team'] as const) {
      const thread = await s.prisma.thread.create({ data: { channelId: s.scope.channelId } })
      const trigger = await createAgentTrigger(s.prisma, s.scope.agentId, {
        type: kind === 'interval' ? 'interval' : 'scheduled', visibility, targetThreadId: thread.id,
        config: kind === 'interval' ? { interval_minutes: hours * 60 } : { cron, timezone: 'UTC' },
        nextRunAt: at.toISOString(), targetChannelId: s.scope.channelId,
      }, { actorContext: s.owner, launchOrigin })
      assert.ok(trigger)
      assert.equal(trigger.visibility, visibility)
      cases.push({ id: trigger.id, threadId: thread.id, kind, at, next })
    }
  }
  return cases
}

// Commit the genuine first admission, leaving its lease and cadence for a later sweep.
async function admitBeforeSettlement(s: Fixture, cases: Case[]) {
  const observedAt = hoursFromNow(-24)
  const claims = await claimDueScheduledTriggers(s.prisma, { now: observedAt, limit: cases.length })
  assert.deepEqual(new Set(claims.map(c => c.id)), new Set(cases.map(c => c.id)))
  const agent = await s.prisma.agent.findUniqueOrThrow({ where: { id: s.scope.agentId },
    select: { agentKind: true, organizationId: true, projectId: true, teamId: true } })
  for (const claim of claims) {
    assert.ok(claim.targetChannelId && claim.targetThreadId && claim.agentId)
    const scheduledFor = claim.nextRunAt.toISOString()
    await queueTriggerRun(s.prisma, {
      source: 'scheduler', admissionPolicy: 'scheduled_fail_closed', humanAuthorityAdmission: s.admission,
      dedupeKey: `scheduled:${claim.id}:${scheduledFor}`, payload: { scheduledFor, triggerId: claim.id },
      trigger: { ...claim, agent, agentId: claim.agentId, targetChannelId: claim.targetChannelId,
        targetThreadId: claim.targetThreadId,
        schedulerClaim: { id: claim.schedulerClaimId, nextRunAt: claim.nextRunAt, observedAt } },
    })
  }
}

async function snapshot(observer: PrismaClient, cases: Case[]) {
  const ids = cases.map(c => c.id)
  const threads = cases.map(c => c.threadId)
  return observer.$transaction(async tx => {
    await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`
    const triggers = await tx.agentTrigger.findMany({ where: { id: { in: ids } },
      select: { id: true, status: true, enabled: true, schedulerClaimId: true, nextRunAt: true } })
    const deliveries = await tx.agentTriggerDelivery.findMany({ where: { triggerId: { in: ids } },
      select: { id: true, triggerId: true, dedupeKey: true, status: true, result: true } })
    const runs = await tx.run.findMany({ where: { threadId: { in: threads } },
      select: { id: true, threadId: true, triggerId: true, triggerDeliveryId: true } })
    const jobs = await tx.queueJob.findMany({ where: { runId: { in: runs.map(r => r.id) }, topic: 'run.execute' },
      select: { id: true, runId: true } })
    const messages = await tx.message.findMany({ where: { threadId: { in: threads } },
      select: { id: true, threadId: true } })
    assert.equal(await tx.runThreadPendingMessage.count({ where: { threadId: { in: threads } } }), 0)
    return { triggers, deliveries, runs, jobs, messages }
  })
}

function verify(snap: Awaited<ReturnType<typeof snapshot>>, c: Case, after: boolean) {
  const trigger = snap.triggers.find(t => t.id === c.id)
  assert.ok(trigger?.enabled && trigger.status === 'active')
  assert.deepEqual(trigger.nextRunAt, after ? c.next : c.at)
  assert.equal(trigger.schedulerClaimId !== null, !after && c.kind === 'admitted')
  const delivered = c.kind === 'admitted' || (after && (c.kind === 'due' || c.kind === 'interval'))
  const skipped = after && c.kind === 'elapsed'
  const deliveries = snap.deliveries.filter(d => d.triggerId === c.id)
  assert.equal(deliveries.length, Number(delivered || skipped))
  if (delivered || skipped) {
    assert.equal(deliveries[0]?.dedupeKey, `scheduled:${c.id}:${c.at.toISOString()}`)
    assert.equal(deliveries[0]?.status, skipped ? 'skipped' : 'delivered')
    if (skipped) assert.deepEqual(deliveries[0]?.result, { reason: 'scheduled_occurrence_missed' })
  }
  const runs = snap.runs.filter(r => r.threadId === c.threadId)
  assert.equal(runs.length, Number(delivered))
  if (delivered) {
    assert.equal(runs[0]?.triggerId, c.id)
    assert.equal(runs[0]?.triggerDeliveryId, deliveries[0]?.id)
  }
  const jobs = snap.jobs.filter(j => j.runId === runs[0]?.id)
  const messages = snap.messages.filter(m => m.threadId === c.threadId)
  assert.equal(jobs.length, Number(delivered))
  assert.equal(messages.length, Number(delivered))
  return { deliveries, runs, jobs, messages }
}

runDatabaseTest('one scheduler sweep settles a mixed batch of ordinary schedules', async t => {
  const started = performance.now()
  const s = await setupTriggerResources(t)
  const observer = new PrismaClient()
  t.after(() => observer.$disconnect())
  const dueWhere = { enabled: true, status: 'active' as const,
    type: { in: ['scheduled', 'interval'] as ('scheduled' | 'interval')[] }, nextRunAt: { lte: now } }
  assert.equal(await observer.agentTrigger.count({ where: dueWhere }), 0, 'needs a dedicated database without due work')

  const cases = await createCases(s, 'admitted')
  await admitBeforeSettlement(s, cases)
  for (const kind of kinds) {
    if (kind !== 'admitted') cases.push(...await createCases(s, kind))
  }
  assert.equal(new Set(cases.map(c => c.id)).size, 80)
  const before = await snapshot(observer, cases)
  const initial = new Map(cases.map(c => [c.id, verify(before, c, false)]))
  const due = await observer.agentTrigger.count({ where: dueWhere })
  assert.equal(due, 64)

  // Sample outstanding leases through another connection. A claimed trigger may still be waiting
  // in the sweep's serial dispatch loop. Only this sweep uses the measured timestamp.
  let peakLeases = 0
  let sampling = true
  const sample = async () => {
    while (sampling) {
      const count = await observer.agentTrigger.count({ where: { agentId: s.scope.agentId, schedulerClaimedAt: now } })
      peakLeases = Math.max(peakLeases, count)
      await delay(10)
    }
  }
  const sweepStart = performance.now()
  const sweep = async () => {
    try {
      await sweepDueScheduledTriggers(s.prisma, { now, limit: cases.length, humanAuthorityAdmission: s.admission })
      return performance.now() - sweepStart
    } finally {
      sampling = false
    }
  }
  const [sweepMs] = await Promise.all([sweep(), sample()])
  const after = await snapshot(observer, cases)
  for (const c of cases) {
    const effects = verify(after, c, true)
    if (c.kind === 'admitted' || c.kind === 'future') assert.deepEqual(effects, initial.get(c.id))
  }
  const settled = after.triggers.filter(row => before.triggers.find(t => t.id === row.id)?.nextRunAt?.getTime()
    !== row.nextRunAt?.getTime()).length
  assert.equal(settled, due)
  t.diagnostic(JSON.stringify({ active: before.triggers.length, due, settled, peakLeases,
    newDeliveries: after.deliveries.length - before.deliveries.length, newRuns: after.runs.length - before.runs.length,
    newJobs: after.jobs.length - before.jobs.length,
    skipped: after.deliveries.filter(d => d.status === 'skipped').length,
    setupMs: sweepStart - started, sweepMs, settledPerSecond: settled * 1000 / sweepMs,
    totalMs: performance.now() - started }))
})
