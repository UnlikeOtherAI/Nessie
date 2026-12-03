import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { parseProjectId, ScheduledTriggerLaunchOriginSchema } from '@nessie/schemas'
import { admitLocalActor, runDatabaseTest } from './support.js'
import { seed, cleanup, buildContext, idFrom, idFromLink } from './designer-team-fixture.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runAgentUpdateTool } from '../../src/run/pa-tools/agent-config.js'
import {
  runAgentTriggerDeleteTool, runAgentTriggerListTool, runAgentTriggerUpdateTool,
} from '../../src/run/pa-tools/agent-lifecycle.js'
import { runAgentCreateTool, runAgentTriggerCreateTool, runChannelCreateTool } from '../../src/run/pa-tools/provisioning.js'
import { runAgentBindChannelTool, runAgentListTool } from '../../src/run/pa-tools/agent-placement.js'
import { runProjectCreateTool } from '../../src/run/pa-tools/team-structure.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { operatorContext, seedProjectOperatorWorld } from './project-operator-fixture.js'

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
    + `status=active | visibility=team | posts into [#${channel.label}](/channels/${channelId})`,
  )
  // agent_trigger_list names the same trigger by the same link.
  const triggers = await runAgentTriggerListTool(context, { agentId: idFromLink(row, 'admin/agents') })
  assert.equal(
    triggers.outputPreview,
    `- [Night sweep](/admin/automations/triggers/${trigger.id}) | type=manual | status=active | enabled=true`
    + ' | visibility=team\nOpen your private conversation with Agent Designer or use Automations to manage private triggers.',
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

  // Agent Designer's live, owner-only conversation can change the scope and
  // still list/edit the private trigger after that change.
  context.runContext = {
    agent: { systemSlug: 'agent-designer' }, soleReaderUserId: team.ownerId,
  } as NonNullable<BuiltinToolRuntimeContext['runContext']>
  const home = await prisma.channel.findUniqueOrThrow({ where: { id: team.homeChannelId } })
  assert.ok(home.projectId)
  assert.notEqual(home.projectId, team.projectId)
  context.actorContext = await admitLocalActor(prisma, {
    ...context.actorContext, tenant: { ...context.actorContext.tenant, projectId: parseProjectId(home.projectId) },
  })
  context.consumedSources = createConsumedSourceSink()
  const created = await runAgentTriggerCreateTool(context, {
    agentId: agent.id, name: 'Private webhook', targetChannelId: channelId, type: 'webhook', visibility: 'private',
  })
  assert.match(created.outputPreview, /visibility=private/)
  const privateReceipt = await runAgentTriggerUpdateTool(context, { triggerId: trigger.id, visibility: 'private' })
  assert.match(privateReceipt.outputPreview, /visibility=private/)
  for (const id of [idFromLink(created.outputPreview, 'admin/automations/triggers'), trigger.id]) {
    const saved = await prisma.agentTrigger.findUniqueOrThrow({ where: { id } })
    const config = saved.config as { launchOrigin: unknown }
    const origin = ScheduledTriggerLaunchOriginSchema.parse(config.launchOrigin)
    assert.equal(origin.teamId, team.teamId)
    assert.equal(origin.userId, team.ownerId)
    assert.equal(origin.projectId, undefined)
  }
  assert.ok(context.consumedSources.retainsOwnerScope(team.ownerId))
  assert.match((await runAgentTriggerListTool(context, { agentId: agent.id })).outputPreview, /Night sweep/)
  const edited = await runAgentTriggerUpdateTool(context, { triggerId: trigger.id, name: 'Private sweep' })
  assert.match(edited.outputPreview, /Updated \[Private sweep\].+visibility=private/)

  const unattended = { ...context, run: { ...context.run, interactive: false } }
  await assert.rejects(() => runAgentTriggerUpdateTool(unattended, { triggerId: trigger.id, visibility: 'team' }),
    /requesting person’s own live turn/)
  const teamReceipt = await runAgentTriggerUpdateTool(context, { triggerId: trigger.id, visibility: 'team' })
  assert.match(teamReceipt.outputPreview, /visibility=team/)
})

runDatabaseTest('a shared project conversation keeps the requester’s own private trigger out of the tool results', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedProjectOperatorWorld(prisma)
  t.after(() => s.cleanup().then(() => prisma.$disconnect()))
  const context = await operatorContext(prisma, s, s.ownerId)
  const destination = { agentId: s.ctoId, targetChannelId: s.engId, type: 'manual' as const }
  const own = await prisma.agentTrigger.create({ data: {
    ...destination, name: 'Owner-only setup', config: { createdByUserId: s.ownerId },
  } })
  await prisma.agentTrigger.create({ data: { ...destination, name: 'Team setup' } })

  const listed = await runAgentTriggerListTool(context, { agentId: s.ctoId })
  assert.match(listed.outputPreview, /Team setup/)
  assert.match(listed.outputPreview, /Open your private conversation/)
  assert.doesNotMatch(listed.outputPreview, /Owner-only setup/)
  assert.ok(!listed.outputPreview.includes(own.id))
  await assert.rejects(() => runAgentTriggerUpdateTool(context, { triggerId: own.id, name: 'Changed' }),
    /Trigger not found/)
  await assert.rejects(() => runAgentTriggerDeleteTool(context, { triggerId: own.id }), /Trigger not found/)
  assert.equal((await prisma.agentTrigger.findUniqueOrThrow({ where: { id: own.id } })).name, 'Owner-only setup')
})
