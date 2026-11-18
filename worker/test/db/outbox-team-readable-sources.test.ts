import assert from 'node:assert/strict'
import test from 'node:test'
import { withOutreachAgent } from './outreach-agent-fixture.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { teamAudienceBeyondTeamReadable } from '../../src/run/execute/crm-write-disclosure.js'
import {
  assertOutboxSourcesShareable, runClientsMessagePrepareTool,
} from '../../src/run/pa-tools/clients-outbox-tool.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('team-readable sources admit Outbox drafts while protected sources refuse', async () => {
  assert.ok(process.env.DATABASE_URL, 'Postgres is required; this proof must not skip')
  await withOutreachAgent(async fixture => {
    const original = await fixture.toolContext({ userId: fixture.managerId })
    const run = { ...original, runContext: undefined }
    const sources = run.consumedSources!
    sources.add({ scopeType: 'organization', scopeId: fixture.organizationId })
    sources.add({ scopeType: 'team', scopeId: fixture.teamId })
    sources.add({ scopeType: 'channel', scopeId: fixture.roomId })
    sources.add({ scopeType: 'agent', scopeId: fixture.agentId })
    const input = { request: 'A draft to review', messages: [{
      body: 'Dobrý den, návrh k vaší kontrole.', reason: 'The person requested a draft.',
      to: { address: '+420777123456', name: 'Fixture person' },
    }] }
    const prepared = await runClientsMessagePrepareTool(run, input)
    assert.match(prepared.outputPreview, /1 message waits/u)
    assert.match(prepared.outputPreview, /Nothing was sent/u)
    assert.equal(await fixture.prisma.outboxItem.count({ where: { organizationId: fixture.organizationId } }), 1)
    assert.equal(await fixture.prisma.commsMessage.count({ where: {
      conversation: { organizationId: fixture.organizationId },
    } }), 0)
    const dashboard = await fixture.prisma.dashboard.create({ data: {
      organizationId: fixture.organizationId, projectId: run.channel.projectId!,
      title: 'Restricted dashboard', createdByType: 'user', createdBy: fixture.managerId,
    } })
    const dashboardRoom = await fixture.prisma.channel.create({ data: {
      organizationId: fixture.organizationId, projectId: run.channel.projectId!, teamId: fixture.teamId,
      label: 'Dashboard conversation', type: 'standard', visibility: 'public', dashboardId: dashboard.id,
    } })
    const dashboardSources = createConsumedSourceSink()
    dashboardSources.add({ scopeType: 'channel', scopeId: dashboardRoom.id })
    await assert.rejects(assertOutboxSourcesShareable({ ...run, consumedSources: dashboardSources },
      'clients_message_prepare', input), /not every member of the team may read/u,
    'a dashboard conversation needs its own access proof even when stored as public')
    const check = () => assertOutboxSourcesShareable(run, 'clients_message_prepare', input)
    await fixture.prisma.channel.update({ where: { id: fixture.roomId }, data: { visibility: 'protected' } })
    await assert.rejects(check(), /not every member of the team may read/u)
    await fixture.prisma.channel.update({ where: { id: fixture.roomId }, data: { visibility: 'public' } })
    await fixture.prisma.agent.update({ where: { id: fixture.agentId }, data: { visibility: 'private' } })
    await assert.rejects(check(), /agent not every member of the team can read/u)
    await fixture.prisma.agent.update({ where: { id: fixture.agentId }, data: {
      visibility: 'team', deletedAt: new Date(),
    } })
    await assert.rejects(check(), /agent not every member of the team can read/u)
    await fixture.prisma.agent.update({ where: { id: fixture.agentId }, data: { deletedAt: null } })
    await fixture.prisma.channel.update({ where: { id: fixture.roomId }, data: { deletedAt: new Date() } })
    await assert.rejects(check(), /not every member of the team may read/u)
    await fixture.prisma.channel.update({ where: { id: fixture.roomId }, data: { deletedAt: null } })
    await check()
    const personal = createConsumedSourceSink()
    personal.add({ scopeType: 'user', scopeId: fixture.managerId })
    await assert.rejects(assertOutboxSourcesShareable({ ...run, consumedSources: personal },
      'clients_message_prepare', input), /only one person may read/u)
    await withOutreachAgent(async foreign => {
      const sink = createConsumedSourceSink()
      sink.add({ scopeType: 'channel', scopeId: foreign.roomId })
      sink.add({ scopeType: 'agent', scopeId: foreign.agentId })
      const refused = await teamAudienceBeyondTeamReadable(fixture.prisma, sink, {
        organizationId: fixture.organizationId, teamId: fixture.teamId,
      })
      assert.equal(refused.blocking.length, 2, 'another organisation public room and agent remain restricted')
    })
    const project = await fixture.prisma.project.create({ data: {
      name: 'Other team', organizationId: fixture.organizationId,
    } })
    const team = await fixture.prisma.team.create({ data: { name: 'Other team', projectId: project.id } })
    await fixture.prisma.channel.update({ where: { id: fixture.roomId }, data: {
      projectId: project.id, teamId: team.id,
    } })
    await assert.rejects(check(), /not every member of the team may read/u)
    assert.equal(await fixture.prisma.outboxItem.count({ where: { organizationId: fixture.organizationId } }), 1,
      'refused source checks added no extra draft')
  })
})
