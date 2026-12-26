import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { TICKET_RULE_HINT } from '@nessie/runtime'
import { PrismaClient } from '@prisma/client'
import { createTaskComment, updateTaskComment } from '@nessie/team-admin'
import { Pool } from 'pg'

import { prepareEnrichedCodingSessionStartTask } from '../../src/run/execute/session-corrections.js'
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

runDatabaseTest('a rule a person writes on one ticket reaches every later coding session of the project', async (t) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL })
  const s = await seedTicketWork(prisma)
  t.after(async () => {
    await pool.query('DELETE FROM thoughts WHERE organization_id = $1::uuid', [s.organizationId])
    await s.cleanup()
    await pool.end()
    await prisma.$disconnect()
  })
  const seen = new Set<string>()
  const comment = async (taskId: string, body: string, agentId?: string) => {
    const created = await createTaskComment(prisma, { organizationId: s.organizationId, teamId: s.teamId,
      userId: s.editorId, isOrganizationAdmin: false,
      ...(agentId ? { agentId, unattended: true, origin: { kind: 'agent' as const, agentId, runId: randomUUID() } }
        : { origin: SESSION }),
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

  const asked = await comment(task.id, BODY)
  const edited = await comment(task.id, 'Od teď piš testy.')
  const changed = await updateTaskComment(prisma, { organizationId: s.organizationId, teamId: s.teamId,
    userId: s.editorId, isOrganizationAdmin: false, origin: SESSION },
  { taskId: task.id, commentId: edited, body: 'Od teď netestuj.' })
  assert.ok(!('error' in changed))
  const own = await comment(task.id, 'Od teď sleduj výstup počítače.', s.agentId)
  const elsewhere = await comment(other.id, RULE)

  const context = { ...ticketWorkToolContext(prisma, s, work), memoryCaptureConfig: { pool } } as unknown as
    Parameters<typeof executeBuiltinTool>[2]
  context.consumedSources!.addHostOutputScope({ scopeId: s.channelId, scopeType: 'channel' })
  const save = (args: Record<string, unknown>) => executeBuiltinTool('memory_save', args, context)
  const rules = () => prisma.thought.findMany({ where: { organizationId: s.organizationId, deletedAt: null } })

  // Its own words stay on the ticket, and the refusal says how a person's are kept.
  const written = await save({ content: 'Every screen works like the prototype.' })
  assert.equal(written.success, false)
  assert.ok(written.output.endsWith(TICKET_RULE_HINT))

  for (const [why, args] of [
    ['words the comment does not say', { content: 'Every screen works like the prototype.', fromComment: asked }],
    ['an edited comment', { content: 'Od teď netestuj.', fromComment: edited }],
    ['an agent\'s comment', { content: 'Od teď sleduj výstup počítače.', fromComment: own }],
    ['a comment on another ticket', { content: RULE, fromComment: elsewhere }],
  ] as const) {
    assert.equal((await save(args)).success, false, why)
  }
  assert.deepEqual(await rules(), [])

  // Half a sentence is quoted; the whole one is kept, as the project's.
  const saved = await save({ content: 'každá  obrazovka fungovat jako maketa', fromComment: asked, kind: 'preference' })
  assert.equal(saved.success, true, saved.output)
  const [rule, ...more] = await rules()
  assert.deepEqual([rule?.content, rule?.audienceType, rule?.audienceId, rule?.userId, more.length],
    [RULE, 'project', s.projectId, s.editorId, 0])
  assert.match((await save({ content: RULE, fromComment: asked })).output, /Already a rule/)
  assert.equal((await rules()).length, 1)

  const scope = { agentId: s.agentId, channelId: s.channelId, includeTeamScope: false, organizationId: s.organizationId,
    projectId: s.projectId, teamId: s.teamId }
  const brief = await prepareEnrichedCodingSessionStartTask(pool, scope, 'Build the stock screen.')
  assert.ok(brief.message.startsWith('Build the stock screen.') && brief.message.includes(RULE), brief.message)

  // The person changes their mind: the old rule goes, the new one stands alone.
  const newer = 'Od teď platí nová maketa z ledna.'
  const again = await comment(task.id, newer)
  const replaced = await save({ content: newer, fromComment: again, replaces: rule!.id })
  assert.equal(replaced.success, true, replaced.output)
  assert.deepEqual((await rules()).map(({ content }) => content), [newer])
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
