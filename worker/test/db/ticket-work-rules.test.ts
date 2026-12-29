import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import {
  captureThought, CORRECTION_RULE_MAX_CHARS, DEFAULT_SESSION_CORRECTIONS_LIMIT, recordCorrection,
  recordCorrectionVerification,
} from '@nessie/memory'
import { TICKET_RULE_HINT } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, type TaskEventOrigin } from '@nessie/schemas'
import { PrismaClient } from '@prisma/client'
import { createTaskComment, updateTaskComment } from '@nessie/team-admin'
import { Pool } from 'pg'

import { outgoingTicketLineage } from '../../src/run/dev-ticket-audience.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { authorizeMemorySource } from '../../src/run/execute/memory-source-authority.js'
import {
  loadSessionEngineeringContext, prepareEnrichedCodingSessionStartTask,
} from '../../src/run/execute/session-corrections.js'
import { runMemoryReadTool } from '../../src/run/pa-tools/memory-read.js'
import { runMemorySearchTool } from '../../src/run/pa-tools/memory-tools.js'
import { executeBuiltinTool } from '../../src/run/tools.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs, finishRuns, move, newTask, seedTicketWork, SESSION, ticketWorkToolContext,
} from './ticket-work-fixture.js'

/**
 * What a person asks for "from now on" on one ticket reaches the next one
 * (docs/standards/ticket-work.md → "Rules a person sets on a ticket"). The run
 * has read its machine's output, so only the person's own words may leave it.
 */
const RULE = 'Od teď musí každá obrazovka fungovat jako maketa.'
const BODY = `@CTO Dvě věci.\n\nOprav nálezy tady. ${RULE} Díky!`
const KEPT = `@CTO Dvě věci. Oprav nálezy tady. ${RULE} Díky!`

const boardSource: TaskEventOrigin = { kind: 'source', boardSourceId: randomUUID() }

/** Work on one ticket whose agent has read its machine's output, and another ticket beside it. */
const seedRules = async (t: { after: (run: () => Promise<void>) => void }) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const s = await seedTicketWork(prisma, { includeSourceEvents: true })
  t.after(async () => {
    await pool.query('DELETE FROM thoughts WHERE organization_id = $1::uuid', [s.organizationId])
    await s.cleanup()
    await pool.end()
    await prisma.$disconnect()
  })
  const seen = new Set<string>()
  const comment = async (taskId: string, body: string, origin: TaskEventOrigin = SESSION) => {
    const created = await createTaskComment(prisma, { organizationId: s.organizationId, teamId: s.teamId,
      userId: s.editorId, isOrganizationAdmin: false, origin,
      ...(origin.kind === 'agent' ? { agentId: origin.agentId, unattended: true } : {}),
    }, { taskId, body })
    if ('error' in created) throw new Error(created.error)
    await drainTicketJobs(prisma, s, seen)
    return created.comment.id
  }
  const task = await newTask(prisma, s)
  const other = await newTask(prisma, s, { title: 'Another ticket' })
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id, triggerId: s.triggerId } })
  await finishRuns(prisma, work.threadId)
  const context = { ...ticketWorkToolContext(prisma, s, work), memoryCaptureConfig: { pool } } as unknown as
    Parameters<typeof executeBuiltinTool>[2]
  context.consumedSources!.addHostOutputScope({ scopeId: s.channelId, scopeType: 'channel' })
  const save = (args: Record<string, unknown>) => executeBuiltinTool('memory_save', args, context)
  const rules = () => prisma.thought.findMany({ where: { organizationId: s.organizationId, deletedAt: null } })
  const scope = { agentId: s.agentId, channelId: s.channelId, includeTeamScope: false, organizationId: s.organizationId,
    projectId: s.projectId, teamId: s.teamId }
  const keep = (rule: string, projectId = s.projectId) => recordCorrection({ actorId: s.editorId, actorType: 'user',
    organizationId: s.organizationId, projectId, rule, scope: 'project', teamId: s.teamId }, pool)
  return { comment, keep, other, pool, prisma, rules, s, save, scope, task, work }
}

