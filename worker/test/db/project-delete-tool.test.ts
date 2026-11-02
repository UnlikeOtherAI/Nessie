import assert from 'node:assert/strict'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { globalAgentHomeKey } from '@nessie/schemas'
import { AGENT_DESIGNER_BLUEPRINT, createProjectForUser } from '@nessie/team-admin'
import { runProjectDeleteTool } from '../../src/run/pa-tools/project-delete.js'
import { PROJECT_STRUCTURE_TOOL_RUNNERS } from '../../src/run/pa-tools/provisioning-structure.js'
import { authorizeToolCall } from '../../src/run/tool-policy.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'

const toolId = 'project_delete'
const enabled = new Set([toolId])

test('cleanup is callable by live PA/Designer identity arms, never schedules or ordinary grants', () => {
  const gate = (kind: 'personal_assistant' | 'shared', liveRequester: boolean, identity = false) =>
    authorizeToolCall(toolId, enabled, BUILTIN_TOOL_DEFINITIONS, { project_operator: true }, null, kind,
      { liveRequester, identityToolIds: identity ? enabled : new Set(), projectOperatorToolIds: enabled })
  assert.deepEqual(gate('personal_assistant', true), { allowed: true })
  assert.deepEqual(gate('shared', true, true), { allowed: true })
  assert.equal(gate('personal_assistant', false).allowed, false)
  assert.equal(gate('shared', false, true).allowed, false)
  assert.equal(gate('shared', true).allowed, false)
  assert.ok(AGENT_DESIGNER_BLUEPRINT.identityToolIds.includes(toolId))
  assert.equal(PROJECT_STRUCTURE_TOOL_RUNNERS[toolId], runProjectDeleteTool)
})

runDatabaseTest('project deletion dispatch shares the canonical soft delete and selected-team/member refusals', async t => {
  const prisma = new PrismaClient()
  const user = await prisma.user.create({ data: { displayName: 'Cleanup fixture', email: `${randomUUID()}@example.test` } })
  const organization = await prisma.organization.create({ data: { name: `cleanup-${randomUUID()}` } })
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role: 'member' } })
  const anchor = await prisma.project.create({ data: { organizationId: organization.id, name: 'Anchor' } })
  const team = await prisma.team.create({ data: { projectId: anchor.id, name: 'Selected team' } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })
  const make = (name: string) => createProjectForUser(prisma, { name, organizationId: organization.id,
    teamId: team.id, selectedTeamId: team.id, userId: user.id })
  const context = {
    prisma, agentKind: 'personal_assistant', agentId: randomUUID(),
    channel: { id: randomUUID(), organizationId: organization.id, owningTeamId: team.id,
      systemChannelType: 'personal_assistant' },
    run: { id: randomUUID(), interactive: true },
    actorContext: await prepareLocalFixtureActor(prisma, { actor: { actorType: 'user', actorId: user.id, roles: ['member'] },
      tenant: { organizationId: organization.id, teamId: team.id },
      actionContext: { effectiveUserId: user.id, requestId: randomUUID() } }),
  } as unknown as BuiltinToolRuntimeContext
  const deletable = await make('Member-owned project')
  const deleted = await PROJECT_STRUCTURE_TOOL_RUNNERS[toolId]!(context, { projectId: deletable.id })
  assert.deepEqual(JSON.parse(deleted.outputPreview), { kind: 'deleted' })
  assert.ok((await prisma.project.findUniqueOrThrow({ where: { id: deletable.id } })).deletedAt)
  assert.equal(await prisma.channel.count({ where: { projectId: deletable.id, deletedAt: null } }), 0)
  assert.ok(await prisma.channel.count({ where: { projectId: deletable.id } }), 'channel history survives')

  const blocked = await make('Knowledge-linked project')
  await prisma.knowledgeSpace.create({ data: { name: 'Decisions', organizationId: organization.id,
    projectId: blocked.id, createdBy: user.id, visibility: 'project' } })
  const refusal = JSON.parse((await runProjectDeleteTool(context, { projectId: blocked.id })).outputPreview)
  assert.equal(refusal.kind, 'blocked')
  assert.equal(refusal.blocks[0].code, 'PROJECT_HAS_KNOWLEDGE')
  assert.equal((await prisma.project.findUniqueOrThrow({ where: { id: blocked.id } })).deletedAt, null)
  assert.ok(await prisma.channel.count({ where: { projectId: blocked.id, deletedAt: null } }))

  const untouched = await make('Not authorized for cleanup')
  await prisma.projectMember.deleteMany({ where: { projectId: untouched.id, userId: user.id } })
  await assert.rejects(runProjectDeleteTool(context, { projectId: untouched.id }), /Project not found/)
  const otherTeam = await prisma.team.create({ data: { projectId: anchor.id, name: 'Other team' } })
  const elsewhere = await prisma.project.create({ data: { organizationId: organization.id,
    teamId: otherTeam.id, name: 'Another selected team boundary' } })
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: organization.id, userId: user.id } }, data: { role: 'admin' } })
  await assert.rejects(runProjectDeleteTool(context, { projectId: elsewhere.id }), /Project not found/)

  for (const rejected of [{ ...context, run: { ...context.run, interactive: false } },
    { ...context, channel: { ...context.channel, systemChannelType: null } },
    { ...context, agentKind: 'shared', channel: { ...context.channel, systemChannelType: null } },
    { ...context, actorContext: { ...context.actorContext, actionContext: {
      ...context.actorContext.actionContext, effectiveUserId: randomUUID() } } }]) {
    await assert.rejects(runProjectDeleteTool(rejected as BuiltinToolRuntimeContext,
      { projectId: untouched.id }), /live turn/)
  }
  context.actorContext = await prepareLocalFixtureActor(prisma, context.actorContext)
  const designer = { ...context, agentKind: 'shared', channel: {
    ...context.channel, systemChannelType: 'system_agent' }, runContext: {
    agent: { systemSlug: AGENT_DESIGNER_BLUEPRINT.slug }, channel: {
      dmKey: globalAgentHomeKey({ slug: AGENT_DESIGNER_BLUEPRINT.slug, organizationId: organization.id,
        teamId: team.id, userId: user.id }) } } } as unknown as BuiltinToolRuntimeContext
  assert.deepEqual(JSON.parse((await runProjectDeleteTool(designer, { projectId: untouched.id })).outputPreview),
    { kind: 'deleted' }, 'the current admin reaches a project they have not joined, inside their selected team')
})
