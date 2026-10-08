import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { privateAgentHomeKey } from '@nessie/schemas'
import { assignProjectTask, resolveTicketChangedTrigger } from '@nessie/team-admin'
import { resolveDisclosureViewer, viewerSatisfiesBasis, resolvePrivateTicketWorkAuthority } from '@nessie/runtime'
import { runTicketBoardReadTool, runTicketListTool, runTicketReadTool } from '../../src/run/pa-tools/tickets.js'
import { runTicketSearchTool } from '../../src/run/pa-tools/ticket-search.js'
import { ticketEpicLines } from '../../src/run/pa-tools/ticket-hierarchy-lines.js'
import { resolveTicketMember } from '../../src/run/pa-tools/ticket-member.js'
import { runTicketCommentAddTool } from '../../src/run/pa-tools/ticket-comments.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, newTask, seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

runDatabaseTest('explicit private assignment runs in owner home with exact board authority and private publication denied', async t => {
  const uoa = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => {
    await s.cleanup()
    await prisma.$disconnect()
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
  })
  await prisma.agentBinding.deleteMany({ where: { agentId: s.agentId } })
  await prisma.agent.update({ where: { id: s.agentId }, data: { visibility: 'private', ownerUserId: s.editorId } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.editorId } })
  await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId } })
  const home = await prisma.project.create({ data: { organizationId: s.organizationId, teamId: s.teamId, name: 'Home' } })
  await prisma.team.update({ where: { id: s.teamId }, data: { projectId: home.id } })
  const channel = await prisma.channel.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
    projectId: home.id, type: 'dm', visibility: 'private', label: 'Private CTO home', slug: randomUUID(),
    dmKey: privateAgentHomeKey({ organizationId: s.organizationId, agentId: s.agentId, ownerUserId: s.editorId }) } })
  await prisma.channelMember.create({ data: { channelId: channel.id, userId: s.editorId } })
  await prisma.agentBinding.create({ data: { channelId: channel.id, agentId: s.agentId } })
  const input = { agent: { id: s.agentId, name: s.agentName, organizationId: s.organizationId },
    config: { boardId: s.boardId, onAssignment: true, endOn: [{ category: 'done' }],
      instructions: { general: 'Keep the internal process private.' } },
    enabled: true, excludeTriggerId: s.triggerId, targetChannelId: channel.id }
  const resolved = await prisma.$transaction(tx => resolveTicketChangedTrigger(tx, input))
  assert.equal(resolved.scopeProjectId, s.projectId)
  assert.notEqual(resolved.scopeProjectId, home.id)
  await assert.rejects(prisma.$transaction(tx => resolveTicketChangedTrigger(tx, {
    ...input, targetChannelId: s.channelId,
  })))
  await assert.rejects(prisma.$transaction(tx => resolveTicketChangedTrigger(tx, {
    ...input, config: { ...input.config, pickup: { columnIds: [s.columns.inProgress] } },
  })))
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: resolved })
  const task = await newTask(prisma, s, { detail: 'Project-owned ticket details.' })
  const unrelated = await newTask(prisma, s, { title: 'Unrelated ticket' })
  const assignment = await assignProjectTask(prisma, { taskId: task.id, organizationId: s.organizationId,
    actorContext: s.actorContext, assigneeAgentId: s.agentId, origin: { kind: 'session' } })
  assert.ok(!('error' in assignment))
  await drainTicketJobs(prisma, s, new Set())
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id, triggerId: s.triggerId } })
  const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
  const thread = await prisma.thread.findUniqueOrThrow({ where: { id: work.threadId } })
  assert.equal(thread.channelId, channel.id)
  assert.equal(thread.title, 'Private ticket work')
  assert.equal(run.principalUserId, null)
  const basis = await prisma.messageBasisScope.findMany({ where: { messageId: run.triggerMessageId! } })
  assert.ok(basis.some(row => row.scopeType === 'project' && row.scopeId === s.projectId))
  assert.ok(basis.some(row => row.scopeType === 'agent' && row.scopeId === s.agentId))
  const context = ticketWorkToolContext(prisma, s, work)
  context.channel.id = channel.id
  context.channel.projectId = home.id
  context.run.id = run.id
  context.actorContext.actionContext.projectId = s.projectId
  assert.match((await runTicketListTool(context, {})).outputPreview, /Tickets \(1\)/)
  assert.match((await runTicketReadTool(context, { ticketId: task.id })).outputPreview, /Project-owned ticket details/)
  const epicType = await prisma.taskType.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, boardId: s.boardId, name: 'Epic', normalizedName: 'epic', role: 'epic', position: 0 } })
  await prisma.task.update({ where: { id: task.id }, data: { typeId: epicType.id } })
  await prisma.task.update({ where: { id: unrelated.id }, data: { parentTaskId: task.id } })
  const epicRead = await runTicketReadTool(context, { ticketId: task.id })
  assert.ok(!epicRead.outputPreview.includes(unrelated.title!))
  assert.ok(!epicRead.outputPreview.includes(unrelated.id))
  await assert.rejects(runTicketSearchTool(context, { text: 'Unrelated' }))
  assert.deepEqual(await ticketEpicLines(context, await resolveTicketMember(context), task), [])
  const otherBoard = await prisma.board.create({ data: { projectId: s.projectId, organizationId: s.organizationId,
    name: 'Unrelated board', position: 1 } })
  const boardRead = await runTicketBoardReadTool(context, {})
  assert.ok(!boardRead.outputPreview.includes(otherBoard.id))
  context.consumedSources?.add({ scopeType: 'agent', scopeId: s.agentId })
  await assert.rejects(runTicketCommentAddTool(context, { ticketId: task.id, body: 'Private process text' }))
  assert.equal(await prisma.taskComment.count({ where: { taskId: task.id } }), 0)
  const authorityInput = { organizationId: s.organizationId, agentId: s.agentId, runId: run.id,
    threadId: work.threadId, ticketWorkId: work.id, taskId: task.id, mode: 'mutate' as const }
  assert.ok(await resolvePrivateTicketWorkAuthority(prisma, authorityInput))
  await prisma.projectMember.deleteMany({ where: { projectId: s.projectId, userId: s.editorId } })
  assert.equal(await resolvePrivateTicketWorkAuthority(prisma, authorityInput), null)
  await assert.rejects(runTicketReadTool(context, { ticketId: task.id }))
  const viewer = await resolveDisclosureViewer(prisma, s.organizationId, s.editorId, { teamId: s.teamId })
  assert.equal(viewerSatisfiesBasis(basis.map(row => ({ scopeId: row.scopeId, scopeType: row.scopeType })), viewer), false)

})
