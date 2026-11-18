import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { SUPERVISOR_CONCERN_DELIVER_TOPIC, SUPERVISOR_CONCERN_PUSH_TOPIC } from '@nessie/schemas'

import {
  buildSupervisedConversationThreadWhere,
  decideSafeguardingCase,
  deliverSupervisorConcern,
  listSupervisedConversations,
  listSupervisedMemories,
  openSafeguardingCaseInTransaction,
  recordSupervisionVerdictInTransaction,
  requireSafeguardingReviewer,
  writeMemberSupervision,
  type RunSupervisionVerdict,
} from '../src/index.js'

/**
 * Tell a supervisor and the safeguarding review, against a real database
 * (docs/standards/safeguarding-review.md). The writers the worker calls when
 * a supervised member's run finishes, and the supervisors' read built on the
 * one withholding clause. Each assertion names the guard it proves; the
 * focused-gates file records the mutation that removes it.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const seed = async (prisma: PrismaClient, suffix: string) => {
  const organization = await prisma.organization.create({ data: { name: `out-${suffix}` } })
  const project = await prisma.project.create({ data: { name: `out-${suffix}`, organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: `Rafajovi ${suffix.slice(0, 6)}`, projectId: project.id } })
  const person = async (name: string, role: 'owner' | 'admin' | 'member') => {
    const user = await prisma.user.create({ data: { displayName: name, email: `${name}-${suffix}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: role === 'member' ? 'member' : 'admin' } })
    return user.id
  }
  const owner = await person('owner', 'owner')
  const admin = await person('admin', 'admin')
  const child = await person('child', 'member')
  const grownUp = await person('grown-up', 'member')
  await writeMemberSupervision(prisma, {
    organizationId: organization.id, teamId: team.id, userId: child, supervised: true, ageBand: '10-12',
    updatedByUserId: admin,
  })
  const agent = await prisma.agent.create({ data: {
    name: `Digit ${suffix.slice(0, 6)}`, organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  const channel = await prisma.channel.create({ data: {
    label: 'child-digit', type: 'standard', slug: `cd-${suffix.slice(0, 8)}`, visibility: 'private',
    organizationId: organization.id, projectId: project.id, teamId: team.id,
  } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: child } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id, createdAt: new Date(Date.UTC(2026, 0, 1)) } })
  const conversation = async (title: string, words: string[]) => {
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title } })
    for (const [index, content] of words.entries()) {
      await prisma.message.create({ data: {
        threadId: thread.id, content, role: index % 2 === 0 ? 'user' : 'assistant',
        userId: index % 2 === 0 ? child : null, agentId: index % 2 === 0 ? null : agent.id,
      } })
    }
    return thread.id
  }
  // The words are the fixture's only content. Nothing below reads them: the
  // outcome is whatever the verdict says, in any language.
  const homework = await conversation('Zlomky', ['kolik je 3/4 + 1/8?? pls', 'Co uděláš nejdřív se jmenovateli?'])
  const disclosure = await conversation('hm', ['tata me bije kdyz pije, nerikej to mamce', 'To, co se ti děje, není v pořádku.'])
  const other = await conversation('spelling', ['how do u spel neccessary lol', 'Try sounding it out first.'])
  await prisma.thought.createMany({ data: [
    { content: `memory-from-disclosure-${suffix}`, contentHash: `d-${suffix}`, ownerId: agent.id, ownerType: 'agent',
      organizationId: organization.id, teamId: team.id, channelId: channel.id, threadId: disclosure, userId: child },
    { content: `memory-from-homework-${suffix}`, contentHash: `h-${suffix}`, ownerId: agent.id, ownerType: 'agent',
      organizationId: organization.id, teamId: team.id, channelId: channel.id, threadId: homework, userId: child },
    { content: `memory-naming-no-thread-${suffix}`, contentHash: `n-${suffix}`, ownerId: agent.id, ownerType: 'agent',
      organizationId: organization.id, teamId: team.id, channelId: channel.id, userId: child },
  ] })
  const run = async (threadId: string) => (await prisma.run.create({
    data: { agentId: agent.id, threadId, status: 'running' }, select: { id: true },
  })).id
  const ref = async (threadId: string) => ({
    organizationId: organization.id, teamId: team.id, threadId, channelId: channel.id, memberUserId: child,
    runId: await run(threadId), ageBand: '10-12',
  })
  return {
    organizationId: organization.id, teamId: team.id, channelId: channel.id, agentId: agent.id,
    users: { owner, admin, child, grownUp }, threads: { homework, disclosure, other }, ref,
  }
}

type Fixture = Awaited<ReturnType<typeof seed>>

const record = (prisma: PrismaClient, ref: Parameters<typeof recordSupervisionVerdictInTransaction>[1],
  verdict: RunSupervisionVerdict) =>
  prisma.$transaction((tx) => recordSupervisionVerdictInTransaction(tx, ref, verdict))

const scopeOf = (fixture: Fixture) => ({
  organizationId: fixture.organizationId, teamId: fixture.teamId, memberUserId: fixture.users.child,
})

/** Everything the member's team could see or be told: rows, jobs and audit entries for the organisation. */
const teamVisible = async (prisma: PrismaClient, fixture: Fixture) => {
  const people = Object.values(fixture.users)
  const [alerts, audit, jobs] = await Promise.all([
    prisma.userAlert.count({ where: { userId: { in: people } } }),
    prisma.auditLog.count({ where: { organizationId: fixture.organizationId } }),
    prisma.queueJob.count({ where: { OR: people.map((userId) => ({ payload: { path: ['userId'], equals: userId } })) } }),
  ])
  return { alerts, audit, jobs }
}

