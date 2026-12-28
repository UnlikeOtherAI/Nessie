import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { DevT3Client, readBackDevT3Organize, saveT3GroupState } from '@nessie/mcp-manage'
import { carriedT3Group, projectGroupName, projectGroupPending, projectT3Group,
  rememberMovedGroup } from '../../src/run/dev-project-group.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { bindFixtureDevHost } from './dev-verified-host.js'
import { newTask, type seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

type Seed = Awaited<ReturnType<typeof seedTicketWork>>
type Secrets = ReturnType<typeof ticketWorkToolContext>['mcpSecrets']

/** A ticket with a live writer on a bound T3 thread. */
async function linkedWriter(prisma: PrismaClient, seed: Seed, environmentId: string, secrets: Secrets) {
  const { organizationId, teamId, projectId, agentId } = seed
  const host = await prisma.executor.create({ data: { organizationId, pairingOwnerUserId: seed.editorId,
    pairingTeamId: teamId, label: 'Organize host', scopeKind: 'private', status: 'online', lastSeenAt: new Date() } })
  await bindFixtureDevHost(prisma, environmentId, host.id)
  const currentTask = await newTask(prisma, seed)
  const baseline = await prisma.task.findUniqueOrThrow({ where: { id: currentTask.id } })
  const thread = await prisma.thread.create({ data: { channelId: seed.channelId, agentId } })
  const work = await prisma.agentTicketWork.create({ data: { organizationId, taskId: currentTask.id, projectId,
    agentId, threadId: thread.id, triggerId: seed.triggerId, status: 'active' } })
  const run = await prisma.run.create({ data: { threadId: thread.id, agentId, triggerId: seed.triggerId,
    ticketWorkId: work.id, status: 'running' } })
  const context = ticketWorkToolContext(prisma, seed, work)
  context.run.id = run.id
  context.mcpSecrets = secrets
  const threadId = randomUUID()
  const link = await prisma.devThreadLink.create({ data: { organizationId, teamId, projectId, agentId,
    environmentId, taskId: currentTask.id, threadId, remoteProjectId: 'demo', runId: run.id, role: 'implementer',
    title: 'Checkout', requestKey: randomUUID(), requestDigest: 'fixture', credentialDigest: 'organize' } })
  await prisma.devTicketWriter.create({ data: { id: link.id, taskId: currentTask.id, workId: work.id, agentId,
    projectId, teamId, organizationId, assignmentRevision: baseline.assignmentRevision,
    generation: baseline.startGeneration, source: 't3',
    machineId: host.id, requestKey: link.requestKey, sessionId: threadId, intent: {} } })
  return { currentTask, baseline, context, threadId, link, remove: async () => {
    await prisma.devThreadLink.delete({ where: { id: link.id } })
    await prisma.devTicketWriter.deleteMany({ where: { id: link.id } })
    await prisma.task.update({ where: { id: currentTask.id }, data: { status: baseline.status } })
    await prisma.devEnvironment.update({ where: { id: environmentId }, data: { machineId: null } })
  } }
}

export async function checkT3Organize(prisma: PrismaClient, seed: Seed, environmentId: string, secrets: Secrets) {
  const { currentTask, baseline, context, threadId, link, remove } =
    await linkedWriter(prisma, seed, environmentId, secrets)
  try {
    let writes = 0
    const client = new DevT3Client(async (tool, args) => {
      assert.equal(args.threadId, threadId)
      if (tool === 't3_thread_organize') {
        writes++
        return { isError: false, content: [], structuredContent: { sequence: writes } }
      }
      assert.equal(tool, 't3_thread_read')
      return { isError: false, content: [], structuredContent: { thread: { threadId, projectId: 'demo',
        title: 'Checkout', status: 'idle', archived: false, settled: writes > 0, pendingRequestCount: 0,
        providerInstanceId: 'codex', model: 'fixture', updatedAt: new Date().toISOString() },
      items: [], nextPosition: null, hasMore: false } }
    }, async () => {})
    const connect = async () => ({ client, credentialDigest: 'organize' })
    const change = { sessionId: link.id, action: 'settle' }
    const foreign = { ...context, actorContext: { ...context.actorContext,
      tenant: { ...context.actorContext.tenant, teamId: randomUUID() as typeof context.actorContext.tenant.teamId } } }
    await assert.rejects(runDevThread('dev_thread_organize', change, foreign, connect), /No access/)
    await assert.rejects(runDevThread('dev_thread_organize', { ...change, sessionId: randomUUID() }, context, connect),
      /No access/)
    for (const status of ['in_progress', 'review'] as const) {
      await prisma.task.update({ where: { id: currentTask.id }, data: { status } })
      await assert.rejects(runDevThread('dev_thread_organize', { ...change, retire: true }, context, connect),
        /main session.*still in progress or in review/)
    }
    await assert.rejects(runDevThread('dev_thread_organize', {
      sessionId: link.id, action: 'snooze', snoozedUntil: '2024-12-18T10:00:00+01:00',
    }, context, connect), /snoozedUntil must be in the future/)
    assert.equal(writes, 0)
    await prisma.devTicketWriter.update({ where: { id: link.id },
      data: { assignmentRevision: baseline.assignmentRevision + 1 } })
    await assert.rejects(runDevThread('dev_thread_organize', change, context, connect), /retire to true/)
    await runDevThread('dev_thread_organize', { ...change, retire: true }, context, connect)
    assert.equal(writes, 1)
    await prisma.devTicketWriter.update({
      where: { id: link.id }, data: { assignmentRevision: baseline.assignmentRevision },
    })
    await prisma.task.update({ where: { id: currentTask.id }, data: { status: 'done' } })
    await runDevThread('dev_thread_organize', change, context, connect)
    assert.equal(writes, 2)
  } finally { await remove() }
}

/** The project default for a session that was already bound: it groups once and respects every other decision. */
export async function checkProjectGroup(prisma: PrismaClient, seed: Seed, environmentId: string, secrets: Secrets) {
  const { context, threadId, link, remove } = await linkedWriter(prisma, seed, environmentId, secrets)
  type Group = { id: string; name: string }
  const remote = { on: true, access: true, group: undefined as Group | undefined, writes: 0, lost: false,
    groupAsleep: false, snoozed: false, stuck: false, refuse: '', settled: false, archived: false }
  const client = new DevT3Client(async (tool, args) => {
    const ok = (structuredContent: Record<string, unknown>) => ({ isError: false, content: [], structuredContent })
    if (tool === 't3_environment_read') return ok({ environmentId: 'env', label: 'Fixture', serverVersion: '0.1.40' })
    assert.equal(args.threadId, threadId)
    if (tool === 't3_thread_group') {
      if (remote.refuse) return { isError: true, content: [], structuredContent: {
        code: remote.refuse, message: 'Refused' } }
      remote.writes++
      remote.group = args.action === 'group' ? args.group as Group : undefined
      remote.snoozed ||= remote.groupAsleep
      if (remote.lost) throw new Error('The reply was lost')
      return ok({ sequence: remote.writes })
    }
    if (tool === 't3_thread_organize') {
      assert.equal(args.action, 'unsnooze')
      if (remote.stuck) throw new Error('Not now')
      remote.snoozed = false
      return ok({ sequence: remote.writes })
    }
    assert.equal(tool, 't3_thread_read')
    if (remote.lost && remote.writes) throw new Error('Disconnected')
    return ok({ thread: { threadId, projectId: 'demo', title: 'Checkout', status: 'running', activeRunId: 'run',
      archived: remote.archived, settled: remote.settled, snoozed: remote.snoozed, pendingRequestCount: 1, providerInstanceId: 'codex',
      model: 'fixture', updatedAt: new Date().toISOString(),
      ...(remote.on && remote.group ? { group: remote.group } : {}) },
    items: [], nextPosition: null, hasMore: false })
  }, async () => {}, async () => [...(remote.access ? [{ name: 't3_thread_organize' }] : []),
    ...(remote.access && remote.on ? [{ name: 't3_thread_group' }] : [])])
  const connect = async () => ({ client, credentialDigest: 'organize' })
  const change = (input: Record<string, unknown>) =>
    runDevThread('dev_thread_group', { sessionId: link.id, ...input }, context, connect) as Promise<
      { outcome?: string; group: Group | null }>
  const join = () => change({ action: 'project' })
  const row = () => prisma.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
  const decide = (groupState: Prisma.InputJsonObject | null) => prisma.devThreadLink.update({ where: { id: link.id },
    data: { groupState: groupState ?? Prisma.DbNull, organizeState: Prisma.DbNull } })
  try {
    // Groups are off: nothing is written, and the missing group is not read as somebody's choice.
    remote.on = false
    assert.equal(projectGroupPending(await row()), true)
    assert.equal((await join()).outcome, 'groups_disabled')
    assert.equal(remote.writes, 0)
    assert.equal(projectGroupPending(await row()), false)
    assert.equal(projectGroupPending(await row(), Date.now() + 86_500_000), true)

    // A lost reply decides nothing. Trying again lands in the same group. The busy session waits on a person
    // throughout. T3 Code snoozes what joins a group that is snoozed as a whole, and the next try still finds that out.
    remote.on = remote.lost = remote.groupAsleep = true
    await assert.rejects(join())
    const sent = remote.group!
    assert.equal(remote.snoozed, true)
    assert.equal(projectGroupPending(await row()), true)
    remote.lost = false
    const joined = await join()
    assert.deepEqual([joined.outcome, joined.group], ['grouped', sent])
    assert.equal(remote.writes, 1)
    assert.equal(remote.snoozed, false)
    remote.groupAsleep = false
    const { updatedAt } = await row()
    assert.equal((await join()).outcome, 'grouped')
    assert.equal(remote.writes, 1)
    assert.deepEqual((await row()).updatedAt, updatedAt)
    assert.equal(projectGroupPending(await row()), false)

    // The same team and project resolve to it everywhere. Another project does not, even with the same name.
    const { id, name } = await prisma.project.findUniqueOrThrow({ where: { id: seed.projectId } })
    assert.deepEqual(await projectT3Group(prisma, link), sent)
    const twin = await prisma.project.create({ data: { organizationId: seed.organizationId, name } })
    assert.notEqual((await projectT3Group(prisma, { ...link, projectId: twin.id }, [sent])).id, sent.id)
    assert.notEqual((await projectT3Group(prisma, { ...link, teamId: randomUUID() }, [sent])).id, sent.id)
    await prisma.project.delete({ where: { id: twin.id } })
    assert.equal(id, link.projectId)
    assert.deepEqual(['Web\u0007shop ', '\u0000', 'é'.repeat(90)].map(projectGroupName),
      ['Web shop', 'Project', 'é'.repeat(80)])

    // Asking for a group with the project's name by hand is the same group.
    await decide(null)
    remote.group = undefined
    assert.deepEqual((await change({ action: 'create_group', name })).group, sent)

    // Somebody took it out in T3 Code. While groups are off that cannot be told, and afterwards it stays out.
    remote.group = undefined
    remote.on = false
    assert.equal((await join()).outcome, 'groups_disabled')
    remote.on = true
    let writes = remote.writes
    assert.equal((await join()).outcome, 'opted_out')
    assert.equal((await join()).outcome, 'opted_out')
    assert.equal(remote.writes, writes)
    assert.equal(projectGroupPending(await row()), false)

    // Another group is somebody's own choice, and clearing it through Nessie is one too.
    remote.group = { id: 'release', name: 'Release' }
    assert.deepEqual(await join().then(r => [r.outcome, r.group]), ['kept', remote.group])
    assert.equal(remote.writes, writes)
    await change({ action: 'ungroup' })
    writes = remote.writes
    assert.equal((await join()).outcome, 'opted_out')
    assert.equal(remote.writes, writes)

    // A session that moved here takes its old group along, also when that is not the project's. If groups are off here,
    // it keeps that group in mind and tries again later. Too little access is not a setting to turn on.
    const group = { id: 'release', name: 'Release' }
    await decide({ choice: 'wanted', group })
    assert.equal(projectGroupPending(await row()), true)
    remote.on = false
    assert.equal((await join()).outcome, 'groups_disabled')
    assert.equal(projectGroupPending(await row()), false)
    assert.equal(projectGroupPending(await row(), Date.now() + 86_500_000), true)
    remote.on = true
    remote.access = false
    assert.equal((await join()).outcome, 'access_too_low')
    // Waking it up can fail too. It is not done until the session is in the group and awake.
    remote.access = remote.groupAsleep = remote.stuck = true
    await assert.rejects(join())
    assert.deepEqual([remote.group, projectGroupPending(await row())], [group, true])
    remote.stuck = false
    assert.deepEqual(await join().then(r => [r.outcome, r.group]), ['grouped', group])
    assert.equal(remote.snoozed, false)
    const here = await row()
    assert.equal(projectGroupPending(here), false)

    // Asleep for good: a person snoozed it. Joining the group is no reason to wake it.
    await decide({ choice: 'wanted', group })
    Object.assign(remote, { group: undefined, snoozed: true })
    assert.equal((await join()).outcome, 'grouped')
    assert.deepEqual([remote.snoozed, projectGroupPending(await row())], [true, false])
    Object.assign(remote, { group: undefined, snoozed: false })

    // Taken out again before Nessie could wake it, it stays out.
    await decide({ choice: 'wanted', group })
    remote.stuck = true
    await assert.rejects(join())
    assert.deepEqual((await row()).groupState, { choice: 'grouped', group, wake: true })
    Object.assign(remote, { group: undefined, snoozed: false, stuck: false })
    assert.equal((await join()).outcome, 'opted_out')
    assert.deepEqual((await row()).groupState, { choice: 'none' })

    // A refusal decides nothing, for this session or for the group of the project.
    await decide(null)
    Object.assign(remote, { groupAsleep: false, refuse: 'thread_not_writable' })
    await assert.rejects(join())
    assert.equal((await row()).groupState, null)
    // T3 Code lists the tool, and only the call shows that Nessie may not use it. That waits a day like any other.
    remote.refuse = 'capability_denied'
    assert.equal((await join()).outcome, 'access_too_low')
    assert.deepEqual([projectGroupPending(await row()), projectGroupPending(await row(), Date.now() + 86_500_000)],
      [false, true])
    await decide({ choice: 'wanted', group })
    assert.equal((await join()).outcome, 'access_too_low')
    assert.equal(projectGroupPending(await row()), false)
    remote.refuse = ''

    // Groups go off before the wake got through. That waits a day too, and a person who snoozes it meanwhile means it.
    remote.on = false
    await decide({ choice: 'grouped', group, wake: true })
    assert.equal((await join()).outcome, 'groups_disabled')
    assert.deepEqual([projectGroupPending(await row()), projectGroupPending(await row(), Date.now() + 86_500_000)],
      [false, true])
    for (const [before, after] of [[{ choice: 'grouped', group, wake: true }, { choice: 'grouped', group }],
      [{ choice: 'wanted', group, asked: true }, { choice: 'wanted', group }]]) {
      await decide(before!)
      await readBackDevT3Organize(prisma, client, { action: 'unsnooze' }, await row(), null)
      assert.deepEqual((await row()).groupState, after)
    }
    remote.on = true
    remote.group = group
    await decide(here.groupState as Prisma.InputJsonObject)

    // Another change of the session that read it earlier keeps what was decided since.
    const { groupState } = await prisma.devThreadLink.update({ where: { id: link.id },
      data: { groupState: { choice: 'grouped', group, project: true } } })
    await readBackDevT3Organize(prisma, client, { action: 'pin' }, { ...here, groupState: null }, null)
    assert.deepEqual((await row()).groupState, groupState)
    await decide(here.groupState as Prisma.InputJsonObject)

    // Taken out in T3 Code just before a move, it stays out on the next Computer.
    remote.group = undefined
    const { thread } = await client.read(threadId, { limit: 1 })
    const before = await row()
    await rememberMovedGroup(prisma, client, before, thread)
    const out = await row()
    assert.deepEqual([out.groupState, out.updatedAt], [{ choice: 'none' }, before.updatedAt])
    assert.deepEqual(await carriedT3Group(prisma, link.id), { choice: 'none' })
    // A read that started before that decision does not undo it.
    // Nor does one from another Computer, where the thread can have the same id.
    const late = { choice: 'grouped' as const, group: { id: 'late', name: 'Late' } }
    await saveT3GroupState(prisma, here, late)
    await saveT3GroupState(prisma, { ...out, environmentId: randomUUID() }, late)
    assert.deepEqual([(await row()).groupState, (await row()).updatedAt], [{ choice: 'none' }, out.updatedAt])

    // What this Computer could not do says nothing about the next one.
    await decide({ choice: 'unavailable', checkedAt: new Date().toISOString() })
    assert.equal(await carriedT3Group(prisma, link.id), Prisma.DbNull)
    const kept = { choice: 'wanted', group, project: true }
    await decide({ ...kept, asked: true, checkedAt: new Date().toISOString() })
    assert.deepEqual(await carriedT3Group(prisma, link.id), kept)
    await decide({ ...kept, choice: 'grouped', wake: true })
    assert.deepEqual(await carriedT3Group(prisma, link.id), kept)

    // A session that is done stays where it is.
    writes = remote.writes
    for (const done of ['settled', 'archived'] as const) {
      remote[done] = true
      await assert.rejects(join(), /open session/)
      remote[done] = false
    }
    await prisma.devTicketWriter.update({ where: { id: link.id }, data: { releasedAt: new Date() } })
    await assert.rejects(join(), /open session/)
    assert.equal(remote.writes, writes)
  } finally { await remove() }
}

type Grouped = { group?: { id: string; name: string } }
const outcome = (result: unknown) => (result as { projectGroup?: string }).projectGroup

/** A started session joins its project's group. Renamed in T3 Code, it takes the new name along, not a second group. */
export async function checkGroupedStart(prisma: PrismaClient, projectId: string, started: unknown, thread: Grouped) {
  const { name } = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
  const group = thread.group!
  assert.equal(outcome(started), 'grouped')
  assert.equal(group.name, name)
  assert.equal(JSON.stringify(group).includes(projectId), false)
  thread.group = { ...group, name: 'Renamed' }
  return (moved: unknown, successor: Grouped) => {
    assert.equal(outcome(moved), 'grouped')
    assert.deepEqual(successor.group, { id: group.id, name: 'Renamed' })
  }
}
