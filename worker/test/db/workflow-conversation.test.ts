import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { workflowStarter } from '@nessie/schemas'

import { executeWorkflowV2 } from '../../src/control/workflow-v2.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { runDatabaseTest } from './support.js'
import { prepareWorkflowLocalActor, seedWorkflowInstallation } from './workflow-local-fixture.js'

// A workflow's agent steps report into one conversation of the person's DM
// with the agent, bound to the workflow's installation
// (docs/plans/2026-12-17-agent-conversation-organisation.md → D5). A step
// retried after the person moved that conversation finds its earlier run by
// its deterministic kickoff id and posts nothing in the new one.

runDatabaseTest('an agent step reports into its workflow\'s conversation, and a retry after a move posts once', async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const seed = await seedWorkflowInstallation(db)
  const { organizationId, teamId, userId, projectId } = seed
  await db.project.update({ where: { id: projectId }, data: { teamId } })
  const actorContext = await prepareWorkflowLocalActor(db, seed)
  const agent = await db.agent.create({ data: { organizationId, projectId, teamId, name: 'Operations', visibility: 'team' } })
  const graph = workflowStarter('Blank')
  graph.nodes.push({ id: 'agent', type: 'agent', agentId: agent.id, title: 'Inspect', prompt: 'Report the current status.' })
  graph.edges.push({ id: 'inspect', from: 'start', to: 'agent' })
  const data = JSON.parse(JSON.stringify(graph))
  const definition = await db.workflowDefinition.create({ data: { organizationId, teamId, graph: data, name: 'Operations' } })
  const revision = await db.workflowRevision.create({ data: { definitionId: definition.id, version: 1, graph: data } })
  const installation = await db.workflowInstallationV2.create({ data: { revisionId: revision.id } })
  const run = await db.workflowRunV2.create({ data: { event: 'manual', delegatedActorId: userId,
    revisionId: revision.id, installationId: installation.id, cursor: { results: {}, loops: {} } } })
  const dispatch = async (dispatchVersion: number) => {
    await executeWorkflowV2({ prisma: db, workflowRunId: run.id, actorContext, dispatchVersion,
      ledgerIdentity: null, humanAuthorityAdmission: localFixtureAdmission(db) })
    return db.workflowRunV2.findUniqueOrThrow({ where: { id: run.id } })
  }

  const pending = await dispatch(run.version)
  assert.equal(pending.status, 'waiting', JSON.stringify(pending.cursor))
  const receipt = await db.run.findFirstOrThrow({ where: { agentId: agent.id }, include: { thread: true } })
  const binding = await db.agentConversationBinding.findFirstOrThrow({ where: { workflowInstallationId: installation.id } })
  assert.deepEqual([binding.kind, binding.agentId, binding.threadId], ['workflow', agent.id, receipt.threadId],
    'the step ran in the workflow\'s own conversation')
  assert.notEqual(receipt.thread.agentId, null, 'not the DM\'s General thread')

  // The person moves the workflow's updates to a new conversation of the same DM.
  const moved = await db.thread.create({ data: { channelId: receipt.thread.channelId, agentId: agent.id,
    startedByUserId: userId } })
  await db.agentConversationBinding.update({ where: { id: binding.id }, data: { threadId: moved.id } })
  const stillPending = await dispatch(pending.version)
  assert.equal(stillPending.status, 'waiting')
  await db.run.update({ where: { id: receipt.id }, data: { status: 'completed' } })
  const done = await dispatch(stillPending.version)
  assert.equal(done.status, 'completed', JSON.stringify(done.cursor))
  assert.equal(await db.run.count({ where: { agentId: agent.id } }), 1, 'one run, in the conversation it started in')
  assert.equal(await db.message.count({ where: { threadId: moved.id } }), 0, 'nothing posted after the move')
})

runDatabaseTest('an earlier receipt counts only in the person\'s DM with the agent; one elsewhere fails the step', async t => {
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  const seed = await seedWorkflowInstallation(db)
  const { organizationId, teamId, userId, projectId } = seed
  await db.project.update({ where: { id: projectId }, data: { teamId } })
  const actorContext = await prepareWorkflowLocalActor(db, seed)
  const agent = await db.agent.create({ data: { organizationId, projectId, teamId, name: 'Operations', visibility: 'team' } })
  const graph = workflowStarter('Blank')
  graph.nodes.push({ id: 'agent', type: 'agent', agentId: agent.id, title: 'Inspect', prompt: 'Report the current status.' })
  graph.edges.push({ id: 'inspect', from: 'start', to: 'agent' })
  const data = JSON.parse(JSON.stringify(graph))
  const definition = await db.workflowDefinition.create({ data: { organizationId, teamId, graph: data, name: 'Operations' } })
  const revision = await db.workflowRevision.create({ data: { definitionId: definition.id, version: 1, graph: data } })
  const installation = await db.workflowInstallationV2.create({ data: { revisionId: revision.id } })
  const run = await db.workflowRunV2.create({ data: { event: 'manual', delegatedActorId: userId,
    revisionId: revision.id, installationId: installation.id, cursor: { results: {}, loops: {} } } })
  const dispatch = async (dispatchVersion: number) => {
    await executeWorkflowV2({ prisma: db, workflowRunId: run.id, actorContext, dispatchVersion,
      ledgerIdentity: null, humanAuthorityAdmission: localFixtureAdmission(db) })
    return db.workflowRunV2.findUniqueOrThrow({ where: { id: run.id } })
  }
  const pending = await dispatch(run.version)
  const receipt = await db.run.findFirstOrThrow({ where: { agentId: agent.id } })

  // The kickoff and its run end up in another room whose only member is the
  // same person: not the canonical DM, so it is no receipt of this step.
  const elsewhere = await db.channel.create({ data: { label: 'notes', slug: `notes-${run.id}`, type: 'dm',
    visibility: 'private', organizationId, projectId, teamId } })
  await db.channelMember.create({ data: { channelId: elsewhere.id, userId } })
  const stray = await db.thread.create({ data: { channelId: elsewhere.id } })
  await db.message.update({ where: { id: receipt.triggerMessageId! }, data: { threadId: stray.id } })
  await db.run.update({ where: { id: receipt.id }, data: { threadId: stray.id, status: 'completed' } })
  const refused = await dispatch(pending.version)
  assert.notEqual(refused.status, 'completed', JSON.stringify(refused.cursor))
  assert.match(JSON.stringify(refused.cursor), /private_destination_required/)
  assert.equal(await db.run.count({ where: { agentId: agent.id } }), 1, 'no second run')
})
