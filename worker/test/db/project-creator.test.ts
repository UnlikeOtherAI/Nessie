import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { PROJECT_CREATOR_TOOL_IDS, PROJECT_OPERATOR_TOOL_IDS } from '@nessie/runtime'

import {
  projectOperatorRunInputOfJob,
  OWN_TRIGGER_TOOL_IDS,
  resolveRunProjectOperatorToolIds,
} from '../../src/run/project-operator-admission.js'
import { runChannelCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { runProjectCreateTool } from '../../src/run/pa-tools/team-structure.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import {
  ARM_REFUSAL,
  LIVE_TURN_REFUSAL,
  operatorContext,
  refusal,
  seedProjectOperatorWorld,
} from './project-operator-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * The Create projects grant (`project_creator`) against real rows: a person
 * who has no project for the work yet asks the agent in their direct
 * conversation with it, gives a name, and the project is made as them — and
 * nothing else the operator does opens with it.
 */

const CREATOR_REFUSAL = /creates a project for the person talking to you/

const admission = (prisma: PrismaClient, context: BuiltinToolRuntimeContext, toolPolicy: Record<string, boolean>) =>
  resolveRunProjectOperatorToolIds(prisma, {
    ...projectOperatorRunInputOfJob({
      actorContext: context.actorContext,
      interactive: context.run.interactive === true,
      messageId: context.run.messageId,
    }, {
      agentId: context.agentId,
      channelId: context.channel.id,
      organizationId: context.channel.organizationId,
      runId: context.run.id,
      threadId: context.run.threadId,
    }),
    toolPolicy,
  })

runDatabaseTest('Create projects makes a project from a name in the person\'s direct conversation', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const creator = { project_creator: true }
  await prisma.agent.update({ where: { id: s.ctoId }, data: { toolPolicy: creator } })

  const direct = await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId })
  assert.deepEqual([...await admission(prisma, direct, creator)].sort(), [...PROJECT_CREATOR_TOOL_IDS].sort())

  // A name is all it needs: the team is the one the person works in.
  const name = `Mobile ${randomUUID()}`
  const created = await runProjectCreateTool(direct, { name })
  assert.match(created.outputPreview ?? '', /Created project \[Mobile/)
  const project = await prisma.project.findFirstOrThrow({
    where: { name, organizationId: s.organizationId },
    select: { members: { select: { role: true, userId: true } }, teamId: true },
  })
  assert.equal(project.teamId, s.teamId)
  assert.deepEqual(project.members, [{ role: 'owner', userId: s.ownerId }])

  // It opens nothing that builds inside a project.
  assert.match(await refusal(runChannelCreateTool(
    await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId }),
    { label: `sneaky-${randomUUID().slice(0, 8)}`, projectId: s.projectId, teamId: s.teamId },
  )), ARM_REFUSAL)
})

runDatabaseTest('Create projects stays shut off the person\'s own turn and outside their conversations', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const creator = { project_creator: true }
  await prisma.agent.update({ where: { id: s.ctoId }, data: { toolPolicy: creator } })

  const shut = async (label: string, context: BuiltinToolRuntimeContext, expected: RegExp) => {
    assert.equal((await admission(prisma, context, creator)).size, 0, `${label}: admitted at run setup`)
    const name = `Sneaky ${randomUUID()}`
    assert.match(await refusal(runProjectCreateTool(context, { name })), expected, label)
    assert.equal(await prisma.project.count({ where: { name } }), 0, `${label}: wrote a project`)
  }
  await shut('a worker continuation', await operatorContext(prisma, s, s.ownerId, {
    channelId: s.dmId, interactive: false,
  }), LIVE_TURN_REFUSAL)
  await shut('a system conversation', await operatorContext(prisma, s, s.ownerId, { channelId: s.systemId }),
    CREATOR_REFUSAL)
  await shut('a room it is not in', await operatorContext(prisma, s, s.ownerId, { channelId: s.unboundId }),
    CREATOR_REFUSAL)

  // Switched off for the organisation, the grant opens nothing.
  await prisma.toolRegistryEntry.upsert({
    where: {
      organizationId_scopeKey_toolId: { organizationId: s.organizationId, scopeKey: 'builtin', toolId: 'project_creator' },
    },
    create: {
      builtin: true, description: 'x', enabled: false, handlerKind: 'builtin', label: 'Create projects',
      organizationId: s.organizationId, overview: 'x', safe: false, scopeKey: 'builtin', toolId: 'project_creator',
    },
    update: { enabled: false },
  })
  await shut('switched off', await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId }), CREATOR_REFUSAL)
})

runDatabaseTest('Project operator alone keeps its project-room rule for creating a project', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))

  const operator = { project_operator: true }
  const direct = await operatorContext(prisma, s, s.ownerId, { channelId: s.dmId })
  assert.deepEqual([...await admission(prisma, direct, operator)].sort(), [...OWN_TRIGGER_TOOL_IDS].sort())
  // Refused in the operator's own words: Create projects is not its grant.
  assert.match(await refusal(runProjectCreateTool(direct, { name: `Sneaky ${randomUUID()}` })), ARM_REFUSAL)
  // In its project room it still opens every verb.
  const room = await operatorContext(prisma, s, s.ownerId)
  assert.deepEqual([...await admission(prisma, room, operator)].sort(), [...PROJECT_OPERATOR_TOOL_IDS].sort())
})
