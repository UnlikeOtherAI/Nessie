import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { INITIAL_PLATFORM_SKILLS } from '../../../api/src/services/platform-skill-seed-data.js'
import { loadUnreadCountsByThread } from '@nessie/team-admin'
import { readTicketProgress, readTicketWorkStarted } from '@nessie/schemas'
import { ensureProgressCards, recordTicketProgress,
  ticketProgressDisposition } from '../../src/run/execute/ticket-progress.js'
import { hashBody, skillBehaviorFixture, skillRead } from './platform-skill-behavior.fixture.js'
import { lastTool, runScriptedSkillSteps } from './platform-skill-behavior-loop.fixture.js'
import { runDatabaseTest } from './support.js'

runDatabaseTest('SCRIPTED project skill read and one quiet card for a ticket update', async t => {
  const fixture = await skillBehaviorFixture()
  t.after(() => fixture.cleanup())
  const seed = INITIAL_PLATFORM_SKILLS.find(row => row.slug === 'project-management')!
  const body = seed.documents.find(row => row.path === 'SKILL.md')!.body
  const guide = await fixture.create(seed.name, seed.description, seed.documents)
  await fixture.select([{ skillId: guide.id, loadMode: 'available' }])
  const context = await fixture.context()
  const prompt = 'Přidej prosím výsledek kontroly k úkolu.'
  const trace = await runScriptedSkillSteps(fixture, context, prompt, [
    () => ({ name: 'tool_catalog', args: { action: 'load', operationIds: ['skill_read'] } }),
    messages => {
      assert.ok(JSON.stringify(messages).includes(guide.releaseId))
      return { name: 'skill_read', args: { skillId: guide.id, releaseId: guide.releaseId, limit: 12000 } }
    },
    messages => {
      const read = skillRead(lastTool(messages))
      assert.equal(read.receipt.releaseId, guide.releaseId)
      assert.equal(read.receipt.nextOffset, null)
      assert.ok(read.body.includes('Never answer a question with ✅'))
      assert.ok(read.body.includes('automatically moves the same quiet card'))
      assert.ok(read.body.includes('Never send a second progress message'))
      assert.ok(read.body.includes('finish with just ✅'))
      return '✅'
    },
  ])
  assert.ok(context.consumedSources.admittedVersions!().some(source =>
    source.kind === 'platform_skill_version' && source.version === guide.releaseId && source.hash === hashBody(body)))
  const { prisma, thread } = fixture
  const ticketId = randomUUID()
  context.progressTickets = new Map([[ticketId, { projectId: context.channel.projectId!, changed: false }]])
  recordTicketProgress(context, 'ticket_comment_add', { ticketId }, true)
  const ids = await ticketProgressDisposition(context, async () => assert.fail('no inference needed'),
    { prompt, responseText: trace.result.finalText })
  assert.deepEqual(ids, [ticketId])
  for (let i = 0; i < 2; i++) await prisma.$transaction(tx => ensureProgressCards(tx, context, ids!))
  const rows = await prisma.message.findMany({ where: { threadId: thread.id, role: 'assistant' } })
  assert.equal(rows.length, 1)
  const card = rows[0]!
  assert.deepEqual(readTicketProgress(card.metadata), { schemaVersion: 2, taskId: ticketId })
  assert.equal(readTicketWorkStarted(card.metadata), null, 'a progress pointer grants no steering authority')
  assert.equal(await prisma.queueJob.count({ where: { topic: 'push.dispatch',
    payload: { path: ['messageId'], equals: card.id } } }), 0)
  await prisma.channelMember.upsert({
    where: { channelId_userId: { channelId: context.channel.id, userId: fixture.user.id } },
    create: { channelId: context.channel.id, userId: fixture.user.id, createdAt: new Date(0) },
    update: { createdAt: new Date(0) } })
  assert.equal((await loadUnreadCountsByThread(prisma, [thread.id], fixture.user.id)).get(thread.id), 0)
})
