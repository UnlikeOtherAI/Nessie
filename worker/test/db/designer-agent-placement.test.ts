import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { admitLocalActor, runDatabaseTest } from './support.js'
import { seed, cleanup, buildContext, idFrom, idFromLink } from './designer-team-fixture.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runAgentUpdateTool } from '../../src/run/pa-tools/agent-config.js'
import { runAgentTriggerListTool, runAgentTriggerUpdateTool } from '../../src/run/pa-tools/agent-lifecycle.js'
import { runAgentCreateTool, runAgentTriggerCreateTool, runChannelCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { runAgentBindChannelTool, runAgentListTool } from '../../src/run/pa-tools/agent-placement.js'
import { runProjectCreateTool } from '../../src/run/pa-tools/team-structure.js'

// The Designer relays canonical links naming the agents and actual project rooms it wrote.
runDatabaseTest('agent_create and agent_bind_channel hand back links, not ids', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const base = buildContext(prisma, team, team.ownerId)
  // No project on the run's tenant: an agent homed in a project also writes
  // its canonical core document, which is not what this case is about.
  const context = {
    ...base,
    actorContext: {
      ...base.actorContext,
      tenant: { organizationId: team.organizationId, teamId: team.teamId },
    },
  } as BuiltinToolRuntimeContext
  const warn = console.warn
  console.warn = () => undefined
  t.after(() => { console.warn = warn })

  const privateResult = await runAgentCreateTool(context, { name: 'Night Owl', visibility: 'private' })
  const privateAgent = await prisma.agent.findFirstOrThrow({
    where: { name: 'Night Owl', organizationId: team.organizationId },
    select: { bindings: { select: { channelId: true } }, id: true },
  })
  const homeId = privateAgent.bindings[0]?.channelId
  assert.ok(homeId, 'a private agent is created with its home')
  const lines = privateResult.outputPreview.split('\n')
  assert.equal(lines[0], `Created agent [Night Owl](/admin/agents/${privateAgent.id}) (assistant)`
    + ' | model level: medium (organisation\'s models), thinking: standard')
  assert.equal(lines[1], `Lives in: its private home, [#Night Owl](/channels/${homeId}).`)
  // No Ledger route on this deployment, so no picture — and the reason is data.
  assert.equal(lines[2], 'portrait: none (reason: "Image generation is not configured on this deployment: '
    + 'agent portraits need a Ledger-routed model API key.")')
  assert.doesNotMatch(privateResult.outputPreview, /agentId=|channelId=/)

  const projectResult = await runProjectCreateTool(base, { name: 'Night work', teamId: team.teamId })
  const channelResult = await runChannelCreateTool(base, {
    label: 'Launch plan',
    projectId: idFromLink(projectResult.outputPreview, 'projects'),
    teamId: team.teamId,
  })
  const channelId = idFromLink(channelResult.outputPreview, 'channels')
  const teamResult = await runAgentCreateTool(context, { name: 'Night Shift' })
  assert.match(teamResult.outputPreview, /^Lives in: nowhere yet — add it to any channel\.$/m)
  const teamAgentId = /\/admin\/agents\/([0-9a-f-]{36})\)/.exec(teamResult.outputPreview)?.[1]
  assert.ok(teamAgentId, 'the id a later call needs is the link\'s last segment')

  // The default an organisation is provisioned with: owners may bind agents.
  await prisma.policyRule.create({
    data: {
      action: 'bind',
      bindings: { create: { actorId: 'owner', actorType: 'role' } },
      createdBy: team.ownerId,
      effect: 'allow',
      organizationId: team.organizationId,
      priority: 10,
      resourceType: 'agent',
      scope: 'organization',
      scopeId: team.organizationId,
    },
  })
  const bound = await runAgentBindChannelTool(context, { agentId: teamAgentId, channelId })
  // The room's stored name, which is the slugged label a person sees.
  const { label, project } = await prisma.channel.findUniqueOrThrow({
    where: { id: channelId }, select: { label: true, project: { select: { name: true, channelRoot: true } } },
  })
  assert.ok(project && !project.channelRoot)
  assert.equal(
    bound.outputPreview,
    `Bound [Night Shift](/admin/agents/${teamAgentId}) to [#${project.name}/${label}](/channels/${channelId}). `
    + 'It now answers in that channel.',
  )
  assert.equal(await prisma.agentBinding.count({ where: { agentId: teamAgentId, channelId } }), 1)
})