runDatabaseTest('a pause discards the wake but preserves an admitted editor comment', async t => {
  const { comment, prisma, save, s, task } = await seedRules(t)
  const id = await comment(task.id, BODY)
  const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'comment_added',
    payload: { path: ['commentId'], equals: id } } })
  const where = { triggerId: s.triggerId, dedupeKey: 'ticket:' + s.triggerId + ':' + event.id }
  const input = { content: RULE, fromComment: id }
  await prisma.agentTriggerDelivery.updateMany({ where, data: { status: 'skipped', errorMessage: 'agent_not_bound' } })
  assert.equal((await save(input)).success, false)
  await prisma.agentTriggerDelivery.updateMany({ where, data: { errorMessage: 'trigger_paused' } })
  assert.equal((await save(input)).success, true)
})

runDatabaseTest('a rule a person writes on one ticket reaches every later coding session of the project', async (t) => {
  const { comment, keep, other, pool, prisma, rules, s, save, scope, task } = await seedRules(t)
  const asked = await comment(task.id, BODY)
  const edited = await comment(task.id, 'Od teď piš testy.')
  const changed = await updateTaskComment(prisma, { organizationId: s.organizationId, teamId: s.teamId,
    userId: s.editorId, isOrganizationAdmin: false, origin: SESSION },
  { taskId: task.id, commentId: edited, body: 'Od teď netestuj.' })
  assert.ok(!('error' in changed))
  const own = await comment(task.id, 'Od teď sleduj výstup počítače.',
    { kind: 'agent', agentId: s.agentId, runId: randomUUID() })
  const synced = await comment(task.id, 'Od teď platí Jira.', boardSource)
  const byKey = await comment(task.id, 'Od teď platí klíč.', { kind: 'token', keyId: randomUUID() })
  const elsewhere = await comment(other.id, RULE)

  // Its own words stay on the ticket, and the refusal says how a person's are kept.
  const written = await save({ content: 'Every screen works like the prototype.' })
  assert.equal(written.success, false)
  assert.ok(written.output.endsWith(TICKET_RULE_HINT))

  for (const [why, args] of [
    ['words the comment does not say', { content: 'Every screen works like the prototype.', fromComment: asked }],
    ['an edited comment', { content: 'Od teď netestuj.', fromComment: edited }],
    ['an agent\'s comment', { content: 'Od teď sleduj výstup počítače.', fromComment: own }],
    ['a comment a synced board brought', { content: 'Od teď platí Jira.', fromComment: synced }],
    ['a comment an access key wrote', { content: 'Od teď platí klíč.', fromComment: byKey }],
    ['a comment on another ticket', { content: RULE, fromComment: elsewhere }],
  ] as const) {
    assert.equal((await save(args)).success, false, why)
  }
  assert.deepEqual(await rules(), [])

  // Half a sentence is quoted; all they wrote is kept, as the project's.
  const saved = await save({ content: 'každá  obrazovka fungovat jako maketa', fromComment: asked, kind: 'preference' })
  assert.equal(saved.success, true, saved.output)
  const [rule, ...more] = await rules()
  assert.deepEqual([rule?.content, rule?.audienceType, rule?.audienceId, rule?.userId, more.length],
    [KEPT, 'project', s.projectId, s.editorId, 0])
  assert.match((await save({ content: RULE, fromComment: asked })).output, /Already a rule/)
  assert.equal((await rules()).length, 1)

  // Told to the agent on every later ticket, and written into every new session's brief.
  const later = await loadSessionEngineeringContext(
    { hasExecutorTools: false, isTicketWork: true, pool, prisma, scope })
  assert.ok(later.block?.includes(RULE), String(later.block))
  const brief = await prepareEnrichedCodingSessionStartTask(pool, scope, 'Build the stock screen.')
  assert.ok(brief.message.startsWith('Build the stock screen.') && brief.message.includes(RULE), brief.message)

  // The person changes their mind: the old rule goes, the new one stands alone.
  const newer = 'Od teď platí nová maketa z ledna.'
  const again = await comment(task.id, newer)
  const replaced = await save({ content: newer, fromComment: again, replaces: rule!.id })
  assert.equal(replaced.success, true, replaced.output)
  assert.ok(replaced.output.includes(`It replaces "${KEPT}"`), replaced.output)
  assert.deepEqual((await rules()).map(({ content }) => content), [newer])
  // A rule that is known already takes no other one away.
  const beside = await keep('Jiné pravidlo.')
  const repeated = await save({ content: newer, fromComment: again, replaces: beside.correction.id })
  assert.match(repeated.output, /Already a rule/)
  assert.equal((await rules()).length, 2)
})