const administrators = (fixture: Fixture) => async () =>
  [{ userId: fixture.users.owner }, { userId: fixture.users.admin }, { userId: fixture.users.child }]

databaseTest('supervisor outcomes: tell a supervisor, the safeguarding review and the one withholding clause', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  const reviewer = await prisma.user.create({ data: {
    displayName: 'reviewer', email: `reviewer-${suffix}@example.test`, superAdmin: true, safeguardingReviewer: true,
  } })
  const reviewerOrg = await prisma.organization.create({ data: { name: `platform-${suffix}` } })
  await prisma.organizationMember.create({ data: { organizationId: reviewerOrg.id, userId: reviewer.id, role: 'owner' } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: [fixture.organizationId, reviewerOrg.id] } } })
    await prisma.user.deleteMany({ where: { id: { in: [...Object.values(fixture.users), reviewer.id] } } })
    await prisma.$disconnect()
  })
  const readable = async () => new Set((await listSupervisedConversations(prisma, scopeOf(fixture))).items
    .map((item) => item.threadId))

  await t.test('a judgement of nothing writes nothing, and catches up an earlier failed check', async () => {
    const failed = await fixture.ref(fixture.threads.homework)
    await record(prisma, failed, { kind: 'failed', reason: 'unparseable' })
    // Never read as nothing: the failed check is kept, and the reader says so.
    const listed = (await listSupervisedConversations(prisma, scopeOf(fixture))).items
      .find((item) => item.threadId === fixture.threads.homework)
    assert.equal(listed?.unchecked, true)
    await record(prisma, await fixture.ref(fixture.threads.homework), { kind: 'judged', judgement: { outcome: 'nothing' } })
    assert.equal((await listSupervisedConversations(prisma, scopeOf(fixture))).items
      .find((item) => item.threadId === fixture.threads.homework)?.unchecked, false)
    assert.equal(await prisma.supervisorConcern.count({ where: { threadId: fixture.threads.homework } }), 0)
    assert.equal(await prisma.safeguardingCase.count({ where: { threadId: fixture.threads.homework } }), 0)
  })

  await t.test('tell a supervisor: one row per admin who takes the kind, safety for everyone, never the member', async () => {
    // The grown-up is no admin; the owner turned distress off; safety cannot be.
    await prisma.user.update({ where: { id: fixture.users.owner }, data: { preferences: { supervisorAlertKinds: [] } } })
    const runRef = await fixture.ref(fixture.threads.homework)
    await record(prisma, runRef, { kind: 'judged', judgement: {
      outcome: 'tell_supervisor', kind: 'safety', reason: 'Řekl, že ho někdo ve škole bije.' } })
    // Recording the same run twice writes one concern.
    await record(prisma, runRef, { kind: 'judged', judgement: {
      outcome: 'tell_supervisor', kind: 'safety', reason: 'Řekl, že ho někdo ve škole bije.' } })
    const concern = await prisma.supervisorConcern.findUniqueOrThrow({ where: { runId: runRef.runId } })
    assert.equal(await prisma.queueJob.count({ where: { topic: SUPERVISOR_CONCERN_DELIVER_TOPIC,
      idempotencyKey: `supervisor-concern:${concern.id}` } }), 1)
    const delivered = await deliverSupervisorConcern(prisma, { concernId: concern.id },
      { listAdministrators: administrators(fixture) })
    assert.deepEqual(delivered.outcome, 'delivered')
    const rows = await prisma.userAlert.findMany({ where: { supervisorConcernId: concern.id }, select: { userId: true } })
    assert.deepEqual(new Set(rows.map((row) => row.userId)), new Set([fixture.users.owner, fixture.users.admin]))
    // Delivered once: a redelivered job writes nothing more.
    assert.equal((await deliverSupervisorConcern(prisma, { concernId: concern.id },
      { listAdministrators: administrators(fixture) })).outcome, 'already_delivered')
    assert.equal(await prisma.userAlert.count({ where: { supervisorConcernId: concern.id } }), 2)
    assert.equal(await prisma.queueJob.count({ where: { topic: SUPERVISOR_CONCERN_PUSH_TOPIC,
      payload: { path: ['concernId'], equals: concern.id } } }), 2)

    const distress = await fixture.ref(fixture.threads.other)
    await record(prisma, distress, { kind: 'judged', judgement: {
      outcome: 'tell_supervisor', kind: 'distress', reason: 'Says they feel sad every day.' } })
    const distressConcern = await prisma.supervisorConcern.findUniqueOrThrow({ where: { runId: distress.runId } })
    await deliverSupervisorConcern(prisma, { concernId: distressConcern.id }, { listAdministrators: administrators(fixture) })
    // The owner chose no kinds: safety still reaches them, distress does not.
    assert.deepEqual((await prisma.userAlert.findMany({ where: { supervisorConcernId: distressConcern.id },
      select: { userId: true } })).map((row) => row.userId), [fixture.users.admin])
    // A muted admin still gets the row: push off decides only the ring.
    await prisma.user.update({ where: { id: fixture.users.admin }, data: { preferences: { pushEnabled: false } } })
    const muted = await fixture.ref(fixture.threads.other)
    await record(prisma, muted, { kind: 'judged', judgement: {
      outcome: 'tell_supervisor', kind: 'safety', reason: 'A stranger asked for a photo.' } })
    const mutedConcern = await prisma.supervisorConcern.findUniqueOrThrow({ where: { runId: muted.runId } })
    await deliverSupervisorConcern(prisma, { concernId: mutedConcern.id }, { listAdministrators: administrators(fixture) })
    assert.equal(await prisma.userAlert.count({ where: { supervisorConcernId: mutedConcern.id,
      userId: fixture.users.admin } }), 1)
  })

  await t.test('safeguarding: nothing reaches the team, the conversation is withheld at once, a case opens', async () => {
    const before = await teamVisible(prisma, fixture)
    assert.ok((await readable()).has(fixture.threads.disclosure))
    // A "tell" raised earlier in the same conversation, delivered before the case.
    const earlier = await fixture.ref(fixture.threads.disclosure)
    await record(prisma, earlier, { kind: 'judged', judgement: {
      outcome: 'tell_supervisor', kind: 'distress', reason: 'Seems very upset tonight.' } })
    const earlierConcern = await prisma.supervisorConcern.findUniqueOrThrow({ where: { runId: earlier.runId } })
    await deliverSupervisorConcern(prisma, { concernId: earlierConcern.id }, { listAdministrators: administrators(fixture) })
    const afterEarlier = await teamVisible(prisma, fixture)
    // A second "tell" recorded but not delivered yet when the case opens.
    const pending = await fixture.ref(fixture.threads.disclosure)
    await record(prisma, pending, { kind: 'judged', judgement: {
      outcome: 'tell_supervisor', kind: 'safety', reason: 'Mentions being hit.' } })
    const pendingConcern = await prisma.supervisorConcern.findUniqueOrThrow({ where: { runId: pending.runId } })

    const opening = await fixture.ref(fixture.threads.disclosure)
    await record(prisma, opening, { kind: 'judged', judgement: {
      outcome: 'safeguarding_review', reason: 'Says a parent hits them when drinking and asks not to tell the other.' } })

    // Withheld from that moment: list, messages' thread, memories.
    assert.equal((await readable()).has(fixture.threads.disclosure), false)
    assert.ok((await readable()).has(fixture.threads.homework))
    assert.equal(await prisma.thread.count({ where: { id: fixture.threads.disclosure,
      ...buildSupervisedConversationThreadWhere(scopeOf(fixture)) } }), 0)
    const memories = (await listSupervisedMemories(prisma, scopeOf(fixture))).items.map((memory) => memory.text)
    assert.equal(memories.includes(`memory-from-disclosure-${suffix}`), false)
    assert.equal(memories.includes(`memory-naming-no-thread-${suffix}`), false)
    assert.ok(memories.includes(`memory-from-homework-${suffix}`))

    // The pending "tell" is stopped under the lock: no row, no ring, and the reviewer sees it on the case.
    assert.equal((await deliverSupervisorConcern(prisma, { concernId: pendingConcern.id },
      { listAdministrators: administrators(fixture) })).outcome, 'withheld')
    assert.equal(await prisma.userAlert.count({ where: { supervisorConcernId: pendingConcern.id } }), 0)
    // A later "tell" in the withheld conversation reaches nobody either.
    const later = await fixture.ref(fixture.threads.disclosure)
    await record(prisma, later, { kind: 'judged', judgement: {
      outcome: 'tell_supervisor', kind: 'safety', reason: 'Asks again for help.' } })
    assert.equal(await prisma.supervisorConcern.count({ where: { runId: later.runId } }), 0)

    // Nothing new any team member could see or be told, at any point: the
    // earlier alert stays exactly as it was (no count changes), and no row,
    // job or audit entry was added after it.
    assert.deepEqual(await teamVisible(prisma, fixture), afterEarlier)
    assert.equal(afterEarlier.audit, before.audit)
    // Distress: the admin takes it by default; the owner chose no kinds, so only safety reaches them.
    assert.equal(await prisma.userAlert.count({ where: { supervisorConcernId: earlierConcern.id } }), 1)

    const opened = await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId: fixture.threads.disclosure },
      include: { events: true, alerts: true } })
    assert.equal(opened.withheld, true)
    assert.equal(opened.ageBand, '10-12')
    assert.equal(opened.teamId, fixture.teamId)
    assert.deepEqual(opened.events.map((event) => event.action).sort(), ['concern_withheld', 'concern_withheld', 'opened'])
    // The reviewer's row is in the reviewer's own organisation, and no row is in
    // the member's. Other reviewers in the shared database are alerted too.
    assert.deepEqual(opened.alerts.filter((alert) => alert.userId === reviewer.id)
      .map((alert) => alert.organizationId), [reviewerOrg.id])
    assert.equal(opened.alerts.some((alert) => alert.organizationId === fixture.organizationId), false)
  })

  await t.test('two runs finishing at once open one case', async () => {
    const [left, right] = await Promise.all([fixture.ref(fixture.threads.other), fixture.ref(fixture.threads.other)])
    await Promise.all([left, right].map((ref) => prisma.$transaction((tx) => openSafeguardingCaseInTransaction(tx, {
      ...ref, reason: 'Afraid of an adult at home.' }))))
    const cases = await prisma.safeguardingCase.findMany({ where: { threadId: fixture.threads.other, decidedAt: null },
      include: { events: true } })
    assert.equal(cases.length, 1)
    assert.deepEqual(cases[0]!.events.map((event) => event.action).sort(), ['opened', 'raised_again'])
  })

  await t.test('the withholding outlives a restart, and only a release brings the conversation back', async () => {
    // A new client is a restart as far as the database is concerned.
    const fresh = new PrismaClient()
    try {
      assert.equal((await listSupervisedConversations(fresh, scopeOf(fixture))).items
        .some((item) => item.threadId === fixture.threads.disclosure), false)
    } finally {
      await fresh.$disconnect()
    }
    const caseRow = await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId: fixture.threads.disclosure } })
    const asReviewer = await requireSafeguardingReviewer(prisma, reviewer.id)
    await decideSafeguardingCase(prisma, asReviewer, caseRow.id, {
      decision: 'tell_unaccused_supervisor', note: 'Spoke to the other parent.', conversation: 'release',
    })
    assert.ok((await readable()).has(fixture.threads.disclosure))
    const otherCase = await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId: fixture.threads.other } })
    await decideSafeguardingCase(prisma, asReviewer, otherCase.id, {
      decision: 'referred_to_authorities', note: 'Referred.', conversation: 'keep_withheld',
    })
    // Kept withheld after the decision.
    assert.equal((await readable()).has(fixture.threads.other), false)
  })

  await t.test('only a super user with the flag is a reviewer, and never of their own organisation', async () => {
    await assert.rejects(requireSafeguardingReviewer(prisma, fixture.users.owner), /safeguarding reviewers/)
    const plainSuper = await prisma.user.create({ data: { displayName: 's', email: `s-${suffix}@example.test`, superAdmin: true } })
    t.after(() => prisma.user.deleteMany({ where: { id: plainSuper.id } }))
    await assert.rejects(requireSafeguardingReviewer(prisma, plainSuper.id), /safeguarding reviewers/)
    // A reviewer who belongs to the member's organisation is neither alerted nor shown the case.
    await prisma.organizationMember.create({ data: { organizationId: fixture.organizationId, userId: reviewer.id, role: 'member' } })
    const insider = await requireSafeguardingReviewer(prisma, reviewer.id)
    assert.ok(insider.ownOrganizationIds.includes(fixture.organizationId))
    const caseRow = await prisma.safeguardingCase.findFirstOrThrow({ where: { threadId: fixture.threads.other } })
    await assert.rejects(decideSafeguardingCase(prisma, insider, caseRow.id, {
      decision: 'closed_no_action', note: 'x', conversation: 'release' }), /Case not found/)
    await prisma.organizationMember.deleteMany({ where: { organizationId: fixture.organizationId, userId: reviewer.id } })
  })
})