// The same for the three tools that still printed `projectId=`, `agentId=` and
// `triggerId=`: project_create, agent_list and agent_trigger_create answer with
// links, and each id the next call takes is read out of a link exactly as the
// Designer is told to — and that call accepts it, against real rows.
runDatabaseTest('project_create, agent_list and agent_trigger_create hand back links the next call reads', async (t) => {
  const prisma = new PrismaClient()
  const team = await seed(prisma)
  t.after(() => cleanup(prisma, team).then(() => prisma.$disconnect()))
  const context = {
    ...buildContext(prisma, team, team.ownerId),
    // agent_trigger_update announces the agent it changed.
    realtimeTransport: { publishWs: async () => undefined },
  } as unknown as BuiltinToolRuntimeContext
  context.actorContext = await admitLocalActor(prisma, context.actorContext)

  // project_create → channel_create, with the projectId from the link and the
  // teamId from the result too — never only from the call's own arguments,
  // which a compacted conversation may no longer hold.
  const projectResult = await runProjectCreateTool(context, { name: 'Night work', teamId: team.teamId })
  const projectId = idFromLink(projectResult.outputPreview, 'projects')
  const { name: teamName } = await prisma.team.findUniqueOrThrow({ where: { id: team.teamId }, select: { name: true } })
  assert.equal(
    projectResult.outputPreview.split('\n')[0],
    `Created project [Night work](/projects/${projectId}) in team "${teamName}" (teamId=${team.teamId})`,
  )
  assert.doesNotMatch(projectResult.outputPreview, /projectId=/)
  const channelResult = await runChannelCreateTool(context, {
    label: 'Night desk',
    projectId,
    teamId: idFrom(projectResult.outputPreview, 'teamId'),
  })
  const channelId = idFromLink(channelResult.outputPreview, 'channels')
  assert.doesNotMatch(channelResult.outputPreview, /channelId=|projectId=/)
  const channel = await prisma.channel.findUniqueOrThrow({
    where: { id: channelId },
    select: { label: true, projectId: true },
  })
  assert.equal(channel.projectId, projectId, 'the id read from the link is the project that was made')

  // agent_list → agent_update, with the agentId from the row's link.
  const agent = await prisma.agent.create({
    data: { name: 'Night Watch', organizationId: team.organizationId, role: 'monitor', teamId: team.teamId },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId } })
  const listed = await runAgentListTool(context, { query: 'night watch' })
  const row = listed.outputPreview.split('\n').find((line) => line.includes('Night Watch')) ?? ''
  assert.equal(
    row,
    `- [Night Watch](/admin/agents/${agent.id}) | role=monitor | [#Night work/${channel.label}](/channels/${channelId})`,
  )
  assert.doesNotMatch(listed.outputPreview, /agentId=|channelId=/)
  const updated = await runAgentUpdateTool(context, { agentId: idFromLink(row, 'admin/agents'), role: 'night monitor' })
  assert.match(updated.outputPreview, /^Updated agent "Night Watch" \(night monitor\)$/m)
  assert.equal(
    (await prisma.agent.findUniqueOrThrow({ where: { id: agent.id }, select: { role: true } })).role,
    'night monitor',
  )

  // agent_trigger_create → agent_trigger_update, with the triggerId from the link.
  const armed = await runAgentTriggerCreateTool(context, {
    agentId: agent.id,
    config: { prompt: 'Check the night queue' },
    name: 'Night sweep',
    targetChannelId: channelId,
    type: 'manual',
  })
  const trigger = await prisma.agentTrigger.findFirstOrThrow({ where: { agentId: agent.id }, select: { id: true } })
  assert.equal(
    armed.outputPreview,
    `Created manual trigger [Night sweep](/admin/automations/triggers/${trigger.id}) for [Night Watch](/admin/agents/${agent.id})\n`
    + `status=active | posts into [#${channel.label}](/channels/${channelId})`,
  )
  // agent_trigger_list names the same trigger by the same link.
  const triggers = await runAgentTriggerListTool(context, { agentId: idFromLink(row, 'admin/agents') })
  assert.equal(
    triggers.outputPreview,
    `- [Night sweep](/admin/automations/triggers/${trigger.id}) | type=manual | status=active | enabled=true`
    + ' | visibility=team',
  )
  const paused = await runAgentTriggerUpdateTool(context, {
    enabled: false,
    triggerId: idFromLink(triggers.outputPreview, 'admin/automations/triggers'),
  })
  assert.equal(
    paused.outputPreview,
    `Updated [Night sweep](/admin/automations/triggers/${trigger.id}) | status=paused | enabled=false | visibility=team`,
  )
  assert.equal(
    (await prisma.agentTrigger.findUniqueOrThrow({ where: { id: trigger.id }, select: { enabled: true } })).enabled,
    false,
  )
})