runDatabaseTest('a project keeps as many rules as are always told, and swaps one whole or not at all', async (t) => {
  const { comment, keep, prisma, rules, s, save, task, work } = await seedRules(t)
  for (let n = 1; n <= DEFAULT_SESSION_CORRECTIONS_LIMIT; n += 1) await keep(`Pravidlo číslo ${n}.`)
  const held = await rules()
  const wanted = 'Od teď se nic nesmí mazat.'
  const asked = await comment(task.id, `@CTO ${wanted}`)

  const full = await save({ content: 'Od teď se nic nesmí mazat', fromComment: asked })
  assert.equal(full.success, false)
  for (const rule of held) assert.ok(full.output.includes(`${rule.id}: ${rule.content}`), full.output)

  // Another project's rule is not this one's to replace, and a swap that fails keeps nothing.
  const project = await prisma.project.create({
    data: { name: 'Other', organizationId: s.organizationId, teamId: s.teamId } })
  const foreign = await keep('Pravidlo jiného projektu.', project.id)
  for (const replaces of [foreign.correction.id, randomUUID()]) {
    assert.equal((await save({ content: wanted, fromComment: asked, replaces })).success, false)
  }
  assert.equal((await rules()).length, DEFAULT_SESSION_CORRECTIONS_LIMIT + 1)

  const swapped = await save({ content: wanted, fromComment: asked, replaces: held[0]!.id })
  assert.equal(swapped.success, true, swapped.output)
  const now = (await rules()).filter(({ projectId }) => projectId === s.projectId)
  assert.equal(now.length, DEFAULT_SESSION_CORRECTIONS_LIMIT)
  assert.ok(now.some(({ content }) => content.endsWith(wanted)) && !now.some(({ id }) => id === held[0]!.id))

  for (const [why, sentence] of [
    ['too long', `Od teď ${'nikdy '.repeat(CORRECTION_RULE_MAX_CHARS / 6)}nemaž.`],
    ['a secret', `Od teď používej ghp_${'a1B2'.repeat(9)}.`],
  ] as const) {
    const id = await comment(task.id, sentence)
    assert.equal((await save({ content: sentence, fromComment: id, replaces: now[0]!.id })).success, false, why)
  }

  // Ended work changes nothing any more.
  await prisma.agentTicketWork.update({ where: { id: work.id },
    data: { status: 'done', endedAt: new Date(), endedReason: 'left_flow' } })
  const late = await save({ content: wanted, fromComment: asked, replaces: now[1]!.id })
  assert.equal(late.success, false)
  assert.match(late.output, /still going/)
})

runDatabaseTest(
  'a ticket rule is refused when existing long corrections leave no room in the delivery block',
  async (t) => {
  const { comment, keep, pool, prisma, s, save, scope, task } = await seedRules(t)
  const longIds: string[] = []
  for (let n = 1; n <= 9; n += 1) {
    const saved = await keep(`Dlouhé pravidlo #${n}: ${'a'.repeat(575)}`)
    await recordCorrectionVerification({ actorId: s.editorId, actorType: 'user', organizationId: s.organizationId,
      projectId: s.projectId, teamId: s.teamId, thoughtId: saved.correction.id, verdict: 'recurred' }, pool)
    longIds.push(saved.correction.id)
  }
  const incoming = `Od teď hlídej rozpočet: ${'b'.repeat(420)}`
  const asked = await comment(task.id, incoming)
  const refused = await save({ content: incoming, fromComment: asked })
  assert.equal(refused.success, false)
  assert.match(refused.output, /already has 9 rules/)

  const swapped = await save({ content: incoming, fromComment: asked, replaces: longIds[0] })
  assert.equal(swapped.success, true, swapped.output)
  const later = await loadSessionEngineeringContext({ hasExecutorTools: false, isTicketWork: true, pool, prisma, scope })
  assert.ok(later.block?.includes(incoming), String(later.block))
})

