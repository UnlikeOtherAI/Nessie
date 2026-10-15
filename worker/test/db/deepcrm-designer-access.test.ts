import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'

import {
  runAgentToolAccessInspectTool,
  runAgentToolAccessSetTool,
  runAgentToolCatalogTool,
} from '../../src/run/pa-tools/agent-config.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { seedDeepCrmTeam, type DeepCrmSeed } from './deepcrm-fixture.js'
import { runDatabaseTest } from './support.js'

/**
 * Wave 2B verification case 32 (docs/plans/2026-09-28-deepcrm-agent-tools/grants-and-picker.md
 * → "The Designer's verbs"): `agent_tool_access_set` grants a whole DeepCRM
 * group in one all-or-nothing call, a standard row in it is refused by name,
 * and the inspect and catalogue verbs read DeepCRM by team and group.
 */

const contextFor = (prisma: PrismaClient, seed: DeepCrmSeed, userId: string): BuiltinToolRuntimeContext => ({
  actorContext: {
    actionContext: { requestId: randomUUID() },
    actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: seed.organizationId, teamId: seed.teamId },
  },
  agentId: seed.agentId,
  agentKind: 'personal_assistant',
  channel: { id: seed.channelId, organizationId: seed.organizationId },
  prisma,
  realtimeTransport: { publishWs: async () => undefined },
  run: { id: seed.runId, interactive: true, messageId: randomUUID(), threadId: seed.threadId },
  toolCallId: randomUUID(),
} as unknown as BuiltinToolRuntimeContext)

const refusal = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected a refusal')
}

runDatabaseTest('the Designer grants a DeepCRM group in one call and reads DeepCRM by team and group', async () => {
  const seed = await seedDeepCrmTeam()
  let passed = false
  let outsiderId: string | null = null
  try {
    const { prisma } = seed
    const owner = contextFor(prisma, seed, seed.ownerId)
    const rows = await prisma.toolRegistryEntry.findMany({
      where: { mcpInstanceId: seed.instanceId }, select: { id: true, label: true },
    })
    const id = (label: string) => rows.find((row) => row.label === label)!.id

    // A standard row in the batch refuses the whole batch, naming the row.
    const mixed = await refusal(runAgentToolAccessSetTool(owner, {
      agentId: seed.agentId, enabled: true,
      toolRegistryEntryIds: [id('crm_record_delete'), id('crm_record_get')],
    }))
    assert.match(mixed, /^TOOL_EXPLICIT_POLICY_NOT_SUPPORTED: /)
    assert.match(mixed, new RegExp(`toolRegistryEntryId=${id('crm_record_get')}`))
    assert.equal(await prisma.toolGrant.count({ where: { agentId: seed.agentId, state: 'allowed' } }), 0)

    const granted = await runAgentToolAccessSetTool(owner, {
      agentId: seed.agentId, enabled: true,
      toolRegistryEntryIds: [id('crm_record_delete'), id('crm_merge_records')],
    })
    assert.match(granted.outputPreview, /Granted protected tool access for Sales Assistant \(2 tools\)\./)
    const grants = await prisma.toolGrant.findMany({ where: { agentId: seed.agentId, state: 'allowed' } })
    assert.deepEqual(grants.map((grant) => grant.toolId).sort(), [id('crm_merge_records'), id('crm_record_delete')].sort())

    assert.match(await refusal(runAgentToolAccessSetTool(owner, {
      agentId: seed.agentId, enabled: true, toolRegistryEntryId: id('crm_record_delete'),
      toolRegistryEntryIds: [id('crm_merge_records')],
    })), /exactly one of toolRegistryEntryId or toolRegistryEntryIds/)

    const inspected = (await runAgentToolAccessInspectTool(owner, { agentId: seed.agentId })).outputPreview
    assert.match(inspected, new RegExp(String.raw`DeepCRM · Sales · Schema\n- crm_attribute_archive `
      + String.raw`\| registryId=[0-9a-f-]+ \| explicit \| not granted`))
    assert.match(inspected, new RegExp(String.raw`DeepCRM · Sales · Records\n- crm_record_delete `
      + String.raw`\| registryId=[0-9a-f-]+ \| explicit \| granted\n- crm_record_get `
      + String.raw`\| registryId=[0-9a-f-]+ \| standard \| on`))
    assert.ok(inspected.indexOf('DeepCRM · Sales · Schema') < inspected.indexOf('DeepCRM · Sales · Records'),
      'groups in DeepCRM\'s order')

    const catalogue = (await runAgentToolCatalogTool(owner, {})).outputPreview
    assert.match(catalogue, new RegExp(String.raw`DeepCRM · Sales · Records \(2 tools\) `
      + String.raw`\| 1 standard: on by default, set false by registry id to disable `
      + String.raw`\| 1 explicit: off until an organisation owner grants them`))
    assert.doesNotMatch(catalogue, /- crm_record_get \| key=/, 'DeepCRM rows are read by group, never one by one')

    // An owner standing in another team cannot grant this team's connector.
    const outsider = await prisma.user.create({ data: { displayName: 'Outsider', email: `outsider-${randomUUID()}@example.test` } })
    outsiderId = outsider.id
    await prisma.organizationMember.create({ data: { organizationId: seed.organizationId, userId: outsider.id, role: 'owner' } })
    // An organisation owner without membership in the selected team is also refused.
    const unjoined = await refusal(runAgentToolAccessSetTool(contextFor(prisma, seed, outsider.id), {
      agentId: seed.agentId, enabled: true, toolRegistryEntryIds: [id('crm_record_delete')],
    }))
    assert.equal(unjoined, 'This connection is outside your accessible scope.')
    const siblingProject = await prisma.project.create({ data: {
      name: 'Other team', organizationId: seed.organizationId,
    } })
    const sibling = await prisma.team.create({ data: { name: 'Other team', projectId: siblingProject.id } })
    await prisma.project.update({ where: { id: siblingProject.id }, data: { teamId: sibling.id } })
    try {
      const siblingContext = contextFor(prisma, seed, outsider.id)
      siblingContext.actorContext.tenant.teamId = sibling.id as typeof siblingContext.actorContext.tenant.teamId
      const refused = await refusal(runAgentToolAccessSetTool(siblingContext, {
        agentId: seed.agentId, enabled: true, toolRegistryEntryIds: [id('crm_record_delete')],
      }))
      assert.equal(refused, 'This connection is outside your accessible scope.')
      passed = true
    } finally {
      if (passed) {
        await prisma.organizationMember.deleteMany({ where: { userId: outsider.id } })
        await prisma.user.delete({ where: { id: outsider.id } })
      }
    }
  } finally {
    if (passed) await seed.cleanup()
    else {
      console.error('Retained failing DeepCRM Designer fixture', {
        organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
        channelId: seed.channelId, threadId: seed.threadId, agentId: seed.agentId,
        instanceId: seed.instanceId, runId: seed.runId, ownerId: seed.ownerId, outsiderId,
      })
      await seed.prisma.$disconnect()
    }
  }
})
