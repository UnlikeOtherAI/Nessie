import assert from 'node:assert/strict'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { BUILTIN_TOOL_DEFINITIONS } from '@nessie/runtime'
import { assertAgentSpecialistInvocation } from '@nessie/team-admin'

import { runAgentSpecialistStatusTool } from '../../src/run/delegation/tools.js'
import { runAgentSpecialistHireTool, runAgentSpecialistsHireTool } from '../../src/run/pa-tools/sub-agent-hire.js'
import { authorizeToolCall } from '../../src/run/tool-policy.js'
import { buildContext, cleanup, seed } from './agent-handoff-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

const ALL = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))
const allowed = (toolId: string, input: { kind?: 'personal_assistant' | 'shared'; live?: boolean; parent?: string } = {}) =>
  authorizeToolCall(toolId, ALL, BUILTIN_TOOL_DEFINITIONS, null, input.parent ?? null, input.kind ?? 'shared',
    input.live ? { liveRequester: true } : {})

test('an agent adds to its own roster only on a live person\'s turn, and a temporary worker never does', () => {
  assert.deepEqual(allowed('agent_specialist_hire', { live: true }), { allowed: true })
  // A trigger, a schedule and a delegated assignment have nobody there to act as.
  assert.deepEqual(allowed('agent_specialist_hire'), { allowed: false, reason: 'live_requester_required' })
  assert.deepEqual(allowed('agent_specialist_hire', { live: true, parent: 'parent-agent' }),
    { allowed: false, reason: 'parent_agent_subtask_denied' })
  assert.deepEqual(allowed('agent_specialist_hire', { kind: 'personal_assistant', live: true }),
    { allowed: false, reason: 'shared_agent_only' })
  // The Designer's verb is an identity tool: an ordinary agent never holds it.
  assert.deepEqual(allowed('agent_specialists_hire', { live: true }),
    { allowed: false, reason: 'personal_assistant_only' })
})

dbTest('an agent gives itself a ready-made researcher as the person asking, once', async () => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  const warn = console.warn
  // No Ledger route on this deployment, so no portrait; the reason is logged, not thrown.
  console.warn = () => undefined
  try {
    await prisma.agent.update({ where: { id: team.agentId }, data: {
      ownerUserId: team.ownerId, visibility: 'private',
    } })
    const context = buildContext(prisma, team)
    const added = await runAgentSpecialistHireTool(context, { template: 'researcher' })
    assert.equal(added.toolName, 'agent_specialist_hire')
    assert.match(added.outputPreview, /^Added \[Researcher\]\(\/admin\/agents\/[0-9a-f-]{36}\)/)
    const subAgentId = /agentId=([0-9a-f-]{36})/.exec(added.outputPreview)?.[1]
    assert.ok(subAgentId, 'the result carries the id the next call delegates to')
    const subAgent = await prisma.agent.findUniqueOrThrow({ where: { id: subAgentId } })
    assert.deepEqual({
      owner: subAgent.ownerUserId, parent: subAgent.parentAgentId, template: subAgent.subAgentTemplate,
      visibility: subAgent.visibility,
    }, { owner: team.ownerId, parent: null, template: 'researcher', visibility: 'private' })
    // The roster the coordinator reads next has it, usable at once.
    await assertAgentSpecialistInvocation(prisma, {
      actorContext: context.actorContext, coordinatorAgentId: team.agentId, specialistAgentId: subAgentId,
    })
    assert.ok(context.consumedSources!.list().some((scope) =>
      scope.scopeType === 'agent' && scope.scopeId === subAgentId), 'a reply that names it carries its scope')

    // A call sent twice, or a second request, finds the first.
    const again = await runAgentSpecialistHireTool(buildContext(prisma, team), { template: 'researcher' })
    assert.match(again.outputPreview, /is already on your roster/)
    assert.ok(again.outputPreview.includes(`agentId=${subAgentId}`))
    assert.equal(await prisma.agent.count({
      where: { organizationId: team.organizationId, subAgentTemplate: 'researcher' },
    }), 1)

    // Somebody who may not edit the agent cannot grow its team through it.
    await assert.rejects(runAgentSpecialistHireTool(buildContext(prisma, team, { actorUserId: team.memberId }),
      { template: 'researcher' }))
    await assert.rejects(runAgentSpecialistHireTool(context, { template: 'nobody' }))

    // A job no template covers: the agent names the sub-agent it needs.
    const custom = await runAgentSpecialistHireTool(buildContext(prisma, team), {
      instructions: 'Check each invoice total against its lines.', name: 'Invoice checker',
      purpose: 'Hand it an invoice; it returns any mismatch.', role: 'checks invoices',
    })
    assert.match(custom.outputPreview, /^Added \[Invoice checker\]/)
    const checker = await prisma.agent.findFirstOrThrow({
      where: { name: 'Invoice checker', organizationId: team.organizationId },
    })
    assert.deepEqual({ owner: checker.ownerUserId, template: checker.subAgentTemplate, policy: checker.toolPolicy },
      { owner: team.ownerId, template: null, policy: null })
    // Neither a template nor a whole definition is refused before anything is made.
    await assert.rejects(runAgentSpecialistHireTool(context, { name: 'Half a definition' }))

    // An agent that already exists is offered only when asked for, and joins as it is.
    const lead = await prisma.agent.create({ data: {
      name: 'Dev lead', organizationId: team.organizationId, ownerUserId: team.ownerId, role: 'leads development',
      teamId: team.teamId, visibility: 'private',
    } })
    const candidatesOf = async () => (await runAgentSpecialistStatusTool(buildContext(prisma, team), { candidates: true }))
      .outputPreview.split('Existing agents')[1] ?? ''
    assert.equal((await runAgentSpecialistStatusTool(buildContext(prisma, team), {})).outputPreview
      .includes('Existing agents'), false)
    assert.ok((await candidatesOf()).includes(`Dev lead (${lead.id}): leads development`))
    const joined = await runAgentSpecialistHireTool(buildContext(prisma, team), {
      agentId: lead.id, purpose: 'Hand it engineering work.',
    })
    assert.match(joined.outputPreview, /^Added \[Dev lead\]/)
    assert.equal(await prisma.agentSpecialist.count({
      where: { coordinatorAgentId: team.agentId, enabled: true, specialistAgentId: lead.id },
    }), 1)
    assert.equal((await candidatesOf()).includes(`Dev lead (${lead.id})`), false, 'one already on the roster is not offered')
    // Somebody who may not edit the agent is told so, and sees nobody's agents.
    const stranger = await runAgentSpecialistStatusTool(
      buildContext(prisma, team, { actorUserId: team.memberId }), { candidates: true },
    ).then((result) => result.outputPreview, () => 'refused')
    assert.equal(stranger.includes('Dev lead'), false)

    // The Designer's verb does the same for any agent the person may edit.
    const other = await prisma.agent.create({ data: {
      name: 'Planner', organizationId: team.organizationId, ownerUserId: team.ownerId, role: 'plans work',
      teamId: team.teamId, visibility: 'private',
    } })
    const designed = await runAgentSpecialistsHireTool(buildContext(prisma, team), {
      coordinatorAgentId: other.id, purpose: 'Look up prices before a plan is written.', template: 'researcher',
    })
    assert.match(designed.outputPreview, /^Created \[Researcher \(Planner\)\]/)
    const edge = await prisma.agentSpecialist.findFirstOrThrow({ where: { coordinatorAgentId: other.id } })
    assert.equal(edge.purpose, 'Look up prices before a plan is written.')
  } finally {
    console.warn = warn
    await cleanup(prisma, team)
    await prisma.$disconnect()
  }
})