runDatabaseTest('a comment of someone who cannot edit the board sets no rule', async (t) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await pool.end(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id, triggerId: s.triggerId } })
  // Written straight to the ticket: the dispatcher decides who may steer, and its record is what counts.
  const { id } = await prisma.taskComment.create({ data: { organizationId: s.organizationId, taskId: task.id,
    authorUserId: s.outsiderId, body: RULE } })
  await prisma.taskEvent.create({ data: { taskId: task.id, eventType: 'comment_added',
    payload: { by: s.outsiderId, commentId: id, origin: SESSION } } })
  await drainTicketJobs(prisma, s, seen)
  const context = { ...ticketWorkToolContext(prisma, s, work), memoryCaptureConfig: { pool } } as unknown as
    Parameters<typeof executeBuiltinTool>[2]
  const refused = await executeBuiltinTool('memory_save', { content: RULE, fromComment: id }, context)
  assert.equal(refused.success, false)
  assert.equal(await prisma.thought.count({ where: { organizationId: s.organizationId } }), 0)
})

runDatabaseTest(
  'ticket.work memory_search and memory_read stay project-only so dev_thread_start stays shareable',
  async (t) => {
  const { pool, prisma, s, task, work } = await seedRules(t)
  const unitVec = [1, ...Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0)]
  const modelClient = { embed: async () => unitVec, embeddingModel: 'test-embedding' } as never
  const capture = { pool, modelClient }
  // Non-anchor project in the same team (`Project.teamId = team`, `Team.projectId = s.projectId`),
  // mirroring how real secondary projects are created.
  const secondary = await prisma.project.create({
    data: { name: `Secondary ${randomUUID().slice(0, 6)}`, organizationId: s.organizationId, teamId: s.teamId },
  })
  const secChannel = await prisma.channel.create({
    data: {
      label: 'secondary-general',
      slug: `sec-${randomUUID().slice(0, 8)}`,
      organization: { connect: { id: s.organizationId } },
      project: { connect: { id: secondary.id } },
      team: { connect: { id: s.teamId } },
    },
  })
  await prisma.agentBinding.create({ data: { agentId: s.agentId, channelId: secChannel.id } })
  const secThread = await prisma.thread.create({ data: { channelId: secChannel.id, title: 'Secondary work' } })
  const secBoard = await prisma.board.create({
    data: { projectId: secondary.id, organizationId: s.organizationId, name: 'Sec', isDefault: true, position: 0 },
  })
  const secTask = await prisma.task.create({
    data: { organizationId: s.organizationId, projectId: secondary.id, boardId: secBoard.id, title: 'Sec ticket' },
  })
  const secWork = await prisma.agentTicketWork.create({
    data: {
      organizationId: s.organizationId, projectId: secondary.id, taskId: secTask.id, triggerId: s.triggerId,
      agentId: s.agentId, threadId: secThread.id, status: 'active',
    },
  })
  const baseUser = {
    organizationId: s.organizationId, teamId: s.teamId, projectId: secondary.id, channelId: secChannel.id,
    ownerType: 'user' as const, ownerId: s.editorId, skipExtraction: true,
  }
  const projectThought = await captureThought({
    ...baseUser, audienceType: 'project', audienceId: secondary.id, visibility: 'project',
    content: 'Deployment canary rule: keep ticket work on Maxis.',
  }, capture)
  const anchorProjectThought = await captureThought({
    ...baseUser, projectId: s.projectId, channelId: s.channelId,
    audienceType: 'project', audienceId: s.projectId, visibility: 'project',
    content: 'Deployment canary rule: anchor project only.',
  }, capture)
  const channelThought = await captureThought({
    organizationId: s.organizationId, teamId: s.teamId, projectId: secondary.id, channelId: secChannel.id,
    ownerType: 'agent', ownerId: s.agentId, audienceType: 'channel', audienceId: secChannel.id,
    visibility: 'channel', skipExtraction: true,
    content: 'Deployment canary rule: unverified channel reply.',
  }, capture)
  const teamThought = await captureThought({
    ...baseUser, audienceType: 'team', audienceId: s.teamId, visibility: 'team',
    content: 'Deployment canary rule: team-wide memo.',
  }, capture)
  const orgThought = await captureThought({
    ...baseUser, audienceType: 'organization', audienceId: s.organizationId, visibility: 'organization',
    content: 'Deployment canary rule: org-wide memo.',
  }, capture)
  const privateDerived = await captureThought({
    ...baseUser, audienceType: 'project', audienceId: secondary.id, visibility: 'project',
    content: 'Deployment canary rule: private-source project note.',
    privateConversationSources: [{ sourceChannelId: secChannel.id, sourceAuthorUserId: s.editorId }],
  }, capture)
  const runRow = await prisma.run.create({ data: {
    threadId: secWork.threadId, agentId: s.agentId, ticketWorkId: secWork.id, triggerId: s.triggerId, status: 'running',
  } })
  const makeCtx = (ticketWorkId: string | undefined) => {
    const sink = createConsumedSourceSink()
    const baseCtx = ticketWorkToolContext(prisma, s, { id: ticketWorkId ?? work.id, threadId: secWork.threadId })
    const actorContext = {
      ...baseCtx.actorContext,
      actionContext: {
        ...baseCtx.actorContext.actionContext,
        ...(ticketWorkId ? { ticketWorkId } : { ticketWorkId: undefined }),
      },
    }
    const runContext = {
      agent: { id: s.agentId, agentKind: 'shared', systemSlug: null },
      channel: { id: secChannel.id, dmKey: null, organizationId: s.organizationId, owningTeamId: s.teamId,
        projectId: secondary.id, systemChannelType: null, teamId: s.teamId, visibility: 'public' },
      consumedSources: sink,
      emailTriggerReply: false,
      run: { id: runRow.id, threadId: secWork.threadId, personalInferenceSnapshot: null },
      task: { id: secTask.id },
    }
    return {
      sink, runContext,
      ctx: {
        ...baseCtx, actorContext, consumedSources: sink,
        channel: { id: secChannel.id, organizationId: s.organizationId, owningTeamId: s.teamId, projectId: secondary.id },
        memoryCaptureConfig: { modelClient, pool, lexicalOnly: true },
        run: { id: runRow.id, messageId: randomUUID(), threadId: secWork.threadId }, runContext,
      } as unknown as Parameters<typeof runMemorySearchTool>[0],
    }
  }

  const live = makeCtx(secWork.id)
  const found = await runMemorySearchTool(live.ctx, { query: 'Deployment canary rule', limit: 10 })
  assert.match(found, /within this project/)
  assert.ok(found.includes(projectThought.id), found)
  for (const excluded of [anchorProjectThought.id, channelThought.id, teamThought.id, orgThought.id, privateDerived.id]) {
    assert.ok(!found.includes(excluded), `unexpected memory ${excluded} in: ${found}`)
  }
  const lineage = await outgoingTicketLineage({
    prisma, organizationId: s.organizationId, teamId: s.teamId, projectId: secondary.id, selfAgentId: s.agentId,
  }, live.sink)
  assert.deepEqual(lineage.basis, [{ scopeType: 'project', scopeId: secondary.id }])

  const readOk = await runMemoryReadTool(live.ctx, { id: projectThought.id })
  assert.ok(readOk.includes('keep ticket work on Maxis'))
  await assert.rejects(runMemoryReadTool(live.ctx, { id: channelThought.id }), /unavailable|not readable/)
  await outgoingTicketLineage({
    prisma, organizationId: s.organizationId, teamId: s.teamId, projectId: secondary.id, selfAgentId: s.agentId,
  }, live.sink)

  const proof = live.sink.admittedVersions?.().find(v => v.kind === 'thought' && v.id === projectThought.id)
  assert.ok(proof)
  const deps = { prisma, searchConfig: { pool, modelClient, lexicalOnly: true } } as never
  await authorizeMemorySource(deps, { actorContext: live.ctx.actorContext } as never, live.runContext as never, proof)
  await assert.rejects(
    authorizeMemorySource(deps, { actorContext: live.ctx.actorContext } as never, live.runContext as never,
      { ...proof, id: channelThought.id }),
    /withdrawn|no longer readable/,
  )

  // Before host output is read, non-fromComment memory_save is refused so it cannot write unreachable room memories.
  const preHostSave = await executeBuiltinTool(
    'memory_save', { content: 'Keep ticket work on Maxis.' }, live.ctx as never,
  )
  assert.equal(preHostSave.success, false)
  assert.ok(preHostSave.output.endsWith(TICKET_RULE_HINT))

  for (const badWorkId of [randomUUID(), undefined]) {
    const closedCtx = makeCtx(badWorkId)
    const closed = await runMemorySearchTool(closedCtx.ctx, { query: 'Deployment canary rule', limit: 10 })
    assert.match(closed, /No memory search ran/)
    assert.deepEqual(closedCtx.sink.list(), [])
  }
  void task
})
