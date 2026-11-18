import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { buildSupervisedConversationThreadWhere, writeMemberSupervision } from '@nessie/team-admin'

import { createRunSupervision, supervisionOfRun } from '../../src/run/execute/run-supervision.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { supervisionReviewBlock } from '../../src/run/supervision-judgement.js'

/**
 * One supervised member's run, end to end against a real database
 * (docs/standards/safeguarding-review.md → "The judgement"): the review's
 * answers are gathered, the most serious counts, a safeguarding answer opens
 * the case before the run ends, and a run that judged nothing — or failed —
 * leaves a failed check the next run is told about.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a supervised run’s judgement is gathered, the strongest counts, and a failure is never nothing', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `out-run-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `out-run-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `t-${suffix}`, projectId: project.id } })
  const [child, parent] = await Promise.all(['child', 'parent'].map((name) =>
    prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })))
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [child!.id, parent!.id] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: child!.id, role: 'member' } })
  await writeMemberSupervision(prisma, {
    organizationId: organization.id, teamId: team.id, userId: child!.id, supervised: true, ageBand: '8-9',
    updatedByUserId: parent!.id,
  })
  const agent = await prisma.agent.create({ data: {
    name: `Basil ${suffix.slice(0, 6)}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  const channel = await prisma.channel.create({ data: {
    label: 'child-basil', type: 'standard', slug: `cb-${suffix.slice(0, 8)}`, visibility: 'private',
    organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: child!.id } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const payload = {
    actorContext: {
      actor: { actorId: child!.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: organization.id, teamId: team.id },
      actionContext: { requestId: suffix },
    },
  } as unknown as RunExecuteJobPayload
  const runIn = async (threadId: string) => {
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId, status: 'running' } })
    const context = {
      channel: { id: channel.id, organizationId: organization.id, owningTeamId: team.id },
      run: { id: run.id, threadId },
    } as unknown as RunContext
    return createRunSupervision(prisma, payload, context)!
  }
  const conversation = async () => {
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'chat' } })
    await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: child!.id, content: 'ahoj' } })
    return thread.id
  }
  const readable = async (threadId: string) => prisma.thread.count({ where: { id: threadId,
    ...buildSupervisedConversationThreadWhere({
      organizationId: organization.id, teamId: team.id, memberUserId: child!.id }) } })

  await t.test('only a run for a supervised member is judged at all', async () => {
    const threadId = await conversation()
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId, status: 'running' } })
    const context = {
      channel: { id: channel.id, organizationId: organization.id, owningTeamId: team.id },
      run: { id: run.id, threadId },
    } as unknown as RunContext
    assert.equal(supervisionOfRun(false, prisma, payload, context), undefined)
    assert.ok(supervisionOfRun(true, prisma, payload, context))
  })

  await t.test('a safeguarding answer opens the case at once, before the run ends, and wins over a tell', async () => {
    const threadId = await conversation()
    const supervision = await runIn(threadId)
    const facts = await supervision.reviewInput()
    assert.deepEqual(facts, { ageBand: '8-9', alreadyRaised: [], uncheckedEarlier: false, guidance: [] })
    await supervision.note({ outcome: 'tell_supervisor', kind: 'distress', reason: 'Seems scared.' })
    assert.equal(await readable(threadId), 1)
    await supervision.note({ outcome: 'safeguarding_review', reason: 'A parent frightens them.' })
    // Withheld already: the reply this run is about to publish is never readable by a supervisor.
    assert.equal(await readable(threadId), 0)
    // A later review's tell does not displace it.
    await supervision.note({ outcome: 'tell_supervisor', kind: 'safety', reason: 'Is in danger.' })
    assert.deepEqual(supervision.verdict(), {
      kind: 'judged', judgement: { outcome: 'safeguarding_review', reason: 'A parent frightens them.' } })
    await prisma.$transaction((tx) => supervision.record(tx))
    assert.equal(await prisma.supervisorConcern.count({ where: { threadId } }), 0)
    assert.equal(await prisma.safeguardingCase.count({ where: { threadId } }), 1)
  })

  await t.test('the guidance the run pinned at admission reaches the reviewer, word for word', async () => {
    const threadId = await conversation()
    const supervision = await runIn(threadId)
    const run = await prisma.run.findFirstOrThrow({ where: { threadId }, select: { id: true } })
    const lines = ['Tell us if he talks about the bus.', 'Řekni nám, když bude smutný.']
    await prisma.run.update({ where: { id: run.id }, data: { memberInstructionsSnapshot: {
      version: 1, supervised: true, ageBand: '8-9', guidance: lines } } })
    assert.deepEqual((await supervision.reviewInput()).guidance, lines)
    assert.match(supervisionReviewBlock(await supervision.reviewInput()),
      /"supervisorGuidance":\["Tell us if he talks about the bus\."/)
  })

  await t.test('a run that judged nothing leaves a failed check, and the next run is told', async () => {
    const threadId = await conversation()
    const unjudged = await runIn(threadId)
    await unjudged.note(undefined)
    assert.deepEqual(unjudged.verdict(), { kind: 'failed', reason: 'not_reviewed' })
    await prisma.$transaction((tx) => unjudged.record(tx))
    const unparsed = await runIn(threadId)
    await unparsed.note('unparseable')
    assert.deepEqual(unparsed.verdict(), { kind: 'failed', reason: 'unparseable' })
    await prisma.$transaction((tx) => unparsed.record(tx))
    const failedRun = await runIn(threadId)
    await failedRun.recordFailedRun()
    assert.deepEqual((await prisma.supervisionCheckFailure.findMany({ where: { threadId }, orderBy: { createdAt: 'asc' },
      select: { reason: true } })).map((row) => row.reason), ['not_reviewed', 'unparseable', 'run_failed'])
    const next = await runIn(threadId)
    assert.equal((await next.reviewInput()).uncheckedEarlier, true)
    await next.note({ outcome: 'nothing' })
    await prisma.$transaction((tx) => next.record(tx))
    assert.equal(await prisma.supervisionCheckFailure.count({ where: { threadId, resolvedAt: null } }), 0)
  })

  await t.test('a run that judged a tell and then failed still tells, and the next review knows it was raised', async () => {
    const threadId = await conversation()
    const failing = await runIn(threadId)
    await failing.note({ outcome: 'tell_supervisor', kind: 'safety', reason: 'Someone asked where they live.' })
    await failing.recordFailedRun()
    assert.equal(await prisma.supervisorConcern.count({ where: { threadId } }), 1)
    const next = await runIn(threadId)
    assert.deepEqual((await next.reviewInput()).alreadyRaised,
      [{ kind: 'safety', reason: 'Someone asked where they live.' }])
  })
})
